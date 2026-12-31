import { createHash } from 'node:crypto';
import { normalizeEmail, type Member } from '@cloud-quezon/contract';

export const sha256 = (text: string) => createHash('sha256').update(text).digest('hex');

export const memberKey = (memberId: string) => ({ PK: `MEMBER#${memberId}`, SK: 'PROFILE' });
export const emailKey = (email: string) => ({
  PK: `EMAIL#${sha256(normalizeEmail(email))}`,
  SK: 'LOCK',
});
export const eventKey = (eventId: string) => ({ PK: `EVENT#${eventId}`, SK: 'META' });
export const registrationKey = (eventId: string, memberId: string) => ({
  PK: `EVENT#${eventId}`,
  SK: `REG#${memberId}`,
});
export const tokenKey = (tokenHash: string) => ({ PK: `TOKEN#${tokenHash}`, SK: 'META' });

/** Members by status, in sign-up order. */
export const memberIndex = (
  member: Pick<Member, 'memberId' | 'createdAt'>,
  status: Member['status'],
) => ({ GSI1PK: `MEMBER#${status}`, GSI1SK: `${member.createdAt}#${member.memberId}` });

/** Registrations of an event by status, in registration order. Cancelled ones are not indexed. */
export const registrationIndex = (
  eventId: string,
  memberId: string,
  status: 'RESERVED' | 'WAITING',
  registeredAt: string,
) => ({ GSI1PK: `EVENT#${eventId}#${status}`, GSI1SK: `${registeredAt}#${memberId}` });

/** All events by date. */
export const eventIndex = (eventId: string, date: string) => ({
  GSI1PK: 'EVENTS',
  GSI1SK: `${date}#${eventId}`,
});
