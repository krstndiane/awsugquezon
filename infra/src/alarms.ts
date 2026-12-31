import {
  Duration,
  Stack,
  type aws_apigatewayv2 as apigw,
  aws_cloudwatch as cloudwatch,
  aws_cloudwatch_actions as actions,
  aws_iam as iam,
  type aws_lambda as lambda,
  aws_logs as logs,
  type aws_ses as ses,
  aws_sns as sns,
  aws_sns_subscriptions as subscriptions,
} from 'aws-cdk-lib';
import type { Construct } from 'constructs';
import { apiFunctions, type ApiFunctionName } from './api-functions.ts';
import type { Stage } from './config.ts';

/** The API logs this word when an email could not be handed to SES. See docs/INTERFACES.md. */
export const emailFailureWord = 'EMAIL_SEND_FAILED';

interface AlarmProps {
  stage: Stage;
  api: apigw.HttpApi;
  functions: Record<ApiFunctionName, lambda.Function>;
  configurationSet: ses.ConfigurationSet;
}

export function createAlarms(scope: Construct, props: AlarmProps): void {
  const { stage, api, functions, configurationSet } = props;
  const stack = Stack.of(scope);
  const topic = new sns.Topic(scope, 'Alerts', {
    displayName: `Quezon site ${stage.name}`,
    enforceSSL: true,
  });
  // Enforcing SSL replaces the default topic policy, so alarms need explicit permission.
  topic.addToResourcePolicy(
    new iam.PolicyStatement({
      principals: [new iam.ServicePrincipal('cloudwatch.amazonaws.com')],
      actions: ['sns:Publish'],
      resources: [topic.topicArn],
      conditions: { StringEquals: { 'aws:SourceAccount': stack.account } },
    }),
  );
  topic.addSubscription(new subscriptions.EmailSubscription(stage.settings.alertEmail));

  const alarm = (
    id: string,
    alarmDescription: string,
    metric: cloudwatch.IMetric,
    threshold = 1,
  ) => {
    new cloudwatch.Alarm(scope, id, {
      alarmName: `cloud-quezon-${stage.name}-${id}`,
      alarmDescription,
      metric,
      threshold,
      evaluationPeriods: 1,
      comparisonOperator: cloudwatch.ComparisonOperator.GREATER_THAN_OR_EQUAL_TO_THRESHOLD,
      treatMissingData: cloudwatch.TreatMissingData.NOT_BREACHING,
    }).addAlarmAction(new actions.SnsAction(topic));
  };

  // Counts every 5xx answer: handler errors, crashes, timeouts and Lambda throttling.
  alarm(
    'ApiErrors',
    'The API answered with a server error at least 3 times in 5 minutes.',
    api.metricServerError({ period: Duration.minutes(5), statistic: 'Sum' }),
    3,
  );
  alarm(
    'CleanupErrors',
    'Cleanup of old sign-ups and unfinished tickets failed in the last hour.',
    functions.cleanup.metricErrors({ period: Duration.hours(1), statistic: 'Sum' }),
  );

  const failedEmail = new cloudwatch.Metric({
    namespace: 'CloudQuezon',
    metricName: `${stage.name}-EmailSendFailed`,
    period: Duration.minutes(5),
    statistic: 'Sum',
  });
  for (const [name, definition] of Object.entries(apiFunctions)) {
    if (!definition.sendsEmail) continue;
    new logs.MetricFilter(scope, `${name}-email-failures`, {
      logGroup: functions[name as ApiFunctionName].logGroup,
      filterPattern: logs.FilterPattern.literal(`"${emailFailureWord}"`),
      metricNamespace: failedEmail.namespace,
      metricName: failedEmail.metricName,
      metricValue: '1',
    });
  }
  alarm('EmailSendFailed', 'The API could not send an email.', failedEmail);

  const sesCount = (metricName: string) =>
    new cloudwatch.Metric({
      namespace: 'AWS/SES',
      metricName,
      dimensionsMap: { 'ses:configuration-set': configurationSet.configurationSetName },
      period: Duration.days(1),
      statistic: 'Sum',
    });
  alarm('EmailBounces', 'At least 5 emails bounced in a day.', sesCount('Bounce'), 5);
  alarm('EmailComplaints', 'Someone marked an email as spam.', sesCount('Complaint'));
  alarm('EmailRejects', 'SES refused to send an email.', sesCount('Reject'));

  // These two cover the whole AWS account, so only one stage watches them. The limits are the
  // rates SES recommends staying below: 2% bounces and 0.1% complaints.
  if (stage.isProduction) {
    const reputation = (metricName: string) =>
      new cloudwatch.Metric({
        namespace: 'AWS/SES',
        metricName,
        period: Duration.hours(1),
        statistic: 'Maximum',
      });
    alarm(
      'EmailBounceRate',
      'The bounce rate is above the 2% that SES recommends.',
      reputation('Reputation.BounceRate'),
      0.02,
    );
    alarm(
      'EmailComplaintRate',
      'The complaint rate is above the 0.1% that SES recommends.',
      reputation('Reputation.ComplaintRate'),
      0.001,
    );
  }
}
