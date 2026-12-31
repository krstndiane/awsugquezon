import { type App, Tags } from 'aws-cdk-lib';
import { AccountStack } from './account-stack.ts';
import { AppStack } from './app-stack.ts';
import { createStage, edgeRegion, region, type Settings, type StageName } from './config.ts';
import { DataStack } from './data-stack.ts';
import { EdgeStack } from './edge-stack.ts';

export const stageNames: readonly StageName[] = ['preview', 'production'];

export function stackIds(stage: StageName) {
  const prefix = `CloudQuezon-${stage === 'production' ? 'Production' : 'Preview'}`;
  return { edge: `${prefix}-Edge`, data: `${prefix}-Data`, app: `${prefix}-App` };
}

export function buildApp(app: App, settings: Settings): App {
  // One policy statement per permission, and a synth error if a secret would be written as text.
  app.node.setContext('@aws-cdk/aws-iam:minimizePolicies', true);
  app.node.setContext('@aws-cdk/core:checkSecretUsage', true);
  app.node.setContext('@aws-cdk/core:target-partitions', ['aws']);
  // A stack cannot remove something another stack still uses.
  app.node.setContext('@aws-cdk/core:defaultCrossStackReferences', 'strong');

  const account = settings.accountId;
  new AccountStack(app, 'CloudQuezon-Account', {
    env: { account, region: edgeRegion },
    settings,
  });
  for (const name of stageNames) {
    const stage = createStage(name, settings);
    const ids = stackIds(name);
    const edge = new EdgeStack(app, ids.edge, {
      env: { account, region: edgeRegion },
      crossRegionReferences: true,
      stage,
    });
    const data = new DataStack(app, ids.data, { env: { account, region }, stage });
    const main = new AppStack(app, ids.app, {
      env: { account, region },
      crossRegionReferences: true,
      stage,
      edge,
      data,
    });
    main.addStackDependency(data);
    for (const stack of [edge, data, main]) {
      Tags.of(stack).add('project', 'cloud-quezon');
      Tags.of(stack).add('stage', name);
    }
  }
  return app;
}
