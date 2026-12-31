import { randomUUID } from 'node:crypto';
import { DeleteCommand, PutCommand, UpdateCommand } from '@aws-sdk/lib-dynamodb';
import { afterEach, beforeAll, beforeEach, describe, expect, inject, test } from 'vitest';
import { createLocalTable, localClient } from '../local/table.ts';
import { fixCounters } from '../scripts/counters.ts';
import { planRestore } from '../scripts/member-restore.ts';
import { findProblems } from '../scripts/table-check.ts';
import { emailKey, eventKey, memberKey, registrationKey } from '../src/data/keys.ts';
import { deleteMember } from '../src/domain/membership.ts';
import { days, testStart, useApi } from './api.ts';

const api = useApi();
const copy = `copy-${randomUUID()}`;
beforeAll(() => createLocalTable(localClient(inject('dynamoDbPort')).client, copy));

const put = (table: string, item: Record<string, unknown>) =>
  api.table.db.send(new PutCommand({ TableName: table, Item: item }));
const remove = (key: Record<string, unknown>, table = api.table.table) =>
  api.table.db.send(new DeleteCommand({ TableName: table, Key: { PK: key['PK'], SK: key['SK'] } }));

let copied: Record<string, unknown>[] = [];
/** Takes a copy of the live table, as a point-in-time restore does. */
async function takeCopy() {
  copied = await api.items();
  await Promise.all(copied.map((item) => put(copy, item)));
}
beforeEach(() => void (copied = []));
afterEach(async () => {
  await Promise.all(copied.map((item) => remove(item, copy)));
});

const idOf = async (name: string) =>
  String(
    (await api.items('MEMBER#')).find(({ email }) => email === `${name}@example.com`)?.['memberId'],
  );
const registrationOf = async (id: string) =>
  (await api.items('EVENT#')).find(({ SK }) => SK === `REG#${id}`);
const restore = async (id: string, options = {}) => {
  const plan = await planRestore(api.store, copy, id, options);
  await plan.save();
  return plan.lines;
};
const setEvent = (values: Record<string, number>) =>
  Promise.all(
    Object.entries(values).map(([name, value]) =>
      api.table.db.send(
        new UpdateCommand({
          TableName: api.table.table,
          Key: eventKey('kickoff-2027'),
          UpdateExpression: 'SET #name = :value',
          ExpressionAttributeNames: { '#name': name },
          ExpressionAttributeValues: { ':value': value },
        }),
      ),
    ),
  );
/** Removes a registration together with its place, as if it had never been counted. */
async function loseRegistration(id: string, counters: Record<string, number>) {
  await remove(registrationKey('kickoff-2027', id));
  await setEvent(counters);
}

