import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createHash } from 'node:crypto';
import { invoke } from './helpers/http.js';

const mocks = vi.hoisted(() => ({
  requireUser: vi.fn(async () => ({ uid: 'current-user' })),
  getUser: vi.fn(),
  generateEmailVerificationLink: vi.fn(),
  consume: vi.fn(async () => ({ allowed: true })),
  consumeIPSafe: vi.fn(async () => ({ allowed: true })),
  isEmailRecipientSuppressed: vi.fn(async () => false),
  deletionGet: vi.fn(async () => ({ exists: false })),
  suppressionLedgerGet: vi.fn(async () => ({ exists: false })),
  tokenDocs: new Map(),
  dbReadFailure: false,
  dbReadCount: 0,
  recordExternalRefInTransaction: vi.fn(),
  send: vi.fn(),
}));

vi.mock('../lib/auth-node.js', () => ({
  requireUser: mocks.requireUser,
  corsHeaders: vi.fn(() => ({})),
  jsonResponse: vi.fn((res, status, body, headers = {}) => {
    res.statusCode = status;
    for (const [key, value] of Object.entries(headers)) res.setHeader(key, value);
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.end(JSON.stringify(body));
  }),
  handleError: vi.fn((error, req, res) => {
    res.statusCode = Number(error?.status || 500);
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.end(JSON.stringify({ error: error?.message || 'internal_error' }));
  }),
}));

vi.mock('../lib/firebase-admin.js', () => ({
  adminAuth: () => ({
    getUser: mocks.getUser,
    generateEmailVerificationLink: mocks.generateEmailVerificationLink,
  }),
  db: () => ({
    doc: (path) => ({
      path,
      get: async () => {
        mocks.dbReadCount += 1;
        if (mocks.dbReadFailure) throw new Error('firestore_unavailable');
        if (path.startsWith('privacyDeletionJobs/')) return mocks.deletionGet();
        if (path.startsWith('emailRecipientSuppressions/')) return mocks.suppressionLedgerGet();
        const value = mocks.tokenDocs.get(path);
        return { exists: value !== undefined, data: () => value };
      },
    }),
    runTransaction: async (callback) => {
      if (mocks.dbReadFailure) throw new Error('firestore_unavailable');
      return callback({
        get: async (ref) => {
          mocks.dbReadCount += 1;
          if (mocks.dbReadFailure) throw new Error('firestore_unavailable');
          if (ref.path.startsWith('privacyDeletionJobs/')) return mocks.deletionGet();
          if (ref.path.startsWith('emailRecipientSuppressions/')) return mocks.suppressionLedgerGet();
          const value = mocks.tokenDocs.get(ref.path);
          return { exists: value !== undefined, data: () => value };
        },
        set: (ref, value, options = {}) => {
          const previous = mocks.tokenDocs.get(ref.path) || {};
          mocks.tokenDocs.set(ref.path, options.merge ? { ...previous, ...value } : value);
        },
      });
    },
  }),
}));

vi.mock('../lib/ratelimit.js', () => ({ consume: mocks.consume }));
vi.mock('../lib/ratelimit-ip.js', () => ({ consumeIPSafe: mocks.consumeIPSafe }));
vi.mock('../lib/email-suppression.js', () => ({
  emailRecipientHash: (email) => createHash('sha256')
    .update(String(email || '').trim().toLowerCase(), 'utf8')
    .digest('hex'),
  isEmailRecipientSuppressed: mocks.isEmailRecipientSuppressed,
}));
vi.mock('../lib/external-refs.js', () => ({
  privacyDeletionJobDoc: vi.fn(() => ({
    path: 'privacyDeletionJobs/current-user',
    get: mocks.deletionGet,
  })),
  recordExternalRefInTransaction: mocks.recordExternalRefInTransaction,
}));
vi.mock('resend', () => ({
  Resend: class {
    constructor() {
      this.emails = { send: mocks.send };
    }
  },
}));

const handler = (await import('../api/auth/request-email-verification.js')).default;
const confirmHandler = (await import('../api/auth/confirm-email-verification.js')).default;
const {
  emailVerificationConfiguration,
  emailVerificationSiteOrigin,
} = await import('../lib/email-verification-config.js');
const {
  createEmailVerificationWrapperToken,
  EMAIL_VERIFICATION_WRAPPER_TTL_MS,
  emailVerificationWrapperUrl,
  inspectEmailVerificationWrapperToken,
  renderAccountVerificationEmail,
} = await import('../lib/account-email-verification.js');

