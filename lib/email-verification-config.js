import {
  firstPartyEmailSiteOrigin,
  hablayaEmailSender,
} from './email-program-config.js';

const ENABLED_VALUES = new Set(['1', 'true', 'yes', 'on']);
export const EMAIL_VERIFICATION_TOKEN_SECRET_MIN_LENGTH = 32;

function envValue(env, name) {
  return String(env?.[name] || '').trim();
}

function enabled(env) {
  return ENABLED_VALUES.has(envValue(env, 'EMAIL_VERIFICATION_ENABLED').toLowerCase());
}

export function emailVerificationSiteOrigin(env = process.env) {
  return firstPartyEmailSiteOrigin(envValue(env, 'PUBLIC_SITE_URL'));
}

export function emailVerificationConfiguration(env = process.env) {
  const sender = hablayaEmailSender(
    envValue(env, 'RESEND_AUTH_FROM') || envValue(env, 'RESEND_FROM'),
  );
  const siteOrigin = emailVerificationSiteOrigin(env);
  const tokenSecret = envValue(env, 'EMAIL_VERIFICATION_TOKEN_SECRET');
  const missing = [];
  if (!envValue(env, 'RESEND_API_KEY')) missing.push('RESEND_API_KEY');
  if (!envValue(env, 'RESEND_WEBHOOK_SECRET')) missing.push('RESEND_WEBHOOK_SECRET');
  if (!sender) missing.push('RESEND_AUTH_FROM');
  if (!siteOrigin) missing.push('PUBLIC_SITE_URL');
  if (!tokenSecret) missing.push('EMAIL_VERIFICATION_TOKEN_SECRET');
  else if (tokenSecret.length < EMAIL_VERIFICATION_TOKEN_SECRET_MIN_LENGTH) {
    missing.push('EMAIL_VERIFICATION_TOKEN_SECRET_LENGTH');
  }
  for (const name of [
    'FIREBASE_ADMIN_PROJECT_ID',
    'FIREBASE_ADMIN_CLIENT_EMAIL',
    'FIREBASE_ADMIN_PRIVATE_KEY',
  ]) {
    if (!envValue(env, name)) missing.push(name);
  }
  const requested = enabled(env);
  return {
    requested,
    ready: requested && missing.length === 0,
    missing,
    sender,
    siteOrigin,
    tokenSecret,
  };
}
