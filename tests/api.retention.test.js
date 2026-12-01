import { createHash, createHmac } from 'node:crypto';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => {
  const rows = new Map();
  const directWrites = [];
  const transactionWrites = [];
  const documentReads = [];
  let transactionTail = Promise.resolve();
  let afterTransaction = null;
  const send = vi.fn();
  const authGetUser = vi.fn();

  const snapshot = (path) => ({
    exists: rows.has(path),
    data: () => rows.get(path),
    id: path.split('/').at(-1),
  });

  const write = (path, value, options = {}) => {
    const next = options.merge ? { ...(rows.get(path) || {}), ...value } : { ...value };
    rows.set(path, next);
  };

  const doc = (path) => ({
    path,
    get: async () => {
      documentReads.push(path);
      return snapshot(path);
    },
    set: async (value, options) => {
      directWrites.push(path);
      write(path, value, options);
    },
    delete: async () => rows.delete(path),
  });

  const transaction = {
    get: async (ref) => {
      documentReads.push(ref.path);
      return snapshot(ref.path);
    },
    set: (ref, value, options) => {
      transactionWrites.push(ref.path);
      write(ref.path, value, options);
    },
    delete: (ref) => rows.delete(ref.path),
  };

  const database = {
    doc,
    runTransaction(callback) {
      const run = transactionTail
        .then(() => callback(transaction))
        .then(async (value) => {
          if (afterTransaction) await afterTransaction();
          return value;
        });
      transactionTail = run.catch(() => {});
      return run;
    },
    collection(name) {
      const filters = [];
      let take = Infinity;
      const query = {
        where(field, operator, value) {
          filters.push({ field, operator, value });
          return query;
        },
        orderBy() { return query; },
        limit(value) { take = value; return query; },
        async get() {
          const prefix = `${name}/`;
          const docs = [...rows.entries()]
            .filter(([path]) => path.startsWith(prefix) && !path.slice(prefix.length).includes('/'))
            .filter(([, data]) => filters.every(({ field, operator, value }) => {
              if (operator === '==') return data[field] === value;
              if (operator === '<=') return new Date(data[field]).getTime() <= new Date(value).getTime();
              return false;
            }))
            .slice(0, take)
            .map(([path]) => snapshot(path));
          return { docs, size: docs.length };
        },
      };
      return query;
    },
  };

  return {
    rows,
    send,
    authGetUser,
    database,
    directWrites,
    transactionWrites,
    documentReads,
    setAfterTransaction(callback) { afterTransaction = callback; },
    reset() {
      rows.clear();
      directWrites.length = 0;
      transactionWrites.length = 0;
      documentReads.length = 0;
      transactionTail = Promise.resolve();
      afterTransaction = null;
      send.mockReset();
      authGetUser.mockReset();
    },
  };
});

vi.mock('../lib/firebase-admin.js', () => ({
  db: () => mocks.database,
  adminAuth: () => ({ getUser: mocks.authGetUser }),
}));

vi.mock('resend', () => ({
  Resend: class {
    constructor() {
      this.emails = { send: mocks.send };
    }
  },
}));

import {
  applyResendWebhook,
  deliverRetentionStep,
  dispatchDueRetention,
  renderRetentionEmail,
  retentionEmailEnabled,
  RETENTION_CONSENT_VERSION,
  RETENTION_DAILY_CAP,
  RETENTION_START_DAILY_CAP,
  RETENTION_STEPS,
  startRetentionChallenge as startRetentionChallengeService,
  stopRetentionChallenge,
  unsubscribeRetentionToken,
} from '../lib/retention-email.js';

function startRetentionChallenge(uid, input = {}) {
  return startRetentionChallengeService(uid, {
    consent: true,
    consentVersion: RETENTION_CONSENT_VERSION,
    ...input,
  });
}

function unsubscribeToken(uid, challengeId, secret = process.env.RETENTION_TOKEN_SECRET) {
  const opaque = createHmac('sha256', secret)
    .update(`unsubscribe:${uid}:${challengeId}`, 'utf8')
    .digest('base64url')
    .slice(0, 43);
  const mac = createHmac('sha256', secret)
    .update(`retention-unsubscribe:wrapper:${opaque}`, 'utf8')
    .digest('base64url')
    .slice(0, 22);
  return `${opaque}.${mac}`;
}

function providerPath(providerId) {
  const digest = createHash('sha256').update(providerId, 'utf8').digest('hex');
  return `retentionProviderDeliveries/${digest}`;
}

function testRecipientHash(email = 'learner@example.test') {
  return createHash('sha256').update(email, 'utf8').digest('hex');
}

function deletionJobPath(uid) {
  const digest = createHash('sha256').update(uid, 'utf8').digest('hex').slice(0, 24);
  return `privacyDeletionJobs/${digest}`;
}

function externalRefPath(uid, path) {
  const digest = createHash('sha256').update(path, 'utf8').digest('hex').slice(0, 40);
  return `users/${uid}/externalRefs/${digest}`;
}

