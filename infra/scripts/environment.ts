import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

export const infraDirectory = fileURLToPath(new URL('../', import.meta.url));
export const repositoryRoot = fileURLToPath(new URL('../../', import.meta.url));

/** Runs a command, shows its output and stops the script if it fails. */
export function run(command: string, args: string[], cwd: string, env: NodeJS.ProcessEnv): void {
  console.log(`\n> ${command} ${args.join(' ')}`);
  const { status, error } = spawnSync(command, args, { cwd, env, stdio: 'inherit' });
  if (error) throw error;
  if (status !== 0) process.exit(status ?? 1);
}

/**
 * An environment in which AWS tools cannot find credentials. It passes on only what programs need
 * to start, so an unknown kind of credential setting is left out too. `home` must be empty.
 */
export function offlineEnvironment(source: NodeJS.ProcessEnv, home: string): NodeJS.ProcessEnv {
  const kept = ['PATH', 'TMPDIR', 'LANG', 'LC_ALL', 'TERM', 'CI', 'NO_COLOR', 'FORCE_COLOR'];
  return {
    ...Object.fromEntries(
      kept.flatMap((name) => (source[name] === undefined ? [] : [[name, source[name]]])),
    ),
    HOME: home,
    AWS_CONFIG_FILE: '/dev/null',
    AWS_SHARED_CREDENTIALS_FILE: '/dev/null',
    AWS_EC2_METADATA_DISABLED: 'true',
    CDK_DISABLE_CLI_TELEMETRY: 'true',
  };
}
