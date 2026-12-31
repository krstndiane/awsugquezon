import { randomUUID } from 'node:crypto';
import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { ScanCommand } from '@aws-sdk/lib-dynamodb';
import type { ConfirmResponse, ErrorResponse, JoinRequest, Seat } from '@cloud-quezon/contract';
import { mockJoinRequest } from '@cloud-quezon/contract/mocks';
import { afterAll, beforeAll, beforeEach, expect, inject, vi } from 'vitest';
import { createLocalApi, type LocalOptions } from '../local/app.ts';
import { within } from '../src/data/store.ts';
import type { EmailMessage } from '../src/email/compose.ts';

export type SavedEmail = EmailMessage & { sentAt: string };

/** Before the kickoff, whatever the real date is, so these tests keep working after it. */
export const testStart = Date.parse('2027-01-05T02:00:00.000Z');

interface Command {
  input: Record<string, unknown>;
}

/** Starts the real API on DynamoDB Local for one test file, and empties it before each test. */
export function useApi(options: Partial<LocalOptions> = {}) {
  let local: Awaited<ReturnType<typeof createLocalApi>>;
  let origin: string;
  let mailDir: string;

  beforeAll(async () => {
    mailDir = await mkdtemp(path.join(tmpdir(), 'cloud-quezon-mail-'));
    local = await createLocalApi({
      dynamoDbPort: inject('dynamoDbPort'),
      table: `test-${randomUUID()}`,
      mailDir,
      siteOrigin: 'https://example.org',
      contactEmail: 'hello@example.org',
      joinMinimumMs: 0,
      ...options,
    });
    await new Promise<void>((resolve) => local.server.listen(0, '127.0.0.1', resolve));
    origin = `http://127.0.0.1:${(local.server.address() as AddressInfo).port}`;
  });
  beforeEach(() => api.reset());
  afterAll(async () => {
    local.server.close();
    local.server.closeAllConnections();
    await rm(mailDir, { recursive: true, force: true });
  });

  async function call<Body = ErrorResponse>(
    method: string,
    url: string,
    body?: unknown,
    headers: Record<string, string> = {},
  ) {
    const response = await fetch(`${origin}${url}`, {
      method,
      headers,
      ...(body !== undefined && { body: typeof body === 'string' ? body : JSON.stringify(body) }),
    });
    // Unlike response.text(), this keeps a byte order mark.
    const text = Buffer.from(await response.arrayBuffer()).toString();
    const isJson = response.headers.get('content-type') === 'application/json';
    return {
      status: response.status,
      headers: response.headers,
      text,
      body: (isJson ? JSON.parse(text) : undefined) as Body,
    };
  }

  const api = {
    call,
    get table() {
      return local.table;
    },
    /** For calling domain code directly, as one request would. */
    get store() {
      return within(local.table, 20_000);
    },
    get handlers() {
      return local.handlers;
    },
    get cleanup() {
      return local.cleanup;
    },
    get secret() {
      return local.secret;
    },

    async control(name: string, body: unknown = {}) {
      const response = await call('POST', `/__local/${name}`, body);
      expect(response.status).toBeLessThan(300);
      return response;
    },
    async reset(event: { limit?: number; status?: 'OPEN' | 'CLOSED' } = {}) {
      await api.control('reset', event);
      await api.control('clock', { now: new Date(testStart).toISOString() });
    },
    /**
     * Puts `step` between the code and DynamoDB until the returned function is called. Tests use it
     * to do something at an exact moment, or to imitate a failure.
     */
    intercept(step: (command: Command, run: () => Promise<unknown>) => Promise<unknown>) {
      const { db } = local.table;
      const send = db.send.bind(db) as (...args: unknown[]) => Promise<unknown>;
      const spy = vi
        .spyOn(db, 'send')
        .mockImplementation(((...args: unknown[]) =>
          step(args[0] as Command, () => send(...args))) as never);
      return () => spy.mockRestore();
    },
    async signIn(...groups: string[]) {
      const response = await call<{ accessToken: string }>('POST', '/__local/token', { groups });
      return { authorization: `Bearer ${response.body.accessToken}` };
    },

    /** Saved emails in sending order. */
    async emails(filter: Partial<SavedEmail> = {}) {
      // Files that are still being written end in .tmp and can disappear.
      const names = (await readdir(mailDir)).filter((name) => name.endsWith('.json')).sort();
      const all = await Promise.all(
        names.map(
          async (name) =>
            JSON.parse(await readFile(path.join(mailDir, name), 'utf8')) as SavedEmail,
        ),
      );
      return all.filter((email) =>
        Object.entries(filter).every(([key, value]) => email[key as keyof SavedEmail] === value),
      );
    },
    /** The token in the newest email to this address. */
    async token(to: string, template: SavedEmail['template']) {
      const email = (await api.emails({ to, template })).at(-1);
      const token = /#token=([0-9a-f]+)/.exec(email?.text ?? '')?.[1];
      if (!token) throw new Error(`No ${template} link was sent to ${to}`);
      return token;
    },

    join: (details: Partial<JoinRequest> = {}) =>
      call<{ message: string }>('POST', '/api/members', { ...mockJoinRequest, ...details }),
    confirm: <Body = ConfirmResponse>(token: string) =>
      call<Body>('POST', '/api/members/confirm', { token }),
    view: <Body = { seat: Seat }>(token: string) =>
      call<Body>('POST', '/api/registrations/view', { token }),
    cancel: <Body = { seat: Seat }>(token: string) =>
      call<Body>('POST', '/api/registrations/cancel', { token }),

    /** Signs many people up, 20 at a time as the throttle allows, and returns their links. */
    async joinMany(count: number, name: string) {
      const emails = Array.from({ length: count }, (_, i) => `${name}${i}@example.com`);
      for (let i = 0; i < count; i += 20) {
        const answers = await Promise.all(
          emails.slice(i, i + 20).map((email) => api.join({ email })),
        );
        expect(answers.map(({ status }) => status)).toEqual(answers.map(() => 202));
      }
      const tokens = new Map(
        (await api.emails({ template: 'confirmMembership' })).map(({ to, text }) => [
          to,
          /#token=([0-9a-f]+)/.exec(text)?.[1] ?? '',
        ]),
      );
      return emails.map((email) => tokens.get(email) ?? '');
    },
    /** Signs up and confirms one made-up person. */
    async addMember(name: string, details: Partial<JoinRequest> = {}) {
      const email = `${name}@example.com`;
      expect((await api.join({ email, ...details })).status).toBe(202);
      const confirmToken = await api.token(email, 'confirmMembership');
      const response = await api.confirm(confirmToken);
      expect(response.status).toBe(200);
      const status = response.body.seat?.status;
      const template = { RESERVED: 'seatReserved', WAITING: 'waitingList' } as const;
      const seatToken =
        status === 'RESERVED' || status === 'WAITING'
          ? await api.token(email, template[status])
          : '';
      return { email, confirmToken, seatToken, status };
    },

    /** Every item in the table, to check exactly what is stored. */
    async items(prefix = '') {
      const items: Record<string, unknown>[] = [];
      let start: Record<string, unknown> | undefined;
      do {
        const page = await local.table.db.send(
          new ScanCommand({
            TableName: local.table.table,
            ConsistentRead: true,
            ExclusiveStartKey: start,
          }),
        );
        items.push(...(page.Items ?? []));
        start = page.LastEvaluatedKey;
      } while (start);
      return items.filter((item) => String(item['PK']).startsWith(prefix));
    },
    async event() {
      const [event] = (await api.items('EVENT#')).filter((item) => item['SK'] === 'META');
      return event as { placesTaken: number; waitingCount: number; limit: number };
    },
    async registrations(status: string) {
      return (await api.items('EVENT#')).filter(
        (item) => String(item['SK']).startsWith('REG#') && item['status'] === status,
      );
    },
  };
  return api;
}

export const days = (count: number, from = testStart) =>
  new Date(from + count * 24 * 60 * 60 * 1000).toISOString();
