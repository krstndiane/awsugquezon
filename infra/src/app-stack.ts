import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import {
  Annotations,
  CfnOutput,
  Duration,
  Fn,
  RemovalPolicy,
  Size,
  Stack,
  type StackProps,
  aws_apigatewayv2 as apigw,
  aws_apigatewayv2_authorizers as authorizers,
  aws_apigatewayv2_integrations as integrations,
  aws_cloudfront as cloudfront,
  aws_cloudfront_origins as origins,
  aws_events as events,
  aws_events_targets as targets,
  type aws_lambda as lambda,
  aws_logs as logs,
  aws_route53 as route53,
  aws_route53_targets as route53Targets,
  aws_s3 as s3,
  aws_s3_deployment as s3deploy,
  aws_secretsmanager as secretsmanager,
} from 'aws-cdk-lib';
import type { Construct } from 'constructs';
import { routes } from '@cloud-quezon/contract';
import {
  apiFunctions,
  cleanupIntervalMinutes,
  createApiFunction,
  hasRealHandlers,
  type ApiFunctionName,
} from './api-functions.ts';
import { createAlarms } from './alarms.ts';
import { logRetentionDays, type Stage } from './config.ts';
import type { DataStack } from './data-stack.ts';
import { viewerRequestCode, viewerResponseCode } from './edge-functions.ts';
import type { EdgeStack } from './edge-stack.ts';
import { createEmail } from './email.ts';
import { requireRealAlertEmail, requireRealDomain } from './guards.ts';

const stubSite = fileURLToPath(new URL('../stubs/site', import.meta.url));

/**
 * Requests per second for each route, not for the whole API. API Gateway treats these as targets
 * and answers 429 beyond them. All 9 routes together could reach about 160 a second.
 */
export const routeThrottle = { rateLimit: 20, burstLimit: 40 };
/** Each accepted sign-up sends an email, so sign-up has a lower limit. */
export const joinThrottle = { rateLimit: 2, burstLimit: 20 };

interface AppStackProps extends StackProps {
  stage: Stage;
  edge: EdgeStack;
  data: DataStack;
}

/** The website, API, email and alarms of one stage. Holds nothing that cannot be rebuilt. */
export class AppStack extends Stack {
  constructor(scope: Construct, id: string, props: AppStackProps) {
    super(scope, id, props);
    const { stage, edge, data } = props;
    const { settings } = stage;
    requireRealDomain(this, settings);
    requireRealAlertEmail(this, settings);
    if (settings.accountId && !hasRealHandlers) {
      Annotations.of(this).addError(
        'services/api/src/handlers is missing; stubs cannot be deployed.',
      );
    }
    if (settings.accountId && !settings.siteDist) {
      Annotations.of(this).addError('Set SITE_DIST to the built website. scripts/deploy.ts does.');
    }

    const zone = route53.HostedZone.fromHostedZoneAttributes(this, 'Zone', {
      hostedZoneId: settings.hostedZoneId,
      zoneName: settings.siteDomain,
    });
    const configurationSet = createEmail(this, stage, zone);

    // To replace the secret, change this ID and deploy.
    const originSecret = new secretsmanager.Secret(this, 'OriginSecret1', {
      description: `${stage.name}: proves that an API request came through CloudFront`,
      generateSecretString: { passwordLength: 48, excludePunctuation: true },
      removalPolicy: RemovalPolicy.DESTROY,
    });
    // Written to templates as a reference that CloudFormation resolves, never as the value.
    const originSecretReference = originSecret.secretValue.unsafeUnwrap();

    const names = Object.keys(apiFunctions) as ApiFunctionName[];
    const functions = Object.fromEntries(
      names.map((name) => [
        name,
        createApiFunction(this, name, {
          stage,
          configurationSetName: configurationSet.configurationSetName,
          originSecret: originSecretReference,
        }),
      ]),
    ) as Record<ApiFunctionName, lambda.Function>;

    new events.Rule(this, 'CleanupSchedule', {
      description: `${stage.name}: cleanup of old sign-ups and unfinished tickets`,
      schedule: events.Schedule.rate(Duration.minutes(cleanupIntervalMinutes)),
      targets: [new targets.LambdaFunction(functions.cleanup, { retryAttempts: 0 })],
    });

    const api = this.createApi(stage, data, functions);
    const distribution = this.createSite(stage, edge, zone, api, originSecretReference);
    createAlarms(this, { stage, api, functions, configurationSet });

    new CfnOutput(this, 'SiteUrl', { value: stage.siteOrigin });
    new CfnOutput(this, 'DistributionId', { value: distribution.distributionId });
    new CfnOutput(this, 'ApiUrl', { value: api.apiEndpoint });
  }

