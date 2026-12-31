import { spawnSync } from 'node:child_process';
import { EventBridgeClient } from '@aws-sdk/client-eventbridge';
import { LambdaClient } from '@aws-sdk/client-lambda';
import { afterEach, describe, expect, test, vi } from 'vitest';
import { infraDirectory, offlineEnvironment } from '../scripts/environment.ts';
import { runMaintenance, type MaintenanceAction } from './maintenance.ts';

// Starting programs and many runs take longer on a busy computer.
vi.setConfig({ testTimeout: 60_000 });

const names = [
  'join',
  'confirm',
  'events',
  'seat',
  'admin-read',
  'admin-export',
  'admin-delete',
  'cleanup',
];
const ruleDescription = 'preview: cleanup of old sign-ups and unfinished tickets';
type Input = Record<string, string | number | undefined>;

/** An imitated AWS account with both stages. The real clients run, but nothing is sent. */
function imitateAws() {
  const stages = ['preview', 'production'];
  const account = {
    functions: stages.flatMap((stage) =>
      names.map((name) => ({
        FunctionName: `${stage}-${name}-x1`,
        FunctionArn: `arn:${stage}-${name}-x1`,
        Description: `${stage}: ${name}`,
      })),
    ),
    rules: stages.map((stage) => ({
      Name: `${stage}-rule-x1`,
      Description: `${stage}: cleanup of old sign-ups and unfinished tickets`,
    })),
    targets: [{ Id: 'Target0', Arn: 'arn:preview-cleanup-x1' }],
    limits: new Map<string, number>(),
    ruleStates: new Map([
      ['preview-rule-x1', 'ENABLED'],
      ['production-rule-x1', 'ENABLED'],
    ]),
    calls: [] as string[],
    /** Fails the call with this number, counted from 1. */
    failAt: 0,
    /** Accepts these changes without making them. */
    ignored: '',
  };

  /** Three entries per page, so that finding everything needs all pages. */
  const page = <T>(items: T[], token: string | number | undefined) => {
    const start = Number(token ?? 0);
    const next = start + 3 < items.length ? String(start + 3) : undefined;
    return { items: items.slice(start, start + 3), next };
  };
  function answer(command: string, input: Input): object {
    const id = String(input.FunctionName ?? input.Name ?? input.Rule ?? '');
    account.calls.push(`${command} ${id}`.trim());
    if (account.calls.length === account.failAt) throw new Error('made-up failure');
    if (account.ignored && `${command} ${id}` === account.ignored) return {};
    switch (command) {
      case 'ListFunctionsCommand': {
        const { items, next } = page(account.functions, input.Marker);
        return { Functions: items, NextMarker: next };
      }
      case 'ListRulesCommand': {
        // AWS may return an empty page that is not the last one.
        if (input.NextToken === undefined) return { Rules: [], NextToken: '0' };
        const { items, next } = page(account.rules, input.NextToken);
        return { Rules: items, NextToken: next };
      }
      case 'ListTargetsByRuleCommand':
        return { Targets: account.targets };
      case 'DisableRuleCommand':
      case 'EnableRuleCommand':
        account.ruleStates.set(id, command === 'EnableRuleCommand' ? 'ENABLED' : 'DISABLED');
        return {};
      case 'DescribeRuleCommand':
        return { State: account.ruleStates.get(id) };
      case 'PutFunctionConcurrencyCommand':
        account.limits.set(id, Number(input.ReservedConcurrentExecutions));
        return {};
      case 'DeleteFunctionConcurrencyCommand':
        account.limits.delete(id);
        return {};
      case 'GetFunctionConcurrencyCommand':
        return { ReservedConcurrentExecutions: account.limits.get(id) };
      default:
        throw new Error(`Unexpected ${command}`);
    }
  }

  const options = {
    region: 'ap-southeast-1',
    credentials: { accessKeyId: 'made-up', secretAccessKey: 'made-up' },
  };
  const clients = { lambda: new LambdaClient(options), events: new EventBridgeClient(options) };
  // Answers before the request would be built, signed and sent.
  const intercept =
    () =>
    (_next: unknown, { commandName }: { commandName?: string }) =>
    ({ input }: { input: object }) =>
      Promise.resolve().then(() => ({
        output: { $metadata: {}, ...answer(String(commandName), input as Input) },
        response: {},
      }));
  const first = { step: 'initialize', priority: 'high' } as const;
  clients.lambda.middlewareStack.add(intercept(), first);
  clients.events.middlewareStack.add(intercept(), first);

  const lines: string[] = [];
  const run = (action: MaintenanceAction) =>
    runMaintenance(clients, 'preview', action, (line) => lines.push(line));
  const changes = () => account.calls.filter((call) => /^(Put|Delete|Disable|Enable)/.test(call));
  const isStopped = () =>
    account.ruleStates.get('preview-rule-x1') === 'DISABLED' &&
    names.every((name) => account.limits.get(`preview-${name}-x1`) === 0);
  return { account, answer, run, lines, changes, isStopped };
}