const ENV_KEYS = [
  'EMAIL_VERIFICATION_ENABLED',
  'RESEND_API_KEY',
  'RESEND_WEBHOOK_SECRET',
  'RESEND_AUTH_FROM',
  'RESEND_FROM',
  'EMAIL_VERIFICATION_TOKEN_SECRET',
  'PUBLIC_SITE_URL',
  'FIREBASE_ADMIN_PROJECT_ID',
  'FIREBASE_ADMIN_CLIENT_EMAIL',
  'FIREBASE_ADMIN_PRIVATE_KEY',
  'PUBLIC_FIREBASE_API_KEY',
  'PUBLIC_FIREBASE_AUTH_DOMAIN',
  'PUBLIC_FIREBASE_PROJECT_ID',
  'PUBLIC_FIREBASE_STORAGE_BUCKET',
  'PUBLIC_FIREBASE_MSG_SENDER_ID',
  'PUBLIC_FIREBASE_APP_ID',
];
const originalEnv = Object.fromEntries(ENV_KEYS.map((key) => [key, process.env[key]]));

function enableVerification() {
  process.env.EMAIL_VERIFICATION_ENABLED = '1';
  process.env.RESEND_API_KEY = 're_test_private';
  process.env.RESEND_WEBHOOK_SECRET = 'whsec_test_private';
  process.env.RESEND_AUTH_FROM = 'HablaYa <verify@updates.hablaya.cloud>';
  process.env.EMAIL_VERIFICATION_TOKEN_SECRET = 'test-email-verification-secret-long-enough';
  process.env.PUBLIC_SITE_URL = 'https://hablaya.cloud';
  process.env.FIREBASE_ADMIN_PROJECT_ID = 'hablaya-test';
  process.env.FIREBASE_ADMIN_CLIENT_EMAIL = 'admin@hablaya-test.iam.gserviceaccount.com';
  process.env.FIREBASE_ADMIN_PRIVATE_KEY = 'private-test-value';
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.tokenDocs.clear();
  mocks.dbReadFailure = false;
  mocks.dbReadCount = 0;
  enableVerification();
  mocks.getUser.mockResolvedValue({
    uid: 'current-user',
    email: 'owner@example.test',
    emailVerified: false,
    disabled: false,
    providerData: [{ providerId: 'password' }],
  });
  mocks.generateEmailVerificationLink.mockResolvedValue(
    'https://hablaya-79760.firebaseapp.com/__/auth/action?mode=verifyEmail&oobCode=opaque-code',
  );
  mocks.send.mockResolvedValue({ data: { id: 'email-provider-id' } });
  mocks.isEmailRecipientSuppressed.mockResolvedValue(false);
  mocks.deletionGet.mockResolvedValue({ exists: false });
  mocks.suppressionLedgerGet.mockResolvedValue({ exists: false });
});

afterEach(() => {
  for (const key of ENV_KEYS) {
    if (originalEnv[key] === undefined) delete process.env[key];
    else process.env[key] = originalEnv[key];
  }
  vi.restoreAllMocks();
});

