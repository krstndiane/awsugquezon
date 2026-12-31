import type { EventRegistrationsResponse, ListEventsResponse } from '@cloud-quezon/contract';
import { UpdateCommand } from '@aws-sdk/lib-dynamodb';
import { expect, test } from 'vitest';
import { eventKey } from '../src/data/keys.ts';
import { cancelSeat } from '../src/domain/seats.ts';
import { useApi } from './api.ts';

const api = useApi();

const seatList = async () =>
  (
    await api.call<EventRegistrationsResponse>(
      'GET',
      '/api/admin/events/kickoff-2027/registrations',
      undefined,
      await api.signIn('organizer'),
    )
  ).body;

const placesLeft = async () =>
  (await api.call<ListEventsResponse>('GET', '/api/events')).body.events[0]?.placesLeft;

test('30 simultaneous cancellations promote the 30 earliest waiting, each once', async () => {
  await api.reset({ limit: 30 });
  const seated = await Promise.all(
    (await api.joinMany(30, 'seated')).map(async (token, i) => {
      expect((await api.confirm(token)).body.seat?.status).toBe('RESERVED');
      return { seatToken: await api.token(`seated${i}@example.com`, 'seatReserved') };
    }),
  );
  const waiting = [];
  for (let i = 0; i < 35; i++) waiting.push(await api.addMember(`waiting${i}`));

  const responses = await Promise.all(seated.map(({ seatToken }) => api.cancel(seatToken)));
  expect(responses.every(({ status }) => status === 200)).toBe(true);

  const { event, reserved, waiting: stillWaiting } = await seatList();
  expect(event).toMatchObject({ placesTaken: 30, placesLeft: 0 });
  expect(reserved.map(({ email }) => email)).toEqual(waiting.slice(0, 30).map((p) => p.email));
  expect(stillWaiting.map(({ email }) => email)).toEqual(waiting.slice(30).map((p) => p.email));
  expect(await api.emails({ template: 'seatAvailable' })).toHaveLength(30);
}, 60_000);

test('cancellations and confirmations at the same time never leave a free seat with people waiting', async () => {
  await api.reset({ limit: 10 });
  const seated = [];
  for (let i = 0; i < 10; i++) seated.push(await api.addMember(`seated${i}`));
  const tokens: string[] = [];
  for (let i = 0; i < 15; i++) {
    await api.join({ email: `new${i}@example.com` });
    tokens.push(await api.token(`new${i}@example.com`, 'confirmMembership'));
  }
  const responses = await Promise.all([
    ...seated.map(({ seatToken }) => api.cancel<unknown>(seatToken)),
    ...tokens.map((token) => api.confirm<unknown>(token)),
  ]);
  expect(responses.every(({ status }) => status === 200)).toBe(true);
  expect(await api.registrations('RESERVED')).toHaveLength(10);
  expect(await api.registrations('WAITING')).toHaveLength(5);
  expect(await api.event()).toMatchObject({ placesTaken: 10, waitingCount: 5 });
});

test('a cancellation promotes the earliest waiting person and emails both', async () => {
  await api.reset({ limit: 1 });
  const seated = await api.addMember('seated');
  const first = await api.addMember('first');
  const second = await api.addMember('second');
  expect([seated.status, first.status, second.status]).toEqual(['RESERVED', 'WAITING', 'WAITING']);

  expect((await api.cancel(seated.seatToken)).body.seat.status).toBe('CANCELLED');

  // The waiting-list link still works and shows the new seat, and so does the new link.
  expect((await api.view(first.seatToken)).body.seat.status).toBe('RESERVED');
  const newLink = await api.token(first.email, 'seatAvailable');
  expect((await api.view(newLink)).body.seat.status).toBe('RESERVED');
  expect((await api.view(second.seatToken)).body.seat.status).toBe('WAITING');
  expect((await api.emails({ template: 'seatAvailable' })).map(({ to }) => to)).toEqual([
    first.email,
  ]);
  expect((await api.emails({ template: 'seatCancelled' })).map(({ to }) => to)).toEqual([
    seated.email,
  ]);
  expect(await api.event()).toMatchObject({ placesTaken: 1, waitingCount: 1 });
});

