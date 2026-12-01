import {
  emailPostalAddress,
  firstPartyEmailSiteOrigin,
  hablayaEmailSender,
} from './email-program-config.js';

const TRUE_FLAG = /^(1|true|yes|on)$/i;

export const LEARNING_REMINDER_TOKEN_SECRET_MIN_LENGTH = 32;

function envValue(env, name) {
  return String(env?.[name] || '').trim();
}

/**
 * Smart learning reminders are a separate consent program. Both public flags
 * fail closed: the prompt cannot collect consent unless the complete send and
 * unsubscribe path is configured, and neither flag inherits from newsletter
 * or the legacy seven-day challenge.
 */
export function learningReminderConfiguration(env = process.env) {
  const requested = TRUE_FLAG.test(envValue(env, 'LEARNING_REMINDERS_ENABLED'));
  const promptRequested = TRUE_FLAG.test(envValue(env, 'LEARNING_REMINDERS_PROMPT_ENABLED'));
  const missing = [];

  if (!envValue(env, 'RESEND_API_KEY')) missing.push('RESEND_API_KEY');
  if (!envValue(env, 'RESEND_WEBHOOK_SECRET')) missing.push('RESEND_WEBHOOK_SECRET');
  if (!envValue(env, 'CRON_SECRET')) missing.push('CRON_SECRET');

  const sender = hablayaEmailSender(
    envValue(env, 'RESEND_LEARNING_REMINDERS_FROM') || envValue(env, 'RESEND_FROM'),
  );
  if (!sender) missing.push('RESEND_LEARNING_REMINDERS_FROM');

  const siteOrigin = firstPartyEmailSiteOrigin(envValue(env, 'PUBLIC_SITE_URL'));
  if (!siteOrigin) missing.push('PUBLIC_SITE_URL');

  const postalAddress = emailPostalAddress(envValue(env, 'EMAIL_POSTAL_ADDRESS'));
  if (!postalAddress) missing.push('EMAIL_POSTAL_ADDRESS');

  const tokenSecret = envValue(env, 'LEARNING_REMINDERS_TOKEN_SECRET');
  if (!tokenSecret) missing.push('LEARNING_REMINDERS_TOKEN_SECRET');
  else if (tokenSecret.length < LEARNING_REMINDER_TOKEN_SECRET_MIN_LENGTH) {
    missing.push('LEARNING_REMINDERS_TOKEN_SECRET_LENGTH');
  }
  const previousTokenSecret = envValue(env, 'LEARNING_REMINDERS_TOKEN_SECRET_PREVIOUS');
  if (previousTokenSecret
    && previousTokenSecret.length < LEARNING_REMINDER_TOKEN_SECRET_MIN_LENGTH) {
    missing.push('LEARNING_REMINDERS_TOKEN_SECRET_PREVIOUS_LENGTH');
  }

  const configured = missing.length === 0;
  return {
    requested,
    promptRequested,
    ready: requested && configured,
    promptReady: requested && promptRequested && configured,
    missing,
    sender,
    siteOrigin,
    postalAddress,
  };
}
