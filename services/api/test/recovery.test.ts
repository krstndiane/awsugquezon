import { UpdateCommand } from '@aws-sdk/lib-dynamodb';
import { mockJoinRequest } from '@cloud-quezon/contract/mocks';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { eventKey } from '../src/data/keys.ts';
import { within } from '../src/data/store.ts';
import { confirm, deleteMember } from '../src/domain/membership.ts';
import { cancelSeat, promoteWaiting } from '../src/domain/seats.ts';
import { createToken, readToken } from '../src/domain/tokens.ts';
import { testStart, useApi } from './api.ts';

let failing = false;
let attempts = 0;
const api = useApi({
  wrapMailer: (mailer) => ({
    async send(message) {
      if (message.template !== 'confirmMembership') attempts += 1;
      if (failing) throw new Error(`Cannot send to ${message.to}`);
      await mailer.send(message);
    },
  }),
});

const lines: string[] = [];
beforeEach(() => {
  failing = false;
  attempts = 0;
  lines.length = 0;
  for (const method of ['log', 'error'] as const) {
    vi.spyOn(console, method).mockImplementation((line: unknown) => void lines.push(String(line)));
  }
});
afterEach(() => void vi.restoreAllMocks());

const failures = () => lines.filter((line) => line.includes('EMAIL_SEND_FAILED'));
const cleanupAfter = async (minutes: number) => {
  await api.control('clock', { now: new Date(testStart + minutes * 60_000).toISOString() });
  await api.control('cleanup');
};
const due = async () => (await api.items('EVENT#')).filter((item) => item['emailDue']);
const busy = (name: string) => Object.assign(new Error('busy'), { name });
const isPut = (input: Record<string, unknown>) => 'TransactItems' in input;

describe('without any further action by a person', () => {
  test('cleanup gives away a seat that an interrupted cancellation left free', async () => {
    await api.reset({ limit: 1 });
    const seated = await api.addMember('seated');
    const first = await api.addMember('first');
    // The function stops after freeing the place.
    await cancelSeat(api.store, seated.seatToken);
    const second = await api.addMember('second');
    expect(await api.event()).toMatchObject({ placesTaken: 0, waitingCount: 2 });

    await api.control('cleanup');
    expect(await api.event()).toMatchObject({ placesTaken: 1, waitingCount: 1 });
    const link = await api.token(first.email, 'seatAvailable');
    expect((await api.view(link)).body.seat.status).toBe('RESERVED');
    expect((await api.view(second.seatToken)).body.seat.status).toBe('WAITING');
  });

  test('cleanup gives away new places after the limit was raised', async () => {
    await api.reset({ limit: 1 });
    await api.addMember('seated');
    for (let i = 0; i < 3; i++) await api.addMember(`waiting${i}`);
    await api.table.db.send(
      new UpdateCommand({
        TableName: api.table.table,
        Key: eventKey('kickoff-2027'),
        UpdateExpression: 'SET #limit = :limit',
        ExpressionAttributeNames: { '#limit': 'limit' },
        ExpressionAttributeValues: { ':limit': 3 },
      }),
    );
    await api.control('cleanup');
    expect(await api.event()).toMatchObject({ placesTaken: 3, waitingCount: 1 });
    expect((await api.emails({ template: 'seatAvailable' })).map(({ to }) => to).sort()).toEqual([
      'waiting0@example.com',
      'waiting1@example.com',
    ]);
  });

  test('a promotion that stopped halfway blocks others for a short time only', async () => {
    await api.reset({ limit: 1 });
    const seated = await api.addMember('seated');
    await api.addMember('waiting');
    const restore = api.intercept(async ({ input }, run) => {
      if (isPut(input) && JSON.stringify(input).includes('"seatAvailable"'))
        throw new Error('stop');
      return run();
    });
    expect((await api.cancel(seated.seatToken)).status).toBe(200);
    restore();
    expect(lines.join()).toContain('PROMOTION_INCOMPLETE');
    await api.control('cleanup');
    expect((await api.event()).placesTaken).toBe(0);
    await cleanupAfter(1);
    expect((await api.event()).placesTaken).toBe(1);
    expect(await api.emails({ template: 'seatAvailable' })).toHaveLength(1);
  });

  test('cleanup sends a ticket email that a stopped function never sent, once', async () => {
    await api.join();
    const token = await api.token(mockJoinRequest.email, 'confirmMembership');
    const { notices } = await confirm(api.store, token); // and then nothing is sent
    const [notice] = notices;
    if (notice?.template !== 'seatReserved') throw new Error('expected a ticket');
    expect(await due()).toHaveLength(1);
    expect(JSON.stringify(await due())).not.toContain(notice.token);

    // The request could still be about to send it.
    await cleanupAfter(1);
    expect(await api.emails({ template: 'seatReserved' })).toHaveLength(0);

    await cleanupAfter(3);
    await cleanupAfter(13);
    expect(await api.emails({ template: 'seatReserved' })).toHaveLength(1);
    const fresh = await api.token(mockJoinRequest.email, 'seatReserved');
    expect(fresh).not.toBe(notice.token);
    expect((await api.view(fresh)).body.seat.status).toBe('RESERVED');
    expect(await due()).toHaveLength(0);
  });

  test('five cleanups at the same time send it once', async () => {
    await api.join();
    await confirm(api.store, await api.token(mockJoinRequest.email, 'confirmMembership'));
    await api.control('clock', { now: new Date(testStart + 180_000).toISOString() });
    await Promise.all(Array.from({ length: 5 }, () => api.control('cleanup')));
    expect(attempts).toBe(1);
  });

  test('a waiting-list email is replaced by the seat email after a promotion', async () => {
    await api.reset({ limit: 1 });
    const seated = await api.addMember('seated');
    failing = true;
    await api.join({ email: 'waiting@example.com' });
    failing = false;
    await api.join({ email: 'waiting@example.com' });
    failing = true;
    await api.confirm(await api.token('waiting@example.com', 'confirmMembership'));
    await api.cancel(seated.seatToken);
    failing = false;
    await cleanupAfter(3);
    expect((await api.emails({ to: 'waiting@example.com' })).map((e) => e.template)).toEqual([
      'confirmMembership',
      'seatAvailable',
    ]);
  });
});

