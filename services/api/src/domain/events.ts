import { PutCommand } from '@aws-sdk/lib-dynamodb';
import type { Event, Seat } from '@cloud-quezon/contract';
import { eventIndex, eventKey } from '../data/keys.ts';
import { limits, queryAll, type EventItem, type Store } from '../data/store.ts';
import { endOfDay } from './time.ts';

/** The event that `attendKickoff` on the membership form asks for. Its record must have this id. */
export const kickoffEventId = 'kickoff-2027';

export const hasEnded = (event: EventItem, now: Date) => now >= endOfDay(event.date);

export const takesRegistrations = (event: EventItem, now: Date) =>
  event.status === 'OPEN' && !hasEnded(event, now);

/** New requests queue behind anyone already waiting, even if the limit was raised since. */
export const hasFreePlace = (event: EventItem) =>
  event.placesTaken < event.limit && !event.waitingCount;

export const eventDetails = (event: EventItem): Seat['event'] => ({
  eventId: event.eventId,
  slug: event.slug,
  title: event.title,
  date: event.date,
  startTime: event.startTime,
  venue: event.venue,
});

export const publicEvent = (event: EventItem, now: Date): Event => ({
  ...eventDetails(event),
  status: takesRegistrations(event, now) ? 'OPEN' : 'CLOSED',
  limit: event.limit,
  placesLeft: hasFreePlace(event) ? event.limit - event.placesTaken : 0,
});

export const allEvents = (store: Store) =>
  queryAll<EventItem>(store, {
    IndexName: 'GSI1',
    KeyConditionExpression: 'GSI1PK = :events',
    ExpressionAttributeValues: { ':events': 'EVENTS' },
  });

export async function listEvents(store: Store): Promise<Event[]> {
  const events = await allEvents(store);
  return events.map((event) => publicEvent(event, store.now()));
}

/** Creates the record once. Throws ConditionalCheckFailedException if the event exists. */
export async function createEvent(
  store: Store,
  event: Omit<EventItem, 'placesTaken' | 'waitingCount' | 'promotingUntil'>,
) {
  await store.db.send(
    new PutCommand({
      TableName: store.table,
      Item: {
        ...eventKey(event.eventId),
        ...eventIndex(event.eventId, event.date),
        ...event,
        placesTaken: 0,
        waitingCount: 0,
      },
      ConditionExpression: 'attribute_not_exists(PK)',
    }),
    limits(store),
  );
}
