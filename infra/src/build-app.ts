import { type App, DefaultStackSynthesizer, Tags } from 'aws-cdk-lib';
import { AccountStack } from './account-stack.ts';
import { AppStack } from './app-stack.ts';
import { createStage, edgeRegion, region, stackIds, stageNames, type Settings } from './config.ts';
import { DataStack } from './data-stack.ts';
import { EdgeStack } from './edge-stack.ts';

export function buildApp(app: App, settings: Settings): App {
  // One policy statement per permission, and a synth error if a secret would be written as text.
  app.node.setContext('@aws-cdk/aws-iam:minimizePolicies', true);
  app.node.setContext('@aws-cdk/core:checkSecretUsage', true);
  app.node.setContext('@aws-cdk/core:target-partitions', ['aws']);
  // A stack cannot remove something another stack still uses.
  app.node.setContext('@aws-cdk/core:defaultCrossStackReferences', 'strong');

  // `cdk diff` normally reads stacks through a role that can read the whole account. The deploy role
  // can read stacks too, so GitHub does not need the wider one.
  const synthesizer = () =>
    new DefaultStackSynthesizer({
      lookupRoleArn: DefaultStackSynthesizer.DEFAULT_DEPLOY_ROLE_ARN,
    });

  const account = settings.accountId;
  new AccountStack(app, 'CloudQuezon-Account', {
    env: { account, region: edgeRegion },
    synthesizer: synthesizer(),
    settings,
  });
  for (const name of stageNames) {
    const stage = createStage(name, settings);
    const ids = stackIds(name);
    const edge = new EdgeStack(app, ids.edge, {
      env: { account, region: edgeRegion },
      synthesizer: synthesizer(),
      crossRegionReferences: true,
      stage,
    });
    const data = new DataStack(app, ids.data, {
      env: { account, region },
      synthesizer: synthesizer(),
      stage,
    });
    const main = new AppStack(app, ids.app, {
      env: { account, region },
      synthesizer: synthesizer(),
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
