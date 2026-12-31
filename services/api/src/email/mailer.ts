import { SESv2Client, SendEmailCommand } from '@aws-sdk/client-sesv2';
import type { EmailMessage, EmailSettings } from './compose.ts';

export interface Mailer {
  /** Gives up when `signal` aborts. */
  send(message: EmailMessage, signal?: AbortSignal): Promise<void>;
}

export interface Mail extends EmailSettings {
  mailer: Mailer;
}

export function createSesMailer(
  from: string,
  configurationSet: string,
  client = new SESv2Client({
    // Together with one retry this stays inside the 29 seconds that a request has.
    maxAttempts: 2,
    requestHandler: { connectionTimeout: 1000, requestTimeout: 3000, throwOnRequestTimeout: true },
  }),
): Mailer {
  return {
    async send({ to, subject, text }, signal) {
      await client.send(
        new SendEmailCommand({
          FromEmailAddress: from,
          Destination: { ToAddresses: [to] },
          ConfigurationSetName: configurationSet,
          Content: {
            Simple: {
              Subject: { Data: subject, Charset: 'UTF-8' },
              Body: { Text: { Data: text, Charset: 'UTF-8' } },
            },
          },
        }),
        { abortSignal: signal },
      );
    },
  };
}
