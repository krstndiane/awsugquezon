import { spawn } from 'node:child_process';
import { createWriteStream } from 'node:fs';
import { mkdir, rm } from 'node:fs/promises';
import {
  apiCommand,
  apiLogFile,
  apiOrigin,
  dynamoOrigin,
  dynamoPort,
  mailDir,
  repoRoot,
  serverEnv,
} from './env.ts';

const answers = (address: string) =>
  fetch(address).then(
    () => true,
    () => false,
  );

/** Starts a local API and returns a function that stops it, with its DynamoDB Local. */
export async function startServer(
  server: { apiOrigin: string; dynamoOrigin: string; mailDir: string; logFile: string },
  env: NodeJS.ProcessEnv,
): Promise<() => Promise<void>> {
  for (const address of [server.apiOrigin, server.dynamoOrigin]) {
    if (await answers(address)) throw new Error(`Something already runs at ${address}. Stop it.`);
  }
  await rm(server.mailDir, { recursive: true, force: true });
  await mkdir(server.mailDir, { recursive: true });

  const log = createWriteStream(server.logFile);
  // Its own process group, so stopping it also stops DynamoDB Local.
  const child = spawn(apiCommand, {
    cwd: repoRoot,
    env,
    shell: true,
    detached: true,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let output = '';
  for (const stream of [child.stdout, child.stderr]) {
    stream.pipe(log, { end: false });
    stream.on('data', (chunk: Buffer) => (output = (output + chunk.toString()).slice(-2000)));
  }
  let exited = false;
  const closed = new Promise<void>((resolve) =>
    child.once('close', () => {
      exited = true;
      resolve();
    }),
  );
  const stop = async () => {
    if (!exited && child.pid) process.kill(-child.pid, 'SIGTERM');
    await Promise.race([closed, new Promise((resolve) => setTimeout(resolve, 10_000))]);
    if (!exited && child.pid) process.kill(-child.pid, 'SIGKILL');
    log.end();
  };

  const deadline = Date.now() + 120_000;
  const ready = () =>
    fetch(`${server.apiOrigin}/api/events`).then(
      (response) => response.ok,
      () => false,
    );
  while (!(await ready())) {
    if (exited || Date.now() > deadline) {
      await stop();
      throw new Error(`The local API did not start with "${apiCommand}".\n${output}`);
    }
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
  return stop;
}

/** Vitest global setup: runs the local API for the integration tests and saves its output. */
export default () =>
  startServer(
    { apiOrigin, dynamoOrigin, mailDir, logFile: apiLogFile },
    { ...process.env, ...serverEnv, DYNAMODB_PORT: String(dynamoPort) },
  );
