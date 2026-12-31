import { TransactionCanceledException } from '@aws-sdk/client-dynamodb';
import { joinRequestSchema } from '@cloud-quezon/contract';
import { mockJoinRequest } from '@cloud-quezon/contract/mocks';
import { afterEach, beforeAll, beforeEach, expect, test, vi } from 'vitest';
import { confirm, deleteMember, join } from '../src/domain/membership.ts';
import { joinMinimumMs } from '../src/functions/join.ts';
import { expectSameTimes } from './times.ts';
import { useApi } from './api.ts';

const perKind = 40;
const kinds = ['new', 'pending', 'confirmed'] as const;

let mailer: 'works' | 'fails' | 'hangs' = 'works';
let sent: string[] = [];
const api = useApi({
  joinMinimumMs,
  wrapMailer: (files) => ({
    async send(message) {
      if (mailer === 'fails') throw new Error('broken');
      if (mailer === 'hangs') await new Promise((resolve) => setTimeout(resolve, 12_000));
      sent.push(message.to);
      await files.send(message);
    },
  }),
});

const emailOf = (kind: string, i: number) => `${kind}${i}@example.com`;

// The first burst in a new process takes up to twice as long, for every kind of address, and its times
// vary too much to compare. So one burst of the same size goes first and is not counted.
beforeAll(async () => {
  await Promise.all(
    Array.from({ length: kinds.length * perKind }, (_, i) =>
      api.join({ email: `warm-up${i}@example.com` }),
    ),
  );
});

beforeEach(async () => {
  mailer = 'works';
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
  for (const kind of ['pending', 'confirmed']) {
    await Promise.all(
      Array.from({ length: perKind }, async (_, i) => {
        const details = { ...mockJoinRequest, email: emailOf(kind, i), attendKickoff: false };
        const notice = await join(api.store, joinRequestSchema.parse(details));
        if (notice?.template !== 'confirmMembership') throw new Error('expected a link');
        if (kind === 'confirmed') await confirm(api.store, notice.token);
      }),
    );
  }
  sent = [];
});

// A test that fails halfway must not leave its fault to the next one.
afterEach(() => vi.restoreAllMocks());

/** Signs up 40 addresses of each kind, all mixed together, and does that once in every round. */
async function signUpEveryKind(roundCount = 3) {
  const rounds = [];
  const answers = new Set<string>();
  for (let round = 0; round < roundCount; round++) {
    const times = { new: [] as number[], pending: [] as number[], confirmed: [] as number[] };
    await Promise.all(
      Array.from({ length: perKind }, (_, i) => i).flatMap((i) =>
        kinds.map(async (kind) => {
          // An address is only new once.
          const email = emailOf(kind === 'new' ? `new${round}-` : kind, i);
          const started = performance.now();
          const { status, text } = await api.join({ email });
          times[kind].push(performance.now() - started);
          answers.add(`${status} ${text}`);
        }),
      ),
    );
    rounds.push(times);
  }
  return {
    rounds,
    all: rounds.flatMap((times) => Object.values(times).flat()),
    answers: [...answers],
  };
}

const isWrite = (input: Record<string, unknown>) => 'TransactItems' in input;
const throttled = () =>
  new TransactionCanceledException({
    message: 'x',
    $metadata: {},
    CancellationReasons: [{ Code: 'ThrottlingError' }],
  });

test('throttled writes give every kind of address the same error', async () => {
  const before = await api.items();
  const restore = api.intercept(({ input }, run) =>
    isWrite(input) ? Promise.reject(throttled()) : run(),
  );
  const { rounds, answers } = await signUpEveryKind();
  restore();
  expect(answers).toHaveLength(1);
  expect(answers[0]).toMatch(/^503 /);
  expectSameTimes(rounds);
  expect(await api.items()).toEqual(before);
  expect(sent).toEqual([]);
});

