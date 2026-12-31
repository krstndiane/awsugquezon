import { randomBytes, randomUUID } from 'node:crypto';
import { privacyNoticeVersion } from '@cloud-quezon/content';
import type { Seat, ValidJoinRequest } from '@cloud-quezon/contract';
import { RetriesUsedUp, retryLostRaces } from '../data/conflicts.ts';
import { emailKey, memberIndex, memberKey, registrationKey, tokenKey } from '../data/keys.ts';
import {
  getItem,
  getMember,
  getRegistration,
  queryAll,
  transact,
  type Change,
  type MemberItem,
  type Store,
} from '../data/store.ts';
import { auditPut } from './audit.ts';
import { eventDetails, kickoffEventId, takesRegistrations } from './events.ts';
import { ApiFailure } from './failure.ts';
import {
  planRegistration,
  planRelease,
  requireEvent,
  seatToken,
  type SeatNotice,
} from './seats.ts';
import { pendingMs } from './time.ts';
import { createToken, readToken } from './tokens.ts';

export type JoinNotice =
  | { template: 'confirmMembership'; member: MemberItem; token: string }
  | { template: 'alreadyRegistered'; member: MemberItem };

/** How long a sign-up may start new attempts. The rest of its fixed answer time is for the email. */
export const joinRetryMs = 800;

/**
 * Saves a sign-up, or replaces an unconfirmed one. A confirmed member stays exactly the same. Null
 * means another sign-up for the same email won, and its email is on the way.
 *
 * New, pending and confirmed addresses must be impossible to tell apart, also while DynamoDB is
 * slow or refuses writes. So each takes two reads and one transaction of two conditional writes and
 * two changes to tokens, even where a change has no effect.
 */
export async function join(store: Store, request: ValidJoinRequest): Promise<JoinNotice | null> {
  const lockKey = emailKey(request.email);
  const newMemberId = randomUUID();
  const findExisting = async () => {
    const lock = await getItem<{ memberId: string }>(store, lockKey);
    const memberId = lock?.memberId ?? newMemberId;
    return { lock, memberId, existing: await getMember(store, memberId) };
  };
  /** The confirmation link that worked when this request began, if any. */
  let firstSeen: { hash: string | undefined } | undefined;

  const save = async (): Promise<JoinNotice> => {
    const { lock, memberId, existing } = await findExisting();
    firstSeen ??= { hash: existing?.confirmTokenHash };
    const putLockAndMember = (member: MemberItem): Change[] => [
      {
        Put: {
          TableName: store.table,
          Item: { ...lockKey, memberId },
          ...(lock
            ? {
                ConditionExpression: 'memberId = :memberId',
                ExpressionAttributeValues: { ':memberId': memberId },
              }
            : { ConditionExpression: 'attribute_not_exists(PK)' }),
        },
      },
      {
        Put: {
          TableName: store.table,
          Item: { ...memberKey(memberId), ...memberIndex(member), ...member },
          ...(existing ? unchanged(existing) : { ConditionExpression: 'attribute_not_exists(PK)' }),
        },
      },
    ];
    const deleteToken = (hash: string): Change => ({
      Delete: { TableName: store.table, Key: tokenKey(hash) },
    });

    if (existing?.status === 'CONFIRMED') {
      // Writes back what was read, and deletes tokens that do not exist.
      await transact(store, [
        ...putLockAndMember(existing),
        deleteToken(unusedHash()),
        deleteToken(unusedHash()),
      ]);
      return { template: 'alreadyRegistered', member: existing };
    }

    const now = store.now();
    const time = now.toISOString();
    const { token, hash, put } = createToken(
      store,
      { purpose: 'CONFIRM', memberId },
      new Date(now.getTime() + pendingMs),
    );
    const member: MemberItem = {
      memberId,
      status: 'PENDING',
      fullName: request.fullName,
      email: request.email,
      occupation: request.occupation,
      organization: request.organization,
      municipality: request.municipality,
      awsExperience: request.awsExperience,
      topicInterest: request.topicInterest || null,
      isUnder18: request.isUnder18,
      attendKickoff: request.attendKickoff,
      emailUpdates: request.emailUpdates,
      privacyNoticeVersion,
      privacyConsentAt: time,
      createdAt: time,
      confirmedAt: null,
      confirmTokenHash: hash,
    };
    await transact(store, [
      ...putLockAndMember(member),
      put,
      deleteToken(existing?.confirmTokenHash ?? unusedHash()),
    ]);
    return { template: 'confirmMembership', member, token };
  };

  try {
    const until = performance.now() + joinRetryMs;
    return await retryLostRaces(store, save, { until, longestPauseMs: 100 });
  } catch (error) {
    if (!(error instanceof RetriesUsedUp) || !error.lostRace) throw error;
    const { existing } = await findExisting();
    if (existing?.status !== 'PENDING' || existing.confirmTokenHash === firstSeen?.hash) {
      throw error;
    }
    return null;
  }
}

/** Looks like a token's hash, but no token has it. */
const unusedHash = () => randomBytes(32).toString('hex');

/** The member still has the status and every link that were read. */
const unchanged = (member: MemberItem) => ({
  ConditionExpression: `#status = :status AND confirmTokenHash = :confirmTokenHash AND ${
    member.seatTokenHashes
      ? 'seatTokenHashes = :seatTokenHashes'
      : 'attribute_not_exists(seatTokenHashes)'
  }`,
  ExpressionAttributeNames: { '#status': 'status' },
  ExpressionAttributeValues: {
    ':status': member.status,
    ':confirmTokenHash': member.confirmTokenHash,
    ...(member.seatTokenHashes && { ':seatTokenHashes': member.seatTokenHashes }),
  },
});