test('gives up after 4 attempts and logs every failure', async () => {
  await api.join();
  const token = await api.token(mockJoinRequest.email, 'confirmMembership');
  failing = true;
  expect((await api.confirm(token)).status).toBe(200);
  for (let i = 1; i <= 7; i++) await cleanupAfter(i * 10);
  expect(attempts).toBe(4);
  expect(failures()).toHaveLength(5);
  expect(failures().at(-1)).toContain('AttemptsUsedUp');
  expect(await due()).toHaveLength(0);
  expect(lines.join()).not.toContain('@');
});

test('sends nothing to people who cancelled or were deleted meanwhile', async () => {
  const tokens = await api.joinMany(2, 'person');
  const [cancelled, deleted] = await Promise.all(
    tokens.map(async (token) => (await confirm(api.store, token)).notices[0]),
  );
  if (cancelled?.template !== 'seatReserved' || !deleted) throw new Error('expected tickets');
  await cancelSeat(api.store, cancelled.token);
  await deleteMember(api.store, deleted.member.memberId, 'test');
  await cleanupAfter(10);
  expect(attempts).toBe(0);
  expect(await api.items('TOKEN#')).toHaveLength(2);
});

test('a failure after a promotion does not lose its email, and the seat goes first', async () => {
  await api.reset({ limit: 1 });
  const seated = await api.addMember('seated');
  await api.addMember('waiting');
  const restore = api.intercept(({ input }, run) =>
    input['UpdateExpression'] === 'REMOVE promotingUntil'
      ? Promise.reject(new Error('stop'))
      : run(),
  );
  expect((await api.cancel(seated.seatToken)).status).toBe(200);
  restore();
  expect(await api.emails({ template: 'seatAvailable' })).toHaveLength(1);
});

test('deletion also removes a token that a promotion adds at the same moment', async () => {
  await api.reset({ limit: 1 });
  const seated = await api.addMember('seated');
  const waiting = await api.addMember('waiting');
  const member = (await api.items('MEMBER#')).find(({ email }) => email === waiting.email);
  const memberId = String(member?.['memberId']);

  let interrupted = false;
  const restore = api.intercept(async ({ input }, run) => {
    const key = input['Key'] as { SK?: string } | undefined;
    // The profile has been read, the registration has not.
    if (!interrupted && !('UpdateExpression' in input) && key?.SK === `REG#${memberId}`) {
      interrupted = true;
      await cancelSeat(api.store, seated.seatToken);
      await promoteWaiting(api.store, 'kickoff-2027');
    }
    return run();
  });
  await deleteMember(api.store, memberId, 'test');
  restore();

  expect(interrupted).toBe(true);
  expect((await api.items('TOKEN#')).filter((item) => item['memberId'] === memberId)).toEqual([]);
  expect(await api.items('MEMBER#')).toHaveLength(1);
  expect(await api.event()).toMatchObject({ placesTaken: 0, waitingCount: 0 });
});

