import {
  emailPostalAddress,
  firstPartyEmailSiteOrigin,
  hablayaEmailSender,
} from './email-program-config.js';

const TRUE_FLAG = /^(1|true|yes|on)$/i;

export const NEWSLETTER_CONSENT_VERSION = '2026-08-21';
export const NEWSLETTER_TOKEN_SECRET_MIN_LENGTH = 32;

function envValue(env, name) {
  return String(env?.[name] || '').trim();
}

/**
 * Fail-closed server readiness for explicit newsletter opt-in. Values are
 * intentionally reduced to booleans/names so this helper is safe to consume
 * from diagnostics without exposing provider credentials.
 */
export function newsletterConfiguration(env = process.env) {
  const requested = TRUE_FLAG.test(envValue(env, 'NEWSLETTER_ENABLED'));
  const missing = [];

  if (!envValue(env, 'RESEND_API_KEY')) missing.push('RESEND_API_KEY');
  if (!envValue(env, 'RESEND_WEBHOOK_SECRET')) missing.push('RESEND_WEBHOOK_SECRET');
  const sender = hablayaEmailSender(
    envValue(env, 'RESEND_NEWSLETTER_FROM') || envValue(env, 'RESEND_FROM'),
  );
  if (!sender) {
    missing.push('RESEND_NEWSLETTER_FROM');
  }
  if (!envValue(env, 'RESEND_NEWSLETTER_SEGMENT_ID')) missing.push('RESEND_NEWSLETTER_SEGMENT_ID');
  if (!envValue(env, 'CRON_SECRET')) missing.push('CRON_SECRET');
  for (const name of [
    'FIREBASE_ADMIN_PROJECT_ID',
    'FIREBASE_ADMIN_CLIENT_EMAIL',
    'FIREBASE_ADMIN_PRIVATE_KEY',
  ]) {
    if (!envValue(env, name)) missing.push(name);
  }

  const tokenSecret = envValue(env, 'NEWSLETTER_TOKEN_SECRET');
  if (!tokenSecret) missing.push('NEWSLETTER_TOKEN_SECRET');
  else if (tokenSecret.length < NEWSLETTER_TOKEN_SECRET_MIN_LENGTH) {
    missing.push('NEWSLETTER_TOKEN_SECRET_LENGTH');
  }
  const previousTokenSecret = envValue(env, 'NEWSLETTER_TOKEN_SECRET_PREVIOUS');
  if (previousTokenSecret && previousTokenSecret.length < NEWSLETTER_TOKEN_SECRET_MIN_LENGTH) {
    missing.push('NEWSLETTER_TOKEN_SECRET_PREVIOUS_LENGTH');
  } else if (previousTokenSecret && previousTokenSecret === tokenSecret) {
    missing.push('NEWSLETTER_TOKEN_SECRET_PREVIOUS_DISTINCT');
  }

  const siteOrigin = firstPartyEmailSiteOrigin(envValue(env, 'PUBLIC_SITE_URL'));
  if (!siteOrigin) missing.push('PUBLIC_SITE_URL');
  const postalAddress = emailPostalAddress(envValue(env, 'EMAIL_POSTAL_ADDRESS'));
  if (!postalAddress) missing.push('EMAIL_POSTAL_ADDRESS');

  return {
    requested,
    ready: requested && missing.length === 0,
    missing,
    sender,
    siteOrigin,
    postalAddress,
  };
}
