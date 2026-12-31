import type { ListEventsResponse } from '@cloud-quezon/contract';
import { expect, test } from 'vitest';
import { useApi } from './api.ts';

const api = useApi();

test('200 simultaneous requests for 120 places: 120 reserved, 80 waiting, correct counter', async () => {
  const people = Array.from({ length: 200 }, (_, i) => `person${i}@example.com`);
  await Promise.all(people.map((email) => api.join({ email })));
  const messages = await api.emails({ template: 'confirmMembership' });
  const tokens = messages.map(({ text }) => /#token=([0-9a-f]+)/.exec(text)?.[1] ?? '');
  expect(new Set(tokens).size).toBe(200);

  const responses = await Promise.all(tokens.map((token) => api.confirm(token)));

  const count = (status: string) =>
    responses.filter(({ body }) => body.seat?.status === status).length;
  expect(responses.filter(({ status }) => status !== 200)).toEqual([]);
  expect([count('RESERVED'), count('WAITING')]).toEqual([120, 80]);
  expect(await api.registrations('RESERVED')).toHaveLength(120);
  expect(await api.registrations('WAITING')).toHaveLength(80);
  expect(await api.event()).toMatchObject({ limit: 120, placesTaken: 120, waitingCount: 80 });
  expect(await api.emails({ template: 'seatReserved' })).toHaveLength(120);
  expect(await api.emails({ template: 'waitingList' })).toHaveLength(80);
  const { body } = await api.call<ListEventsResponse>('GET', '/api/events');
  expect(body.events[0]?.placesLeft).toBe(0);
}, 60_000);
