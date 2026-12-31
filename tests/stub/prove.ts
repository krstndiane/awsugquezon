/**
 * Checks the tests themselves. Every test must pass against the stub. Then each defect in
 * defects.ts is switched on, and the test written for it must fail.
 *
 *   pnpm --filter @cloud-quezon/tests run prove
 *
 * Jobs run side by side, each with its own servers and ports. PROVE_JOBS sets how many.
 */
import { spawn } from 'node:child_process';
import { availableParallelism } from 'node:os';
import { fileURLToPath } from 'node:url';
import { apiDefects, siteDefects } from './defects.ts';

const cwd = fileURLToPath(new URL('..', import.meta.url));
const lanes = Number(process.env.PROVE_JOBS ?? Math.max(1, Math.floor(availableParallelism() / 2)));
const firstPort = 8900;

function run(command: string[], lane: number, defect = '') {
  const output = command[0] === 'playwright' ? ['--output', `test-results/lane-${lane}`] : [];
  const child = spawn('pnpm', ['exec', ...command, ...output], {
    cwd,
    env: {
      ...process.env,
      TEST_TARGET: 'stub',
      STUB_BREAK: defect,
      API_PORT: String(firstPort + lane * 3),
      DYNAMODB_PORT: String(firstPort + lane * 3 + 1),
      E2E_PORT: String(firstPort + lane * 3 + 2),
      NO_COLOR: '1',
      CI: '',
    },
  });
  let text = '';
  for (const stream of [child.stdout, child.stderr]) {
    stream.on('data', (chunk: Buffer) => (text += chunk.toString()));
  }
  return new Promise<{ passed: boolean; output: string }>((resolve) =>
    child.once('close', (code) => resolve({ passed: code === 0, output: text })),
  );
}

const literally = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const problems: string[] = [];
type Job = (lane: number) => Promise<void>;

const mustPass =
  (name: string, command: string[]): Job =>
  async (lane) => {
    const { passed, output } = await run(command, lane);
    const counts = output.match(/^\s*(?:Tests\s.*|\d+ (?:passed|failed).*)$/gm) ?? [];
    console.log(`${passed ? 'passed ' : 'FAILED '}  ${name}: ${counts.join(' ').trim()}`);
    if (!passed) problems.push(`${name}\n${output.slice(-5000)}`);
  };

/** The named test must run and fail. A run that fails otherwise, or ran nothing, is no proof. */
const mustNotice =
  (kind: string, defect: string, test: string, command: string[], failed: RegExp): Job =>
  async (lane) => {
    const { passed, output } = await run(command, lane, defect);
    const noticed = !passed && failed.test(output);
    console.log(`${noticed ? 'noticed' : 'MISSED '}  ${kind} ${defect}: ${test}`);
    if (!noticed) problems.push(`${defect}\n${output.slice(-1500)}`);
  };

async function runAll(jobs: Job[]) {
  const queue = [...jobs];
  const work = async (lane: number) => {
    for (let job = queue.shift(); job; job = queue.shift()) await job(lane);
  };
  await Promise.all(Array.from({ length: lanes }, (_, lane) => work(lane)));
}

// These compare answer times, so nothing else runs beside them.
await mustPass('API tests without defects', ['vitest', 'run'])(0);
const { 'slow-for-new': timing, ...otherApiDefects } = apiDefects;
const apiJob = (defect: string, test: string) =>
  mustNotice('API', defect, test, ['vitest', 'run', '-t', literally(test)], /Tests\s+\d+ failed/);
await apiJob('slow-for-new', timing)(0);

const shards = 4;
await runAll([
  ...['mobile-chrome', 'mobile-safari', 'desktop-chrome'].flatMap((project) =>
    Array.from({ length: shards }, (_, index) => {
      const shard = `${index + 1}/${shards}`;
      const command = ['playwright', 'test', '--project', project, '--shard', shard];
      return mustPass(`${project} without defects, part ${shard}`, command);
    }),
  ),
  ...Object.entries(siteDefects).map(([defect, test]) => {
    const command = ['playwright', 'test', '--project', 'desktop-chrome', '-g', literally(test)];
    return mustNotice('site', defect, test, command, /^\s+\d+ failed/m);
  }),
  ...Object.entries(otherApiDefects).map(([defect, test]) => apiJob(defect, test)),
]);

if (problems.length > 0) {
  console.error(`\n${problems.length} problem(s)\n\n${problems.join('\n\n')}`);
  process.exitCode = 1;
}
