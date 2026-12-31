import { mkdir, readdir, rename, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import type { Mailer } from '../src/email/mailer.ts';

const ourFiles = /^\d{6}-[A-Za-z]+\.json(\.tmp)?$/;

/** Saves each email as one JSON file. File names sort in sending order. */
export function createFileMailer(directory: string, now: () => Date) {
  let count = 0;
  const mailer: Mailer = {
    async send({ to, subject, text, template }) {
      // Taken before anything is awaited, so two emails never share a number.
      const number = ++count;
      const file = path.join(directory, `${String(number).padStart(6, '0')}-${template}.json`);
      const message = { to, subject, text, template, sentAt: now().toISOString() };
      await mkdir(directory, { recursive: true });
      // Written under another name first, so nobody reads half a file.
      await writeFile(`${file}.tmp`, `${JSON.stringify(message, null, 2)}\n`);
      await rename(`${file}.tmp`, file);
    },
  };
  return {
    ...mailer,
    /** Removes only the files this mailer writes. */
    async clear() {
      count = 0;
      await mkdir(directory, { recursive: true });
      const names = (await readdir(directory)).filter((name) => ourFiles.test(name));
      await Promise.all(names.map((name) => rm(path.join(directory, name), { force: true })));
    },
  };
}
