import { randomUUID } from 'node:crypto';
import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { ScanCommand } from '@aws-sdk/lib-dynamodb';
import type { ConfirmResponse, ErrorResponse, JoinRequest, Seat } from '@cloud-quezon/contract';
import { mockJoinRequest } from '@cloud-quezon/contract/mocks';
import { afterAll, beforeAll, beforeEach, expect, inject } from 'vitest';
import { createLocalApi, type LocalOptions } from '../local/app.ts';
import type { EmailMessage } from '../src/email/compose.ts';

export type SavedEmail = EmailMessage & { sentAt: string };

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
      ...options,
    });
    await new Promise<void>((resolve) => local.server.listen(0, '127.0.0.1', resolve));
    origin = `http://127.0.0.1:${(local.server.address() as AddressInfo).port}`;
  });
  beforeEach(() => api.control('reset'));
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
    get store() {
      return local.store;
    },
    get handlers() {
      return local.handlers;
    },
    get secret() {
      return local.secret;
    },

    async control(name: string, body: unknown = {}) {
      const response = await call('POST', `/__local/${name}`, body);
      expect(response.status).toBeLessThan(300);
      return response;
    },
    async signIn(...groups: string[]) {
      const response = await call<{ accessToken: string }>('POST', '/__local/token', { groups });
      return { authorization: `Bearer ${response.body.accessToken}` };
    },

    /** Saved emails in sending order. */
    async emails(filter: Partial<SavedEmail> = {}) {
      const names = (await readdir(mailDir)).sort();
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
      const { Items = [] } = await local.store.db.send(
        new ScanCommand({ TableName: local.store.table, ConsistentRead: true }),
      );
      return (Items as Record<string, unknown>[]).filter((item) =>
        String(item['PK']).startsWith(prefix),
      );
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

export const days = (count: number, from = Date.now()) =>
  new Date(from + count * 24 * 60 * 60 * 1000).toISOString();
