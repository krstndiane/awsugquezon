import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import {
  DynamoDBDocumentClient,
  GetCommand,
  QueryCommand,
  TransactWriteCommand,
  type QueryCommandInput,
  type TransactWriteCommandInput,
} from '@aws-sdk/lib-dynamodb';
import type { Member } from '@cloud-quezon/contract';
import { eventKey, memberKey, registrationKey } from './keys.ts';

/** What every function needs to read and write data. `now` is replaceable so tests can move time. */
export interface Table {
  db: DynamoDBDocumentClient;
  table: string;
  now: () => Date;
}

/** The table during one request. Every read, write, retry and promotion shares its deadline. */
export interface Store extends Table {
  /** On the `performance.now()` clock. Nothing is read or written after it. */
  deadline: number;
}

export const within = (table: Table, ms: number): Store => ({
  ...table,
  deadline: performance.now() + ms,
});

/** Stops a call that would go past the deadline. */
export const limits = ({ deadline }: Store) => ({
  abortSignal: AbortSignal.timeout(Math.max(0, Math.ceil(deadline - performance.now()))),
});

export type Change = NonNullable<TransactWriteCommandInput['TransactItems']>[number];

export interface MemberItem extends Member {
  /** The only confirmation link that works. Signing up again replaces it. */
  confirmTokenHash: string;
  /** Every seat link sent to this member, so deletion can remove them. */
  seatTokenHashes?: Set<string>;
}

export type TicketTemplate = 'seatReserved' | 'waitingList' | 'seatAvailable';

/**
 * Saved in the transaction that makes a ticket email necessary, and removed once it is sent.
 * `cleanup` sends what is left, for example because a function stopped halfway.
 */
export interface EmailDue {
  template: TicketTemplate;
  /** When the latest attempt began. It also tells one email that is due from a later one. */
  since: string;
  attempts: number;
}

export interface EventItem {
  eventId: string;
  slug: string;
  title: string;
  date: string;
  startTime: string | null;
  venue: string | null;
  status: 'OPEN' | 'CLOSED';
  limit: number;
  placesTaken: number;
  /** People on the waiting list. It changes in the same transactions as `placesTaken`. */
  waitingCount?: number;
  /** One request at a time gives out free places. Until this time, others leave it to that one. */
  promotingUntil?: string;
}

export interface RegistrationItem {
  eventId: string;
  memberId: string;
  status: 'RESERVED' | 'WAITING' | 'CANCELLED' | 'ATTENDED';
  registeredAt: string;
  emailDue?: EmailDue;
}

export function connectTable(table: string): Table {
  const client = new DynamoDBClient({
    requestHandler: { connectionTimeout: 1000, requestTimeout: 4000, throwOnRequestTimeout: true },
  });
  return { db: documentClient(client), table, now: () => new Date() };
}

export const documentClient = (client: DynamoDBClient) =>
  DynamoDBDocumentClient.from(client, { marshallOptions: { removeUndefinedValues: true } });

export async function getItem<T>(store: Store, key: Record<string, string>) {
  const { Item } = await store.db.send(
    new GetCommand({ TableName: store.table, Key: key, ConsistentRead: true }),
    limits(store),
  );
  return Item as T | undefined;
}

export const getMember = (store: Store, memberId: string) =>
  getItem<MemberItem>(store, memberKey(memberId));

export const getEvent = (store: Store, eventId: string) =>
  getItem<EventItem>(store, eventKey(eventId));

export const getRegistration = (store: Store, eventId: string, memberId: string) =>
  getItem<RegistrationItem>(store, registrationKey(eventId, memberId));

/** Reads every page of a query. */
export async function queryAll<T>(store: Store, query: Omit<QueryCommandInput, 'TableName'>) {
  const items: T[] = [];
  let start: QueryCommandInput['ExclusiveStartKey'];
  do {
    const page = await store.db.send(
      new QueryCommand({ TableName: store.table, ...query, ExclusiveStartKey: start }),
      limits(store),
    );
    items.push(...((page.Items ?? []) as T[]));
    start = page.LastEvaluatedKey;
  } while (start);
  return items;
}

export async function transact(store: Store, changes: Change[]) {
  await store.db.send(new TransactWriteCommand({ TransactItems: changes }), limits(store));
}
