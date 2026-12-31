import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import {
  Duration,
  RemovalPolicy,
  Stack,
  aws_iam as iam,
  aws_lambda as lambda,
  aws_lambda_nodejs as nodejs,
  aws_logs as logs,
} from 'aws-cdk-lib';
import type { Construct } from 'constructs';
import type { RouteName } from '@cloud-quezon/contract';
import { logRetentionDays, type Stage } from './config.ts';

const repositoryRoot = fileURLToPath(new URL('../../', import.meta.url));
const realHandlers = `${repositoryRoot}services/api/src/handlers`;

/** False only until the API task is merged. After that, a missing handler fails synth. */
export const hasRealHandlers = existsSync(realHandlers);
const handlers = hasRealHandlers ? realHandlers : `${repositoryRoot}infra/stubs/handlers`;

type TableAccess = 'read' | 'readAndAudit' | 'readAndWrite';

interface ApiFunction {
  routes: readonly RouteName[];
  table: TableAccess;
  sendsEmail: boolean;
}

export const apiFunctions = {
  join: { routes: ['joinMember'], table: 'readAndWrite', sendsEmail: true },
  confirm: { routes: ['confirmMember'], table: 'readAndWrite', sendsEmail: true },
  events: { routes: ['listEvents'], table: 'read', sendsEmail: false },
  seat: { routes: ['viewSeat', 'cancelSeat'], table: 'readAndWrite', sendsEmail: true },
  'admin-read': {
    routes: ['listMembers', 'listEventRegistrations'],
    table: 'read',
    sendsEmail: false,
  },
  'admin-export': { routes: ['exportMembers'], table: 'readAndAudit', sendsEmail: false },
  'admin-delete': { routes: ['deleteMember'], table: 'readAndWrite', sendsEmail: true },
  cleanup: { routes: [], table: 'readAndWrite', sendsEmail: false },
} as const satisfies Record<string, ApiFunction>;

export type ApiFunctionName = keyof typeof apiFunctions;

const readActions = ['dynamodb:BatchGetItem', 'dynamodb:GetItem', 'dynamodb:Query'];
// Transactions are allowed through the actions they contain.
const writeActions = [
  'dynamodb:BatchWriteItem',
  'dynamodb:ConditionCheckItem',
  'dynamodb:DeleteItem',
  'dynamodb:PutItem',
  'dynamodb:UpdateItem',
];

function tableStatements(access: TableAccess, tableArn: string): iam.PolicyStatement[] {
  const read = new iam.PolicyStatement({
    actions: readActions,
    resources: [tableArn, `${tableArn}/index/GSI1`],
  });
  if (access === 'read') return [read];
  if (access === 'readAndWrite') {
    return [read, new iam.PolicyStatement({ actions: writeActions, resources: [tableArn] })];
  }
  return [
    read,
    new iam.PolicyStatement({
      actions: ['dynamodb:PutItem'],
      resources: [tableArn],
      conditions: { 'ForAllValues:StringLike': { 'dynamodb:LeadingKeys': ['AUDIT#*'] } },
    }),
  ];
}

export interface ApiFunctionProps {
  stage: Stage;
  configurationSetName: string;
  originSecret: string;
}

export function createApiFunction(
  scope: Construct,
  name: ApiFunctionName,
  { stage, configurationSetName, originSecret }: ApiFunctionProps,
): nodejs.NodejsFunction {
  const definition: ApiFunction = apiFunctions[name];
  const stack = Stack.of(scope);
  const isHttp = definition.routes.length > 0;

  const logGroup = new logs.LogGroup(scope, `${name}-logs`, {
    retention: logRetentionDays,
    removalPolicy: RemovalPolicy.DESTROY,
  });
  // The AWS managed logging policy covers every log group, so each role gets only its own.
  const role = new iam.Role(scope, `${name}-role`, {
    assumedBy: new iam.ServicePrincipal('lambda.amazonaws.com'),
  });
  logGroup.grantWrite(role);

  const tableArn = stack.formatArn({
    service: 'dynamodb',
    resource: 'table',
    resourceName: stage.tableName,
  });
  for (const statement of tableStatements(definition.table, tableArn))
    role.addToPrincipalPolicy(statement);

  if (definition.sendsEmail) {
    const ses = (resource: string, resourceName: string) =>
      stack.formatArn({ service: 'ses', resource, resourceName });
    role.addToPrincipalPolicy(
      new iam.PolicyStatement({
        actions: ['ses:SendEmail'],
        resources: [
          ses('identity', stage.domain),
          ses('configuration-set', configurationSetName),
          // While SES is in its sandbox, it also checks the verified recipient's identity.
          ...(stage.isProduction ? [] : [ses('identity', '*')]),
        ],
        conditions: { StringEquals: { 'ses:FromAddress': stage.mailFrom } },
      }),
    );
  }

  return new nodejs.NodejsFunction(scope, name, {
    description: `${stage.name}: ${name}`,
    entry: `${handlers}/${name}.ts`,
    handler: 'handler',
    runtime: lambda.Runtime.NODEJS_26_X,
    architecture: lambda.Architecture.ARM_64,
    memorySize: 512,
    timeout: isHttp ? Duration.seconds(15) : Duration.minutes(5),
    role,
    logGroup,
    projectRoot: repositoryRoot,
    depsLockFilePath: `${repositoryRoot}pnpm-lock.yaml`,
    bundling: {
      target: 'node26',
      format: nodejs.OutputFormat.ESM,
      minify: true,
      // Bundling the AWS SDK keeps the tested version, as Lambda's documentation recommends.
      bundleAwsSDK: true,
      mainFields: ['module', 'main'],
      // Lets bundled CommonJS packages load Node's own modules.
      banner:
        "import{createRequire as __createRequire}from'node:module';const require=__createRequire(import.meta.url);",
    },
    environment: {
      TABLE_NAME: stage.tableName,
      SITE_ORIGIN: stage.siteOrigin,
      MAIL_FROM: stage.mailFrom,
      CONTACT_EMAIL: stage.settings.contactEmail,
      SES_CONFIGURATION_SET: configurationSetName,
      ...(isHttp ? { ORIGIN_VERIFY_SECRET: originSecret } : {}),
    },
  });
}
