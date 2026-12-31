import { within } from '../src/data/store.ts';
import { allEvents } from '../src/domain/events.ts';
import { fixCounters } from './counters.ts';
import { connectionUsage, fail, start } from './shared.ts';
import { findProblems } from './table-check.ts';

const usage = `Checks that the records in a table fit together. It prints ids, never names or emails.

  pnpm --filter @cloud-quezon/api run check:table --table NAME [--fix-counters [--yes]]
${connectionUsage}

--fix-counters shows placesTaken and waitingCount as they are and as the registrations say. It saves
them only with --yes. Stop the API first. Everything else is only reported.`;

const { values, table } = await start(usage, {
  'fix-counters': { type: 'boolean', default: false },
  yes: { type: 'boolean', default: false },
});
const fix = values['fix-counters'];
if (values.yes && !fix) fail(`--yes belongs to --fix-counters.\n\n${usage}`);

if (fix) {
  const store = within(table, 10 * 60_000);
  for (const { eventId } of await allEvents(store)) await fixCounters(store, eventId, values.yes);
  if (!values.yes) console.log('Nothing was changed. Add --yes to save corrected counters.');
}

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
