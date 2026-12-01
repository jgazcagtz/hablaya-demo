import {
  emailPostalAddress,
  firstPartyEmailSiteOrigin,
  hablayaEmailSender,
} from './email-program-config.js';

const TRUE_FLAG = /^(1|true|yes|on)$/i;

export const RETENTION_TOKEN_SECRET_MIN_LENGTH = 32;

function envValue(env, name) {
  return String(env?.[name] || '').trim();
}

/**
 * Return the server-side readiness of the retention email loop without
 * exposing any secret values. This module intentionally has no Node-only
 * imports so the public Edge config route can safely consume `ready`.
 */
export function retentionEmailConfiguration(env = process.env) {
  const requested = TRUE_FLAG.test(envValue(env, 'RETENTION_EMAIL_ENABLED'));
  const missing = [];

  if (!envValue(env, 'RESEND_API_KEY')) missing.push('RESEND_API_KEY');
  if (!envValue(env, 'RESEND_WEBHOOK_SECRET')) missing.push('RESEND_WEBHOOK_SECRET');
  if (!envValue(env, 'CRON_SECRET')) missing.push('CRON_SECRET');
  const sender = hablayaEmailSender(envValue(env, 'RESEND_FROM'));
  if (!sender) missing.push('RESEND_FROM');
  const siteOrigin = firstPartyEmailSiteOrigin(envValue(env, 'PUBLIC_SITE_URL'));
  if (!siteOrigin) missing.push('PUBLIC_SITE_URL');
  const postalAddress = emailPostalAddress(envValue(env, 'EMAIL_POSTAL_ADDRESS'));
  if (!postalAddress) missing.push('EMAIL_POSTAL_ADDRESS');

  const tokenSecret = envValue(env, 'RETENTION_TOKEN_SECRET');
  if (!tokenSecret) missing.push('RETENTION_TOKEN_SECRET');
  else if (tokenSecret.length < RETENTION_TOKEN_SECRET_MIN_LENGTH) missing.push('RETENTION_TOKEN_SECRET_LENGTH');
  const previousTokenSecret = envValue(env, 'RETENTION_TOKEN_SECRET_PREVIOUS');
  if (previousTokenSecret && previousTokenSecret.length < RETENTION_TOKEN_SECRET_MIN_LENGTH) {
    missing.push('RETENTION_TOKEN_SECRET_PREVIOUS_LENGTH');
  }

  return {
    requested,
    ready: requested && missing.length === 0,
    missing,
    sender,
    siteOrigin,
    postalAddress,
  };
}
