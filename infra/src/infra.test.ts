import { runInNewContext } from 'node:vm';
import { App, Stack } from 'aws-cdk-lib';
import { Annotations, Match, Template } from 'aws-cdk-lib/assertions';
import { beforeAll, describe, expect, test, vi } from 'vitest';
import { routes } from '@cloud-quezon/contract';
import { apiFunctions } from './api-functions.ts';
import { apiThrottle, joinThrottle } from './app-stack.ts';
import { buildApp, stackIds, stageNames } from './build-app.ts';
import { createStage, readSettings, type StageName } from './config.ts';
import { viewerRequestCode, viewerResponseCode } from './edge-functions.ts';

type Json = Record<string, unknown>;
interface Statement {
  Effect: string;
  Action: string | string[];
  Resource?: unknown;
  Condition?: Json;
}
interface Resource {
  Type: string;
  Properties: Json;
  DeletionPolicy?: string;
}

const settings = readSettings({});
// Bundling is tested by `synth`; skipping it here keeps the tests fast.
const build = (env: Record<string, string> = {}) =>
  buildApp(new App({ context: { 'aws:cdk:bundling-stacks': [] } }), readSettings(env));

const list = <T>(value: T | T[]): T[] => (Array.isArray(value) ? value : [value]);

// Building all stacks takes seconds, and more on a busy computer.
vi.setConfig({ testTimeout: 30_000 });

let app: App;
const templates: Partial<Record<string, Template>> = {};
function template(id: string): Template {
  const stack = app.node.findChild(id);
  return (templates[id] ??= Template.fromStack(stack as Parameters<typeof Template.fromStack>[0]));
}
const resources = (id: string, type?: string) =>
  Object.entries(template(id).toJSON().Resources as Record<string, Resource>).filter(
    ([, resource]) => !type || resource.Type === type,
  );
/** The role policy statements of one API function. */
function statements(stage: StageName, name: string): Statement[] {
  const prefix = `${name.replace('-', '')}role`;
  return resources(stackIds(stage).app, 'AWS::IAM::Policy')
    .filter(([id]) => id.startsWith(prefix))
    .flatMap(
      ([, { Properties }]) => (Properties.PolicyDocument as { Statement: Statement[] }).Statement,
    );
}

beforeAll(() => {
  app = build();
}, 60_000);

