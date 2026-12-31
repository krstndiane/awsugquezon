import { expect, test } from 'vitest';
import type { HttpHandler } from '../src/http/http-function.ts';
import { cancelSeat } from '../src/domain/seats.ts';
import { days, useApi } from './api.ts';

const api = useApi();

/** Keep in step with the table in README.md, which the infrastructure agent grants. */
const allowed = {
  join: ['DeleteItem', 'GetItem', 'PutItem'],
  confirm: ['GetItem', 'PutItem', 'UpdateItem'],
  events: ['Query GSI1'],
  seat: ['GetItem', 'PutItem', 'Query', 'UpdateItem'],
  adminRead: ['BatchGetItem', 'GetItem', 'Query GSI1'],
  adminExport: ['PutItem', 'Query GSI1'],
  adminDelete: ['DeleteItem', 'GetItem', 'PutItem', 'Query', 'UpdateItem'],
  cleanup: ['DeleteItem', 'GetItem', 'PutItem', 'Query', 'Query GSI1', 'UpdateItem'],
};

interface Input {
  IndexName?: string;
  TransactItems?: Record<string, unknown>[];
}

test('each function uses exactly the documented DynamoDB actions', async () => {
  const used = new Map<string, Set<string>>();
  let current = 'none';
  api.table.db.middlewareStack.add(
    (next, context) => (args) => {
      const actions = used.get(current) ?? new Set<string>();
      used.set(current, actions);
      const name = String(context.commandName).replace('Command', '');
      const { IndexName, TransactItems } = args.input as Input;
      if (name === 'TransactWriteItems' || name === 'TransactWrite') {
        for (const item of TransactItems ?? []) {
          const [kind = ''] = Object.keys(item);
          actions.add(kind === 'ConditionCheck' ? 'ConditionCheckItem' : `${kind}Item`);
        }
      } else if (/^(Get|Put|Update|Delete|BatchGet|BatchWrite)$/.test(name)) {
        actions.add(`${name}Item`);
      } else {
        actions.add(IndexName ? `${name} ${IndexName}` : name);
      }
      return next(args);
    },
    { step: 'initialize' },
  );

  const run = async (name: string, action: () => Promise<unknown>) => {
    current = name;
    try {
      return await action();
    } finally {
      current = 'none';
    }
  };
  const lead = await api.signIn('lead');
  await api.reset({ limit: 1 });
  const add = async (name: string) => {
    const email = `${name}@example.com`;
    await run('join', () => api.join({ email }));
    await run('join', () => api.join({ email }));
    const token = await api.token(email, 'confirmMembership');
    await run('confirm', () => api.confirm(token));
    await run('confirm', () => api.confirm(token));
    await run('join', () => api.join({ email }));
  };
  for (const name of ['one', 'two', 'three', 'four']) await add(name);
  await run('events', () => api.call('GET', '/api/events'));
  const seat = await api.token('one@example.com', 'seatReserved');
  await run('seat', () => api.view(seat));
  await run('seat', () => api.cancel(seat));
  for (const url of ['members', 'events/kickoff-2027/registrations']) {
    await run('adminRead', () => api.call('GET', `/api/admin/${url}`, undefined, lead));
  }
  await run('adminExport', () => api.call('GET', '/api/admin/members/export', undefined, lead));
  // The person with the seat first, so that someone else is promoted.
  const [reserved] = await api.registrations('RESERVED');
  const ids = (await api.items('MEMBER#')).map(({ memberId }) => memberId);
  for (const memberId of new Set([reserved?.['memberId'], ...ids])) {
    await run('adminDelete', () =>
      api.call('DELETE', `/api/admin/members/${String(memberId)}`, undefined, lead),
    );
  }
  // Work for every part of cleanup: an old sign-up and a promotion that was interrupted.
  await api.join({ email: 'late@example.com' });
  const { seatToken } = await api.addMember('five');
  await api.addMember('six');
  await cancelSeat(api.store, seatToken);
  await api.control('clock', { now: days(8) });
  await run('cleanup', () => api.control('cleanup'));
  expect(await api.items('MEMBER#')).toHaveLength(2);
  expect(await api.registrations('RESERVED')).toHaveLength(1);

  used.delete('none');
  expect(
    Object.fromEntries([...used].map(([name, actions]) => [name, [...actions].sort()])),
  ).toEqual(allowed);
});

test('a function answers only its own routes', async () => {
  const request = async (handler: HttpHandler, method: string, path: string) =>
    (
      await handler({
        headers: { 'x-origin-verify': api.secret },
        requestContext: { http: { method, path } },
      } as unknown as Parameters<HttpHandler>[0])
    ).statusCode;
  expect(await request(api.handlers.listEvents, 'GET', '/api/events')).toBe(200);
  expect(await request(api.handlers.listEvents, 'POST', '/api/events')).toBe(404);
  expect(await request(api.handlers.listEvents, 'GET', '/api/admin/members')).toBe(404);
  // Without claims, an admin route refuses even if the authorizer were missing.
  expect(await request(api.handlers.listMembers, 'GET', '/api/admin/members')).toBe(401);
});
