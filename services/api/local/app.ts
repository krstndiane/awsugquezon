import { randomBytes } from 'node:crypto';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { BatchWriteCommand, ScanCommand } from '@aws-sdk/lib-dynamodb';
import { routes, type Route, type RouteName } from '@cloud-quezon/contract';
import { within, type Table } from '../src/data/store.ts';
import { createEvent, kickoffEventId } from '../src/domain/events.ts';
import type { Mailer } from '../src/email/mailer.ts';
import { adminDeleteFunction } from '../src/functions/admin-delete.ts';
import { adminExportFunction } from '../src/functions/admin-export.ts';
import { adminReadFunction } from '../src/functions/admin-read.ts';
import { cleanupFunction } from '../src/functions/cleanup.ts';
import { confirmFunction } from '../src/functions/confirm.ts';
import { eventsFunction } from '../src/functions/events.ts';
import { joinFunction } from '../src/functions/join.ts';
import { seatFunction } from '../src/functions/seat.ts';
import type { HttpEvent, HttpHandler } from '../src/http/http-function.ts';
import { errorCode, logProblem } from '../src/log.ts';
import { createFileMailer } from './file-mailer.ts';
import { createAccessToken, readAccessToken } from './sign-in.ts';
import { createLocalTable, localClient } from './table.ts';

export interface LocalOptions {
  dynamoDbPort: number;
  table: string;
  mailDir: string;
  siteOrigin: string;
  contactEmail: string;
  /** The shortest time a sign-up takes. Left out, it is the same as in production. */
  joinMinimumMs?: number;
  /** Tests replace this to make sending fail. */
  wrapMailer?: (mailer: Mailer) => Mailer;
}

