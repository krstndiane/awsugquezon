import { ScanCommand } from '@aws-sdk/lib-dynamodb';
import { eventIdSchema, memberIdSchema } from '@cloud-quezon/contract';
import { emailKey, eventKey, memberKey, registrationKey, tokenKey } from '../src/data/keys.ts';
import type { EventItem, MemberItem, RegistrationItem, Table } from '../src/data/store.ts';
import { hasEnded } from '../src/domain/events.ts';
import { endOfDay, pendingMs } from '../src/domain/time.ts';
import { countRegistrations } from './counters.ts';

type Item = Record<string, unknown> & { PK: string; SK: string };

/** The only code that may scan the table. It runs by hand, never in a Lambda function. */
async function readAll({ db, table }: Table) {
  const items: Item[] = [];
  let start: Record<string, unknown> | undefined;
  do {
    const page = await db.send(
      new ScanCommand({ TableName: table, ConsistentRead: true, ExclusiveStartKey: start }),
    );
    items.push(...((page.Items ?? []) as Item[]));
    start = page.LastEvaluatedKey;
  } while (start);
  return items;
}

const malformed = '(malformed)';
/** A damaged record can have anything anywhere, so only values of the expected form are printed. */
const memberIdOf = (value: unknown) =>
  memberIdSchema.safeParse(value).success ? String(value) : malformed;
const eventIdOf = (value: unknown) =>
  eventIdSchema.safeParse(value).success ? String(value) : malformed;
const isCount = (value: unknown) => Number.isInteger(value) && Number(value) >= 0;

const registrationStatuses = new Set<unknown>(['RESERVED', 'WAITING', 'CANCELLED', 'ATTENDED']);

/** Whether a record has the fields that the other checks use, and a key that matches them. */
const isMember = (item: Item) =>
  memberIdOf(item['memberId']) !== malformed &&
  item.PK === memberKey(String(item['memberId'])).PK &&
  (item['status'] === 'PENDING' || item['status'] === 'CONFIRMED') &&
  typeof item['email'] === 'string' &&
  typeof item['confirmTokenHash'] === 'string' &&
  (item['seatTokenHashes'] === undefined || item['seatTokenHashes'] instanceof Set) &&
  !Number.isNaN(Date.parse(String(item['createdAt'])));
const isEvent = (item: Item) =>
  eventIdOf(item['eventId']) !== malformed &&
  item.PK === eventKey(String(item['eventId'])).PK &&
  isCount(item['limit']) &&
  isCount(item['placesTaken']) &&
  (item['waitingCount'] === undefined || isCount(item['waitingCount'])) &&
  /^\d{4}-\d{2}-\d{2}$/.test(String(item['date'])) &&
  !Number.isNaN(endOfDay(String(item['date'])).getTime());
const isRegistration = (item: Item) => {
  const eventId = eventIdOf(item['eventId']);
  const memberId = memberIdOf(item['memberId']);
  const key = registrationKey(eventId, memberId);
  return (
    eventId !== malformed &&
    memberId !== malformed &&
    item.PK === key.PK &&
    item.SK === key.SK &&
    registrationStatuses.has(item['status'])
  );
};
const isLock = (item: Item) => memberIdOf(item['memberId']) !== malformed;
const isToken = (item: Item) =>
  memberIdOf(item['memberId']) !== malformed &&
  typeof item['expiresAtMs'] === 'number' &&
  (item['purpose'] === 'CONFIRM' ||
    (item['purpose'] === 'SEAT' && eventIdOf(item['eventId']) !== malformed));

interface TokenRecord {
  PK: string;
  memberId: string;
  purpose: 'CONFIRM' | 'SEAT';
  eventId?: string;
  expiresAtMs: number;
}

