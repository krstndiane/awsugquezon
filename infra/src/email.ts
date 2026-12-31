import { type aws_route53 as route53, aws_route53, aws_ses as ses } from 'aws-cdk-lib';
import type { Construct } from 'constructs';
import type { Stage } from './config.ts';

export const emailEvents = [
  ses.EmailSendingEvent.BOUNCE,
  ses.EmailSendingEvent.COMPLAINT,
  ses.EmailSendingEvent.REJECT,
];

/** SES domain identity with DKIM, SPF and DMARC records, and counting of failed email. */
export function createEmail(
  scope: Construct,
  stage: Stage,
  zone: route53.IHostedZone,
): ses.ConfigurationSet {
  const configurationSet = new ses.ConfigurationSet(scope, 'Email', {
    configurationSetName: `cloud-quezon-${stage.name}`,
    // SES stops sending to addresses that bounced or complained.
    suppressionReasons: ses.SuppressionReasons.BOUNCES_AND_COMPLAINTS,
  });
  configurationSet.addEventDestination('Counts', {
    destination: ses.EventDestination.cloudWatchDimensions([
      {
        source: ses.CloudWatchDimensionSource.MESSAGE_TAG,
        name: 'ses:configuration-set',
        defaultValue: configurationSet.configurationSetName,
      },
    ]),
    events: emailEvents,
  });

  const returnPathDomain = `mail.${stage.domain}`;
  const identity = new ses.EmailIdentity(scope, 'EmailDomain', {
    identity: ses.Identity.domain(stage.domain),
    configurationSet,
    dkimSigning: true,
    mailFromDomain: returnPathDomain,
  });

  const record = (id: string, type: string, name: string, value: string) =>
    new aws_route53.CfnRecordSet(scope, id, {
      hostedZoneId: zone.hostedZoneId,
      type,
      name,
      resourceRecords: [value],
      ttl: '1800',
    });
  identity.dkimRecords.forEach(({ name, value }, index) => {
    record(`Dkim${index + 1}`, 'CNAME', name, value);
  });
  record(
    'ReturnPathMx',
    'MX',
    returnPathDomain,
    `10 feedback-smtp.${identity.stack.region}.amazonses.com`,
  );
  record('Spf', 'TXT', returnPathDomain, '"v=spf1 include:amazonses.com ~all"');
  // Starts without enforcement, so the group's own mailbox cannot lose email. The runbook says
  // when to change it to quarantine.
  record('Dmarc', 'TXT', `_dmarc.${stage.domain}`, '"v=DMARC1; p=none;"');
  return configurationSet;
}
