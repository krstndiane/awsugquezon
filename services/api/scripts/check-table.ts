import { connectionUsage, start } from './shared.ts';
import { findProblems } from './table-check.ts';

const usage = `Checks that the records in a table fit together. It only reads, and prints ids, never names or emails.

  pnpm --filter @cloud-quezon/api run check:table --table NAME
${connectionUsage}`;

const { table } = await start(usage, {});
const problems = await findProblems(table);
for (const problem of problems) console.log(problem);
if (problems.length > 0) {
  console.log(
    `${problems.length} problems found. If people were signing up meanwhile, run this again first.`,
  );
  process.exitCode = 1;
} else {
  console.log('No problems found.');
}
