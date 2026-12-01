import crypto from 'node:crypto';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { invoke } from './helpers/http.js';

const mocks = vi.hoisted(() => ({
  docs: new Map(),
  setCalls: [],
  directOps: [],
  txOps: [],
  beforeTransaction: null,
  queries: [],
  requireUser: vi.fn(),
  authGetUser: vi.fn(),
  consumeIPSafe: vi.fn(async () => {}),
  consume: vi.fn(async () => {}),
  logWarn: vi.fn(),
  stripeCheckoutCreate: vi.fn(),
  stripeCheckoutRetrieve: vi.fn(),
  stripeConstructEvent: vi.fn(),
}));

function snap(path) {
  if (!mocks.docs.has(path)) return { exists: false, data: () => ({}) };
  return { exists: true, data: () => mocks.docs.get(path) };
}

function setDoc(path, data, opts = {}) {
  mocks.setCalls.push({ path, data, opts });
  const prev = opts?.merge && mocks.docs.has(path) ? mocks.docs.get(path) : {};
  mocks.docs.set(path, { ...prev, ...data });
}

function docsForQuery(path, conditions) {
  const patterns = {
    users: /^users\/[^/]+$/,
    supportEvents: /^supportEvents\/[^/]+$/,
    supportClaims: /^supportClaims\/[^/]+$/,
  };
  const pattern = patterns[path];
  if (!pattern) return [];
  return [...mocks.docs.entries()]
    .filter(([docPath]) => pattern.test(docPath))
    .filter(([, data]) => conditions.every(({ field, op, value }) => op === '==' && data?.[field] === value))
    .map(([docPath, data]) => ({
      id: docPath.split('/')[1],
      data: () => data,
    }));
}

function contributionRecords() {
  return [...mocks.docs.entries()]
    .filter(([path, data]) => /^supportEvents\/stripe_contribution_/.test(path)
      && data?.recordType === 'support_contribution')
    .map(([, data]) => data);
}

function makeCollection(path) {
  const conditions = [];
  let limitValue = Number.POSITIVE_INFINITY;
  const query = {
    __query: true,
    where(field, op, value) {
      conditions.push({ field, op, value });
      return query;
    },
    orderBy() { return query; },
    limit(value) {
      limitValue = Number.isFinite(Number(value)) ? Math.max(0, Number(value)) : limitValue;
      return query;
    },
    async get() {
      const docs = docsForQuery(path, conditions).slice(0, limitValue);
      mocks.queries.push({
        path,
        conditions: conditions.map((condition) => ({ ...condition })),
        limit: limitValue,
        resultCount: docs.length,
      });
      return { docs };
    },
    async add(data) {
      const id = `added-${mocks.setCalls.length}`;
      setDoc(`${path}/${id}`, data);
      return { id };
    },
    count() {
      return { get: vi.fn(async () => ({ data: () => ({ count: 0 }) })) };
    },
  };
  return query;
}

function makeDoc(path) {
  return {
    path,
    id: path.split('/').at(-1),
    get: vi.fn(async () => {
      mocks.directOps.push({ op: 'get', path });
      return snap(path);
    }),
    set: vi.fn(async (data, opts) => {
      mocks.directOps.push({ op: 'set', path });
      return setDoc(path, data, opts);
    }),
  };
}

vi.mock('stripe', () => ({
  default: vi.fn(function StripeMock() {
    return {
    checkout: { sessions: { create: mocks.stripeCheckoutCreate, retrieve: mocks.stripeCheckoutRetrieve } },
    webhooks: { constructEvent: mocks.stripeConstructEvent },
    };
  }),
}));

vi.mock('firebase-admin/firestore', () => ({
  FieldValue: {
    increment: (n) => ({ __increment: n }),
    serverTimestamp: () => 'server-time',
  },
  Timestamp: {
    now: () => ({ toMillis: () => Date.now() }),
    fromMillis: (ms) => ({ toMillis: () => ms }),
  },
}));

vi.mock('../lib/firebase-admin.js', () => ({
  adminAuth: vi.fn(() => ({ getUser: mocks.authGetUser })),
  db: vi.fn(() => ({
    doc: vi.fn((path) => makeDoc(path)),
    collection: vi.fn((path) => makeCollection(path)),
    runTransaction: vi.fn(async (callback) => {
      mocks.beforeTransaction?.();
      return callback({
      get: vi.fn(async (ref) => {
        if (ref?.__query) {
          mocks.txOps.push({ op: 'query' });
          return ref.get();
        }
        mocks.txOps.push({ op: 'get', path: ref.path });
        return snap(ref.path);
      }),
      set: vi.fn((ref, data, opts) => {
        mocks.txOps.push({ op: 'set', path: ref.path });
        return setDoc(ref.path, data, opts);
      }),
      });
    }),
  })),
}));

vi.mock('../lib/auth-node.js', () => {
  class AuthError extends Error {
    constructor(msg, status = 401, detail = null) {
      super(msg);
      this.status = status;
      this.detail = detail;
    }
  }
  return {
    AuthError,
    requireUser: mocks.requireUser,
    corsHeaders: vi.fn(() => ({ 'Access-Control-Allow-Origin': 'https://hablaya.cloud' })),
    jsonResponse: vi.fn((res, status, body, headers = {}) => {
      res.statusCode = status;
      for (const [key, value] of Object.entries(headers)) res.setHeader(key, value);
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      res.end(JSON.stringify(body));
    }),
    handleError: vi.fn((err, _req, res) => {
      res.statusCode = err?.status || 500;
      const body = { error: err?.message || 'internal_error' };
      if (err?.detail && typeof err.detail === 'object') Object.assign(body, err.detail);
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      res.end(JSON.stringify(body));
    }),
  };
});

vi.mock('../lib/ratelimit-ip.js', () => ({
  consumeIPSafe: mocks.consumeIPSafe,
  IPRateLimitError: class IPRateLimitError extends Error {},
}));

vi.mock('../lib/ratelimit.js', () => ({
  consume: mocks.consume,
  RateLimitError: class RateLimitError extends Error {},
}));

vi.mock('../lib/logger.js', () => ({
  logWarn: mocks.logWarn,
}));

vi.mock('../lib/languageTracks.js', () => ({
  compactTrack: vi.fn((targetLanguage, data = {}) => ({ targetLanguage, ...data })),
  ensureLanguageTrack: vi.fn(async (_uid, input) => ({
    targetLanguage: input?.targetLanguage || 'en',
    nativeLanguage: input?.nativeLanguage || 'es',
    level: input?.level || 'A2',
    track: { targetLanguage: input?.targetLanguage || 'en' },
  })),
  listTracks: vi.fn(async () => []),
  mirrorActiveTrack: vi.fn(async () => {}),
  readTrack: vi.fn(async () => ({ exists: false, data: null })),
  setActiveLanguageTrack: vi.fn(async () => {}),
  writeTrack: vi.fn(async () => {}),
}));

vi.mock('../lib/languageGoals.js', () => ({
  GOALS_VERSION: 2,
  MAX_GOALS: 6,
  expandGoalHints: vi.fn(() => []),
  getGoalsFor: vi.fn(() => []),
}));

