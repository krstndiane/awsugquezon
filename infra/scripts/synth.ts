// Runs `cdk synth` for every stack without an AWS account and with placeholder settings. The CDK
// command line tool would otherwise look for credentials on this computer.
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { infraDirectory, offlineEnvironment, run } from './environment.ts';

const home = mkdtempSync(join(tmpdir(), 'cloud-quezon-synth-'));
const env = offlineEnvironment(process.env, home);
run('pnpm', ['exec', 'cdk', 'synth', '--quiet', '--strict'], infraDirectory, env);
