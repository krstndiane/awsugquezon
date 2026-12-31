import type { Seat } from '@cloud-quezon/contract';
import { LostRace, retryLostRaces } from '../data/conflicts.ts';
import { eventKey, memberKey, registrationIndex, registrationKey } from '../data/keys.ts';
import {
  getEvent,
  getMember,
  getRegistration,
  queryAll,
  transact,
  type Change,
  type EventItem,
  type MemberItem,
  type RegistrationItem,
  type Store,
} from '../data/store.ts';
import { eventDetails, hasEnded, hasFreePlace } from './events.ts';
import { ApiFailure } from './failure.ts';
import { endOfDay } from './time.ts';
import { createToken, readToken } from './tokens.ts';

/** An email to send once the change is saved. */
export interface SeatNotice {
  template: 'seatReserved' | 'waitingList' | 'seatAvailable' | 'seatCancelled';
  member: MemberItem;
  event: EventItem;
  /** For the link. Cancelled seats have none. */
  token?: string;
}

export const seatToken = (store: Store, event: EventItem, memberId: string) =>
  createToken(store, { purpose: 'SEAT', memberId, eventId: event.eventId }, endOfDay(event.date));

/** Counts one more person and adds the registration. Fails if the event changed since it was read. */
export function planRegistration(store: Store, event: EventItem, memberId: string) {
  const status = hasFreePlace(event) ? ('RESERVED' as const) : ('WAITING' as const);
  const registeredAt = store.now().toISOString();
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
  const registration: RegistrationItem = { eventId, memberId, status, registeredAt };
  const put: Change = {
    Put: {
      TableName: store.table,
      Item: {
        ...registrationKey(eventId, memberId),
        ...registrationIndex(eventId, memberId, status, registeredAt),
        ...registration,
      },
      ConditionExpression: 'attribute_not_exists(PK)',
    },
  };
  return { status, changes: [count, put] };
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

/**
 * Gives every free place to the people who have waited longest, and returns the emails to send.
 *
 * It runs after each release and not inside it. When many people cancel together, one request then
 * promotes everyone at once and the others find nothing left to do. In between, nobody can take the
 * free place, because new requests queue while anyone is waiting. If a request stops halfway, the
 * place stays free until the next call, so repeating a cancellation or deletion must call this too.
 */
export async function promoteWaiting(store: Store, eventId: string): Promise<SeatNotice[]> {
  const notices: SeatNotice[] = [];
  for (;;) {
    const promoted = await retryLostRaces(() => promoteSome(store, eventId));
    if (promoted.length === 0) return notices;
    notices.push(...promoted);
  }
}

async function promoteSome(store: Store, eventId: string): Promise<SeatNotice[]> {
  const event = await getEvent(store, eventId);
  if (!event?.waitingCount || hasEnded(event, store.now())) return [];
  const free = event.limit - event.placesTaken;
  if (free <= 0) return [];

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
    ...promotions.flatMap(({ registration, member, link }): Change[] => {
      const { memberId, registeredAt } = registration;
      const index = registrationIndex(eventId, memberId, 'RESERVED', registeredAt);
      return [
        {
          Update: {
            TableName: store.table,
            Key: registrationKey(eventId, memberId),
            UpdateExpression: 'SET #status = :reserved, GSI1PK = :pk, GSI1SK = :sk',
            ConditionExpression: '#status = :waiting',
            ExpressionAttributeNames: { '#status': 'status' },
            ExpressionAttributeValues: {
              ':reserved': 'RESERVED',
              ':waiting': 'WAITING',
              ':pk': index.GSI1PK,
              ':sk': index.GSI1SK,
            },
          },
        },
        {
          Update: {
            TableName: store.table,
            Key: memberKey(member.memberId),
            UpdateExpression: 'ADD seatTokenHashes :hash',
            ConditionExpression: 'attribute_exists(PK)',
            ExpressionAttributeValues: { ':hash': new Set([link.hash]) },
          },
        },
        link.put,
      ];
    }),
  ]);
  return promotions.map(({ member, link }) => ({
    template: 'seatAvailable',
    member,
    event,
    token: link.token,
  }));
}

export async function requireEvent(store: Store, eventId: string) {
  const event = await getEvent(store, eventId);
  if (!event) throw new Error('EVENT_RECORD_MISSING');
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
 * Frees the place. Repeating it changes nothing and sends nothing. Call `promoteWaiting` after it,
 * also after a repeat.
 */
export async function cancelSeat(store: Store, token: string) {
  return retryLostRaces(async () => {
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
          UpdateExpression: 'SET #status = :cancelled, cancelledAt = :now REMOVE GSI1PK, GSI1SK',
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
    const notice: SeatNotice = { template: 'seatCancelled', member, event };
    return { seat, notice };
  });
}
