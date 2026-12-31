import { spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, test, vi } from 'vitest';
import { infraDirectory, offlineEnvironment, publicPart } from '../scripts/environment.ts';

// Starting programs and many runs take longer on a busy computer.
vi.setConfig({ testTimeout: 60_000 });

/**
 * Stands in for pnpm, so neither CDK nor AWS is used. It prints addresses the way CDK does: in
 * changes, resource names and errors, on both streams.
 */
const imitatedPnpm = `#!${process.execPath}
const { appendFileSync, writeFileSync } = require('node:fs');
const args = process.argv.slice(2);
appendFileSync(process.env.CALLS, args.join(' ') + '\\n');
if (args.includes('build')) writeFileSync(process.env.CALLS + '-build', JSON.stringify(process.env));
if (args[1] === 'cdk') {
  const id = args[3];
  for (const address of process.env.SHOWN.split(',')) {
    const plain = address.replace(/[^a-z0-9]/gi, '');
    for (const write of [console.log, console.error]) {
      write('[-] arn:aws:ses:ap-southeast-1:123456789012:identity/' + address);
      write('| "ses:Recipients":"' + address.slice(0, 9));
      write(address.slice(9) + '" |');
      write(encodeURIComponent(address));
      write(id + ' | 1/9 | UPDATE_FAILED | AWS::SNS::Subscription | Alerts/' + address + ' (Alerts' + plain + ') Invalid ' + address);
      write(address + ' UPDATE_COMPLETE AWS::IAM::Policy ' + address);
      write('AccessDenied: no access to identity/' + address);
    }
  }
  if (args[2] === process.env.FAIL_AT || args.includes(process.env.FAIL_AT)) process.exit(3);
  const file = args.indexOf('--outputs-file');
  if (file > 0) writeFileSync(args[file + 1], JSON.stringify({ 'CloudQuezon-Preview-Data': { UserPoolClientId: 'client' } }));
}
`;

function deploy(settings: Record<string, string>) {
  const folder = mkdtempSync(join(tmpdir(), 'cloud-quezon-deploy-test-'));
  const calls = join(folder, 'calls');
  writeFileSync(join(folder, 'pnpm'), imitatedPnpm);
  chmodSync(join(folder, 'pnpm'), 0o755);
  const { status, stdout, stderr } = spawnSync(process.execPath, ['scripts/deploy.ts', 'preview'], {
    cwd: infraDirectory,
    encoding: 'utf8',
    // The path has only the stand-in, so the real tools cannot run by mistake.
    env: {
      ...offlineEnvironment(process.env, folder),
      PATH: folder,
      CALLS: calls,
      AWS_ACCOUNT_ID: '123456789012',
      ...settings,
    },
  });
  return {
    status,
    output: stdout + stderr,
    buildEnvironment: existsSync(`${calls}-build`)
      ? (JSON.parse(readFileSync(`${calls}-build`, 'utf8')) as Record<string, string>)
      : {},
    calls: existsSync(calls) ? readFileSync(calls, 'utf8').trim().split('\n') : [],
  };
}

const former = 'former.tester@example.net';
const kept = 'kept+tag@example.com';
/** Every piece of an address that the stand-in prints. */
const traces = [former, kept].flatMap((address) => [
  address,
  address.slice(0, 9),
  address.slice(9),
  encodeURIComponent(address),
  address.replace(/[^a-z0-9]/gi, ''),
]);

describe.each([
  ['changed from two to one', kept],
  ['cleared', ''],
])('in GitHub Actions, with the recipient list %s', (_, recipients) => {
  const settings = {
    GITHUB_ACTIONS: 'true',
    CI: 'true',
    PREVIEW_RECIPIENTS: recipients,
    SHOWN: `${former},${kept}`,
  };

  test('a deployment prints progress, but no changes and no address', () => {
    const { status, output, calls } = deploy(settings);
    expect(status, output).toBe(0);
    expect(calls).toHaveLength(3);
    expect(calls.join('\n')).not.toMatch(/\bdiff\b/);
    expect(output).toContain('UPDATE_COMPLETE AWS::IAM::Policy');
    for (const trace of traces) expect(output).not.toContain(trace);
  });

  test.each(['CloudQuezon-Preview-Data', 'CloudQuezon-Preview-App'])(
    'a failure of %s prints no address either, and says where to look',
    (failAt) => {
      const { status, output } = deploy({ ...settings, FAIL_AT: failAt });
      expect(status).toBe(3);
      expect(output).toContain('UPDATE_FAILED AWS::SNS::Subscription');
      expect(output).toContain('AccessDenied');
      expect(output).toContain('open CloudFormation');
      for (const trace of traces) expect(output).not.toContain(trace);
    },
  );
});

test('a wrong recipient setting is not repeated in the error', () => {
  const { status, output, calls } = deploy({
    GITHUB_ACTIONS: 'true',
    PREVIEW_RECIPIENTS: `${former} ${kept}`,
  });
  expect(status).not.toBe(0);
  expect(calls).toEqual([]);
  expect(output).toContain('PREVIEW_RECIPIENTS must be');
  for (const trace of traces) expect(output).not.toContain(trace);
});

test('outside GitHub Actions, the person deploying sees the changes first', () => {
  const { status, output, calls } = deploy({ PREVIEW_RECIPIENTS: kept, SHOWN: former });
  expect(status, output).toBe(0);
  expect(calls.map((call) => call.split(' ')[2])).toEqual([
    'diff',
    'deploy',
    'run',
    'diff',
    'deploy',
  ]);
  expect(calls[1]).toContain('--require-approval any-change');
  expect(output).toContain(former);
});

test('unknown output lines are hidden', () => {
  expect(publicPart('Something went wrong for someone')).toBeUndefined();
  expect(publicPart('[Error] Set SITE_DOMAIN before deploying.')).toBe('Set SITE_DOMAIN');
});

test('the web build gets neither the recipients nor the alert address', () => {
  const { status, output, buildEnvironment } = deploy({
    PREVIEW_RECIPIENTS: kept,
    ALERT_EMAIL: 'alerts@example.com',
    SHOWN: former,
  });
  expect(status, output).toBe(0);
  // Shows that this really is the environment of the web build.
  expect(buildEnvironment.PUBLIC_COGNITO_CLIENT_ID).toBe('client');
  expect(buildEnvironment).not.toHaveProperty('PREVIEW_RECIPIENTS');
  expect(buildEnvironment).not.toHaveProperty('ALERT_EMAIL');
});
