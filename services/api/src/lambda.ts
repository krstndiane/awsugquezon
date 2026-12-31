import { connectTable } from './data/store.ts';
import { createSesMailer, type Mail } from './email/mailer.ts';
import { setting } from './settings.ts';

/** The real services, built once when a Lambda function loads. */
export const originSecret = () => setting('ORIGIN_VERIFY_SECRET');

export const lambdaTable = () => connectTable(setting('TABLE_NAME'));

export const lambdaMail = (): Mail => ({
  mailer: createSesMailer(setting('MAIL_FROM'), setting('SES_CONFIGURATION_SET')),
  siteOrigin: setting('SITE_ORIGIN'),
  contactEmail: setting('CONTACT_EMAIL'),
});
