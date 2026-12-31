// Deploys one stage: `pnpm --filter @cloud-quezon/infra run deploy preview`.
// Needs AWS access, the settings in infra/README.md and approval from Dia.
import { readFileSync } from 'node:fs';
import { createStage, readSettings, stackIds, stageNames } from '../src/config.ts';
import { infraDirectory, repositoryRoot, run } from './environment.ts';

const name = stageNames.find((stageName) => stageName === process.argv[2]);
if (!name) throw new Error(`Name a stage: ${stageNames.join(' or ')}.`);
const settings = readSettings(process.env);
if (!settings.accountId) throw new Error('Set AWS_ACCOUNT_ID.');
// GitHub hides the secret as a whole, but `cdk diff` prints the addresses one by one.
if (process.env.GITHUB_ACTIONS) {
  for (const address of settings.previewRecipients) console.log(`::add-mask::${address}`);
}

const stage = createStage(name, settings);
const ids = stackIds(name);
const env: NodeJS.ProcessEnv = { ...process.env, CDK_DISABLE_CLI_TELEMETRY: 'true' };
delete env.SITE_DIST;
const outputsFile = `${infraDirectory}cdk.out/outputs-${name}.json`;
// In GitHub Actions a person has already approved the run. Elsewhere, CDK asks first.
const approval = ['--require-approval', process.env.CI ? 'never' : 'any-change'];
const cdk = (args: string[], cdkEnv: NodeJS.ProcessEnv) => {
  run('pnpm', ['exec', 'cdk', ...args], infraDirectory, cdkEnv);
};

// The website needs the sign-in client's ID, so the data stack goes first.
cdk(['diff', ids.edge, ids.data], env);
cdk(['deploy', ids.edge, ids.data, ...approval, '--outputs-file', outputsFile], env);
const outputs = JSON.parse(readFileSync(outputsFile, 'utf8')) as Record<
  string,
  Record<string, string>
>;
const clientId = outputs[ids.data]?.UserPoolClientId;
if (!clientId) throw new Error('The data stack did not return UserPoolClientId.');

run('pnpm', ['--filter', '@cloud-quezon/web', 'run', 'build'], repositoryRoot, {
  ...env,
  PUBLIC_SITE_ORIGIN: stage.siteOrigin,
  PUBLIC_COGNITO_DOMAIN: stage.signInOrigin,
  PUBLIC_COGNITO_CLIENT_ID: clientId,
  PUBLIC_CONTACT_EMAIL: process.env.CONTACT_EMAIL,
  PUBLIC_SOCIAL_LINKS: process.env.SOCIAL_LINKS,
  PUBLIC_DPO_NAME: process.env.DATA_PROTECTION_OFFICER,
});

const appEnv = { ...env, SITE_DIST: `${repositoryRoot}apps/web/dist` };
cdk(['diff', ids.app], appEnv);
cdk(['deploy', ids.app, '--exclusively', ...approval], appEnv);
