import { Resend } from 'resend';
import { jsonResponse } from '../../lib/auth-node.js';
import { readBodyRaw, DEFAULT_MAX_BODY_BYTES } from '../../lib/http.js';
import { applyLearningReminderResendWebhook } from '../../lib/learning-reminders.js';
import { applyResendWebhook } from '../../lib/retention-email.js';
import { applyNewsletterResendWebhook } from '../../lib/newsletter.js';

export const config = { api: { bodyParser: false } };

export default async function handler(req, res) {
  if (req.method !== 'POST') return jsonResponse(res, 405, { error: 'method_not_allowed' });
  try {
    const secret = String(process.env.RESEND_WEBHOOK_SECRET || '').trim();
    if (!secret) return jsonResponse(res, 503, { error: 'resend_webhook_secret_missing' });
    const raw = await readBodyRaw(req, { maxBytes: DEFAULT_MAX_BODY_BYTES });
    let event;
    try {
      event = new Resend(process.env.RESEND_API_KEY || 'webhook-verification-only').webhooks.verify({
        payload: raw.toString('utf8'),
        headers: {
          id: String(req.headers['svix-id'] || ''),
          timestamp: String(req.headers['svix-timestamp'] || ''),
          signature: String(req.headers['svix-signature'] || ''),
        },
        webhookSecret: secret,
      });
    } catch {
      return jsonResponse(res, 400, { error: 'invalid_signature' });
    }
    // Global recipient suppression is the first durable side effect after
    // signature verification. Program-specific delivery mapping may still be
    // settling and return 503, but a bounce/complaint must fence every sender
    // before that retry succeeds.
    const newsletter = await applyNewsletterResendWebhook(event, {
      eventId: String(req.headers['svix-id'] || ''),
    });
    const learningReminders = await applyLearningReminderResendWebhook(event, {
      eventId: String(req.headers['svix-id'] || ''),
    });
    const result = await applyResendWebhook(event, {
      eventId: String(req.headers['svix-id'] || ''),
    });
    return jsonResponse(res, 200, {
      received: true,
      ...result,
      newsletter,
      learningReminders,
    });
  } catch (error) {
    const status = error?.status || 500;
    if (status >= 500) console.error('[resend-webhook]', error?.message || error);
    return jsonResponse(res, status, { error: status >= 500 ? 'resend_webhook_unavailable' : (error?.message || 'bad_request') });
  }
}
