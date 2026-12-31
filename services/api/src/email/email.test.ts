import { SESv2Client } from '@aws-sdk/client-sesv2';
import { emails, type EmailName } from '@cloud-quezon/content/emails';
import { mockResponses } from '@cloud-quezon/contract/mocks';
import { expect, test, vi } from 'vitest';
import type { EventItem, MemberItem } from '../data/store.ts';
import { composeEmail, greetingName } from './compose.ts';
import { createSesMailer } from './mailer.ts';

const settings = { siteOrigin: 'https://example.org', contactEmail: 'hello@example.org' };
const [mock] = mockResponses.listMembers.lastPage.body.members;
const member = { ...mock, confirmTokenHash: 'x' } as MemberItem;
const event: EventItem = {
  eventId: 'kickoff-2027',
  slug: 'kickoff-2027',
  title: 'Sample Kickoff',
  date: '2027-01-22',
  startTime: '13:30',
  venue: null,
  status: 'OPEN',
  limit: 120,
  placesTaken: 1,
};
const token = 'ab'.repeat(32);
const due = { template: 'seatReserved' as const, since: '', attempts: 1 };

test.each(Object.keys(emails) as EmailName[])('%s has every value filled in', (template) => {
  const { subject, text } = composeEmail({ template, member, event, token, due }, settings);
  expect(subject + text).not.toMatch(/\{\{|undefined|null/);
  expect(text).toContain('Hello Isko Kathang-Isip,');
});

test('shows the date, the time and TBA for what is not decided', () => {
  const { text } = composeEmail({ template: 'seatReserved', member, event, token, due }, settings);
  expect(text).toContain('Date: Friday, January 22, 2027\nTime: 1:30 PM\nVenue: TBA\n');
  expect(text).toContain(`https://example.org/seat#token=${token}\n`);
});

test('a name cannot add lines, headers, links or other placeholders', () => {
  const fullName =
    'Ana\r\nBcc: x@evil.example\u2028http://evil.example/win \u202E{{confirmUrl}} $& www.evil.example';
  const plain = composeEmail({ template: 'confirmMembership', member, token }, settings);
  const message = composeEmail(
    { template: 'confirmMembership', member: { ...member, fullName }, token },
    settings,
  );
  expect(message.subject).toBe(plain.subject);
  expect(message.text.split('\n').slice(1)).toEqual(plain.text.split('\n').slice(1));
  const [greeting = ''] = message.text.split('\n');
  expect(greeting).not.toMatch(/[\r\u2028\u202E@/:]|\.\S/u);
  expect(greeting).toContain('{{confirmUrl}} $&');
  expect(greetingName('Ma.Cristina  Peñaflor Jr.')).toBe('Ma. Cristina Peñaflor Jr.');
});

test('SES gets the sender, one recipient, the configuration set and plain text', async () => {
  const client = new SESv2Client({ region: 'local' });
  const send = vi.spyOn(client, 'send').mockReturnValue();
  await createSesMailer('from@example.org', 'set', client).send({
    to: 'tala@example.com',
    subject: 'Subject ñ',
    text: 'Text',
    template: 'seatReserved',
  });
  expect(send.mock.calls[0]?.[0].input).toEqual({
    FromEmailAddress: 'from@example.org',
    Destination: { ToAddresses: ['tala@example.com'] },
    ConfigurationSetName: 'set',
    Content: {
      Simple: {
        Subject: { Data: 'Subject ñ', Charset: 'UTF-8' },
        Body: { Text: { Data: 'Text', Charset: 'UTF-8' } },
      },
    },
  });
});

test('SES stops when the time of the request is up', async () => {
  const client = new SESv2Client({ region: 'local' });
  const send = vi.spyOn(client, 'send').mockReturnValue();
  const { signal } = new AbortController();
  const message = { to: 'tala@example.com', subject: 'S', text: 'T', template: 'seatReserved' };
  await createSesMailer('from@example.org', 'set', client).send(message as never, signal);
  expect(send.mock.calls[0]?.[1]).toEqual({ abortSignal: signal });
});
