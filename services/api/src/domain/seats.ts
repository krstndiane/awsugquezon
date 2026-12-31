import type { Seat } from '@cloud-quezon/contract';
import { ConditionalCheckFailedException } from '@aws-sdk/client-dynamodb';
import { UpdateCommand, type UpdateCommandInput } from '@aws-sdk/lib-dynamodb';
import { LostRace, retryLostRaces } from '../data/conflicts.ts';
import { eventKey, memberKey, registrationIndex, registrationKey } from '../data/keys.ts';
import {
  getEvent,
  getMember,
  getRegistration,
  limits,
  queryAll,
  transact,
  type Change,
  type EmailDue,
  type EventItem,
  type MemberItem,
  type RegistrationItem,
  type Store,
  type TicketTemplate,
} from '../data/store.ts';
import { errorCode, logProblem } from '../log.ts';
import { eventDetails, hasEnded, hasFreePlace } from './events.ts';
import { ApiFailure } from './failure.ts';
import { endOfDay } from './time.ts';
import { createToken, readToken } from './tokens.ts';

/** Emails to send once the change is saved. */
export interface TicketNotice {
  template: TicketTemplate;
  member: MemberItem;
  event: EventItem;
  /** For the link. */
  token: string;
  /** Saved with the registration until the email is sent. */
  due: EmailDue;
}
export interface CancelledNotice {
  template: 'seatCancelled';
  member: MemberItem;
  event: EventItem;
}
export type SeatNotice = TicketNotice | CancelledNotice;

export const seatToken = (store: Store, event: EventItem, memberId: string) =>
  createToken(store, { purpose: 'SEAT', memberId, eventId: event.eventId }, endOfDay(event.date));

/** Keeps the token's hash with the member, so that deletion finds it. */
const addSeatToken = (store: Store, memberId: string, hash: string): Change => ({
  Update: {
    TableName: store.table,
    Key: memberKey(memberId),
    UpdateExpression: 'ADD seatTokenHashes :hash',
    ConditionExpression: 'attribute_exists(PK)',
    ExpressionAttributeValues: { ':hash': new Set([hash]) },
  },
});

/** Counts one more person and adds the registration. Fails if the event changed since it was read. */
export function planRegistration(store: Store, event: EventItem, memberId: string) {
  const status = hasFreePlace(event) ? ('RESERVED' as const) : ('WAITING' as const);
  const registeredAt = store.now().toISOString();
  const emailDue: EmailDue = {
    template: status === 'RESERVED' ? 'seatReserved' : 'waitingList',
    since: registeredAt,
    attempts: 1,
  };
  const { eventId } = event;
  const count: Change = {
    Update: {
      TableName: store.table,
      Key: eventKey(eventId),
      ...(status === 'RESERVED'
        ? {
            UpdateExpression: 'ADD placesTaken :one',
            ConditionExpression:
              '#status = :open AND placesTaken < #limit AND (attribute_not_exists(waitingCount) OR waitingCount = :zero)',
          }
        : {
            UpdateExpression: 'ADD waitingCount :one',
            ConditionExpression:
              '#status = :open AND (placesTaken >= #limit OR waitingCount > :zero)',
          }),
      ExpressionAttributeNames: { '#status': 'status', '#limit': 'limit' },
      ExpressionAttributeValues: { ':open': 'OPEN', ':one': 1, ':zero': 0 },
    },
  };
  const registration: RegistrationItem = { eventId, memberId, status, registeredAt, emailDue };
  const put: Change = {
    Put: {
      TableName: store.table,
      Item: {
        ...registrationKey(eventId, memberId),
        ...registrationIndex(eventId, memberId, registeredAt),
        ...registration,
      },
      ConditionExpression: 'attribute_not_exists(PK)',
    },
  };
  return { status, emailDue, changes: [count, put] };
}

