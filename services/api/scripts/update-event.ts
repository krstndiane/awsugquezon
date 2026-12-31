import { ConditionalCheckFailedException } from '@aws-sdk/client-dynamodb';
import { UpdateCommand } from '@aws-sdk/lib-dynamodb';
import { eventIdSchema, eventSchema } from '@cloud-quezon/contract';
import { eventKey } from '../src/data/keys.ts';
import { getEvent, within } from '../src/data/store.ts';
import { kickoffEventId } from '../src/domain/events.ts';
import { countersUnchanged, describeCounters, readCounters, storedCounters } from './counters.ts';
import { connectionUsage, fail, start } from './shared.ts';

const usage = `Changes the start time, venue, status or limit of an event. Without --yes it only shows the change.

  pnpm --filter @cloud-quezon/api run update:event --table NAME
    [--start-time HH:MM|TBA] [--venue TEXT|TBA] [--status OPEN|CLOSED] [--limit NUMBER]
    [--id ${kickoffEventId}] [--yes]
${connectionUsage}`;

const { values, table } = await start(usage, {
  id: { type: 'string', default: kickoffEventId },
  'start-time': { type: 'string' },
  venue: { type: 'string' },
  status: { type: 'string' },
  limit: { type: 'string' },
  yes: { type: 'boolean', default: false },
});

if (!eventIdSchema.safeParse(values.id).success) fail('--id is not an event id.');

/** TBA empties the value. */
const undecided = (value: string | undefined) => (value === 'TBA' ? null : value);

const parsed = eventSchema
  .pick({ startTime: true, venue: true, status: true, limit: true })
  .partial()
  .safeParse({
    startTime: undecided(values['start-time']),
    venue: undecided(values.venue?.trim()),
    status: values.status,
    limit: values.limit === undefined ? undefined : Number(values.limit.trim() || NaN),
  });
if (!parsed.success) {
  const names = parsed.error.issues.map((issue) => issue.path[0]).join(', ');
  fail(`Check these values: ${names}\n\n${usage}`);
}

const store = within(table, 30_000);
const event = await getEvent(store, values.id);
if (!event) fail(`There is no event ${values.id} in this table.`);

const { limit } = parsed.data;
const fields = ['startTime', 'venue', 'status', 'limit'] as const;
const changed = fields.filter(
  (field) => parsed.data[field] !== undefined && parsed.data[field] !== event[field],
);
if (changed.length === 0) {
  console.log('Nothing to change.');
  process.exit(0);
}
console.log(`Event ${event.eventId}, ${event.placesTaken} places taken:`);
for (const field of changed) {
  console.log(`  ${field}: ${event[field] ?? 'TBA'} -> ${parsed.data[field] ?? 'TBA'}`);
}
if (limit !== undefined && limit < event.placesTaken) {
  fail(`The limit cannot be below the ${event.placesTaken} places already taken. Nothing changed.`);
}
const lowersLimit = limit !== undefined && limit < event.limit;
/** For a lower limit, the counters that were just compared with the registrations. */
let expected: ReturnType<typeof countersUnchanged> | undefined;
if (lowersLimit) {
  const found = await readCounters(store, event.eventId);
  if (!found) fail('The event is gone. Nothing was changed.');
  const wrong = describeCounters(storedCounters(found.event), found.actual);
  if (wrong.length > 0) {
    fail(
      `The counters do not match the registrations:\n${wrong.join('\n')}\nNothing was changed. Run check:table with --fix-counters first.`,
    );
  }
  expected = countersUnchanged(found.event);
}
if (!values.yes) {
  console.log('Nothing was changed. Add --yes to save this.');
  process.exit(0);
}

try {
  await table.db.send(
    new UpdateCommand({
      TableName: table.table,
      Key: eventKey(event.eventId),
      // Only the changed settings are written, never the counters.
      UpdateExpression: `SET ${changed.map((field) => `#${field} = :${field}`).join(', ')}`,
      // The settings are still the ones shown above, and seats taken meanwhile still fit.
      ConditionExpression: [
        ...changed.map((field) => `#${field} = :old_${field}`),
        ...(changed.includes('limit') ? ['placesTaken <= :limit'] : []),
        ...(expected ? [expected.condition] : []),
      ].join(' AND '),
      ExpressionAttributeNames: Object.fromEntries(changed.map((field) => [`#${field}`, field])),
      ExpressionAttributeValues: {
        ...Object.fromEntries(
          changed.flatMap((field) => [
            [`:${field}`, parsed.data[field]],
            [`:old_${field}`, event[field]],
          ]),
        ),
        ...expected?.values,
      },
    }),
  );
} catch (error) {
  if (!(error instanceof ConditionalCheckFailedException)) throw error;
  fail('The event changed at the same moment. Nothing was saved. Run the command again.');
}
console.log('Saved.');
if (limit !== undefined && limit > event.limit && event.waitingCount) {
  console.log('People on the waiting list get the new places within about 10 minutes.');
}