test('repeating a cancellation, also at the same time, frees one seat once', async () => {
  const [one] = [await api.addMember('one'), await api.addMember('two')];
  const responses = await Promise.all(Array.from({ length: 10 }, () => api.cancel(one.seatToken)));
  responses.push(await api.cancel(one.seatToken));
  expect(responses.every(({ body }) => body.seat.status === 'CANCELLED')).toBe(true);
  expect((await api.event()).placesTaken).toBe(1);
  expect(await api.emails({ template: 'seatCancelled' })).toHaveLength(1);
  expect(await placesLeft()).toBe(119);
  // The confirmation link reports the cancellation and does not give the seat back.
  expect((await api.confirm(one.confirmToken)).body.seat?.status).toBe('CANCELLED');
});

test('leaving the waiting list changes no seat', async () => {
  await api.reset({ limit: 1 });
  await api.addMember('seated');
  const waiting = await api.addMember('waiting');
  await api.cancel(waiting.seatToken);
  expect(await api.event()).toMatchObject({ placesTaken: 1, waitingCount: 0 });
  expect(await api.emails({ template: 'seatAvailable' })).toHaveLength(0);
});

test('seat links expire at the end of the event day, Philippine time', async () => {
  const { seatToken } = await api.addMember('tala');
  await api.control('clock', { now: '2027-01-22T15:59:30.000Z' });
  expect((await api.view(seatToken)).status).toBe(200);
  await api.control('clock', { now: '2027-01-22T16:00:00.000Z' });
  for (const response of [
    await api.view<unknown>(seatToken),
    await api.cancel<unknown>(seatToken),
  ]) {
    expect(response.status).toBe(410);
    expect(response.body).toMatchObject({ error: { code: 'TOKEN_EXPIRED' } });
  }
  expect((await api.event()).placesTaken).toBe(1);
});

test('the limit is a setting on the event, also when it changes later', async () => {
  const setLimit = (limit: number) =>
    api.table.db.send(
      new UpdateCommand({
        TableName: api.table.table,
        Key: eventKey('kickoff-2027'),
        UpdateExpression: 'SET #limit = :limit',
        ExpressionAttributeNames: { '#limit': 'limit' },
        ExpressionAttributeValues: { ':limit': limit },
      }),
    );
  await api.reset({ limit: 2 });
  const one = await api.addMember('one');
  const two = await api.addMember('two');
  const three = await api.addMember('three');
  expect(three.status).toBe('WAITING');

  // Lowered below the seats taken: a cancellation must not promote anyone.
  await setLimit(1);
  await api.cancel(one.seatToken);
  expect(await api.event()).toMatchObject({ placesTaken: 1, waitingCount: 1 });
  await api.cancel(two.seatToken);
  expect((await api.view(three.seatToken)).body.seat.status).toBe('RESERVED');

  await setLimit(2);
  expect((await api.addMember('four')).status).toBe('RESERVED');

  // Raised while people wait: new requests still queue, and the next cancellation fills every place.
  await api.addMember('five');
  await api.addMember('six');
  await setLimit(4);
  const seven = await api.addMember('seven');
  expect(seven.status).toBe('WAITING');
  await api.cancel(seven.seatToken);
  expect(await api.event()).toMatchObject({ placesTaken: 4, waitingCount: 0 });
});

test('an event with no places puts everyone on the waiting list', async () => {
  await api.reset({ limit: 0 });
  expect((await api.addMember('one')).status).toBe('WAITING');
  expect(await placesLeft()).toBe(0);
});

test('repeating a cancellation finishes a promotion that was interrupted', async () => {
  await api.reset({ limit: 1 });
  const seated = await api.addMember('seated');
  const waiting = await api.addMember('waiting');
  // The first half of a cancellation, as if the function had stopped before promoting anyone.
  await cancelSeat(api.store, seated.seatToken);
  expect(await api.event()).toMatchObject({ placesTaken: 0, waitingCount: 1 });
  expect(await placesLeft()).toBe(0);
  expect((await api.addMember('new')).status).toBe('WAITING');

  await api.cancel(seated.seatToken);
  expect((await api.view(waiting.seatToken)).body.seat.status).toBe('RESERVED');
  expect(await api.event()).toMatchObject({ placesTaken: 1, waitingCount: 1 });
});
