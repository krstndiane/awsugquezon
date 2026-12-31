/**
 * Builds and serves the website for the browser tests. Builds that run at the same time share
 * folders in apps/web (Vite's cache and Astro's notes) and break each other, so they take turns
 * here: one run holds the lock until its site answers. Then every run has its own folder and port.
 */
import { spawn } from 'node:child_process';
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { repoRoot, siteOrigin } from './env.ts';

const lock = `${repoRoot}.local/site-build.lock`;
const pause = () => new Promise((resolve) => setTimeout(resolve, 200));

function takeLock(): boolean {
  try {
    writeFileSync(lock, String(process.pid), { flag: 'wx' });
    return true;
  } catch {
    try {
      process.kill(Number(readFileSync(lock, 'utf8')) || process.pid, 0); // Only asks if it runs.
    } catch {
      rmSync(lock, { force: true }); // Left behind by a run that was stopped.
    }
    return false;
  }
}

mkdirSync(`${repoRoot}.local`, { recursive: true });
while (!takeLock()) await pause();

let held = true;
const release = () => {
  if (held) rmSync(lock, { force: true });
  held = false;
};
const site = spawn('pnpm', ['--filter', '@cloud-quezon/web', 'run', 'serve:local'], {
  cwd: repoRoot,
  stdio: 'inherit',
});
site.once('close', (code) => {
  release();
  process.exit(code ?? 1);
});
for (const signal of ['SIGINT', 'SIGTERM'] as const) process.once(signal, () => site.kill(signal));

const answers = () =>
  fetch(siteOrigin).then(
    (response) => response.ok,
    () => false,
  );
while (held && !(await answers())) await pause();
// Astro allows one preview per project folder and notes the running one in this file. The note is
// about the server just started, because this run holds the lock. Without it the next run may start.
if (held) rmSync(`${repoRoot}apps/web/.astro/preview.json`, { force: true });
release();
