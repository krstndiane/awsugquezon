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
export interface Store {
  db: DynamoDBDocumentClient;
  table: string;
  now: () => Date;
}

export type Change = NonNullable<TransactWriteCommandInput['TransactItems']>[number];

export interface MemberItem extends Member {
  /** The only confirmation link that works. Signing up again replaces it. */
  confirmTokenHash: string;
  /** Every seat link sent to this member, so deletion can remove them. */
  seatTokenHashes?: Set<string>;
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
}

export interface RegistrationItem {
  eventId: string;
  memberId: string;
  status: 'RESERVED' | 'WAITING' | 'CANCELLED' | 'ATTENDED';
  registeredAt: string;
}

export function createStore(table: string): Store {
  const client = new DynamoDBClient({
    requestHandler: { connectionTimeout: 2000, requestTimeout: 5000 },
  });
  return { db: documentClient(client), table, now: () => new Date() };
}

export const documentClient = (client: DynamoDBClient) =>
  DynamoDBDocumentClient.from(client, { marshallOptions: { removeUndefinedValues: true } });

export async function getItem<T>(store: Store, key: Record<string, string>) {
  const { Item } = await store.db.send(
    new GetCommand({ TableName: store.table, Key: key, ConsistentRead: true }),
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
    );
    items.push(...((page.Items ?? []) as T[]));
    start = page.LastEvaluatedKey;
  } while (start);
  return items;
}

export async function transact(store: Store, changes: Change[]) {
  await store.db.send(new TransactWriteCommand({ TransactItems: changes }));
}
