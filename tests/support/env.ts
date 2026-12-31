import { fileURLToPath } from 'node:url';

/** Ports for this suite (docs/INTERFACES.md). Not the defaults, so a running `dev` is never tested by mistake. */
export const apiPort = Number(process.env.API_PORT ?? 8789);
export const dynamoPort = Number(process.env.DYNAMODB_PORT ?? 8002);
export const webPort = Number(process.env.E2E_PORT ?? 4402);

export const apiOrigin = `http://localhost:${apiPort}`;
export const siteOrigin = `http://localhost:${webPort}`;
export const dynamoOrigin = `http://localhost:${dynamoPort}`;

export const repoRoot = fileURLToPath(new URL('../../', import.meta.url));
export const mailDir = `${repoRoot}.local/tests-${apiPort}/mail`;
export const apiLogFile = `${repoRoot}.local/tests-${apiPort}/api.log`;

/** `stub` runs the suite against tests/stub, to check the tests themselves. Anything else is the real product. */
export const useStub = process.env.TEST_TARGET === 'stub';

const stub = fileURLToPath(new URL('../stub/', import.meta.url));
const support = fileURLToPath(new URL('./', import.meta.url));

export const apiCommand = useStub
  ? `node "${stub}api.ts"`
  : 'pnpm --filter @cloud-quezon/api run dev';
export const webCommand = `node "${useStub ? `${stub}site.ts` : `${support}serve-site.ts`}"`;

/** Settings for both servers. All values are placeholders from the brief, section 2, or made up. */
export const serverEnv: Record<string, string> = {
  API_PORT: String(apiPort),
  DYNAMODB_PORT: String(dynamoPort),
  WEB_PORT: String(webPort),
  E2E_PORT: String(webPort),
  LOCAL_MAIL_DIR: mailDir,
  SITE_ORIGIN: siteOrigin,
  PUBLIC_SITE_ORIGIN: siteOrigin,
  MAIL_FROM: 'hello@example.org',
  CONTACT_EMAIL: 'TBA',
  // Sign-ups wait 1.5 seconds in production. Only integration/answer-time.test.ts needs that.
  JOIN_MINIMUM_MS: '0',
};
