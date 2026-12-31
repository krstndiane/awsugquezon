import { parseArgs, type ParseArgsConfig } from 'node:util';
import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { documentClient, type Table } from '../src/data/store.ts';

type Options = NonNullable<ParseArgsConfig['options']>;

const connection = {
  table: { type: 'string' },
  region: { type: 'string' },
  endpoint: { type: 'string' },
} as const satisfies Options;

export const connectionUsage = `    and either  --region ap-southeast-1  (a real AWS account, with your own sign-in)
    or          --endpoint http://127.0.0.1:8000  (DynamoDB Local, with made-up credentials)`;

export function fail(message: string): never {
  console.error(message);
  process.exit(1);
}

/** Reads the arguments of a script and connects to the table they name. */
export async function start<const T extends Options>(usage: string, options: T) {
  const args = process.argv.slice(2);
  const read = () => {
    try {
      return parseArgs({
        args: args[0] === '--' ? args.slice(1) : args,
        options: { ...options, ...connection },
      }).values;
    } catch (error) {
      return fail(`${(error as Error).message}\n\n${usage}`);
    }
  };
  const values = read();
  const { table, region, endpoint } = values as { [K in keyof typeof connection]?: string };
  if (!table) return fail(`--table is required.\n\n${usage}`);
  if (!region === !endpoint) return fail(`Give either --region or --endpoint.\n\n${usage}`);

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
  const connected: Table = { db: documentClient(client), table, now: () => new Date() };
  return { values, table: connected };
}
