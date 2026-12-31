import {
  BatchGetCommand,
  PutCommand,
  QueryCommand,
  type BatchGetCommandOutput,
} from '@aws-sdk/lib-dynamodb';
import {
  memberIdSchema,
  type EventRegistrationsResponse,
  type ListMembersQuery,
  type ListMembersResponse,
  type MemberFilters,
  type Registrant,
} from '@cloud-quezon/contract';
import { memberKey, registrationIndex } from '../data/keys.ts';
import {
  getEvent,
  limits,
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

/** The index query for members, newest sign-up first. Null if the filters exclude everyone. */
function membersQuery(filters: MemberFilters, before = '~') {
  const from = filters.from ? startOfDay(filters.from).toISOString() : '0';
  const until = filters.to ? endOfDay(filters.to).toISOString() : '~';
  const to = before < until ? before : until;
  if (from >= to) return null;
  return {
    IndexName: 'GSI1',
    KeyConditionExpression: 'GSI1PK = :members AND GSI1SK BETWEEN :from AND :to',
    ExpressionAttributeValues: {
      ':members': 'MEMBERS',
      ':from': from,
      ':to': to,
      ...(filters.status && { ':status': filters.status }),
    },
    ...(filters.status && {
      FilterExpression: '#status = :status',
      ExpressionAttributeNames: { '#status': 'status' },
    }),
    ScanIndexForward: false,
  };
}

/** Keeps the first of each person, in case someone signed up again while the list was read. */
const distinct = <T extends { memberId: string }>(items: T[]) =>
  [...new Map(items.toReversed().map((item) => [item.memberId, item])).values()].reverse();

async function countConfirmed(store: Store) {
  let count = 0;
  let start: Record<string, unknown> | undefined;
  do {
    const page = await store.db.send(
      new QueryCommand({
        TableName: store.table,
        ...membersQuery({ status: 'CONFIRMED' }),
        Select: 'COUNT',
        ExclusiveStartKey: start,
      }),
      limits(store),
    );
    count += page.Count ?? 0;
    start = page.LastEvaluatedKey;
  } while (start);
  return count;
}

/** With a status filter, a page can be short or empty and still have a next page. */
async function memberPage(store: Store, { limit, cursor, ...filters }: ListMembersQuery) {
  const before = cursor === undefined ? undefined : readCursor(cursor);
  const query = membersQuery(filters, before);
  if (!query) return { members: [], next: undefined };
  const page = await store.db.send(
    // BETWEEN includes the cursor's own member, who is dropped here.
    new QueryCommand({
      TableName: store.table,
      ...query,
      Limit: before === undefined ? limit : limit + 1,
    }),
    limits(store),
  );
  const found = ((page.Items ?? []) as MemberItem[]).filter((item) => position(item) !== before);
  const members = found.slice(0, limit);
  const last = members.at(-1);
  // One too many only when the cursor's member has been deleted since.
  const next =
    found.length > limit && last
      ? position(last)
      : (page.LastEvaluatedKey?.['GSI1SK'] as string | undefined);
  return { members: distinct(members), next };
}

export async function listMembers(
  store: Store,
  query: ListMembersQuery,
): Promise<ListMembersResponse> {
  const [{ members, next }, confirmedTotal] = await Promise.all([
    memberPage(store, query),
    countConfirmed(store),
  ]);
  const nextCursor = next === undefined ? null : Buffer.from(next).toString('base64url');
  return { members, nextCursor, confirmedTotal };
}

/** Records the export first, so no file leaves without an audit entry. */
export async function exportMembers(store: Store, filters: MemberFilters, who: string) {
  const query = membersQuery(filters);
  const members = distinct(query ? await queryAll<MemberItem>(store, query) : []);
  await store.db.send(
    new PutCommand(
      auditPut(store, {
        who,
        action: 'EXPORT_MEMBERS',
        target: 'members',
        details: { ...filters, count: members.length },
      }),
    ),
    limits(store),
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
        limits(store),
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
  // One query for both lists, so a promotion in between cannot show a person in both or in neither.
  const registrations = distinct(
    await queryAll<RegistrationItem>(store, {
      IndexName: 'GSI1',
      KeyConditionExpression: 'GSI1PK = :registrations',
      ExpressionAttributeValues: { ':registrations': registrationIndex(eventId, '', '').GSI1PK },
    }),
  );
  const members = await getMembers(
    store,
    registrations.map(({ memberId }) => memberId),
  );
  const registrants = (wanted: RegistrationItem['status']): Registrant[] =>
    registrations.flatMap(({ memberId, registeredAt, status }) => {
      if (status !== wanted) return [];
      const member = members.get(memberId);
      // Missing only if the member was deleted while this list was being read.
      return member
        ? [{ memberId, fullName: member.fullName, email: member.email, registeredAt }]
        : [];
    });
  return {
    event: { ...publicEvent(event, store.now()), placesTaken: event.placesTaken },
    reserved: registrants('RESERVED'),
    waiting: registrants('WAITING'),
  };
}