test('stop stops the schedule and all eight functions of one stage, and confirms it', async () => {
  const aws = imitateAws();
  await expect(aws.run('stop')).resolves.toBe(true);
  expect(aws.isStopped()).toBe(true);
  expect(aws.changes()).toEqual([
    'DisableRuleCommand preview-rule-x1',
    ...names.map((name) => `PutFunctionConcurrencyCommand preview-${name}-x1`),
  ]);
  expect(aws.account.ruleStates.get('production-rule-x1')).toBe('ENABLED');
  expect(aws.lines.at(-1)).toContain('Confirmed: preview is stopped. Wait 5 minutes');
});

test('reopen reverses it, starts the schedule last, and confirms it', async () => {
  const aws = imitateAws();
  await aws.run('stop');
  await expect(aws.run('reopen')).resolves.toBe(true);
  expect(aws.account.limits.size).toBe(0);
  expect(aws.account.ruleStates.get('preview-rule-x1')).toBe('ENABLED');
  expect(aws.changes().at(-1)).toBe('EnableRuleCommand preview-rule-x1');
  expect(aws.lines.at(-1)).toBe('Confirmed: preview is open.');
});

test('status only reads, and notices a partly stopped stage', async () => {
  const aws = imitateAws();
  await expect(aws.run('status')).resolves.toBe(true);
  expect(aws.lines.at(-1)).toBe('preview is open.');
  aws.account.limits.set('preview-seat-x1', 0);
  await expect(aws.run('status')).resolves.toBe(false);
  expect(aws.lines).toContain('seat: stopped');
  expect(aws.lines.at(-1)).toContain('only partly stopped');
  aws.account.limits.set('preview-seat-x1', 5);
  await expect(aws.run('status')).resolves.toBe(false);
  expect(aws.lines).toContain('seat: limited to 5');
  expect(aws.changes()).toEqual([]);
  await aws.run('stop');
  await expect(aws.run('status')).resolves.toBe(true);
  expect(aws.lines.at(-1)).toBe('preview is stopped.');
});

describe.each(['stop', 'reopen', 'status'] as const)('%s', (action) => {
  test('ends at the first failure, whichever call it is, and never reports success', async () => {
    const complete = imitateAws();
    if (action === 'reopen') await complete.run('stop');
    const before = complete.account.calls.length;
    await complete.run(action);
    const total = complete.account.calls.length - before;
    expect(total).toBeGreaterThan(15);
    for (let call = 1; call <= total; call++) {
      const aws = imitateAws();
      if (action === 'reopen') await aws.run('stop');
      aws.lines.length = 0;
      aws.account.failAt = aws.account.calls.length + call;
      const before = aws.changes().length;
      const error: unknown = await aws.run(action).catch((reason: unknown) => reason);
      expect(String(error), `call ${call}`).toContain('made-up failure');
      const tried = aws.changes().length > before;
      expect(String(error).includes('Some parts may have changed.'), `call ${call}`).toBe(tried);
      expect(String(error).includes('Nothing was changed.'), `call ${call}`).toBe(!tried);
      expect(aws.account.calls, `call ${call}`).toHaveLength(aws.account.failAt);
      expect(aws.lines).toEqual([]);
    }
  });

  test.each(names)('changes nothing if %s matches no function or two', async (name) => {
    for (const count of [0, 2]) {
      const aws = imitateAws();
      const { functions } = aws.account;
      const index = functions.findIndex(({ Description }) => Description === `preview: ${name}`);
      const [found] = functions.splice(index, 1);
      if (found && count === 2) functions.push(found, { ...found, FunctionName: 'second' });
      await expect(aws.run(action)).rejects.toThrow(
        `Found ${count} instead of 1: function "preview: ${name}"`,
      );
      expect(aws.changes()).toEqual([]);
    }
  });

  test('changes nothing if the schedule or its target matches nothing or two', async () => {
    for (const count of [0, 2]) {
      const withRules = imitateAws();
      const other = withRules.account.rules.filter(
        ({ Description }) => Description !== ruleDescription,
      );
      const same = ['one', 'two'].map((Name) => ({ Name, Description: ruleDescription }));
      withRules.account.rules = [...other, ...same.slice(0, count)];
      await expect(withRules.run(action)).rejects.toThrow(`Found ${count} instead of 1: schedule`);
      expect(withRules.changes()).toEqual([]);

      const withTargets = imitateAws();
      const [target] = withTargets.account.targets;
      withTargets.account.targets = target ? [target, target].slice(0, count) : [];
      await expect(withTargets.run(action)).rejects.toThrow(`Found ${count} instead of 1: target`);
      expect(withTargets.changes()).toEqual([]);
    }
  });

  test('changes nothing if the schedule starts another function', async () => {
    const aws = imitateAws();
    aws.account.targets = [{ Id: 'Target0', Arn: 'arn:preview-events-x1' }];
    await expect(aws.run(action)).rejects.toThrow('does not start the cleanup function');
    expect(aws.changes()).toEqual([]);
  });
});