describe('retention email challenge', () => {
  beforeEach(() => {
    mocks.reset();
    process.env.RETENTION_EMAIL_ENABLED = '1';
    process.env.RETENTION_TOKEN_SECRET = 'test-retention-secret-with-enough-entropy';
    delete process.env.RETENTION_TOKEN_SECRET_PREVIOUS;
    process.env.RESEND_API_KEY = 're_test';
    process.env.RESEND_WEBHOOK_SECRET = 'whsec_test';
    process.env.CRON_SECRET = 'test-cron-secret';
    process.env.RESEND_FROM = 'HablaYa <practice@updates.hablaya.cloud>';
    process.env.PUBLIC_SITE_URL = 'https://hablaya.cloud';
    process.env.EMAIL_POSTAL_ADDRESS = '123 Test Street, Test City 00000';
    mocks.authGetUser.mockResolvedValue({ email: 'learner@example.test', emailVerified: true });
    mocks.send.mockImplementation(async () => ({ data: { id: `email-${mocks.send.mock.calls.length}` } }));
  });

  it('renders the six approved server-side HTML and text messages', () => {
    expect(RETENTION_STEPS).toHaveLength(6);
    expect(RETENTION_STEPS.map((step) => step.day)).toEqual([0, 2, 4, 7, 10, 14]);
    const expectedSubjects = [
      'Your 7-day Spanish speaking challenge starts now',
      'Day 2: say it once, then say it better',
      'Day 4: turn one correction into a new sentence',
      'Day 7: finish your week with a real conversation',
      'Day 10: your streak freezes only stretch so far',
      'Day 14: a 40 XP welcome-back bonus is waiting',
    ];
    RETENTION_STEPS.forEach((definition, step) => {
      const rendered = renderRetentionEmail({ step, targetLanguage: 'es', unsubscribeToken: 'opaque-token-value' });
      expect(rendered.subject).toBe(expectedSubjects[step]);
      expect(rendered.text).toContain(definition.body);
      expect(rendered.text).toContain(definition.cta);
      expect(rendered.text).toContain('123 Test Street, Test City 00000');
      expect(rendered.text).toContain('Support: support@hablaya.cloud');
      expect(rendered.html).toContain('123 Test Street, Test City 00000');
      expect(rendered.html).toContain('mailto:support@hablaya.cloud');
      expect(rendered.html).toContain(definition.body);
      expect(rendered.html).toContain('Unsubscribe anytime');
      expect(rendered.html).not.toContain('learner@example.test');
    });
  });

  it('fails closed before auth, Firestore, or Resend when activation dependencies are incomplete', async () => {
    delete process.env.RESEND_WEBHOOK_SECRET;
    expect(retentionEmailEnabled()).toBe(false);
    await expect(startRetentionChallenge('user-1', {
      requestId: 'request_12345678', targetLanguage: 'es', timezone: 'UTC',
    })).rejects.toMatchObject({ status: 503, message: 'retention_config_missing' });
    expect(mocks.authGetUser).not.toHaveBeenCalled();
    expect(mocks.send).not.toHaveBeenCalled();
    expect(mocks.rows.size).toBe(0);
  });

  it('keeps disabled cron dispatch read-only even when provider secrets are absent', async () => {
    process.env.RETENTION_EMAIL_ENABLED = 'off';
    delete process.env.RESEND_API_KEY;
    delete process.env.RESEND_WEBHOOK_SECRET;
    delete process.env.RETENTION_TOKEN_SECRET;
    delete process.env.CRON_SECRET;

    await expect(dispatchDueRetention()).resolves.toEqual({
      enabled: false, attempted: 0, sent: 0, skipped: 0, failed: 0,
    });
    expect(mocks.authGetUser).not.toHaveBeenCalled();
    expect(mocks.send).not.toHaveBeenCalled();
    expect(mocks.rows.size).toBe(0);
  });

  it('rejects missing, false, or stale consent before Auth, Firestore, and Resend', async () => {
    const base = { requestId: 'request_12345678', targetLanguage: 'es', timezone: 'UTC' };
    await expect(startRetentionChallengeService('user-1', base))
      .rejects.toMatchObject({ status: 400, message: 'retention_consent_required' });
    await expect(startRetentionChallengeService('user-1', { ...base, consent: false }))
      .rejects.toMatchObject({ status: 400, message: 'retention_consent_required' });
    await expect(startRetentionChallengeService('user-1', {
      ...base, consent: true, consentVersion: '2025-legacy',
    })).rejects.toMatchObject({ status: 400, message: 'retention_consent_version_required' });

    expect(mocks.authGetUser).not.toHaveBeenCalled();
    expect(mocks.rows.size).toBe(0);
    expect(mocks.send).not.toHaveBeenCalled();
  });

  it('records explicit consent without copying the Auth email and replays a request safely', async () => {
    const input = {
      action: 'start', consent: true, consentVersion: RETENTION_CONSENT_VERSION,
      requestId: 'request_12345678', targetLanguage: 'es', timezone: 'America/Mexico_City',
    };
    const first = await startRetentionChallengeService('user-1', input);
    const replay = await startRetentionChallengeService('user-1', input);
    await expect(startRetentionChallengeService('user-1', {
      ...input, consentVersion: '2025-legacy',
    })).rejects.toMatchObject({ status: 400, message: 'retention_consent_version_required' });
    const consent = mocks.rows.get('users/user-1/retention/email');

    expect(first).toMatchObject({ replay: false, targetLanguage: 'es', delivery: 'sent' });
    expect(replay).toMatchObject({ replay: true, targetLanguage: 'es' });
    expect(consent).toMatchObject({
      consentVersion: RETENTION_CONSENT_VERSION,
      consentSource: 'post_practice_cta',
      state: 'active',
      targetLanguage: 'es',
      timezone: 'America/Mexico_City',
      nextStep: 1,
    });
    expect(consent).not.toHaveProperty('email');
    expect(mocks.send).toHaveBeenCalledTimes(1);
    const providerPayload = mocks.send.mock.calls[0][0];
    expect(providerPayload.replyTo).toBe('support@hablaya.cloud');
    const unsubscribeHeader = providerPayload.headers['List-Unsubscribe'];
    const unsubscribeUrl = new URL(unsubscribeHeader.slice(1, -1));
    expect(unsubscribeUrl.searchParams.get('token'))
      .toMatch(/^[A-Za-z0-9_-]{43}\.[A-Za-z0-9_-]{22}$/);
    expect(providerPayload.headers['List-Unsubscribe-Post']).toBe('List-Unsubscribe=One-Click');
  });

  it('binds request replay and provider idempotency to the consented recipient', async () => {
    const input = {
      requestId: 'request_12345678', targetLanguage: 'es', timezone: 'UTC',
    };
    await startRetentionChallenge('user-1', input);
    const firstChallengeId = mocks.rows.get('users/user-1/retention/email').challengeId;

    mocks.authGetUser.mockResolvedValue({
      email: 'new-address@example.test', emailVerified: true, disabled: false,
    });
    const restarted = await startRetentionChallenge('user-1', input);
    const secondChallengeId = mocks.rows.get('users/user-1/retention/email').challengeId;

    expect(restarted).toMatchObject({ replay: false, delivery: 'sent' });
    expect(secondChallengeId).not.toBe(firstChallengeId);
    expect(mocks.send).toHaveBeenCalledTimes(2);
    expect(mocks.send.mock.calls[1][0].to).toBe('new-address@example.test');
    expect(mocks.send.mock.calls[1][1].idempotencyKey)
      .not.toBe(mocks.send.mock.calls[0][1].idempotencyKey);
  });

  it('requires a verified account email before creating consent or sending', async () => {
    mocks.authGetUser.mockResolvedValueOnce({ email: 'unverified@example.test', emailVerified: false });

    await expect(startRetentionChallenge('user-1', {
      requestId: 'request_12345678', targetLanguage: 'es', timezone: 'UTC',
    })).rejects.toMatchObject({ status: 403, message: 'verified_email_required' });

    expect(mocks.rows.size).toBe(0);
    expect(mocks.send).not.toHaveBeenCalled();
  });

  it('pauses before provider delivery when the recipient has a global suppression tombstone', async () => {
    const hash = createHash('sha256').update('learner@example.test', 'utf8').digest('hex');
    mocks.rows.set(`emailRecipientSuppressions/${hash}`, {
      recipientHash: hash,
      latestReason: 'email.complained',
    });

    await expect(startRetentionChallenge('user-1', {
      requestId: 'request_12345678', targetLanguage: 'es', timezone: 'UTC',
    })).resolves.toMatchObject({ replay: false, delivery: 'queued' });

    expect(mocks.send).not.toHaveBeenCalled();
    expect(mocks.rows.get('users/user-1/retention/email')).toMatchObject({
      state: 'paused', stopReason: 'provider_suppressed',
    });
    expect(mocks.rows.get('retentionEmailQueue/user-1')).toMatchObject({
      state: 'paused', pauseReason: 'provider_suppressed',
    });
  });

  it('blocks a new challenge once the account-deletion tombstone exists', async () => {
    mocks.rows.set(deletionJobPath('user-1'), { stage: 'external_cleanup' });

    await expect(startRetentionChallenge('user-1', {
      requestId: 'request_12345678', targetLanguage: 'es', timezone: 'UTC',
    })).rejects.toMatchObject({
      status: 409,
      message: 'retention_account_deletion_pending',
    });

    expect(mocks.send).not.toHaveBeenCalled();
    expect([...mocks.rows.keys()]).toEqual([deletionJobPath('user-1')]);
  });

  it('blocks a due delivery once the account-deletion tombstone exists', async () => {
    const challengeId = 'deletion_pending_challenge';
    const row = {
      uid: 'user-1', challengeId, state: 'active', targetLanguage: 'es',
      startedAt: new Date(), nextStep: 0, nextSendAt: new Date(0),
    };
    mocks.rows.set('users/user-1/retention/email', { ...row });
    mocks.rows.set('retentionEmailQueue/user-1', { ...row });
    mocks.rows.set(deletionJobPath('user-1'), { stage: 'firestore_cleanup' });

    await expect(deliverRetentionStep('user-1', 0))
      .resolves.toEqual({ state: 'deletion_pending' });

    expect(mocks.send).not.toHaveBeenCalled();
    expect(mocks.rows.has(`retentionEmailDeliveries/${challengeId}_0`)).toBe(false);
    expect(mocks.rows.has(externalRefPath('user-1', `retentionEmailDeliveries/${challengeId}_0`))).toBe(false);
  });

  it('records every created retention root reference through the owning transaction', async () => {
    await startRetentionChallenge('user-1', {
      requestId: 'request_12345678', targetLanguage: 'es', timezone: 'UTC',
    });
    const consent = mocks.rows.get('users/user-1/retention/email');
    const deliveryPath = `retentionEmailDeliveries/${consent.challengeId}_0`;
    const rootPaths = [
      'retentionEmailQueue/user-1',
      `retentionUnsubscribeTokens/${consent.unsubscribeTokenHash}`,
      deliveryPath,
      providerPath('email-1'),
    ];
    const expectedKinds = [
      'retention_queue',
      'retention_unsubscribe_token',
      'retention_delivery',
      'retention_provider_delivery',
    ];

    rootPaths.forEach((path, index) => {
      const refPath = externalRefPath('user-1', path);
      expect(mocks.rows.get(refPath)).toMatchObject({ path, kind: expectedKinds[index] });
      expect(mocks.transactionWrites).toContain(refPath);
    });
    expect(mocks.directWrites).toEqual([]);
  });

  it('claims concurrent dispatches transactionally and sends each step once', async () => {
    await startRetentionChallenge('user-1', {
      requestId: 'request_12345678', targetLanguage: 'es', timezone: 'UTC',
    });
    const queue = mocks.rows.get('retentionEmailQueue/user-1');
    mocks.rows.set('retentionEmailQueue/user-1', { ...queue, nextStep: 1, nextSendAt: new Date(0) });
    mocks.send.mockClear();

    const results = await Promise.all([
      deliverRetentionStep('user-1', 1),
      deliverRetentionStep('user-1', 1),
    ]);

    expect(mocks.send).toHaveBeenCalledTimes(1);
    expect(results.filter(({ state }) => state === 'sent')).toHaveLength(1);
    expect(mocks.rows.get(`retentionEmailDeliveries/${queue.challengeId}_1`)?.state).toBe('sent');
  });

  it('revalidates consent after claim and does not send once the challenge is suppressed', async () => {
    await startRetentionChallenge('user-1', {
      requestId: 'request_12345678', targetLanguage: 'es', timezone: 'UTC',
    });
    const userPath = 'users/user-1/retention/email';
    const challengeId = mocks.rows.get(userPath).challengeId;
    const queue = mocks.rows.get('retentionEmailQueue/user-1');
    mocks.rows.set('retentionEmailQueue/user-1', {
      ...queue, nextStep: 1, nextSendAt: new Date(0),
    });
    mocks.rows.set(userPath, {
      ...mocks.rows.get(userPath), nextStep: 1, nextSendAt: new Date(0),
    });
    mocks.send.mockClear();
    const originalRunTransaction = mocks.database.runTransaction;
    let injected = false;
    mocks.database.runTransaction = function runTransactionWithSuppression(callback) {
      return originalRunTransaction.call(this, async (tx) => {
        const result = await callback(tx);
        const delivery = mocks.rows.get(`retentionEmailDeliveries/${challengeId}_1`);
        if (!injected && delivery?.state === 'sending') {
          injected = true;
          mocks.rows.set(userPath, {
            ...mocks.rows.get(userPath), state: 'suppressed', stopReason: 'email.complained',
          });
          mocks.rows.delete('retentionEmailQueue/user-1');
        }
        return result;
      });
    };

    try {
      await expect(deliverRetentionStep('user-1', 1)).rejects.toMatchObject({
        status: 409, message: 'retention_send_cancelled',
      });
    } finally {
      mocks.database.runTransaction = originalRunTransaction;
    }
    expect(injected).toBe(true);
    expect(mocks.send).not.toHaveBeenCalled();
  });

  it('rechecks the shared suppression tombstone after payload stability and immediately before Resend', async () => {
    await startRetentionChallenge('user-1', {
      requestId: 'request_12345678', targetLanguage: 'es', timezone: 'UTC',
    });
    const userPath = 'users/user-1/retention/email';
    const challengeId = mocks.rows.get(userPath).challengeId;
    const queue = mocks.rows.get('retentionEmailQueue/user-1');
    mocks.rows.set('retentionEmailQueue/user-1', {
      ...queue, nextStep: 1, nextSendAt: new Date(0),
    });
    mocks.rows.set(userPath, {
      ...mocks.rows.get(userPath), nextStep: 1, nextSendAt: new Date(0),
    });
    mocks.send.mockClear();
    const hash = createHash('sha256').update('learner@example.test', 'utf8').digest('hex');
    let injected = false;
    mocks.setAfterTransaction(async () => {
      const delivery = mocks.rows.get(`retentionEmailDeliveries/${challengeId}_1`);
      if (!injected && delivery?.state === 'sending' && delivery.providerPayloadHash) {
        injected = true;
        mocks.rows.set(`emailRecipientSuppressions/${hash}`, {
          recipientHash: hash, latestReason: 'email.complained',
        });
        mocks.setAfterTransaction(null);
      }
    });

    await expect(deliverRetentionStep('user-1', 1)).rejects.toMatchObject({
      status: 409,
      message: 'retention_recipient_suppressed',
      deliveryState: 'suppressed',
    });
    expect(injected).toBe(true);
    expect(mocks.send).not.toHaveBeenCalled();
    expect(mocks.rows.get(`retentionEmailDeliveries/${challengeId}_1`)).toMatchObject({
      state: 'failed', failureCode: 'recipient_suppressed', retryable: false,
    });
    expect(mocks.rows.get('retentionEmailQueue/user-1')).toMatchObject({
      state: 'paused', pauseReason: 'provider_suppressed',
    });
    expect(mocks.rows.get(userPath)).toMatchObject({
      state: 'paused', stopReason: 'provider_suppressed',
    });
  });

  it('catches a global suppression created after its external preflight in the final Firestore gate', async () => {
    await startRetentionChallenge('user-1', {
      requestId: 'request_12345678', targetLanguage: 'es', timezone: 'UTC',
    });
    const userPath = 'users/user-1/retention/email';
    const queuePath = 'retentionEmailQueue/user-1';
    const challengeId = mocks.rows.get(userPath).challengeId;
    mocks.rows.set(queuePath, {
      ...mocks.rows.get(queuePath), nextStep: 1, nextSendAt: new Date(0),
    });
    mocks.rows.set(userPath, {
      ...mocks.rows.get(userPath), nextStep: 1, nextSendAt: new Date(0),
    });
    mocks.send.mockClear();
    const hash = testRecipientHash();
    const suppressionPath = `emailRecipientSuppressions/${hash}`;
    const originalDoc = mocks.database.doc;
    let injected = false;
    mocks.database.doc = (path) => {
      const ref = originalDoc(path);
      if (path !== suppressionPath) return ref;
      const originalGet = ref.get;
      return {
        ...ref,
        get: async () => {
          const snapshot = await originalGet();
          if (!injected && !snapshot.exists) {
            injected = true;
            mocks.rows.set(suppressionPath, {
              recipientHash: hash, latestReason: 'email.complained',
            });
          }
          return snapshot;
        },
      };
    };

    try {
      await expect(deliverRetentionStep('user-1', 1)).rejects.toMatchObject({
        status: 409, message: 'retention_send_cancelled', deliveryState: 'suppressed',
      });
    } finally {
      mocks.database.doc = originalDoc;
    }
    expect(injected).toBe(true);
    expect(mocks.send).not.toHaveBeenCalled();
    expect(mocks.rows.get(`retentionEmailDeliveries/${challengeId}_1`)).toMatchObject({
      state: 'failed', failureCode: 'recipient_suppressed', retryable: false,
    });
    expect(mocks.rows.get(queuePath)).toMatchObject({
      state: 'paused', pauseReason: 'provider_suppressed', nextSendAt: null,
    });
    expect(mocks.rows.get(userPath)).toMatchObject({
      state: 'paused', stopReason: 'provider_suppressed', nextSendAt: null,
    });
  });

  it('rechecks Firebase Auth after payload stabilization and never sends to a changed address', async () => {
    await startRetentionChallenge('user-1', {
      requestId: 'request_12345678', targetLanguage: 'es', timezone: 'UTC',
    });
    const userPath = 'users/user-1/retention/email';
    const challengeId = mocks.rows.get(userPath).challengeId;
    const queue = mocks.rows.get('retentionEmailQueue/user-1');
    mocks.rows.set('retentionEmailQueue/user-1', {
      ...queue, nextStep: 1, nextSendAt: new Date(0),
    });
    mocks.rows.set(userPath, {
      ...mocks.rows.get(userPath), nextStep: 1, nextSendAt: new Date(0),
    });
    mocks.send.mockClear();
    mocks.authGetUser
      .mockReset()
      .mockResolvedValueOnce({ email: 'learner@example.test', emailVerified: true, disabled: false })
      .mockResolvedValueOnce({ email: 'changed@example.test', emailVerified: true, disabled: false });

    await expect(deliverRetentionStep('user-1', 1)).rejects.toMatchObject({
      status: 409,
      message: 'retention_recipient_no_longer_eligible',
      deliveryState: 'paused',
      failureCode: 'auth_email_changed',
    });
    expect(mocks.send).not.toHaveBeenCalled();
    expect(mocks.rows.get(`retentionEmailDeliveries/${challengeId}_1`)).toMatchObject({
      state: 'failed', failureCode: 'auth_email_changed', retryable: false,
    });
    expect(mocks.rows.get('retentionEmailQueue/user-1')).toMatchObject({
      state: 'paused', pauseReason: 'auth_email_changed', nextSendAt: null,
    });
    expect(mocks.rows.get(userPath)).toMatchObject({
      state: 'paused', stopReason: 'auth_email_changed', nextSendAt: null,
    });
  });

  it('rechecks Firestore after the Auth await and never sends after a concurrent unsubscribe', async () => {
    await startRetentionChallenge('user-1', {
      requestId: 'request_12345678', targetLanguage: 'es', timezone: 'UTC',
    });
    const userPath = 'users/user-1/retention/email';
    const queuePath = 'retentionEmailQueue/user-1';
    const challengeId = mocks.rows.get(userPath).challengeId;
    mocks.rows.set(queuePath, {
      ...mocks.rows.get(queuePath), nextStep: 1, nextSendAt: new Date(0),
    });
    mocks.rows.set(userPath, {
      ...mocks.rows.get(userPath), nextStep: 1, nextSendAt: new Date(0),
    });
    mocks.send.mockClear();
    mocks.authGetUser
      .mockReset()
      .mockResolvedValueOnce({ email: 'learner@example.test', emailVerified: true, disabled: false })
      .mockImplementationOnce(async () => {
        mocks.rows.set(userPath, {
          ...mocks.rows.get(userPath), state: 'unsubscribed', stopReason: 'user_request',
        });
        mocks.rows.delete(queuePath);
        return { email: 'learner@example.test', emailVerified: true, disabled: false };
      });

    await expect(deliverRetentionStep('user-1', 1)).rejects.toMatchObject({
      status: 409, message: 'retention_send_cancelled', deliveryState: 'stopped',
    });
    expect(mocks.send).not.toHaveBeenCalled();
    expect(mocks.rows.get(`retentionEmailDeliveries/${challengeId}_1`)).toMatchObject({
      state: 'failed', failureCode: 'challenge_not_active', retryable: false,
    });
  });

  it('keeps retries idempotent and every issued unsubscribe token valid across secret rotation', async () => {
    const secretA = process.env.RETENTION_TOKEN_SECRET;
    await startRetentionChallenge('user-1', {
      requestId: 'request_12345678', targetLanguage: 'es', timezone: 'UTC',
    });
    const userPath = 'users/user-1/retention/email';
    const challengeId = mocks.rows.get(userPath).challengeId;
    const tokenA = unsubscribeToken('user-1', challengeId);
    const tokenHashA = createHash('sha256').update(tokenA, 'utf8').digest('hex');
    const queue = mocks.rows.get('retentionEmailQueue/user-1');
    mocks.rows.set('retentionEmailQueue/user-1', {
      ...queue, nextStep: 1, nextSendAt: new Date(0),
    });
    mocks.rows.set(userPath, {
      ...mocks.rows.get(userPath), nextStep: 1, nextSendAt: new Date(0),
    });
    mocks.send.mockResolvedValueOnce({
      data: null,
      error: { name: 'rate_limit_exceeded', statusCode: 429, message: 'try later' },
    });

    await expect(deliverRetentionStep('user-1', 1))
      .rejects.toMatchObject({ status: 502, deliveryState: 'backoff' });
    const firstRetryKey = mocks.send.mock.calls.at(-1)?.[1]?.idempotencyKey;
    const firstRetryPayload = mocks.send.mock.calls.at(-1)?.[0];
    const deliveryPath = `retentionEmailDeliveries/${challengeId}_1`;
    mocks.rows.set(deliveryPath, {
      ...mocks.rows.get(deliveryPath), retryAfterAt: new Date(0),
    });
    process.env.RETENTION_TOKEN_SECRET = `${secretA}-rotated`;
    process.env.RETENTION_TOKEN_SECRET_PREVIOUS = secretA;
    const tokenB = unsubscribeToken('user-1', challengeId);
    const tokenHashB = createHash('sha256').update(tokenB, 'utf8').digest('hex');
    mocks.send.mockResolvedValueOnce({ data: { id: 'email-after-secret-rotation' } });

    await expect(deliverRetentionStep('user-1', 1)).resolves.toMatchObject({ state: 'sent' });
    const secondRetryKey = mocks.send.mock.calls.at(-1)?.[1]?.idempotencyKey;
    const secondRetryPayload = mocks.send.mock.calls.at(-1)?.[0];
    expect(secondRetryKey).toBe(firstRetryKey);
    expect(secondRetryPayload).toEqual(firstRetryPayload);
    expect(tokenB).not.toBe(tokenA);
    expect(mocks.rows.get(`retentionUnsubscribeTokens/${tokenHashA}`)).toMatchObject({
      uid: 'user-1', challengeId,
    });
    expect(mocks.rows.has(`retentionUnsubscribeTokens/${tokenHashB}`)).toBe(false);
    const advancedQueue = mocks.rows.get('retentionEmailQueue/user-1');
    mocks.rows.set('retentionEmailQueue/user-1', {
      ...advancedQueue, nextStep: 2, nextSendAt: new Date(0),
    });
    mocks.rows.set(userPath, {
      ...mocks.rows.get(userPath), nextStep: 2, nextSendAt: new Date(0),
    });
    await expect(deliverRetentionStep('user-1', 2)).resolves.toMatchObject({ state: 'sent' });
    expect(mocks.rows.get(`retentionUnsubscribeTokens/${tokenHashB}`)).toMatchObject({
      uid: 'user-1', challengeId,
    });
    await expect(unsubscribeRetentionToken(tokenA)).resolves.toEqual({ state: 'unsubscribed' });
    await expect(unsubscribeRetentionToken(tokenB)).resolves.toEqual({ state: 'unsubscribed' });
    expect(mocks.rows.get(userPath)).toMatchObject({ state: 'unsubscribed' });
    expect(mocks.rows.has('retentionEmailQueue/user-1')).toBe(false);
  });

  it('pauses before Resend when a retry would reuse an idempotency key with a changed payload', async () => {
    await startRetentionChallenge('user-1', {
      requestId: 'request_12345678', targetLanguage: 'es', timezone: 'UTC',
    });
    const userPath = 'users/user-1/retention/email';
    const challengeId = mocks.rows.get(userPath).challengeId;
    const queue = mocks.rows.get('retentionEmailQueue/user-1');
    mocks.rows.set('retentionEmailQueue/user-1', {
      ...queue, nextStep: 1, nextSendAt: new Date(0),
    });
    mocks.rows.set(userPath, {
      ...mocks.rows.get(userPath), nextStep: 1, nextSendAt: new Date(0),
    });
    mocks.send.mockResolvedValueOnce({
      data: null,
      error: { name: 'rate_limit_exceeded', statusCode: 429, message: 'try later' },
    });
    await expect(deliverRetentionStep('user-1', 1))
      .rejects.toMatchObject({ status: 502, deliveryState: 'backoff' });
    const deliveryPath = `retentionEmailDeliveries/${challengeId}_1`;
    mocks.rows.set(deliveryPath, {
      ...mocks.rows.get(deliveryPath), retryAfterAt: new Date(0),
    });
    process.env.RESEND_FROM = 'HablaYa <changed-sender@updates.hablaya.cloud>';
    const sendsBeforeRetry = mocks.send.mock.calls.length;

    await expect(deliverRetentionStep('user-1', 1)).rejects.toMatchObject({
      status: 409,
      message: 'retention_provider_payload_changed',
      deliveryState: 'paused',
    });
    expect(mocks.send).toHaveBeenCalledTimes(sendsBeforeRetry);
    expect(mocks.rows.get(userPath)).toMatchObject({
      state: 'paused', stopReason: 'provider_payload_changed',
    });
  });

  it('enforces one global 90-attempt UTC-day cap across immediate and cron dispatch', async () => {
    const day = new Date().toISOString().slice(0, 10);
    mocks.rows.set(`retentionDispatchDays/${day}`, { day, count: RETENTION_DAILY_CAP });
    const result = await startRetentionChallenge('user-1', {
      requestId: 'request_12345678', targetLanguage: 'es', timezone: 'UTC',
    });

    expect(result.delivery).toBe('daily_cap');
    expect(mocks.send).not.toHaveBeenCalled();
    const cron = await dispatchDueRetention();
    expect(cron).toMatchObject({ attempted: 1, sent: 0, skipped: 1, failed: 0 });
  });

  it('bounds start-stop churn while retaining recent unsubscribe links with expiry', async () => {
    for (let index = 0; index < RETENTION_START_DAILY_CAP; index += 1) {
      await startRetentionChallenge('user-1', {
        requestId: `request_churn_${index}`,
        targetLanguage: 'es',
        timezone: 'UTC',
      });
      await stopRetentionChallenge('user-1');
    }

    await expect(startRetentionChallenge('user-1', {
      requestId: 'request_churn_blocked',
      targetLanguage: 'es',
      timezone: 'UTC',
    })).rejects.toMatchObject({ status: 429, message: 'retention_start_rate_limited' });

    const tokenRows = [...mocks.rows.keys()].filter((path) => path.startsWith('retentionUnsubscribeTokens/'));
    expect(tokenRows).toHaveLength(RETENTION_START_DAILY_CAP);
    for (const path of tokenRows) {
      expect(mocks.rows.get(path)?.expiresAt).toBeInstanceOf(Date);
      expect(mocks.rows.get(path).expiresAt.getTime()).toBeGreaterThan(Date.now() + (30 * 86400000));
    }
    expect(mocks.send).toHaveBeenCalledTimes(RETENTION_START_DAILY_CAP);
  });

  it('lets any recent opaque retention token stop the currently active challenge', async () => {
    await startRetentionChallenge('user-1', {
      requestId: 'request_12345678', targetLanguage: 'es', timezone: 'UTC',
    });
    const challengeId = mocks.rows.get('users/user-1/retention/email').challengeId;
    const token = unsubscribeToken('user-1', challengeId);
    expect(token).not.toContain('user-1');
    expect(token).not.toContain('learner');

    await expect(unsubscribeRetentionToken(token)).resolves.toEqual({ state: 'unsubscribed' });
    expect(mocks.rows.get('users/user-1/retention/email')?.state).toBe('unsubscribed');
    expect(mocks.rows.has('retentionEmailQueue/user-1')).toBe(false);
    await expect(unsubscribeRetentionToken(token)).resolves.toEqual({ state: 'unsubscribed' });
    await startRetentionChallenge('user-1', {
      requestId: 'request_abcdefgh', targetLanguage: 'es', timezone: 'UTC',
    });
    const replacementChallengeId = mocks.rows.get('users/user-1/retention/email').challengeId;
    expect(replacementChallengeId).not.toBe(challengeId);
    await expect(unsubscribeRetentionToken(token)).resolves.toEqual({ state: 'unsubscribed' });
    expect(mocks.rows.get('users/user-1/retention/email')).toMatchObject({
      state: 'unsubscribed',
      challengeId: replacementChallengeId,
      unsubscribeSourceChallengeId: challengeId,
    });
    expect(mocks.rows.has('retentionEmailQueue/user-1')).toBe(false);
  });

  it('rejects a syntactically valid random unsubscribe wrapper before any Firestore read', async () => {
    mocks.documentReads.length = 0;
    const randomWrapper = `${'a'.repeat(43)}.${'b'.repeat(22)}`;

    await expect(unsubscribeRetentionToken(randomWrapper))
      .rejects.toMatchObject({ status: 400, message: 'invalid_unsubscribe_token' });

    expect(mocks.documentReads).toEqual([]);
  });

  it('rejects and removes unsubscribe tokens only after their retention window expires', async () => {
    await startRetentionChallenge('user-1', {
      requestId: 'request_12345678', targetLanguage: 'es', timezone: 'UTC',
    });
    const challengeId = mocks.rows.get('users/user-1/retention/email').challengeId;
    const token = unsubscribeToken('user-1', challengeId);
    const hash = createHash('sha256').update(token, 'utf8').digest('hex');
    mocks.rows.set(`retentionUnsubscribeTokens/${hash}`, {
      ...mocks.rows.get(`retentionUnsubscribeTokens/${hash}`),
      expiresAt: new Date(0),
    });

    await expect(unsubscribeRetentionToken(token))
      .rejects.toMatchObject({ status: 410, message: 'expired_unsubscribe_token' });
    expect(mocks.rows.has(`retentionUnsubscribeTokens/${hash}`)).toBe(false);
  });

  it('does not recreate an unsubscribe token removed before its transaction reads it', async () => {
    await startRetentionChallenge('user-1', {
      requestId: 'request_12345678', targetLanguage: 'es', timezone: 'UTC',
    });
    const challengeId = mocks.rows.get('users/user-1/retention/email').challengeId;
    const token = unsubscribeToken('user-1', challengeId);
    const hash = createHash('sha256').update(token, 'utf8').digest('hex');
    const tokenPath = `retentionUnsubscribeTokens/${hash}`;
    const originalRunTransaction = mocks.database.runTransaction;
    mocks.database.runTransaction = function runTransactionAfterTokenCleanup(callback) {
      mocks.rows.delete(tokenPath);
      return originalRunTransaction.call(this, callback);
    };

    try {
      await expect(unsubscribeRetentionToken(token))
        .rejects.toMatchObject({ status: 404, message: 'invalid_unsubscribe_token' });
    } finally {
      mocks.database.runTransaction = originalRunTransaction;
    }
    expect(mocks.rows.has(tokenPath)).toBe(false);
  });

  it('fails closed after an uncertain provider outcome and applies bounce suppression', async () => {
    mocks.send.mockResolvedValueOnce({
      data: null,
      error: {
        name: 'application_error',
        statusCode: null,
        message: 'Unable to fetch data. The request could not be resolved.',
      },
      headers: null,
    });
    const started = await startRetentionChallenge('user-1', {
      requestId: 'request_12345678', targetLanguage: 'es', timezone: 'UTC',
    });
    const challengeId = mocks.rows.get('users/user-1/retention/email').challengeId;
    expect(started.delivery).toBe('paused');
    expect(mocks.rows.get(`retentionEmailDeliveries/${challengeId}_0`)?.state).toBe('uncertain');
    await expect(deliverRetentionStep('user-1', 0)).resolves.toMatchObject({ state: 'uncertain' });
    expect(mocks.send).toHaveBeenCalledTimes(1);

    mocks.rows.set(providerPath('provider-2'), { deliveryKey: `${challengeId}_0`, uid: 'user-1' });
    await applyResendWebhook({
      type: 'email.bounced',
      created_at: '2026-08-21T12:00:00.000Z',
      data: { email_id: 'provider-2' },
    });
    expect(mocks.rows.get('users/user-1/retention/email')?.state).toBe('suppressed');
    expect(mocks.rows.has('retentionEmailQueue/user-1')).toBe(false);
  });

  it('keeps a final-step complaint durable and blocks a new challenge to the same recipient', async () => {
    await startRetentionChallenge('user-1', {
      requestId: 'request_12345678', targetLanguage: 'es', timezone: 'UTC',
    });
    const userPath = 'users/user-1/retention/email';
    const challengeId = mocks.rows.get(userPath).challengeId;
    const queue = mocks.rows.get('retentionEmailQueue/user-1');
    mocks.rows.set('retentionEmailQueue/user-1', {
      ...queue, nextStep: 5, nextSendAt: new Date(0),
    });
    mocks.rows.set(userPath, {
      ...mocks.rows.get(userPath), nextStep: 5, nextSendAt: new Date(0),
    });

    await expect(deliverRetentionStep('user-1', 5)).resolves.toMatchObject({
      state: 'sent', step: 5, providerId: 'email-2',
    });
    expect(mocks.rows.get(userPath)).toMatchObject({ state: 'completed', nextStep: 6 });

    await applyResendWebhook({
      type: 'email.complained',
      created_at: '2026-08-21T12:30:00.000Z',
      data: { email_id: 'email-2' },
    }, { eventId: 'evt-final-complaint' });

    const hash = createHash('sha256').update('learner@example.test', 'utf8').digest('hex');
    expect(mocks.rows.get(userPath)).toMatchObject({
      state: 'suppressed',
      stopReason: 'email.complained',
      providerSuppressions: {
        [hash]: { reason: 'email.complained' },
      },
    });
    await expect(startRetentionChallenge('user-1', {
      requestId: 'request_after_complaint', targetLanguage: 'es', timezone: 'UTC',
    })).rejects.toMatchObject({ status: 409, message: 'retention_recipient_suppressed' });
    expect(mocks.send).toHaveBeenCalledTimes(2);
  });

  it('pauses a challenge after a permanent provider rejection instead of draining the daily cap', async () => {
    mocks.send.mockResolvedValueOnce({
      data: null,
      error: { name: 'validation_error', statusCode: 422, message: 'sender invalid' },
    });

    const started = await startRetentionChallenge('user-1', {
      requestId: 'request_12345678', targetLanguage: 'es', timezone: 'UTC',
    });
    const challengeId = mocks.rows.get('users/user-1/retention/email').challengeId;

    expect(started.delivery).toBe('paused');
    expect(mocks.rows.get(`retentionEmailDeliveries/${challengeId}_0`)).toMatchObject({
      state: 'failed', retryable: false,
    });
    expect(mocks.rows.get('retentionEmailQueue/user-1')).toMatchObject({
      state: 'paused', pauseReason: 'provider_rejected',
    });
    await expect(dispatchDueRetention()).resolves.toMatchObject({ attempted: 0, sent: 0, failed: 0 });
    expect(mocks.send).toHaveBeenCalledTimes(1);
  });

  it('backs off transient provider responses and stops after three bounded attempts', async () => {
    const rateLimited = {
      data: null,
      error: { name: 'rate_limit_exceeded', statusCode: 429, message: 'try later' },
    };
    mocks.send.mockResolvedValue(rateLimited);

    const started = await startRetentionChallenge('user-1', {
      requestId: 'request_12345678', targetLanguage: 'es', timezone: 'UTC',
    });
    const challengeId = mocks.rows.get('users/user-1/retention/email').challengeId;
    const deliveryPath = `retentionEmailDeliveries/${challengeId}_0`;
    expect(started.delivery).toBe('backoff');
    expect(mocks.rows.get('retentionEmailQueue/user-1')?.state).toBe('active');
    await expect(dispatchDueRetention()).resolves.toMatchObject({ attempted: 0 });

    for (let attempt = 2; attempt <= 3; attempt += 1) {
      const due = new Date(0);
      mocks.rows.set('retentionEmailQueue/user-1', {
        ...mocks.rows.get('retentionEmailQueue/user-1'), nextSendAt: due,
      });
      mocks.rows.set('users/user-1/retention/email', {
        ...mocks.rows.get('users/user-1/retention/email'), nextSendAt: due,
      });
      mocks.rows.set(deliveryPath, {
        ...mocks.rows.get(deliveryPath), retryAfterAt: due,
      });
      await expect(deliverRetentionStep('user-1', 0))
        .rejects.toMatchObject({ status: 502, message: 'retention_provider_error' });
      expect(mocks.rows.get(deliveryPath)?.attemptCount).toBe(attempt);
    }

    expect(mocks.send).toHaveBeenCalledTimes(3);
    expect(mocks.rows.get('retentionEmailQueue/user-1')).toMatchObject({
      state: 'paused', pauseReason: 'provider_retry_exhausted',
    });
    await expect(dispatchDueRetention()).resolves.toMatchObject({ attempted: 0 });

    await applyResendWebhook({
      type: 'email.delivered',
      created_at: '2026-08-21T12:05:00.000Z',
      data: {
        email_id: 'provider-late-after-retries',
        tags: {
          campaign: 'speaking-challenge-7d',
          delivery_key: `${challengeId}_0`,
        },
      },
    }, { eventId: 'evt-late-after-retries' });
    expect(mocks.rows.get('users/user-1/retention/email')).toMatchObject({ state: 'active', nextStep: 1 });
    expect(mocks.rows.get('retentionEmailQueue/user-1')).toMatchObject({ state: 'active', nextStep: 1 });
  });

  it('advances past a definitive email.failed event without replaying the same provider key', async () => {
    mocks.send.mockResolvedValueOnce({
      data: null,
      error: { name: 'application_error', statusCode: null, message: 'network outcome unknown' },
    });
    await startRetentionChallenge('user-1', {
      requestId: 'request_12345678', targetLanguage: 'es', timezone: 'UTC',
    });
    const challengeId = mocks.rows.get('users/user-1/retention/email').challengeId;

    await applyResendWebhook({
      type: 'email.failed',
      created_at: '2026-08-21T12:10:00.000Z',
      data: {
        email_id: 'provider-definitive-failure',
        tags: {
          campaign: 'speaking-challenge-7d',
          delivery_key: `${challengeId}_0`,
        },
      },
    }, { eventId: 'evt-definitive-failure' });

    expect(mocks.rows.get(`retentionEmailDeliveries/${challengeId}_0`)?.state).toBe('failed');
    expect(mocks.rows.get('users/user-1/retention/email')).toMatchObject({ state: 'active', nextStep: 1 });
    expect(mocks.rows.get('retentionEmailQueue/user-1')).toMatchObject({ state: 'active', nextStep: 1 });
    await expect(deliverRetentionStep('user-1', 0)).resolves.toMatchObject({ state: 'not_due' });
    expect(mocks.send).toHaveBeenCalledTimes(1);
  });

  it('does not resurrect a queue when stop wins while a claimed send is in flight', async () => {
    let resolveSend;
    mocks.send.mockImplementationOnce(() => new Promise((resolve) => { resolveSend = resolve; }));
    const starting = startRetentionChallenge('user-1', {
      requestId: 'request_12345678', targetLanguage: 'es', timezone: 'UTC',
    });

    await vi.waitFor(() => expect(mocks.send).toHaveBeenCalledTimes(1));
    await stopRetentionChallenge('user-1');
    resolveSend({ data: { id: 'provider-in-flight' } });
    await expect(starting).resolves.toMatchObject({ delivery: 'sent' });

    expect(mocks.rows.get('users/user-1/retention/email')?.state).toBe('stopped');
    expect(mocks.rows.has('retentionEmailQueue/user-1')).toBe(false);
    expect(mocks.rows.get(providerPath('provider-in-flight')))
      .toMatchObject({ uid: 'user-1' });
  });

  it('does not recreate delivery or provider roots when deletion starts during provider send', async () => {
    const challengeId = 'delete_during_send_12345';
    const base = {
      uid: 'user-1', challengeId, state: 'active', targetLanguage: 'es',
      recipientHash: testRecipientHash(),
      consentVersion: RETENTION_CONSENT_VERSION,
      startedAt: new Date(), nextStep: 0, nextSendAt: new Date(0),
    };
    mocks.rows.set('users/user-1/retention/email', { ...base });
    mocks.rows.set('retentionEmailQueue/user-1', { ...base });
    mocks.send.mockImplementationOnce(async () => {
      mocks.rows.set(deletionJobPath('user-1'), { stage: 'external_cleanup' });
      for (const path of [...mocks.rows.keys()]) {
        if (path === 'users/user-1/retention/email'
          || path === 'retentionEmailQueue/user-1'
          || path.startsWith('retentionEmailDeliveries/')
          || path.startsWith('retentionUnsubscribeTokens/')
          || path.startsWith('users/user-1/externalRefs/')) {
          mocks.rows.delete(path);
        }
      }
      return { data: { id: 'provider-after-deletion' } };
    });

    await expect(deliverRetentionStep('user-1', 0)).resolves.toMatchObject({
      state: 'sent', ignored: true, reason: 'account_deletion_pending', advanced: false,
    });

    expect(mocks.rows.has(`retentionEmailDeliveries/${challengeId}_0`)).toBe(false);
    expect(mocks.rows.has(providerPath('provider-after-deletion'))).toBe(false);
    expect([...mocks.rows.keys()].some((path) => path.startsWith('users/user-1/externalRefs/'))).toBe(false);
  });

  it('lets a signed delivered webhook win an ambiguous send race atomically', async () => {
    let rejectSend;
    mocks.send.mockImplementationOnce(() => new Promise((resolve, reject) => { rejectSend = reject; }));
    const starting = startRetentionChallenge('user-1', {
      requestId: 'request_12345678', targetLanguage: 'es', timezone: 'UTC',
    });

    await vi.waitFor(() => expect(mocks.send).toHaveBeenCalledTimes(1));
    const challengeId = mocks.rows.get('users/user-1/retention/email').challengeId;
    await applyResendWebhook({
      type: 'email.delivered',
      created_at: '2026-08-21T12:30:00.000Z',
      data: {
        email_id: 'provider-raced-delivery',
        tags: {
          campaign: 'speaking-challenge-7d',
          delivery_key: `${challengeId}_0`,
        },
      },
    }, { eventId: 'evt-raced-delivery' });
    rejectSend(Object.assign(new Error('socket reset'), { name: 'FetchError' }));

    await expect(starting).resolves.toMatchObject({ delivery: 'delivered' });
    expect(mocks.rows.get(`retentionEmailDeliveries/${challengeId}_0`)?.state).toBe('delivered');
    expect(mocks.rows.get('users/user-1/retention/email')).toMatchObject({ state: 'active', nextStep: 1 });
    expect(mocks.rows.get('retentionEmailQueue/user-1')).toMatchObject({ state: 'active', nextStep: 1 });
  });

  it('reclaims an expired send lease only inside the provider idempotency window', async () => {
    const challengeId = 'lease_recovery_id_123456';
    const now = Date.now();
    const base = {
      uid: 'user-1', challengeId, state: 'active', targetLanguage: 'es',
      recipientHash: testRecipientHash(),
      consentVersion: RETENTION_CONSENT_VERSION,
      startedAt: new Date(now - 3600000), nextStep: 0, nextSendAt: new Date(0),
    };
    mocks.rows.set('users/user-1/retention/email', { ...base });
    mocks.rows.set('retentionEmailQueue/user-1', { ...base });
    mocks.rows.set(`retentionEmailDeliveries/${challengeId}_0`, {
      uid: 'user-1', challengeId, step: 0, state: 'sending',
      firstClaimedAt: new Date(now - 3600000), leaseUntil: new Date(now - 1000),
    });
    const day = new Date().toISOString().slice(0, 10);
    mocks.rows.set(`retentionDispatchDays/${day}`, { day, count: RETENTION_DAILY_CAP });

    await expect(deliverRetentionStep('user-1', 0)).resolves.toMatchObject({ state: 'sent' });
    expect(mocks.send).toHaveBeenCalledTimes(1);
    expect(mocks.rows.get(`retentionEmailDeliveries/${challengeId}_0`)).toMatchObject({
      state: 'sent', attemptCount: 1,
    });
    expect(mocks.rows.get(`retentionDispatchDays/${day}`)?.count).toBe(RETENTION_DAILY_CAP);

    const oldChallengeId = 'old_lease_boundary_12345';
    const oldBase = { ...base, challengeId: oldChallengeId };
    mocks.rows.set('users/user-2/retention/email', { ...oldBase, uid: 'user-2' });
    mocks.rows.set('retentionEmailQueue/user-2', { ...oldBase, uid: 'user-2' });
    mocks.rows.set(`retentionEmailDeliveries/${oldChallengeId}_0`, {
      uid: 'user-2', challengeId: oldChallengeId, step: 0, state: 'sending',
      firstClaimedAt: new Date(now - (24 * 3600000)), leaseUntil: new Date(now - 1000),
    });

    await expect(deliverRetentionStep('user-2', 0)).resolves.toMatchObject({ state: 'uncertain' });
    expect(mocks.send).toHaveBeenCalledTimes(1);
    expect(mocks.rows.get('users/user-2/retention/email')?.state).toBe('paused');
    expect(mocks.rows.get('retentionEmailQueue/user-2')?.state).toBe('paused');
  });

  it('pauses a due challenge when its Auth recipient becomes permanently ineligible', async () => {
    await startRetentionChallenge('user-1', {
      requestId: 'request_12345678', targetLanguage: 'es', timezone: 'UTC',
    });
    const queue = mocks.rows.get('retentionEmailQueue/user-1');
    mocks.rows.set('retentionEmailQueue/user-1', { ...queue, nextStep: 1, nextSendAt: new Date(0) });
    mocks.rows.set('users/user-1/retention/email', {
      ...mocks.rows.get('users/user-1/retention/email'), nextStep: 1, nextSendAt: new Date(0),
    });
    mocks.authGetUser.mockResolvedValueOnce({
      email: 'learner@example.test', emailVerified: true, disabled: true,
    });
    mocks.send.mockClear();

    await expect(deliverRetentionStep('user-1', 1))
      .rejects.toMatchObject({ status: 409, message: 'account_disabled' });
    expect(mocks.send).not.toHaveBeenCalled();
    expect(mocks.rows.get('users/user-1/retention/email')).toMatchObject({
      state: 'paused', stopReason: 'account_disabled', nextSendAt: null,
    });
    expect(mocks.rows.get('retentionEmailQueue/user-1')).toMatchObject({
      state: 'paused', pauseReason: 'account_disabled', nextSendAt: null,
    });
  });

  it('does not migrate consent when the verified Auth email changes between challenge days', async () => {
    await startRetentionChallenge('user-1', {
      requestId: 'request_12345678', targetLanguage: 'es', timezone: 'UTC',
    });
    const userPath = 'users/user-1/retention/email';
    const queuePath = 'retentionEmailQueue/user-1';
    const challengeId = mocks.rows.get(userPath).challengeId;
    const consentedHash = mocks.rows.get(userPath).recipientHash;
    mocks.rows.set(queuePath, {
      ...mocks.rows.get(queuePath), nextStep: 1, nextSendAt: new Date(0),
    });
    mocks.rows.set(userPath, {
      ...mocks.rows.get(userPath), nextStep: 1, nextSendAt: new Date(0),
    });
    mocks.authGetUser.mockResolvedValue({
      email: 'new-address@example.test', emailVerified: true, disabled: false,
    });
    mocks.send.mockClear();

    await expect(deliverRetentionStep('user-1', 1))
      .resolves.toEqual({ state: 'auth_email_changed' });

    expect(mocks.send).not.toHaveBeenCalled();
    expect(mocks.rows.has(queuePath)).toBe(false);
    expect(mocks.rows.get(userPath)).toMatchObject({
      state: 'paused', stopReason: 'auth_email_changed', nextSendAt: null,
      recipientHash: consentedHash,
      consentVersion: RETENTION_CONSENT_VERSION,
    });
    expect(mocks.rows.has(`retentionEmailDeliveries/${challengeId}_1`)).toBe(false);

    const restarted = await startRetentionChallenge('user-1', {
      requestId: 'request_new_address', targetLanguage: 'es', timezone: 'UTC',
    });
    expect(restarted).toMatchObject({ replay: false, delivery: 'sent' });
    expect(mocks.send).toHaveBeenCalledTimes(1);
    expect(mocks.send.mock.calls[0][0].to).toBe('new-address@example.test');
    expect(mocks.rows.get(userPath)).toMatchObject({
      state: 'active',
      recipientHash: testRecipientHash('new-address@example.test'),
      consentVersion: RETENTION_CONSENT_VERSION,
    });
  });

  it('does not claim a later delivery from a stale persisted consent version', async () => {
    await startRetentionChallenge('user-1', {
      requestId: 'request_12345678', targetLanguage: 'es', timezone: 'UTC',
    });
    const userPath = 'users/user-1/retention/email';
    const queuePath = 'retentionEmailQueue/user-1';
    const challengeId = mocks.rows.get(userPath).challengeId;
    mocks.rows.set(queuePath, {
      ...mocks.rows.get(queuePath), consentVersion: '2025-legacy',
      nextStep: 1, nextSendAt: new Date(0),
    });
    mocks.rows.set(userPath, {
      ...mocks.rows.get(userPath), consentVersion: '2025-legacy',
      nextStep: 1, nextSendAt: new Date(0),
    });
    mocks.send.mockClear();

    await expect(deliverRetentionStep('user-1', 1))
      .resolves.toEqual({ state: 'consent_version_stale' });

    expect(mocks.send).not.toHaveBeenCalled();
    expect(mocks.rows.has(queuePath)).toBe(false);
    expect(mocks.rows.has(`retentionEmailDeliveries/${challengeId}_1`)).toBe(false);
    expect(mocks.rows.get(userPath)).toMatchObject({
      state: 'paused', stopReason: 'consent_version_stale', nextSendAt: null,
    });
  });

  it('scopes a late suppression webhook by hashed recipient after an address change', async () => {
    await startRetentionChallenge('user-1', {
      requestId: 'request_12345678', targetLanguage: 'es', timezone: 'UTC',
    });
    const firstChallengeId = mocks.rows.get('users/user-1/retention/email').challengeId;
    await stopRetentionChallenge('user-1');
    mocks.authGetUser.mockResolvedValue({ email: 'new-address@example.test', emailVerified: true });
    await startRetentionChallenge('user-1', {
      requestId: 'request_abcdefgh', targetLanguage: 'fr', timezone: 'UTC',
    });
    const current = mocks.rows.get('users/user-1/retention/email');
    expect(current.challengeId).not.toBe(firstChallengeId);

    await applyResendWebhook({
      type: 'email.bounced',
      created_at: '2026-08-21T13:00:00.000Z',
      data: { email_id: 'email-1' },
    }, { eventId: 'evt-old-bounce' });

    expect(mocks.rows.get(`retentionEmailDeliveries/${firstChallengeId}_0`)?.state).toBe('suppressed');
    expect(mocks.rows.get('users/user-1/retention/email')).toMatchObject({
      challengeId: current.challengeId,
      state: 'active',
      targetLanguage: 'fr',
    });
    expect(mocks.rows.get('retentionEmailQueue/user-1')?.challengeId).toBe(current.challengeId);
    const firstRecipientHash = createHash('sha256').update('learner@example.test', 'utf8').digest('hex');
    expect(mocks.rows.get('users/user-1/retention/email')?.providerSuppressions).toMatchObject({
      [firstRecipientHash]: { reason: 'email.bounced' },
    });
  });

  it('never sends to a changed address and keeps a late old-address bounce scoped', async () => {
    await startRetentionChallenge('user-1', {
      requestId: 'request_12345678', targetLanguage: 'es', timezone: 'UTC',
    });
    const userPath = 'users/user-1/retention/email';
    const challengeId = mocks.rows.get(userPath).challengeId;
    const queue = mocks.rows.get('retentionEmailQueue/user-1');
    mocks.rows.set('retentionEmailQueue/user-1', {
      ...queue, nextStep: 1, nextSendAt: new Date(0),
    });
    mocks.rows.set(userPath, {
      ...mocks.rows.get(userPath), nextStep: 1, nextSendAt: new Date(0),
    });
    mocks.authGetUser.mockResolvedValue({ email: 'new-address@example.test', emailVerified: true });
    mocks.send.mockClear();
    await expect(deliverRetentionStep('user-1', 1))
      .resolves.toEqual({ state: 'auth_email_changed' });
    expect(mocks.send).not.toHaveBeenCalled();
    expect(mocks.rows.has('retentionEmailQueue/user-1')).toBe(false);
    expect(mocks.rows.has(`retentionEmailDeliveries/${challengeId}_1`)).toBe(false);

    await applyResendWebhook({
      type: 'email.bounced',
      created_at: '2026-08-21T13:30:00.000Z',
      data: { email_id: 'email-1' },
    }, { eventId: 'evt-old-address-bounce' });

    const oldRecipientHash = createHash('sha256').update('learner@example.test', 'utf8').digest('hex');
    expect(mocks.rows.get(userPath)).toMatchObject({
      challengeId,
      state: 'suppressed',
      providerSuppressions: {
        [oldRecipientHash]: { reason: 'email.bounced' },
      },
    });
    expect(mocks.rows.has('retentionEmailQueue/user-1')).toBe(false);
  });

  it('records a generic provider failure without treating it as recipient suppression', async () => {
    await startRetentionChallenge('user-1', {
      requestId: 'request_12345678', targetLanguage: 'es', timezone: 'UTC',
    });
    const challengeId = mocks.rows.get('users/user-1/retention/email').challengeId;

    await applyResendWebhook({
      type: 'email.failed',
      created_at: '2026-08-21T14:00:00.000Z',
      data: { email_id: 'email-1' },
    }, { eventId: 'evt-failed' });

    expect(mocks.rows.get('users/user-1/retention/email')).toMatchObject({
      state: 'active',
    });
    expect(mocks.rows.has('retentionEmailQueue/user-1')).toBe(true);
    expect(mocks.rows.get(`retentionEmailDeliveries/${challengeId}_0`)?.state).toBe('failed');
  });

  it('deduplicates and orders provider events by signed event metadata', async () => {
    await startRetentionChallenge('user-1', {
      requestId: 'request_12345678', targetLanguage: 'es', timezone: 'UTC',
    });

    const delivered = {
      type: 'email.delivered',
      created_at: '2026-08-21T15:00:00.000Z',
      data: { email_id: 'email-1' },
    };
    await expect(applyResendWebhook(delivered, { eventId: 'evt-delivered' }))
      .resolves.toMatchObject({ state: 'delivered' });
    await expect(applyResendWebhook(delivered, { eventId: 'evt-delivered' }))
      .resolves.toMatchObject({ duplicate: true, state: 'delivered' });
    await expect(applyResendWebhook({
      type: 'email.failed',
      created_at: '2026-08-21T14:59:00.000Z',
      data: { email_id: 'email-1' },
    }, { eventId: 'evt-stale-failure' }))
      .resolves.toMatchObject({ stale: true, state: 'delivered' });

    await expect(applyResendWebhook({
      type: 'email.failed',
      created_at: '2026-08-21T16:00:00.000Z',
      data: { email_id: 'email-1' },
    }, { eventId: 'evt-newer-failure' })).resolves.toMatchObject({ state: 'failed' });
    await expect(applyResendWebhook({
      type: 'email.delivered',
      created_at: '2026-08-21T16:01:00.000Z',
      data: { email_id: 'email-1' },
    }, { eventId: 'evt-newest-delivery' })).resolves.toMatchObject({ state: 'delivered' });

    expect(mocks.rows.get('users/user-1/retention/email')?.state).toBe('active');
    expect(mocks.rows.has('retentionEmailQueue/user-1')).toBe(true);
  });

  it('acknowledges a late webhook without writes after account deletion begins', async () => {
    const challengeId = 'webhook_after_delete_123';
    const key = `${challengeId}_0`;
    mocks.rows.set(providerPath('provider-after-delete'), { deliveryKey: key, uid: 'user-1' });
    mocks.rows.set(`retentionEmailDeliveries/${key}`, {
      uid: 'user-1', challengeId, step: 0, state: 'sent',
    });
    mocks.rows.set(deletionJobPath('user-1'), { stage: 'firestore_cleanup' });

    await expect(applyResendWebhook({
      type: 'email.delivered',
      created_at: '2026-08-21T16:30:00.000Z',
      data: { email_id: 'provider-after-delete' },
    }, { eventId: 'evt-after-delete' })).resolves.toEqual({
      ignored: true,
      reason: 'account_deletion_pending',
    });

    expect(mocks.rows.get(`retentionEmailDeliveries/${key}`)).toMatchObject({ state: 'sent' });
    expect(mocks.rows.has(externalRefPath('user-1', `retentionEmailDeliveries/${key}`))).toBe(false);
    expect(mocks.rows.has(externalRefPath('user-1', providerPath('provider-after-delete')))).toBe(false);
  });

  it('asks Resend to retry a tagged event until its send mapping commits', async () => {
    await expect(applyResendWebhook({
      type: 'email.delivered',
      created_at: '2026-08-21T16:00:00.000Z',
      data: {
        email_id: 'provider-not-committed',
        tags: { campaign: 'speaking-challenge-7d' },
      },
    }, { eventId: 'evt-race' })).rejects.toMatchObject({
      status: 503,
      message: 'retention_provider_mapping_pending',
    });

    await expect(applyResendWebhook({
      type: 'email.delivered',
      created_at: '2026-08-21T16:00:00.000Z',
      data: { email_id: 'unrelated-provider' },
    })).resolves.toEqual({ ignored: true });
  });

  it('recovers a missing provider mapping from a delivery tag containing an underscore', async () => {
    const challengeId = 'id_with_underscore_12345';
    const key = `${challengeId}_0`;
    const base = {
      uid: 'user-1', challengeId, state: 'active', targetLanguage: 'es',
      startedAt: new Date(), nextStep: 0, nextSendAt: new Date(0),
    };
    mocks.rows.set('users/user-1/retention/email', { ...base });
    mocks.rows.set('retentionEmailQueue/user-1', { ...base });
    mocks.rows.set(`retentionEmailDeliveries/${key}`, {
      uid: 'user-1', challengeId, step: 0, state: 'sending',
    });

    await expect(applyResendWebhook({
      type: 'email.delivered',
      created_at: '2026-08-21T16:30:00.000Z',
      data: {
        email_id: 'provider-tag-recovery',
        tags: { campaign: 'speaking-challenge-7d', delivery_key: key },
      },
    }, { eventId: 'evt-tag-recovery' })).resolves.toMatchObject({ state: 'delivered' });

    expect(mocks.rows.get(providerPath('provider-tag-recovery'))).toMatchObject({
      uid: 'user-1', deliveryKey: key,
    });
    expect(mocks.rows.get('retentionEmailQueue/user-1')).toMatchObject({ state: 'active', nextStep: 1 });
  });
});
