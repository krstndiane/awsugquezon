// Stops or reopens one stage: `pnpm --filter @cloud-quezon/infra run maintenance preview status`.
// For a person with their own AWS sign-in. infra/README.md explains when to use it.
import { EventBridgeClient } from '@aws-sdk/client-eventbridge';
import { LambdaClient } from '@aws-sdk/client-lambda';
import { region, stageNames } from '../src/config.ts';
import { maintenanceActions, runMaintenance } from '../src/maintenance.ts';

const [stageArgument, actionArgument, ...extra] = process.argv.slice(2);
const stage = stageNames.find((name) => name === stageArgument);
const action = maintenanceActions.find((name) => name === actionArgument);
if (!stage || !action || extra.length > 0) {
  console.error(
    `Usage: pnpm --filter @cloud-quezon/infra run maintenance <${stageNames.join('|')}> <${maintenanceActions.join('|')}>`,
  );
  process.exit(1);
}

try {
  const clients = {
    lambda: new LambdaClient({ region }),
    events: new EventBridgeClient({ region }),
  };
  if (!(await runMaintenance(clients, stage, action, console.log))) process.exitCode = 1;
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  console.error(`${action} is NOT confirmed. Some parts may have changed.`);
  process.exitCode = 1;
}
