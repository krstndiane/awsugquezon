import { Stack, type StackProps, aws_budgets as budgets, aws_iam as iam } from 'aws-cdk-lib';
import type { Construct } from 'constructs';
import { edgeRegion, region, type Settings } from './config.ts';
import { requireRealAlertEmail } from './guards.ts';

export const monthlyBudgetUsd = 10;

/** Once per AWS account: the budget alert and the role GitHub Actions uses to deploy. */
export class AccountStack extends Stack {
  constructor(scope: Construct, id: string, props: StackProps & { settings: Settings }) {
    super(scope, id, props);
    const { settings } = props;
    requireRealAlertEmail(this, settings);

    const subscribers = [{ subscriptionType: 'EMAIL', address: settings.alertEmail }];
    const alert = (notificationType: 'ACTUAL' | 'FORECASTED', threshold: number) => ({
      notification: {
        notificationType,
        comparisonOperator: 'GREATER_THAN',
        threshold,
        thresholdType: 'PERCENTAGE',
      },
      subscribers,
    });
    new budgets.CfnBudget(this, 'MonthlyBudget', {
      budget: {
        budgetName: 'cloud-quezon-monthly',
        budgetType: 'COST',
        timeUnit: 'MONTHLY',
        budgetLimit: { amount: monthlyBudgetUsd, unit: 'USD' },
      },
      notificationsWithSubscribers: [
        alert('ACTUAL', 50),
        alert('ACTUAL', 100),
        alert('FORECASTED', 100),
      ],
    });

    const github = new iam.OidcProviderNative(this, 'GitHub', {
      url: 'https://token.actions.githubusercontent.com',
      clientIds: ['sts.amazonaws.com'],
    });
    const claim = 'token.actions.githubusercontent.com';
    const role = new iam.Role(this, 'DeployRole', {
      roleName: 'cloud-quezon-github-deploy',
      description: 'GitHub Actions deployments that passed manual approval',
      assumedBy: new iam.OpenIdConnectPrincipal(github, {
        StringEquals: {
          [`${claim}:aud`]: 'sts.amazonaws.com',
          [`${claim}:sub`]: settings.deployEnvironments.map(
            (environment) => `${settings.githubSubjectPrefix}:environment:${environment}`,
          ),
        },
      }),
    });
    // The CDK bootstrap roles do the work, so this role needs nothing else. They are not limited to
    // one stage: see "Preview approval gives production power" in README.md.
    role.addToPrincipalPolicy(
      new iam.PolicyStatement({
        actions: ['sts:AssumeRole'],
        resources: [region, edgeRegion].flatMap((target) =>
          ['deploy', 'file-publishing'].map(
            (kind) =>
              `arn:${this.partition}:iam::${this.account}:role/cdk-hnb659fds-${kind}-role-${this.account}-${target}`,
          ),
        ),
      }),
    );
  }
}
