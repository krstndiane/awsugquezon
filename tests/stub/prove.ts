/**
 * Checks the tests themselves. First every test must pass against the stub. Then each defect in
 * defects.ts is switched on, and the test written for it must fail.
 *
 *   pnpm --filter @cloud-quezon/tests run prove
 */
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { apiDefects, siteDefects } from './defects.ts';

const cwd = fileURLToPath(new URL('..', import.meta.url));

function run(command: string[], defect = '') {
  const { status, stdout, stderr } = spawnSync('pnpm', ['exec', ...command], {
    cwd,
    encoding: 'utf8',
    env: { ...process.env, TEST_TARGET: 'stub', STUB_BREAK: defect, NO_COLOR: '1', CI: '' },
  });
  return { passed: status === 0, output: stdout + stderr };
}

const literally = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const problems: string[] = [];

/** The named test must run and fail. A run that fails for another reason, or ran nothing, is no proof. */
function mustNotice(kind: string, defect: string, test: string, command: string[], failed: RegExp) {
  const { passed, output } = run(command, defect);
  const noticed = !passed && failed.test(output);
  console.log(`${noticed ? 'noticed' : 'MISSED '}  ${kind} ${defect}: ${test}`);
  if (!noticed) problems.push(`${defect}\n${output.slice(-1500)}`);
}

for (const command of [
  ['vitest', 'run'],
  ['playwright', 'test'],
]) {
  const { passed, output } = run(command);
  console.log(`${passed ? 'passed ' : 'FAILED '}  ${command[0]} without defects`);
  console.log(output.match(/^.*\b(?:Tests|\d+ passed|\d+ failed)\b.*$/gm)?.join('\n') ?? '');
  if (!passed) problems.push(output.slice(-5000));
}
for (const [defect, test] of Object.entries(apiDefects)) {
  const command = ['vitest', 'run', '-t', literally(test)];
  mustNotice('API', defect, test, command, /Tests\s+\d+ failed/);
}
for (const [defect, test] of Object.entries(siteDefects)) {
  const command = ['playwright', 'test', '--project', 'desktop-chrome', '-g', literally(test)];
  mustNotice('site', defect, test, command, /^\s+\d+ failed/m);
}

if (problems.length > 0) {
  console.error(`\n${problems.length} problem(s)\n\n${problems.join('\n\n')}`);
  process.exitCode = 1;
}
