import { execFile } from 'node:child_process';
import path from 'node:path';
import { DeleteCommand, PutCommand, UpdateCommand } from '@aws-sdk/lib-dynamodb';
import { expect, inject, test } from 'vitest';
import { emailKey, eventKey, memberKey, tokenKey } from '../src/data/keys.ts';
import { findProblems } from '../scripts/table-check.ts';
import { useApi } from './api.ts';

const api = useApi();

const run = (script: string, ...args: string[]) =>
  new Promise<{ code: number; output: string }>((resolve) => {
    execFile(
      process.execPath,
      [
        path.resolve(import.meta.dirname, `../scripts/${script}.ts`),
        '--',
        '--table',
        api.table.table,
        '--endpoint',
        `http://127.0.0.1:${inject('dynamoDbPort')}`,
        ...args,
      ],
      (error, stdout, stderr) =>
        resolve({ code: error ? Number(error.code) : 0, output: stdout + stderr }),
    );
  });

const setEvent = (field: string, value: unknown) =>
  api.table.db.send(
    new UpdateCommand({
      TableName: api.table.table,
      Key: eventKey('kickoff-2027'),
      UpdateExpression: 'SET #field = :value',
      ExpressionAttributeNames: { '#field': field },
      ExpressionAttributeValues: { ':value': value },
    }),
  );

test('check:table accepts a healthy table and changes nothing', async () => {
  await api.reset({ limit: 1 });
  const seated = await api.addMember('seated');
  await api.addMember('waiting');
  await api.addMember('no-seat', { attendKickoff: false });
  await api.join({ email: 'pending@example.com' });
  await api.cancel(seated.seatToken);
  const before = await api.items();
  expect(await run('check-table')).toEqual({ code: 0, output: 'No problems found.\n' });
  expect(await api.items()).toEqual(before);
});

test('check:table reports every kind of problem with ids only', async () => {
  await api.reset({ limit: 2 });
  for (const name of ['one', 'two', 'three', 'four']) await api.addMember(name);
  const ids = new Map(
    (await api.items('MEMBER#')).map((m) => [String(m['email']).split('@')[0], m['memberId']]),
  );
  const id = (name: string) => String(ids.get(name));
  const { db, table: TableName } = api.table;
  await db.send(new DeleteCommand({ TableName, Key: memberKey(id('one')) }));
  await db.send(new DeleteCommand({ TableName, Key: emailKey('two@example.com') }));
  await db.send(
    new PutCommand({
      TableName,
      Item: { ...tokenKey('0'), purpose: 'SEAT', memberId: 'nobody', expiresAtMs: 1, expiresAt: 1 },
    }),
  );
  await setEvent('placesTaken', 7);
  await setEvent('waitingCount', 0);
  await setEvent('limit', 1);

  const over = await run('check-table');
  expect(over.code).toBe(1);
  // Checked at the time of the tests, because the script itself uses the real time.
  const problems = await findProblems(api.table);
  for (const line of [
    'Event kickoff-2027: placesTaken is 7, but 2 places are taken',
    'Event kickoff-2027: waitingCount is 0, but 2 people are waiting',
    'Event kickoff-2027: 2 places are taken, over the limit of 1',
    `Registration for kickoff-2027: no member ${id('one')}`,
    `Email lock: no member ${id('one')}`,
    `Token (CONFIRM): no member ${id('one')}`,
    `Token (SEAT): no member ${id('one')}`,
    `Member ${id('two')}: no email lock`,
  ]) {
    expect(problems).toContain(line);
  }
  expect(over.output + problems.join()).not.toMatch(/@|Peñaflor|nobody/);

  await setEvent('limit', 5);
  expect(await findProblems(api.table)).toContain(
    'Event kickoff-2027: 2 people are waiting while 3 places are free',
  );
});

test('update:event shows the change and saves it only with --yes', async () => {
  await api.addMember('one');
  await api.addMember('two');
  const before = await api.event();
  const args = ['--start-time', '13:00', '--venue', 'Sample Hall', '--limit', '130'];

  const shown = await run('update-event', ...args);
  expect(shown.code).toBe(0);
  expect(shown.output).toContain('startTime: TBA -> 13:00');
  expect(shown.output).toContain('venue: TBA -> Sample Hall');
  expect(shown.output).toContain('limit: 120 -> 130');
  expect(await api.event()).toEqual(before);

  expect((await run('update-event', ...args, '--yes')).output).toContain('Saved.');
  const after = { ...before, startTime: '13:00', venue: 'Sample Hall', limit: 130 };
  expect(await api.event()).toEqual(after);

  const closed = await run('update-event', '--status', 'CLOSED', '--venue', 'TBA', '--yes');
  expect(closed.output).toContain('venue: Sample Hall -> TBA');
  expect(await api.event()).toEqual({ ...after, status: 'CLOSED', venue: null });
});

test('update:event refuses a limit below the places taken and invalid values', async () => {
  await api.addMember('one');
  await api.addMember('two');
  const before = await api.event();
  for (const args of [
    ['--limit', '1'],
    ['--limit', '-1'],
    ['--limit', ''],
    ['--start-time', '25:00'],
    ['--status', 'FULL'],
    ['--venue', ''],
    ['--id', 'other', '--limit', '5'],
    ['--title', 'New'],
  ]) {
    expect([args, (await run('update-event', ...args, '--yes')).code]).toEqual([args, 1]);
  }
  expect((await run('update-event', '--limit', '2', '--yes')).code).toBe(0);
  expect(await api.event()).toEqual({ ...before, limit: 2 });
});
