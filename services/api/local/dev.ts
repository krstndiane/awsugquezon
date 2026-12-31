import './no-aws.ts';
import path from 'node:path';
import { createLocalApi } from './app.ts';
import { findPort, repositoryRoot, startDynamoDb } from './dynamodb.ts';

const port = (name: string, fallback: number) => {
  const value = Number(process.env[name] || fallback);
  if (!Number.isInteger(value) || value < 1 || value > 65535) throw new Error(`${name} is invalid`);
  return value;
};

const apiPort = await findPort(port('API_PORT', 8787));
const mailDir = path.resolve(repositoryRoot, process.env['LOCAL_MAIL_DIR'] || '.local/mail');
const dynamoDb = await startDynamoDb(port('DYNAMODB_PORT', 8000));

const { server } = await createLocalApi({
  dynamoDbPort: dynamoDb.port,
  table: process.env['TABLE_NAME'] || 'cloud-quezon-local',
  mailDir,
  siteOrigin: process.env['SITE_ORIGIN'] || 'http://127.0.0.1:4399',
  joinMinimumMs: process.env['JOIN_MINIMUM_MS']
    ? Number(process.env['JOIN_MINIMUM_MS'])
    : undefined,
  contactEmail: process.env['CONTACT_EMAIL'] || 'TBA',
});

for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP'] as const) {
  process.once(signal, () => {
    server.close();
    server.closeAllConnections();
    void dynamoDb.stop().then(() => process.exit(0));
  });
}

server.listen(apiPort, '127.0.0.1', () => {
  console.log(`API ready on http://127.0.0.1:${apiPort}`);
  console.log(`DynamoDB Local on port ${dynamoDb.port}, emails in ${mailDir}`);
});
