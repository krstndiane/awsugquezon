import {
  Stack,
  type StackProps,
  aws_certificatemanager as acm,
  aws_route53 as route53,
  aws_wafv2 as wafv2,
} from 'aws-cdk-lib';
import type { Construct } from 'constructs';
import type { Stage } from './config.ts';
import { requireRealDomain } from './guards.ts';

/**
 * API requests allowed from one IP address in 5 minutes. A school or mobile network can put many
 * people behind one address. A visitor makes about 8 API requests to join, confirm and see a
 * seat, so this leaves room for about 120 people doing all of it in the same 5 minutes.
 */
export const apiRequestsPerIp = 1000;

/** The parts of CloudFront that must be in us-east-1: the certificate and the firewall. */
export class EdgeStack extends Stack {
  readonly certificate: acm.ICertificate;
  readonly webAclArn: string;

  constructor(scope: Construct, id: string, props: StackProps & { stage: Stage }) {
    super(scope, id, props);
    const { stage } = props;
    requireRealDomain(this, stage.settings);

    const zone = route53.HostedZone.fromHostedZoneAttributes(this, 'Zone', {
      hostedZoneId: stage.settings.hostedZoneId,
      zoneName: stage.settings.siteDomain,
    });
    this.certificate = new acm.Certificate(this, 'Certificate', {
      domainName: stage.domain,
      validation: acm.CertificateValidation.fromDns(zone),
    });

    const visibility = (metricName: string) => ({
      cloudWatchMetricsEnabled: true,
      metricName,
      sampledRequestsEnabled: false,
    });
    const managedRules = (name: string, priority: number) => ({
      name,
      priority,
      overrideAction: { none: {} },
      statement: { managedRuleGroupStatement: { vendorName: 'AWS', name } },
      visibilityConfig: visibility(name),
    });
    // The CloudFront Free plan allows 5 rules and no custom responses, so blocks answer 403.
    const webAcl = new wafv2.CfnWebACL(this, 'WebAcl', {
      scope: 'CLOUDFRONT',
      defaultAction: { allow: {} },
      visibilityConfig: visibility(`cloud-quezon-${stage.name}`),
      rules: [
        {
          name: 'ApiRateLimit',
          priority: 0,
          action: { block: {} },
          statement: {
            rateBasedStatement: {
              aggregateKeyType: 'IP',
              limit: apiRequestsPerIp,
              evaluationWindowSec: 300,
              scopeDownStatement: {
                byteMatchStatement: {
                  fieldToMatch: { uriPath: {} },
                  positionalConstraint: 'STARTS_WITH',
                  searchString: '/api/',
                  textTransformations: [
                    { priority: 0, type: 'URL_DECODE' },
                    { priority: 1, type: 'NORMALIZE_PATH' },
                  ],
                },
              },
            },
          },
          visibilityConfig: visibility('ApiRateLimit'),
        },
        managedRules('AWSManagedRulesAmazonIpReputationList', 1),
        managedRules('AWSManagedRulesCommonRuleSet', 2),
        managedRules('AWSManagedRulesKnownBadInputsRuleSet', 3),
      ],
    });
    this.webAclArn = webAcl.attrArn;
  }
}