describe('when DynamoDB is busy', () => {
  test('requests get through, and the counters stay right', async () => {
    await api.reset({ limit: 20 });
    const tokens = await api.joinMany(30, 'person');
    let calls = 0;
    const restore = api.intercept(({ input }, run) => {
      // A third of all transactions fail, some after they were saved.
      const turn = isPut(input) ? calls++ % 6 : 1;
      if (turn === 0) return Promise.reject(busy('ThrottlingException'));
      if (turn === 3) return run().then(() => Promise.reject(busy('InternalServerError')));
      return run();
    });
    const responses = await Promise.all(tokens.map((token) => api.confirm(token)));
    restore();
    expect(responses.map(({ status }) => status)).toEqual(tokens.map(() => 200));
    expect(await api.event()).toMatchObject({ placesTaken: 20, waitingCount: 10 });
    expect(await api.registrations('RESERVED')).toHaveLength(20);

    const again = await Promise.all(tokens.map((token) => api.confirm(token)));
    expect(again.map(({ body }) => body.seat?.status)).toEqual(
      responses.map(({ body }) => body.seat?.status),
    );
    // Emails of requests that lost track of their own success still go out.
    await cleanupAfter(10);
    const tickets = (await api.emails()).filter((e) => e.template !== 'confirmMembership');
    expect(new Set(tickets.map(({ to }) => to)).size).toBe(30);
    expect(tickets).toHaveLength(30);
  });

  test('a promotion of several batches shares one deadline', async () => {
    await api.reset({ limit: 1 });
    const seated = await api.addMember('seated');
    await api.addMember('waiting');
    await cancelSeat(api.store, seated.seatToken);
    const restore = api.intercept(({ input }, run) =>
      isPut(input) ? Promise.reject(busy('ThrottlingException')) : run(),
    );
    const started = performance.now();
    const result = await promoteWaiting(within(api.table, 500), 'kickoff-2027');
    restore();
    expect(result).toEqual({ notices: [], complete: false });
    expect(performance.now() - started).toBeLessThan(2000);
  });

  test('a throttled request is answered with 503', async () => {
    const restore = api.intercept(() => Promise.reject(busy('ThrottlingException')));
    const response = await api.join();
    restore();
    expect(response.status).toBe(503);
  });
});

test('a token works until its exact end', async () => {
  const issued = testStart + 950;
  const at = (time: number) => ({ ...api.store, now: () => new Date(time) });
  const { token, put } = createToken(
    at(issued),
    { purpose: 'CONFIRM', memberId: 'x' },
    new Date(issued + 1000),
  );
  const item = put.Put?.Item;
  expect(Number(item?.['expiresAt']) * 1000).toBeGreaterThanOrEqual(issued + 1000);
  const restore = api.intercept(() => Promise.resolve({ Item: item }));
  await expect(readToken(at(issued + 999), token, 'CONFIRM')).resolves.toBeDefined();
  await expect(readToken(at(issued + 1000), token, 'CONFIRM')).rejects.toThrow('TOKEN_EXPIRED');
  restore();
});

test('a failed cleanup logs and throws only fixed codes', async () => {
  const restore = api.intercept(() =>
    Promise.reject(Object.assign(new Error('tala@example.com'), { name: 'tala@example.com' })),
  );
  const { cleanup } = api;
  const error = await cleanup().catch((thrown: unknown) => thrown as Error);
  restore();
  expect(error).toEqual(new Error('CLEANUP_FAILED'));
  expect((error as Error).cause).toBeUndefined();
  expect(`${(error as Error).stack}${lines.join()}`).not.toContain('@example');
  expect(lines.join()).toContain('CLEANUP_PART_FAILED');
});

