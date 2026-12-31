import { runInNewContext } from 'node:vm';
import { App, type cx_api as cxapi } from 'aws-cdk-lib';
import { Match, Template } from 'aws-cdk-lib/assertions';
import { beforeAll, describe, expect, test, vi } from 'vitest';
import { routes } from '@cloud-quezon/contract';
import { joinThrottle, routeThrottle } from './app-stack.ts';
import { buildApp } from './build-app.ts';
import { createStage, readSettings, stackIds, stageNames } from './config.ts';
import { viewerRequestCode, viewerResponseCode } from './edge-functions.ts';
import {
  findPermissionProblems,
  isCdkHelper,
  resolve,
  type ExpectedAccess,
  type Resource,
  type Resources,
} from './permission-check.ts';

type Json = Record<string, unknown>;

const testEnvironment = { PREVIEW_RECIPIENTS: 'tester@example.org, second+tag@example.org' };
const settings = readSettings(testEnvironment);

// Written by hand from the design, not taken from the implementation, so that a mistake there shows.
const expectedFunctions: ExpectedAccess['functions'] = {
  join: { table: 'readAndWrite', email: true, originSecret: true },
  confirm: { table: 'readAndWrite', email: true, originSecret: true },
  events: { table: 'read', email: false, originSecret: true },
  seat: { table: 'readAndWrite', email: true, originSecret: true },
  'admin-read': { table: 'read', email: false, originSecret: true },
  'admin-export': { table: 'readAndAudit', email: false, originSecret: true },
  'admin-delete': { table: 'readAndWrite', email: true, originSecret: true },
  cleanup: { table: 'readAndWrite', email: true, originSecret: false },
};
const expectedAccess: Record<
  'preview' | 'previewWithoutRecipients' | 'production',
  ExpectedAccess
> = {
  preview: {
    stage: 'preview',
    tableName: 'cloud-quezon-preview',
    domain: 'preview.example.org',
    mailFrom: 'hello@preview.example.org',
    recipients: ['tester@example.org', 'second+tag@example.org'],
    recipientIdentities: ['tester@example.org', 'second+tag@example.org'],
    functions: expectedFunctions,
  },
  previewWithoutRecipients: {
    stage: 'preview',
    tableName: 'cloud-quezon-preview',
    domain: 'preview.example.org',
    mailFrom: 'hello@preview.example.org',
    recipients: ['*@simulator.amazonses.com'],
    recipientIdentities: [],
    functions: expectedFunctions,
  },
  production: {
    stage: 'production',
    tableName: 'cloud-quezon-production',
    domain: 'example.org',
    mailFrom: 'hello@example.org',
    recipients: undefined,
    recipientIdentities: [],
    functions: expectedFunctions,
  },
};
const functionsWithFailureFilter = ['admin-delete', 'cleanup', 'confirm', 'join', 'seat'];

const entriesOf = (all: Resources, type: string) =>
  Object.entries(all).filter(([, { Type }]) => Type === type);
function functionIn(all: Resources, stage: string, name: string): [string, Resource] {
  const found = entriesOf(all, 'AWS::Lambda::Function').filter(
    ([, { Properties }]) => Properties.Description === `${stage}: ${name}`,
  );
  if (!found[0] || found.length !== 1) throw new Error(`${found.length} functions ${name}`);
  return found[0];
}

function expectSchedule(all: Resources, stage: string): void {
  const [cleanupId] = functionIn(all, stage, 'cleanup');
  const rules = entriesOf(all, 'AWS::Events::Rule');
  const found = rules.map(([, { Properties }]) => {
    const { Tags, ...rest } = resolve(Properties) as Json;
    expect(Tags).toBeDefined();
    return rest;
  });
  expect(found).toEqual([
    {
      Description: `${stage}: cleanup of old sign-ups and unfinished tickets`,
      ScheduleExpression: 'rate(10 minutes)',
      State: 'ENABLED',
      Targets: [
        { Arn: `<${cleanupId}.Arn>`, Id: 'Target0', RetryPolicy: { MaximumRetryAttempts: 0 } },
      ],
    },
  ]);
  const permissions = entriesOf(all, 'AWS::Lambda::Permission')
    .map(([, { Properties }]) => resolve(Properties) as Json)
    .filter(({ Principal }) => Principal === 'events.amazonaws.com');
  expect(permissions).toEqual([
    {
      Action: 'lambda:InvokeFunction',
      FunctionName: `<${cleanupId}.Arn>`,
      Principal: 'events.amazonaws.com',
      SourceArn: `<${rules[0]?.[0]}.Arn>`,
    },
  ]);
}

