import { spawnSync } from 'node:child_process';
import { mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, test } from 'vitest';
import { parse } from 'yaml';
import { offlineEnvironment } from '../scripts/environment.ts';
import { stageNames } from './config.ts';

interface Step {
  id?: string;
  uses?: string;
  run?: string;
}
interface Job {
  name?: string;
  environment?: string;
  permissions?: Record<string, string>;
  steps: Step[];
}
interface Workflow {
  'run-name'?: string;
  on: Record<string, { inputs?: Record<string, { options?: string[] }> } | null>;
  permissions: Record<string, string>;
  jobs: Record<string, Job>;
}

const directory = new URL('../../.github/workflows/', import.meta.url);
const read = (file: string) => readFileSync(new URL(file, directory), 'utf8');
const load = (file: string) => parse(read(file)) as Workflow;

describe.each(readdirSync(directory))('%s', (file) => {
  test('pins every action to a full commit hash', () => {
    const uses = Object.values(load(file).jobs).flatMap(({ steps }) =>
      steps.flatMap((step) => step.uses ?? []),
    );
    expect(uses.length).toBeGreaterThan(0);
    for (const action of uses) expect(action).toMatch(/^[\w./-]+@[0-9a-f]{40}$/);
  });

  test('stores no AWS keys and never puts typed input in a script', () => {
    expect(read(file)).not.toMatch(/aws-access-key-id|aws-secret-access-key|AWS_SECRET/i);
    for (const { steps } of Object.values(load(file).jobs)) {
      for (const { run } of steps) expect(run ?? '').not.toContain('${{');
    }
  });
});

test('checks run on every pull request without AWS access', () => {
  const workflow = load('checks.yml');
  expect(workflow.on).toHaveProperty('pull_request');
  expect(workflow.permissions).toEqual({ contents: 'read' });
  expect(read('checks.yml')).not.toMatch(/id-token|secrets\./);
});

test('deployment is started by hand and tied to an environment that needs approval', () => {
  const { on, jobs } = load('deploy.yml');
  expect(Object.keys(on)).toEqual(['workflow_dispatch']);
  expect(on.workflow_dispatch?.inputs?.stage?.options).toEqual([...stageNames]);
  for (const job of Object.values(jobs)) {
    if (job.permissions?.['id-token']) expect(job.environment).toBe('${{ inputs.stage }}');
  }
  expect(jobs.deploy?.permissions).toEqual({ contents: 'read', 'id-token': 'write' });
});

describe('the commit check before a deployment', () => {
  const script = load('deploy.yml').jobs.check?.steps.find(({ id }) => id === 'commit')?.run ?? '';
  const folder = mkdtempSync(join(tmpdir(), 'cloud-quezon-commits-'));
  const env = {
    PATH: process.env.PATH,
    HOME: folder,
    GIT_CONFIG_GLOBAL: '/dev/null',
    GIT_CONFIG_NOSYSTEM: '1',
    GIT_AUTHOR_NAME: 'Test',
    GIT_AUTHOR_EMAIL: 'test@example.org',
    GIT_COMMITTER_NAME: 'Test',
    GIT_COMMITTER_EMAIL: 'test@example.org',
  };
  const git = (...args: string[]) => {
    const { status, stdout, stderr } = spawnSync('git', args, {
      cwd: folder,
      env,
      encoding: 'utf8',
    });
    if (status !== 0) throw new Error(stderr);
    return stdout.trim();
  };
  const commit = (message: string) => {
    git('commit', '--quiet', '--allow-empty', '-m', message);
    return git('rev-parse', 'HEAD');
  };

  git('init', '--quiet', '--initial-branch=main');
  const oldMain = commit('First state of main');
  git('checkout', '--quiet', '-b', 'topic');
  const insidePullRequest = commit('Unreviewed step');
  git('checkout', '--quiet', 'main');
  git('merge', '--quiet', '--no-ff', '-m', 'Merge topic', 'topic');
  const newMain = git('rev-parse', 'HEAD');
  git('update-ref', 'refs/remotes/origin/main', newMain);

  function check(requested: string) {
    const output = join(folder, `output-${requested.slice(0, 8)}`);
    const summary = `${output}-summary`;
    for (const file of [output, summary]) writeFileSync(file, '');
    const { status } = spawnSync('bash', ['-e', '-c', script], {
      cwd: folder,
      env: {
        ...env,
        REQUESTED: requested,
        STAGE: 'production',
        REPOSITORY_URL: 'https://github.com/example/site',
        RUNNER_TEMP: folder,
        GITHUB_OUTPUT: output,
        GITHUB_STEP_SUMMARY: summary,
      },
    });
    return { status, output: readFileSync(output, 'utf8'), summary: readFileSync(summary, 'utf8') };
  }

  test('accepts the newest and older states of main and shows them to the approver', () => {
    expect(check(newMain)).toMatchObject({ status: 0, output: `commit=${newMain}\n` });
    const rollback = check(oldMain);
    expect(rollback).toMatchObject({ status: 0, output: `commit=${oldMain}\n` });
    expect(rollback.summary).toContain('Deploy to production');
    expect(rollback.summary).toContain(oldMain);
    expect(rollback.summary).toContain('First state of main');
    expect(rollback.summary).toContain('leaves out: 1');
  });

  test('refuses a commit from inside a pull request, although main contains it', () => {
    git('merge-base', '--is-ancestor', insidePullRequest, 'refs/remotes/origin/main');
    expect(check(insidePullRequest)).toMatchObject({ status: 1, output: '' });
  });

  test('refuses short hashes and branch names', () => {
    expect(check(oldMain.slice(0, 12)).status).toBe(1);
    expect(check('main').status).toBe(1);
  });

  test('names the commit and stage in the run and in the job that waits for approval', () => {
    const workflow = load('deploy.yml');
    for (const name of [workflow['run-name'], workflow.jobs.deploy?.name]) {
      expect(name).toContain('${{ inputs.stage }}');
    }
    expect(workflow['run-name']).toContain('${{ inputs.commit || github.sha }}');
    expect(workflow.jobs.deploy?.name).toContain('${{ needs.check.outputs.commit }}');
  });
});

test('synth passes on no AWS credential settings', () => {
  const credentials = {
    AWS_PROFILE: 'made-up',
    AWS_ACCESS_KEY_ID: 'made-up',
    AWS_SECRET_ACCESS_KEY: 'made-up',
    AWS_SESSION_TOKEN: 'made-up',
    AWS_ROLE_ARN: 'made-up',
    AWS_WEB_IDENTITY_TOKEN_FILE: 'made-up',
    AWS_CONTAINER_CREDENTIALS_FULL_URI: 'made-up',
    AWS_CONTAINER_CREDENTIALS_RELATIVE_URI: 'made-up',
    AWS_CONTAINER_AUTHORIZATION_TOKEN: 'made-up',
    AWS_CONFIG_FILE: 'made-up',
    AWS_SHARED_CREDENTIALS_FILE: 'made-up',
    HOME: 'made-up',
    SOME_FUTURE_CREDENTIAL: 'made-up',
  };
  const env = offlineEnvironment({ ...credentials, PATH: '/bin' }, '/empty');
  expect(Object.values(env)).not.toContain('made-up');
  expect(env).toMatchObject({ PATH: '/bin', HOME: '/empty', AWS_EC2_METADATA_DISABLED: 'true' });
});