describe('an email that is no longer true is not sent', () => {
  /** Does something once, right after the first transaction that contains `text` was saved. */
  const afterSaving = (text: string, action: () => Promise<unknown>) => {
    let done = false;
    return api.intercept(async ({ input }, run) => {
      const result = await run();
      if (!done && isPut(input) && JSON.stringify(input).includes(text)) {
        done = true;
        await action();
      }
      return result;
    });
  };
  const memberId = async (email: string) =>
    String((await api.items('MEMBER#')).find((member) => member['email'] === email)?.['memberId']);

  test('when the member is deleted after confirming', async () => {
    await api.join({ email: 'tala@example.com' });
    const token = await api.token('tala@example.com', 'confirmMembership');
    const id = await memberId('tala@example.com');
    const restore = afterSaving('"seatReserved"', () => deleteMember(api.store, id, 'test'));
    expect((await api.confirm(token)).status).toBe(200);
    restore();
    expect(await api.items('MEMBER#')).toHaveLength(0);
    expect(attempts).toBe(0);
  });

  test('when the person cancels right after the promotion', async () => {
    await api.reset({ limit: 1 });
    const seated = await api.addMember('seated');
    const waiting = await api.addMember('waiting');
    attempts = 0;
    const restore = afterSaving('"seatAvailable"', () => cancelSeat(api.store, waiting.seatToken));
    await api.cancel(seated.seatToken);
    restore();
    expect(await api.emails({ template: 'seatAvailable' })).toHaveLength(0);
    expect(await api.emails({ template: 'seatCancelled' })).toHaveLength(1);
  });

  test.each(['deleted', 'cancelled'])(
    'when the person is %s after cleanup took it',
    async (how) => {
      await api.join({ email: 'tala@example.com' });
      const { notices } = await confirm(
        api.store,
        await api.token('tala@example.com', 'confirmMembership'),
      );
      const [notice] = notices;
      if (notice?.template !== 'seatReserved') throw new Error('expected a ticket');
      const restore = afterSaving('"attempts":2', () =>
        how === 'deleted'
          ? deleteMember(api.store, notice.member.memberId, 'test')
          : cancelSeat(api.store, notice.token),
      );
      await cleanupAfter(3);
      restore();
      expect(attempts).toBe(0);
      expect(failures()).toHaveLength(0);
    },
  );

  test('when a later email replaced it', async () => {
    await api.reset({ limit: 1 });
    const seated = await api.addMember('seated');
    await api.join({ email: 'waiting@example.com' });
    const token = await api.token('waiting@example.com', 'confirmMembership');
    const restore = afterSaving('"waitingList"', async () => {
      await cancelSeat(api.store, seated.seatToken);
      await promoteWaiting(api.store, 'kickoff-2027');
    });
    await api.confirm(token);
    restore();
    expect(await api.emails({ template: 'waitingList' })).toHaveLength(0);
    await cleanupAfter(3);
    expect(await api.emails({ template: 'seatAvailable' })).toHaveLength(1);
  });

  test('and if that cannot be checked, cleanup sends a ticket later', async () => {
    await api.join({ email: 'tala@example.com' });
    const token = await api.token('tala@example.com', 'confirmMembership');
    let saved = false;
    const restore = api.intercept(async ({ input }, run) => {
      if (saved && 'Key' in input && !('UpdateExpression' in input)) throw new Error('broken');
      const result = await run();
      saved ||= isPut(input);
      return result;
    });
    expect((await api.confirm(token)).status).toBe(200);
    restore();
    expect(attempts).toBe(0);
    expect(failures()).toHaveLength(1);
    await cleanupAfter(3);
    expect(await api.emails({ template: 'seatReserved' })).toHaveLength(1);
  });
});

test('two promotion batches share one deadline, and cleanup finishes the second', async () => {
  await api.reset({ limit: 0 });
  const tokens = await api.joinMany(30, 'waiting');
  await Promise.all(tokens.map((token) => confirm(api.store, token)));
  await api.table.db.send(
    new UpdateCommand({
      TableName: api.table.table,
      Key: eventKey('kickoff-2027'),
      UpdateExpression: 'SET #limit = :limit',
      ExpressionAttributeNames: { '#limit': 'limit' },
      ExpressionAttributeValues: { ':limit': 30 },
    }),
  );
  let batches = 0;
  const restore = api.intercept(async ({ input }, run) => {
    if (!isPut(input)) return run();
    batches += 1;
    if (batches > 1) throw busy('ThrottlingException');
    // The first batch uses up more than half of the time.
    await new Promise((resolve) => setTimeout(resolve, 1500));
    return run();
  });
  const started = performance.now();
  const result = await promoteWaiting(within(api.table, 2500), 'kickoff-2027');
  const elapsed = performance.now() - started;
  restore();

  expect(result.complete).toBe(false);
  expect(result.notices).toHaveLength(25);
  expect(batches).toBeGreaterThan(2);
  // A new deadline for the second batch would end after 4 seconds.
  expect(elapsed).toBeGreaterThan(1500);
  expect(elapsed).toBeLessThan(3500);
  expect(await api.event()).toMatchObject({ placesTaken: 25, waitingCount: 5 });

  await cleanupAfter(3);
  expect(await api.event()).toMatchObject({ placesTaken: 30, waitingCount: 0 });
  const invited = (await api.emails({ template: 'seatAvailable' })).map(({ to }) => to);
  expect(invited).toHaveLength(30);
  expect(new Set(invited).size).toBe(30);
});