test.each([
  ['stop', 'cleanup schedule', 'DisableRuleCommand preview-rule-x1'],
  ...names.map((name) => ['stop', name, `PutFunctionConcurrencyCommand preview-${name}-x1`]),
  ['reopen', 'cleanup schedule', 'EnableRuleCommand preview-rule-x1'],
  ...names.map((name) => ['reopen', name, `DeleteFunctionConcurrencyCommand preview-${name}-x1`]),
] as [MaintenanceAction, string, string][])(
  '%s fails if AWS accepts the change of %s but does not make it',
  async (action, part, call) => {
    const aws = imitateAws();
    if (action === 'reopen') await aws.run('stop');
    aws.lines.length = 0;
    aws.account.ignored = call;
    await expect(aws.run(action)).rejects.toThrow(
      `Not confirmed as ${action === 'stop' ? 'stopped' : 'open'}: ${part}.`,
    );
    expect(aws.lines.join()).not.toContain('Confirmed');
  },
);

test('the script refuses missing, unknown and extra arguments before using AWS', () => {
  for (const args of [[], ['preview'], ['staging', 'stop'], ['preview', 'stop', 'now']]) {
    const { status, stderr } = spawnSync(process.execPath, ['scripts/maintenance.ts', ...args], {
      cwd: infraDirectory,
      env: offlineEnvironment(process.env, '/var/empty'),
      encoding: 'utf8',
    });
    expect(status, args.join()).toBe(1);
    expect(stderr).toContain('Usage:');
  }
});

describe('the script', () => {
  const exitCode = process.exitCode;
  const { argv } = process;
  afterEach(() => {
    process.exitCode = exitCode;
    process.argv = argv;
    vi.restoreAllMocks();
    vi.resetModules();
  });

  /** Runs the script in this process with the imitated account. Nothing can be sent. */
  async function runScript(aws: ReturnType<typeof imitateAws>, action: MaintenanceAction) {
    const printed: string[] = [];
    vi.resetModules();
    const { LambdaClient: Lambda } = await import('@aws-sdk/client-lambda');
    const { EventBridgeClient: EventBridge } = await import('@aws-sdk/client-eventbridge');
    const send = (command: { constructor: { name: string }; input: object }) =>
      Promise.resolve().then(() => aws.answer(command.constructor.name, command.input as Input));
    vi.spyOn(Lambda.prototype, 'send').mockImplementation(send as never);
    vi.spyOn(EventBridge.prototype, 'send').mockImplementation(send as never);
    for (const stream of ['log', 'error'] as const) {
      vi.spyOn(console, stream).mockImplementation((line) => printed.push(String(line)));
    }
    process.argv = [process.execPath, 'maintenance.ts', 'preview', action];
    process.exitCode = undefined;
    await import('../scripts/maintenance.ts');
    return { code: process.exitCode as number | undefined, output: printed.join('\n') };
  }

  test('exits with 0 after a confirmed stop and a clear status', async () => {
    const aws = imitateAws();
    const stop = await runScript(aws, 'stop');
    expect(stop.code).toBeUndefined();
    expect(stop.output).toContain('Confirmed: preview is stopped.');
    expect((await runScript(aws, 'status')).code).toBeUndefined();
  });

  test('exits with 1 if stop fails halfway, and says that parts may have changed', async () => {
    const aws = imitateAws();
    aws.account.ignored = 'PutFunctionConcurrencyCommand preview-seat-x1';
    const { code, output } = await runScript(aws, 'stop');
    expect(code).toBe(1);
    expect(output).toContain('stop is NOT confirmed.');
    expect(output).toContain('Some parts may have changed.');
    expect(output).not.toContain('Nothing was changed.');
  });

  test('exits with 1 if only some parts are stopped', async () => {
    const aws = imitateAws();
    aws.account.limits.set('preview-seat-x1', 0);
    const { code, output } = await runScript(aws, 'status');
    expect(code).toBe(1);
    expect(output).toContain('preview is only partly stopped.');
  });

  test('without credentials, exits with 1 and says only that nothing was changed', () => {
    const { status, stdout, stderr } = spawnSync(
      process.execPath,
      ['scripts/maintenance.ts', 'preview', 'stop'],
      {
        cwd: infraDirectory,
        // No credentials can be found, so the AWS client fails before it sends anything.
        env: offlineEnvironment(process.env, '/var/empty'),
        encoding: 'utf8',
      },
    );
    expect(status).toBe(1);
    expect(stderr).toContain('CredentialsProviderError');
    expect(stderr).toContain('stop is NOT confirmed.');
    expect(stderr).toContain('Nothing was changed.');
    expect(stdout + stderr).not.toContain('may have changed');
  });
});
