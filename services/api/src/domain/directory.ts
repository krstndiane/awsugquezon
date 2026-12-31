import {
  BatchGetCommand,
  PutCommand,
  QueryCommand,
  type BatchGetCommandOutput,
} from '@aws-sdk/lib-dynamodb';
import {
  memberIdSchema,
  memberStatuses,
  type EventRegistrationsResponse,
  type ListMembersQuery,
  type ListMembersResponse,
  type MemberFilters,
  type Registrant,
} from '@cloud-quezon/contract';
import { memberKey } from '../data/keys.ts';
import {
  getEvent,
  queryAll,
  type MemberItem,
  type RegistrationItem,
  type Store,
} from '../data/store.ts';
import { auditPut } from './audit.ts';
import { membersCsv } from './csv.ts';
import { publicEvent } from './events.ts';
import { ApiFailure } from './failure.ts';
import { endOfDay, startOfDay } from './time.ts';

/** A place in the member list: sign-up time and member id, as in the index. */
const position = (member: MemberItem) => `${member.createdAt}#${member.memberId}`;

function readCursor(cursor: string) {
  const text = Buffer.from(cursor, 'base64url').toString();
  const [time = '', id = '', ...rest] = text.split('#');
  if (
    rest.length > 0 ||
    !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(time) ||
    !memberIdSchema.safeParse(id).success
  ) {
    throw new ApiFailure('VALIDATION_FAILED', { cursor: 'invalid' });
  }
  return text;
}

/** Newest sign-ups first, from both statuses unless one is asked for. */
async function findMembers(store: Store, filters: MemberFilters, before?: string, limit?: number) {
  const from = filters.from ? startOfDay(filters.from).toISOString() : '0';
  const until = filters.to ? endOfDay(filters.to).toISOString() : '~';
  const to = before !== undefined && before < until ? before : until;
  if (from >= to) return [];
  const lists = await Promise.all(
    (filters.status ? [filters.status] : memberStatuses).map(async (status) => {
      const query = {
        IndexName: 'GSI1',
        KeyConditionExpression: 'GSI1PK = :status AND GSI1SK BETWEEN :from AND :to',
        ExpressionAttributeValues: { ':status': `MEMBER#${status}`, ':from': from, ':to': to },
        ScanIndexForward: false,
      };
      if (limit === undefined) return queryAll<MemberItem>(store, query);
      const page = await store.db.send(
        // BETWEEN includes the cursor's own member, who is dropped below.
        new QueryCommand({ TableName: store.table, ...query, Limit: limit + 1 }),
      );
      return (page.Items ?? []) as MemberItem[];
    }),
  );
  return lists
    .flat()
    .filter((member) => position(member) < to)
    .sort((a, b) => (position(a) < position(b) ? 1 : -1));
}

async function countConfirmed(store: Store) {
  let count = 0;
  let start: Record<string, unknown> | undefined;
  do {
    const page = await store.db.send(
      new QueryCommand({
        TableName: store.table,
        IndexName: 'GSI1',
        KeyConditionExpression: 'GSI1PK = :confirmed',
        ExpressionAttributeValues: { ':confirmed': 'MEMBER#CONFIRMED' },
        Select: 'COUNT',
        ExclusiveStartKey: start,
      }),
    );
    count += page.Count ?? 0;
    start = page.LastEvaluatedKey;
  } while (start);
  return count;
}

export async function listMembers(
  store: Store,
  { limit, cursor, ...filters }: ListMembersQuery,
): Promise<ListMembersResponse> {
  const before = cursor === undefined ? undefined : readCursor(cursor);
  const [found, confirmedTotal] = await Promise.all([
    findMembers(store, filters, before, limit + 1),
    countConfirmed(store),
  ]);
  const members = found.slice(0, limit);
  const last = members.at(-1);
  const nextCursor =
    last && found.length > limit ? Buffer.from(position(last)).toString('base64url') : null;
  return { members, nextCursor, confirmedTotal };
}

/** Records the export first, so no file leaves without an audit entry. */
export async function exportMembers(store: Store, filters: MemberFilters, who: string) {
  const members = await findMembers(store, filters);
  await store.db.send(
    new PutCommand(
      auditPut(store, {
        who,
        action: 'EXPORT_MEMBERS',
        target: 'members',
        details: { ...filters, count: members.length },
      }),
    ),
  );
  return membersCsv(members);
}

async function getMembers(store: Store, memberIds: string[]) {
  const members = new Map<string, MemberItem>();
  for (let i = 0; i < memberIds.length; i += 100) {
    let keys: Record<string, unknown>[] | undefined = memberIds.slice(i, i + 100).map(memberKey);
    while (keys?.length) {
      const { Responses, UnprocessedKeys }: BatchGetCommandOutput = await store.db.send(
        new BatchGetCommand({
          RequestItems: { [store.table]: { Keys: keys, ConsistentRead: true } },
        }),
      );
      for (const member of (Responses?.[store.table] ?? []) as MemberItem[]) {
        members.set(member.memberId, member);
      }
      keys = UnprocessedKeys?.[store.table]?.Keys;
    }
  }
  return members;
}

export async function listEventRegistrations(
  store: Store,
  eventId: string,
): Promise<EventRegistrationsResponse> {
  const event = await getEvent(store, eventId);
  if (!event) throw new ApiFailure('NOT_FOUND');
  const byStatus = (status: string) =>
    queryAll<RegistrationItem>(store, {
      IndexName: 'GSI1',
      KeyConditionExpression: 'GSI1PK = :list',
      ExpressionAttributeValues: { ':list': `EVENT#${eventId}#${status}` },
    });
  const [reserved, waiting] = await Promise.all([byStatus('RESERVED'), byStatus('WAITING')]);
  const members = await getMembers(
    store,
    [...reserved, ...waiting].map(({ memberId }) => memberId),
  );
  const registrants = (registrations: RegistrationItem[]): Registrant[] =>
    registrations.flatMap(({ memberId, registeredAt }) => {
      const member = members.get(memberId);
      // Missing only if the member was deleted while this list was being read.
      return member
        ? [{ memberId, fullName: member.fullName, email: member.email, registeredAt }]
        : [];
    });
  return {
    event: { ...publicEvent(event, store.now()), placesTaken: event.placesTaken },
    reserved: registrants(reserved),
    waiting: registrants(waiting),
  };
}