describe('account email verification configuration', () => {
  it('fails closed unless the flag, Admin credentials, sender, key, and allowlisted HTTPS site are ready', () => {
    const ready = {
      EMAIL_VERIFICATION_ENABLED: 'true',
      RESEND_API_KEY: 're_test',
      RESEND_WEBHOOK_SECRET: 'whsec_test',
      RESEND_FROM: 'HablaYa <practice@updates.hablaya.cloud>',
      EMAIL_VERIFICATION_TOKEN_SECRET: 'test-email-verification-secret-long-enough',
      PUBLIC_SITE_URL: 'https://hablaya.cloud/',
      FIREBASE_ADMIN_PROJECT_ID: 'project',
      FIREBASE_ADMIN_CLIENT_EMAIL: 'admin@example.test',
      FIREBASE_ADMIN_PRIVATE_KEY: 'private',
    };

    expect(emailVerificationConfiguration(ready)).toMatchObject({
      requested: true,
      ready: true,
      sender: ready.RESEND_FROM,
      siteOrigin: 'https://hablaya.cloud',
    });
    expect(emailVerificationConfiguration({ ...ready, EMAIL_VERIFICATION_ENABLED: '0' }).ready).toBe(false);
    expect(emailVerificationConfiguration({ ...ready, RESEND_API_KEY: '' }).ready).toBe(false);
    expect(emailVerificationConfiguration({ ...ready, EMAIL_VERIFICATION_TOKEN_SECRET: 'short' }).ready).toBe(false);
    expect(emailVerificationSiteOrigin({ PUBLIC_SITE_URL: 'https://evil.example' })).toBe('');
    expect(emailVerificationSiteOrigin({ PUBLIC_SITE_URL: 'http://hablaya.cloud' })).toBe('');
    expect(emailVerificationSiteOrigin({ PUBLIC_SITE_URL: 'https://hablaya.cloud/redirect' })).toBe('');
  });

  it('escapes action links and makes the non-marketing purpose explicit', () => {
    const rendered = renderAccountVerificationEmail({
      displayName: '<Learner>',
      link: 'https://hablaya.cloud/action?a=1&b=2',
    });
    expect(rendered.html).toContain('Hi &lt;Learner&gt;');
    expect(rendered.html).toContain('a=1&amp;b=2');
    expect(rendered.text).toContain('does not subscribe you to newsletters or marketing');
    expect(rendered.text).toContain('Support: support@hablaya.cloud');
    expect(rendered.html).toContain('mailto:support@hablaya.cloud');
  });

  it('publishes only a readiness boolean through /api/config', async () => {
    Object.assign(process.env, {
      PUBLIC_FIREBASE_API_KEY: 'public-api-key',
      PUBLIC_FIREBASE_AUTH_DOMAIN: 'hablaya-79760.firebaseapp.com',
      PUBLIC_FIREBASE_PROJECT_ID: 'hablaya-79760',
      PUBLIC_FIREBASE_STORAGE_BUCKET: 'hablaya-79760.firebasestorage.app',
      PUBLIC_FIREBASE_MSG_SENDER_ID: '123456789',
      PUBLIC_FIREBASE_APP_ID: '1:123456789:web:test',
    });
    const configHandler = (await import('../api/config.js')).default;
    const response = await configHandler(new Request('https://hablaya.cloud/api/config'));
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(body.auth).toEqual({ emailVerificationEnabled: true });
    expect(JSON.stringify(body)).not.toMatch(/re_test_private|private-test-value|verify@updates/);
  });
});

