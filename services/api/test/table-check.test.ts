import { DeleteCommand, PutCommand, UpdateCommand } from '@aws-sdk/lib-dynamodb';
import { expect, test } from 'vitest';
import { fixCounters } from '../scripts/counters.ts';
import { findProblems } from '../scripts/table-check.ts';
import { eventKey, memberKey, registrationKey } from '../src/data/keys.ts';
import { days, useApi } from './api.ts';

const api = useApi();

type Item = Record<string, unknown>;
const put = (item: Item) =>
  api.table.db.send(new PutCommand({ TableName: api.table.table, Item: item }));
const remove = ({ PK, SK }: Item) =>
  api.table.db.send(new DeleteCommand({ TableName: api.table.table, Key: { PK, SK } }));
const profile = async (name: string) => {
  const found = (await api.items('MEMBER#')).find((m) => m['email'] === `${name}@example.com`);
  if (!found) throw new Error(`no ${name}`);
  return found as Item & { memberId: string };
};
const tokens = async (memberId: string, purpose: string) =>
  (await api.items('TOKEN#')).filter((t) => t['memberId'] === memberId && t['purpose'] === purpose);

test('accepts healthy records of every kind, also after links expired and were removed', async () => {
  await api.reset({ limit: 1 });
  const seated = await api.addMember('seated');
  await api.addMember('waiting');
  await api.addMember('no-seat', { attendKickoff: false });
  await api.join({ email: 'pending@example.com' });
  await api.cancel(seated.seatToken);
  expect(await findProblems(api.table)).toEqual([]);
  await api.control('clock', { now: days(8) });
  await api.control('cleanup');
  expect(await findProblems(api.table)).toEqual([]);
  // DynamoDB removes expired tokens in the end.
  for (const token of await api.items('TOKEN#')) {
    if (token['purpose'] === 'CONFIRM') await remove(token);
  }
  expect(await findProblems(api.table)).toEqual([]);
  await api.control('clock', { now: days(30) });
  for (const token of await api.items('TOKEN#')) await remove(token);
  expect(await findProblems(api.table)).toEqual([]);
});

test('finding 14: reports a seat of a member who is not confirmed', async () => {
  await api.join({ email: 'tala@example.com' });
  const older = await profile('tala');
  await api.confirm(await api.token('tala@example.com', 'confirmMembership'));
  await put(older);
  expect(await findProblems(api.table)).toContain(
    `Registration for kickoff-2027: member ${older.memberId} is not confirmed`,
  );
});

test('finding 15: reports a seat link that the profile does not know', async () => {
  await api.reset({ limit: 1 });
  const seated = await api.addMember('seated');
  await api.addMember('waiting');
  const older = await profile('waiting');
  await api.cancel(seated.seatToken);
  await put(older);
  expect(await findProblems(api.table)).toEqual([
    `Token (SEAT): the profile of member ${older.memberId} does not have it`,
  ]);
});

test('reports links that do not match in either direction', async () => {
  await api.addMember('tala');
  await api.join({ email: 'pending@example.com' });
  const { memberId } = await profile('tala');
  const pending = await profile('pending');
  const [seat] = await tokens(memberId, 'SEAT');
  const [confirmation] = await tokens(pending.memberId, 'CONFIRM');
  if (!seat || !confirmation) throw new Error('expected tokens');

  await remove(seat);
  await remove(confirmation);
  expect((await findProblems(api.table)).sort()).toEqual(
    [
      `Member ${memberId}: a seat token record is missing`,
      `Member ${pending.memberId}: the confirmation token record is missing`,
    ].sort(),
  );

  // Both records exist, but belong to the other member.
  await put({ ...seat, memberId: pending.memberId });
  await put({ ...confirmation, memberId });
  const problems = await findProblems(api.table);
  for (const line of [
    `Member ${memberId}: a seat token record belongs to someone else`,
    `Member ${pending.memberId}: the confirmation token record belongs to someone else`,
    `Token (SEAT): the profile of member ${pending.memberId} does not have it`,
    `Token (SEAT): member ${pending.memberId} has no registration for kickoff-2027`,
    `Token (CONFIRM): the profile of member ${memberId} does not have it`,
  ]) {
    expect(problems).toContain(line);
  }
});

test('reports a seat link without a registration, and one of a deleted member after it expired', async () => {
  await api.addMember('tala');
  const { memberId, ...rest } = await profile('tala');
  await remove(registrationKey('kickoff-2027', memberId));
  expect(await findProblems(api.table)).toContain(
    `Token (SEAT): member ${memberId} has no registration for kickoff-2027`,
  );
  await remove({ ...rest, ...memberKey(memberId) });
  await api.control('clock', { now: days(30) });
  expect(await findProblems(api.table)).toContain(`Token (SEAT): no member ${memberId}`);
});

test('finding 20: damaged records are reported without their contents', async () => {
  await api.addMember('tala');
  const { memberId } = await profile('tala');
  const secret = 'madeup@example.org';
  const [token] = await tokens(memberId, 'SEAT');
  await put({ ...token, memberId: secret, purpose: secret, eventId: secret });
  await put({
    PK: `EVENT#${secret}`,
    SK: `REG#${secret}`,
    memberId: secret,
    eventId: secret,
    status: secret,
  });
  await put({
    PK: `EVENT#${secret}`,
    SK: 'META',
    eventId: secret,
    placesTaken: secret,
    waitingCount: secret,
    limit: secret,
    date: secret,
  });
  await put({ PK: `MEMBER#${secret}`, SK: 'PROFILE', memberId: secret, status: secret });
  await put({ PK: 'EMAIL#x', SK: 'LOCK', memberId: secret });
  await api.table.db.send(
    new UpdateCommand({
      TableName: api.table.table,
      Key: memberKey(memberId),
      UpdateExpression: 'SET email = :damaged',
      ExpressionAttributeValues: { ':damaged': 7 },
    }),
  );
  const problems = await findProblems(api.table);
  expect(problems.length).toBeGreaterThan(5);
  expect(problems.join('\n')).not.toMatch(/@|madeup|undefined|NaN/);
  expect(problems.join('\n')).toContain('malformed');
});

const setPlacesTaken = (value: number) =>
  api.table.db.send(
    new UpdateCommand({
      TableName: api.table.table,
      Key: eventKey('kickoff-2027'),
      UpdateExpression: 'SET placesTaken = :value',
      ExpressionAttributeValues: { ':value': value },
    }),
  );

test('fixing counters does not overwrite a change made at the same moment', async () => {
  await api.addMember('tala');
  await setPlacesTaken(9);
  let changed = false;
  const undo = api.intercept(async ({ input }, run) => {
    if (!changed && 'KeyConditionExpression' in input) {
      changed = true;
      await setPlacesTaken(10);
    }
    return run();
  });
  expect(await fixCounters(api.store, 'kickoff-2027', true)).toBe(false);
  undo();
  expect((await api.event()).placesTaken).toBe(10);
});