/** The real functions behind a small stand-in for CloudFront, API Gateway and EventBridge. */
export async function createLocalApi(options: LocalOptions) {
  const { client, db } = localClient(options.dynamoDbPort);
  await createLocalTable(client, options.table);

  let clockOffset = 0;
  const now = () => new Date(Date.now() + clockOffset);
  const table: Table = { db, table: options.table, now };
  const files = createFileMailer(options.mailDir, now);
  const mail = {
    mailer: options.wrapMailer?.(files) ?? files,
    siteOrigin: options.siteOrigin,
    contactEmail: options.contactEmail,
  };

  const secret = randomBytes(16).toString('hex');
  const seat = seatFunction(secret, table, mail);
  const adminRead = adminReadFunction(secret, table);
  const cleanup = cleanupFunction(table, mail);
  const handlers: Record<RouteName, HttpHandler> = {
    joinMember: joinFunction(secret, table, mail, options.joinMinimumMs),
    confirmMember: confirmFunction(secret, table, mail),
    listEvents: eventsFunction(secret, table),
    viewSeat: seat,
    cancelSeat: seat,
    listMembers: adminRead,
    listEventRegistrations: adminRead,
    exportMembers: adminExportFunction(secret, table),
    deleteMember: adminDeleteFunction(secret, table, mail),
  };
  const gateway = Object.entries(routes).map(([name, route]: [string, Route]) => ({
    handler: handlers[name as RouteName],
    method: route.method,
    signedIn: typeof route.access !== 'string',
    path: new RegExp(`^${route.path.replace(/\{\w+\}/g, '[^/]+')}$`),
  }));

  async function reset({
    limit = 120,
    status = 'OPEN',
  }: { limit?: number; status?: 'OPEN' | 'CLOSED' } = {}) {
    clockOffset = 0;
    let start: Record<string, unknown> | undefined;
    do {
      const page = await db.send(
        new ScanCommand({
          TableName: table.table,
          ProjectionExpression: 'PK, SK',
          ConsistentRead: true,
          ExclusiveStartKey: start,
        }),
      );
      const keys = page.Items ?? [];
      for (let i = 0; i < keys.length; i += 25) {
        const requests = keys.slice(i, i + 25).map((Key) => ({ DeleteRequest: { Key } }));
        await db.send(new BatchWriteCommand({ RequestItems: { [table.table]: requests } }));
      }
      start = page.LastEvaluatedKey;
    } while (start);
    await files.clear();
    await createEvent(within(table, 10_000), {
      eventId: kickoffEventId,
      slug: kickoffEventId,
      title: 'AWS User Group Quezon Kickoff',
      date: '2027-01-22',
      startTime: null,
      venue: null,
      status,
      limit,
    });
  }

  async function control(request: IncomingMessage, path: string, text: string): Promise<Answer> {
    if (request.method !== 'POST') return notFound;
    let body: Record<string, unknown>;
    try {
      const value: unknown = JSON.parse(text || '{}');
      if (typeof value !== 'object' || value === null) return badRequest('a JSON object');
      body = value as Record<string, unknown>;
    } catch {
      return badRequest('JSON');
    }
    switch (path) {
      case '/__local/reset': {
        const { limit, status } = body;
        if (limit !== undefined && !(Number.isInteger(limit) && Number(limit) >= 0)) {
          return badRequest('limit: a whole number');
        }
        if (status !== undefined && status !== 'OPEN' && status !== 'CLOSED') {
          return badRequest('status: OPEN or CLOSED');
        }
        await reset({ limit: limit as number | undefined, status });
        return { status: 204 };
      }
      case '/__local/token': {
        const { groups } = body;
        if (!Array.isArray(groups) || !groups.every((group) => typeof group === 'string')) {
          return badRequest('groups: a list of names');
        }
        return json(200, { accessToken: createAccessToken(groups) });
      }
      case '/__local/clock': {
        const time = body['now'];
        const target = typeof time === 'string' ? Date.parse(time) : NaN;
        if (time !== null && Number.isNaN(target)) return badRequest('now: a time or null');
        // The clock keeps running from the new time, so later requests still get later times.
        clockOffset = time === null ? 0 : target - Date.now();
        return { status: 204 };
      }
      case '/__local/cleanup':
        await cleanup();
        return { status: 204 };
      default:
        return notFound;
    }
  }

  async function answer(request: IncomingMessage): Promise<Answer> {
    const url = new URL(request.url ?? '/', 'http://local');
    const chunks: Buffer[] = [];
    for await (const chunk of request) chunks.push(chunk as Buffer);
    const body = Buffer.concat(chunks).toString();
    if (url.pathname.startsWith('/__local/')) return control(request, url.pathname, body);

    const route = gateway.find((r) => r.method === request.method && r.path.test(url.pathname));
    if (!route) return notFound;
    const claims = route.signedIn ? readAccessToken(request.headers.authorization) : null;
    if (route.signedIn && !claims) return json(401, { message: 'Unauthorized' });

    const headers: Record<string, string> = {};
    for (const [name, value] of Object.entries(request.headers)) headers[name] = String(value);
    if (headers['x-local-direct'] !== '1') headers['x-origin-verify'] = secret;

    const query: Record<string, string> = {};
    for (const [name, value] of url.searchParams) {
      query[name] = name in query ? `${query[name]},${value}` : value;
    }
    const time = now();
    const event: HttpEvent = {
      version: '2.0',
      routeKey: '$default',
      rawPath: url.pathname,
      rawQueryString: url.search.slice(1),
      headers,
      queryStringParameters: query,
      requestContext: {
        accountId: 'local',
        apiId: 'local',
        domainName: 'local',
        domainPrefix: 'local',
        http: {
          method: route.method,
          path: url.pathname,
          protocol: 'HTTP/1.1',
          sourceIp: '127.0.0.1',
          userAgent: 'local',
        },
        requestId: 'local',
        routeKey: '$default',
        stage: '$default',
        time: time.toISOString(),
        timeEpoch: time.getTime(),
        ...(claims && { authorizer: { jwt: { claims } } }),
      },
      body,
      isBase64Encoded: false,
    };
    const result = await route.handler(event);
    return {
      status: result.statusCode ?? 200,
      headers: result.headers as Record<string, string>,
      body: result.body,
    };
  }

  const respond = async (request: IncomingMessage, response: ServerResponse) => {
    let result: Answer;
    try {
      result = await answer(request);
    } catch (error) {
      logProblem('LOCAL_SERVER_FAILED', { error: errorCode(error) });
      result = json(500, { message: 'Internal Server Error' });
    }
    response.writeHead(result.status, result.headers).end(result.body);
  };
  const server = createServer((request, response) => void respond(request, response));

  await reset();
  return { server, table, handlers, cleanup, secret };
}

interface Answer {
  status: number;
  headers?: Record<string, string>;
  body?: string;
}

const json = (status: number, body: unknown): Answer => ({
  status,
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify(body),
});
const notFound = json(404, { message: 'Not Found' });
const badRequest = (expected: string) => json(400, { message: `Expected ${expected}` });