function expectFailureFilters(all: Resources, stage: string): void {
  const byLogGroup = (a: Json, b: Json) =>
    String(a.LogGroupName).localeCompare(String(b.LogGroupName));
  const wanted = functionsWithFailureFilter.map((name) => ({
    LogGroupName: (
      resolve(functionIn(all, stage, name)[1].Properties.LoggingConfig) as { LogGroup: string }
    ).LogGroup,
    FilterPattern: '"EMAIL_SEND_FAILED"',
    MetricTransformations: [
      {
        MetricNamespace: 'CloudQuezon',
        MetricName: `${stage}-EmailSendFailed`,
        MetricValue: '1',
      },
    ],
  }));
  expect(new Set(wanted.map(({ LogGroupName }) => LogGroupName)).size).toBe(5);
  const found = entriesOf(all, 'AWS::Logs::MetricFilter').map(
    ([, { Properties }]) => resolve(Properties) as Json,
  );
  expect(found.sort(byLogGroup)).toEqual(wanted.sort(byLogGroup));
}

/** Builds all stacks. `synth` covers bundling, so skipping it and stack traces saves time. */
const build = (env: Record<string, string>) =>
  buildApp(
    new App({
      analyticsReporting: false,
      treeMetadata: false,
      context: { 'aws:cdk:bundling-stacks': [], 'aws:cdk:disable-stack-trace': true },
    }),
    readSettings(env),
  ).synth();
const errorsOf = (stack: cxapi.CloudFormationStackArtifact) =>
  stack.messages
    .filter(({ level }) => String(level) === 'error')
    .map(({ entry }) => JSON.stringify(entry.data));

// Building takes seconds, and more on a busy computer.
vi.setConfig({ testTimeout: 60_000, hookTimeout: 180_000 });

// Built once and shared. Tests must not change it.
let assembly: ReturnType<typeof build>;
const templates = new Map<string, Template>();
const resourcesOf = (id: string) =>
  (assembly.getStackByName(id).template as { Resources: Resources }).Resources;
function template(id: string): Template {
  const known = templates.get(id);
  if (known) return known;
  const created = Template.fromJSON(assembly.getStackByName(id).template as Json);
  templates.set(id, created);
  return created;
}
const resources = (id: string, type?: string): [string, Resource][] =>
  Object.entries(resourcesOf(id)).filter(([, resource]) => !type || resource.Type === type);

beforeAll(() => {
  assembly = build(testEnvironment);
});