vi.mock('../lib/languages.js', () => ({
  ALLOWED_LANGS: ['es', 'en', 'pt', 'fr', 'it', 'de', 'ja', 'zh', 'ko', 'ar', 'hi', 'nl', 'pl', 'tr', 'id', 'ru'],
  isAllowedLang: vi.fn((code) => ['es', 'en', 'pt', 'fr', 'it', 'de', 'ja', 'zh', 'ko', 'ar', 'hi', 'nl', 'pl', 'tr', 'id', 'ru'].includes(code)),
  pickAllowed: vi.fn((code, fallback = 'en') => (['es', 'en', 'pt', 'fr', 'it', 'de', 'ja', 'zh', 'ko', 'ar', 'hi', 'nl', 'pl', 'tr', 'id', 'ru'].includes(code) ? code : fallback)),
}));

const checkoutHandler = (await import('../api/stripe/checkout-session.js')).default;
const webhookHandler = (await import('../api/webhooks/stripe.js')).default;
const claimHandler = (await import('../api/support/claim.js')).default;
const postSigninHandler = (await import('../api/post-signin.js')).default;
const meHandler = (await import('../api/me.js')).default;
const {
  recordStripeSupportEvent,
  stripeSupportEventFromChargeRefund,
  stripeSupportEventFromCheckoutSession,
} = await import('../lib/support.js');
const { assertTargetLanguageAccess, assertPlacementRetakeAccess, backfillFreeTargetLanguage } = await import('../lib/entitlements.js');

function supportHash(email) {
  return crypto.createHmac('sha256', process.env.SUPPORT_EMAIL_HASH_SALT)
    .update(String(email).trim().toLowerCase())
    .digest('hex');
}

function externalRefPath(uid, path) {
  const id = crypto.createHash('sha256').update(String(path)).digest('hex').slice(0, 40);
  return `users/${uid}/externalRefs/${id}`;
}

function paidSession({
  id = 'cs_test_1',
  eventId = 'evt_checkout_1',
  amount = 100,
  email = 'fan@example.com',
  uid = 'user-1',
  paymentIntent = 'pi_test_1',
} = {}) {
  return {
    id: eventId,
    type: 'checkout.session.completed',
    data: {
      object: {
        id,
        mode: 'payment',
        status: 'complete',
        client_reference_id: uid,
        payment_status: 'paid',
        amount_total: amount,
        currency: 'usd',
        customer_email: email,
        customer_details: { email },
        payment_intent: paymentIntent,
        metadata: { uid, emailHash: supportHash(email), source: 'stripe', entitlement: 'ai_practice_language_switching' },
        created: 1780000000,
      },
    },
  };
}

function fullRefund({ eventId = 'evt_refund_1', email = 'fan@example.com', uid = 'user-1', paymentIntent = 'pi_test_1' } = {}) {
  return {
    id: eventId,
    type: 'charge.refunded',
    data: {
      object: {
        id: 'ch_test_1',
        amount: 100,
        amount_refunded: 100,
        currency: 'usd',
        payment_intent: paymentIntent,
        billing_details: { email },
        metadata: { uid, emailHash: supportHash(email) },
        created: 1780000100,
      },
    },
  };
}

function retrievedSession(options = {}) {
  const session = paidSession({ id: 'cs_test_recovery_1', ...options }).data.object;
  session.payment_intent = {
    id: session.payment_intent,
    status: 'succeeded',
    latest_charge: {
      id: 'ch_recovery_1',
      amount: session.amount_total,
      amount_refunded: 0,
      currency: session.currency,
      created: session.created,
    },
  };
  return session;
}

function directPaidEvent(options = {}) {
  const stripeEvent = paidSession(options);
  return stripeSupportEventFromCheckoutSession(stripeEvent.data.object, { eventId: stripeEvent.id });
}

function directRefundEvent(options = {}) {
  const stripeEvent = fullRefund(options);
  return stripeSupportEventFromChargeRefund(stripeEvent.data.object, { eventId: stripeEvent.id });
}

async function sendStripeWebhook(event, signature = 'valid') {
  mocks.stripeConstructEvent.mockImplementation((_raw, sig) => {
    if (sig !== 'valid') throw new Error('bad signature');
    return event;
  });
  return invoke(webhookHandler, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'stripe-signature': signature,
    },
    body: JSON.stringify({ id: event.id }),
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.docs.clear();
  mocks.setCalls = [];
  mocks.directOps = [];
  mocks.txOps = [];
  mocks.beforeTransaction = null;
  mocks.queries = [];
  process.env.STRIPE_SECRET_KEY = 'sk_test_mock';
  process.env.PUBLIC_STRIPE_PUBLISHABLE_KEY = 'pk_test_mock';
  process.env.STRIPE_WEBHOOK_SECRET = 'whsec_mock';
  process.env.STRIPE_DONATION_CURRENCY = 'usd';
  process.env.STRIPE_DONATION_MIN_CENTS = '100';
  process.env.STRIPE_DONATION_MAX_CENTS = '50000';
  process.env.SUPPORT_EMAIL_HASH_SALT = 'hash-salt';
  process.env.PUBLIC_SITE_URL = 'https://hablaya.cloud';
  mocks.stripeCheckoutCreate.mockResolvedValue({ id: 'cs_test_created', client_secret: 'cs_secret_mock' });
  mocks.requireUser.mockResolvedValue({
    uid: 'user-1',
    email: 'fan@example.com',
    claims: { email: 'fan@example.com', email_verified: true, name: 'Fan Example' },
  });
  mocks.authGetUser.mockResolvedValue({
    uid: 'user-1',
    email: 'fan@example.com',
    emailVerified: true,
    disabled: false,
  });
});

