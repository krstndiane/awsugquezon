import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { execFile } from 'node:child_process';
import path from 'node:path';
import { DeleteCommand, PutCommand, UpdateCommand } from '@aws-sdk/lib-dynamodb';
import { expect, inject, test } from 'vitest';
import { emailKey, eventKey, memberKey, tokenKey } from '../src/data/keys.ts';
import { createLocalTable, localClient } from '../local/table.ts';
import { findProblems } from '../scripts/table-check.ts';
import { useApi } from './api.ts';

const api = useApi();

const runOn = (table: string, endpoint: string, script: string, ...args: string[]) =>
  new Promise<{ code: number; output: string }>((resolve) => {
    execFile(
      process.execPath,
      [
        path.resolve(import.meta.dirname, `../scripts/${script}.ts`),
        '--',
        '--table',
        table,
        '--endpoint',
        endpoint,
        ...args,
      ],
      (error, stdout, stderr) =>
        resolve({ code: error ? Number(error.code) : 0, output: stdout + stderr }),
    );
  });
const run = (script: string, ...args: string[]) =>
  runOn(api.table.table, `http://127.0.0.1:${inject('dynamoDbPort')}`, script, ...args);

/** Every script first shows where it works. */
const place = () =>
  `Table: ${api.table.table}\nEndpoint: http://127.0.0.1:${inject('dynamoDbPort')}\n`;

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
  expect(await run('check-table')).toEqual({ code: 0, output: `${place()}No problems found.\n` });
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

test('check:table --fix-counters shows both counters and saves them only with --yes', async () => {
  await api.reset({ limit: 1 });
  await api.addMember('one');
  await api.addMember('two');
  const healthy = await api.event();
  await setEvent('placesTaken', 5);
  await setEvent('waitingCount', 0);

  const shown = await run('check-table', '--fix-counters');
  expect(shown.code).toBe(1);
  expect(shown.output).toContain('placesTaken: 5 -> 1\n  waitingCount: 0 -> 1\n');
  expect(await api.event()).toMatchObject({ placesTaken: 5, waitingCount: 0 });

  const saved = await run('check-table', '--fix-counters', '--yes');
  expect(saved.code).toBe(0);
  expect(await api.event()).toEqual(healthy);
  expect((await run('check-table', '--yes')).code).toBe(1);
});

test('seed:event saves only with --yes and never changes an existing event', async () => {
  const before = await api.items('EVENT#kickoff-2027');
  const args = ['--title', 'Second', '--date', '2027-02-01', '--limit', '5'];
  const second = ['--id', 'second', ...args];
  expect((await run('seed-event', ...second)).output).toContain('Nothing was saved');
  expect(await api.items('EVENT#second')).toHaveLength(0);
  expect((await run('seed-event', ...second, '--yes')).output).toContain('Created event second');
  expect(await api.items('EVENT#second')).toHaveLength(1);
  expect((await run('seed-event', ...args, '--yes')).output).toContain('already exists');
  expect(await api.items('EVENT#kickoff-2027')).toEqual(before);
});

test('restore:member shows the plan, saves it with --yes and explains a refusal', async () => {
  await api.addMember('tala');
  const id = String((await api.items('MEMBER#'))[0]?.['memberId']);
  const { client } = localClient(inject('dynamoDbPort'));
  const copy = `${api.table.table}-copy`;
  await createLocalTable(client, copy);
  for (const Item of await api.items()) {
    await api.table.db.send(new PutCommand({ TableName: copy, Item }));
  }
  await api.table.db.send(
    new DeleteCommand({ TableName: api.table.table, Key: emailKey('tala@example.com') }),
  );
  const args = ['--from', copy, '--member', id];
  expect(await run('restore-member', ...args)).toEqual({
    code: 0,
    output: `${place()}Copy: ${copy}\nEmail lock of ${id}: restore\nNothing was changed. Add --yes to restore this.\n`,
  });
  expect(await api.items('EMAIL#')).toHaveLength(0);
  expect((await run('restore-member', ...args, '--yes')).output).toContain('Restored.');
  expect(await api.items('EMAIL#')).toHaveLength(1);
  expect((await run('restore-member', ...args, '--yes')).output).toContain('Nothing is missing');
  const refused = await run('restore-member', '--from', copy, '--member', 'x', '--yes');
  expect(refused).toEqual({
    code: 1,
    output: `${place()}Copy: ${copy}\nRefused. --member is not a member id.\n`,
  });
});

test('finding 16: seed:event refuses an event id that already has registrations', async () => {
  await api.reset({ limit: 1 });
  const { seatToken } = await api.addMember('tala');
  const { db, table: TableName } = api.table;
  const args = ['--title', 'Kickoff', '--date', '2027-01-22', '--limit', '1', '--yes'];
  const lostEvent = async () => {
    await db.send(new DeleteCommand({ TableName, Key: eventKey('kickoff-2027') }));
    const before = await api.items();
    const refused = await run('seed-event', ...args);
    expect(refused.code).toBe(1);
    expect(refused.output).toContain('If the event record is lost');
    expect(await api.items()).toEqual(before);
  };
  const [event] = await api.items('EVENT#kickoff-2027');
  await lostEvent();
  // A cancelled registration counts as well.
  await db.send(new PutCommand({ TableName, Item: event }));
  await api.cancel(seatToken);
  await lostEvent();
});

