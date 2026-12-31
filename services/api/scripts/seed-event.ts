import { ConditionalCheckFailedException } from '@aws-sdk/client-dynamodb';
import { eventSchema } from '@cloud-quezon/contract';
import { within } from '../src/data/store.ts';
import { createEvent, kickoffEventId } from '../src/domain/events.ts';
import { connectionUsage, fail, start } from './shared.ts';

const usage = `Creates an event record. An existing event is never changed.

  pnpm --filter @cloud-quezon/api run seed:event --table NAME --title TEXT --date YYYY-MM-DD --limit NUMBER
    [--id ${kickoffEventId}] [--start-time HH:MM] [--venue TEXT] [--status OPEN|CLOSED]
${connectionUsage}

The id must stay ${kickoffEventId} for the kickoff: the membership form registers people for that id.`;

const { values, table } = await start(usage, {
  id: { type: 'string', default: kickoffEventId },
  title: { type: 'string' },
  date: { type: 'string' },
  'start-time': { type: 'string' },
  venue: { type: 'string' },
  limit: { type: 'string' },
  status: { type: 'string', default: 'OPEN' },
});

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
  const names = parsed.error.issues.map((issue) => issue.path[0]).join(', ');
  fail(`Check these values: ${names}\n\n${usage}`);
}

try {
  await createEvent(within(table, 30_000), parsed.data);
  console.log(`Created event ${parsed.data.eventId} with a limit of ${parsed.data.limit}.`);
} catch (error) {
  if (!(error instanceof ConditionalCheckFailedException)) throw error;
  console.log(`Event ${parsed.data.eventId} already exists. Nothing was changed.`);
}
