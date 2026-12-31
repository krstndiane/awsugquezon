/**
 * A small in-memory stand-in for the API, written from the brief, docs/INTERFACES.md and
 * packages/contract. It exists only to check the tests themselves: they must pass against it, and
 * must fail when STUB_BREAK switches on one of the defects below (see stub/prove.ts).
 */
import { createHash, createHmac, randomBytes, randomUUID } from 'node:crypto';
import { mkdir, rm, writeFile } from 'node:fs/promises';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { fill, privacyNoticeVersion } from '@cloud-quezon/content';
import { emails, type EmailName } from '@cloud-quezon/content/emails';
import {
  buildTokenLink,
  errorStatus,
  memberCsvColumns,
  normalizeEmail,
  roles,
  routes,
  toFieldErrors,
  type ErrorCode,
  type FieldErrorCode,
  type Member,
  type Role,
  type Route,
  type RouteName,
  type ValidJoinRequest,
} from '@cloud-quezon/contract';
import { apiPort, dynamoPort, mailDir, siteOrigin } from '../support/env.ts';
import type { ApiDefect } from './defects.ts';

const broken = (defect: ApiDefect) => process.env.STUB_BREAK === defect;

interface Registration {
  memberId: string;
  status: 'RESERVED' | 'WAITING' | 'CANCELLED';
  registeredAt: string;
  order: number;
}
interface Token {
  purpose: 'confirm' | 'seat';
  memberId: string;
  expiresAt: number;
  raw: string;
}

const week = 7 * 24 * 3600_000;
const seatLinkEnd = Date.parse('2027-01-22T16:00:00.000Z');
const kickoff = {
  eventId: 'kickoff-2027',
  slug: 'kickoff-2027',
  title: 'AWS User Group Quezon Kickoff',
  date: '2027-01-22',
  startTime: null,
  venue: null,
};

let members = new Map<string, Member>();
let locks = new Map<string, string>();
let registrations = new Map<string, Registration>();
let tokens = new Map<string, Token>();
let audit: { time: string; id: string; action: string; target: string }[] = [];
let limit = 120;
let placesTaken = 0;
let status: 'OPEN' | 'CLOSED' = 'OPEN';
/** How far the API's time is from real time. It runs on after it is set. */
let clockOffset = 0;
let sequence = 0;

const now = () => Date.now() + clockOffset;
const nowText = () => new Date(now()).toISOString();
const hash = (text: string) => createHash('sha256').update(text).digest('hex');
const pause = () => new Promise((resolve) => setTimeout(resolve, 2));

class Failure extends Error {
  code: ErrorCode;
  fields: Record<string, FieldErrorCode>;
  constructor(code: ErrorCode, fields: Record<string, FieldErrorCode> = {}) {
    super(code);
    this.code = code;
    this.fields = fields;
  }
}

async function send(name: EmailName, member: Member, token?: string) {
  const values = {
    fullName: member.fullName,
    contactEmail: 'TBA',
    venue: 'TBA',
    eventName: kickoff.title,
    eventDate: 'January 22, 2027',
    eventTime: 'TBA',
    eventsUrl: `${siteOrigin}/events`,
    privacyUrl: `${siteOrigin}/privacy`,
    confirmUrl: token ? buildTokenLink(siteOrigin, '/confirm', token) : '',
    seatUrl: token ? buildTokenLink(siteOrigin, '/seat', token) : '',
  };
  const mail = {
    to: member.email,
    subject: fill(emails[name].subject, values),
    text: fill(emails[name].text, values),
    template: name,
    sentAt: nowText(),
  };
  sequence += 1;
  await writeFile(`${mailDir}/${String(sequence).padStart(8, '0')}.json`, JSON.stringify(mail));
}

function newToken(purpose: Token['purpose'], memberId: string): string {
  const raw = broken('short-tokens')
    ? randomBytes(8).toString('hex').padStart(32, '0')
    : randomBytes(32).toString('hex');
  const expiresAt = purpose === 'confirm' ? now() + week : seatLinkEnd;
  tokens.set(hash(raw), { purpose, memberId, expiresAt, raw });
  return raw;
}

