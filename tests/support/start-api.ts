import { spawn } from 'node:child_process';
import { createWriteStream } from 'node:fs';
import { mkdir, rm } from 'node:fs/promises';
import { dirname } from 'node:path';
import { apiCommand, apiLogFile, apiOrigin, mailDir, repoRoot, serverEnv } from './env.ts';

const answers = () =>
  fetch(`${apiOrigin}/api/events`).then(
    (response) => response.ok,
    () => false,
  );

/** Vitest global setup: runs the local API for the integration tests and saves its output. */
export default async function startApi(): Promise<() => Promise<void>> {
  if (await answers()) throw new Error(`Something already runs at ${apiOrigin}. Stop it first.`);
  await rm(mailDir, { recursive: true, force: true });
  await mkdir(mailDir, { recursive: true });
  await mkdir(dirname(apiLogFile), { recursive: true });

  const log = createWriteStream(apiLogFile);
  // Its own process group, so stopping it also stops DynamoDB Local.
  const server = spawn(apiCommand, {
    cwd: repoRoot,
    env: { ...process.env, ...serverEnv },
    shell: true,
    detached: true,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let output = '';
  for (const stream of [server.stdout, server.stderr]) {
    stream.pipe(log, { end: false });
    stream.on('data', (chunk: Buffer) => (output = (output + chunk.toString()).slice(-2000)));
  }
  let exited = false;
  const closed = new Promise<void>((resolve) =>
    server.once('close', () => {
      exited = true;
      resolve();
    }),
  );
  const stop = async () => {
    if (!exited && server.pid) process.kill(-server.pid, 'SIGTERM');
    await Promise.race([closed, new Promise((resolve) => setTimeout(resolve, 10_000))]);
    if (!exited && server.pid) process.kill(-server.pid, 'SIGKILL');
    log.end();
  };

  const deadline = Date.now() + 120_000;
  while (!(await answers())) {
    if (exited || Date.now() > deadline) {
      await stop();
      throw new Error(`The local API did not start with "${apiCommand}".\n${output}`);
    }
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
  return stop;
}
