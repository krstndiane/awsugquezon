import { memberCsvColumns, memberIdSchema } from '@cloud-quezon/contract';
import {
  emailKey,
  memberIndex,
  memberKey,
  registrationIndex,
  registrationKey,
} from '../src/data/keys.ts';
import {
  getItem,
  getMember,
  getRegistration,
  queryAll,
  transact,
  type Change,
  type MemberItem,
  type RegistrationItem,
  type Store,
} from '../src/data/store.ts';
import { auditPut, type AuditEntry } from '../src/domain/audit.ts';
import { hasEnded, kickoffEventId } from '../src/domain/events.ts';
import { pendingMs } from '../src/domain/time.ts';
import { counterUpdate, describeCounters, readCounters, storedCounters } from './counters.ts';

/** The restore must not go on. The message contains ids only. */
export class Refused extends Error {}

type AuditItem = AuditEntry & { PK: string; SK: string };

/** Every audit entry since a time, month by month. An error stops the restore. */
async function readAudit(store: Store, since: string) {
  const entries: AuditItem[] = [];
  const last = store.now().toISOString().slice(0, 7);
  for (let month = since.slice(0, 7); month <= last; month = nextMonth(month)) {
    entries.push(
      ...(await queryAll<AuditItem>(store, {
        KeyConditionExpression: 'PK = :month',
        ExpressionAttributeValues: { ':month': `AUDIT#${month}` },
        ConsistentRead: true,
      })),
    );
  }
  return entries;
}

function nextMonth(month: string) {
  const [year = 0, number = 0] = month.split('-').map(Number);
  return new Date(Date.UTC(year, number, 1)).toISOString().slice(0, 7);
}

/** True if the audit log says this member was deleted. Refuses to answer from an incomplete log. */
async function wasDeleted(live: Store, copy: Store, member: MemberItem) {
  // A member cannot have been deleted before the sign-up in the copy.
  let liveAudit: AuditItem[];
  let copyAudit: AuditItem[];
  try {
    [liveAudit, copyAudit] = await Promise.all([
      readAudit(live, member.createdAt),
      readAudit(copy, member.createdAt),
    ]);
  } catch {
    throw new Refused('The audit log could not be read completely.');
  }
  // Entries are never removed, so one that only the copy has means that the live log lost some.
  const known = new Set(liveAudit.map(({ PK, SK }) => `${PK} ${SK}`));
  if (copyAudit.some(({ PK, SK }) => !known.has(`${PK} ${SK}`))) {
    throw new Refused(
      'The audit log is incomplete: the copy has entries that the live table lacks.',
    );
  }
  return liveAudit.some(
    ({ action, target }) =>
      target === member.memberId &&
      (action === 'DELETE_MEMBER' || action === 'DELETE_UNCONFIRMED_MEMBER'),
  );
}

export interface RestorePlan {
  /** What will be restored, with ids only. Empty if nothing is missing. */
  lines: string[];
  save: () => Promise<void>;
}

