import { fill, labels } from '@cloud-quezon/content';
import { emails, type EmailName } from '@cloud-quezon/content/emails';
import { buildTokenLink } from '@cloud-quezon/contract';
import type { JoinNotice } from '../domain/membership.ts';
import type { SeatNotice } from '../domain/seats.ts';

export interface EmailMessage {
  to: string;
  subject: string;
  text: string;
  template: EmailName;
}

export interface EmailSettings {
  siteOrigin: string;
  contactEmail: string;
}

export type Notice = JoinNotice | SeatNotice;

/** One line without control, line-separator or invisible direction characters. */
const oneLine = (text: string) => text.replace(/[\s\p{Cc}\p{Cf}\p{Zl}\p{Zp}]+/gu, ' ').trim();

/**
 * Anyone can type any name next to any address, so a name must not add lines or carry a link.
 * "Ma.Cristina" becomes "Ma. Cristina", and "http://shop.example" becomes "http shop. example".
 */
export const greetingName = (name: string) =>
  oneLine(name.replace(/[/\\:@<>[\]]+/g, ' ').replace(/[.．。｡](?=\S)/g, '. '));

const longDate = new Intl.DateTimeFormat('en-US', { dateStyle: 'full', timeZone: 'UTC' });
const clockTime = new Intl.DateTimeFormat('en-US', { timeStyle: 'short', timeZone: 'UTC' });

export function composeEmail(notice: Notice, settings: EmailSettings): EmailMessage {
  const { siteOrigin, contactEmail } = settings;
  const values: Record<string, string> = {
    fullName: greetingName(notice.member.fullName),
    contactEmail,
    eventsUrl: new URL('/events', siteOrigin).href,
    privacyUrl: new URL('/privacy', siteOrigin).href,
  };
  if (notice.template === 'confirmMembership') {
    values['confirmUrl'] = buildTokenLink(siteOrigin, '/confirm', notice.token);
  }
  if ('event' in notice) {
    const { event } = notice;
    values['eventName'] = oneLine(event.title);
    values['eventDate'] = longDate.format(new Date(`${event.date}T00:00:00Z`));
    values['eventTime'] = event.startTime
      ? oneLine(clockTime.format(new Date(`${event.date}T${event.startTime}:00Z`)))
      : labels.tba;
    values['venue'] = event.venue ? oneLine(event.venue) : labels.tba;
    if ('token' in notice) values['seatUrl'] = buildTokenLink(siteOrigin, '/seat', notice.token);
  }
  const { subject, text } = emails[notice.template];
  return {
    to: notice.member.email,
    subject: fill(subject, values),
    text: fill(text, values),
    template: notice.template,
  };
}