describe('restoring one member', () => {
  test.each([
    ['only the profile', ['profile']],
    ['only the lock', ['lock']],
    ['only the registration', ['registration']],
    ['the profile and the lock', ['profile', 'lock']],
    ['everything', ['profile', 'lock', 'registration']],
  ])('%s is missing', async (_name, missing) => {
    await api.addMember('tala');
    await api.addMember('other');
    const id = await idOf('tala');
    await takeCopy();
    const before = await api.items();
    if (missing.includes('profile')) await remove(memberKey(id));
    if (missing.includes('lock')) await remove(emailKey('tala@example.com'));
    if (missing.includes('registration')) await loseRegistration(id, { placesTaken: 1 });

    const lines = await restore(id);
    expect(lines.join()).not.toMatch(/@|Peñaflor/);
    expect(await findProblems(api.table)).toEqual([]);
    const withoutAudit = async () =>
      (await api.items())
        .filter(({ PK }) => !String(PK).startsWith('AUDIT#'))
        .map((item) => ({ ...item, emailDue: undefined }));
    expect(await withoutAudit()).toEqual(before.map((item) => ({ ...item, emailDue: undefined })));
    expect(await api.items('AUDIT#')).toMatchObject([
      {
        action: 'RESTORE_MEMBER',
        target: id,
        details: { restored: missing.join(' ') },
      },
    ]);

    // A second time changes nothing.
    const after = await api.items();
    expect(await restore(id)).toEqual([]);
    expect(await api.items()).toEqual(after);
  });

  test('a lost registration that is still counted is not counted twice', async () => {
    await api.addMember('tala');
    const id = await idOf('tala');
    await takeCopy();
    await remove(registrationKey('kickoff-2027', id));
    expect((await api.event()).placesTaken).toBe(1);
    await restore(id);
    expect((await api.event()).placesTaken).toBe(1);
    expect(await findProblems(api.table)).toEqual([]);
  });

  test('cleanup then sends a new link that works, and no token is restored', async () => {
    await api.addMember('tala');
    const id = await idOf('tala');
    await takeCopy();
    for (const item of await api.items()) {
      if (item['SK'] !== 'META' || String(item['PK']).startsWith('TOKEN#')) await remove(item);
    }
    await setEvent({ placesTaken: 0 });
    await restore(id);
    expect(await api.items('TOKEN#')).toHaveLength(0);
    await api.control('clock', { now: new Date(testStart + 180_000).toISOString() });
    await api.control('cleanup');
    expect(await api.emails({ template: 'seatReserved' })).toHaveLength(2);
    const token = await api.token('tala@example.com', 'seatReserved');
    expect((await api.view(token)).body.seat.status).toBe('RESERVED');
  });

  test('without a free place, a former seat becomes the first on the waiting list', async () => {
    await api.reset({ limit: 1 });
    await api.addMember('tala');
    const id = await idOf('tala');
    const registeredAt = (await registrationOf(id))?.['registeredAt'];
    await takeCopy();
    await loseRegistration(id, { placesTaken: 0 });
    const next = await api.addMember('next');
    await api.addMember('later');
    await restore(id);
    expect(await registrationOf(id)).toMatchObject({ status: 'WAITING', registeredAt });
    expect(await api.event()).toMatchObject({ limit: 1, placesTaken: 1, waitingCount: 2 });
    await api.cancel(next.seatToken);
    expect(await registrationOf(id)).toMatchObject({ status: 'RESERVED' });
  });

  test('a free place that others wait for is not taken', async () => {
    await api.reset({ limit: 1 });
    await api.addMember('tala');
    await api.addMember('waiting');
    const id = await idOf('tala');
    await takeCopy();
    await loseRegistration(id, { placesTaken: 0 });
    await restore(id);
    expect(await registrationOf(id)).toMatchObject({ status: 'WAITING' });
    expect(await api.event()).toMatchObject({ placesTaken: 0, waitingCount: 2 });
  });

  test('a waiting or cancelled registration comes back as it was', async () => {
    await api.reset({ limit: 1 });
    const cancelled = await api.addMember('cancelled');
    await api.cancel(cancelled.seatToken);
    await api.addMember('seated');
    await api.addMember('waiting');
    const ids = [await idOf('cancelled'), await idOf('waiting')] as const;
    await takeCopy();
    for (const id of ids) await remove(registrationKey('kickoff-2027', id));
    await setEvent({ waitingCount: 0 });
    for (const id of ids) await restore(id);
    expect(await registrationOf(ids[0])).toMatchObject({ status: 'CANCELLED' });
    expect(await registrationOf(ids[0])).not.toHaveProperty('emailDue');
    expect(await registrationOf(ids[1])).toMatchObject({ status: 'WAITING' });
    expect(await findProblems(api.table)).toEqual([]);
  });

  test('refuses when the email belongs to another member now, also without a lock', async () => {
    await api.addMember('tala');
    const id = await idOf('tala');
    await takeCopy();
    for (const item of await api.items()) if (item['SK'] !== 'META') await remove(item);
    await setEvent({ placesTaken: 0 });
    await api.addMember('tala');
    const newId = await idOf('tala');
    await expect(restore(id)).rejects.toThrow(`now belongs to member ${newId}`);
    await remove(emailKey('tala@example.com'));
    await expect(restore(id)).rejects.toThrow(`now belongs to member ${newId}`);
  });

  test('refuses an old unconfirmed member and restores a recent one', async () => {
    await api.join({ email: 'tala@example.com' });
    const id = await idOf('tala');
    await takeCopy();
    await remove(memberKey(id));
    await api.control('clock', { now: days(7.01) });
    await expect(restore(id)).rejects.toThrow('did not confirm within 7 days');
    await api.control('clock', { now: days(6.99) });
    expect((await restore(id)).join()).toContain('PENDING');
  });

  test('refuses a deleted member unless the deletion was a mistake, which is recorded', async () => {
    await api.addMember('tala');
    const id = await idOf('tala');
    await takeCopy();
    await deleteMember(api.store, id, 'organizer');
    // A later month, to prove that every month is read.
    await api.control('clock', { now: '2027-03-02T00:00:00.000Z' });
    const before = await api.items();
    await expect(restore(id)).rejects.toThrow('was deleted');
    expect(await api.items()).toEqual(before);
    await restore(id, { deletionWasAMistake: true });
    expect(await idOf('tala')).toBe(id);
    expect(await api.items('AUDIT#2027-03')).toMatchObject([
      { action: 'RESTORE_MEMBER', target: id, details: { deletionWasAMistake: 'yes' } },
    ]);
  });

  test('refuses when the audit log cannot be read or has lost entries', async () => {
    await api.addMember('tala');
    await api.addMember('other');
    const id = await idOf('tala');
    await deleteMember(api.store, await idOf('other'), 'organizer');
    await takeCopy();
    await remove(memberKey(id));

    const undo = api.intercept(({ input }, run) =>
      JSON.stringify(input).includes('AUDIT#') ? Promise.reject(new Error('denied')) : run(),
    );
    const options = { deletionWasAMistake: true };
    await expect(restore(id, options)).rejects.toThrow('could not be read completely');
    undo();
    const [entry] = await api.items('AUDIT#');
    if (entry) await remove(entry);
    await expect(restore(id, options)).rejects.toThrow('incomplete');
    expect(await idOf('tala')).toBe('undefined');
  });

  test('refuses a member the copy does not have, a wrong id and the live table as copy', async () => {
    await expect(restore(randomUUID())).rejects.toThrow('The copy has no member');
    await expect(restore('tala@example.com')).rejects.toThrow('not a member id');
    const same = planRestore(api.store, api.table.table, randomUUID());
    await expect(same).rejects.toThrow('same table');
  });

  test('a change after the plan was shown stops it', async () => {
    await api.addMember('tala');
    const id = await idOf('tala');
    await takeCopy();
    await loseRegistration(id, { placesTaken: 0 });
    const plan = await planRestore(api.store, copy, id);
    await api.addMember('other');
    const before = await api.items();
    await expect(plan.save()).rejects.toThrow();
    expect(await api.items()).toEqual(before);
  });
});

test('fixing counters does not overwrite a change made at the same moment', async () => {
  await api.addMember('tala');
  await setEvent({ placesTaken: 9 });
  let changed = false;
  const undo = api.intercept(async ({ input }, run) => {
    if (!changed && 'KeyConditionExpression' in input) {
      changed = true;
      await setEvent({ placesTaken: 10 });
    }
    return run();
  });
  expect(await fixCounters(api.store, 'kickoff-2027', true)).toBe(false);
  undo();
  expect((await api.event()).placesTaken).toBe(10);
});
