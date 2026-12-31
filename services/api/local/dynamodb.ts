import { execFile, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, rename, rm, writeFile } from 'node:fs/promises';
import { connect, createServer } from 'node:net';
import path from 'node:path';
import { promisify } from 'node:util';
import { noAwsEnv } from './no-aws.ts';

export const repositoryRoot = path.resolve(import.meta.dirname, '../../..');
const localDir = path.join(repositoryRoot, '.local');
const installDir = path.join(localDir, 'dynamodb-local');

// The official address: https://docs.aws.amazon.com/amazondynamodb/latest/developerguide/DynamoDBLocal.DownloadingAndRunning.html
const archiveUrl = 'https://d1ni2b6xgvw0s0.cloudfront.net/v2.x/dynamodb_local_latest.tar.gz';

async function download(url: string) {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`Download failed with status ${response.status}: ${url}`);
  return Buffer.from(await response.arrayBuffer());
}

/** Downloads DynamoDB Local once and refuses it unless it matches the checksum AWS publishes. */
export async function installDynamoDb() {
  if (existsSync(path.join(installDir, 'DynamoDBLocal.jar'))) return;
  console.log('Downloading DynamoDB Local (about 43 MB, once)');
  const [archive, checksum] = await Promise.all([
    download(archiveUrl),
    download(`${archiveUrl}.sha256`),
  ]);
  const expected = /^[0-9a-f]{64}\b/.exec(checksum.toString())?.[0];
  const actual = createHash('sha256').update(archive).digest('hex');
  if (!expected || actual !== expected) {
    throw new Error(`DynamoDB Local does not match its published checksum (got ${actual})`);
  }
  await mkdir(localDir, { recursive: true });
  const temporary = await mkdtemp(path.join(localDir, 'download-'));
  try {
    const unpacked = path.join(temporary, 'unpacked');
    await mkdir(unpacked);
    const file = path.join(temporary, 'archive.tar.gz');
    await writeFile(file, archive);
    await promisify(execFile)('tar', ['-xzf', file, '-C', unpacked]);
    await rename(unpacked, installDir).catch((error: unknown) => {
      // Another process may have finished the same download first.
      if (!existsSync(path.join(installDir, 'DynamoDBLocal.jar'))) throw error;
    });
  } finally {
    await rm(temporary, { recursive: true, force: true });
  }
}

/** Fails if the port is taken, so we never empty somebody else's table. Port 0 picks a free one. */
export function findPort(port: number) {
  return new Promise<number>((resolve, reject) => {
    const server = createServer();
    server.once('error', () => reject(new Error(`Port ${port} is already in use`)));
    server.listen(port, () => {
      const address = server.address();
      server.close(() => resolve(typeof address === 'object' && address ? address.port : port));
    });
  });
}

const accepts = (port: number) =>
  new Promise<boolean>((resolve) => {
    const socket = connect(port, '127.0.0.1');
    socket.once('connect', () => resolve(true)).once('error', () => resolve(false));
    socket.once('connect', () => socket.destroy());
  });

/** Starts DynamoDB Local in memory, without telemetry. */
export async function startDynamoDb(wantedPort: number) {
  await installDynamoDb();
  const port = await findPort(wantedPort);
  const java = spawn(
    'java',
    [
      `-Djava.library.path=${path.join(installDir, 'DynamoDBLocal_lib')}`,
      '-jar',
      path.join(installDir, 'DynamoDBLocal.jar'),
      '-inMemory',
      '-sharedDb',
      '-disableTelemetry',
      '-port',
      String(port),
    ],
    { cwd: localDir, env: { PATH: process.env['PATH'], ...noAwsEnv }, stdio: 'pipe' },
  );
  let output = '';
  let failure: string | undefined;
  for (const stream of [java.stdout, java.stderr]) {
    stream.on('data', (data: Buffer) => (output = (output + data.toString()).slice(-4000)));
  }
  java.once('error', (error) => (failure = `Java did not start: ${error.message}`));
  java.once('exit', (code) => (failure ??= `DynamoDB Local stopped (${code}).\n${output}`));
  const stopWithUs = () => java.kill();
  process.once('exit', stopWithUs);

  const deadline = Date.now() + 30_000;
  while (!(await accepts(port))) {
    if (failure) throw new Error(failure);
    if (Date.now() > deadline) {
      java.kill();
      throw new Error(`DynamoDB Local did not answer in 30 seconds.\n${output}`);
    }
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  return {
    port,
    async stop() {
      process.off('exit', stopWithUs);
      if (java.exitCode !== null) return;
      const stopped = new Promise((resolve) => java.once('exit', resolve));
      java.kill();
      await stopped;
    },
  };
}