describe('Stripe supporter donations', () => {
  it('recovers paid checkout on return and deduplicates it against webhook delivery', async () => {
    mocks.stripeCheckoutRetrieve.mockResolvedValue(retrievedSession());
    const request = { method: 'GET', url: '/api/stripe/checkout-session?session_id=cs_test_recovery_1' };
    const first = await invoke(checkoutHandler, request);
    const replay = await invoke(checkoutHandler, request);
    const webhook = await sendStripeWebhook(paidSession({ id: 'cs_test_recovery_1' }));
    expect(first).toMatchObject({ statusCode: 200, headers: { 'Cache-Control': 'no-store' }, json: {
      fulfilled: true, paymentStatus: 'paid', supporter: { active: true },
    } });
    expect(replay.json.fulfilled).toBe(true);
    expect(webhook.statusCode).toBe(200);
    expect(contributionRecords()).toHaveLength(1);
    expect(first.json).not.toHaveProperty('clientSecret');
    expect(first.json.supporter).not.toHaveProperty('supportEmailHash');
    expect(mocks.stripeCheckoutRetrieve).toHaveBeenCalledWith('cs_test_recovery_1', { expand: ['payment_intent.latest_charge'] });
  });

  it('does not fulfill delayed unpaid checkout, then recovers when Stripe marks it paid', async () => {
    const session = retrievedSession();
    mocks.stripeCheckoutRetrieve.mockResolvedValue({ ...session, payment_status: 'unpaid' });
    const request = { method: 'GET', url: '/api/stripe/checkout-session?session_id=cs_test_recovery_1' };
    const waiting = await invoke(checkoutHandler, request);
    expect(waiting.json).toMatchObject({ fulfilled: false, paymentStatus: 'unpaid' });
    expect(mocks.setCalls).toHaveLength(0);
    mocks.stripeCheckoutRetrieve.mockResolvedValue(session);
    const paid = await invoke(checkoutHandler, request);
    expect(paid.json.fulfilled).toBe(true);
  });

  it('blocks a different account from recovering a Checkout Session', async () => {
    mocks.stripeCheckoutRetrieve.mockResolvedValue(retrievedSession({ uid: 'other-user' }));
    const out = await invoke(checkoutHandler, { method: 'GET', url: '/api/stripe/checkout-session?session_id=cs_test_recovery_1' });
    expect(out).toMatchObject({ statusCode: 403, json: { error: 'checkout_session_not_owned' } });
    expect(mocks.setCalls).toHaveLength(0);
  });

  it('refuses return recovery if current refund evidence is unavailable', async () => {
    mocks.stripeCheckoutRetrieve.mockResolvedValue({ ...retrievedSession(), payment_intent: 'pi_test_1' });
    const out = await invoke(checkoutHandler, { method: 'GET', url: '/api/stripe/checkout-session?session_id=cs_test_recovery_1' });
    expect(out).toMatchObject({ statusCode: 502, json: { error: 'checkout_provider_unavailable' } });
    expect(mocks.setCalls).toHaveLength(0);
  });

  it('does not restore a refunded payment even before its refund webhook arrives', async () => {
    const session = retrievedSession();
    session.payment_intent.latest_charge.amount_refunded = session.amount_total;
    mocks.stripeCheckoutRetrieve.mockResolvedValue(session);
    const request = { method: 'GET', url: '/api/stripe/checkout-session?session_id=cs_test_recovery_1' };
    const recovered = await invoke(checkoutHandler, request);
    await sendStripeWebhook(paidSession({ id: 'cs_test_recovery_1' }));
    const replay = await invoke(checkoutHandler, request);
    expect(recovered.json).toMatchObject({ fulfilled: false, paymentStatus: 'refunded' });
    expect(replay.json.fulfilled).toBe(false);
    expect(contributionRecords()).toHaveLength(1);
    expect(mocks.docs.get('users/user-1').supporter.active).toBe(false);
  });

  it.each(['purpose', 'currency', 'mode', 'identity'])('does not unlock an unrelated or mismatched %s Checkout payment', async (field) => {
    const event = paidSession();
    if (field === 'purpose') event.data.object.metadata.entitlement = 'another_product';
    if (field === 'currency') event.data.object.currency = 'jpy';
    if (field === 'mode') event.data.object.mode = 'subscription';
    if (field === 'identity') event.data.object.client_reference_id = 'other-user';
    const out = await sendStripeWebhook(event);
    expect(out.json.status).toBe('ignored');
    expect(mocks.docs.get('users/user-1')?.supporter?.active).not.toBe(true);
    expect(contributionRecords()).toHaveLength(0);
  });

  it('returns stable errors for invalid, missing, and unavailable Checkout sessions', async () => {
    const malformed = await invoke(checkoutHandler, { method: 'GET', url: '/api/stripe/checkout-session?session_id=invalid' });
    expect(malformed.statusCode).toBe(400);
    expect(mocks.stripeCheckoutRetrieve).not.toHaveBeenCalled();
    mocks.stripeCheckoutRetrieve.mockRejectedValueOnce({ code: 'resource_missing' });
    expect((await invoke(checkoutHandler, { method: 'GET', url: '/api/stripe/checkout-session?session_id=cs_test_missing_session' })).statusCode).toBe(404);
    mocks.stripeCheckoutRetrieve.mockRejectedValueOnce({ type: 'StripeConnectionError', message: 'secret detail' });
    const unavailable = await invoke(checkoutHandler, { method: 'GET', url: '/api/stripe/checkout-session?session_id=cs_test_missing_session' });
    expect(unavailable).toMatchObject({ statusCode: 502, json: { error: 'checkout_provider_unavailable', retryable: true } });
    expect(JSON.stringify(unavailable.json)).not.toContain('secret detail');
  });

  it('keeps the first committed free language when a stale caller tries to lock another', async () => {
    mocks.docs.set('users/user-1', { freeTargetLanguage: 'en', targetLanguage: 'en' });
    await expect(assertTargetLanguageAccess({ uid: 'user-1', profile: {}, requestedLanguage: 'fr', allowLock: true })).rejects.toMatchObject({
      status: 403, message: 'language_unlock_required', detail: { donationRequired: true, freeTargetLanguage: 'en' },
    });
    const profile = await backfillFreeTargetLanguage('user-1', { targetLanguage: 'fr' });
    expect(profile.freeTargetLanguage).toBe('en');
    expect(mocks.docs.get('users/user-1').freeTargetLanguage).toBe('en');
  });

  it('keeps initial placement free, gates completed placement, and lets active supporters retake', () => {
    expect(assertPlacementRetakeAccess({ profile: { cefrSource: 'a0_self_start' } }).retake).toBe(false);
    for (const completed of [{ cefrSource: 'placement' }, { placementEvidence: { auditId: 'completed-1' }, cefrSource: 'self' }, { placementCompletedAt: 'now' }]) {
      expect(() => assertPlacementRetakeAccess({ profile: completed })).toThrow('placement_retake_unlock_required');
      expect(assertPlacementRetakeAccess({ profile: { ...completed, supporter: { active: true } } }).retake).toBe(true);
      expect(() => assertPlacementRetakeAccess({ profile: { supporter: { active: false } }, track: completed })).toThrow('placement_retake_unlock_required');
    }
  });

  it('does not transfer an account-bound donation through a recycled verified email', async () => {
    const hash = supportHash('fan@example.com');
    mocks.docs.set(`supportClaims/${hash}`, { active: true, matchedUid: 'original-donor', amountCents: 100, source: 'stripe' });
    const out = await invoke(claimHandler, { method: 'POST' });
    expect(out.json).toMatchObject({ matched: false, claimStatus: 'not_found', supporter: { active: false } });
    expect(mocks.docs.get(`supportClaims/${hash}`).matchedUid).toBe('original-donor');
    expect(mocks.docs.has(externalRefPath('user-1', `supportClaims/${hash}`))).toBe(false);
  });

  it('preserves completed placement access history when a learner self-selects another level', async () => {
    mocks.docs.set('users/user-1', { targetLanguage: 'en', freeTargetLanguage: 'en', nativeLanguage: 'es', cefrLevel: 'A2', cefrSource: 'placement' });
    const out = await invoke(meHandler, { method: 'PATCH', body: { cefrLevel: 'A1' } });
    expect(out.statusCode).toBe(200);
    expect(mocks.docs.get('users/user-1')).toMatchObject({ cefrSource: 'self', placementCompletedAt: 'server-time' });
    expect(out.json.profile.placementAccess).toEqual({ hasCompleted: true, canStart: false, retakeRequiresDonation: true });
  });

  it('creates an embedded Stripe Checkout Session with donation metadata', async () => {
    const out = await invoke(checkoutHandler, {
      method: 'POST',
      headers: { origin: 'https://hablaya.cloud', authorization: 'Bearer token', host: 'hablaya.cloud' },
      body: { amountCents: 500, reason: 'settings', returnPath: '/app.html#you', requestId: 'checkout-test-0001' },
    });

    expect(out.statusCode).toBe(200);
    expect(out.json).toMatchObject({ clientSecret: 'cs_secret_mock', sessionId: 'cs_test_created' });
    expect(mocks.stripeCheckoutCreate).toHaveBeenCalledWith(expect.objectContaining({
      mode: 'payment',
      ui_mode: 'embedded_page',
      redirect_on_completion: 'always',
      integration_identifier: expect.stringMatching(/^hablaya_support_[a-z]{8}$/),
      submit_type: 'donate',
      customer_email: 'fan@example.com',
      client_reference_id: 'user-1',
      metadata: expect.objectContaining({
        uid: 'user-1',
        emailHash: supportHash('fan@example.com'),
        entitlement: 'ai_practice_language_switching',
        reason: 'settings',
      }),
      line_items: [expect.objectContaining({
        price_data: expect.objectContaining({ currency: 'usd', unit_amount: 500 }),
      })],
    }), { idempotencyKey: 'donation:user-1:checkout-test-0001' });
  });

  it('keeps Checkout return URLs on the configured origin', async () => {
    const maliciousPaths = [
      '/\\\\evil.example/path',
      '/%5c%5cevil.example/path',
    ];
    for (const [index, returnPath] of maliciousPaths.entries()) {
      const out = await invoke(checkoutHandler, {
        method: 'POST',
        headers: { origin: 'https://hablaya.cloud', authorization: 'Bearer token' },
        body: {
          amountCents: 100,
          returnPath,
          requestId: `checkout-safe-return-${index}`,
        },
      });
      expect(out.statusCode).toBe(200);
      const options = mocks.stripeCheckoutCreate.mock.calls.at(-1)[0];
      const returnUrl = new URL(options.return_url);
      expect(returnUrl.origin).toBe('https://hablaya.cloud');
      expect(returnUrl.pathname).toBe('/app.html');
      expect(returnUrl.hash).toBe('#today');
    }

    const legitimate = await invoke(checkoutHandler, {
      method: 'POST',
      headers: { origin: 'https://hablaya.cloud', authorization: 'Bearer token' },
      body: {
        amountCents: 100,
        returnPath: '/app.html?entry=onboarding#learn',
        requestId: 'checkout-safe-return-legit',
      },
    });
    expect(legitimate.statusCode).toBe(200);
    const returnUrl = new URL(mocks.stripeCheckoutCreate.mock.calls.at(-1)[0].return_url);
    expect(returnUrl.origin).toBe('https://hablaya.cloud');
    expect(returnUrl.pathname).toBe('/app.html');
    expect(returnUrl.searchParams.get('entry')).toBe('onboarding');
    expect(returnUrl.searchParams.get('stripeDonation')).toBe('complete');
    expect(returnUrl.hash).toBe('#learn');
  });

  it('rejects invalid donation amounts before calling Stripe', async () => {
    const out = await invoke(checkoutHandler, {
      method: 'POST',
      headers: { origin: 'https://hablaya.cloud', authorization: 'Bearer token' },
      body: { amountCents: 99 },
    });

    expect(out.statusCode).toBe(400);
    expect(out.json).toMatchObject({ error: 'invalid_donation_amount', minAmountCents: 100 });
    expect(mocks.stripeCheckoutCreate).not.toHaveBeenCalled();
  });

  it('keeps the public US$1 minimum when a lower env value is misconfigured', async () => {
    process.env.STRIPE_DONATION_MIN_CENTS = '25';

    const out = await invoke(checkoutHandler, {
      method: 'POST',
      headers: { origin: 'https://hablaya.cloud', authorization: 'Bearer token' },
      body: { amountCents: 99, requestId: 'checkout-test-floor' },
    });

    expect(out.statusCode).toBe(400);
    expect(out.json).toMatchObject({ error: 'invalid_donation_amount', minAmountCents: 100 });
    expect(mocks.stripeCheckoutCreate).not.toHaveBeenCalled();
  });

  it('fails closed with a stable checkout error when email hashing is unavailable', async () => {
    delete process.env.SUPPORT_EMAIL_HASH_SALT;

    const out = await invoke(checkoutHandler, {
      method: 'POST',
      headers: { origin: 'https://hablaya.cloud', authorization: 'Bearer token' },
      body: { amountCents: 100, requestId: 'checkout-test-no-hash' },
    });

    expect(out.statusCode).toBe(503);
    expect(out.json).toEqual({ error: 'checkout_provider_unavailable', retryable: false });
    expect(JSON.stringify(out.json)).not.toContain('hash_salt');
    expect(mocks.stripeCheckoutCreate).not.toHaveBeenCalled();
  });

  it('accepts a valid Stripe webhook and creates idempotent support records', async () => {
    const out = await sendStripeWebhook(paidSession({ eventId: 'evt_paid_1', amount: 100 }));
    const emailHash = supportHash('fan@example.com');

    expect(out.statusCode).toBe(200);
    expect(out.json).toMatchObject({ ok: true, duplicate: false, status: 'eligible' });
    expect(mocks.docs.get('supportEvents/stripe_evt_paid_1')).toMatchObject({
      source: 'stripe',
      kind: 'support',
      status: 'eligible',
      emailHash,
      amountCents: 100,
      currency: 'USD',
      matchedUid: 'user-1',
    });
    expect(mocks.docs.get(`supportClaims/${emailHash}`)).toMatchObject({
      active: true,
      source: 'stripe',
      lifetime: true,
      amountCents: 100,
      currency: 'USD',
      matchedUid: 'user-1',
    });
    expect(mocks.docs.get('users/user-1').supporter).toMatchObject({
      active: true,
      source: 'stripe',
      lifetime: true,
      amountCents: 100,
      currency: 'USD',
    });

    const storedEvent = mocks.docs.get('supportEvents/stripe_evt_paid_1');
    const contributionPath = `supportEvents/stripe_contribution_${storedEvent.contributionKey}`;
    const deletionInventory = [
      { path: 'supportEvents/stripe_evt_paid_1', kind: 'support_event' },
      { path: contributionPath, kind: 'support_contribution' },
      { path: `supportClaims/${emailHash}`, kind: 'support_claim' },
    ];
    const deletionInventoryPaths = deletionInventory.map((entry) => externalRefPath('user-1', entry.path));
    const transactionSetPaths = new Set(
      mocks.txOps.filter((op) => op.op === 'set').map((op) => op.path),
    );
    const directSetPaths = new Set(
      mocks.directOps.filter((op) => op.op === 'set').map((op) => op.path),
    );
    for (const entry of deletionInventory) {
      expect(mocks.docs.get(externalRefPath('user-1', entry.path))).toMatchObject(entry);
    }
    for (const path of deletionInventoryPaths) {
      expect(transactionSetPaths).toContain(path);
      expect(directSetPaths).not.toContain(path);
    }

    // Recreate the legacy/post-commit-failure state: business rows exist, but
    // none of their user-scoped deletion-ledger references survived. A Stripe
    // retry must repair the inventory even though the event is a duplicate.
    for (const entry of deletionInventory) {
      mocks.docs.delete(externalRefPath('user-1', entry.path));
    }

    const duplicate = await sendStripeWebhook(paidSession({ eventId: 'evt_paid_1', amount: 100 }));
    expect(duplicate.statusCode).toBe(200);
    expect(duplicate.json).toMatchObject({ ok: true, duplicate: true, eventId: 'stripe_evt_paid_1' });
    for (const entry of deletionInventory) {
      expect(mocks.docs.get(externalRefPath('user-1', entry.path))).toMatchObject(entry);
    }
  });

  it('ignores path-shaped webhook identity without creating a transferable paid claim', async () => {
    const event = paidSession({ eventId: 'evt_bad_metadata' });
    event.data.object.metadata.uid = 'users/other-user';
    event.data.object.metadata.emailHash = '../not-a-hash';

    const out = await sendStripeWebhook(event);
    const emailHash = supportHash('fan@example.com');

    expect(out.statusCode).toBe(200);
    expect(out.json).toMatchObject({ status: 'ignored', matchedUid: null });
    expect(mocks.docs.has(`supportClaims/${emailHash}`)).toBe(false);
    expect([...mocks.docs.keys()].some((path) => path.includes('not-a-hash') || path.includes('other-user'))).toBe(false);
  });

  it('rejects invalid Stripe webhook signatures without writing Firestore records', async () => {
    const out = await sendStripeWebhook(paidSession({ eventId: 'evt_bad' }), 'invalid');

    expect(out.statusCode).toBe(400);
    expect(out.json).toEqual({ error: 'invalid_signature' });
    expect(mocks.setCalls).toHaveLength(0);
  });

  it('returns a stable public error when Stripe webhook config is unavailable', async () => {
    delete process.env.STRIPE_SECRET_KEY;

    const out = await sendStripeWebhook(paidSession({ eventId: 'evt_no_secret' }));

    expect(out.statusCode).toBe(503);
    expect(out.json).toEqual({ error: 'stripe_webhook_unavailable' });
    expect(JSON.stringify(out.json)).not.toContain('stripe_config_missing');
    expect(mocks.setCalls).toHaveLength(0);
  });

  it('does not unlock below USD 1 but unlocks USD 1 or more', async () => {
    const below = await sendStripeWebhook(paidSession({ eventId: 'evt_99', amount: 99 }));
    const emailHash = supportHash('fan@example.com');

    expect(below.statusCode).toBe(200);
    expect(below.json).toMatchObject({ status: 'ignored' });
    expect(mocks.docs.get('supportEvents/stripe_evt_99')).toMatchObject({
      status: 'ignored',
      amountCents: 99,
    });
    expect(mocks.docs.has(`supportClaims/${emailHash}`)).toBe(false);

    const exact = await sendStripeWebhook(paidSession({ eventId: 'evt_100', amount: 100 }));
    expect(exact.statusCode).toBe(200);
    expect(exact.json).toMatchObject({ status: 'eligible' });
    expect(mocks.docs.get(`supportClaims/${emailHash}`)).toMatchObject({ active: true, amountCents: 100 });
  });

  it('revokes supporter status when a full Stripe refund arrives', async () => {
    await sendStripeWebhook(paidSession({ eventId: 'evt_refundable', paymentIntent: 'pi_refund' }));
    expect(mocks.docs.get('users/user-1').supporter).toMatchObject({
      active: true,
      source: 'stripe',
      lifetime: true,
    });

    const out = await sendStripeWebhook(fullRefund({ eventId: 'evt_refund_1', paymentIntent: 'pi_refund' }));
    const emailHash = supportHash('fan@example.com');

    expect(out.statusCode).toBe(200);
    expect(out.json).toMatchObject({ status: 'refund', matchedUid: 'user-1' });
    expect(mocks.docs.get(`supportClaims/${emailHash}`)).toMatchObject({
      active: false,
      matchedUid: 'user-1',
    });
    expect(mocks.docs.get('users/user-1').supporter).toMatchObject({
      active: false,
      source: 'stripe',
      lifetime: false,
      supportEmailHash: emailHash,
    });
  });

  it('keeps a second contribution active when the first contribution is refunded', async () => {
    await sendStripeWebhook(paidSession({
      id: 'cs_contribution_a',
      eventId: 'evt_paid_a',
      amount: 100,
      paymentIntent: 'pi_contribution_a',
    }));
    await sendStripeWebhook(paidSession({
      id: 'cs_contribution_b',
      eventId: 'evt_paid_b',
      amount: 500,
      paymentIntent: 'pi_contribution_b',
    }));

    const refund = await sendStripeWebhook(fullRefund({
      eventId: 'evt_refund_a',
      paymentIntent: 'pi_contribution_a',
    }));
    const emailHash = supportHash('fan@example.com');
    const claim = mocks.docs.get(`supportClaims/${emailHash}`);

    expect(refund.statusCode).toBe(200);
    expect(claim).toMatchObject({
      active: true,
      eventId: 'stripe_evt_paid_b',
      amountCents: 500,
      currency: 'USD',
      contributionLedgerMode: 'per_contribution_records',
      contributionLedgerVersion: 2,
    });
    expect(claim).not.toHaveProperty('contributions');
    expect(contributionRecords()).toEqual(expect.arrayContaining([
      expect.objectContaining({
        providerPaymentIntentId: 'pi_contribution_a',
        eligible: true,
        refunded: true,
      }),
      expect.objectContaining({
        providerPaymentIntentId: 'pi_contribution_b',
        eligible: true,
        refunded: false,
      }),
    ]));
    expect(mocks.docs.get('users/user-1').supporter).toMatchObject({
      active: true,
      supportEventId: 'stripe_evt_paid_b',
      amountCents: 500,
    });
  });

  it('keeps the newer-email contribution active when an earlier-email payment is refunded', async () => {
    const earlierEmail = 'fan-old@example.com';
    const newerEmail = 'fan-new@example.com';
    const earlierHash = supportHash(earlierEmail);
    const newerHash = supportHash(newerEmail);

    const [earlier, newer] = await Promise.all([
      recordStripeSupportEvent(directPaidEvent({
        id: 'cs_email_old',
        eventId: 'evt_email_old_paid',
        email: earlierEmail,
        paymentIntent: 'pi_email_old',
        amount: 100,
      })),
      recordStripeSupportEvent(directPaidEvent({
        id: 'cs_email_new',
        eventId: 'evt_email_new_paid',
        email: newerEmail,
        paymentIntent: 'pi_email_new',
        amount: 700,
      })),
    ]);

    expect(earlier).toMatchObject({ ok: true, status: 'eligible', matchedUid: 'user-1' });
    expect(newer).toMatchObject({ ok: true, status: 'eligible', matchedUid: 'user-1' });
    expect(mocks.docs.get(`supportClaims/${earlierHash}`)).toMatchObject({ active: true, matchedUid: 'user-1' });
    expect(mocks.docs.get(`supportClaims/${newerHash}`)).toMatchObject({ active: true, matchedUid: 'user-1' });

    const refund = await recordStripeSupportEvent(directRefundEvent({
      eventId: 'evt_email_old_refund',
      email: earlierEmail,
      paymentIntent: 'pi_email_old',
    }));

    expect(refund).toMatchObject({ ok: true, status: 'refund', matchedUid: 'user-1' });
    expect(mocks.docs.get(`supportClaims/${earlierHash}`)).toMatchObject({ active: false });
    expect(mocks.docs.get(`supportClaims/${newerHash}`)).toMatchObject({ active: true });
    expect(mocks.docs.get('users/user-1').supporter).toMatchObject({
      active: true,
      supportEmailHash: newerHash,
      supportEventId: 'stripe_evt_email_new_paid',
      amountCents: 700,
    });
    expect(mocks.txOps).toContainEqual({ op: 'get', path: 'users/user-1' });
  });

  it('keeps reconciliation work bounded while retaining one audit record per contribution', async () => {
    const contributionTotal = 12;
    for (let index = 0; index < contributionTotal; index += 1) {
      await recordStripeSupportEvent(directPaidEvent({
        id: `cs_bounded_${index}`,
        eventId: `evt_bounded_${String(index).padStart(2, '0')}`,
        paymentIntent: `pi_bounded_${index}`,
        amount: 100 + index,
      }));
    }

    const emailHash = supportHash('fan@example.com');
    const claim = mocks.docs.get(`supportClaims/${emailHash}`);
    const providerEvents = [...mocks.docs.entries()]
      .filter(([path, data]) => /^supportEvents\/stripe_evt_bounded_/.test(path)
        && data?.recordType === 'provider_event');
    const reconciliationQueries = mocks.queries.filter((query) =>
      (query.path === 'supportEvents' || query.path === 'supportClaims')
      && query.conditions.some(({ field }) => field === 'active' || field === 'eligible'));

    expect(claim).toMatchObject({
      active: true,
      contributionLedgerMode: 'per_contribution_records',
      contributionLedgerVersion: 2,
    });
    expect(claim).not.toHaveProperty('contributions');
    expect(contributionRecords()).toHaveLength(contributionTotal);
    expect(providerEvents).toHaveLength(contributionTotal);
    expect(reconciliationQueries.length).toBeGreaterThan(0);
    expect(reconciliationQueries.every(({ limit, resultCount }) => limit === 2 && resultCount <= 2)).toBe(true);
  });

  it('does not let a late paid event reactivate a contribution already refunded', async () => {
    const refund = await sendStripeWebhook(fullRefund({
      eventId: 'evt_refund_before_paid',
      paymentIntent: 'pi_refund_before_paid',
    }));
    expect(refund.statusCode).toBe(200);

    const paid = await sendStripeWebhook(paidSession({
      id: 'cs_late_paid',
      eventId: 'evt_late_paid',
      amount: 500,
      paymentIntent: 'pi_refund_before_paid',
    }));
    const emailHash = supportHash('fan@example.com');
    const claim = mocks.docs.get(`supportClaims/${emailHash}`);

    expect(paid.statusCode).toBe(200);
    expect(paid.json).toMatchObject({ status: 'eligible' });
    expect(claim).toMatchObject({
      active: false,
      revokeEventId: 'stripe_evt_refund_before_paid',
      contributionLedgerMode: 'per_contribution_records',
    });
    expect(claim).not.toHaveProperty('contributions');
    expect(contributionRecords()).toEqual([
      expect.objectContaining({
        providerPaymentIntentId: 'pi_refund_before_paid',
        eligible: true,
        refunded: true,
        paidEventId: 'stripe_evt_late_paid',
        refundEventId: 'stripe_evt_refund_before_paid',
      }),
    ]);
    expect(mocks.docs.get('users/user-1').supporter).toMatchObject({
      active: false,
      revokeEventId: 'stripe_evt_refund_before_paid',
    });
  });

  it('lets a logged-in user claim a same-email Stripe donation idempotently', async () => {
    const emailHash = supportHash('fan@example.com');
    mocks.docs.set(`supportClaims/${emailHash}`, {
      active: true,
      source: 'stripe',
      lifetime: true,
      eventId: 'stripe_evt_claim',
      amountCents: 300,
      currency: 'USD',
    });

    const first = await invoke(claimHandler, {
      method: 'POST',
      headers: { origin: 'https://hablaya.cloud', authorization: 'Bearer token' },
      body: {},
    });
    const second = await invoke(claimHandler, {
      method: 'POST',
      headers: { origin: 'https://hablaya.cloud', authorization: 'Bearer token' },
      body: {},
    });

    expect(first.statusCode).toBe(200);
    expect(second.statusCode).toBe(200);
    expect(first.json).toMatchObject({
      ok: true,
      matched: true,
      claimStatus: 'matched',
      supporter: { active: true },
    });
    expect(second.json).toMatchObject({
      ok: true,
      matched: true,
      claimStatus: 'matched',
      supporter: { active: true },
    });
    expect(JSON.stringify(first.json)).not.toContain(emailHash);
    expect(mocks.docs.get('users/user-1').supporter).toMatchObject({
      active: true,
      source: 'stripe',
      amountCents: 300,
      currency: 'USD',
    });
  });

  it('materializes a claim and its user status in one transaction', async () => {
    const emailHash = supportHash('fan@example.com');
    mocks.docs.set(`supportClaims/${emailHash}`, {
      active: true,
      source: 'stripe',
      lifetime: true,
      eventId: 'stripe_evt_atomic_claim',
      amountCents: 250,
      currency: 'USD',
    });

    const out = await invoke(claimHandler, {
      method: 'POST',
      headers: { origin: 'https://hablaya.cloud', authorization: 'Bearer token' },
      body: {},
    });

    const materializationPaths = new Set(['users/user-1', `supportClaims/${emailHash}`]);
    expect(out.statusCode).toBe(200);
    expect(out.json).toMatchObject({ matched: true, claimStatus: 'matched' });
    expect(mocks.directOps.filter(({ path }) => materializationPaths.has(path))).toEqual([]);
    expect(mocks.txOps).toEqual(expect.arrayContaining([
      { op: 'get', path: 'users/user-1' },
      { op: 'get', path: `supportClaims/${emailHash}` },
      { op: 'set', path: 'users/user-1' },
      { op: 'set', path: `supportClaims/${emailHash}` },
    ]));

    const replay = await invoke(claimHandler, {
      method: 'POST',
      headers: { origin: 'https://hablaya.cloud', authorization: 'Bearer token' },
      body: {},
    });
    expect(replay.statusCode).toBe(200);
    expect(replay.json).toMatchObject({
      matched: true, claimStatus: 'matched', supporter: { active: true },
    });
    expect(mocks.docs.get(`supportClaims/${emailHash}`)).toMatchObject({
      active: true, matchedUid: 'user-1',
    });
    expect(mocks.authGetUser).toHaveBeenCalledTimes(2);
  });

  it('never materializes a paid email claim for an unverified current Auth address', async () => {
    const emailHash = supportHash('fan@example.com');
    mocks.docs.set(`supportClaims/${emailHash}`, {
      active: true,
      source: 'stripe',
      lifetime: true,
      eventId: 'stripe_evt_unverified_claim',
      amountCents: 250,
      currency: 'USD',
    });
    mocks.authGetUser.mockResolvedValue({
      uid: 'user-1', email: 'fan@example.com', emailVerified: false, disabled: false,
    });

    const out = await invoke(claimHandler, {
      method: 'POST',
      headers: { origin: 'https://hablaya.cloud', authorization: 'Bearer token' },
      body: {},
    });

    expect(out.statusCode).toBe(403);
    expect(out.json).toEqual({ error: 'verified_email_required' });
    expect(mocks.docs.has('users/user-1')).toBe(false);
    expect(mocks.docs.get(`supportClaims/${emailHash}`)).not.toHaveProperty('matchedUid');
  });

  it('does not let an inactive new-email claim erase an older active claim for the same UID', async () => {
    const oldEmail = 'fan-old@example.com';
    const newEmail = 'fan-new@example.com';
    const oldHash = supportHash(oldEmail);
    const newHash = supportHash(newEmail);
    mocks.requireUser.mockResolvedValue({
      uid: 'user-1',
      email: newEmail,
      claims: { email: newEmail, email_verified: true, name: 'Fan Example' },
    });
    mocks.authGetUser.mockResolvedValue({
      uid: 'user-1', email: newEmail, emailVerified: true, disabled: false,
    });
    mocks.docs.set(`supportClaims/${oldHash}`, {
      active: true,
      source: 'stripe',
      lifetime: true,
      eventId: 'stripe_evt_old_email_active',
      amountCents: 600,
      currency: 'USD',
      since: '2026-08-20T00:00:00.000Z',
      matchedUid: 'user-1',
    });
    mocks.docs.set(`supportClaims/${newHash}`, {
      active: false,
      source: 'stripe',
      lifetime: false,
      revokeEventId: 'stripe_evt_new_email_refunded',
      revokedAt: '2026-08-21T00:00:00.000Z',
    });
    mocks.docs.set('users/user-1', {
      supportEmailHash: oldHash,
      supporter: {
        active: true,
        source: 'stripe',
        lifetime: true,
        supportEmailHash: oldHash,
        amountCents: 600,
        currency: 'USD',
      },
    });

    const out = await invoke(claimHandler, {
      method: 'POST',
      headers: { origin: 'https://hablaya.cloud', authorization: 'Bearer token' },
      body: {},
    });

    expect(out.statusCode).toBe(200);
    expect(out.json).toMatchObject({
      matched: true,
      claimStatus: 'already_active',
      supporter: { active: true, amountCents: 600, currency: 'USD' },
    });
    expect(mocks.docs.get(`supportClaims/${newHash}`)).toMatchObject({
      active: false,
      matchedUid: 'user-1',
    });
    expect(mocks.docs.get('users/user-1')).toMatchObject({
      supportEmailHash: newHash,
      supporter: {
        active: true,
        supportEmailHash: oldHash,
        supportEventId: 'stripe_evt_old_email_active',
      },
    });
  });

  it('returns explicit not-found and inactive claim states without exposing the email hash', async () => {
    const emailHash = supportHash('fan@example.com');

    const notFound = await invoke(claimHandler, {
      method: 'POST',
      headers: { origin: 'https://hablaya.cloud', authorization: 'Bearer token' },
      body: {},
    });

    expect(notFound.statusCode).toBe(200);
    expect(notFound.json).toMatchObject({
      matched: false,
      claimStatus: 'not_found',
      supporter: { active: false },
    });
    expect(JSON.stringify(notFound.json)).not.toContain(emailHash);

    mocks.docs.set(`supportClaims/${emailHash}`, {
      active: false,
      source: 'stripe',
      lifetime: false,
      eventId: 'stripe_evt_refunded',
      revokedAt: 'server-time',
    });
    const inactive = await invoke(claimHandler, {
      method: 'POST',
      headers: { origin: 'https://hablaya.cloud', authorization: 'Bearer token' },
      body: {},
    });

    expect(inactive.statusCode).toBe(200);
    expect(inactive.json).toMatchObject({
      matched: false,
      claimStatus: 'inactive',
      supporter: { active: false },
    });
    expect(JSON.stringify(inactive.json)).not.toContain(emailHash);
  });

  it('reports an already-active account even when no current-email claim document exists', async () => {
    mocks.docs.set('users/user-1', {
      supporter: { active: true, source: 'stripe', lifetime: true, amountCents: 100, currency: 'USD' },
    });

    const out = await invoke(claimHandler, {
      method: 'POST',
      headers: { origin: 'https://hablaya.cloud', authorization: 'Bearer token' },
      body: {},
    });

    expect(out.statusCode).toBe(200);
    expect(out.json).toMatchObject({
      matched: true,
      claimStatus: 'already_active',
      supporter: { active: true },
    });
  });

  it('fails closed with a stable claim error when the durable hash salt is unavailable', async () => {
    delete process.env.SUPPORT_EMAIL_HASH_SALT;

    const out = await invoke(claimHandler, {
      method: 'POST',
      headers: { origin: 'https://hablaya.cloud', authorization: 'Bearer token' },
      body: {},
    });

    expect(out.statusCode).toBe(503);
    expect(out.json).toEqual({ error: 'support_claim_unavailable', retryable: true });
    expect(JSON.stringify(out.json)).not.toContain('hash_salt');
  });

  it('applies a pending Stripe claim during post-signin', async () => {
    const emailHash = supportHash('fan@example.com');
    mocks.docs.set(`supportClaims/${emailHash}`, {
      active: true,
      source: 'stripe',
      lifetime: true,
      eventId: 'stripe_evt_presignin',
      amountCents: 100,
      currency: 'USD',
    });

    const out = await invoke(postSigninHandler, {
      method: 'POST',
      headers: { origin: 'https://hablaya.cloud', authorization: 'Bearer token' },
      body: {},
    });

    expect(out.statusCode).toBe(200);
    expect(out.json.supporter).toMatchObject({
      active: true,
      source: 'stripe',
      lifetime: true,
      amountCents: 100,
      currency: 'USD',
    });
  });

  it('keeps automatic post-signin reconciliation fail-closed for an unverified address', async () => {
    const emailHash = supportHash('fan@example.com');
    mocks.docs.set(`supportClaims/${emailHash}`, {
      active: true,
      source: 'stripe',
      lifetime: true,
      eventId: 'stripe_evt_unverified_post_signin',
      amountCents: 100,
      currency: 'USD',
    });
    mocks.authGetUser.mockResolvedValue({
      uid: 'user-1', email: 'fan@example.com', emailVerified: false, disabled: false,
    });

    const out = await invoke(postSigninHandler, {
      method: 'POST',
      headers: { origin: 'https://hablaya.cloud', authorization: 'Bearer token' },
      body: {},
    });

    expect(out.statusCode).toBe(200);
    expect(out.json.supporter).toEqual({ active: false });
    expect(mocks.docs.get('users/user-1')?.supporter).not.toMatchObject({ active: true });
    expect(mocks.docs.get(`supportClaims/${emailHash}`)).not.toHaveProperty('matchedUid');
  });

  it('/api/me exposes minimal supporter and language-access fields', async () => {
    mocks.docs.set('users/user-1', {
      email: 'fan@example.com',
      supportEmailHash: supportHash('fan@example.com'),
      targetLanguage: 'en',
      nativeLanguage: 'es',
      supporter: {
        active: true,
        source: 'stripe',
        lifetime: true,
        amountCents: 100,
        currency: 'USD',
        supportEmailHash: supportHash('fan@example.com'),
        providerEventId: 'evt_secret',
      },
    });

    const out = await invoke(meHandler, {
      method: 'GET',
      headers: { origin: 'https://hablaya.cloud', authorization: 'Bearer token' },
    });

    expect(out.statusCode).toBe(200);
    expect(out.json.supporter).toEqual({
      active: true,
      source: 'stripe',
      lifetime: true,
      since: null,
      amountCents: 100,
      currency: 'USD',
    });
    expect(out.json.languageAccess).toMatchObject({ allLanguages: true, source: 'stripe' });
    expect(out.json).not.toHaveProperty('supportEmailHash');
    expect(out.json.supporter).not.toHaveProperty('supportEmailHash');
    expect(out.json.supporter).not.toHaveProperty('providerEventId');
  });

  it.each([false, true])('/api/me saves voice comfort with explicit target=%s without activating a track or invalidating its plan', async (explicitTarget) => {
    const tracks = await import('../lib/languageTracks.js');
    mocks.docs.set('users/user-1', { targetLanguage: 'en', activeTargetLanguage: 'en', nativeLanguage: 'es', freeTargetLanguage: 'en', cefrLevel: 'B2' });
    mocks.docs.set('users/user-1/languageTracks/en', { cefrLevel: 'B2', voicePreferences: { speechSpeed: 0.92, thinkingTimeMs: 1400, inputMode: 'push-to-talk' } });
    const result = await invoke(meHandler, { method: 'PATCH', body: { ...(explicitTarget ? { targetLanguage: 'en' } : {}), voicePreferences: { speechSpeed: 0.85 } } });
    expect(result.statusCode).toBe(200);
    expect(result.json.planStale).toBe(false);
    expect(mocks.docs.get('users/user-1/languageTracks/en')).toMatchObject({ cefrLevel: 'B2', voicePreferences: { speechSpeed: 0.85, thinkingTimeMs: 1400, inputMode: 'push-to-talk' } });
    expect(mocks.docs.get('users/user-1').voicePreferences).toEqual({ speechSpeed: 0.85, thinkingTimeMs: 1400, inputMode: 'push-to-talk' });
    expect(tracks.writeTrack).not.toHaveBeenCalled();
    expect(tracks.setActiveLanguageTrack).not.toHaveBeenCalled();
    expect(tracks.ensureLanguageTrack).not.toHaveBeenCalled();
    expect(mocks.docs.get('users/user-1').cefrLevel).toBe('B2');
    expect(mocks.docs.get('users/user-1')).not.toHaveProperty('planStaleAt');
    expect(mocks.docs.has('users/user-1/plan/current')).toBe(false);
    expect(mocks.txOps.filter(({ op }) => op === 'set').map(({ path }) => path)).toEqual(['users/user-1/languageTracks/en', 'users/user-1']);
  });

  it('/api/me preserves legacy learning evidence on its first voice comfort track write', async () => {
    mocks.docs.set('users/user-1', { targetLanguage: 'en', nativeLanguage: 'es', cefrLevel: 'C1', cefrSource: 'placement', cefrAssessedAt: 123, goals: ['travel'], placementEvidence: { speakingBand: 'B2' }, voicePreferences: { speechSpeed: 0.9 } });
    const result = await invoke(meHandler, { method: 'PATCH', body: { targetLanguage: 'en', voicePreferences: { thinkingTimeMs: 2000 } } });
    expect(result.statusCode).toBe(200);
    expect(mocks.docs.get('users/user-1/languageTracks/en')).toMatchObject({ cefrLevel: 'C1', cefrSource: 'placement', cefrAssessedAt: 123, goals: ['travel'], placementEvidence: { speakingBand: 'B2' }, voicePreferences: { speechSpeed: 0.9, thinkingTimeMs: 2000, inputMode: 'auto' } });
  });

  it.each([false, true])('/api/me rejects stale comfort language before writing (switch races transaction=%s)', async (racingSwitch) => {
    const original = { targetLanguage: 'en', activeTargetLanguage: 'en', nativeLanguage: 'es', cefrLevel: 'B2' };
    const switched = { ...original, targetLanguage: 'fr', activeTargetLanguage: 'fr', cefrLevel: 'A1', voicePreferences: { speechSpeed: 1.1 } };
    mocks.docs.set('users/user-1', racingSwitch ? original : switched);
    if (racingSwitch) mocks.beforeTransaction = () => mocks.docs.set('users/user-1', switched);
    const result = await invoke(meHandler, { method: 'PATCH', body: { targetLanguage: 'en', voicePreferences: { speechSpeed: 0.8 } } });
    expect(result.statusCode).toBe(409);
    expect(result.json.error).toBe('voice_preferences_target_changed');
    expect(mocks.setCalls).toEqual([]);
    expect(mocks.docs.get('users/user-1')).toEqual(switched);
  });

  it('/api/me merges comfort fields from the transaction snapshot after another control saved', async () => {
    mocks.docs.set('users/user-1', { targetLanguage: 'en', activeTargetLanguage: 'en' });
    mocks.docs.set('users/user-1/languageTracks/en', { voicePreferences: { speechSpeed: 0.9, thinkingTimeMs: 1000, inputMode: 'auto' } });
    mocks.beforeTransaction = () => mocks.docs.set('users/user-1/languageTracks/en', { voicePreferences: { speechSpeed: 0.9, thinkingTimeMs: 2300, inputMode: 'push-to-talk' } });
    const result = await invoke(meHandler, { method: 'PATCH', body: { targetLanguage: 'en', voicePreferences: { speechSpeed: 0.8 } } });
    expect(result.statusCode).toBe(200);
    expect(mocks.docs.get('users/user-1/languageTracks/en').voicePreferences).toEqual({ speechSpeed: 0.8, thinkingTimeMs: 2300, inputMode: 'push-to-talk' });
  });

  it.each([{ speechSpeed: 2 }, { thinkingTimeMs: '1000' }, { inputMode: 'always-record' }, { cefrLevel: 'C2' }])('/api/me rejects invalid voice preference %j before writing', async (voicePreferences) => {
    const result = await invoke(meHandler, { method: 'PATCH', body: { voicePreferences } });
    expect(result.statusCode).toBe(400);
    expect(mocks.setCalls).toHaveLength(0);
  });
});
