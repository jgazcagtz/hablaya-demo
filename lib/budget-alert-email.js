// Ops email for cost-budget critical crossings. The 2026-11-29 outage fired
// the 85% `cost_budget_alert` log line every day for a week with zero human
// visibility — logs are not an alerting channel. This sends ONE email per
// crossing kind per UTC day to HABLAYA_ADMIN_EMAILS through Resend, using the
// same RESEND_FROM sender the other first-party email streams require.
// Fail-closed: unconfigured env or a provider error logs a warn and moves on;
// budget enforcement and the TTS request path never wait on email.
import { Resend } from 'resend';
import { adminEmails } from './admin.js';
import { hablayaEmailSender } from './email-program-config.js';
import { logWarn } from './logger.js';

const sent = new Set();

export function resetBudgetAlertEmailsForTests() {
  sent.clear();
}

export function budgetAlertEmailConfigured(env = process.env) {
  return Boolean(env.RESEND_API_KEY)
    && adminEmails().length > 0
    && Boolean(hablayaEmailSender(env.RESEND_FROM));
}

/**
 * Fire-and-forget critical-budget email. kind is e.g.
 * 'el_char_budget_critical'; dayKey the UTC counter doc ('v1_2026-11-29').
 * Deduped per (day, kind): a crossing latches in the Firestore alerted map,
 * so in practice this fires once per day — the dedupe guards retries.
 */
export function sendBudgetCriticalEmail({ kind, provider, used, budget, dayKey, route = '' } = {}, env = process.env) {
  const targets = adminEmails();
  const sender = hablayaEmailSender(env.RESEND_FROM);
  if (!env.RESEND_API_KEY || !targets.length || !sender) {
    logWarn('budget-alert', 'email_unconfigured', { kind });
    return { sent: false, reason: 'unconfigured' };
  }
  const dedupeKey = `${dayKey}:${kind}`;
  if (sent.has(dedupeKey)) return { sent: false, reason: 'deduped' };
  sent.add(dedupeKey);
  const subject = `[HablaYa] ${provider} budget critical — used ${used ?? '?'} of ${budget ?? '?'} (${dayKey?.slice(3) || 'today'})`;
  const text = [
    `Provider: ${provider}`,
    `Alert: ${kind}`,
    `Day: ${dayKey?.slice(3) || 'today'} (UTC)`,
    `Used: ${used} of budget ${budget}`,
    route ? `Route: ${route}` : '',
    '',
    'The account budget crossed the 85% critical threshold. TTS requests answer 429 provider_budget_exceeded until the day counter resets at UTC midnight, and learners fall back to their device voice.',
    '',
    'The daily budget now paces the remaining plan characters (ElevenLabs subscription reset-aware). Raising the ElevenLabs plan — Creator covers roughly 20 tutor replies per day — is an owner decision.',
  ].filter(Boolean).join('\n');
  const dispatch = (async () => {
    const response = await new Resend(env.RESEND_API_KEY).emails.send({
      from: sender,
      to: targets,
      subject,
      text,
    });
    if (response?.error || !response?.data?.id) throw new Error(response?.error?.name || 'provider_response_invalid');
    return true;
  })();
  dispatch.catch((e) => {
    sent.delete(dedupeKey); // retry on a later crossing once the provider recovers
    logWarn('budget-alert', 'email_send_failed', { kind, err: e?.message || String(e) });
  });
  return { sent: true, dispatch };
}