/** Gives up a registration's place. The caller changes the registration in the same transaction. */
export function planRelease(store: Store, { eventId, status }: RegistrationItem): Change {
  const counter = status === 'WAITING' ? 'waitingCount' : 'placesTaken';
  return {
    Update: {
      TableName: store.table,
      Key: eventKey(eventId),
      UpdateExpression: `ADD ${counter} :minusOne`,
      ConditionExpression: `${counter} > :zero`,
      ExpressionAttributeValues: { ':minusOne': -1, ':zero': 0 },
    },
  };
}

/** Each promotion takes three changes, and a transaction holds at most 100. */
const promotionsAtOnce = 25;

/** Longer than any request, so it only runs out when a function stopped halfway. */
const promotionMs = 30_000;

const updateEvent = (store: Store, eventId: string, update: Partial<UpdateCommandInput>) =>
  store.db.send(
    new UpdateCommand({ TableName: store.table, Key: eventKey(eventId), ...update }),
    limits(store),
  );

/** False if another request is already giving out places. */
async function startPromoting(store: Store, eventId: string) {
  const now = store.now();
  try {
    await updateEvent(store, eventId, {
      UpdateExpression: 'SET promotingUntil = :until',
      ConditionExpression: 'attribute_not_exists(promotingUntil) OR promotingUntil < :now',
      ExpressionAttributeValues: {
        ':until': new Date(now.getTime() + promotionMs).toISOString(),
        ':now': now.toISOString(),
      },
    });
    return true;
  } catch (error) {
    if (error instanceof ConditionalCheckFailedException) return false;
    throw error;
  }
}

/**
 * False if a place became free since the last look. The check and the write are one step, so a
 * request that left its place to this one can rely on it being given out.
 */
async function stopPromoting(store: Store, eventId: string) {
  try {
    await updateEvent(store, eventId, {
      UpdateExpression: 'REMOVE promotingUntil',
      ConditionExpression:
        'attribute_not_exists(waitingCount) OR waitingCount = :zero OR placesTaken >= #limit',
      ExpressionAttributeNames: { '#limit': 'limit' },
      ExpressionAttributeValues: { ':zero': 0 },
    });
    return true;
  } catch (error) {
    if (error instanceof ConditionalCheckFailedException) return false;
    throw error;
  }
}

/**
 * Gives every free place to the people who have waited longest, and returns the emails to send.
 *
 * It runs after each release and not inside it. When many people cancel together, one request then
 * promotes everyone at once and the others leave it to that one. In between, nobody can take the
 * free place, because new requests queue while anyone is waiting.
 *
 * It never throws, because the emails of finished promotions must still go out. What it could not
 * finish, `cleanup` does within minutes; `complete` is then false.
 */
export async function promoteWaiting(store: Store, eventId: string) {
  const notices: TicketNotice[] = [];
  try {
    const event = await retryLostRaces(store, () => getEvent(store, eventId));
    if (!event || !canPromote(store, event)) return { notices, complete: true };
    if (!(await retryLostRaces(store, () => startPromoting(store, eventId)))) {
      return { notices, complete: true };
    }
    do {
      for (;;) {
        const promoted = await retryLostRaces(store, () => promoteSome(store, eventId));
        if (promoted.length === 0) break;
        notices.push(...promoted);
      }
    } while (
      !(await retryLostRaces(store, () => stopPromoting(store, eventId))) &&
      !hasEnded(event, store.now())
    );
    return { notices, complete: true };
  } catch (error) {
    logProblem('PROMOTION_INCOMPLETE', { error: errorCode(error) });
    return { notices, complete: false };
  }
}

const canPromote = (store: Store, event: EventItem) =>
  !!event.waitingCount && event.placesTaken < event.limit && !hasEnded(event, store.now());