export interface Confirmation {
  alreadyConfirmed: boolean;
  seat: Seat | null;
  notices: SeatNotice[];
}

/** Confirms the member and registers them for the kickoff in one transaction. */
export async function confirm(store: Store, token: string): Promise<Confirmation> {
  const { memberId, hash } = await readToken(store, token, 'CONFIRM');
  return retryLostRaces(store, async () => {
    const member = await getMember(store, memberId);
    if (member?.confirmTokenHash !== hash) throw new ApiFailure('TOKEN_INVALID');
    const event = member.attendKickoff ? await requireEvent(store, kickoffEventId) : null;

    if (member.status === 'CONFIRMED') {
      const registration = event && (await getRegistration(store, event.eventId, memberId));
      return {
        alreadyConfirmed: true,
        seat: registration ? { event: eventDetails(event), status: registration.status } : null,
        notices: [],
      };
    }

    const now = store.now();
    const confirmMember = (seatTokenHash?: string): Change => {
      const { ConditionExpression, ExpressionAttributeNames, ExpressionAttributeValues } =
        unchanged(member);
      return {
        Update: {
          TableName: store.table,
          Key: memberKey(memberId),
          UpdateExpression: `SET #status = :confirmed, confirmedAt = :now${
            seatTokenHash ? ' ADD seatTokenHashes :seatTokenHash' : ''
          }`,
          ConditionExpression,
          ExpressionAttributeNames,
          ExpressionAttributeValues: {
            ...ExpressionAttributeValues,
            ':confirmed': 'CONFIRMED',
            ':now': now.toISOString(),
            ...(seatTokenHash && { ':seatTokenHash': new Set([seatTokenHash]) }),
          },
        },
      };
    };

    if (!event || !takesRegistrations(event, now)) {
      await transact(store, [confirmMember()]);
      return { alreadyConfirmed: false, seat: null, notices: [] };
    }

    const { status, emailDue, changes } = planRegistration(store, event, memberId);
    const link = seatToken(store, event, memberId);
    await transact(store, [confirmMember(link.hash), ...changes, link.put]);
    return {
      alreadyConfirmed: false,
      seat: { event: eventDetails(event), status },
      notices: [
        {
          template: emailDue.template,
          member,
          event,
          token: link.token,
          due: emailDue,
        },
      ],
    };
  });
}

/**
 * Deletes the member, email lock, tokens and registration, and frees any seat. Repeating it changes
 * nothing. Call `promoteWaiting` after it.
 */
export async function deleteMember(store: Store, memberId: string, who: string): Promise<void> {
  await retryLostRaces(store, async () => {
    const member = await getMember(store, memberId);
    if (!member) return;
    const registration = await getRegistration(store, kickoffEventId, memberId);

    const TableName = store.table;
    const changes: Change[] = [
      { Delete: { TableName, Key: memberKey(memberId), ...unchanged(member) } },
      { Delete: { TableName, Key: emailKey(member.email) } },
      ...[member.confirmTokenHash, ...(member.seatTokenHashes ?? [])].map((hash) => ({
        Delete: { TableName, Key: tokenKey(hash) },
      })),
      { Put: auditPut(store, { who, action: 'DELETE_MEMBER', target: memberId }) },
    ];
    if (registration) {
      if (registration.status !== 'CANCELLED') changes.push(planRelease(store, registration));
      changes.push({
        Delete: {
          TableName,
          Key: registrationKey(kickoffEventId, memberId),
          ConditionExpression: '#status = :status',
          ExpressionAttributeNames: { '#status': 'status' },
          ExpressionAttributeValues: { ':status': registration.status },
        },
      });
    }
    await transact(store, changes);
  });
}

/**
 * Deletes sign-ups that were not confirmed within 7 days, with their email locks. The expired
 * token holds no personal data and stays until DynamoDB removes it, so its link still says "expired".
 */
export async function deleteUnconfirmed(store: Store): Promise<number> {
  const cutoff = new Date(store.now().getTime() - pendingMs).toISOString();
  const expired = await queryAll<MemberItem>(store, {
    IndexName: 'GSI1',
    // "~" sorts after "#", so a sign-up made exactly 7 days ago is included.
    KeyConditionExpression: 'GSI1PK = :members AND GSI1SK < :cutoff',
    FilterExpression: '#status = :pending',
    ExpressionAttributeNames: { '#status': 'status' },
    ExpressionAttributeValues: {
      ':members': 'MEMBERS',
      ':cutoff': `${cutoff}~`,
      ':pending': 'PENDING',
    },
  });
  let deleted = 0;
  for (const member of expired) {
    const removed = await retryLostRaces(store, async () => {
      // The index can be behind: the person may have confirmed or signed up again since.
      const current = await getMember(store, member.memberId);
      if (current?.status !== 'PENDING' || current.createdAt > cutoff) return false;
      const TableName = store.table;
      await transact(store, [
        { Delete: { TableName, Key: memberKey(member.memberId), ...unchanged(current) } },
        { Delete: { TableName, Key: emailKey(current.email) } },
        {
          Put: auditPut(store, {
            who: 'system:cleanup',
            action: 'DELETE_UNCONFIRMED_MEMBER',
            target: member.memberId,
          }),
        },
      ]);
      return true;
    });
    if (removed) deleted += 1;
  }
  return deleted;
}
