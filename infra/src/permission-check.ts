/**
 * Test support: finds differences between a template and the permissions a test expects. It must not
 * import the implementation, or a mistake there would change the expectation too.
 */

export interface ExpectedAccess {
  stage: 'preview' | 'production';
  tableName: string;
  domain: string;
  mailFrom: string;
  /** Recipient patterns in the email permission, or undefined for anyone. */
  recipients: string[] | undefined;
  /** Recipients whose own SES identity may be used. */
  recipientIdentities: string[];
  functions: Record<
    string,
    { table: 'read' | 'readAndWrite' | 'readAndAudit'; email: boolean; originSecret: boolean }
  >;
}

export interface Resource {
  Type: string;
  Properties: Record<string, unknown>;
  DeletionPolicy?: string;
}
export type Resources = Record<string, Resource>;

interface Statement {
  Effect: string;
  Action: string | string[];
  Resource?: unknown;
  Principal?: unknown;
  Condition?: unknown;
}

export const list = <T>(value: T | T[]): T[] => (Array.isArray(value) ? value : [value]);

/** Replaces CloudFormation references by readable text: `<Id>`, `<Id.Attribute>`, `ACCOUNT`. */
export function resolve(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(resolve);
  if (typeof value !== 'object' || value === null) return value;
  const entries = Object.entries(value);
  const [first] = entries;
  if (first && entries.length === 1) {
    const [name, argument] = first as [string, unknown];
    if (name === 'Ref') {
      if (argument === 'AWS::Partition') return 'aws';
      if (argument === 'AWS::AccountId') return 'ACCOUNT';
      return `<${String(argument)}>`;
    }
    if (name === 'Fn::GetAtt') return `<${(argument as string[]).join('.')}>`;
    if (name === 'Fn::Join') {
      const [separator, parts] = argument as [string, unknown[]];
      return parts.map(resolve).join(separator);
    }
  }
  return Object.fromEntries(entries.map(([key, inner]) => [key, resolve(inner)]));
}

/** One line per statement, independent of the order of actions, resources and keys. */
function describeStatement(statement: Statement): string {
  const { Effect, Action, Resource, Principal, Condition } = resolve(statement) as Statement;
  const sortKeys = (_: string, value: unknown) =>
    typeof value === 'object' && value !== null && !Array.isArray(value)
      ? Object.fromEntries(Object.entries(value).sort(([a], [b]) => a.localeCompare(b)))
      : value;
  return JSON.stringify(
    {
      Effect,
      Action: list(Action).sort(),
      Resource: list(Resource).sort(),
      Principal,
      Condition,
    },
    sortKeys,
  );
}

const ofType = (resources: Resources, type: string) =>
  Object.entries(resources).filter(([, resource]) => resource.Type === type);

const statementsIn = (document: unknown) => (document as { Statement: Statement[] }).Statement;

/** Everything a role may do, or a problem if it also has permissions from elsewhere. */
function roleStatements(resources: Resources, roleId: string): Statement[] {
  return ofType(resources, 'AWS::IAM::Policy')
    .filter(([, { Properties }]) => (resolve(Properties.Roles) as string[]).includes(`<${roleId}>`))
    .flatMap(([, { Properties }]) => statementsIn(Properties.PolicyDocument));
}

function expectedStatements(
  { table, email }: ExpectedAccess['functions'][string],
  expected: ExpectedAccess,
  logGroup: string,
): Statement[] {
  const region = 'ap-southeast-1';
  const tableArn = `arn:aws:dynamodb:${region}:ACCOUNT:table/${expected.tableName}`;
  const ses = `arn:aws:ses:${region}:ACCOUNT:`;
  const allow = (Action: string[], Resource: string[], Condition?: unknown): Statement => ({
    Effect: 'Allow',
    Action,
    Resource,
    ...(Condition ? { Condition } : {}),
  });
  const { recipients } = expected;
  return [
    allow(['logs:CreateLogStream', 'logs:PutLogEvents'], [logGroup]),
    allow(
      ['dynamodb:BatchGetItem', 'dynamodb:GetItem', 'dynamodb:Query'],
      [tableArn, `${tableArn}/index/GSI1`],
    ),
    ...(table === 'readAndWrite'
      ? [
          allow(
            [
              'dynamodb:BatchWriteItem',
              'dynamodb:ConditionCheckItem',
              'dynamodb:DeleteItem',
              'dynamodb:PutItem',
              'dynamodb:UpdateItem',
            ],
            [tableArn],
          ),
        ]
      : []),
    ...(table === 'readAndAudit'
      ? [
          allow(['dynamodb:PutItem'], [tableArn], {
            'ForAllValues:StringLike': { 'dynamodb:LeadingKeys': ['AUDIT#*'] },
          }),
        ]
      : []),
    ...(email
      ? [
          allow(
            ['ses:SendEmail'],
            [
              `${ses}identity/${expected.domain}`,
              `${ses}configuration-set/<EmailF8518450>`,
              ...expected.recipientIdentities.map((address) => `${ses}identity/${address}`),
            ],
            {
              StringEquals: { 'ses:FromAddress': expected.mailFrom },
              ...(recipients && {
                'ForAllValues:StringLike': {
                  'ses:Recipients': recipients,
                },
                Null: { 'ses:Recipients': 'false' },
              }),
            },
          ),
        ]
      : []),
  ];
}

/** CDK's own helper functions, which run only during a deployment. */
export const isCdkHelper = (id: string) => id.startsWith('Custom');

