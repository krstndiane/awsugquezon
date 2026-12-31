import { ConditionalCheckFailedException } from '@aws-sdk/client-dynamodb';
import { QueryCommand, UpdateCommand } from '@aws-sdk/lib-dynamodb';
import { eventKey } from '../src/data/keys.ts';
import {
  getEvent,
  queryAll,
  type EventItem,
  type RegistrationItem,
  type Store,
  type Table,
} from '../src/data/store.ts';

export interface Counters {
  placesTaken: number;
  waitingCount: number;
}

/** What the counters of an event should be. */
export function countRegistrations(registrations: RegistrationItem[]): Counters {
  const count = (...statuses: RegistrationItem['status'][]) =>
    registrations.filter(({ status }) => statuses.includes(status)).length;
  return { placesTaken: count('RESERVED', 'ATTENDED'), waitingCount: count('WAITING') };
}

export const storedCounters = (event: EventItem): Counters => ({
  placesTaken: event.placesTaken,
  waitingCount: event.waitingCount ?? 0,
});

/**
 * Reads the event before its registrations. A registration that is saved in between also changes
 * the counters, so an update that expects the counters read here then fails.
 */
export async function readCounters(store: Store, eventId: string) {
  const event = await getEvent(store, eventId);
  if (!event) return null;
  const registrations = await queryAll<RegistrationItem>(store, {
    KeyConditionExpression: 'PK = :event AND begins_with(SK, :registration)',
    ExpressionAttributeValues: { ':event': eventKey(eventId).PK, ':registration': 'REG#' },
    ConsistentRead: true,
  });
  return { event, actual: countRegistrations(registrations) };
}

/** Whether anyone ever registered for this event id, also if the event record itself is gone. */
export async function hasRegistrations({ db, table }: Table, eventId: string) {
  const { Items = [] } = await db.send(
    new QueryCommand({
      TableName: table,
      KeyConditionExpression: 'PK = :event AND begins_with(SK, :registration)',
      ExpressionAttributeValues: { ':event': eventKey(eventId).PK, ':registration': 'REG#' },
      ConsistentRead: true,
      Limit: 1,
    }),
  );
  return Items.length > 0;
}

/** The event still has the limit and both counters that were read. */
export const countersUnchanged = (event: EventItem) => ({
  condition: `#limit = :oldLimit AND placesTaken = :oldPlacesTaken AND ${
    event.waitingCount === undefined
      ? 'attribute_not_exists(waitingCount)'
      : 'waitingCount = :oldWaitingCount'
  }`,
  names: { '#limit': 'limit' },
  values: {
    ':oldLimit': event.limit,
    ':oldPlacesTaken': event.placesTaken,
    ...(event.waitingCount !== undefined && { ':oldWaitingCount': event.waitingCount }),
  },
});

/** Sets both counters, if they are still the ones that were read. */
export const counterUpdate = (store: Store, event: EventItem, counters: Counters) => {
  const { condition, names, values } = countersUnchanged(event);
  return {
    TableName: store.table,
    Key: eventKey(event.eventId),
    UpdateExpression: 'SET placesTaken = :placesTaken, waitingCount = :waitingCount',
    ConditionExpression: condition,
    ExpressionAttributeNames: names,
    ExpressionAttributeValues: {
      ...values,
      ':placesTaken': counters.placesTaken,
      ':waitingCount': counters.waitingCount,
    },
  };
};

export const describeCounters = (before: Counters, after: Counters) =>
  (['placesTaken', 'waitingCount'] as const)
    .filter((name) => before[name] !== after[name])
    .map((name) => `  ${name}: ${before[name]} -> ${after[name]}`);

/** Shows the wrong counters of an event and, with `save`, corrects them. False if it could not. */
export async function fixCounters(store: Store, eventId: string, save: boolean): Promise<boolean> {
  const found = await readCounters(store, eventId);
  if (!found) return true;
  const { event, actual } = found;
  const lines = describeCounters(storedCounters(event), actual);
  if (lines.length === 0) return true;
  console.log([`Event ${eventId}:`, ...lines].join('\n'));
  if (!save) return true;
  try {
    await store.db.send(new UpdateCommand(counterUpdate(store, event, actual)));
    console.log('  Saved.');
    return true;
  } catch (error) {
    if (!(error instanceof ConditionalCheckFailedException)) throw error;
    console.log('  Not saved, because the event changed at the same moment. Stop the API first.');
    return false;
  }
}