async function promoteSome(store: Store, eventId: string): Promise<TicketNotice[]> {
  const event = await getEvent(store, eventId);
  if (!event || !canPromote(store, event)) return [];
  const free = event.limit - event.placesTaken;

  // Read from the table, not the index, because an index can be a moment behind and would then
  // miss someone or name the wrong person.
  const waiting = await queryAll<RegistrationItem>(store, {
    KeyConditionExpression: 'PK = :event AND begins_with(SK, :registration)',
    FilterExpression: '#status = :waiting',
    ExpressionAttributeNames: { '#status': 'status' },
    ExpressionAttributeValues: {
      ':event': eventKey(eventId).PK,
      ':registration': 'REG#',
      ':waiting': 'WAITING',
    },
    ConsistentRead: true,
  });
  const order = (item: RegistrationItem) => `${item.registeredAt}#${item.memberId}`;
  const next = waiting
    .sort((a, b) => (order(a) < order(b) ? -1 : 1))
    .slice(0, Math.min(free, promotionsAtOnce));
  if (next.length === 0) throw new LostRace();

  const promotions = await Promise.all(
    next.map(async (registration) => {
      const member = await getMember(store, registration.memberId);
      if (!member) throw new LostRace();
      return { registration, member, link: seatToken(store, event, member.memberId) };
    }),
  );
  const due: EmailDue = {
    template: 'seatAvailable',
    since: store.now().toISOString(),
    attempts: 1,
  };
  await transact(store, [
    {
      Update: {
        TableName: store.table,
        Key: eventKey(eventId),
        UpdateExpression: 'ADD placesTaken :count, waitingCount :minusCount',
        ConditionExpression:
          '#limit = :limit AND placesTaken <= :mostTaken AND waitingCount >= :count',
        ExpressionAttributeNames: { '#limit': 'limit' },
        ExpressionAttributeValues: {
          ':count': next.length,
          ':minusCount': -next.length,
          ':limit': event.limit,
          ':mostTaken': event.limit - next.length,
        },
      },
    },
    ...promotions.flatMap(({ registration, link }): Change[] => {
      const { memberId } = registration;
      return [
        {
          Update: {
            TableName: store.table,
            Key: registrationKey(eventId, memberId),
            UpdateExpression: 'SET #status = :reserved, emailDue = :due',
            ConditionExpression: '#status = :waiting',
            ExpressionAttributeNames: { '#status': 'status' },
            ExpressionAttributeValues: {
              ':reserved': 'RESERVED',
              ':waiting': 'WAITING',
              ':due': due,
            },
          },
        },
        addSeatToken(store, memberId, link.hash),
        link.put,
      ];
    }),
  ]);
  return promotions.map(({ member, link }) => ({
    template: due.template,
    member,
    event,
    token: link.token,
    due,
  }));
}

class EventRecordMissing extends Error {
  override name = 'EventRecordMissing';
}

export async function requireEvent(store: Store, eventId: string) {
  const event = await getEvent(store, eventId);
  if (!event) throw new EventRecordMissing();
  return event;
}

async function readSeat(store: Store, token: string) {
  const { memberId, eventId } = await readToken(store, token, 'SEAT');
  if (!eventId) throw new ApiFailure('TOKEN_INVALID');
  const [event, registration] = await Promise.all([
    requireEvent(store, eventId),
    getRegistration(store, eventId, memberId),
  ]);
  if (!registration) throw new ApiFailure('TOKEN_INVALID');
  return { event, registration };
}

export async function viewSeat(store: Store, token: string): Promise<Seat> {
  const { event, registration } = await readSeat(store, token);
  return { event: eventDetails(event), status: registration.status };
}

/**
 * Frees the place. Repeating it changes nothing and sends nothing. Call `promoteWaiting` after it.
 */
