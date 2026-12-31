import { createHash } from 'node:crypto';
import { dynamoOrigin } from './env.ts';

/** An item as DynamoDB stores it: `{ "PK": { "S": "..." } }`. */
export type Item = Record<string, Record<string, unknown>>;

// DynamoDB Local does not check signatures, but wants the header. Nothing here is a real credential.
const authorization =
  'AWS4-HMAC-SHA256 Credential=madeup/20270101/ap-southeast-1/dynamodb/aws4_request, SignedHeaders=host, Signature=madeup';

async function dynamo(operation: string, input: object): Promise<Record<string, unknown>> {
  const response = await fetch(dynamoOrigin, {
    method: 'POST',
    headers: {
      authorization,
      'content-type': 'application/x-amz-json-1.0',
      'x-amz-date': '20270101T000000Z',
      'x-amz-target': `DynamoDB_20120810.${operation}`,
    },
    body: JSON.stringify(input),
  });
  if (!response.ok) throw new Error(`DynamoDB Local ${operation}: ${await response.text()}`);
  return (await response.json()) as Record<string, unknown>;
}

/** Everything stored, straight from the database, so tests can check what the API does not show. */
export async function storedItems(): Promise<Item[]> {
  const { TableNames } = (await dynamo('ListTables', {})) as { TableNames: string[] };
  const items: Item[] = [];
  for (const TableName of TableNames) {
    let ExclusiveStartKey: unknown;
    do {
      const page = await dynamo('Scan', {
        TableName,
        ConsistentRead: true,
        ...(ExclusiveStartKey ? { ExclusiveStartKey } : {}),
      });
      items.push(...(page.Items as Item[]));
      ExclusiveStartKey = page.LastEvaluatedKey;
    } while (ExclusiveStartKey);
  }
  return items;
}

const key = (item: Item, name: 'PK' | 'SK') => (item[name]?.S as string | undefined) ?? '';

/** Items whose keys match the patterns in section 5 of the brief. */
export const withKey = (items: Item[], pk: string, sk = '') =>
  items.filter((item) => key(item, 'PK').startsWith(pk) && key(item, 'SK').startsWith(sk));

export const sha256 = (text: string) => createHash('sha256').update(text).digest('hex');