describe('POST /api/auth/request-email-verification', () => {
  it('fences deletion jobs both before link generation and immediately before send', async () => {
    mocks.deletionGet.mockResolvedValueOnce({ exists: true });
    const alreadyPending = await invoke(handler, { method: 'POST', body: {} });
    expect(alreadyPending.statusCode).toBe(409);
    expect(alreadyPending.json).toEqual({ error: 'account_deletion_pending' });
    expect(mocks.generateEmailVerificationLink).not.toHaveBeenCalled();
    expect(mocks.send).not.toHaveBeenCalled();

    vi.clearAllMocks();
    mocks.getUser.mockResolvedValue({
      uid: 'current-user', email: 'owner@example.test', emailVerified: false,
      disabled: false, providerData: [{ providerId: 'password' }],
    });
    mocks.generateEmailVerificationLink.mockResolvedValue(
      'https://hablaya-79760.firebaseapp.com/__/auth/action?mode=verifyEmail&oobCode=opaque-code',
    );
    mocks.isEmailRecipientSuppressed.mockResolvedValue(false);
    mocks.deletionGet
      .mockResolvedValueOnce({ exists: false })
      .mockResolvedValueOnce({ exists: true });
    const raced = await invoke(handler, { method: 'POST', body: {} });
    expect(raced.statusCode).toBe(409);
    expect(raced.json).toEqual({ error: 'account_deletion_pending' });
    expect(mocks.generateEmailVerificationLink).toHaveBeenCalledOnce();
    expect(mocks.send).not.toHaveBeenCalled();
  });

  it('does not call Resend for a globally suppressed recipient', async () => {
    mocks.isEmailRecipientSuppressed.mockResolvedValueOnce(true);

    const out = await invoke(handler, {
      method: 'POST',
      url: '/api/auth/request-email-verification',
      headers: { authorization: 'Bearer current-token' },
      body: {},
    });

    expect(out.statusCode).toBe(409);
    expect(out.json).toEqual({ error: 'email_delivery_suppressed' });
    expect(mocks.generateEmailVerificationLink).not.toHaveBeenCalled();
    expect(mocks.send).not.toHaveBeenCalled();
  });

  it('rechecks email identity and suppression after Firebase link generation', async () => {
    mocks.getUser
      .mockResolvedValueOnce({
        uid: 'current-user', email: 'owner@example.test', emailVerified: false,
        disabled: false, providerData: [{ providerId: 'password' }],
      })
      .mockResolvedValueOnce({
        uid: 'current-user', email: 'changed@example.test', emailVerified: false,
        disabled: false, providerData: [{ providerId: 'password' }],
      });
    const changed = await invoke(handler, { method: 'POST', body: {} });
    expect(changed.statusCode).toBe(409);
    expect(changed.json).toEqual({ error: 'account_email_changed' });
    expect(mocks.send).not.toHaveBeenCalled();

    vi.clearAllMocks();
    mocks.getUser.mockResolvedValue({
      uid: 'current-user', email: 'owner@example.test', emailVerified: false,
      disabled: false, providerData: [{ providerId: 'password' }],
    });
    mocks.generateEmailVerificationLink.mockResolvedValue(
      'https://hablaya-79760.firebaseapp.com/__/auth/action?mode=verifyEmail&oobCode=opaque-code',
    );
    mocks.deletionGet.mockResolvedValue({ exists: false });
    mocks.isEmailRecipientSuppressed
      .mockResolvedValueOnce(false)
      .mockResolvedValueOnce(true);
    const suppressed = await invoke(handler, { method: 'POST', body: {} });
    expect(suppressed.statusCode).toBe(409);
    expect(suppressed.json).toEqual({ error: 'email_delivery_suppressed' });
    expect(mocks.send).not.toHaveBeenCalled();
  });

  it('retries a transient Firebase internal error once before giving up', async () => {
    mocks.generateEmailVerificationLink
      .mockRejectedValueOnce(Object.assign(new Error('auth/internal-error'), { code: 'auth/internal-error' }))
      .mockResolvedValueOnce('https://hablaya-79760.firebaseapp.com/__/auth/action?mode=verifyEmail&oobCode=opaque-code');

    const out = await invoke(handler, { method: 'POST', body: {} });

    expect(out.statusCode).toBe(200);
    expect(out.json).toEqual({ ok: true, status: 'sent' });
    expect(mocks.generateEmailVerificationLink).toHaveBeenCalledTimes(2);
  });

  it('fails closed with 502 and logs the Firebase code without the action link', async () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    mocks.generateEmailVerificationLink.mockRejectedValue(
      Object.assign(new Error('https://hablaya-79760.firebaseapp.com/__/auth/action?oobCode=leak-me'), {
        code: 'auth/internal-error',
      }),
    );

    const out = await invoke(handler, { method: 'POST', body: {} });

    expect(out.statusCode).toBe(502);
    expect(out.json).toEqual({ error: 'verification_link_failed' });
    // One retry, then the flow fails instead of hanging the signup.
    expect(mocks.generateEmailVerificationLink).toHaveBeenCalledTimes(2);
    const logged = errorSpy.mock.calls.map((args) => JSON.stringify(args)).join(' ');
    expect(logged).toContain('action_link_failed');
    expect(logged).toContain('auth/internal-error');
    expect(logged).toContain('attempt');
    expect(logged).not.toContain('leak-me');
  });

  it('uses only the authenticated Firebase record and sends with provider idempotency', async () => {
    const out = await invoke(handler, {
      method: 'POST',
      url: '/api/auth/request-email-verification',
      headers: { authorization: 'Bearer current-token', 'x-forwarded-for': '203.0.113.8' },
      body: { email: 'attacker-controlled@example.test' },
    });

    expect(out.statusCode).toBe(200);
    expect(out.json).toEqual({ ok: true, status: 'sent' });
    expect(mocks.requireUser).toHaveBeenCalledOnce();
    expect(mocks.getUser).toHaveBeenCalledTimes(3);
    expect(mocks.getUser).toHaveBeenNthCalledWith(1, 'current-user');
    expect(mocks.getUser).toHaveBeenNthCalledWith(2, 'current-user');
    expect(mocks.getUser).toHaveBeenNthCalledWith(3, 'current-user');
    expect(mocks.consumeIPSafe).toHaveBeenCalledWith(expect.anything(), {
      bucket: 'email_verification_request', limit: 20, windowSec: 86400,
    });
    expect(mocks.consume).toHaveBeenCalledWith({
      uid: 'current-user', bucket: 'email_verification_request', limit: 5, period: 'day',
    });
    expect(mocks.generateEmailVerificationLink).toHaveBeenCalledWith('owner@example.test', {
      url: 'https://hablaya.cloud/index.html?emailVerified=1&stay=1#signin',
      handleCodeInApp: false,
    });
    const [payload, options] = mocks.send.mock.calls[0];
    expect(payload).toMatchObject({
      from: 'HablaYa <verify@updates.hablaya.cloud>',
      to: 'owner@example.test',
      replyTo: 'support@hablaya.cloud',
      subject: 'Verify your HablaYa email',
    });
    expect(payload.to).not.toBe('attacker-controlled@example.test');
    expect(options.idempotencyKey).toMatch(/^auth-email-verification-[a-f0-9]{64}$/);
    expect(options.idempotencyKey).not.toContain('owner@example.test');
    expect(payload.html).toContain('https://hablaya.cloud/api/auth/confirm-email-verification?token=');
    expect(payload.html).not.toContain('hablaya-79760.firebaseapp.com');
    expect(JSON.stringify(out.json)).not.toContain('owner@example.test');
  });

  it('bypasses already-verified users but trusts Firebase verification rather than provider labels', async () => {
    mocks.getUser.mockResolvedValueOnce({
      email: 'verified@example.test', emailVerified: true, providerData: [{ providerId: 'password' }],
    });
    const verified = await invoke(handler, { method: 'POST' });
    expect(verified.json).toEqual({ ok: true, status: 'already_verified' });

    mocks.getUser.mockResolvedValue({
      email: 'google@example.test', emailVerified: false, providerData: [{ providerId: 'google.com' }],
    });
    const google = await invoke(handler, { method: 'POST' });
    expect(google.json).toEqual({ ok: true, status: 'sent' });
    expect(mocks.consumeIPSafe).toHaveBeenCalledOnce();
    expect(mocks.consume).toHaveBeenCalledOnce();
    expect(mocks.send).toHaveBeenCalledOnce();
  });

  it('fails closed before Auth or Resend when configuration is disabled or the return origin is unsafe', async () => {
    process.env.EMAIL_VERIFICATION_ENABLED = '0';
    const disabled = await invoke(handler, { method: 'POST' });
    expect(disabled.statusCode).toBe(503);
    expect(disabled.json).toEqual({ error: 'email_verification_unavailable' });

    process.env.EMAIL_VERIFICATION_ENABLED = '1';
    process.env.PUBLIC_SITE_URL = 'https://evil.example';
    const unsafe = await invoke(handler, { method: 'POST' });
    expect(unsafe.statusCode).toBe(503);
    expect(unsafe.json).toEqual({ error: 'email_verification_unavailable' });
    expect(mocks.getUser).not.toHaveBeenCalled();
    expect(mocks.send).not.toHaveBeenCalled();
  });

  it('stops before generating a link when the per-user limiter is exhausted', async () => {
    mocks.consume.mockRejectedValueOnce(Object.assign(
      new Error('rate_limit:email_verification_request'),
      { status: 429 },
    ));
    const out = await invoke(handler, { method: 'POST' });

    expect(out.statusCode).toBe(429);
    expect(out.json).toEqual({ error: 'rate_limit:email_verification_request' });
    expect(mocks.generateEmailVerificationLink).not.toHaveBeenCalled();
    expect(mocks.send).not.toHaveBeenCalled();
  });

  it('keeps provider failures generic and never logs the destination address', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    mocks.send.mockResolvedValueOnce({
      error: { statusCode: 422, message: 'owner@example.test was rejected' },
    });
    const out = await invoke(handler, { method: 'POST' });

    expect(out.statusCode).toBe(502);
    expect(out.json).toEqual({ error: 'verification_delivery_failed' });
    expect(JSON.stringify(log.mock.calls)).not.toContain('owner@example.test');
    const tokenRow = [...mocks.tokenDocs.values()].find((row) => row.tokenHash);
    expect(tokenRow).toMatchObject({ state: 'cancelled', actionUrl: null });
  });

  it('atomically fences deletion and suppression before creating a usable token ledger', async () => {
    mocks.deletionGet
      .mockResolvedValueOnce({ exists: false })
      .mockResolvedValueOnce({ exists: false })
      .mockResolvedValueOnce({ exists: true });
    const deleting = await invoke(handler, { method: 'POST', body: {} });
    expect(deleting.statusCode).toBe(409);
    expect(deleting.json).toEqual({ error: 'account_deletion_pending' });
    expect(mocks.send).not.toHaveBeenCalled();
    expect([...mocks.tokenDocs.keys()].some((path) => path.startsWith('accountEmailVerificationTokens/')))
      .toBe(false);
    expect(mocks.recordExternalRefInTransaction).not.toHaveBeenCalled();

    vi.clearAllMocks();
    mocks.deletionGet.mockResolvedValue({ exists: false });
    mocks.suppressionLedgerGet.mockResolvedValue({ exists: true });
    mocks.getUser.mockResolvedValue({
      uid: 'current-user', email: 'owner@example.test', emailVerified: false, disabled: false,
    });
    mocks.generateEmailVerificationLink.mockResolvedValue(
      'https://hablaya-79760.firebaseapp.com/__/auth/action?mode=verifyEmail&oobCode=opaque-code',
    );
    mocks.isEmailRecipientSuppressed.mockResolvedValue(false);
    const suppressed = await invoke(handler, { method: 'POST', body: {} });
    expect(suppressed.statusCode).toBe(409);
    expect(suppressed.json).toEqual({ error: 'email_delivery_suppressed' });
    expect(mocks.send).not.toHaveBeenCalled();
    expect([...mocks.tokenDocs.keys()].some((path) => path.startsWith('accountEmailVerificationTokens/')))
      .toBe(false);
    expect(mocks.recordExternalRefInTransaction).not.toHaveBeenCalled();
  });

  it('cancels and purges a token when deletion or suppression races after registration', async () => {
    mocks.deletionGet
      .mockResolvedValueOnce({ exists: false })
      .mockResolvedValueOnce({ exists: false })
      .mockResolvedValueOnce({ exists: false })
      .mockResolvedValueOnce({ exists: true });
    const deletionRace = await invoke(handler, { method: 'POST', body: {} });
    expect(deletionRace.statusCode).toBe(409);
    expect(deletionRace.json).toEqual({ error: 'account_deletion_pending' });
    expect(mocks.send).not.toHaveBeenCalled();
    expect([...mocks.tokenDocs.values()].find((row) => row.tokenHash))
      .toMatchObject({ state: 'cancelled', actionUrl: null });

    vi.clearAllMocks();
    mocks.tokenDocs.clear();
    mocks.deletionGet.mockResolvedValue({ exists: false });
    mocks.suppressionLedgerGet.mockResolvedValue({ exists: false });
    mocks.getUser.mockResolvedValue({
      uid: 'current-user', email: 'owner@example.test', emailVerified: false, disabled: false,
    });
    mocks.generateEmailVerificationLink.mockResolvedValue(
      'https://hablaya-79760.firebaseapp.com/__/auth/action?mode=verifyEmail&oobCode=opaque-code',
    );
    mocks.isEmailRecipientSuppressed
      .mockResolvedValueOnce(false)
      .mockResolvedValueOnce(false)
      .mockResolvedValueOnce(true);
    const suppressionRace = await invoke(handler, { method: 'POST', body: {} });
    expect(suppressionRace.statusCode).toBe(409);
    expect(suppressionRace.json).toEqual({ error: 'email_delivery_suppressed' });
    expect(mocks.send).not.toHaveBeenCalled();
    expect([...mocks.tokenDocs.values()].find((row) => row.tokenHash))
      .toMatchObject({ state: 'cancelled', actionUrl: null });
  });

  it('keeps method, preflight, and authentication gates explicit', async () => {
    const preflight = await invoke(handler, { method: 'OPTIONS' });
    expect(preflight.statusCode).toBe(204);

    const wrongMethod = await invoke(handler, { method: 'GET' });
    expect(wrongMethod.statusCode).toBe(405);
    expect(mocks.requireUser).not.toHaveBeenCalled();

    mocks.requireUser.mockRejectedValueOnce(Object.assign(new Error('missing_token'), { status: 401 }));
    const missingAuth = await invoke(handler, { method: 'POST' });
    expect(missingAuth.statusCode).toBe(401);
    expect(missingAuth.json).toEqual({ error: 'missing_token' });
    expect(mocks.getUser).not.toHaveBeenCalled();
  });
});

