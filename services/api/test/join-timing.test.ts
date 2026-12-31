import { expect, test } from 'vitest';
import { joinMinimumMs } from '../src/functions/join.ts';
import { useApi } from './api.ts';

const api = useApi({ joinMinimumMs });

test('bursts of 20 for confirmed, pending and new addresses look the same', async () => {
  await api.addMember('confirmed');
  await api.join({ email: 'pending@example.com' });

  const kinds = [
    { name: 'confirmed', details: { email: 'confirmed@example.com' } },
    { name: 'pending', details: { email: 'pending@example.com' } },
    { name: 'new', details: { email: 'new0@example.com' } },
    { name: 'robot', details: { email: 'robot@example.com', website: 'x' } },
  ].map((kind) => ({ ...kind, times: [] as number[], answers: [] as string[] }));
  // Three rounds, taking turns, so that a busy moment on this computer affects every kind.
  for (let round = 0; round < 3; round++) {
    for (const { name, details, times, answers } of kinds) {
      if (name === 'new') details.email = `new${round}@example.com`;
      await Promise.all(
        Array.from({ length: 20 }, async () => {
          const started = performance.now();
          const { status, text } = await api.join(details);
          times.push(performance.now() - started);
          answers.push(`${status} ${text}`);
        }),
      );
    }
  }
  const bursts = kinds.map(({ times, answers }) => ({
    answers,
    fastest: Math.min(...times),
    slowest: Math.max(...times),
  }));
  console.log(
    'Sign-up times in ms:',
    bursts.map((b) => `${Math.round(b.fastest)}-${Math.round(b.slowest)}`).join(', '),
  );

  expect(new Set(bursts.flatMap(({ answers }) => [...answers])).size).toBe(1);
  expect(bursts[0]?.answers[0]).toMatch(/^202 /);
  // A timer may fire up to 1 ms early.
  for (const { fastest } of bursts) expect(fastest).toBeGreaterThanOrEqual(joinMinimumMs - 1);
  // Every pair overlaps when the latest start of a range comes before the earliest end.
  expect(Math.max(...bursts.map((b) => b.fastest))).toBeLessThanOrEqual(
    Math.min(...bursts.map((b) => b.slowest)),
  );
  // One member and one working link per address, whoever won.
  expect(await api.items('MEMBER#')).toHaveLength(5);
  expect(await api.items('EMAIL#')).toHaveLength(5);
  for (const name of ['pending', 'new0', 'new1', 'new2']) {
    const token = await api.token(`${name}@example.com`, 'confirmMembership');
    expect((await api.confirm(token)).status).toBe(200);
  }
});

test('a failed sign-up is an error, and not a faster one', async () => {
  const restore = api.intercept(() => Promise.reject(new Error('broken')));
  const started = performance.now();
  const { status } = await api.join();
  restore();
  expect(status).toBe(500);
  expect(performance.now() - started).toBeGreaterThanOrEqual(joinMinimumMs - 1);
});