  private createApi(
    stage: Stage,
    data: DataStack,
    functions: Record<ApiFunctionName, lambda.Function>,
  ): apigw.HttpApi {
    const api = new apigw.HttpApi(this, 'Api', {
      apiName: `cloud-quezon-${stage.name}`,
      createDefaultStage: false,
    });
    const organizer = new authorizers.HttpJwtAuthorizer(
      'Organizer',
      `https://cognito-idp.${this.region}.amazonaws.com/${data.userPool.userPoolId}`,
      { jwtAudience: [data.userPoolClient.userPoolClientId] },
    );

    const addedRoutes: apigw.HttpRoute[] = [];
    for (const [name, { routes: routeNames }] of Object.entries(apiFunctions)) {
      if (routeNames.length === 0) continue;
      const integration = new integrations.HttpLambdaIntegration(
        `${name}-integration`,
        functions[name as ApiFunctionName],
      );
      for (const routeName of routeNames) {
        const route = routes[routeName];
        const isOrganizerRoute = Array.isArray(route.access);
        addedRoutes.push(
          ...api.addRoutes({
            path: route.path,
            methods: [apigw.HttpMethod[route.method]],
            integration,
            // Only access tokens carry scopes, so this also refuses ID tokens.
            ...(isOrganizerRoute ? { authorizer: organizer, authorizationScopes: ['openid'] } : {}),
          }),
        );
      }
    }

    const accessLogs = new logs.LogGroup(this, 'ApiAccessLogs', {
      logGroupName: `/aws/vendedlogs/cloud-quezon-${stage.name}/api`,
      retention: logRetentionDays,
      removalPolicy: RemovalPolicy.DESTROY,
    });
    const httpStage = api.addStage('LiveStage', {
      stageName: '$default',
      autoDeploy: true,
      throttle: routeThrottle,
    });
    const cfnStage = httpStage.node.defaultChild as apigw.CfnStage;
    // No IP address, query string or user in the log.
    cfnStage.accessLogSettings = {
      destinationArn: accessLogs.logGroupArn,
      format: JSON.stringify({
        time: '$context.requestTime',
        requestId: '$context.requestId',
        route: '$context.routeKey',
        status: '$context.status',
        latencyMs: '$context.responseLatency',
        error: '$context.error.responseType',
      }),
    };
    const { method, path } = routes.joinMember;
    cfnStage.routeSettings = {
      [`${method} ${path}`]: {
        ThrottlingRateLimit: joinThrottle.rateLimit,
        ThrottlingBurstLimit: joinThrottle.burstLimit,
      },
    };
    // Route settings are rejected if the route does not exist yet.
    httpStage.node.addDependency(...addedRoutes);
    return api;
  }

