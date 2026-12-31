import { ScanCommand } from '@aws-sdk/lib-dynamodb';
import { emailKey } from '../src/data/keys.ts';
import type { EventItem, MemberItem, RegistrationItem, Table } from '../src/data/store.ts';
import { hasEnded } from '../src/domain/events.ts';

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

/** Everything in the table that does not fit together. The texts contain ids, never names or emails. */
export async function findProblems(table: Table): Promise<string[]> {
  const items = await readAll(table);
  const now = table.now();
  const starting = <T>(pk: string, sk: string) =>
    items.filter(({ PK, SK }) => PK.startsWith(pk) && SK.startsWith(sk)) as unknown as T[];
  const members = starting<MemberItem>('MEMBER#', 'PROFILE');
  const locks = starting<Item & { memberId: string }>('EMAIL#', 'LOCK');
  const events = starting<EventItem>('EVENT#', 'META');
  const registrations = starting<RegistrationItem>('EVENT#', 'REG#');
  const tokens = starting<{ memberId: string; purpose: string; expiresAtMs: number }>(
    'TOKEN#',
    'META',
  );
  const memberById = new Map(members.map((member) => [member.memberId, member]));
  const lockByKey = new Map(locks.map((lock) => [lock.PK, lock]));
  const problems: string[] = [];

  for (const event of events) {
    const name = `Event ${event.eventId}`;
    const count = (...statuses: RegistrationItem['status'][]) =>
      registrations.filter((r) => r.eventId === event.eventId && statuses.includes(r.status))
        .length;
    const taken = count('RESERVED', 'ATTENDED');
    const waiting = count('WAITING');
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
  const eventIds = new Set(events.map(({ eventId }) => eventId));
  for (const { eventId, memberId } of registrations) {
    if (!eventIds.has(eventId)) problems.push(`Registration of ${memberId}: no event ${eventId}`);
    if (!memberById.has(memberId)) {
      problems.push(`Registration for ${eventId}: no member ${memberId}`);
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
  for (const { memberId, purpose, expiresAtMs } of tokens) {
    // Cleanup leaves expired tokens for DynamoDB to remove, so those are expected.
    if (!memberById.has(memberId) && expiresAtMs > now.getTime()) {
      problems.push(`Token (${purpose}): no member ${memberId}`);
    }
  }
  return problems;
}
