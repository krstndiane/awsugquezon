export const region = 'ap-southeast-1';
/** CloudFront certificates and web ACLs exist only in this region. */
export const edgeRegion = 'us-east-1';

export type StageName = 'preview' | 'production';
export const stageNames: readonly StageName[] = ['preview', 'production'];

export function stackIds(stage: StageName) {
  const prefix = `CloudQuezon-${stage === 'production' ? 'Production' : 'Preview'}`;
  return { edge: `${prefix}-Edge`, data: `${prefix}-Data`, app: `${prefix}-App` };
}

/** AWS generates the names, so scripts find functions and the cleanup schedule by description. */
export const functionDescription = (stage: StageName, name: string) => `${stage}: ${name}`;
export const cleanupRuleDescription = (stage: StageName) =>
  `${stage}: cleanup of old sign-ups and unfinished tickets`;

/** Applies to application and API access logs. The final period is Dia's decision. */
export const logRetentionDays = 30;

export const placeholderDomain = 'example.org';
export const placeholderZoneId = 'Z00000000PLACEHOLDER';
export const placeholderAlertEmail = 'alerts@example.org';

export interface Settings {
  /** Undefined for tests and for synth without an AWS account. */
  accountId: string | undefined;
  siteDomain: string;
  hostedZoneId: string;
  mailFrom: string;
  contactEmail: string;
  alertEmail: string;
  /** The start of the OIDC subject GitHub sends, including its fixed owner and repository IDs. */
  githubSubjectPrefix: string;
  /** GitHub environments that may deploy to this account. */
  deployEnvironments: StageName[];
  /** The only addresses preview may email. Empty allows just the SES mailbox simulator. */
  previewRecipients: string[];
  /** Built website. Undefined uses a stand-in that cannot be deployed. */
  siteDist: string | undefined;
  /** Only for the technical person who does a recovery: the table production uses instead. */
  productionTableName: string | undefined;
}

type Env = Record<string, string | undefined>;

/** Reads settings from the environment. Empty and `TBA` values count as not decided. */
export function readSettings(env: Env): Settings {
  const read = (name: string) => {
    const value = env[name]?.trim();
    return value && value !== 'TBA' ? value : undefined;
  };
  const list = (name: string) =>
    (read(name) ?? '')
      .split(',')
      .map((item) => item.trim())
      .filter((item) => item !== '');
  const siteDomain = read('SITE_DOMAIN') ?? placeholderDomain;
  const settings: Settings = {
    accountId: read('AWS_ACCOUNT_ID'),
    siteDomain,
    hostedZoneId: read('HOSTED_ZONE_ID') ?? placeholderZoneId,
    mailFrom: read('MAIL_FROM') ?? `hello@${siteDomain}`,
    contactEmail: read('CONTACT_EMAIL') ?? 'TBA',
    alertEmail: read('ALERT_EMAIL') ?? placeholderAlertEmail,
    githubSubjectPrefix:
      read('GITHUB_SUBJECT_PREFIX') ?? 'repo:krstndiane@248469060/awsugquezon@1518858206',
    deployEnvironments: list('DEPLOY_ENVIRONMENTS').map((name) => {
      const stage = stageNames.find((stageName) => stageName === name);
      if (!stage) throw new Error('DEPLOY_ENVIRONMENTS may contain only preview and production.');
      return stage;
    }),
    previewRecipients: list('PREVIEW_RECIPIENTS'),
    siteDist: read('SITE_DIST'),
    productionTableName: read('PRODUCTION_TABLE_NAME'),
  };

  if (settings.accountId && !/^\d{12}$/.test(settings.accountId)) {
    throw new Error('AWS_ACCOUNT_ID must have 12 digits.');
  }
  if (!/^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(siteDomain)) {
    throw new Error('SITE_DOMAIN must be a lower-case domain name without https://.');
  }
  if (settings.mailFrom.split('@')[1] !== siteDomain || settings.mailFrom.split('@').length !== 2) {
    throw new Error('MAIL_FROM must be a plain address at SITE_DOMAIN.');
  }
  if (settings.deployEnvironments.length === 0) settings.deployEnvironments = [...stageNames];
  // The value is not repeated in the message, because deployment logs are public.
  if (
    !settings.previewRecipients.every((address) => /^[\w.+-]+@[\w-]+(\.[\w-]+)+$/.test(address))
  ) {
    throw new Error('PREVIEW_RECIPIENTS must be plain email addresses separated by commas.');
  }
  const table = settings.productionTableName;
  if (table && !/^cloud-quezon-production[a-zA-Z0-9_.-]*$/.test(table)) {
    throw new Error('PRODUCTION_TABLE_NAME must start with cloud-quezon-production.');
  }
  return settings;
}

export interface Stage {
  name: StageName;
  isProduction: boolean;
  domain: string;
  siteOrigin: string;
  mailFrom: string;
  tableName: string;
  /** Addresses this stage may email, or undefined for anyone. */
  allowedRecipients: string[] | undefined;
  /** Prefix of the sign-in address. It must be unique among all AWS customers in the region. */
  signInPrefix: string;
  signInOrigin: string;
  settings: Settings;
}

export function createStage(name: StageName, settings: Settings): Stage {
  const isProduction = name === 'production';
  const domain = isProduction ? settings.siteDomain : `preview.${settings.siteDomain}`;
  const signInPrefix = `cloud-quezon-${name}`;
  return {
    name,
    isProduction,
    domain,
    siteOrigin: `https://${domain}`,
    mailFrom: `${settings.mailFrom.split('@')[0]}@${domain}`,
    tableName: (isProduction && settings.productionTableName) || `cloud-quezon-${name}`,
    allowedRecipients: isProduction ? undefined : settings.previewRecipients,
    signInPrefix,
    signInOrigin: `https://${signInPrefix}.auth.${region}.amazoncognito.com`,
    settings,
  };
}