  private createSite(
    stage: Stage,
    edge: EdgeStack,
    zone: route53.IHostedZone,
    api: apigw.HttpApi,
    originSecretReference: string,
  ): cloudfront.Distribution {
    const bucket = new s3.Bucket(this, 'Site', {
      blockPublicAccess: s3.BlockPublicAccess.BLOCK_ALL,
      objectOwnership: s3.ObjectOwnership.BUCKET_OWNER_ENFORCED,
      encryption: s3.BucketEncryption.S3_MANAGED,
      enforceSSL: true,
      // The files are rebuilt from Git, so the bucket is not a backup.
      removalPolicy: stage.isProduction ? RemovalPolicy.RETAIN : RemovalPolicy.DESTROY,
      autoDeleteObjects: !stage.isProduction,
    });

    const viewerFunction = (id: string, code: string) =>
      new cloudfront.Function(this, id, {
        code: cloudfront.FunctionCode.fromInline(code),
        runtime: cloudfront.FunctionRuntime.JS_2_0,
      });

    const distribution = new cloudfront.Distribution(this, 'Distribution', {
      comment: `AWS User Group Quezon ${stage.name}`,
      domainNames: [stage.domain],
      certificate: edge.certificate,
      webAclId: edge.webAclArn,
      minimumProtocolVersion: cloudfront.SecurityPolicyProtocol.TLS_V1_2_2021,
      defaultRootObject: 'index.html',
      httpVersion: cloudfront.HttpVersion.HTTP2_AND_3,
      defaultBehavior: {
        // Without permission to list, S3 answers 403 instead of 404 for a missing page.
        origin: origins.S3BucketOrigin.withOriginAccessControl(bucket, {
          originAccessLevels: [cloudfront.AccessLevel.READ, cloudfront.AccessLevel.LIST],
        }),
        viewerProtocolPolicy: cloudfront.ViewerProtocolPolicy.REDIRECT_TO_HTTPS,
        cachePolicy: cloudfront.CachePolicy.CACHING_OPTIMIZED,
        responseHeadersPolicy: cloudfront.ResponseHeadersPolicy.SECURITY_HEADERS,
        functionAssociations: [
          {
            eventType: cloudfront.FunctionEventType.VIEWER_REQUEST,
            function: viewerFunction('PageAddresses', viewerRequestCode),
          },
          {
            eventType: cloudfront.FunctionEventType.VIEWER_RESPONSE,
            function: viewerFunction('SecurityHeaders', viewerResponseCode(stage)),
          },
        ],
      },
      additionalBehaviors: {
        '/api/*': {
          origin: new origins.HttpOrigin(Fn.select(2, Fn.split('/', api.apiEndpoint)), {
            protocolPolicy: cloudfront.OriginProtocolPolicy.HTTPS_ONLY,
            originSslProtocols: [cloudfront.OriginSslPolicy.TLS_V1_2],
            customHeaders: { 'x-origin-verify': originSecretReference },
          }),
          viewerProtocolPolicy: cloudfront.ViewerProtocolPolicy.HTTPS_ONLY,
          allowedMethods: cloudfront.AllowedMethods.ALLOW_ALL,
          cachePolicy: cloudfront.CachePolicy.CACHING_DISABLED,
          originRequestPolicy: cloudfront.OriginRequestPolicy.ALL_VIEWER_EXCEPT_HOST_HEADER,
          responseHeadersPolicy: cloudfront.ResponseHeadersPolicy.SECURITY_HEADERS,
        },
      },
      // Applies to the API too, so 403 must never be replaced here.
      errorResponses: [{ httpStatus: 404, responseHttpStatus: 404, responsePagePath: '/404.html' }],
    });

    Annotations.of(distribution).acknowledgeWarning(
      '@aws-cdk/aws-cloudfront-origins:listBucketSecurityRisk',
      'defaultRootObject is set, and PageAddresses maps every folder address to a file.',
    );

    const target = route53.RecordTarget.fromAlias(
      new route53Targets.CloudFrontTarget(distribution),
    );
    new route53.ARecord(this, 'Ipv4', { zone, recordName: `${stage.domain}.`, target });
    new route53.AaaaRecord(this, 'Ipv6', { zone, recordName: `${stage.domain}.`, target });

    const { siteDist } = stage.settings;
    if (siteDist && !existsSync(`${siteDist}/index.html`)) {
      throw new Error(`SITE_DIST has no index.html: ${siteDist}`);
    }
    const shared = {
      sources: [s3deploy.Source.asset(siteDist ?? stubSite)],
      destinationBucket: bucket,
      memoryLimit: 512,
      ephemeralStorageSize: Size.mebibytes(512),
      logGroup: new logs.LogGroup(this, 'SiteUploadLogs', {
        retention: logRetentionDays,
        removalPolicy: RemovalPolicy.DESTROY,
      }),
    };
    // Files in _astro have a hash in their name. Older ones stay for people with an open page.
    const assets = new s3deploy.BucketDeployment(this, 'UploadAssets', {
      ...shared,
      exclude: ['*'],
      include: ['_astro/*'],
      prune: false,
      cacheControl: [s3deploy.CacheControl.fromString('public, max-age=31536000, immutable')],
    });
    // Checked with S3 on every visit, so a deployment needs no cache invalidation.
    const pages = new s3deploy.BucketDeployment(this, 'UploadPages', {
      ...shared,
      exclude: ['_astro/*'],
      cacheControl: [s3deploy.CacheControl.fromString('public, max-age=0, must-revalidate')],
    });
    pages.node.addDependency(assets);
    return distribution;
  }
}