describe('scanner-resistant account verification confirmation', () => {
  const firebaseLink = 'https://hablaya-79760.firebaseapp.com/__/auth/action?mode=verifyEmail&oobCode=opaque-code&apiKey=public-key';
  const recipientHash = createHash('sha256').update('owner@example.test').digest('hex');

  async function issueToken(now = Date.now()) {
    return createEmailVerificationWrapperToken(firebaseLink, emailVerificationConfiguration(), {
      uid: 'current-user',
      recipientHash,
      now,
    });
  }

  it('uses an opaque token, shows a no-store form on GET, and consumes only on POST', async () => {
    const configuration = emailVerificationConfiguration();
    const token = await issueToken();
    const wrapperUrl = emailVerificationWrapperUrl(token, configuration);
    const path = new URL(wrapperUrl).pathname + new URL(wrapperUrl).search;

    expect(token).toMatch(/^[A-Za-z0-9_-]{43}\.[A-Za-z0-9_-]{22}$/);
    expect(token).not.toContain('opaque-code');
    expect(() => JSON.parse(Buffer.from(token, 'base64url').toString('utf8'))).toThrow();
    expect(mocks.tokenDocs.size).toBe(1);
    const [tokenPath, stored] = [...mocks.tokenDocs.entries()][0];
    expect(tokenPath).toMatch(/^accountEmailVerificationTokens\/[a-f0-9]{64}$/);
    expect(stored).toMatchObject({
      uid: 'current-user', recipientHash, actionUrl: firebaseLink, state: 'pending',
    });
    expect(stored.tokenHash).toBe(tokenPath.split('/')[1]);
    expect(JSON.stringify({ token, wrapperUrl })).not.toContain('oobCode');
    expect(mocks.recordExternalRefInTransaction).toHaveBeenCalledWith(
      expect.anything(),
      'current-user',
      { path: tokenPath, kind: 'account_email_verification_token' },
    );

    const inspection = await invoke(confirmHandler, { method: 'GET', url: path });
    expect(inspection.statusCode).toBe(200);
    expect(inspection.headers.Location).toBeUndefined();
    expect(inspection.headers['Cache-Control']).toContain('no-store');
    expect(inspection.body).toContain('<form method="post"');
    expect(inspection.body).toContain('mailto:support@hablaya.cloud');
    expect(inspection.body).not.toContain(firebaseLink);
    expect(mocks.tokenDocs.get(tokenPath).state).toBe('pending');
    expect(mocks.getUser).not.toHaveBeenCalled();

    const confirmation = await invoke(confirmHandler, { method: 'POST', url: path });
    expect(confirmation.statusCode).toBe(303);
    expect(confirmation.headers.Location).toBe(firebaseLink);
    expect(confirmation.headers['Referrer-Policy']).toBe('no-referrer');
    expect(mocks.tokenDocs.get(tokenPath).state).toBe('consumed');

    const replay = await invoke(confirmHandler, { method: 'POST', url: path });
    expect(replay.statusCode).toBe(400);
    expect(replay.headers.Location).toBeUndefined();
    expect(replay.body).not.toContain(firebaseLink);
  });

  it('rejects forged, expired, oversized, and unsafe tokens without redirecting', async () => {
    const configuration = emailVerificationConfiguration();
    const token = await issueToken();
    const forged = `${token.slice(0, -1)}${token.endsWith('a') ? 'b' : 'a'}`;
    const forgedResponse = await invoke(confirmHandler, {
      method: 'POST',
      url: `/api/auth/confirm-email-verification?token=${encodeURIComponent(forged)}`,
    });
    expect(forgedResponse.statusCode).toBe(400);
    expect(forgedResponse.headers.Location).toBeUndefined();

    const expired = await issueToken(Date.now() - EMAIL_VERIFICATION_WRAPPER_TTL_MS - 1_000);
    await expect(inspectEmailVerificationWrapperToken(expired, configuration))
      .rejects.toThrowError('verification_token_expired');
    const expiredResponse = await invoke(confirmHandler, {
      method: 'GET',
      url: `/api/auth/confirm-email-verification?token=${encodeURIComponent(expired)}`,
    });
    expect(expiredResponse.statusCode).toBe(410);
    expect(expiredResponse.headers.Location).toBeUndefined();

    await expect(createEmailVerificationWrapperToken(
      'https://evil.example/__/auth/action?mode=verifyEmail&oobCode=stolen',
      configuration,
      { uid: 'current-user', recipientHash },
    )).rejects.toThrowError('unsafe_verification_link');
    await expect(inspectEmailVerificationWrapperToken('x'.repeat(8_000), configuration))
      .rejects.toThrowError('invalid_verification_token');
  });

  it('rejects a syntactically valid random wrapper before any Firestore read', async () => {
    mocks.dbReadCount = 0;
    const randomWrapper = `${'a'.repeat(43)}.${'b'.repeat(22)}`;

    await expect(inspectEmailVerificationWrapperToken(
      randomWrapper,
      emailVerificationConfiguration(),
    )).rejects.toThrowError('invalid_verification_token');

    expect(mocks.dbReadCount).toBe(0);

    const response = await invoke(confirmHandler, {
      method: 'GET',
      url: `/api/auth/confirm-email-verification?token=${randomWrapper}`,
    });
    expect(response.statusCode).toBe(400);
    expect(response.headers.Location).toBeUndefined();
    expect(mocks.dbReadCount).toBe(0);
  });

  it('fails closed when the server-only token ledger cannot be read', async () => {
    const token = await issueToken();
    const path = new URL(emailVerificationWrapperUrl(token, emailVerificationConfiguration()));
    mocks.dbReadFailure = true;

    const get = await invoke(confirmHandler, { method: 'GET', url: path.pathname + path.search });
    const post = await invoke(confirmHandler, { method: 'POST', url: path.pathname + path.search });

    expect(get.statusCode).toBe(503);
    expect(post.statusCode).toBe(503);
    expect(get.body).not.toContain(firebaseLink);
    expect(post.body).not.toContain(firebaseLink);
    expect(post.headers.Location).toBeUndefined();
  });

  it('revalidates uid, email binding, disabled state, and deletion before consumption', async () => {
    const configuration = emailVerificationConfiguration();

    const changedToken = await issueToken();
    mocks.getUser.mockResolvedValue({
      uid: 'current-user', email: 'changed@example.test', emailVerified: false, disabled: false,
    });
    const changedPath = new URL(emailVerificationWrapperUrl(changedToken, configuration));
    const changed = await invoke(confirmHandler, {
      method: 'POST', url: changedPath.pathname + changedPath.search,
    });
    expect(changed.statusCode).toBe(400);
    expect(changed.headers.Location).toBeUndefined();
    expect([...mocks.tokenDocs.values()].find((row) => row.tokenHash)?.state).toBe('pending');

    mocks.getUser.mockResolvedValue({
      uid: 'current-user', email: 'owner@example.test', emailVerified: false, disabled: false,
    });
    mocks.deletionGet.mockResolvedValue({ exists: false });
    const deletionToken = await issueToken();
    mocks.deletionGet.mockResolvedValue({ exists: true });
    const deletionPath = new URL(emailVerificationWrapperUrl(deletionToken, configuration));
    const deleting = await invoke(confirmHandler, {
      method: 'POST', url: deletionPath.pathname + deletionPath.search,
    });
    expect(deleting.statusCode).toBe(400);
    expect(deleting.headers.Location).toBeUndefined();

    mocks.deletionGet.mockResolvedValue({ exists: false });
    mocks.getUser.mockResolvedValue({
      uid: 'current-user', email: 'owner@example.test', emailVerified: false, disabled: true,
    });
    const disabledToken = await issueToken();
    const disabledPath = new URL(emailVerificationWrapperUrl(disabledToken, configuration));
    const disabled = await invoke(confirmHandler, {
      method: 'POST', url: disabledPath.pathname + disabledPath.search,
    });
    expect(disabled.statusCode).toBe(400);
    expect(disabled.headers.Location).toBeUndefined();
  });

  it('returns a safe terminal page when already verified and fences a post-consumption Auth race', async () => {
    const configuration = emailVerificationConfiguration();
    const verifiedToken = await issueToken();
    mocks.getUser.mockResolvedValue({
      uid: 'current-user', email: 'owner@example.test', emailVerified: true, disabled: false,
    });
    const verifiedPath = new URL(emailVerificationWrapperUrl(verifiedToken, configuration));
    const verified = await invoke(confirmHandler, {
      method: 'POST', url: verifiedPath.pathname + verifiedPath.search,
    });
    expect(verified.statusCode).toBe(200);
    expect(verified.headers.Location).toBeUndefined();
    expect(verified.body).toContain('Email already verified');

    mocks.getUser
      .mockResolvedValueOnce({
        uid: 'current-user', email: 'owner@example.test', emailVerified: false, disabled: false,
      })
      .mockResolvedValueOnce({
        uid: 'current-user', email: 'changed@example.test', emailVerified: false, disabled: false,
      });
    const racedToken = await issueToken();
    const racedPath = new URL(emailVerificationWrapperUrl(racedToken, configuration));
    const raced = await invoke(confirmHandler, {
      method: 'POST', url: racedPath.pathname + racedPath.search,
    });
    expect(raced.statusCode).toBe(400);
    expect(raced.headers.Location).toBeUndefined();
    expect(raced.body).not.toContain(firebaseLink);
  });
});
