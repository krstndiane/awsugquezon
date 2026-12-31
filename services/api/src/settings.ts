export type SettingName =
  | 'TABLE_NAME'
  | 'SITE_ORIGIN'
  | 'MAIL_FROM'
  | 'CONTACT_EMAIL'
  | 'SES_CONFIGURATION_SET'
  | 'ORIGIN_VERIFY_SECRET';

/** Handlers call this while loading, so a function with a missing setting does not start. */
export function setting(name: SettingName): string {
  const value = process.env[name]?.trim();
  if (!value) throw new Error(`Missing setting ${name}`);
  return value;
}