/** Works out what one member is missing in the live table. Nothing is written until `save`. */
export async function planRestore(
  live: Store,
  copyTable: string,
  memberId: string,
  { deletionWasAMistake = false } = {},
): Promise<RestorePlan> {
  if (!memberIdSchema.safeParse(memberId).success)
    throw new Refused('--member is not a member id.');
  if (copyTable === live.table)
    throw new Refused('The copy and the live table are the same table.');
  const copy: Store = { ...live, table: copyTable };
  const now = live.now();

  const [saved, savedRegistration, liveMember, liveRegistration] = await Promise.all([
    getMember(copy, memberId),
    getRegistration(copy, kickoffEventId, memberId),
    getMember(live, memberId),
    getRegistration(live, kickoffEventId, memberId),
  ]);
  if (!saved) throw new Refused(`The copy has no member ${memberId}.`);
  const member = liveMember ?? saved;

  const lockKey = emailKey(member.email);
  const lock = await getItem<{ memberId: string }>(live, lockKey);
  if (lock && lock.memberId !== memberId) {
    throw new Refused(`The email of ${memberId} now belongs to member ${lock.memberId}.`);
  }

  // People register when they confirm, so an unconfirmed member has nothing to restore here.
  const registration =
    member.status === 'CONFIRMED' && !liveRegistration ? savedRegistration : undefined;
  if (liveMember && lock && !registration) {
    return { lines: [], save: () => Promise.resolve() };
  }

  if (!lock) {
    // The lock is missing, so look for a member who uses the email without one.
    const members = await queryAll<MemberItem>(live, {
      IndexName: 'GSI1',
      KeyConditionExpression: 'GSI1PK = :members',
      ExpressionAttributeValues: { ':members': memberIndex(member).GSI1PK },
    });
    const other = members.find(
      (item) => item.memberId !== memberId && emailKey(item.email).PK === lockKey.PK,
    );
    if (other) {
      throw new Refused(`The email of ${memberId} now belongs to member ${other.memberId}.`);
    }
  }
  if (
    member.status === 'PENDING' &&
    new Date(member.createdAt).getTime() + pendingMs <= now.getTime()
  ) {
    throw new Refused(`Member ${memberId} did not confirm within 7 days.`);
  }
  const deleted = await wasDeleted(live, copy, saved);
  if (deleted && !deletionWasAMistake) {
    throw new Refused(
      `The audit log says that member ${memberId} was deleted. Only if that was a mistake, add --deletion-was-a-mistake.`,
    );
  }

  const TableName = live.table;
  const isNew = { ConditionExpression: 'attribute_not_exists(PK)' };
  const lines: string[] = [];
  const restored: string[] = [];
  const changes: Change[] = [];

  if (liveMember) {
    changes.push({
      ConditionCheck: {
        TableName,
        Key: memberKey(memberId),
        ConditionExpression: 'confirmTokenHash = :hash',
        ExpressionAttributeValues: { ':hash': liveMember.confirmTokenHash },
      },
    });
  } else {
    // The token hashes stay, so that a later deletion also removes tokens that still exist.
    const { confirmTokenHash, seatTokenHashes } = saved;
    const profile = Object.fromEntries(memberCsvColumns.map((name) => [name, saved[name]]));
    changes.push({
      Put: {
        TableName,
        Item: {
          ...memberKey(memberId),
          ...memberIndex(saved),
          ...profile,
          confirmTokenHash,
          seatTokenHashes,
        },
        ...isNew,
      },
    });
    restored.push('profile');
    lines.push(`Profile of ${memberId}: restore, ${saved.status}`);
    if (saved.status === 'PENDING') {
      lines.push('  An old confirmation link may not work. The person can sign up again.');
    }
  }
  if (!lock) {
    changes.push({ Put: { TableName, Item: { ...lockKey, memberId }, ...isNew } });
    restored.push('lock');
    lines.push(`Email lock of ${memberId}: restore`);
  }
  if (registration) {
    changes.push(...(await planRegistration(live, registration, lines)));
    restored.push('registration');
  }
  changes.push({
    Put: auditPut(live, {
      who: 'script:restore:member',
      action: 'RESTORE_MEMBER',
      target: memberId,
      details: { restored: restored.join(' '), ...(deleted && { deletionWasAMistake: 'yes' }) },
    }),
  });
  return { lines, save: () => transact(live, changes) };
}

async function planRegistration(live: Store, saved: RegistrationItem, lines: string[]) {
  const { eventId, memberId, registeredAt } = saved;
  const key = registrationKey(eventId, memberId);
  const put = (item: RegistrationItem, index = {}): Change => ({
    Put: {
      TableName: live.table,
      Item: { ...key, ...index, ...item },
      ConditionExpression: 'attribute_not_exists(PK)',
    },
  });
  if (saved.status === 'CANCELLED') {
    lines.push(`Registration of ${memberId} for ${eventId}: restore as CANCELLED`);
    return [put({ eventId, memberId, registeredAt, status: 'CANCELLED' })];
  }

  const found = await readCounters(live, eventId);
  if (!found) throw new Refused(`The live table has no event ${eventId}.`);
  const { event, actual } = found;
  // Decided on the registrations themselves: if only this one was lost, the counter still has it.
  const hadSeat = saved.status !== 'WAITING';
  const free = actual.placesTaken < event.limit && actual.waitingCount === 0;
  const status = hadSeat && free ? ('RESERVED' as const) : ('WAITING' as const);
  const counters = {
    placesTaken: actual.placesTaken + (status === 'RESERVED' ? 1 : 0),
    waitingCount: actual.waitingCount + (status === 'WAITING' ? 1 : 0),
  };
  lines.push(
    `Registration of ${memberId} for ${eventId}: it was ${saved.status}, restore as ${status}`,
    ...describeCounters(storedCounters(event), counters),
  );
  const restored: RegistrationItem = { eventId, memberId, registeredAt, status };
  if (!hasEnded(event, live.now())) {
    // No attempt was made yet. Cleanup makes the first one, with a new link.
    restored.emailDue = {
      template: status === 'RESERVED' ? 'seatReserved' : 'waitingList',
      since: live.now().toISOString(),
      attempts: 0,
    };
    lines.push('  Cleanup will send a new link.');
  }
  return [
    put(restored, registrationIndex(eventId, memberId, registeredAt)),
    { Update: counterUpdate(live, event, counters) },
  ];
}
