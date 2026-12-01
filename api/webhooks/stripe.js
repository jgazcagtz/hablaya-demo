import { stripeClient } from '../../lib/stripe-client.js';
import { jsonResponse } from '../../lib/auth-node.js';
import { readBodyRaw, DEFAULT_MAX_BODY_BYTES } from '../../lib/http.js';
import {
  recordStripeSupportEvent,
  stripeSupportEventFromChargeRefund,
  stripeSupportEventFromCheckoutSession,
} from '../../lib/support.js';

const MAX_WEBHOOK_BYTES = DEFAULT_MAX_BODY_BYTES;

export const config = { api: { bodyParser: false } };

function webhookSecret() {
  const secret = process.env.STRIPE_WEBHOOK_SECRET;
  if (!secret) {
    const err = new Error('stripe_webhook_secret_missing');
    err.status = 503;
    throw err;
  }
  return secret;
}

function stripeSignature(req) {
  return req.headers['stripe-signature'] || req.headers['Stripe-Signature'] || '';
}

export default async function handler(req, res) {
  if (req.method === 'OPTIONS') {
    res.statusCode = 204;
    res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Stripe-Signature');
    return res.end();
  }
  if (req.method !== 'POST') return jsonResponse(res, 405, { error: 'method_not_allowed' });

  try {
    const raw = await readBodyRaw(req, { maxBytes: MAX_WEBHOOK_BYTES });
    let event;
    try {
      event = stripeClient().webhooks.constructEvent(raw, stripeSignature(req), webhookSecret());
    } catch (err) {
      if (err?.status) throw err;
      return jsonResponse(res, 400, { error: 'invalid_signature' });
    }

    let result = { ok: true, ignored: true, eventId: event.id };
    if (event.type === 'checkout.session.completed' || event.type === 'checkout.session.async_payment_succeeded') {
      const supportEvent = stripeSupportEventFromCheckoutSession(event.data.object, { eventId: event.id });
      result = await recordStripeSupportEvent(supportEvent);
    } else if (event.type === 'charge.refunded') {
      const supportEvent = stripeSupportEventFromChargeRefund(event.data.object, { eventId: event.id });
      result = await recordStripeSupportEvent(supportEvent);
    }

    return jsonResponse(res, 200, { received: true, ...result });
  } catch (err) {
    const status = err?.status || 500;
    if (status >= 500) console.error('[stripe-webhook]', err?.message || err);
    const error = status >= 500 ? 'stripe_webhook_unavailable' : (err?.message || 'bad_request');
    return jsonResponse(res, status, { error });
  }
}
