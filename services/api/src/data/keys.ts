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

/**
 * All members in sign-up order. The status is a plain attribute and not part of the key, so a
 * member who confirms while the list is being read is not shown twice or missed.
 */
export const memberIndex = ({ memberId, createdAt }: Pick<Member, 'memberId' | 'createdAt'>) => ({
  GSI1PK: 'MEMBERS',
  GSI1SK: `${createdAt}#${memberId}`,
});

/** An event's reserved and waiting registrations in registration order. Cancelled ones leave it. */
export const registrationIndex = (eventId: string, memberId: string, registeredAt: string) => ({
  GSI1PK: `EVENT#${eventId}#REGISTRATIONS`,
  GSI1SK: `${registeredAt}#${memberId}`,
});

/** All events by date. */
export const eventIndex = (eventId: string, date: string) => ({
  GSI1PK: 'EVENTS',
  GSI1SK: `${date}#${eventId}`,
});