test('writes that always lose a race give every kind of address the same error', async () => {
  const restore = api.intercept(({ input }, run) =>
    isWrite(input)
      ? Promise.reject(
          new TransactionCanceledException({
            message: 'x',
            $metadata: {},
            CancellationReasons: [{ Code: 'TransactionConflict' }],
          }),
        )
      : run(),
  );
  const { rounds, answers } = await signUpEveryKind();
  restore();
  expect(answers).toHaveLength(1);
  expect(answers[0]).toMatch(/^503 /);
  expectSameTimes(rounds);
  expect(sent).toEqual([]);
});

test('writes slower than the minimum are equally slow for every kind of address', async () => {
  const restore = api.intercept(async ({ input }, run) => {
    if (isWrite(input)) await new Promise((resolve) => setTimeout(resolve, 2200));
    return run();
  });
  const { rounds, all, answers } = await signUpEveryKind();
  restore();
  expect(answers).toHaveLength(1);
  expect(answers[0]).toMatch(/^202 /);
  expect(Math.min(...all)).toBeGreaterThan(2190);
  expectSameTimes(rounds);
  // Three rounds of new addresses, and the same pending and confirmed ones each time.
  expect(new Set(sent).size).toBe(5 * perKind);
});

test('a read error gives every kind of address the same error', async () => {
  const restore = api.intercept(({ input }, run) =>
    isWrite(input) ? run() : Promise.reject(new Error('broken')),
  );
  const { rounds, answers } = await signUpEveryKind();
  restore();
  expect(answers).toHaveLength(1);
  expect(answers[0]).toMatch(/^500 /);
  expectSameTimes(rounds);
});

test('a failing mailer gives every kind of address the same answer', async () => {
  mailer = 'fails';
  const { rounds, answers } = await signUpEveryKind();
  expect(answers).toHaveLength(1);
  expect(answers[0]).toMatch(/^202 /);
  expectSameTimes(rounds);
});

test('one budget covers the whole sign-up, with the email', async () => {
  mailer = 'hangs';
  const { rounds, all, answers } = await signUpEveryKind(1);
  expect(answers).toHaveLength(1);
  expect(answers[0]).toMatch(/^503 /);
  expect(Math.max(...all)).toBeLessThan(10_000);
  expectSameTimes(rounds);
});

test('a write that hangs also ends with the budget', async () => {
  const restore = api.intercept(({ input }, run) =>
    isWrite(input) ? new Promise(() => undefined) : run(),
  );
  const { rounds, all, answers } = await signUpEveryKind(1);
  restore();
  expect(answers).toHaveLength(1);
  expect(answers[0]).toMatch(/^503 /);
  expect(Math.max(...all)).toBeLessThan(10_000);
  expectSameTimes(rounds);
});

test('every kind of address needs the same number of reads and writes', async () => {
  const counts = [];
  for (const kind of kinds) {
    let reads = 0;
    const writes: number[] = [];
    const conditions: number[] = [];
    const restore = api.intercept(({ input }, run) => {
      const items = input['TransactItems'] as Record<string, object>[] | undefined;
      if (items) {
        const changes = items.flatMap((item) => Object.values(item));
        writes.push(changes.length);
        conditions.push(changes.filter((change) => 'ConditionExpression' in change).length);
      } else reads += 1;
      return run();
    });
    expect((await api.join({ email: emailOf(kind, 0) })).status).toBe(202);
    restore();
    counts.push({ reads, writes, conditions });
  }
  expect(counts[1]).toEqual(counts[0]);
  expect(counts[2]).toEqual(counts[0]);
  expect(counts[0]?.writes).toHaveLength(1);
});

test('a person deleted before the email goes out gets none', async () => {
  let done = false;
  const restore = api.intercept(async ({ input }, run) => {
    const result = await run();
    if (!done && isWrite(input)) {
      done = true;
      const member = (await api.items('MEMBER#')).find(({ email }) => email === 'gone@example.com');
      await deleteMember(api.store, String(member?.['memberId']), 'test');
    }
    return result;
  });
  expect((await api.join({ email: 'gone@example.com' })).status).toBe(202);
  restore();
  expect(done).toBe(true);
  expect(sent).toEqual([]);
});
