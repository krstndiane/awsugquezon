import { SESv2Client, SendEmailCommand } from '@aws-sdk/client-sesv2';
import { errorName, logProblem } from '../log.ts';
import { composeEmail, type EmailMessage, type EmailSettings, type Notice } from './compose.ts';

export interface Mailer {
  send(message: EmailMessage): Promise<void>;
}

export interface Mail extends EmailSettings {
  mailer: Mailer;
}

export function createSesMailer(
  from: string,
  configurationSet: string,
  client = new SESv2Client({ requestHandler: { connectionTimeout: 2000, requestTimeout: 5000 } }),
): Mailer {
  return {
    async send({ to, subject, text }) {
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
      );
    },
  };
}

/** The change is already saved, so a failed email is logged for the alarm and not thrown. */
export async function sendNotices(mail: Mail, notices: Notice[]) {
  await Promise.all(
    notices.map(async (notice) => {
      try {
        await mail.mailer.send(composeEmail(notice, mail));
      } catch (error) {
        // The alarm counts this exact word (docs/INTERFACES.md).
        logProblem('EMAIL_SEND_FAILED', { template: notice.template, error: errorName(error) });
      }
    }),
  );
}