describe.each(stageNames)('%s', (name) => {
  const ids = stackIds(name);
  const isProduction = name === 'production';

  test('the site bucket is private and encrypted', () => {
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

  test('only a 404 has an error page, it stays a 404, and the API path has no other', () => {
    template(ids.app).hasResourceProperties('AWS::CloudFront::Distribution', {
      DistributionConfig: Match.objectLike({
        CustomErrorResponses: [
          { ErrorCode: 404, ResponseCode: 404, ResponsePagePath: '/404.html' },
        ],
      }),
    });
  });

  test('the origin secret is generated by AWS', () => {
    template(ids.app).hasResourceProperties('AWS::SecretsManager::Secret', {
      GenerateSecretString: Match.objectLike({ PasswordLength: 48 }),
    });
  });

  test('functions have the agreed runtime, settings and timeout', () => {
    const functions = resources(ids.app, 'AWS::Lambda::Function');
    const retrying = ['join', 'confirm', 'seat', 'admin-delete'];
    for (const functionName of Object.keys(expectedFunctions)) {
      const properties = functions.find(
        ([, { Properties }]) => Properties.Description === `${name}: ${functionName}`,
      )?.[1].Properties;
      expect(properties).toMatchObject({
        Runtime: 'nodejs26.x',
        Architectures: ['arm64'],
        Environment: { Variables: { TABLE_NAME: `cloud-quezon-${name}` } },
      });
      // They retry for up to 20 seconds. API Gateway gives up after 30.
      if (retrying.includes(functionName)) expect(properties?.Timeout).toBe(29);
    }
  });

  test('cleanup runs every 10 minutes and ends before the next run', () => {
    expectSchedule(resourcesOf(ids.app), name);
    const [config] = resources(ids.app, 'AWS::Lambda::EventInvokeConfig');
    const cleanup = resources(ids.app, 'AWS::Lambda::Function').find(
      ([, { Properties }]) => Properties.Description === `${name}: cleanup`,
    );
    expect(resolve(config?.[1].Properties.FunctionName)).toBe(`<${cleanup?.[0]}>`);
    expect(config?.[1].Properties.MaximumRetryAttempts).toBe(0);
    const latestEnd =
      Number(config?.[1].Properties.MaximumEventAgeInSeconds) +
      Number(cleanup?.[1].Properties.Timeout);
    expect(latestEnd).toBeLessThanOrEqual(600);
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
        ThrottlingRateLimit: routeThrottle.rateLimit,
        ThrottlingBurstLimit: routeThrottle.burstLimit,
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

  test('every permission, bucket grant and secret is exactly as intended', () => {
    expect(findPermissionProblems(resourcesOf(ids.app), expectedAccess[name])).toEqual([]);
  });

  test('logs have a retention period, except those of CDK helpers', () => {
    const groups = resources(ids.app, 'AWS::Logs::LogGroup');
    for (const [id, { Properties }] of groups) expect(Properties.RetentionInDays, id).toBe(30);
    const withoutLogGroup = Object.values(ids)
      .flatMap((id) => resources(id, 'AWS::Lambda::Function'))
      .filter(([, { Properties }]) => !Properties.LoggingConfig)
      .map(([id]) => id.replace(/CustomResourceProviderHandler.*/, ''))
      .sort();
    // CDK has no log setting for these. README.md says what they log.
    expect(withoutLogGroup).toEqual([
      'CustomCrossRegionExportReader',
      'CustomCrossRegionExportWriter',
      ...(isProduction ? [] : ['CustomS3AutoDeleteObjects']),
    ]);
    expect(withoutLogGroup.every(isCdkHelper)).toBe(true);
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
    expectFailureFilters(resourcesOf(ids.app), name);
    expect(alarms).toContainEqual(
      expect.objectContaining({
        Namespace: 'CloudQuezon',
        MetricName: `${name}-EmailSendFailed`,
        Statistic: 'Sum',
        Threshold: 1,
      }),
    );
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
  expect(assembly.getStackByName(data).terminationProtection).toBe(true);
});

test('no template of one stage mentions the other stage', () => {
  for (const [stage, other] of [
    ['preview', 'production'],
    ['production', 'preview'],
  ] as const) {
    for (const id of Object.values(stackIds(stage))) {
      const text = JSON.stringify(resourcesOf(id)).toLowerCase();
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
  const policies = resources('CloudQuezon-Account', 'AWS::IAM::Policy');
  expect(policies).toHaveLength(1);
  const role = (kind: string, target: string) =>
    `arn:aws:iam::ACCOUNT:role/cdk-hnb659fds-${kind}-role-ACCOUNT-${target}`;
  expect(resolve(policies[0]?.[1].Properties.PolicyDocument)).toEqual({
    Version: '2012-10-17',
    Statement: [
      {
        Effect: 'Allow',
        Action: 'sts:AssumeRole',
        // No lookup role: it can read the whole account.
        Resource: [
          role('deploy', 'ap-southeast-1'),
          role('deploy', 'us-east-1'),
          role('file-publishing', 'ap-southeast-1'),
          role('file-publishing', 'us-east-1'),
        ],
      },
    ],
  });
  account.resourceCountIs('AWS::IAM::User', 0);
  account.resourceCountIs('AWS::IAM::AccessKey', 0);
});

describe('settings', () => {
  test('placeholders cannot be deployed to a real account', () => {
    const real = build({ AWS_ACCOUNT_ID: '123456789012' });
    const errors = errorsOf(real.getStackByName(stackIds('production').app)).join('\n');
    for (const setting of ['SITE_DOMAIN', 'HOSTED_ZONE_ID', 'ALERT_EMAIL', 'SITE_DIST']) {
      expect(errors).toContain(`Set ${setting}`);
    }
  });

  test('synth without an account has no errors', () => {
    expect(assembly.stacks).toHaveLength(7);
    for (const stack of assembly.stacks) expect(errorsOf(stack), stack.id).toEqual([]);
  });

  test('CDK reads stacks with the deploy role instead of the account-wide lookup role', () => {
    for (const stack of assembly.stacks) {
      expect(stack.lookupRole?.arn, stack.id).toBe(stack.assumeRoleArn);
      expect(stack.assumeRoleArn).toContain('-deploy-role-');
    }
  });

  test('preview recipients must be plain addresses', () => {
    expect(settings.previewRecipients).toEqual(['tester@example.org', 'second+tag@example.org']);
    for (const value of ['*', '*@example.org', 'a@example.org b@example.org', '${aws:x}@a.org']) {
      expect(() => readSettings({ PREVIEW_RECIPIENTS: value }), value).toThrow();
    }
  });

  test('a separate account can trust one GitHub environment only', () => {
    expect(readSettings({}).deployEnvironments).toEqual(['preview', 'production']);
    expect(readSettings({ DEPLOY_ENVIRONMENTS: 'preview' }).deployEnvironments).toEqual([
      'preview',
    ]);
    expect(() => readSettings({ DEPLOY_ENVIRONMENTS: 'staging' })).toThrow();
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

describe('the checks themselves notice', () => {
  /** Changes a copy of the preview template and returns the problems found. */
  function problemsAfter(change: (copy: Resources) => void): string[] {
    const copy = structuredClone(resourcesOf(stackIds('preview').app));
    change(copy);
    return findPermissionProblems(copy, expectedAccess.preview);
  }
  const find = (copy: Resources, type: string, idStart = '') => {
    const found = Object.entries(copy).find(
      ([id, resource]) => resource.Type === type && id.startsWith(idStart),
    );
    if (!found) throw new Error(`No ${type} ${idStart}`);
    return found;
  };
  const statementsOf = (copy: Resources, type: string, idStart = '') =>
    (find(copy, type, idStart)[1].Properties.PolicyDocument as { Statement: Json[] }).Statement;
  const functionNamed = (copy: Resources, name: string) =>
    find(copy, 'AWS::Lambda::Function', name)[1].Properties;

  test('nothing in an unchanged template', () => {
    expect(problemsAfter(() => undefined)).toEqual([]);
  });

  test('a wildcard resource, also inside a list', () => {
    const problems = problemsAfter((copy) => {
      const email = statementsOf(copy, 'AWS::IAM::Policy', 'joinrole').find(
        ({ Action }) => Action === 'ses:SendEmail',
      );
      (email?.Resource as unknown[]).push({
        'Fn::Join': ['', ['arn:aws:ses:ap-southeast-1:', { Ref: 'AWS::AccountId' }, ':identity/*']],
      });
    });
    expect(problems.join()).toContain('join has');
  });

  test('a wildcard action', () => {
    const problems = problemsAfter((copy) => {
      statementsOf(copy, 'AWS::IAM::Policy', 'eventsrole').push({
        Effect: 'Allow',
        Action: 'dynamodb:*',
        Resource: '*',
      });
    });
    expect(problems.join()).toContain('events has');
  });

  test('a missing recipient condition', () => {
    const problems = problemsAfter((copy) => {
      for (const statement of statementsOf(copy, 'AWS::IAM::Policy', 'seatrole')) {
        if (statement.Action === 'ses:SendEmail') delete statement.Condition;
      }
    });
    expect(problems.join()).toContain('seat has');
  });

  test.each(['joinrole', 'adminexportrole', 'cleanuprole'])('a missing grant of %s', (role) => {
    const problems = problemsAfter((copy) => {
      statementsOf(copy, 'AWS::IAM::Policy', role).pop();
    });
    expect(problems.join()).toContain('lacks');
  });

  test('a managed policy on a function role', () => {
    const problems = problemsAfter((copy) => {
      find(copy, 'AWS::IAM::Role', 'eventsrole')[1].Properties.ManagedPolicyArns = [
        'arn:aws:iam::aws:policy/AdministratorAccess',
      ];
    });
    expect(problems.join()).toContain('extra policies');
  });

  test('a missing or foreign CloudFront grant on the bucket', () => {
    const isAllow = ({ Principal }: Json) => JSON.stringify(Principal).includes('cloudfront');
    const removed = problemsAfter((copy) => {
      const statements = statementsOf(copy, 'AWS::S3::BucketPolicy');
      statements.splice(statements.findIndex(isAllow), 1);
    });
    expect(removed.join()).toContain('The bucket policy lacks');
    const foreign = problemsAfter((copy) => {
      const grant = statementsOf(copy, 'AWS::S3::BucketPolicy').find(isAllow);
      if (grant) grant.Condition = { StringEquals: { 'AWS:SourceArn': 'arn:aws:cloudfront::1:x' } };
    });
    expect(foreign.join()).toContain('The bucket policy has');
  });

  test('a wrong secret in a function or in CloudFront', () => {
    const inFunction = problemsAfter((copy) => {
      const { Variables } = functionNamed(copy, 'seat').Environment as { Variables: Json };
      Variables.ORIGIN_VERIFY_SECRET = 'written-in-the-template';
    });
    expect(inFunction).toEqual(['seat has the wrong origin secret']);
    const inCloudFront = problemsAfter((copy) => {
      const config = find(copy, 'AWS::CloudFront::Distribution')[1].Properties
        .DistributionConfig as { Origins: { OriginCustomHeaders?: Json[] }[] };
      for (const { OriginCustomHeaders } of config.Origins) {
        for (const header of OriginCustomHeaders ?? []) header.HeaderValue = 'another-secret';
      }
    });
    expect(inCloudFront).toEqual(['CloudFront sends the wrong origin secret']);
  });

  test('more access than intended, for example writing by the event list', () => {
    const problems = problemsAfter((copy) => {
      const write = statementsOf(copy, 'AWS::IAM::Policy', 'joinrole').find(({ Action }) =>
        JSON.stringify(Action).includes('dynamodb:PutItem'),
      );
      if (write) statementsOf(copy, 'AWS::IAM::Policy', 'eventsrole').push(write);
    });
    expect(problems.join()).toContain('events has');
  });

  test('a schedule that starts another function', () => {
    const copy = structuredClone(resourcesOf(stackIds('preview').app));
    expectSchedule(copy, 'preview');
    const [eventsId] = functionIn(copy, 'preview', 'events');
    const [target] = find(copy, 'AWS::Events::Rule')[1].Properties.Targets as Json[];
    if (target) target.Arn = { 'Fn::GetAtt': [eventsId, 'Arn'] };
    expect(() => expectSchedule(copy, 'preview')).toThrow();
  });

  test.each([
    ['log group', { LogGroupName: { Ref: 'another' } }],
    ['pattern', { FilterPattern: '"OTHER"' }],
    ['metric', { MetricTransformations: [] }],
  ])('a failure filter with the wrong %s', (_, change) => {
    const copy = structuredClone(resourcesOf(stackIds('preview').app));
    expectFailureFilters(copy, 'preview');
    Object.assign(find(copy, 'AWS::Logs::MetricFilter')[1].Properties, change);
    expect(() => expectFailureFilters(copy, 'preview')).toThrow();
  });
});

describe('without preview recipients', () => {
  let all: Resources;
  beforeAll(() => {
    const stack = build({}).getStackByName(stackIds('preview').app);
    all = (stack.template as { Resources: Resources }).Resources;
  });

  test('preview can email only the SES mailbox simulator', () => {
    expect(findPermissionProblems(all, expectedAccess.previewWithoutRecipients)).toEqual([]);
    const conditions = entriesOf(all, 'AWS::IAM::Policy')
      .flatMap(
        ([, { Properties }]) => (Properties.PolicyDocument as { Statement: Json[] }).Statement,
      )
      .filter(({ Action }) => Action === 'ses:SendEmail')
      .map(({ Condition }) => Condition);
    expect(conditions).toHaveLength(5);
    for (const condition of conditions) {
      expect(condition).toEqual({
        StringEquals: { 'ses:FromAddress': 'hello@preview.example.org' },
        'ForAllValues:StringLike': { 'ses:Recipients': ['*@simulator.amazonses.com'] },
        Null: { 'ses:Recipients': 'false' },
      });
    }
  });

  test('a wider pattern or a missing Null condition is noticed', () => {
    for (const change of [
      { 'ForAllValues:StringLike': { 'ses:Recipients': ['*@*'] } },
      { Null: undefined },
    ]) {
      const copy = structuredClone(all);
      for (const [, { Properties }] of entriesOf(copy, 'AWS::IAM::Policy')) {
        for (const statement of (Properties.PolicyDocument as { Statement: Json[] }).Statement) {
          if (statement.Action === 'ses:SendEmail')
            Object.assign(statement.Condition as Json, change);
        }
      }
      expect(
        findPermissionProblems(copy, expectedAccess.previewWithoutRecipients).length,
      ).toBeGreaterThan(0);
    }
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
