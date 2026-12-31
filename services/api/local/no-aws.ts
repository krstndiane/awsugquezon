/**
 * Import this first in every local entry point. It keeps the AWS SDK away from the AWS settings
 * and credentials on this computer: local code only ever uses made-up ones.
 */
export const noAwsEnv = {
  AWS_CONFIG_FILE: '/dev/null',
  AWS_SHARED_CREDENTIALS_FILE: '/dev/null',
  AWS_EC2_METADATA_DISABLED: 'true',
};
for (const name of Object.keys(process.env)) if (name.startsWith('AWS_')) delete process.env[name];
Object.assign(process.env, noAwsEnv);
