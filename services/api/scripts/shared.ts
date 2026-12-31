import { parseArgs, type ParseArgsConfig } from 'node:util';
import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { documentClient, type Table } from '../src/data/store.ts';
import { errorCode } from '../src/log.ts';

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

/** Never the original message, which can quote what was typed or what is in the table. */
const parseProblems: Record<string, string> = {
  ERR_PARSE_ARGS_UNKNOWN_OPTION: 'There is an option that this script does not have.',
  ERR_PARSE_ARGS_UNEXPECTED_POSITIONAL: 'There is a value without an option in front of it.',
  ERR_PARSE_ARGS_INVALID_OPTION_VALUE: 'An option has no value, or has one it does not take.',
};

const isTableName = (text: string) => /^[A-Za-z0-9_.-]{3,255}$/.test(text);

/** Checks the name of a second table, such as a restored copy. */
export function requireTableName(option: string, name: string) {
  if (!isTableName(name)) fail(`--${option} is not a table name.`);
}

/** Only the scheme, host and port, or null if there is anything else in it. */
function readEndpoint(text: string): string | null {
  const url = URL.canParse(text) ? new URL(text) : null;
  if (!url || !/^https?:$/.test(url.protocol)) return null;
  return url.href === `${url.origin}/` ? url.origin : null;
}

function readArguments<const T extends Options>(usage: string, options: T) {
  const args = process.argv.slice(2);
  const config = {
    args: args[0] === '--' ? args.slice(1) : args,
    options: { ...options, ...connection },
  };
  // parseArgs would silently use the last one, which could be a different table.
  const given = parseArgs({ ...config, strict: false, tokens: true }).tokens.flatMap((token) =>
    token.kind === 'option' && Object.hasOwn(config.options, token.name) ? [token.name] : [],
  );
  const repeated = given.find((name, i) => given.indexOf(name) !== i);
  if (repeated) return fail(`--${repeated} is given more than once.\n\n${usage}`);
  try {
    return parseArgs(config).values;
  } catch (error) {
    const problem = parseProblems[(error as NodeJS.ErrnoException).code ?? ''];
    return fail(`${problem ?? 'The options cannot be read.'}\n\n${usage}`);
  }
}

/** Reads the arguments of a script, shows which table they name and connects to it. */
export async function start<const T extends Options>(usage: string, options: T) {
  // Covers everything a script does not handle itself.
  process.on('uncaughtException', (error) => {
    console.error(
      `The script stopped: ${errorCode(error)}. Check the table, the connection and your sign-in, then run it again to see what is saved.`,
    );
    process.exit(1);
  });
  const values = readArguments(usage, options);
  const { table, region, endpoint } = values as { [K in keyof typeof connection]?: string };
  if (!table) return fail(`--table is required.\n\n${usage}`);
  if (!region === !endpoint) return fail(`Give either --region or --endpoint.\n\n${usage}`);
  requireTableName('table', table);
  if (region && !/^[a-z]{2,4}(-[a-z]+)+-\d{1,2}$/.test(region)) {
    return fail('--region is not an AWS region.');
  }
  const origin = endpoint && readEndpoint(endpoint);
  if (endpoint && !origin) return fail('--endpoint is not an address like http://127.0.0.1:8000.');

  // Only --region uses the computer's AWS sign-in.
  if (origin) await import('../local/no-aws.ts');
  const client = new DynamoDBClient(
    origin
      ? {
          endpoint: origin,
          region: 'local',
          credentials: { accessKeyId: 'local', secretAccessKey: 'local' },
        }
      : { region },
  );
  console.log(`Table: ${table}\n${origin ? `Endpoint: ${origin}` : `Region: ${region}`}`);
  const connected: Table = { db: documentClient(client), table, now: () => new Date() };
  return { values, table: connected };
}