test('finding 17: update:event refuses to change the limit while a counter is wrong', async () => {
  await api.addMember('tala');
  for (const [counter, wrong, right] of [
    ['placesTaken', 0, 1],
    ['waitingCount', 3, 0],
  ] as const) {
    await setEvent(counter, wrong);
    const before = await api.event();
    const refused = await run('update-event', '--limit', '100', '--yes');
    expect(refused.code).toBe(1);
    expect(refused.output).toContain('--fix-counters');
    expect(await api.event()).toEqual(before);
    await setEvent(counter, right);
  }
  expect((await run('update-event', '--limit', '0', '--yes')).code).toBe(1);
  expect((await run('update-event', '--limit', '1', '--yes')).code).toBe(0);
  expect(await api.event()).toMatchObject({ limit: 1, placesTaken: 1 });
});

const scripts: [string, ...string[]][] = [
  ['seed-event', '--title', 'X', '--date', '2027-02-01', '--limit', '5', '--id', 'second'],
  ['update-event', '--limit', '5'],
  ['check-table', '--fix-counters'],
  ['restore-member', '--from', 'some-copy', '--member', '3f0c8a52-6b1e-4d7a-9c35-1a2b3c4d5e01'],
];

test.each(scripts)(
  'finding 18: %s refuses a repeated option and changes nothing',
  async (...script) => {
    const [name, ...args] = script;
    await setEvent('waitingCount', 3);
    const before = await api.items();
    for (const repeated of [
      ['--table', 'other-table'],
      ['--table=other-table'],
      ['--endpoint', 'http://127.0.0.1:1'],
      ['--region', 'ap-southeast-1', '--region', 'ap-southeast-1'],
      ['--yes'],
      [args[0], ...(args[1] ? [args[1]] : [])],
    ]) {
      const { code, output } = await run(name, ...args, '--yes', ...repeated.map(String));
      expect([repeated, code]).toEqual([repeated, 1]);
      expect(output).toContain('more than once');
      expect(output).not.toContain('other-table');
    }
    expect(await api.items()).toEqual(before);
  },
);

test.each(scripts)('finding 18: %s shows the table and where it is', async (...script) => {
  const [name, ...args] = script;
  const { output } = await run(name, ...args);
  expect(output).toContain(`Table: ${api.table.table}\n`);
  expect(output).toContain(`Endpoint: http://127.0.0.1:${inject('dynamoDbPort')}`);
  if (name === 'restore-member') expect(output).toContain('Copy: some-copy\n');
});

test('finding 20: no script prints a malformed value or a raw error', async () => {
  const secret = 'madeup@example.org';
  const id = '3f0c8a52-6b1e-4d7a-9c35-1a2b3c4d5e01';
  const seed = ['--title', 'X', '--date', '2027-02-01', '--limit', '5'];
  for (const [name, ...args] of [
    ['update-event', '--id', secret, '--limit', '5'],
    ['update-event', secret],
    ['update-event', `--${secret}`],
    ['update-event', '--limit', secret],
    ['update-event', '--status', secret],
    ['seed-event', ...seed, '--id', secret],
    ['seed-event', '--title', 'X', '--date', secret, '--limit', '5'],
    ['restore-member', '--from', secret, '--member', id],
    ['restore-member', '--from', 'some-copy', '--member', secret],
    ['restore-member', '--from', 'some-copy', '--member', id],
    ['check-table', secret],
  ] as const) {
    const { code, output } = await run(name, ...args);
    expect([name, args, code]).toEqual([name, args, 1]);
    expect(output).not.toMatch(/madeup|node:internal|\n {4}at |ResourceNotFoundException:/);
  }
  const elsewhere = await runOn(secret, `http://${secret}`, 'check-table');
  expect(elsewhere.code).toBe(1);
  expect(elsewhere.output).not.toContain('madeup');
  const missing = await runOn(
    'no-such-table',
    `http://127.0.0.1:${inject('dynamoDbPort')}`,
    'check-table',
  );
  expect(missing.code).toBe(1);
  expect(missing.output).toContain('ResourceNotFoundException');
  expect(missing.output).not.toMatch(/node:internal|\n {4}at /);
});

test.each(['placesTaken', 'waitingCount'])(
  'finding 17: a lower limit is not saved if %s changes after the check',
  async (counter) => {
    await api.addMember('tala');
    // Stands between the script and the table, and changes the counter just before the write.
    const proxy = createServer((request, response) => {
      void (async () => {
        const chunks: Buffer[] = [];
        for await (const chunk of request) chunks.push(chunk as Buffer);
        if (String(request.headers['x-amz-target']).endsWith('UpdateItem')) {
          await setEvent(counter, 2);
        }
        const answer = await fetch(`http://127.0.0.1:${inject('dynamoDbPort')}`, {
          method: 'POST',
          headers: {
            'content-type': 'application/x-amz-json-1.0',
            'x-amz-target': String(request.headers['x-amz-target']),
            authorization: String(request.headers.authorization),
            'x-amz-date': String(request.headers['x-amz-date']),
          },
          body: Buffer.concat(chunks),
        });
        response.writeHead(answer.status, { 'content-type': 'application/x-amz-json-1.0' });
        response.end(Buffer.from(await answer.arrayBuffer()));
      })();
    });
    await new Promise<void>((resolve) => proxy.listen(0, '127.0.0.1', resolve));
    const { port } = proxy.address() as AddressInfo;
    const { limit } = await api.event();
    const refused = await runOn(
      api.table.table,
      `http://127.0.0.1:${port}`,
      'update-event',
      '--limit',
      '50',
      '--yes',
    );
    proxy.close();
    expect(refused.output).toContain('changed at the same moment');
    expect(refused.code).toBe(1);
    expect(await api.event()).toMatchObject({ limit, [counter]: 2 });
  },
);
