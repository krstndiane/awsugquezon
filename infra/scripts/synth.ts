// Runs `cdk synth` for every stack without an AWS account. The CDK command line tool would
// otherwise look for credentials on this computer, so this hides them from it.
import { infraDirectory, run } from './environment.ts';

const env: NodeJS.ProcessEnv = {
  ...process.env,
  AWS_CONFIG_FILE: '/dev/null',
  AWS_SHARED_CREDENTIALS_FILE: '/dev/null',
  AWS_EC2_METADATA_DISABLED: 'true',
  AWS_LOGIN_CACHE_DIRECTORY: '/dev/null',
  CDK_DISABLE_CLI_TELEMETRY: 'true',
};
for (const name of ['AWS_PROFILE', 'AWS_ACCESS_KEY_ID', 'AWS_SECRET_ACCESS_KEY']) delete env[name];
for (const name of ['AWS_SESSION_TOKEN', 'AWS_ACCOUNT_ID', 'SITE_DIST']) delete env[name];

run('pnpm', ['exec', 'cdk', 'synth', '--quiet', '--strict'], infraDirectory, env);