function useToken(raw: unknown, purpose: Token['purpose']): Member {
  const token = typeof raw === 'string' ? tokens.get(hash(raw)) : undefined;
  const member = token && members.get(token.memberId);
  if (!token || !member) throw new Failure('TOKEN_INVALID');
  if (token.purpose !== purpose && !broken('token-any-purpose')) throw new Failure('TOKEN_INVALID');
  if (now() >= token.expiresAt && !broken('expiry-ignored')) throw new Failure('TOKEN_EXPIRED');
  return member;
}

const joinMinimum = Number(process.env.JOIN_MINIMUM_MS || 1500);

/** Hides behind a fixed time how long the work took, and so whether the address was known. */
async function joinMember(body: ValidJoinRequest) {
  const isNew = !locks.has(hash(normalizeEmail(body.email)));
  const wait = new Promise((resolve) => setTimeout(resolve, joinMinimum));
  if (broken('unknown-town') && body.municipality === 'unisan') {
    throw new Failure('VALIDATION_FAILED', { municipality: 'invalid' });
  }
  const answer = await saveMember(body);
  if (!broken('no-minimum')) await wait;
  if (broken('slow-for-new') && isNew) await new Promise((resolve) => setTimeout(resolve, 80));
  return answer;
}

async function saveMember(body: ValidJoinRequest) {
  const { website, privacyConsent, ...details } = body;
  void privacyConsent;
  const answer = { message: 'Check your email.' };
  if (website && !broken('spam-trap-ignored')) return answer;
  const lock = hash(broken('email-case') ? body.email : normalizeEmail(body.email));
  const known = members.get(locks.get(lock) ?? '');
  if (broken('email-race')) await pause();
  if (known?.status === 'CONFIRMED') {
    await send('alreadyRegistered', known);
    return broken('reveals-members') ? { message: 'You are already a member.' } : answer;
  }
  const member: Member = {
    ...details,
    memberId: known?.memberId ?? randomUUID(),
    status: 'PENDING',
    topicInterest: details.topicInterest || null,
    privacyNoticeVersion,
    privacyConsentAt: broken('consent-time') ? new Date().toISOString() : nowText(),
    createdAt: nowText(),
    confirmedAt: null,
  };
  if (broken('logs-email')) console.log('sign-up', member.email);
  members.set(member.memberId, member);
  locks.set(lock, member.memberId);
  for (const [key, token] of tokens) if (token.memberId === member.memberId) tokens.delete(key);
  await send('confirmMembership', member, newToken('confirm', member.memberId));
  return answer;
}

const seatOf = (memberId: string) => {
  const registration = registrations.get(memberId);
  return registration ? { event: kickoff, status: registration.status } : null;
};

async function confirmMember(member: Member) {
  const alreadyConfirmed = member.status === 'CONFIRMED';
  if (alreadyConfirmed && !broken('confirm-twice')) {
    return { memberStatus: 'CONFIRMED', alreadyConfirmed, seat: seatOf(member.memberId) };
  }
  if (!alreadyConfirmed) Object.assign(member, { status: 'CONFIRMED', confirmedAt: nowText() });
  if (member.attendKickoff && status === 'OPEN') {
    const cap = broken('limit-in-code') ? 120 : limit;
    const free = placesTaken < (broken('limit-off-by-one') ? cap + 1 : cap);
    if (broken('seat-race')) await pause();
    if (free) placesTaken += 1;
    sequence += 1;
    registrations.set(member.memberId, {
      memberId: member.memberId,
      status: free ? 'RESERVED' : 'WAITING',
      registeredAt: nowText(),
      order: sequence,
    });
    const token = newToken('seat', member.memberId);
    await send(free ? 'seatReserved' : 'waitingList', member, token);
  }
  return { memberStatus: 'CONFIRMED', alreadyConfirmed, seat: seatOf(member.memberId) };
}

