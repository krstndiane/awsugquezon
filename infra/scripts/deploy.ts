// Deploys one stage: `pnpm --filter @cloud-quezon/infra run deploy preview`.
// Needs AWS access, the settings in infra/README.md and approval from Dia.
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createStage, readSettings, stackIds, stageNames } from '../src/config.ts';
import { infraDirectory, repositoryRoot, run, runForPublicLog } from './environment.ts';

const name = stageNames.find((stageName) => stageName === process.argv[2]);
if (!name) throw new Error(`Name a stage: ${stageNames.join(' or ')}.`);
const settings = readSettings(process.env);
if (!settings.accountId) throw new Error('Set AWS_ACCOUNT_ID.');

const stage = createStage(name, settings);
const ids = stackIds(name);
const env: NodeJS.ProcessEnv = { ...process.env, CDK_DISABLE_CLI_TELEMETRY: 'true' };
delete env.SITE_DIST;
const outputsFile = join(mkdtempSync(join(tmpdir(), 'cloud-quezon-deploy-')), 'outputs.json');
const isPublicLog = Boolean(process.env.GITHUB_ACTIONS);

/** Shows the changes and deploys. Public logs get no changes, because those name recipients. */
async function deploy(stacks: string[], options: string[], cdkEnv: NodeJS.ProcessEnv) {
  const cdk = ['exec', 'cdk'];
  if (isPublicLog) {
    // A person has already approved the run.
    const args = ['deploy', ...stacks, ...options, '--require-approval', 'never'];
    await runForPublicLog(
      'pnpm',
      [...cdk, ...args, '--progress', 'events'],
      infraDirectory,
      cdkEnv,
    );
    return;
  }
  run('pnpm', [...cdk, 'diff', ...stacks], infraDirectory, cdkEnv);
  const args = ['deploy', ...stacks, ...options, '--require-approval', 'any-change'];
  run('pnpm', [...cdk, ...args], infraDirectory, cdkEnv);
}

// The website needs the sign-in client's ID, so the data stack goes first.
await deploy([ids.edge, ids.data], ['--outputs-file', outputsFile], env);
const outputs = JSON.parse(readFileSync(outputsFile, 'utf8')) as Record<
  string,
  Record<string, string>
>;
const clientId = outputs[ids.data]?.UserPoolClientId;
if (!clientId) throw new Error('The data stack did not return UserPoolClientId.');

run('pnpm', ['--filter', '@cloud-quezon/web', 'run', 'build'], repositoryRoot, {
  ...env,
  PREVIEW_RECIPIENTS: undefined,
  ALERT_EMAIL: undefined,
  PUBLIC_SITE_ORIGIN: stage.siteOrigin,
  PUBLIC_COGNITO_DOMAIN: stage.signInOrigin,
  PUBLIC_COGNITO_CLIENT_ID: clientId,
  PUBLIC_CONTACT_EMAIL: process.env.CONTACT_EMAIL,
  PUBLIC_SOCIAL_LINKS: process.env.SOCIAL_LINKS,
  PUBLIC_DPO_NAME: process.env.DATA_PROTECTION_OFFICER,
});

await deploy([ids.app], ['--exclusively'], { ...env, SITE_DIST: `${repositoryRoot}apps/web/dist` });
