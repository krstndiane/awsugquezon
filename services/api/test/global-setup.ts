import type { TestProject } from 'vitest/node';
import { startDynamoDb } from '../local/dynamodb.ts';

declare module 'vitest' {
  interface ProvidedContext {
    dynamoDbPort: number;
  }
}

export default async function setup(project: TestProject) {
  const dynamoDb = await startDynamoDb(0);
  project.provide('dynamoDbPort', dynamoDb.port);
  return () => dynamoDb.stop();
}