const inLine = (wanted: Registration['status']) =>
  [...registrations.values()]
    .filter((registration) => registration.status === wanted)
    .sort((a, b) => a.registeredAt.localeCompare(b.registeredAt) || a.order - b.order);

async function freeSeat(memberId: string) {
  const registration = registrations.get(memberId);
  if (!registration || (registration.status === 'CANCELLED' && !broken('cancel-twice'))) return;
  const hadSeat = registration.status !== 'WAITING';
  registration.status = 'CANCELLED';
  if (!hadSeat) return;
  const next = broken('promotes-last') ? inLine('WAITING').at(-1) : inLine('WAITING')[0];
  if (!next || broken('no-promotion')) {
    placesTaken -= 1;
    return;
  }
  next.status = 'RESERVED';
  await send('seatAvailable', members.get(next.memberId)!, newToken('seat', next.memberId));
}

async function cancelSeat(member: Member) {
  const before = registrations.get(member.memberId)?.status;
  await freeSeat(member.memberId);
  if (before !== 'CANCELLED') await send('seatCancelled', member);
  return { seat: seatOf(member.memberId) };
}

const eventBody = () => ({
  ...kickoff,
  status,
  limit,
  placesLeft: Math.max(0, limit - placesTaken),
});

const philippineDay = (time: string) =>
  new Date(Date.parse(time) + (broken('utc-days') ? 0 : 8 * 3600_000)).toISOString().slice(0, 10);

