import { TransactionCanceledException } from '@aws-sdk/client-dynamodb';
import { within } from '../src/data/store.ts';
import { planRestore, Refused } from './member-restore.ts';
import { connectionUsage, fail, requireTableName, start } from './shared.ts';

const usage = `Copies what one member is missing from a restored copy of the table: the profile, email lock and
event registration. It never overwrites a record. Stop the API first. It prints ids only.

  pnpm --filter @cloud-quezon/api run restore:member --from COPY_TABLE --table LIVE_TABLE --member ID
    [--deletion-was-a-mistake] [--yes]
${connectionUsage}

Without --yes it only shows what it would do. A member whose deletion is in the audit log is refused,
unless --deletion-was-a-mistake is given. That is recorded in the audit log.`;

const { values, table } = await start(usage, {
  from: { type: 'string' },
  member: { type: 'string' },
  'deletion-was-a-mistake': { type: 'boolean', default: false },
  yes: { type: 'boolean', default: false },
});
const { from, member } = values;
if (!from || !member) fail(`--from and --member are required.\n\n${usage}`);
requireTableName('from', from);
console.log(`Copy: ${from}`);

try {
  const plan = await planRestore(within(table, 10 * 60_000), from, member, {
    deletionWasAMistake: values['deletion-was-a-mistake'],
  });
  if (plan.lines.length === 0) {
    console.log(`Nothing is missing for member ${member}.`);
  } else {
    console.log(plan.lines.join('\n'));
    if (values.yes) {
      await plan.save();
      console.log('Restored.');
    } else {
      console.log('Nothing was changed. Add --yes to restore this.');
    }
  }
} catch (error) {
  if (error instanceof Refused) fail(`Refused. ${error.message}`);
  if (error instanceof TransactionCanceledException) {
    fail('The table changed at the same moment. Nothing was restored. Is the API stopped?');
  }
  throw error;
}
