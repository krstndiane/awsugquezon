import { readdirSync, readFileSync } from 'node:fs';
import { describe, expect, test } from 'vitest';
import { parse } from 'yaml';
import { stageNames } from './build-app.ts';

interface Step {
  uses?: string;
  run?: string;
}
interface Job {
  environment?: string;
  permissions?: Record<string, string>;
  steps: Step[];
}
interface Workflow {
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
