import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { EmailName } from '@cloud-quezon/content/emails';
import { target } from './target.ts';

export interface Mail {
  to: string;
  subject: string;
  text: string;
  template: EmailName;
  sentAt: string;
}

/** Every saved email, in sending order. */
export async function allMail(): Promise<Mail[]> {
  const names = await readdir(target.mailDir).catch(() => [] as string[]);
  const files = names.filter((name) => name.endsWith('.json')).sort();
  return Promise.all(
    files.map(
      async (name) => JSON.parse(await readFile(join(target.mailDir, name), 'utf8')) as Mail,
    ),
  );
}

export const mailTo = async (address: string, template?: EmailName) =>
  (await allMail()).filter(
    (mail) => mail.to === address.trim() && (!template || mail.template === template),
  );

/** The newest matching email. Waits a moment, because sending may finish after the reply. */
export async function waitForMail(to: string, template: EmailName, count = 1): Promise<Mail> {
  const deadline = Date.now() + 10_000;
  for (;;) {
    // A half-written file is not valid JSON yet. Read it again.
    const found = await mailTo(to, template).catch(() => []);
    const newest = found.at(-1);
    if (newest && found.length >= count) return newest;
    if (Date.now() > deadline) {
      const sent = (await allMail()).map((mail) => `${mail.template} to ${mail.to}`);
      throw new Error(
        `No "${template}" email number ${count} to ${to}. Sent: ${sent.slice(-10).join(', ') || 'none'}`,
      );
    }
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
}

const tokenLink = /https?:\/\/\S+\/(?:confirm|seat)\/?#token=([0-9a-f]+)/;

export function linkFrom(mail: Mail): string {
  const link = tokenLink.exec(mail.text)?.[0];
  if (!link) throw new Error(`The "${mail.template}" email has no link with a token`);
  return link;
}

export const tokenFrom = (mail: Mail): string => tokenLink.exec(linkFrom(mail))![1]!;
