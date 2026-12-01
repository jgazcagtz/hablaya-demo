import { stripeClient } from '../../lib/stripe-client.js';
import { requireUser, corsHeaders, jsonResponse, handleError } from '../../lib/auth-node.js';
import { readBody, SMALL_MAX_BODY_BYTES } from '../../lib/http.js';
import {
  isHablaYaSupportSession,
  maxSupportCents,
  minSupportCents,
  normalizeSupportUid,
  recordStripeSupportEvent,
  sanitizeSupporterStatus,
  stripeSupportEventFromChargeRefund,
  stripeSupportEventFromCheckoutSession,
  supportCurrency,
  supportEmailHash,
} from '../../lib/support.js';
import { db } from '../../lib/firebase-admin.js';
import { consume, RateLimitError } from '../../lib/ratelimit.js';
import { consumeIPSafe, IPRateLimitError } from '../../lib/ratelimit-ip.js';
import { ACCESS_POLICY_COPY } from '../../lib/access-policy.js';
import { recordOpsEvent } from '../../lib/ops-telemetry.js';

const readSmallBody = (req) => readBody(req, { maxBytes: SMALL_MAX_BODY_BYTES });

function requestOrigin(req) {
  const envOrigin = process.env.PUBLIC_SITE_URL;
  if (envOrigin && /^https?:\/\//i.test(envOrigin)) return envOrigin.replace(/\/+$/, '');
  if (process.env.VERCEL_ENV === 'production') {
    const err = new Error('public_site_url_required');
    err.status = 503;
    throw err;
  }
  const proto = String(req.headers['x-forwarded-proto'] || 'https').split(',')[0].trim() || 'https';
  const host = String(req.headers['x-forwarded-host'] || req.headers.host || 'hablaya.cloud').split(',')[0].trim();
  return `${proto}://${host}`.replace(/\/+$/, '');
}

function sanitizeReturnPath(value) {
  const raw = String(value || '/app.html#today').trim();
  if (
    !raw
    || /^https?:\/\//i.test(raw)
    || raw.startsWith('//')
    || /[\\\u0000-\u001f\u007f]/.test(raw)
    || /%5c/i.test(raw)
  ) return '/app.html#today';
  return raw.startsWith('/') ? raw.slice(0, 512) : '/app.html#today';
}

function donationReturnUrl(origin, returnPath) {
  const base = new URL(origin);
  let url = new URL(sanitizeReturnPath(returnPath), base);
  if (url.origin !== base.origin) url = new URL('/app.html#today', base);
  url.searchParams.set('stripeDonation', 'complete');
  url.searchParams.set('session_id', '{CHECKOUT_SESSION_ID}');
  return url.toString();
}

function normalizeReason(reason) {
  return String(reason || 'manual').replace(/[^a-z0-9_.:-]/gi, '_').slice(0, 80) || 'manual';
}

function validRequestId(value) {
  const id = String(value || '').trim();
  return /^[a-zA-Z0-9._:-]{8,100}$/.test(id) ? id : '';
}

async function verifyCheckoutSession(req, res, user) {
  const sessionId = new URL(req.url || '/', 'https://hablaya.cloud').searchParams.get('session_id') || '';
  if (!/^cs_[a-zA-Z0-9_]{8,240}$/.test(sessionId)) {
    return jsonResponse(res, 400, { error: 'invalid_checkout_session' }, corsHeaders(req));
  }
  try {
    await consumeIPSafe(req, { bucket: 'stripe_checkout_verify', limit: 30, windowSec: 60 });
    await consume({ uid: user.uid, bucket: 'stripe_checkout_verify_daily', limit: 200, units: 1 });
  } catch (error) {
    if (error instanceof IPRateLimitError || error instanceof RateLimitError) {
      return jsonResponse(res, 429, { error: 'checkout_rate_limited', retryable: true }, corsHeaders(req));
    }
    throw error;
  }
  let session;
  try {
    session = await stripeClient().checkout.sessions.retrieve(sessionId, {
      expand: ['payment_intent.latest_charge'],
    });
  } catch (error) {
    if (error?.code === 'resource_missing') {
      return jsonResponse(res, 404, { error: 'checkout_session_not_found' }, corsHeaders(req));
    }
    if (error?.type || error?.statusCode) {
      return jsonResponse(res, 502, { error: 'checkout_provider_unavailable', retryable: true }, corsHeaders(req));
    }
    throw error;
  }
  const ownerUid = normalizeSupportUid(session.metadata?.uid);
  if (ownerUid !== user.uid || (session.client_reference_id && session.client_reference_id !== user.uid)) {
    return jsonResponse(res, 403, { error: 'checkout_session_not_owned' }, corsHeaders(req));
  }
  if (!isHablaYaSupportSession(session)) {
    return jsonResponse(res, 400, { error: 'invalid_support_checkout' }, corsHeaders(req));
  }
  let refunded = false;
  if (session.payment_status === 'paid' && session.status === 'complete') {
    const charge = session.payment_intent?.latest_charge;
    // Checkout stays paid after a refund. Check the charge before recovering
    // access, including when the refund webhook itself has been delayed.
    if (!charge || typeof charge !== 'object' || !charge.id) {
      return jsonResponse(res, 502, { error: 'checkout_provider_unavailable', retryable: true }, corsHeaders(req));
    }
    refunded = Number(charge.amount) > 0 && Number(charge.amount_refunded) >= Number(charge.amount);
    if (refunded) {
      await recordStripeSupportEvent(stripeSupportEventFromChargeRefund({
        ...charge,
        payment_intent: session.payment_intent.id,
        metadata: session.metadata,
      }));
    }
    // Webhooks and return recovery share the same per-payment ledger. Its
    // monotonic refund bit prevents a replay from restoring refunded access.
    await recordStripeSupportEvent(stripeSupportEventFromCheckoutSession(session));
  }
  const profile = await db().doc(`users/${user.uid}`).get();
  const supporter = sanitizeSupporterStatus(profile.data()?.supporter);
  return jsonResponse(res, 200, {
    ok: true,
    status: session.status || null,
    paymentStatus: refunded ? 'refunded' : session.payment_status,
    fulfilled: supporter.active,
    supporter,
  }, corsHeaders(req));
}

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  if (req.method === 'OPTIONS') {
    res.statusCode = 204;
    for (const [k, v] of Object.entries(corsHeaders(req))) res.setHeader(k, v);
    return res.end();
  }
  if (req.method !== 'POST' && req.method !== 'GET') {
    return jsonResponse(res, 405, { error: 'method_not_allowed' }, corsHeaders(req));
  }

  try {
    const user = await requireUser(req);
    if (req.method === 'GET') return await verifyCheckoutSession(req, res, user);
    const body = await readSmallBody(req);
    const requestId = validRequestId(body?.requestId);
    const amountCents = Math.round(Number(body?.amountCents || 0));
    const min = minSupportCents();
    const max = maxSupportCents();
    const currency = supportCurrency();
    if (!Number.isFinite(amountCents) || amountCents < min || amountCents > max) {
      return jsonResponse(res, 400, {
        error: 'invalid_donation_amount',
        minAmountCents: min,
        maxAmountCents: max,
        currency,
      }, corsHeaders(req));
    }
    if (!requestId) return jsonResponse(res, 400, { error: 'checkout_request_id_required' }, corsHeaders(req));

    const email = user.email || user.claims?.email || null;
    const emailHash = email ? supportEmailHash(email) : null;
    const reason = normalizeReason(body?.reason);
    const origin = requestOrigin(req);
    const returnUrl = donationReturnUrl(origin, body?.returnPath);
    const metadata = {
      uid: user.uid,
      emailHash: emailHash || '',
      source: 'stripe',
      entitlement: 'ai_practice_language_switching',
      reason,
      requestId,
    };

    try {
      await consumeIPSafe(req, { bucket: 'stripe_checkout', limit: 10, windowSec: 60 });
      await consume({ uid: user.uid, bucket: 'stripe_checkout_daily', limit: 20, units: 1 });
    } catch (error) {
      if (error instanceof IPRateLimitError || error instanceof RateLimitError) {
        return jsonResponse(res, 429, { error: 'checkout_rate_limited', retryable: true }, corsHeaders(req));
      }
      throw error;
    }

    let session;
    try {
      session = await stripeClient().checkout.sessions.create({
      mode: 'payment',
      ui_mode: 'embedded_page',
      redirect_on_completion: 'always',
      // Stable across request retries so Stripe idempotency remains valid.
      integration_identifier: 'hablaya_support_hvqxntpa',
      submit_type: 'donate',
      customer_email: email || undefined,
      client_reference_id: user.uid,
      return_url: returnUrl,
      line_items: [{
        quantity: 1,
        price_data: {
          currency,
          unit_amount: amountCents,
          product_data: {
            name: 'HablaYa: 16 AI practice languages + placement retakes',
            description: ACCESS_POLICY_COPY.short,
          },
        },
      }],
      metadata,
      payment_intent_data: { metadata },
      }, { idempotencyKey: `donation:${user.uid}:${requestId}` });
    } catch (error) {
      if (error?.statusCode || error?.type) {
        recordOpsEvent('stripe_checkout_failure', { uid: user.uid, code: error?.type || error?.code, route: '/api/stripe/checkout-session' }).catch(() => {});
        return jsonResponse(res, 502, { error: 'checkout_provider_unavailable', retryable: true }, corsHeaders(req));
      }
      throw error;
    }

    return jsonResponse(res, 200, {
      clientSecret: session.client_secret,
      sessionId: session.id,
      minAmountCents: min,
      maxAmountCents: max,
      currency,
    }, corsHeaders(req));
  } catch (err) {
    if (Number(err?.status) >= 500) {
      console.error('[stripe-checkout]', err?.message || 'checkout_unavailable');
      return jsonResponse(res, Number(err.status) || 503, {
        error: 'checkout_provider_unavailable',
        retryable: false,
      }, corsHeaders(req));
    }
    return handleError(err, req, res);
  }
}

export const __checkoutSessionTest = {
  validRequestId,
  requestOrigin,
  sanitizeReturnPath,
  donationReturnUrl,
};