export async function cancelSeat(store: Store, token: string) {
  return retryLostRaces(store, async () => {
    const { event, registration } = await readSeat(store, token);
    const seat = { event: eventDetails(event), status: 'CANCELLED' as const };
    if (registration.status === 'CANCELLED') return { seat, notice: null };

    const member = await getMember(store, registration.memberId);
    if (!member) throw new LostRace();
    await transact(store, [
      {
        Update: {
          TableName: store.table,
          Key: registrationKey(event.eventId, registration.memberId),
          UpdateExpression:
            'SET #status = :cancelled, cancelledAt = :now REMOVE GSI1PK, GSI1SK, emailDue',
          ConditionExpression: '#status = :before',
          ExpressionAttributeNames: { '#status': 'status' },
          ExpressionAttributeValues: {
            ':cancelled': 'CANCELLED',
            ':before': registration.status,
            ':now': store.now().toISOString(),
          },
        },
      },
      planRelease(store, registration),
    ]);
    const notice: CancelledNotice = { template: 'seatCancelled', member, event };
    return { seat, notice };
  });
}

/** A request sends its own emails within its 29 seconds. Only after this does `cleanup` step in. */
const emailGraceMs = 2 * 60 * 1000;
const emailAttempts = 4;

/** Removes the note that an email is due, unless a later change has replaced it. */
export async function clearEmailDue(
  store: Store,
  eventId: string,
  memberId: string,
  due: EmailDue,
): Promise<void> {
  try {
    await retryLostRaces(store, () =>
      store.db.send(
        new UpdateCommand({
          TableName: store.table,
          Key: registrationKey(eventId, memberId),
          UpdateExpression: 'REMOVE emailDue',
          ConditionExpression: 'emailDue = :due',
          ExpressionAttributeValues: { ':due': due },
        }),
        limits(store),
      ),
    );
  } catch (error) {
    if (!(error instanceof ConditionalCheckFailedException)) throw error;
  }
}

/** Registrations whose ticket email should have been sent by now. */
export async function findEmailsDue(store: Store, event: EventItem) {
  if (hasEnded(event, store.now())) return [];
  const latest = new Date(store.now().getTime() - emailGraceMs).toISOString();
  const registrations = await queryAll<RegistrationItem>(store, {
    KeyConditionExpression: 'PK = :event AND begins_with(SK, :registration)',
    FilterExpression: 'emailDue.since <= :latest',
    ExpressionAttributeValues: {
      ':event': eventKey(event.eventId).PK,
      ':registration': 'REG#',
      ':latest': latest,
    },
    ConsistentRead: true,
  });
  return registrations.map(({ memberId }) => memberId);
}

/**
 * Prepares one more attempt with a new link, because the first token was never stored. Null means
 * nothing is left to send: the person is gone, the email went out, or every attempt was used.
 */
export async function retryEmailDue(
  store: Store,
  event: EventItem,
  memberId: string,
): Promise<TicketNotice | null> {
  const { eventId } = event;
  const latest = new Date(store.now().getTime() - emailGraceMs).toISOString();
  return retryLostRaces(store, async () => {
    const [member, registration] = await Promise.all([
      getMember(store, memberId),
      getRegistration(store, eventId, memberId),
    ]);
    const before = registration?.emailDue;
    if (!member || !before || before.since > latest) return null;
    if (before.attempts >= emailAttempts) {
      await clearEmailDue(store, eventId, memberId, before);
      logProblem('EMAIL_SEND_FAILED', { template: before.template, error: 'AttemptsUsedUp' });
      return null;
    }
    const due: EmailDue = {
      ...before,
      since: store.now().toISOString(),
      attempts: before.attempts + 1,
    };
    const { token, hash, put } = seatToken(store, event, memberId);
    // Taking the attempt first keeps a second cleanup from sending the same email.
    await transact(store, [
      {
        Update: {
          TableName: store.table,
          Key: registrationKey(eventId, memberId),
          UpdateExpression: 'SET emailDue = :due',
          ConditionExpression: 'emailDue = :before',
          ExpressionAttributeValues: { ':due': due, ':before': before },
        },
      },
      addSeatToken(store, memberId, hash),
      put,
    ]);
    return { template: due.template, member, event, token, due };
  });
}
