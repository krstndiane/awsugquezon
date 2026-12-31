import { Annotations, type Stack } from 'aws-cdk-lib';

export const region = 'ap-southeast-1';
/** CloudFront certificates and web ACLs exist only in this region. */
export const edgeRegion = 'us-east-1';

export type StageName = 'preview' | 'production';

/** Applies to application and API access logs. The final period is Dia's decision. */
export const logRetentionDays = 30;

const placeholderDomain = 'example.org';
const placeholderZoneId = 'Z00000000PLACEHOLDER';
const placeholderAlertEmail = 'alerts@example.org';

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
  /** Built website. Undefined uses a stand-in that cannot be deployed. */
  siteDist: string | undefined;
  /** Set only after a restore, to make production use the restored table. */
  productionTableName: string | undefined;
}

type Env = Record<string, string | undefined>;

/** Reads settings from the environment. Empty and `TBA` values count as not decided. */
export function readSettings(env: Env): Settings {
  const read = (name: string) => {
    const value = env[name]?.trim();
    return value && value !== 'TBA' ? value : undefined;
  };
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
    signInPrefix,
    signInOrigin: `https://${signInPrefix}.auth.${region}.amazoncognito.com`,
    settings,
  };
}

/** Stops a deployment that still has placeholders. Synth without an account is not affected. */
export function requireRealAlertEmail(stack: Stack, settings: Settings): void {
  if (settings.accountId && settings.alertEmail === placeholderAlertEmail) {
    Annotations.of(stack).addError('Set ALERT_EMAIL before deploying.');
  }
}

export function requireRealDomain(stack: Stack, settings: Settings): void {
  if (!settings.accountId) return;
  if (settings.siteDomain === placeholderDomain) {
    Annotations.of(stack).addError('Set SITE_DOMAIN before deploying.');
  }
  if (settings.hostedZoneId === placeholderZoneId) {
    Annotations.of(stack).addError('Set HOSTED_ZONE_ID before deploying.');
  }
}
