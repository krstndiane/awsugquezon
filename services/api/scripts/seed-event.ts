import { parseArgs } from 'node:util';
import { eventSchema } from '@cloud-quezon/contract';
import { ConditionalCheckFailedException, DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { documentClient } from '../src/data/store.ts';
import { createEvent, kickoffEventId } from '../src/domain/events.ts';

const usage = `Creates an event record. An existing event is never changed.

  pnpm --filter @cloud-quezon/api run seed:event --table NAME --title TEXT --date YYYY-MM-DD --limit NUMBER
    [--id ${kickoffEventId}] [--start-time HH:MM] [--venue TEXT] [--status OPEN|CLOSED]
    and either  --region ap-southeast-1  (a real AWS account, with your own sign-in)
    or          --endpoint http://127.0.0.1:8000  (DynamoDB Local, with made-up credentials)

The id must stay ${kickoffEventId} for the kickoff: the membership form registers people for that id.`;

function fail(message: string): never {
  console.error(`${message}\n\n${usage}`);
  process.exit(1);
}

function readArguments() {
  const args = process.argv.slice(2);
  try {
    return parseArgs({
      args: args[0] === '--' ? args.slice(1) : args,
      options: {
        table: { type: 'string' },
        id: { type: 'string', default: kickoffEventId },
        title: { type: 'string' },
        date: { type: 'string' },
        'start-time': { type: 'string' },
        venue: { type: 'string' },
        limit: { type: 'string' },
        status: { type: 'string', default: 'OPEN' },
        region: { type: 'string' },
        endpoint: { type: 'string' },
      },
    }).values;
  } catch (error) {
    return fail((error as Error).message);
  }
}

const values = readArguments();
const { table, region, endpoint } = values;
if (!table) fail('--table is required.');
if (!region === !endpoint) fail('Give either --region or --endpoint.');

const parsed = eventSchema.omit({ placesLeft: true }).safeParse({
  eventId: values.id,
  slug: values.id,
  title: values.title,
  date: values.date,
  startTime: values['start-time'] ?? null,
  venue: values.venue ?? null,
  status: values.status,
  limit: values.limit ? Number(values.limit) : undefined,
});
if (!parsed.success) {
  fail(`Check these values: ${parsed.error.issues.map((issue) => issue.path[0]).join(', ')}`);
}

// Only --region uses the computer's AWS sign-in.
if (endpoint) await import('../local/no-aws.ts');
const client = new DynamoDBClient(
  endpoint
    ? {
        endpoint,
        region: 'local',
        credentials: { accessKeyId: 'local', secretAccessKey: 'local' },
      }
    : { region },
);
try {
  await createEvent({ db: documentClient(client), table, now: () => new Date() }, parsed.data);
  console.log(`Created event ${parsed.data.eventId} with a limit of ${parsed.data.limit}.`);
} catch (error) {
  if (!(error instanceof ConditionalCheckFailedException)) throw error;
  console.log(`Event ${parsed.data.eventId} already exists. Nothing was changed.`);
}
