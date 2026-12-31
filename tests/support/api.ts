import {
  routes,
  toApiError,
  type ApiError,
  type ConfirmResponse,
  type Event,
  type EventRegistrationsResponse,
  type JoinRequest,
  type ListMembersResponse,
  type Member,
  type Role,
  type Route,
  type RouteName,
  type Seat,
} from '@cloud-quezon/contract';
import { linkFrom, tokenFrom, waitForMail } from './mail.ts';
import { joinRequest } from './people.ts';
import { target } from './target.ts';

export const eventId = 'kickoff-2027';

export interface CallOptions {
  body?: unknown;
  /** Sent exactly as given, for malformed requests. */
  rawBody?: string;
  params?: Record<string, string>;
  query?: Record<string, string | number>;
  accessToken?: string | undefined;
  headers?: Record<string, string>;
}

export interface Reply {
  status: number;
  headers: Headers;
  text: string;
  json: unknown;
}

const parseJson = (text: string): unknown => {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
};

export async function request(
  method: string,
  path: string,
  options: Omit<CallOptions, 'params' | 'query'> = {},
): Promise<Reply> {
  const body =
    options.rawBody ?? (options.body === undefined ? null : JSON.stringify(options.body));
  const response = await fetch(target.apiOrigin + path, {
    method,
    body,
    headers: {
      ...(body === null ? {} : { 'content-type': 'application/json' }),
      ...(options.accessToken ? { authorization: `Bearer ${options.accessToken}` } : {}),
      ...options.headers,
    },
  });
  // Decode by hand: response.text() would silently drop the byte order mark of the CSV file.
  const text = new TextDecoder('utf-8', { ignoreBOM: true }).decode(await response.arrayBuffer());
  return { status: response.status, headers: response.headers, text, json: parseJson(text) };
}

/** Calls a contract route. The caller checks the result. */
export function call(name: RouteName, options: CallOptions = {}): Promise<Reply> {
  const route = routes[name];
  let path: string = route.path;
  for (const [key, value] of Object.entries(options.params ?? {})) {
    path = path.replace(`{${key}}`, encodeURIComponent(value));
  }
  const query = new URLSearchParams(
    Object.entries(options.query ?? {}).map(([key, value]) => [key, String(value)]),
  ).toString();
  return request(route.method, query ? `${path}?${query}` : path, options);
}

/** Calls a route that must succeed, and checks its status and body against the contract. */
export async function ok(name: RouteName, options: CallOptions = {}): Promise<unknown> {
  const reply = await call(name, options);
  const { success }: Route = routes[name];
  if (reply.status !== success.status) {
    throw new Error(`${name} answered ${reply.status}, expected ${success.status}: ${reply.text}`);
  }
  if (success.response === null || success.response === 'csv') return reply.text;
  return success.response.parse(reply.json);
}

/** The error of a failed reply. API Gateway may answer some errors in its own shape. */
export const errorOf = (reply: Reply): ApiError => toApiError(reply.status, reply.json);

// --- Local controls, docs/INTERFACES.md ---

async function control(path: string, body?: unknown): Promise<unknown> {
  const reply = await request('POST', `/__local/${path}`, body === undefined ? {} : { body });
  if (reply.status !== 200 && reply.status !== 204) {
    throw new Error(`/__local/${path} answered ${reply.status}: ${reply.text}`);
  }
  return reply.json;
}

/**
 * The API's time at the start of each test: now, or a few days before the kickoff once that has
 * passed, because seats and seat links end with the event day.
 */
export const start = new Date(Math.min(Date.now(), Date.parse('2027-01-14T02:00:00.000Z')));

export const setClock = (now: string | Date) =>
  control('clock', { now: now instanceof Date ? now.toISOString() : now });

/** Empties everything, creates the kickoff again and sets the clock to `start`. */
export async function reset(options: { limit?: number; status?: 'OPEN' | 'CLOSED' } = {}) {
  await control('reset', options);
  await setClock(start);
}
export const runCleanup = () => control('cleanup');

export async function signIn(...groups: Role[]): Promise<string> {
  const { accessToken } = (await control('token', { groups })) as { accessToken: string };
  return accessToken;
}

// --- Steps used by many tests ---

export async function join(details: Partial<JoinRequest> = {}): Promise<JoinRequest> {
  const person = joinRequest(details);
  await ok('joinMember', { body: person });
  return person;
}

export const confirm = async (token: string) =>
  (await ok('confirmMember', { body: { token } })) as ConfirmResponse;

/** Joins and returns the token from the confirmation email. */
export async function joinAndGetToken(details: Partial<JoinRequest> = {}) {
  const person = await join(details);
  const mail = await waitForMail(person.email, 'confirmMembership');
  return { person, token: tokenFrom(mail), link: linkFrom(mail) };
}

/** Joins, confirms, and returns the seat with the token from the ticket email. */
export async function joinAndConfirm(details: Partial<JoinRequest> = {}) {
  const { person, token } = await joinAndGetToken(details);
  const result = await confirm(token);
  const template = { RESERVED: 'seatReserved', WAITING: 'waitingList' } as const;
  const status = result.seat?.status;
  const mail =
    status === 'RESERVED' || status === 'WAITING'
      ? await waitForMail(person.email, template[status])
      : null;
  return {
    person,
    confirmToken: token,
    status,
    seatToken: mail ? tokenFrom(mail) : '',
    seatLink: mail ? linkFrom(mail) : '',
  };
}

export const viewSeat = async (token: string): Promise<Seat> =>
  ((await ok('viewSeat', { body: { token } })) as { seat: Seat }).seat;

export const cancelSeat = async (token: string): Promise<Seat> =>
  ((await ok('cancelSeat', { body: { token } })) as { seat: Seat }).seat;

export async function kickoff(): Promise<Event> {
  const { events } = (await ok('listEvents')) as { events: Event[] };
  const event = events.find((candidate) => candidate.eventId === eventId);
  if (!event) throw new Error(`${eventId} is not in the event list`);
  return event;
}

export const listMembers = async (query: CallOptions['query'] = {}) =>
  (await ok('listMembers', { query, accessToken: await signIn('lead') })) as ListMembersResponse;

/** Every member, over all pages. */
export async function allMembers(query: CallOptions['query'] = {}): Promise<Member[]> {
  const members: Member[] = [];
  let cursor: string | null = null;
  do {
    const page = await listMembers({ limit: 100, ...query, ...(cursor ? { cursor } : {}) });
    members.push(...page.members);
    cursor = page.nextCursor;
  } while (cursor);
  return members;
}

export async function memberByEmail(email: string): Promise<Member> {
  const found = (await allMembers()).filter((member) => member.email === email);
  if (found.length !== 1) throw new Error(`${found.length} members have the address ${email}`);
  return found[0]!;
}

export const seatList = async () =>
  (await ok('listEventRegistrations', {
    params: { id: eventId },
    accessToken: await signIn('organizer'),
  })) as EventRegistrationsResponse;

/** Runs `work` for each item, at most `size` at a time. For setup, not for concurrency tests. */
export async function inBatches<T, R>(items: T[], size: number, work: (item: T) => Promise<R>) {
  const results: R[] = [];
  for (let start = 0; start < items.length; start += size) {
    results.push(...(await Promise.all(items.slice(start, start + size).map(work))));
  }
  return results;
}
