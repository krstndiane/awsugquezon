/**
 * "Nobody can find out who is registered" also holds for the time an answer takes. The other tests
 * run without the minimum answer time, so this one starts a server that keeps it. To see the test
 * notice a missing minimum, run it with JOIN_MINIMUM_MS=0.
 */
import { afterAll, beforeAll, expect, test } from 'vitest';
import { inBatches, joinAndConfirm, joinAndGetToken, ok, reset } from '../support/api.ts';
import { apiPort, dynamoPort, repoRoot, serverEnv } from '../support/env.ts';
import { joinRequest } from '../support/people.ts';
import { startServer } from '../support/start-api.ts';
import { target } from '../support/target.ts';

const ports = { API_PORT: String(apiPort + 1000), DYNAMODB_PORT: String(dynamoPort + 1000) };
const folder = `${repoRoot}.local/tests-${ports.API_PORT}`;
const main = { ...target };
let stop: (() => Promise<void>) | undefined;

beforeAll(async () => {
  Object.assign(target, {
    apiOrigin: `http://localhost:${ports.API_PORT}`,
    mailDir: `${folder}/mail`,
  });
  const env: NodeJS.ProcessEnv = { ...process.env, ...serverEnv, ...ports };
  env.LOCAL_MAIL_DIR = target.mailDir;
  // The server's own value, which is the one used in production, unless the caller sets another.
  delete env.JOIN_MINIMUM_MS;
  if (process.env.JOIN_MINIMUM_MS) env.JOIN_MINIMUM_MS = process.env.JOIN_MINIMUM_MS;
  stop = await startServer(
    {
      ...target,
      dynamoOrigin: `http://localhost:${ports.DYNAMODB_PORT}`,
      logFile: `${folder}/api.log`,
    },
    env,
  );
}, 180_000);

afterAll(async () => {
  await stop?.();
  Object.assign(target, main);
});

/** The average without the fastest and slowest tenth, so one hiccup of the computer cannot decide. */
function typical(times: number[]): number {
  const sorted = times.toSorted((a, b) => a - b);
  const cut = Math.floor(sorted.length / 10);
  const kept = sorted.slice(cut, sorted.length - cut);
  return kept.reduce((sum, time) => sum + time, 0) / kept.length;
}

test('the answer takes the same time for new, unconfirmed and confirmed addresses', async () => {
  await reset();
  const ten = Array.from({ length: 10 }, () => ({}));
  const pending = await inBatches(ten, 10, joinAndGetToken);
  const confirmed = await inBatches(ten, 10, joinAndConfirm);

  const times = { new: [] as number[], pending: [] as number[], confirmed: [] as number[] };
  const time = async (kind: keyof typeof times, body: object) => {
    const begin = performance.now();
    await ok('joinMember', { body });
    times[kind].push(performance.now() - begin);
  };
  // The three kinds run together, so a slow moment of the computer touches all of them. The server
  // may vary its answer time on purpose, so one or a few answers would say nothing.
  for (let round = 0; round < 10; round += 1) {
    await Promise.all(
      ten.flatMap((_, index) => [
        time('new', joinRequest()),
        time('pending', pending[index]!.person),
        time('confirmed', confirmed[index]!.person),
      ]),
    );
  }

  const averages = Object.values(times).map(typical);
  const summary = `new, pending, confirmed: ${averages.map(Math.round).join(', ')} ms`;
  expect(Math.max(...averages) - Math.min(...averages), summary).toBeLessThan(50);
  // Without a minimum an answer takes a few milliseconds here, but much longer and less evenly in
  // production, where a difference this test cannot see would show.
  expect(Math.min(...Object.values(times).flat()), 'fastest answer').toBeGreaterThan(1000);
}, 180_000);