/** Returns one message per problem in an App stack's template. Empty means as intended. */
export function findPermissionProblems(resources: Resources, expected: ExpectedAccess): string[] {
  const problems: string[] = [];
  const compare = (subject: string, actual: Statement[], intended: Statement[]) => {
    const found = actual.map(describeStatement);
    const wanted = intended.map(describeStatement);
    for (const text of found) if (!wanted.includes(text)) problems.push(`${subject} has ${text}`);
    for (const text of wanted) if (!found.includes(text)) problems.push(`${subject} lacks ${text}`);
  };

  const secrets = ofType(resources, 'AWS::SecretsManager::Secret');
  if (secrets.length !== 1) problems.push(`${secrets.length} secrets instead of 1`);
  const secret = `{{resolve:secretsmanager:<${secrets[0]?.[0]}>:SecretString:::}}`;

  const functions = ofType(resources, 'AWS::Lambda::Function');
  const checkedRoles: string[] = [];
  for (const [name, access] of Object.entries(expected.functions)) {
    const properties = functions.find(
      ([, { Properties }]) => Properties.Description === `${expected.stage}: ${name}`,
    )?.[1].Properties;
    if (!properties) {
      problems.push(`${name} is missing`);
      continue;
    }
    const roleId = /^<(.+)\.Arn>$/.exec(String(resolve(properties.Role)))?.[1] ?? '';
    checkedRoles.push(roleId);
    const role = resources[roleId]?.Properties;
    if (!role || role.ManagedPolicyArns || role.Policies) {
      problems.push(`${name} has no role, or one with extra policies`);
    }
    const { LogGroup } = resolve(properties.LoggingConfig) as { LogGroup: string };
    const logGroup = LogGroup.replace('>', '.Arn>');
    compare(
      name,
      roleStatements(resources, roleId),
      expectedStatements(access, expected, logGroup),
    );

    const { Variables } = resolve(properties.Environment) as { Variables: Record<string, string> };
    const wantedSecret = access.originSecret ? secret : undefined;
    if (Variables.ORIGIN_VERIFY_SECRET !== wantedSecret) {
      problems.push(`${name} has the wrong origin secret`);
    }
  }
  if (new Set(checkedRoles).size !== checkedRoles.length) problems.push('Functions share a role');

  // Any other role must belong to a CDK helper and stay away from member data, email and secrets.
  for (const [roleId, { Properties }] of ofType(resources, 'AWS::IAM::Role')) {
    if (checkedRoles.includes(roleId)) continue;
    if (!isCdkHelper(roleId)) problems.push(`Unexpected role ${roleId}`);
    const inline = ((Properties.Policies ?? []) as { PolicyDocument: unknown }[]).flatMap(
      ({ PolicyDocument }) => statementsIn(PolicyDocument),
    );
    for (const statement of [...inline, ...roleStatements(resources, roleId)]) {
      const actions = list(statement.Action);
      if (!actions.every((action) => /^(s3|ssm):./.test(action))) {
        problems.push(`${roleId} may ${actions.join(', ')}`);
      }
      if (list(statement.Resource).includes('*')) problems.push(`${roleId} may use any resource`);
    }
  }

  const [distributionId, distribution] =
    ofType(resources, 'AWS::CloudFront::Distribution')[0] ?? [];
  const [accessControlId, accessControl] =
    ofType(resources, 'AWS::CloudFront::OriginAccessControl')[0] ?? [];
  const [bucketId] = ofType(resources, 'AWS::S3::Bucket')[0] ?? [];
  const { Origins } = resolve(distribution?.Properties.DistributionConfig) as {
    Origins: {
      DomainName: unknown;
      OriginAccessControlId?: string;
      OriginCustomHeaders?: { HeaderName: string; HeaderValue: string }[];
    }[];
  };
  const headers = Origins.flatMap((origin) => origin.OriginCustomHeaders ?? []);
  if (
    JSON.stringify(headers) !==
    JSON.stringify([{ HeaderName: 'x-origin-verify', HeaderValue: secret }])
  ) {
    problems.push('CloudFront sends the wrong origin secret');
  }
  const siteOrigin = Origins.find(
    ({ DomainName }) => DomainName === `<${bucketId}.RegionalDomainName>`,
  );
  const signing = accessControl?.Properties.OriginAccessControlConfig as
    Record<string, string> | undefined;
  if (
    siteOrigin?.OriginAccessControlId !== `<${accessControlId}.Id>` ||
    signing?.SigningBehavior !== 'always'
  ) {
    problems.push('CloudFront does not sign its requests to the bucket');
  }

  const bucketStatements = ofType(resources, 'AWS::S3::BucketPolicy').flatMap(
    ([, { Properties }]) => statementsIn(Properties.PolicyDocument),
  );
  const bucketArns = [`<${bucketId}.Arn>`, `<${bucketId}.Arn>/*`];
  // Preview only: CDK's helper that empties the bucket before the stack is deleted.
  const isEmptyingHelper = (statement: Statement) =>
    expected.stage === 'preview' &&
    JSON.stringify(statement.Principal).includes('CustomS3AutoDeleteObjects') &&
    JSON.stringify(list(resolve(statement.Resource)).sort()) === JSON.stringify(bucketArns);
  compare(
    'The bucket policy',
    bucketStatements.filter((statement) => !isEmptyingHelper(statement)),
    [
      {
        Effect: 'Deny',
        Action: 's3:*',
        Resource: bucketArns,
        Principal: { AWS: '*' },
        Condition: { Bool: { 'aws:SecureTransport': 'false' } },
      },
      {
        Effect: 'Allow',
        Action: ['s3:GetObject', 's3:ListBucket'],
        Resource: bucketArns,
        Principal: { Service: 'cloudfront.amazonaws.com' },
        Condition: {
          StringEquals: {
            'AWS:SourceArn': `arn:aws:cloudfront::ACCOUNT:distribution/<${distributionId}>`,
          },
        },
      },
    ],
  );
  return problems;
}