/** Everything in the table that does not fit together. The texts contain ids, never names or emails. */
export async function findProblems(table: Table): Promise<string[]> {
  const items = await readAll(table);
  const now = table.now();
  const problems: string[] = [];
  /** The records of one kind. Damaged ones are reported and take no part in the other checks. */
  const starting = <T>(kind: string, pk: string, sk: string, isValid: (item: Item) => boolean) => {
    const found = items.filter(({ PK, SK }) => PK.startsWith(pk) && SK.startsWith(sk));
    const valid = found.filter(isValid);
    for (const item of found) {
      if (valid.includes(item)) continue;
      const ids = [
        ...('memberId' in item ? [`member ${memberIdOf(item['memberId'])}`] : []),
        ...('eventId' in item ? [`event ${eventIdOf(item['eventId'])}`] : []),
      ].join(', ');
      problems.push(`${kind}: malformed record${ids && `, ${ids}`}`);
    }
    return valid as unknown as T[];
  };
  const members = starting<MemberItem>('Member', 'MEMBER#', 'PROFILE', isMember);
  const locks = starting<Item & { memberId: string }>('Email lock', 'EMAIL#', 'LOCK', isLock);
  const events = starting<EventItem>('Event', 'EVENT#', 'META', isEvent);
  const registrations = starting<RegistrationItem>(
    'Registration',
    'EVENT#',
    'REG#',
    isRegistration,
  );
  const tokens = starting<TokenRecord>('Token', 'TOKEN#', 'META', isToken);
  const memberById = new Map(members.map((member) => [member.memberId, member]));
  const lockByKey = new Map(locks.map((lock) => [lock.PK, lock]));
  const eventById = new Map(events.map((event) => [event.eventId, event]));
  const tokenByKey = new Map(tokens.map((token) => [token.PK, token]));

  for (const event of events) {
    const name = `Event ${event.eventId}`;
    const { placesTaken: taken, waitingCount: waiting } = countRegistrations(
      registrations.filter(({ eventId }) => eventId === event.eventId),
    );
    if (event.placesTaken !== taken) {
      problems.push(`${name}: placesTaken is ${event.placesTaken}, but ${taken} places are taken`);
    }
    if ((event.waitingCount ?? 0) !== waiting) {
      problems.push(
        `${name}: waitingCount is ${event.waitingCount ?? 0}, but ${waiting} people are waiting`,
      );
    }
    if (taken > event.limit) {
      problems.push(`${name}: ${taken} places are taken, over the limit of ${event.limit}`);
    }
    if (waiting > 0 && taken < event.limit && !hasEnded(event, now)) {
      problems.push(
        `${name}: ${waiting} people are waiting while ${event.limit - taken} places are free`,
      );
    }
  }
  for (const { eventId, memberId } of registrations) {
    if (!eventById.has(eventId)) problems.push(`Registration of ${memberId}: no event ${eventId}`);
    const member = memberById.get(memberId);
    if (!member) problems.push(`Registration for ${eventId}: no member ${memberId}`);
    else if (member.status !== 'CONFIRMED') {
      problems.push(`Registration for ${eventId}: member ${memberId} is not confirmed`);
    }
  }
  for (const { memberId, email } of members) {
    const lock = lockByKey.get(emailKey(email).PK);
    if (!lock) problems.push(`Member ${memberId}: no email lock`);
    else if (lock.memberId !== memberId) {
      problems.push(`Member ${memberId}: the email lock belongs to member ${lock.memberId}`);
    }
  }
  for (const { PK, memberId } of locks) {
    const member = memberById.get(memberId);
    if (!member) problems.push(`Email lock: no member ${memberId}`);
    else if (emailKey(member.email).PK !== PK) {
      problems.push(`Email lock: member ${memberId} has a different email`);
    }
  }
  problems.push(...findLinkProblems());
  return problems;

  /** Every token against its member and registration, and every link of a member against its token. */
  function findLinkProblems() {
    const found: string[] = [];
    const registered = new Set(registrations.map((r) => `${r.eventId} ${r.memberId}`));
    for (const { PK, memberId, purpose, eventId = '', expiresAtMs } of tokens) {
      const name = `Token (${purpose})`;
      const member = memberById.get(memberId);
      if (!member) {
        // Cleanup leaves the expired link of an unconfirmed person for DynamoDB to remove.
        if (purpose === 'SEAT' || expiresAtMs > now.getTime()) {
          found.push(`${name}: no member ${memberId}`);
        }
        continue;
      }
      const hashes =
        purpose === 'SEAT' ? [...(member.seatTokenHashes ?? [])] : [member.confirmTokenHash];
      if (!hashes.some((hash) => tokenKey(hash).PK === PK)) {
        found.push(`${name}: the profile of member ${memberId} does not have it`);
      }
      if (purpose === 'SEAT' && !registered.has(`${eventId} ${memberId}`)) {
        found.push(`${name}: member ${memberId} has no registration for ${eventId}`);
      }
    }

    for (const { memberId, createdAt, confirmTokenHash, seatTokenHashes } of members) {
      const check = (link: string, purpose: string, hash: string, expired: boolean) => {
        const token = tokenByKey.get(tokenKey(hash).PK);
        // DynamoDB removes expired tokens, so a missing one is only wrong before that.
        if (!token) {
          if (!expired) found.push(`Member ${memberId}: ${link} is missing`);
        } else if (token.memberId !== memberId || token.purpose !== purpose) {
          found.push(`Member ${memberId}: ${link} belongs to someone else`);
        }
      };
      const linkEnd = Date.parse(createdAt) + pendingMs;
      check('the confirmation token record', 'CONFIRM', confirmTokenHash, linkEnd <= now.getTime());
      // The profile does not say which event a link is for.
      const theirs = events.filter(({ eventId }) => registered.has(`${eventId} ${memberId}`));
      const ended = (theirs.length > 0 ? theirs : events).every((event) => hasEnded(event, now));
      for (const hash of seatTokenHashes ?? []) {
        check('a seat token record', 'SEAT', hash, ended);
      }
    }
    return found;
  }
}
