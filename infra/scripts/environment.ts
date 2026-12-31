import { spawn, spawnSync } from 'node:child_process';
import { createInterface } from 'node:readline';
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
 * The part of a CDK output line that may appear in a public log, or undefined for none. CDK prints
 * email addresses in many places, also former ones and ones inside resource names, so this passes
 * on only fixed words and never tries to find and remove addresses.
 */
export function publicPart(line: string): string | undefined {
  const event =
    /\b(?:CREATE|UPDATE|DELETE|ROLLBACK|UPDATE_ROLLBACK)_(?:COMPLETE|FAILED|IN_PROGRESS)\b/.exec(
      line,
    );
  if (event) {
    const stack = /\bCloudQuezon-(?:Preview|Production)-(?:Edge|Data|App)\b/.exec(line)?.[0];
    const type = /\bAWS::(?:[A-Z][A-Za-z0-9]{1,30})::(?:[A-Z][A-Za-z0-9]{1,40})\b/.exec(line)?.[0];
    return [stack, event[0], type].filter(Boolean).join(' ');
  }
  return [
    /\bSet (?:SITE_DOMAIN|HOSTED_ZONE_ID|ALERT_EMAIL|SITE_DIST)\b/,
    /\b(?:AccessDenied|ExpiredToken|Throttling|ValidationError|CredentialsProviderError)\b/,
  ]
    .map((words) => words.exec(line)?.[0])
    .find(Boolean);
}

/** Like `run`, but shows only the public part of both output streams, also after a failure. */
export async function runForPublicLog(
  command: string,
  args: string[],
  cwd: string,
  env: NodeJS.ProcessEnv,
): Promise<void> {
  console.log(`\n> ${command} ${args.join(' ')}`);
  const child = spawn(command, args, { cwd, env, stdio: ['ignore', 'pipe', 'pipe'] });
  for (const input of [child.stdout, child.stderr]) {
    createInterface({ input }).on('line', (line) => {
      const text = publicPart(line);
      if (text) console.log(text);
    });
  }
  const status = await new Promise<number | null>((resolve, reject) => {
    child.on('error', reject);
    child.on('close', resolve);
  });
  if (status === 0) return;
  console.log(
    'This failed. The full messages are hidden, because they can contain email addresses and this log is public. In the AWS console, open CloudFormation, the stack, then Events. The regions are Singapore, and N. Virginia for Edge stacks.',
  );
  process.exit(status ?? 1);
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