function findMembers(filters: { status?: string; from?: string; to?: string }) {
  return [...members.values()]
    .reverse()
    .filter((member) => !filters.status || member.status === filters.status)
    .filter((member) => !filters.from || philippineDay(member.createdAt) >= filters.from)
    .filter((member) => !filters.to || philippineDay(member.createdAt) <= filters.to)
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

const csvCell = (value: string | boolean | null) => {
  const text = String(value ?? '');
  const safe = /^[=+\-@]/.test(text) && !broken('csv-formulas') ? `'${text}` : text;
  return /[",\r\n]/.test(safe) ? `"${safe.replaceAll('"', '""')}"` : safe;
};

const record = (action: string, target: string) => {
  if (!broken('no-audit')) audit.push({ time: nowText(), id: randomUUID(), action, target });
};

interface Call {
  body?: never;
  query: { status?: string; from?: string; to?: string; limit?: number; cursor?: string };
  params: { id: string };
}

const handlers: Record<RouteName, (input: Call) => unknown> = {
  joinMember: ({ body }) => joinMember(body!),
  confirmMember: ({ body }) => confirmMember(body!),
  viewSeat: ({ body }) => ({ seat: seatOf((body! as Member).memberId) }),
  cancelSeat: ({ body }) => cancelSeat(body!),
  listEvents: () => ({ events: [eventBody()] }),
  listMembers: ({ query }) => {
    const found = findMembers(query);
    const from = Number(Buffer.from(query.cursor ?? '', 'base64url').toString() || 0);
    const to = from + (query.limit ?? 50);
    const confirmed = [...members.values()].filter((member) => member.status === 'CONFIRMED');
    return {
      members: found.slice(from, to),
      nextCursor: to < found.length ? Buffer.from(String(to)).toString('base64url') : null,
      confirmedTotal: broken('counts-pending') ? members.size : confirmed.length,
    };
  },
  exportMembers: ({ query }) => {
    record('EXPORT', 'members');
    const rows = findMembers(query).map((member) =>
      memberCsvColumns.map((column) => csvCell(member[column])),
    );
    return `\uFEFF${[memberCsvColumns, ...rows].map((row) => `${row.join(',')}\r\n`).join('')}`;
  },
  listEventRegistrations: ({ params }) => {
    if (params.id !== kickoff.eventId) throw new Failure('NOT_FOUND');
    const people = (wanted: Registration['status']) =>
      inLine(wanted).map(({ memberId, registeredAt }) => {
        const { fullName, email } = members.get(memberId)!;
        return { memberId, fullName, email, registeredAt };
      });
    return {
      event: { ...eventBody(), placesTaken },
      reserved: people('RESERVED'),
      waiting: people('WAITING'),
    };
  },
  deleteMember: async ({ params }) => {
    if (!members.has(params.id)) return null;
    record('DELETE', params.id);
    await freeSeat(params.id);
    registrations.delete(params.id);
    members.delete(params.id);
    for (const [key, id] of locks) {
      if (id === params.id && !broken('delete-keeps-lock')) locks.delete(key);
    }
    for (const [key, token] of tokens) if (token.memberId === params.id) tokens.delete(key);
    return null;
  },
};

function cleanup() {
  if (broken('no-cleanup')) return;
  for (const member of members.values()) {
    if (member.status !== 'PENDING' || now() - Date.parse(member.createdAt) < week) continue;
    members.delete(member.memberId);
    for (const [key, id] of locks) if (id === member.memberId) locks.delete(key);
    for (const [key, token] of tokens) if (token.memberId === member.memberId) tokens.delete(key);
  }
}

// --- Sign-in ---

const secret = randomBytes(32);
const sign = (text: string) => createHmac('sha256', secret).update(text).digest('base64url');
const part = (value: object) => Buffer.from(JSON.stringify(value)).toString('base64url');

function accessToken(groups: string[]) {
  const text = `${part({ alg: 'HS256', typ: 'JWT' })}.${part({ sub: randomUUID(), 'cognito:groups': groups })}`;
  return `${text}.${sign(text)}`;
}

function groupsOf(authorization = ''): Role[] | null {
  const [header, payload, signature] = authorization.replace(/^Bearer /, '').split('.');
  if (!payload || signature !== sign(`${header}.${payload}`)) return null;
  const claims = JSON.parse(Buffer.from(payload, 'base64url').toString()) as Record<string, Role[]>;
  return claims['cognito:groups'] ?? [];
}

// --- HTTP ---

function reply(response: ServerResponse, code: number, body: unknown) {
  const text = typeof body === 'string';
  if (body === null || body === undefined) {
    response.writeHead(code).end();
    return;
  }
  response
    .writeHead(code, { 'content-type': text ? 'text/csv; charset=utf-8' : 'application/json' })
    .end(text ? body : JSON.stringify(body));
}

async function readBody(incoming: IncomingMessage): Promise<unknown> {
  const chunks: Buffer[] = [];
  for await (const chunk of incoming) chunks.push(chunk as Buffer);
  try {
    return JSON.parse(Buffer.concat(chunks).toString());
  } catch {
    return undefined;
  }
}

const reset = async (options: { limit?: number; status?: 'OPEN' | 'CLOSED' } = {}) => {
  members = new Map();
  locks = new Map();
  registrations = new Map();
  tokens = new Map();
  audit = [];
  limit = options.limit ?? 120;
  status = options.status ?? 'OPEN';
  placesTaken = 0;
  clockOffset = 0;
  await rm(mailDir, { recursive: true, force: true });
  await mkdir(mailDir, { recursive: true });
};

async function local(path: string, body: unknown): Promise<[number, unknown]> {
  switch (path) {
    case 'reset':
      await reset(body as { limit?: number });
      return [204, null];
    case 'token':
      return [200, { accessToken: accessToken((body as { groups: string[] }).groups) }];
    case 'clock': {
      const { now: time } = body as { now: string | null };
      clockOffset = time === null ? 0 : Date.parse(time) - Date.now();
      return [204, null];
    }
    case 'cleanup':
      cleanup();
      return [204, null];
    default:
      return [404, { message: 'Not Found' }];
  }
}

function match(method: string, path: string) {
  for (const [name, route] of Object.entries(routes) as [RouteName, Route][]) {
    const pattern = new RegExp(`^${route.path.replace('{id}', '(?<id>[^/]+)')}$`);
    const found = pattern.exec(path);
    if (found && route.method === method) return { name, route, id: found.groups?.id ?? '' };
  }
  return null;
}

const check = <T>(schema: Route['body'], value: unknown): T => {
  const result = schema!.safeParse(value);
  if (!result.success) throw new Failure('VALIDATION_FAILED', toFieldErrors(result.error));
  return result.data as T;
};

async function answer(incoming: IncomingMessage): Promise<[number, unknown]> {
  const url = new URL(incoming.url ?? '/', 'http://stub');
  const body = await readBody(incoming);
  if (url.pathname.startsWith('/__local/')) return local(url.pathname.slice(9), body);
  const found = match(incoming.method ?? '', url.pathname);
  if (!found) {
    if (broken('get-confirms') && url.pathname === '/api/members/confirm') {
      const token = url.searchParams.get('token');
      if (token) return [200, await confirmMember(useToken(token, 'confirm'))];
    }
    return [404, { message: 'Not Found' }];
  }
  const { name, route, id } = found;

  const groups = groupsOf(incoming.headers.authorization);
  if (typeof route.access !== 'string' && !groups && !broken('no-sign-in')) {
    return [401, { message: 'Unauthorized' }];
  }
  if (incoming.headers['x-local-direct'] === '1' && !broken('origin-open')) {
    throw new Failure('FORBIDDEN');
  }
  if (typeof route.access !== 'string') {
    const allowed: readonly string[] = broken('role-ignored') ? roles : route.access;
    const held = groups ?? [];
    if (!held.some((group) => allowed.includes(group)) && !broken('no-sign-in')) {
      throw new Failure('FORBIDDEN');
    }
  }

  const input: Call = { query: {}, params: { id } };
  if (route.params) check(route.params, { id });
  if (route.query) input.query = check(route.query, Object.fromEntries(url.searchParams));
  if (route.body) {
    if (typeof body !== 'object' || body === null || Array.isArray(body)) {
      throw new Failure('VALIDATION_FAILED');
    }
    input.body = (
      route.access === 'token'
        ? useToken(
            (body as { token?: unknown }).token,
            name === 'confirmMember' ? 'confirm' : 'seat',
          )
        : check(route.body, body)
    ) as never;
  }
  return [route.success.status, await handlers[name](input)];
}

createServer((incoming, response) => {
  answer(incoming).then(
    ([code, body]) => reply(response, code, body),
    (error: unknown) => {
      const failure = error instanceof Failure ? error : new Failure('INTERNAL_ERROR');
      if (!(error instanceof Failure)) console.error(error);
      const { code, fields } = failure;
      reply(response, errorStatus[code], { error: { code, message: `Failed: ${code}`, fields } });
    },
  );
}).listen(apiPort);

// --- The two DynamoDB operations the tests use, with the keys of section 5 ---

function storedItems() {
  const rows: Record<string, unknown>[] = [
    { PK: `EVENT#${kickoff.eventId}`, SK: 'META', limit, placesTaken, status },
    ...[...members.values()].map((m) => ({ PK: `MEMBER#${m.memberId}`, SK: 'PROFILE', ...m })),
    ...[...locks].map(([key, memberId]) => ({ PK: `EMAIL#${key}`, SK: 'LOCK', memberId })),
    ...[...registrations.values()].map((r) => ({
      PK: `EVENT#${kickoff.eventId}`,
      SK: `REG#${r.memberId}`,
      ...r,
    })),
    ...[...tokens].map(([key, { raw, ...token }]) => ({
      PK: `TOKEN#${key}`,
      SK: 'META',
      ...token,
      ...(broken('raw-tokens') ? { raw } : {}),
    })),
    ...audit.map(({ time, id, ...entry }) => ({
      PK: `AUDIT#${time.slice(0, 7)}`,
      SK: `${time}#${id}`,
      ...entry,
    })),
  ];
  return rows.map((row) =>
    Object.fromEntries(Object.entries(row).map(([name, value]) => [name, { S: String(value) }])),
  );
}

createServer((incoming, response) => {
  const operation = String(incoming.headers['x-amz-target']).split('.')[1];
  incoming.resume();
  reply(
    response,
    200,
    operation === 'ListTables' ? { TableNames: ['stub'] } : { Items: storedItems() },
  );
}).listen(dynamoPort);

await reset();
console.log(`Stub API on ${apiPort}`);