describe.each(stageNames)('%s', (name) => {
  const ids = stackIds(name);
  const isProduction = name === 'production';

  test('the site bucket is private, encrypted and readable only by this distribution', () => {
    const buckets = resources(ids.app, 'AWS::S3::Bucket');
    expect(buckets).toHaveLength(1);
    template(ids.app).hasResourceProperties('AWS::S3::Bucket', {
      PublicAccessBlockConfiguration: {
        BlockPublicAcls: true,
        BlockPublicPolicy: true,
        IgnorePublicAcls: true,
        RestrictPublicBuckets: true,
      },
      OwnershipControls: { Rules: [{ ObjectOwnership: 'BucketOwnerEnforced' }] },
      BucketEncryption: {
        ServerSideEncryptionConfiguration: [
          { ServerSideEncryptionByDefault: { SSEAlgorithm: 'AES256' } },
        ],
      },
    });
    const [policy] = resources(ids.app, 'AWS::S3::BucketPolicy');
    const document = policy?.[1].Properties.PolicyDocument as { Statement: (Statement & Json)[] };
    for (const statement of document.Statement.filter(({ Effect }) => Effect === 'Allow')) {
      const principal = JSON.stringify(statement.Principal);
      if (principal.includes('cloudfront.amazonaws.com')) {
        expect(JSON.stringify(statement.Condition)).toContain('AWS:SourceArn');
        expect(list(statement.Action).sort()).toEqual(['s3:GetObject', 's3:ListBucket']);
      } else {
        // Preview only: CDK's helper that empties the bucket before deleting it.
        expect(isProduction).toBe(false);
        expect(principal).toContain('CustomS3AutoDeleteObjects');
      }
    }
    template(ids.app).hasResourceProperties('AWS::S3::BucketPolicy', {
      PolicyDocument: {
        Statement: Match.arrayWith([
          Match.objectLike({
            Effect: 'Deny',
            Condition: { Bool: { 'aws:SecureTransport': 'false' } },
          }),
        ]),
      },
    });
  });

  test('the table is encrypted, recoverable and has the agreed keys', () => {
    template(ids.data).hasResourceProperties('AWS::DynamoDB::GlobalTable', {
      TableName: `cloud-quezon-${name}`,
      BillingMode: 'PAY_PER_REQUEST',
      KeySchema: [
        { AttributeName: 'PK', KeyType: 'HASH' },
        { AttributeName: 'SK', KeyType: 'RANGE' },
      ],
      GlobalSecondaryIndexes: [
        Match.objectLike({ IndexName: 'GSI1', Projection: { ProjectionType: 'ALL' } }),
      ],
      TimeToLiveSpecification: { AttributeName: 'expiresAt', Enabled: true },
      SSESpecification: { SSEEnabled: true, SSEType: 'KMS' },
      Replicas: [
        Match.objectLike({
          DeletionProtectionEnabled: isProduction,
          PointInTimeRecoverySpecification: {
            PointInTimeRecoveryEnabled: true,
            RecoveryPeriodInDays: 35,
          },
        }),
      ],
    });
  });

  test('organizers need an authenticator app and cannot sign themselves up', () => {
    template(ids.data).hasResourceProperties('AWS::Cognito::UserPool', {
      MfaConfiguration: 'ON',
      EnabledMfas: ['SOFTWARE_TOKEN_MFA'],
      AdminCreateUserConfig: { AllowAdminCreateUserOnly: true },
      DeletionProtection: isProduction ? 'ACTIVE' : 'INACTIVE',
    });
    const groups = resources(ids.data, 'AWS::Cognito::UserPoolGroup');
    expect(groups.map(([, { Properties }]) => Properties.GroupName).sort()).toEqual([
      'lead',
      'organizer',
      'technical',
    ]);
    const { siteOrigin } = createStage(name, settings);
    template(ids.data).hasResourceProperties('AWS::Cognito::UserPoolClient', {
      GenerateSecret: false,
      AllowedOAuthFlows: ['code'],
      CallbackURLs: [`${siteOrigin}/admin`],
      LogoutURLs: [`${siteOrigin}/admin`],
    });
  });

  test('CloudFront stays inside the Free plan limits', () => {
    const [entry] = resources(ids.app, 'AWS::CloudFront::Distribution');
    const config = entry?.[1].Properties.DistributionConfig as Json;
    expect(1 + (config.CacheBehaviors as unknown[]).length).toBeLessThanOrEqual(5);
    expect(config.WebACLId).toBeDefined();
    for (const type of [
      'AWS::CloudFront::CachePolicy',
      'AWS::CloudFront::OriginRequestPolicy',
      'AWS::CloudFront::ResponseHeadersPolicy',
      'AWS::CloudFront::ContinuousDeploymentPolicy',
      'AWS::CloudFront::KeyValueStore',
      'AWS::CloudFront::RealtimeLogConfig',
    ]) {
      template(ids.app).resourceCountIs(type, 0);
    }
    expect(config.Logging).toBeUndefined();
    expect(JSON.stringify(config)).not.toContain('ForwardedValues');

    const [acl] = resources(ids.edge, 'AWS::WAFv2::WebACL');
    const rules = acl?.[1].Properties.Rules as Json[];
    expect(rules.length).toBeLessThanOrEqual(5);
    expect(rules.filter((rule) => 'RateBasedStatement' in (rule.Statement as Json))).toHaveLength(
      1,
    );
    const text = JSON.stringify(acl);
    for (const feature of [
      'CustomResponse',
      'Captcha',
      'Challenge',
      'RegexMatch',
      'SingleHeader',
    ]) {
      expect(text).not.toContain(feature);
    }
  });

  test('only a 404 has an error page, and it stays a 404', () => {
    template(ids.app).hasResourceProperties('AWS::CloudFront::Distribution', {
      DistributionConfig: Match.objectLike({
        CustomErrorResponses: [
          { ErrorCode: 404, ResponseCode: 404, ResponsePagePath: '/404.html' },
        ],
      }),
    });
  });

  test('the origin secret is generated and appears only as a reference', () => {
    template(ids.app).hasResourceProperties('AWS::SecretsManager::Secret', {
      GenerateSecretString: Match.objectLike({ PasswordLength: 48 }),
    });
    const [entry] = resources(ids.app, 'AWS::CloudFront::Distribution');
    const { Origins } = entry?.[1].Properties.DistributionConfig as { Origins: Json[] };
    const headers = Origins.flatMap((origin) => (origin.OriginCustomHeaders ?? []) as Json[]);
    expect(headers).toHaveLength(1);
    expect(headers[0]?.HeaderName).toBe('x-origin-verify');
    expect(JSON.stringify(headers[0]?.HeaderValue)).toContain('{{resolve:secretsmanager:');
  });

  test('every HTTP function gets the origin secret, and cleanup does not', () => {
    const functions = resources(ids.app, 'AWS::Lambda::Function');
    for (const [functionName, { routes: routeNames }] of Object.entries(apiFunctions)) {
      const found = functions.find(
        ([, { Properties }]) => Properties.Description === `${name}: ${functionName}`,
      );
      expect(found?.[1].Properties).toMatchObject({
        Runtime: 'nodejs26.x',
        Architectures: ['arm64'],
      });
      const { Variables } = found?.[1].Properties.Environment as { Variables: Json };
      expect(Variables.TABLE_NAME).toBe(`cloud-quezon-${name}`);
      expect('ORIGIN_VERIFY_SECRET' in Variables).toBe(routeNames.length > 0);
    }
  });

  test('the API has every contract route, and organizer routes need an access token', () => {
    const deployed = resources(ids.app, 'AWS::ApiGatewayV2::Route').map(
      ([, { Properties }]) => Properties,
    );
    expect(deployed).toHaveLength(Object.keys(routes).length);
    for (const { method, path, access } of Object.values(routes)) {
      const route = deployed.find(({ RouteKey }) => RouteKey === `${method} ${path}`);
      expect(route, `${method} ${path}`).toBeDefined();
      if (Array.isArray(access)) {
        expect(route).toMatchObject({ AuthorizationType: 'JWT', AuthorizationScopes: ['openid'] });
      } else {
        expect(route?.AuthorizerId).toBeUndefined();
      }
    }
    template(ids.app).hasResourceProperties('AWS::ApiGatewayV2::Stage', {
      DefaultRouteSettings: {
        ThrottlingRateLimit: apiThrottle.rateLimit,
        ThrottlingBurstLimit: apiThrottle.burstLimit,
      },
      RouteSettings: {
        'POST /api/members': {
          ThrottlingRateLimit: joinThrottle.rateLimit,
          ThrottlingBurstLimit: joinThrottle.burstLimit,
        },
      },
    });
  });

  test('access logs leave out addresses, queries and identities', () => {
    const [stage] = resources(ids.app, 'AWS::ApiGatewayV2::Stage');
    const { Format } = stage?.[1].Properties.AccessLogSettings as { Format: string };
    expect(Format).not.toMatch(/sourceIp|querystring|authorizer|userAgent|path"/i);
  });

  test('API functions have no wildcard permissions and no table scan', () => {
    for (const functionName of Object.keys(apiFunctions)) {
      const found = statements(name, functionName);
      expect(found.length, functionName).toBeGreaterThan(0);
      for (const { Action, Resource: target } of found) {
        for (const action of list(Action)) expect(action).not.toContain('*');
        expect(list(Action)).not.toContain('dynamodb:Scan');
        expect(target).not.toBe('*');
      }
    }
    // The AWS managed policies cover far more than one function needs.
    for (const [id, { Properties }] of resources(ids.app, 'AWS::IAM::Role')) {
      const isCdkHelper = id.startsWith('Custom');
      if (!isCdkHelper) expect(Properties.ManagedPolicyArns, id).toBeUndefined();
    }
  });

  test('each function can only do its own job', () => {
    const actions = (functionName: string) =>
      statements(name, functionName).flatMap(({ Action }) => list(Action));
    const writes = /^dynamodb:(Put|Update|Delete|BatchWrite)/;
    for (const reader of ['events', 'admin-read']) {
      expect(actions(reader).filter((action) => writes.test(action))).toEqual([]);
    }
    const exportWrites = statements(name, 'admin-export').filter(({ Action }) =>
      list(Action).some((action) => writes.test(action)),
    );
    expect(exportWrites).toEqual([
      expect.objectContaining({
        Action: 'dynamodb:PutItem',
        Condition: { 'ForAllValues:StringLike': { 'dynamodb:LeadingKeys': ['AUDIT#*'] } },
      }),
    ]);
    const { mailFrom } = createStage(name, settings);
    for (const [functionName, { sendsEmail }] of Object.entries(apiFunctions)) {
      const email = statements(name, functionName).filter(({ Action }) =>
        list(Action).some((action) => action.startsWith('ses:')),
      );
      expect(email, functionName).toHaveLength(sendsEmail ? 1 : 0);
      if (sendsEmail) {
        expect(email[0]?.Condition).toEqual({ StringEquals: { 'ses:FromAddress': mailFrom } });
      }
    }
  });

  test('every log group has a retention period', () => {
    const groups = resources(ids.app, 'AWS::Logs::LogGroup');
    expect(groups.length).toBeGreaterThanOrEqual(Object.keys(apiFunctions).length + 1);
    for (const [id, { Properties }] of groups) expect(Properties.RetentionInDays, id).toBe(30);
  });

  test('email has DKIM, SPF and DMARC records and stops after bounces and complaints', () => {
    const { domain } = createStage(name, settings);
    const records = resources(ids.app, 'AWS::Route53::RecordSet').map(
      ([, { Properties }]) => Properties,
    );
    expect(records.filter(({ Type }) => Type === 'CNAME')).toHaveLength(3);
    expect(records).toContainEqual(expect.objectContaining({ Type: 'MX', Name: `mail.${domain}` }));
    expect(records).toContainEqual(
      expect.objectContaining({
        Name: `mail.${domain}`,
        ResourceRecords: ['"v=spf1 include:amazonses.com ~all"'],
      }),
    );
    expect(records).toContainEqual(
      expect.objectContaining({
        Name: `_dmarc.${domain}`,
        ResourceRecords: [expect.stringContaining('v=DMARC1')],
      }),
    );
    template(ids.app).hasResourceProperties('AWS::SES::ConfigurationSet', {
      SuppressionOptions: { SuppressedReasons: ['BOUNCE', 'COMPLAINT'] },
    });
  });

  test('alarms cover errors and failed email, and can reach the topic', () => {
    const alarms = resources(ids.app, 'AWS::CloudWatch::Alarm').map(
      ([, { Properties }]) => Properties,
    );
    const metrics = alarms.map(({ MetricName }) => MetricName);
    expect(metrics).toEqual(
      expect.arrayContaining(['5xx', 'Errors', `${name}-EmailSendFailed`, 'Bounce', 'Complaint']),
    );
    expect(metrics.includes('Reputation.BounceRate')).toBe(isProduction);
    for (const { AlarmActions } of alarms) expect(AlarmActions).toHaveLength(1);
    expect(resources(ids.app, 'AWS::Logs::MetricFilter')).toHaveLength(4);
    template(ids.app).hasResourceProperties('AWS::SNS::TopicPolicy', {
      PolicyDocument: {
        Statement: Match.arrayWith([
          Match.objectLike({
            Effect: 'Allow',
            Action: 'sns:Publish',
            Principal: { Service: 'cloudwatch.amazonaws.com' },
          }),
        ]),
      },
    });
  });
});

test('production data survives deletion of its stack', () => {
  const { data } = stackIds('production');
  const kept = resources(data).filter(([, { Type }]) =>
    ['AWS::DynamoDB::GlobalTable', 'AWS::Cognito::UserPool'].includes(Type),
  );
  expect(kept).toHaveLength(2);
  for (const [, { DeletionPolicy }] of kept) expect(DeletionPolicy).toBe('Retain');
  const manifest = app.synth();
  expect(manifest.getStackByName(data).terminationProtection).toBe(true);
});

test('no template of one stage mentions the other stage', () => {
  for (const [stage, other] of [
    ['preview', 'production'],
    ['production', 'preview'],
  ] as const) {
    for (const id of Object.values(stackIds(stage))) {
      const text = JSON.stringify(template(id).toJSON()).toLowerCase();
      expect(text, id).not.toContain(`cloud-quezon-${other}`);
      expect(text, id).not.toContain(`cloudquezon-${other}`);
    }
  }
});

test('the budget alert is 10 US dollars a month', () => {
  template('CloudQuezon-Account').hasResourceProperties('AWS::Budgets::Budget', {
    Budget: { TimeUnit: 'MONTHLY', BudgetLimit: { Amount: 10, Unit: 'USD' } },
  });
});

test('only approved GitHub deployments of this repository can use the deploy role', () => {
  const account = template('CloudQuezon-Account');
  account.hasResourceProperties('AWS::IAM::Role', {
    AssumeRolePolicyDocument: {
      Statement: [
        Match.objectLike({
          Action: 'sts:AssumeRoleWithWebIdentity',
          Condition: {
            StringEquals: {
              'token.actions.githubusercontent.com:aud': 'sts.amazonaws.com',
              'token.actions.githubusercontent.com:sub': [
                'repo:krstndiane@248469060/awsugquezon@1518858206:environment:preview',
                'repo:krstndiane@248469060/awsugquezon@1518858206:environment:production',
              ],
            },
          },
        }),
      ],
    },
  });
  account.hasResourceProperties('AWS::IAM::Policy', {
    PolicyDocument: { Statement: [Match.objectLike({ Action: 'sts:AssumeRole' })] },
  });
  account.resourceCountIs('AWS::IAM::User', 0);
  account.resourceCountIs('AWS::IAM::AccessKey', 0);
});

describe('settings', () => {
  test('placeholders cannot be deployed to a real account', () => {
    const real = build({ AWS_ACCOUNT_ID: '123456789012' });
    const { app: id } = stackIds('production');
    const stack = real.node.findChild(id) as Parameters<typeof Annotations.fromStack>[0];
    for (const setting of ['SITE_DOMAIN', 'HOSTED_ZONE_ID', 'ALERT_EMAIL', 'SITE_DIST']) {
      Annotations.fromStack(stack).hasError(`/${id}`, Match.stringLikeRegexp(`Set ${setting}`));
    }
  });

  test('synth without an account has no errors', () => {
    const stacks = app.node.children.filter((child) => Stack.isStack(child));
    expect(stacks).toHaveLength(7);
    for (const stack of stacks) {
      expect(Annotations.fromStack(stack).findError('*', Match.anyValue())).toEqual([]);
    }
  });

  test('a restored table changes production only', () => {
    const restored = readSettings({ PRODUCTION_TABLE_NAME: 'cloud-quezon-production-restored' });
    expect(createStage('production', restored).tableName).toBe('cloud-quezon-production-restored');
    expect(createStage('preview', restored).tableName).toBe('cloud-quezon-preview');
    expect(() => readSettings({ PRODUCTION_TABLE_NAME: 'cloud-quezon-preview' })).toThrow();
  });

  test('rejects a sender at another domain', () => {
    expect(() =>
      readSettings({ SITE_DOMAIN: 'example.net', MAIL_FROM: 'a@example.org' }),
    ).toThrow();
  });
});

describe('CloudFront Functions', () => {
  const invoke = (code: string, event: unknown): unknown =>
    runInNewContext(`${code}; handler(event)`, { event });

  test.each([
    ['/', '/index.html'],
    ['/about', '/about/index.html'],
    ['/about/', '/about/index.html'],
    ['/events/kickoff-2027', '/events/kickoff-2027/index.html'],
    ['/_astro/page.abc123.css', '/_astro/page.abc123.css'],
    ['/404.html', '/404.html'],
  ])('%s is served from %s', (uri, file) => {
    expect(invoke(viewerRequestCode, { request: { uri } })).toMatchObject({ uri: file });
  });

  test.each(stageNames)('%s adds the content security policy', (name) => {
    const stage = createStage(name, settings);
    const response = invoke(viewerResponseCode(stage), { response: { headers: {} } }) as {
      headers: Record<string, { value: string }>;
    };
    const policy = response.headers['content-security-policy']?.value;
    expect(policy).toContain("script-src 'self';");
    expect(policy).toContain(`connect-src 'self' ${stage.signInOrigin};`);
    expect(policy).not.toContain('unsafe');
    expect('x-robots-tag' in response.headers).toBe(name === 'preview');
  });
});
