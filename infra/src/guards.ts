import { Annotations, type Stack } from 'aws-cdk-lib';
import {
  placeholderAlertEmail,
  placeholderDomain,
  placeholderZoneId,
  type Settings,
} from './config.ts';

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
