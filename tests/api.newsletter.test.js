import { createHash } from 'node:crypto';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => {
  const rows = new Map();
  let transactionTail = Promise.resolve();
  const send = vi.fn();
  const contactGet = vi.fn();
  const contactCreate = vi.fn();
  const contactList = vi.fn();
  const contactUpdate = vi.fn();
  const contactRemove = vi.fn();
  const segmentAdd = vi.fn();
  const segmentRemove = vi.fn();
  const segmentList = vi.fn();
  const topicUpdate = vi.fn();
  const topicList = vi.fn();
  const authGetUser = vi.fn();
  const provider = {
    exists: false,
    id: 'contact-1',
    email: 'learner@example.test',
    unsubscribed: true,
    segmentMember: false,
    topicOptedIn: false,
  };

  const snapshot = (path) => {
    const ref = doc(path);
    return {
      exists: rows.has(path),
      data: () => rows.get(path),
      id: path.split('/').at(-1),
      ref,
    };
  };

  const write = (path, value, options = {}) => {
    const next = options.merge ? { ...(rows.get(path) || {}), ...value } : { ...value };
    rows.set(path, next);
  };

  const doc = (path) => ({
    path,
    id: path.split('/').at(-1),
    get: async () => snapshot(path),
    set: async (value, options) => write(path, value, options),
    delete: async () => rows.delete(path),
  });

  const transaction = {
    get: async (ref) => snapshot(ref.path),
    set: (ref, value, options) => write(ref.path, value, options),
    delete: (ref) => rows.delete(ref.path),
  };

  const database = {
    doc,
    runTransaction(callback) {
      const run = transactionTail.then(() => callback(transaction));
      transactionTail = run.catch(() => {});
      return run;
    },
    collection(name) {
      const filters = [];
      let take = Infinity;
      let afterId = '';
      const query = {
        where(field, operator, value) {
          filters.push({ field, operator, value });
          return query;
        },
        orderBy() { return query; },
        startAfter(value) {
          afterId = String(value?.id || value || '');
          return query;
        },
        limit(value) { take = value; return query; },
        async get() {
          const prefix = `${name}/`;
          const docs = [...rows.entries()]
            .filter(([path]) => path.startsWith(prefix) && !path.slice(prefix.length).includes('/'))
            .sort(([left], [right]) => left.localeCompare(right))
            .filter(([path]) => !afterId || path.slice(prefix.length) > afterId)
            .filter(([, data]) => filters.every(({ field, operator, value }) => {
              if (operator === '==') return data[field] === value;
              if (operator === 'in') return value.includes(data[field]);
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
    database,
    send,
    contactGet,
    contactCreate,
    contactList,
    contactUpdate,
    contactRemove,
    segmentAdd,
    segmentRemove,
    segmentList,
    topicUpdate,
    topicList,
    authGetUser,
    provider,
    reset() {
      rows.clear();
      transactionTail = Promise.resolve();
      Object.assign(provider, {
        exists: false,
        id: 'contact-1',
        email: 'learner@example.test',
        unsubscribed: true,
        segmentMember: false,
        topicOptedIn: false,
      });
      for (const mock of [
        send, contactGet, contactCreate, contactList, contactUpdate, contactRemove,
        segmentAdd, segmentRemove, segmentList, topicUpdate, topicList, authGetUser,
      ]) mock.mockReset();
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
      this.contacts = {
        get: mocks.contactGet,
        create: mocks.contactCreate,
        list: mocks.contactList,
        update: mocks.contactUpdate,
        remove: mocks.contactRemove,
        segments: { add: mocks.segmentAdd, remove: mocks.segmentRemove, list: mocks.segmentList },
        topics: { update: mocks.topicUpdate, list: mocks.topicList },
      };
    }
  },
}));

import {
  __newsletterTest,
  applyNewsletterResendWebhook,
  beginNewsletterAccountDeletion,
  confirmNewsletterToken,
  deleteNewsletterResendContact,
  getNewsletterStatus,
  inspectNewsletterConfirmationToken,
  newsletterRecipientHash,
  projectNewsletterContact,
  censusNewsletterProviderSegment,
  reconcileNewsletterProjections,
  requestNewsletterSubscription,
  sweepActiveNewsletterContacts,
  unsubscribeNewsletter,
} from '../lib/newsletter.js';
import {
  NEWSLETTER_CONSENT_VERSION,
  newsletterConfiguration,
} from '../lib/newsletter-config.js';

function extractConfirmationToken() {
  const payload = mocks.send.mock.calls.at(-1)?.[0] || {};
  const match = /newsletter\/confirm\?token=([^"<\s]+)/.exec(payload.html || '');
  return match ? decodeURIComponent(match[1].replace(/&amp;.*/, '')) : '';
}

function providerMapPath(providerId) {
  return `newsletterProviderDeliveries/${createHash('sha256').update(providerId).digest('hex')}`;
}

function contactMapPath(contactId) {
  return `newsletterResendContacts/${createHash('sha256').update(contactId).digest('hex')}`;
}

function externalRefPath(uid, path) {
  const digest = createHash('sha256').update(path).digest('hex').slice(0, 40);
  return `users/${uid}/externalRefs/${digest}`;
}

function deletionJobPath(uid) {
  const digest = createHash('sha256').update(uid).digest('hex').slice(0, 24);
  return `privacyDeletionJobs/${digest}`;
}

describe('newsletter double opt-in', () => {
  beforeEach(() => {
    mocks.reset();
    process.env.NEWSLETTER_ENABLED = '1';
    process.env.NEWSLETTER_TOKEN_SECRET = 'newsletter-test-secret-with-32-characters';
    delete process.env.NEWSLETTER_TOKEN_SECRET_PREVIOUS;
    process.env.RESEND_API_KEY = 're_test';
    process.env.RESEND_WEBHOOK_SECRET = 'whsec_test';
    process.env.RESEND_NEWSLETTER_FROM = 'HablaYa <weekly@updates.hablaya.cloud>';
    process.env.RESEND_NEWSLETTER_SEGMENT_ID = 'seg_confirmed';
    process.env.PUBLIC_SITE_URL = 'https://hablaya.cloud';
    process.env.EMAIL_POSTAL_ADDRESS = '123 Test Street, Test City 00000';
    process.env.CRON_SECRET = 'cron-test-secret';
    process.env.FIREBASE_ADMIN_PROJECT_ID = 'test-project';
    process.env.FIREBASE_ADMIN_CLIENT_EMAIL = 'firebase-admin@example.test';
    process.env.FIREBASE_ADMIN_PRIVATE_KEY = 'test-private-key';
    mocks.authGetUser.mockResolvedValue({
      uid: 'user-1',
      email: 'Learner@Example.test',
      emailVerified: true,
      disabled: false,
    });
    mocks.send.mockResolvedValue({ data: { id: 'email-confirm-1' } });
    mocks.contactGet.mockImplementation(async ({ id, email } = {}) => {
      if (!mocks.provider.exists
        || (id && id !== mocks.provider.id)
        || (email && String(email).toLowerCase() !== mocks.provider.email)) {
        return { error: { statusCode: 404, name: 'not_found' } };
      }
      return { data: {
        id: mocks.provider.id,
        email: mocks.provider.email,
        unsubscribed: mocks.provider.unsubscribed,
      } };
    });
    mocks.contactCreate.mockImplementation(async ({ email, unsubscribed, segments = [] }) => {
      Object.assign(mocks.provider, {
        exists: true,
        id: 'contact-1',
        email: String(email).toLowerCase(),
        unsubscribed: Boolean(unsubscribed),
        segmentMember: segments.some((segment) => segment.id === 'seg_confirmed'),
        topicOptedIn: false,
      });
      return { data: { id: mocks.provider.id } };
    });
    mocks.contactList.mockResolvedValue({ data: { data: [], has_more: false } });
    mocks.contactUpdate.mockImplementation(async ({ id, email, unsubscribed }) => {
      if (!mocks.provider.exists) return { error: { statusCode: 404, name: 'not_found' } };
      if (id && id !== mocks.provider.id) return { error: { statusCode: 404, name: 'not_found' } };
      if (email && String(email).toLowerCase() !== mocks.provider.email) {
        return { error: { statusCode: 404, name: 'not_found' } };
      }
      if (typeof unsubscribed === 'boolean') mocks.provider.unsubscribed = unsubscribed;
      return { data: { id: mocks.provider.id } };
    });
    mocks.contactRemove.mockImplementation(async () => {
      mocks.provider.exists = false;
      return { data: { deleted: true } };
    });
    mocks.segmentAdd.mockImplementation(async () => {
      mocks.provider.segmentMember = true;
      return { data: { id: mocks.provider.id } };
    });
    mocks.segmentRemove.mockImplementation(async () => {
      mocks.provider.segmentMember = false;
      return { data: { deleted: true } };
    });
    mocks.segmentList.mockImplementation(async () => ({
      data: { data: mocks.provider.segmentMember
        ? [{ id: 'seg_confirmed', name: 'Newsletter - Confirmed' }]
        : [], has_more: false },
    }));
    mocks.topicUpdate.mockImplementation(async ({ topics }) => {
      const topic = topics?.find((candidate) => candidate.id === 'topic_weekly');
      if (topic) mocks.provider.topicOptedIn = topic.subscription === 'opt_in';
      return { data: { id: mocks.provider.id } };
    });
    mocks.topicList.mockImplementation(async () => ({
      data: { data: [{
        id: 'topic_weekly',
        subscription: mocks.provider.topicOptedIn ? 'opt_in' : 'opt_out',
      }] },
    }));
  });

  it('fails closed until every sending, webhook, token, and projection dependency is present', () => {
    delete process.env.RESEND_NEWSLETTER_SEGMENT_ID;
    expect(newsletterConfiguration()).toMatchObject({
      requested: true,
      ready: false,
      missing: expect.arrayContaining(['RESEND_NEWSLETTER_SEGMENT_ID']),
    });
  });

  it('fails closed on an invalid previous token key', () => {
    expect(newsletterConfiguration({
      ...process.env,
      NEWSLETTER_TOKEN_SECRET_PREVIOUS: 'too-short',
    })).toMatchObject({
      ready: false,
      missing: expect.arrayContaining(['NEWSLETTER_TOKEN_SECRET_PREVIOUS_LENGTH']),
    });
  });

  it('rejects non-first-party action origins and injectable or third-party senders', () => {
    expect(newsletterConfiguration({
      ...process.env,
      PUBLIC_SITE_URL: 'https://evil.example/collect?token=1',
    })).toMatchObject({ ready: false, missing: expect.arrayContaining(['PUBLIC_SITE_URL']) });
    expect(newsletterConfiguration({
      ...process.env,
      RESEND_NEWSLETTER_FROM: 'HablaYa <weekly@evil.example>\r\nBcc: x@example.test',
    })).toMatchObject({ ready: false, missing: expect.arrayContaining(['RESEND_NEWSLETTER_FROM']) });
    expect(newsletterConfiguration({
      ...process.env,
      PUBLIC_SITE_URL: 'https://hablaya.cloud:444',
    })).toMatchObject({ ready: false, missing: expect.arrayContaining(['PUBLIC_SITE_URL']) });
  });

  it('requires a verified, enabled Firebase user before recording or sending consent', async () => {
    mocks.authGetUser.mockResolvedValueOnce({
      uid: 'user-1', email: 'learner@example.test', emailVerified: false, disabled: false,
    });
    await expect(requestNewsletterSubscription('user-1', {
      consentVersion: NEWSLETTER_CONSENT_VERSION,
      locale: 'es',
    })).rejects.toMatchObject({ status: 403, message: 'verified_email_required' });
    expect(mocks.send).not.toHaveBeenCalled();
    expect(mocks.rows.size).toBe(0);
  });

  it('enrolls only locales with an approved newsletter editorial program', async () => {
    await expect(requestNewsletterSubscription('user-1', {
      consentVersion: NEWSLETTER_CONSENT_VERSION,
      locale: 'fr',
    })).rejects.toMatchObject({ status: 400, message: 'newsletter_locale_unavailable' });
    expect(mocks.send).not.toHaveBeenCalled();
    expect(mocks.rows.size).toBe(0);
  });

  it('reports unavailable while fail-closed configuration is incomplete', async () => {
    delete process.env.RESEND_WEBHOOK_SECRET;
    await expect(getNewsletterStatus('user-1')).resolves.toEqual({
      status: 'not_subscribed', emailVerified: true, available: false,
    });
  });

  it('records separate versioned pending consent without raw email and sends only one confirmation on replay', async () => {
    const first = await requestNewsletterSubscription('user-1', {
      consentVersion: NEWSLETTER_CONSENT_VERSION,
      locale: 'es',
    });
    const replay = await requestNewsletterSubscription('user-1', {
      consentVersion: NEWSLETTER_CONSENT_VERSION,
      locale: 'es',
    });
    const consent = mocks.rows.get('users/user-1/newsletter/consent');
    const serialized = JSON.stringify([...mocks.rows.values()]);
    const rawToken = extractConfirmationToken();

    expect(first).toMatchObject({ status: 'pending', confirmation: 'sent', replay: false });
    expect(replay).toMatchObject({ status: 'pending', replay: true });
    expect(consent).toMatchObject({
      purpose: 'newsletter',
      consentVersion: NEWSLETTER_CONSENT_VERSION,
      consentSource: 'settings_explicit_opt_in',
      state: 'pending',
      locale: 'es',
      confirmationDeliveryState: 'sent',
    });
    expect(consent).not.toHaveProperty('email');
    expect(serialized.toLowerCase()).not.toContain('learner@example.test');
    expect(serialized).not.toContain(rawToken);
    expect(mocks.send).toHaveBeenCalledTimes(1);
    const confirmationPayload = mocks.send.mock.calls[0][0];
    expect(confirmationPayload.replyTo).toBe('support@hablaya.cloud');
    expect(confirmationPayload.text).toContain('Soporte: support@hablaya.cloud');
    expect(confirmationPayload.text).toContain('123 Test Street, Test City 00000');
    expect(confirmationPayload.html).toContain('mailto:support@hablaya.cloud');
    expect(confirmationPayload.html).toContain('123 Test Street, Test City 00000');
    expect(mocks.contactCreate).not.toHaveBeenCalled();
  });

  it('rechecks the global suppression fence immediately before the confirmation provider call', async () => {
    const recipientHash = newsletterRecipientHash('learner@example.test');
    const tokenHash = 'a'.repeat(64);
    mocks.rows.set('users/user-1/newsletter/consent', {
      state: 'pending', recipientHash, pendingTokenHash: tokenHash,
    });
    mocks.rows.set(`newsletterConfirmationDeliveries/${tokenHash}`, {
      uid: 'user-1', recipientHash, state: 'claimed',
    });
    mocks.rows.set(`newsletterRecipientOwners/${recipientHash}`, { uid: 'user-1', recipientHash });
    mocks.rows.set(`emailRecipientSuppressions/${recipientHash}`, {
      recipientHash, latestReason: 'email.complained',
    });

    await expect(__newsletterTest.sendConfirmationEmail({
      uid: 'user-1',
      email: 'learner@example.test',
      locale: 'en',
      token: 'opaque-token',
      tokenHash,
    })).rejects.toMatchObject({ status: 409, message: 'recipient_suppressed' });
    expect(mocks.send).not.toHaveBeenCalled();
    expect(mocks.rows.get('users/user-1/newsletter/consent')).toMatchObject({
      state: 'suppressed', projectionState: 'pending',
    });
    expect(mocks.rows.get(`newsletterConfirmationDeliveries/${tokenHash}`)).toMatchObject({
      state: 'suppressed', failureCode: 'recipient_suppressed',
    });
  });

  it.each([
    ['email change', 'auth_email_changed', () => mocks.authGetUser.mockResolvedValue({
      uid: 'user-1', email: 'changed@example.test', emailVerified: true, disabled: false,
    })],
    ['disabled account', 'account_disabled', () => mocks.authGetUser.mockResolvedValue({
      uid: 'user-1', email: 'learner@example.test', emailVerified: true, disabled: true,
    })],
    ['deleted account', 'account_deleted', () => mocks.authGetUser.mockRejectedValue({
      code: 'auth/user-not-found',
    })],
  ])('cancels the claimed confirmation without sending after a last-moment %s', async (_label, reason, arrangeAuth) => {
    const recipientHash = newsletterRecipientHash('learner@example.test');
    const tokenHash = 'b'.repeat(64);
    mocks.rows.set('users/user-1/newsletter/consent', {
      state: 'pending', recipientHash, pendingTokenHash: tokenHash,
    });
    mocks.rows.set(`newsletterConfirmationTokens/${tokenHash}`, {
      uid: 'user-1', recipientHash, state: 'pending',
    });
    mocks.rows.set(`newsletterConfirmationDeliveries/${tokenHash}`, {
      uid: 'user-1', recipientHash, state: 'claimed',
    });
    arrangeAuth();

    await expect(__newsletterTest.sendConfirmationEmail({
      uid: 'user-1', email: 'learner@example.test', locale: 'en', token: 'opaque', tokenHash,
    })).rejects.toMatchObject({
      status: 409, message: 'newsletter_confirmation_recipient_ineligible',
    });
    expect(mocks.send).not.toHaveBeenCalled();
    expect(mocks.rows.get('users/user-1/newsletter/consent')).toMatchObject({
      state: 'unsubscribed', stopReason: reason, projectionState: 'opted_out',
    });
    expect(mocks.rows.get(`newsletterConfirmationTokens/${tokenHash}`)).toMatchObject({ state: 'superseded' });
    expect(mocks.rows.get(`newsletterConfirmationDeliveries/${tokenHash}`)).toMatchObject({
      state: 'cancelled', failureCode: reason,
    });
  });

  it('does not send when a concurrent withdrawal supersedes the claimed confirmation', async () => {
    const recipientHash = newsletterRecipientHash('learner@example.test');
    const tokenHash = 'c'.repeat(64);
    mocks.rows.set('users/user-1/newsletter/consent', {
      state: 'pending', recipientHash, pendingTokenHash: tokenHash,
    });
    mocks.rows.set(`newsletterConfirmationTokens/${tokenHash}`, {
      uid: 'user-1', recipientHash, state: 'pending',
    });
    mocks.rows.set(`newsletterConfirmationDeliveries/${tokenHash}`, {
      uid: 'user-1', recipientHash, state: 'claimed',
    });
    mocks.authGetUser.mockImplementationOnce(async () => {
      mocks.rows.set('users/user-1/newsletter/consent', {
        state: 'unsubscribed', recipientHash, pendingTokenHash: null,
        stopReason: 'user_request', projectionState: 'opted_out',
      });
      mocks.rows.set(`newsletterConfirmationTokens/${tokenHash}`, {
        uid: 'user-1', recipientHash, state: 'superseded',
      });
      mocks.rows.set(`newsletterConfirmationDeliveries/${tokenHash}`, {
        uid: 'user-1', recipientHash, state: 'cancelled', failureCode: 'user_request',
      });
      return {
        uid: 'user-1', email: 'learner@example.test', emailVerified: true, disabled: false,
      };
    });

    await expect(__newsletterTest.sendConfirmationEmail({
      uid: 'user-1', email: 'learner@example.test', locale: 'en', token: 'opaque', tokenHash,
    })).rejects.toMatchObject({
      status: 409, message: 'newsletter_confirmation_recipient_ineligible',
    });
    expect(mocks.send).not.toHaveBeenCalled();
    expect(mocks.rows.get('users/user-1/newsletter/consent')).toMatchObject({
      state: 'unsubscribed', stopReason: 'user_request',
    });
    expect(mocks.rows.get(`newsletterConfirmationTokens/${tokenHash}`)).toMatchObject({
      state: 'superseded',
    });
    expect(mocks.rows.get(`newsletterConfirmationDeliveries/${tokenHash}`)).toMatchObject({
      state: 'cancelled', failureCode: 'user_request',
    });
  });

  it('keeps GET scanner-safe, consumes the hashed token once on POST, and enables global delivery only after segment staging', async () => {
    await requestNewsletterSubscription('user-1', {
      consentVersion: NEWSLETTER_CONSENT_VERSION,
      locale: 'en',
    });
    const token = extractConfirmationToken();
    expect(token).toBeTruthy();
    const before = mocks.rows.get('users/user-1/newsletter/consent');
    expect(await inspectNewsletterConfirmationToken(token)).toEqual({ status: 'pending' });
    expect(mocks.rows.get('users/user-1/newsletter/consent')).toEqual(before);

    const confirmed = await confirmNewsletterToken(token);
    const replay = await confirmNewsletterToken(token);
    expect(confirmed).toMatchObject({ status: 'subscribed', replay: false, projection: 'projected' });
    expect(replay).toMatchObject({ status: 'subscribed', replay: true, projection: 'projected' });
    expect(mocks.contactCreate).toHaveBeenCalledTimes(1);
    expect(mocks.contactCreate).toHaveBeenCalledWith({
      email: 'learner@example.test',
      unsubscribed: true,
      segments: [{ id: 'seg_confirmed' }],
    }, expect.anything());
    expect(mocks.segmentAdd).not.toHaveBeenCalled();
    expect(mocks.topicUpdate).not.toHaveBeenCalled();
    expect(mocks.contactUpdate).toHaveBeenCalledWith({ id: 'contact-1', unsubscribed: false });
    expect(mocks.contactCreate.mock.invocationCallOrder[0])
      .toBeLessThan(mocks.contactUpdate.mock.invocationCallOrder[0]);
    expect(mocks.rows.get('users/user-1/newsletter/consent')).toMatchObject({
      state: 'subscribed',
      projectionState: 'projected',
      providerContactId: 'contact-1',
    });
    expect(mocks.rows.get(contactMapPath('contact-1'))).toMatchObject({
      uid: 'user-1', recipientHash: newsletterRecipientHash('learner@example.test'),
    });
  });

  it('accepts an unexpired DOI token after a one-key rotation', async () => {
    const originalSecret = process.env.NEWSLETTER_TOKEN_SECRET;
    await requestNewsletterSubscription('user-1', {
      consentVersion: NEWSLETTER_CONSENT_VERSION,
      locale: 'en',
    });
    const token = extractConfirmationToken();
    process.env.NEWSLETTER_TOKEN_SECRET_PREVIOUS = originalSecret;
    process.env.NEWSLETTER_TOKEN_SECRET = 'newsletter-rotated-secret-with-32-characters';

    await expect(confirmNewsletterToken(token)).resolves.toMatchObject({
      status: 'subscribed', projection: 'projected', replay: false,
    });
  });

  it('never starts a second inline provider projection from a concurrent consumed-token replay', async () => {
    await requestNewsletterSubscription('user-1', {
      consentVersion: NEWSLETTER_CONSENT_VERSION,
      locale: 'en',
    });
    const token = extractConfirmationToken();
    let releaseLookup;
    let markLookupStarted;
    const lookupStarted = new Promise((resolve) => { markLookupStarted = resolve; });
    const lookupGate = new Promise((resolve) => { releaseLookup = resolve; });
    mocks.contactGet.mockImplementationOnce(async () => {
      markLookupStarted();
      return lookupGate;
    });

    const firstConfirmation = confirmNewsletterToken(token);
    await lookupStarted;
    const replay = await confirmNewsletterToken(token);
    const providerLookupsBeforeRelease = mocks.contactGet.mock.calls.length;
    releaseLookup({ error: { statusCode: 404, name: 'not_found' } });
    const confirmed = await firstConfirmation;

    expect(replay).toMatchObject({ status: 'subscribed', replay: true, projection: 'pending' });
    expect(confirmed).toMatchObject({ status: 'subscribed', replay: false, projection: 'projected' });
    expect(providerLookupsBeforeRelease).toBe(1);
    expect(mocks.contactCreate).toHaveBeenCalledTimes(1);
    expect(mocks.contactUpdate).toHaveBeenCalledTimes(1);
    expect(mocks.topicUpdate).not.toHaveBeenCalled();
    expect(mocks.segmentAdd).not.toHaveBeenCalled();
  });

  it('does not reuse one DOI to overwrite an unexpectedly active provider contact', async () => {
    const hash = newsletterRecipientHash('learner@example.test');
    mocks.rows.set('users/user-1/newsletter/consent', {
      state: 'subscribed', recipientHash: hash, projectionState: 'pending',
    });
    Object.assign(mocks.provider, {
      exists: true,
      id: 'contact-existing-active',
      email: 'learner@example.test',
      unsubscribed: false,
      segmentMember: true,
    });

    await expect(projectNewsletterContact('user-1')).rejects.toMatchObject({
      status: 409, message: 'newsletter_reconsent_required',
    });
    expect(mocks.rows.get('users/user-1/newsletter/consent')).toMatchObject({
      state: 'unsubscribed',
      stopReason: 'newsletter_reconsent_required',
      reconsentRequired: true,
      projectionState: 'opted_out',
    });
    expect(mocks.contactUpdate).toHaveBeenCalledWith({
      id: 'contact-existing-active', unsubscribed: true,
    });
    expect(mocks.contactUpdate.mock.calls.some(([payload]) => payload?.unsubscribed === false)).toBe(false);
  });

  it.each([
    ['before Firestore settlement', 1],
    ['immediately after Firestore settlement', 2],
  ])('deprojects when Auth email changes %s', async (_label, oldReads) => {
    const hash = newsletterRecipientHash('learner@example.test');
    mocks.rows.set('users/user-1/newsletter/consent', {
      state: 'subscribed', recipientHash: hash, projectionState: 'pending',
    });
    const oldUser = {
      uid: 'user-1', email: 'learner@example.test', emailVerified: true, disabled: false,
    };
    const changedUser = {
      uid: 'user-1', email: 'changed@example.test', emailVerified: true, disabled: false,
    };
    for (let index = 0; index < oldReads; index += 1) {
      mocks.authGetUser.mockResolvedValueOnce(oldUser);
    }
    mocks.authGetUser.mockResolvedValueOnce(changedUser);

    await expect(projectNewsletterContact('user-1')).resolves.toEqual({ state: 'cancelled' });
    expect(mocks.rows.get('users/user-1/newsletter/consent')).toMatchObject({
      state: 'unsubscribed', stopReason: 'auth_email_changed', projectionState: 'opted_out',
    });
    expect(mocks.provider.unsubscribed).toBe(true);
    expect(mocks.provider.segmentMember).toBe(false);
  });

  it('rechecks consent immediately before activation and never enables after a concurrent unsubscribe', async () => {
    const hash = newsletterRecipientHash('learner@example.test');
    const user = {
      uid: 'user-1', email: 'learner@example.test', emailVerified: true, disabled: false,
    };
    mocks.rows.set('users/user-1/newsletter/consent', {
      state: 'subscribed', recipientHash: hash, projectionState: 'pending',
    });
    let authReads = 0;
    let withdrawing = false;
    mocks.authGetUser.mockImplementation(async () => {
      authReads += 1;
      if (authReads === 2 && !withdrawing) {
        withdrawing = true;
        await unsubscribeNewsletter('user-1');
      }
      return user;
    });

    await expect(projectNewsletterContact('user-1')).resolves.toEqual({ state: 'cancelled' });
    expect(mocks.contactUpdate.mock.calls.some(([payload]) => payload?.unsubscribed === false)).toBe(false);
    expect(mocks.rows.get('users/user-1/newsletter/consent')).toMatchObject({
      state: 'unsubscribed', stopReason: 'user_request', projectionState: 'opted_out',
    });
  });

  it('leaves failed first projection retries to the reconciler instead of the consumed bearer', async () => {
    await requestNewsletterSubscription('user-1', {
      consentVersion: NEWSLETTER_CONSENT_VERSION,
      locale: 'en',
    });
    const token = extractConfirmationToken();
    mocks.contactGet.mockResolvedValueOnce({
      error: { statusCode: 503, name: 'provider_unavailable' },
    });

    const first = await confirmNewsletterToken(token);
    const callsAfterFirst = mocks.contactGet.mock.calls.length;
    const replay = await confirmNewsletterToken(token);

    expect(first).toMatchObject({ status: 'subscribed', replay: false, projection: 'pending' });
    expect(replay).toMatchObject({ status: 'subscribed', replay: true, projection: 'pending' });
    expect(mocks.contactGet).toHaveBeenCalledTimes(callsAfterFirst);
    expect(mocks.contactCreate).not.toHaveBeenCalled();
    expect(mocks.contactUpdate).not.toHaveBeenCalled();
    expect(mocks.topicUpdate).not.toHaveBeenCalled();
    expect(mocks.segmentAdd).not.toHaveBeenCalled();
    expect(mocks.rows.get('newsletterProjectionQueue/user-1')).toMatchObject({
      state: 'pending', desiredState: 'subscribed',
    });
  });

  it('uses HablaYa as source of truth on unsubscribe, globally stops, and removes the confirmed segment', async () => {
    await requestNewsletterSubscription('user-1', {
      consentVersion: NEWSLETTER_CONSENT_VERSION,
      locale: 'en',
    });
    await confirmNewsletterToken(extractConfirmationToken());
    const result = await unsubscribeNewsletter('user-1');

    expect(result).toMatchObject({ status: 'unsubscribed', projection: 'opted_out' });
    expect(mocks.rows.get('users/user-1/newsletter/consent')).toMatchObject({
      state: 'unsubscribed', stopReason: 'user_request', projectionState: 'opted_out',
    });
    expect(mocks.contactUpdate).toHaveBeenCalledWith({ id: 'contact-1', unsubscribed: true });
    expect(mocks.topicUpdate).not.toHaveBeenCalled();
    expect(mocks.segmentRemove).toHaveBeenCalledWith({
      contactId: 'contact-1', segmentId: 'seg_confirmed',
    });
  });

  it('coalesces repeated unsubscribe requests without amplifying provider calls or audit events', async () => {
    await requestNewsletterSubscription('user-1', {
      consentVersion: NEWSLETTER_CONSENT_VERSION, locale: 'en',
    });
    await confirmNewsletterToken(extractConfirmationToken());
    await unsubscribeNewsletter('user-1');
    const providerCalls = {
      contact: mocks.contactUpdate.mock.calls.length,
      topic: mocks.topicUpdate.mock.calls.length,
      segment: mocks.segmentRemove.mock.calls.length,
    };
    const withdrawalEvents = () => [...mocks.rows.entries()]
      .filter(([path, value]) => path.startsWith('users/user-1/newsletterEvents/')
        && value.type === 'withdrawn').length;
    const eventCount = withdrawalEvents();

    const replay = await unsubscribeNewsletter('user-1');
    expect(replay).toMatchObject({
      status: 'unsubscribed', projection: 'opted_out', replay: true,
    });
    expect(mocks.contactUpdate).toHaveBeenCalledTimes(providerCalls.contact);
    expect(mocks.topicUpdate).toHaveBeenCalledTimes(providerCalls.topic);
    expect(mocks.segmentRemove).toHaveBeenCalledTimes(providerCalls.segment);
    expect(withdrawalEvents()).toBe(eventCount);
  });

  it('globally fences newsletter and retention on bounce without storing the raw recipient', async () => {
    await requestNewsletterSubscription('user-1', {
      consentVersion: NEWSLETTER_CONSENT_VERSION,
      locale: 'en',
    });
    const hash = newsletterRecipientHash('learner@example.test');
    mocks.rows.set('users/user-1/retention/email', {
      state: 'active', recipientHash: hash, challengeId: 'challenge-1',
    });
    mocks.rows.set('retentionEmailQueue/user-1', {
      state: 'active', recipientHash: hash, challengeId: 'challenge-1',
    });
    const outcome = await applyNewsletterResendWebhook({
      type: 'email.bounced',
      created_at: '2026-08-21T18:00:00.000Z',
      data: {
        email_id: 'email-confirm-1',
        to: ['Learner@Example.test'],
        tags: { campaign: 'newsletter-double-opt-in' },
      },
    }, { eventId: 'evt-bounce-1' });

    expect(outcome).toMatchObject({ state: 'suppressed' });
    expect(mocks.rows.get('users/user-1/newsletter/consent')).toMatchObject({ state: 'suppressed' });
    expect(mocks.rows.get('users/user-1/retention/email')).toMatchObject({ state: 'suppressed' });
    expect(mocks.rows.has('retentionEmailQueue/user-1')).toBe(false);
    expect(mocks.rows.get(`emailRecipientSuppressions/${hash}`)).toMatchObject({
      latestReason: 'email.bounced', recipientHash: hash,
    });
    expect(JSON.stringify([...mocks.rows.values()]).toLowerCase()).not.toContain('learner@example.test');
  });

  it('ignores unmapped contact events and does not treat the deliberately unused topic as a delivery control', async () => {
    const before = mocks.rows.size;
    expect(await applyNewsletterResendWebhook({
      type: 'contact.updated',
      created_at: '2026-08-21T18:00:00.000Z',
      data: {
        id: 'unknown', email: 'learner@example.test', segment_ids: [], unsubscribed: true,
      },
    }, { eventId: 'evt-unmapped' })).toMatchObject({ ignored: true, reason: 'unmapped_contact' });
    expect(mocks.rows.size).toBe(before);

    Object.assign(mocks.provider, {
      exists: true,
      id: 'manual-segment-contact',
      email: 'manual@example.test',
      unsubscribed: false,
      segmentMember: true,
    });
    expect(await applyNewsletterResendWebhook({
      type: 'contact.updated',
      created_at: '2026-08-21T18:00:01.000Z',
      data: {
        id: 'manual-segment-contact', email: 'manual@example.test',
        segment_ids: ['seg_confirmed'], unsubscribed: false,
      },
    }, { eventId: 'evt-unmapped-segment' })).toMatchObject({
      ignored: false, fenced: true, reason: 'unmapped_provider_contact',
    });
    expect(mocks.provider.unsubscribed).toBe(true);
    expect(mocks.provider.segmentMember).toBe(false);
    Object.assign(mocks.provider, {
      exists: false,
      id: 'contact-1',
      email: 'learner@example.test',
      unsubscribed: true,
      segmentMember: false,
    });

    await requestNewsletterSubscription('user-1', {
      consentVersion: NEWSLETTER_CONSENT_VERSION,
      locale: 'en',
    });
    await confirmNewsletterToken(extractConfirmationToken());
    mocks.rows.set('users/user-1/retention/email', {
      state: 'active', recipientHash: newsletterRecipientHash('learner@example.test'),
    });
    const confirmedConsent = mocks.rows.get('users/user-1/newsletter/consent');
    mocks.rows.set('users/user-1/newsletter/consent', {
      ...confirmedConsent,
      consentConfirmedAt: new Date('2030-01-01T00:00:00.000Z'),
    });
    mocks.contactGet.mockResolvedValueOnce({ data: {
      id: 'contact-1', email: 'learner@example.test', unsubscribed: false,
    } });
    const stale = await applyNewsletterResendWebhook({
      type: 'contact.updated',
      created_at: '2029-12-31T23:59:00.000Z',
      data: {
        id: 'contact-1',
        email: 'learner@example.test',
        segment_ids: ['seg_confirmed'],
        unsubscribed: true,
        updated_at: '2029-12-31T23:59:00.000Z',
      },
    }, { eventId: 'evt-stale-opt-out' });
    expect(stale).toMatchObject({ stale: true, withdrawn: false });
    expect(mocks.rows.get('users/user-1/newsletter/consent')).toMatchObject({ state: 'subscribed' });

    mocks.contactGet.mockResolvedValueOnce({ data: {
      id: 'contact-1', email: 'learner@example.test', unsubscribed: false,
    } });
    mocks.topicList.mockResolvedValueOnce({
      data: { data: [{ id: 'topic_weekly', subscription: 'opt_out' }] },
    });
    const mapped = await applyNewsletterResendWebhook({
      type: 'contact.updated',
      created_at: '2029-12-31T23:59:30.000Z',
      data: {
        id: 'contact-1',
        email: 'learner@example.test',
        segment_ids: ['seg_confirmed'],
        unsubscribed: false,
        updated_at: '2029-12-31T23:59:30.000Z',
      },
    }, { eventId: 'evt-topic-opt-out' });

    expect(mapped).toMatchObject({ ignored: true, withdrawn: false, reason: 'provider_contact_active' });
    expect(mocks.rows.get('users/user-1/newsletter/consent')).toMatchObject({
      state: 'subscribed',
    });
    expect(mocks.rows.get('users/user-1/retention/email')).toMatchObject({ state: 'active' });
  });

  it('immediately fences a managed-segment event whose stored mapping is malformed', async () => {
    mocks.rows.set(contactMapPath('contact-malformed'), {
      uid: 'user-1', contactId: 'different-contact', recipientHash: 'not-a-valid-hash', state: 'active',
    });
    Object.assign(mocks.provider, {
      exists: true,
      id: 'contact-malformed',
      email: 'learner@example.test',
      unsubscribed: false,
      segmentMember: true,
    });

    await expect(applyNewsletterResendWebhook({
      type: 'contact.updated',
      created_at: new Date().toISOString(),
      data: {
        id: 'contact-malformed', email: 'learner@example.test',
        segment_ids: ['seg_confirmed'], unsubscribed: false,
      },
    }, { eventId: 'evt-malformed-mapping' })).resolves.toMatchObject({
      fenced: true, reason: 'invalid_contact_mapping',
    });
    expect(mocks.provider.unsubscribed).toBe(true);
    expect(mocks.provider.segmentMember).toBe(false);
  });

  it('fences an opted-out mapping that Resend unexpectedly reactivates', async () => {
    const hash = newsletterRecipientHash('learner@example.test');
    mocks.rows.set('users/user-1/newsletter/consent', {
      state: 'unsubscribed', recipientHash: hash, providerContactId: 'contact-reactivated',
      projectionState: 'opted_out', projectionGeneration: 'withdrawn-generation',
    });
    mocks.rows.set(contactMapPath('contact-reactivated'), {
      uid: 'user-1', contactId: 'contact-reactivated', recipientHash: hash,
      state: 'opted_out', projectionGeneration: 'withdrawn-generation',
    });
    Object.assign(mocks.provider, {
      exists: true, id: 'contact-reactivated', email: 'learner@example.test',
      unsubscribed: false, segmentMember: true,
    });

    const outcome = await applyNewsletterResendWebhook({
      type: 'contact.updated',
      created_at: new Date().toISOString(),
      data: {
        id: 'contact-reactivated', email: 'learner@example.test',
        segment_ids: ['seg_confirmed'], unsubscribed: false,
      },
    }, { eventId: 'evt-unexpected-reactivation' });

    expect(outcome).toMatchObject({
      state: 'suspended', fenced: true, reason: 'unexpected_provider_reactivation',
    });
    expect(mocks.provider.unsubscribed).toBe(true);
    expect(mocks.provider.segmentMember).toBe(false);
    expect(mocks.rows.get(contactMapPath('contact-reactivated'))).toMatchObject({
      state: 'opted_out', activationForbidden: true, reconsentRequired: true,
    });
    expect(mocks.rows.get('users/user-1/newsletter/consent')).toMatchObject({
      state: 'unsubscribed', activationForbidden: true, reconsentRequired: true,
      stopReason: 'unexpected_provider_reactivation',
    });
    expect(mocks.contactUpdate.mock.calls.some(([payload]) => payload?.unsubscribed === false)).toBe(false);
  });

  it('does not let a missing event email bypass the active managed-contact fence', async () => {
    const hash = newsletterRecipientHash('learner@example.test');
    mocks.rows.set('users/user-1/newsletter/consent', {
      state: 'unsubscribed', recipientHash: hash, providerContactId: 'contact-no-event-email',
      projectionState: 'opted_out', projectionGeneration: 'withdrawn-generation',
    });
    mocks.rows.set(contactMapPath('contact-no-event-email'), {
      uid: 'user-1', contactId: 'contact-no-event-email', recipientHash: hash,
      state: 'opted_out', projectionGeneration: 'withdrawn-generation',
    });
    Object.assign(mocks.provider, {
      exists: true, id: 'contact-no-event-email', email: 'learner@example.test',
      unsubscribed: false, segmentMember: true,
    });

    await expect(applyNewsletterResendWebhook({
      type: 'contact.updated', created_at: new Date().toISOString(),
      data: {
        id: 'contact-no-event-email', segment_ids: ['seg_confirmed'], unsubscribed: false,
      },
    }, { eventId: 'evt-no-email-reactivation' })).resolves.toMatchObject({
      state: 'suspended', fenced: true,
    });
    expect(mocks.provider.unsubscribed).toBe(true);
    expect(mocks.provider.segmentMember).toBe(false);
  });

  it.each([
    ['disabled account', { disabled: true, emailVerified: true, email: 'learner@example.test' }],
    ['changed Auth email', { disabled: false, emailVerified: true, email: 'different@example.test' }],
  ])('fences an active managed contact for a %s', async (_label, authPatch) => {
    const hash = newsletterRecipientHash('learner@example.test');
    mocks.authGetUser.mockResolvedValue({ uid: 'user-1', ...authPatch });
    mocks.rows.set('users/user-1/newsletter/consent', {
      state: 'subscribed', recipientHash: hash, providerContactId: 'contact-auth-ineligible',
      projectionState: 'projected', projectionGeneration: 'current-generation',
    });
    mocks.rows.set(contactMapPath('contact-auth-ineligible'), {
      uid: 'user-1', contactId: 'contact-auth-ineligible', recipientHash: hash,
      state: 'active', projectionGeneration: 'current-generation',
    });
    Object.assign(mocks.provider, {
      exists: true, id: 'contact-auth-ineligible', email: 'learner@example.test',
      unsubscribed: false, segmentMember: true,
    });

    await expect(applyNewsletterResendWebhook({
      type: 'contact.updated', created_at: new Date().toISOString(),
      data: {
        id: 'contact-auth-ineligible', email: 'learner@example.test',
        segment_ids: ['seg_confirmed'], unsubscribed: false,
      },
    }, { eventId: `evt-auth-ineligible-${_label}` })).resolves.toMatchObject({
      state: 'suspended', fenced: true,
    });
    expect(mocks.provider.unsubscribed).toBe(true);
    expect(mocks.provider.segmentMember).toBe(false);
  });

  it('uses projectionGeneration CAS so a stale reactivation fence cannot clobber a fresh DOI', async () => {
    const hash = newsletterRecipientHash('learner@example.test');
    const contactPath = contactMapPath('contact-generation-race');
    mocks.rows.set('users/user-1/newsletter/consent', {
      state: 'unsubscribed', recipientHash: hash, providerContactId: 'contact-generation-race',
      projectionState: 'opted_out', projectionGeneration: 'old-generation',
    });
    mocks.rows.set(contactPath, {
      uid: 'user-1', contactId: 'contact-generation-race', recipientHash: hash,
      state: 'opted_out', projectionGeneration: 'old-generation',
    });
    Object.assign(mocks.provider, {
      exists: true, id: 'contact-generation-race', email: 'learner@example.test',
      unsubscribed: false, segmentMember: true,
    });
    mocks.contactGet.mockImplementationOnce(async () => {
      mocks.rows.set('users/user-1/newsletter/consent', {
        state: 'subscribed', recipientHash: hash, providerContactId: 'contact-generation-race',
        projectionState: 'projected', projectionGeneration: 'fresh-generation',
      });
      mocks.rows.set(contactPath, {
        uid: 'user-1', contactId: 'contact-generation-race', recipientHash: hash,
        state: 'active', projectionGeneration: 'fresh-generation',
        activationForbidden: false, reconsentRequired: false,
      });
      return { data: {
        id: 'contact-generation-race', email: 'learner@example.test', unsubscribed: false,
      } };
    });

    await expect(applyNewsletterResendWebhook({
      type: 'contact.updated', created_at: new Date().toISOString(),
      data: {
        id: 'contact-generation-race', email: 'learner@example.test',
        segment_ids: ['seg_confirmed'], unsubscribed: false,
      },
    }, { eventId: 'evt-generation-race' })).rejects.toMatchObject({
      status: 503, message: 'newsletter_contact_mapping_invalid',
    });
    expect(mocks.contactUpdate).not.toHaveBeenCalled();
    expect(mocks.rows.get(contactPath)).toMatchObject({
      state: 'active', projectionGeneration: 'fresh-generation', activationForbidden: false,
    });
  });

  it('fences active managed contact.created events but ignores inert creates', async () => {
    Object.assign(mocks.provider, {
      exists: true, id: 'contact-created-manual', email: 'manual@example.test',
      unsubscribed: false, segmentMember: true,
    });
    await expect(applyNewsletterResendWebhook({
      type: 'contact.created', created_at: new Date().toISOString(),
      data: {
        id: 'contact-created-manual', email: 'manual@example.test',
        segment_ids: ['seg_confirmed'], unsubscribed: false,
      },
    }, { eventId: 'evt-created-manual' })).resolves.toMatchObject({
      fenced: true, reason: 'unmapped_provider_contact',
    });
    expect(mocks.provider.unsubscribed).toBe(true);
    expect(mocks.provider.segmentMember).toBe(false);

    mocks.contactUpdate.mockClear();
    await expect(applyNewsletterResendWebhook({
      type: 'contact.created', created_at: new Date().toISOString(),
      data: {
        id: 'contact-created-inert', email: 'inert@example.test',
        segment_ids: ['seg_confirmed'], unsubscribed: true,
      },
    }, { eventId: 'evt-created-inert' })).resolves.toMatchObject({
      ignored: true, reason: 'unmapped_contact',
    });
    expect(mocks.contactUpdate).not.toHaveBeenCalled();
  });

  it('treats any signed contact update during provider-free staging as ambiguous', async () => {
    const hash = newsletterRecipientHash('learner@example.test');
    const startedAt = new Date(Date.now() - 30_000);
    mocks.rows.set('users/user-1/newsletter/consent', {
      state: 'subscribed', recipientHash: hash, pendingProviderContactId: 'contact-staging',
      projectionState: 'staging', consentConfirmedAt: new Date(startedAt.getTime() - 1_000),
    });
    mocks.rows.set(contactMapPath('contact-staging'), {
      uid: 'user-1', contactId: 'contact-staging', recipientHash: hash,
      state: 'staging_inert', selfStagingStartedAt: startedAt,
    });
    Object.assign(mocks.provider, {
      exists: true, id: 'contact-staging', email: 'learner@example.test',
      unsubscribed: true, segmentMember: true,
    });

    await expect(applyNewsletterResendWebhook({
      type: 'contact.updated',
      created_at: new Date().toISOString(),
      data: {
        id: 'contact-staging', email: 'learner@example.test',
        segment_ids: ['seg_confirmed'], unsubscribed: false,
      },
    }, { eventId: 'evt-staging-ambiguous' })).resolves.toMatchObject({
      state: 'suspended', reason: 'newsletter_reconsent_required',
    });
    expect(mocks.rows.get('users/user-1/newsletter/consent')).toMatchObject({
      state: 'unsubscribed', activationForbidden: true, reconsentRequired: true,
    });
    expect(mocks.contactUpdate.mock.calls.some(([payload]) => payload?.unsubscribed === false)).toBe(false);
  });

  it('reconciles a queued subscribed projection and exposes only the safe status contract', async () => {
    const hash = newsletterRecipientHash('learner@example.test');
    mocks.rows.set('users/user-1/newsletter/consent', {
      purpose: 'newsletter',
      consentVersion: NEWSLETTER_CONSENT_VERSION,
      state: 'subscribed',
      recipientHash: hash,
      projectionState: 'pending',
    });
    mocks.rows.set('newsletterProjectionQueue/user-1', {
      uid: 'user-1',
      state: 'pending',
      desiredState: 'subscribed',
      recipientHash: hash,
      nextAttemptAt: new Date(0),
      leaseUntil: null,
      attempts: 0,
    });
    const result = await reconcileNewsletterProjections({ now: new Date('2026-08-21T20:00:00Z') });
    expect(result).toEqual({
      configured: true,
      attempted: 1,
      completed: 1,
      failed: 0,
      sweep: { scanned: 1, eligible: 1, fenced: 0, failed: 0, wrapped: true, healthy: true },
      census: {
        pages: 1, scanned: 0, eligible: 0, fenced: 0, failed: 0,
        complete: true, zeroFailures: true,
      },
    });
    expect(await getNewsletterStatus('user-1')).toMatchObject({
      status: 'subscribed', emailVerified: true, projection: 'projected', available: true,
    });
    expect(await getNewsletterStatus('user-1')).not.toHaveProperty('recipientHash');
  });

  it('ignores the bounded app activation snapshot and honors a later dashboard opt-out', async () => {
    const hash = newsletterRecipientHash('learner@example.test');
    mocks.rows.set('users/user-1/newsletter/consent', {
      purpose: 'newsletter',
      consentVersion: NEWSLETTER_CONSENT_VERSION,
      state: 'subscribed',
      recipientHash: hash,
      providerContactId: 'contact-1',
      consentConfirmedAt: new Date(Date.now() - 60_000),
      projectionState: 'pending',
    });
    mocks.rows.set(contactMapPath('contact-1'), {
      uid: 'user-1', contactId: 'contact-1', recipientHash: hash, state: 'active',
    });
    await projectNewsletterContact('user-1');
    const mapping = mocks.rows.get(contactMapPath('contact-1'));
    const selfEventAt = new Date(mapping.selfProjectionStartedAt).toISOString();
    const transient = await applyNewsletterResendWebhook({
      type: 'contact.updated',
      created_at: selfEventAt,
      data: {
        id: 'contact-1', email: 'learner@example.test', segment_ids: ['seg_confirmed'],
        unsubscribed: false, updated_at: selfEventAt,
      },
    }, { eventId: 'evt-self-projection' });
    expect(transient).toEqual({ ignored: true, reason: 'self_projection_event' });
    expect(mocks.rows.get('users/user-1/newsletter/consent')).toMatchObject({ state: 'subscribed' });

    const laterAt = new Date(new Date(mapping.selfProjectionCompletedAt).getTime() + 1_000).toISOString();
    mocks.provider.unsubscribed = true;
    const later = await applyNewsletterResendWebhook({
      type: 'contact.updated',
      created_at: laterAt,
      data: {
        id: 'contact-1', email: 'learner@example.test', segment_ids: ['seg_confirmed'],
        unsubscribed: true, updated_at: laterAt,
      },
    }, { eventId: 'evt-dashboard-opt-out' });
    expect(later).toMatchObject({ withdrawn: true, contactState: 'opted_out' });
    expect(mocks.rows.get('users/user-1/newsletter/consent')).toMatchObject({
      state: 'unsubscribed', stopReason: 'contact.unsubscribed',
    });
  });

  it('honors a signed stop after DOI even when a later live read looks active', async () => {
    await requestNewsletterSubscription('user-1', {
      consentVersion: NEWSLETTER_CONSENT_VERSION, locale: 'en',
    });
    await confirmNewsletterToken(extractConfirmationToken());
    const consent = mocks.rows.get('users/user-1/newsletter/consent');
    const eventAt = new Date(new Date(consent.consentConfirmedAt).getTime() + 30_000).toISOString();
    Object.assign(mocks.provider, {
      exists: true, id: 'contact-1', email: 'learner@example.test',
      unsubscribed: false, segmentMember: true,
    });
    mocks.contactUpdate.mockClear();

    const outcome = await applyNewsletterResendWebhook({
      type: 'contact.updated',
      created_at: eventAt,
      data: {
        id: 'contact-1', email: 'learner@example.test',
        segment_ids: ['seg_confirmed'], unsubscribed: true, updated_at: eventAt,
      },
    }, { eventId: 'evt-stop-before-untracked-reactivation' });

    expect(outcome).toMatchObject({ withdrawn: true, contactState: 'opted_out' });
    expect(mocks.rows.get('users/user-1/newsletter/consent')).toMatchObject({
      state: 'unsubscribed', stopReason: 'contact.unsubscribed',
    });
    expect(mocks.contactUpdate).toHaveBeenCalledWith({ id: 'contact-1', unsubscribed: true });
    expect(mocks.contactUpdate.mock.calls.some(([payload]) => payload?.unsubscribed === false)).toBe(false);
  });

  it('retries an incomplete projection event, then honors its signed stop snapshot even if app state is live-active', async () => {
    const hash = newsletterRecipientHash('learner@example.test');
    const startedAt = new Date();
    const eventAt = startedAt.toISOString();
    mocks.rows.set('users/user-1/newsletter/consent', {
      state: 'subscribed',
      recipientHash: hash,
      pendingProviderContactId: 'contact-race',
      consentConfirmedAt: new Date(startedAt.getTime() + 1_000),
      projectionState: 'applying',
    });
    mocks.rows.set(contactMapPath('contact-race'), {
      uid: 'user-1',
      contactId: 'contact-race',
      recipientHash: hash,
      state: 'projecting',
      selfProjectionStartedAt: startedAt,
      selfProjectionCompletedAt: null,
      selfProjectionGuardUntil: new Date(startedAt.getTime() + 300_000),
    });
    Object.assign(mocks.provider, {
      exists: true,
      id: 'contact-race',
      email: 'learner@example.test',
      unsubscribed: false,
      segmentMember: true,
      topicOptedIn: false,
    });
    const event = {
      type: 'contact.updated',
      created_at: eventAt,
      data: {
        id: 'contact-race', email: 'learner@example.test', segment_ids: [],
        unsubscribed: true, updated_at: eventAt,
      },
    };

    await expect(applyNewsletterResendWebhook(event, { eventId: 'evt-race' }))
      .rejects.toMatchObject({ status: 503, message: 'newsletter_contact_projection_in_progress' });
    expect(mocks.rows.get('users/user-1/newsletter/consent')).toMatchObject({ state: 'subscribed' });

    mocks.rows.set(contactMapPath('contact-race'), {
      ...mocks.rows.get(contactMapPath('contact-race')),
      state: 'active',
      selfProjectionCompletedAt: new Date(startedAt.getTime() + 500),
    });
    const replay = await applyNewsletterResendWebhook(event, { eventId: 'evt-race' });
    expect(replay).toMatchObject({ withdrawn: true, contactState: 'opted_out' });
    expect(mocks.rows.get('users/user-1/newsletter/consent')).toMatchObject({
      state: 'unsubscribed', stopReason: 'contact.unsubscribed',
    });
  });

  it('retains signed stop attribution after a crashed projection lease expires', async () => {
    const hash = newsletterRecipientHash('learner@example.test');
    const startedAt = new Date(Date.now() - 10 * 60_000);
    const eventAt = new Date(startedAt.getTime() + 1_000).toISOString();
    mocks.rows.set('users/user-1/newsletter/consent', {
      state: 'subscribed', recipientHash: hash, pendingProviderContactId: 'contact-crashed',
      consentConfirmedAt: new Date(startedAt.getTime() - 60_000), projectionState: 'applying',
    });
    mocks.rows.set(contactMapPath('contact-crashed'), {
      uid: 'user-1', contactId: 'contact-crashed', recipientHash: hash,
      state: 'projecting', selfProjectionStartedAt: startedAt,
      selfProjectionCompletedAt: null,
      selfProjectionGuardUntil: new Date(startedAt.getTime() + 300_000),
    });
    Object.assign(mocks.provider, {
      exists: true,
      id: 'contact-crashed',
      email: 'learner@example.test',
      unsubscribed: false,
      segmentMember: true,
    });

    const outcome = await applyNewsletterResendWebhook({
      type: 'contact.updated',
      created_at: eventAt,
      data: {
        id: 'contact-crashed', email: 'learner@example.test',
        segment_ids: ['seg_confirmed'], unsubscribed: true, updated_at: eventAt,
      },
    }, { eventId: 'evt-crashed-stop' });

    expect(outcome).toMatchObject({ withdrawn: true, contactState: 'opted_out' });
    expect(mocks.rows.get('users/user-1/newsletter/consent')).toMatchObject({
      state: 'unsubscribed', stopReason: 'contact.unsubscribed',
    });
    expect(mocks.provider.unsubscribed).toBe(true);
  });

  it('deprojects immediately when a mapped Resend contact email changes', async () => {
    await requestNewsletterSubscription('user-1', {
      consentVersion: NEWSLETTER_CONSENT_VERSION, locale: 'en',
    });
    await confirmNewsletterToken(extractConfirmationToken());
    mocks.provider.email = 'different@example.test';

    const outcome = await applyNewsletterResendWebhook({
      type: 'contact.updated',
      created_at: new Date().toISOString(),
      data: {
        id: 'contact-1',
        email: 'different@example.test',
        segment_ids: ['seg_confirmed'],
        unsubscribed: false,
      },
    }, { eventId: 'evt-email-changed' });

    expect(outcome).toMatchObject({ withdrawn: true, contactState: 'opted_out' });
    expect(mocks.rows.get('users/user-1/newsletter/consent')).toMatchObject({
      state: 'unsubscribed', stopReason: 'contact.email_changed',
    });
    expect(mocks.provider.unsubscribed).toBe(true);
    expect(mocks.provider.segmentMember).toBe(false);
  });

  it('withdraws on a current contact.deleted event without email but ignores one predating transferred consent', async () => {
    const hash = newsletterRecipientHash('learner@example.test');
    const contactPath = contactMapPath('contact-delete-event');
    mocks.rows.set('users/user-1/newsletter/consent', {
      state: 'subscribed', recipientHash: hash, providerContactId: 'contact-delete-event',
      consentConfirmedAt: new Date('2026-08-22T10:00:00.000Z'), projectionState: 'projected',
    });
    mocks.rows.set(contactPath, {
      uid: 'user-1', contactId: 'contact-delete-event', recipientHash: hash, state: 'active',
    });
    const current = await applyNewsletterResendWebhook({
      type: 'contact.deleted',
      created_at: '2026-08-22T11:00:00.000Z',
      data: { id: 'contact-delete-event' },
    }, { eventId: 'evt-delete-current' });
    expect(current).toMatchObject({ withdrawn: true, contactState: 'deleted' });
    expect(mocks.rows.get('users/user-1/newsletter/consent')).toMatchObject({
      state: 'unsubscribed', stopReason: 'contact.deleted',
    });

    mocks.rows.set('users/user-b/newsletter/consent', {
      state: 'subscribed', recipientHash: hash, providerContactId: 'contact-transferred',
      consentConfirmedAt: new Date('2030-01-01T00:00:00.000Z'), projectionState: 'projected',
    });
    mocks.rows.set(contactMapPath('contact-transferred'), {
      uid: 'user-b', contactId: 'contact-transferred', recipientHash: hash, state: 'active',
    });
    const stale = await applyNewsletterResendWebhook({
      type: 'contact.deleted',
      created_at: '2029-12-31T23:59:00.000Z',
      data: { id: 'contact-transferred' },
    }, { eventId: 'evt-delete-stale' });
    expect(stale).toMatchObject({ stale: true, withdrawn: false });
    expect(mocks.rows.get('users/user-b/newsletter/consent')).toMatchObject({ state: 'subscribed' });
    expect(mocks.rows.get(contactMapPath('contact-transferred'))).toMatchObject({ state: 'active' });
  });

  it('must clean the old projected address before issuing confirmation for a changed Auth email', async () => {
    await requestNewsletterSubscription('user-1', {
      consentVersion: NEWSLETTER_CONSENT_VERSION, locale: 'en',
    });
    await confirmNewsletterToken(extractConfirmationToken());
    mocks.send.mockClear();
    mocks.contactUpdate.mockClear();
    mocks.topicUpdate.mockClear();
    mocks.segmentRemove.mockClear();
    mocks.authGetUser.mockResolvedValue({
      uid: 'user-1', email: 'new-address@example.test', emailVerified: true, disabled: false,
    });

    const next = await requestNewsletterSubscription('user-1', {
      consentVersion: NEWSLETTER_CONSENT_VERSION, locale: 'en',
    });
    expect(next).toMatchObject({ status: 'pending', confirmation: 'sent' });
    expect(mocks.contactUpdate).toHaveBeenCalledWith({ id: 'contact-1', unsubscribed: true });
    expect(mocks.topicUpdate).not.toHaveBeenCalled();
    expect(mocks.segmentRemove).toHaveBeenCalledWith({
      contactId: 'contact-1', segmentId: 'seg_confirmed',
    });
    expect(mocks.send).toHaveBeenCalledTimes(1);
    expect(mocks.rows.get('users/user-1/newsletter/consent')).toMatchObject({
      state: 'pending', recipientHash: newsletterRecipientHash('new-address@example.test'),
    });
  });

  it('does not issue a new confirmation while stale-address provider cleanup is failing', async () => {
    await requestNewsletterSubscription('user-1', {
      consentVersion: NEWSLETTER_CONSENT_VERSION, locale: 'en',
    });
    await confirmNewsletterToken(extractConfirmationToken());
    mocks.send.mockClear();
    mocks.authGetUser.mockResolvedValue({
      uid: 'user-1', email: 'new-address@example.test', emailVerified: true, disabled: false,
    });
    mocks.contactUpdate.mockResolvedValueOnce({
      error: { statusCode: 503, name: 'provider_unavailable' },
    });
    await expect(requestNewsletterSubscription('user-1', {
      consentVersion: NEWSLETTER_CONSENT_VERSION, locale: 'en',
    })).rejects.toMatchObject({
      status: 503, message: 'newsletter_previous_recipient_cleanup_pending',
    });
    expect(mocks.send).not.toHaveBeenCalled();
    expect(mocks.rows.get('users/user-1/newsletter/consent')).toMatchObject({
      state: 'unsubscribed', stopReason: 'auth_email_changed', projectionState: 'pending',
    });
  });

  it('does not let an older opt-in request overwrite a newer withdrawal awaiting provider cleanup', async () => {
    const consentPath = 'users/user-1/newsletter/consent';
    const hash = newsletterRecipientHash('learner@example.test');
    mocks.rows.set(consentPath, {
      state: 'subscribed', recipientHash: hash, projectionState: 'projected',
    });
    Object.assign(mocks.provider, {
      exists: true, id: 'contact-stale-request', email: 'learner@example.test',
      unsubscribed: false, segmentMember: true,
    });

    const originalDoc = mocks.database.doc;
    let releaseRequestRead;
    let requestReadObserved;
    let interceptInitialConsentRead = true;
    const requestReadGate = new Promise((resolve) => { releaseRequestRead = resolve; });
    const requestReadStarted = new Promise((resolve) => { requestReadObserved = resolve; });
    mocks.database.doc = (path) => {
      const ref = originalDoc(path);
      if (path !== consentPath || !interceptInitialConsentRead) return ref;
      interceptInitialConsentRead = false;
      return {
        ...ref,
        get: async () => {
          const frozenConsent = { ...(mocks.rows.get(path) || {}) };
          requestReadObserved();
          await requestReadGate;
          return { exists: true, data: () => frozenConsent, id: ref.id, ref };
        },
      };
    };

    let releaseProviderCleanup;
    let providerCleanupObserved;
    const providerCleanupGate = new Promise((resolve) => { releaseProviderCleanup = resolve; });
    const providerCleanupStarted = new Promise((resolve) => { providerCleanupObserved = resolve; });
    mocks.contactUpdate.mockImplementationOnce(async ({ unsubscribed }) => {
      providerCleanupObserved();
      await providerCleanupGate;
      mocks.provider.unsubscribed = unsubscribed;
      return { data: { id: mocks.provider.id } };
    });

    const staleRequest = requestNewsletterSubscription('user-1', {
      consentVersion: NEWSLETTER_CONSENT_VERSION, locale: 'en',
    });
    await requestReadStarted;
    const withdrawal = unsubscribeNewsletter('user-1');
    await providerCleanupStarted;
    releaseRequestRead();

    await expect(staleRequest).rejects.toMatchObject({
      status: 503, message: 'newsletter_previous_recipient_cleanup_pending',
    });
    expect(mocks.send).not.toHaveBeenCalled();
    expect(mocks.rows.get(consentPath)).toMatchObject({
      state: 'unsubscribed', stopReason: 'user_request', projectionState: 'pending',
    });

    releaseProviderCleanup();
    await expect(withdrawal).resolves.toMatchObject({
      status: 'unsubscribed', projection: 'opted_out',
    });
    mocks.database.doc = originalDoc;
  });

  it('creates new provider contacts inert and leaves a uid-recoverable reservation across a deletion race', async () => {
    const hash = newsletterRecipientHash('learner@example.test');
    mocks.rows.set('users/user-1/newsletter/consent', {
      purpose: 'newsletter', consentVersion: NEWSLETTER_CONSENT_VERSION,
      state: 'subscribed', recipientHash: hash, projectionState: 'pending',
    });
    mocks.contactCreate.mockImplementationOnce(async (payload) => {
      expect(payload).toEqual({
        email: 'learner@example.test',
        unsubscribed: true,
        segments: [{ id: 'seg_confirmed' }],
      });
      mocks.rows.set(deletionJobPath('user-1'), { uid: 'user-1', stage: 'external_cleanup' });
      return { data: { id: 'orphan-inert-contact' } };
    });
    await expect(projectNewsletterContact('user-1')).rejects.toMatchObject({
      status: 409, message: 'account_deletion_pending',
    });
    expect(mocks.contactUpdate).not.toHaveBeenCalled();
    expect(mocks.rows.get(`newsletterContactReservations/${hash}`)).toMatchObject({
      uid: 'user-1', recipientHash: hash, contactId: 'orphan-inert-contact', state: 'created_inert',
    });
    expect(JSON.stringify(mocks.rows.get(`newsletterContactReservations/${hash}`)))
      .not.toContain('learner@example.test');

    mocks.rows.delete(deletionJobPath('user-1'));
    mocks.contactGet.mockResolvedValueOnce({ data: { id: 'orphan-inert-contact' } });
    await deleteNewsletterResendContact({ uid: 'user-1' });
    expect(mocks.contactRemove).toHaveBeenCalledWith('orphan-inert-contact');
  });

  it('recovers an ambiguous provider create after Auth email change or deletion without storing raw email', async () => {
    const hash = newsletterRecipientHash('learner@example.test');
    mocks.rows.set('users/user-1/newsletter/consent', {
      purpose: 'newsletter', consentVersion: NEWSLETTER_CONSENT_VERSION,
      state: 'subscribed', recipientHash: hash, projectionState: 'pending',
    });
    mocks.contactCreate.mockImplementationOnce(async ({ email, unsubscribed, segments = [] }) => {
      Object.assign(mocks.provider, {
        exists: true,
        id: 'contact-unknown-outcome',
        email,
        unsubscribed,
        segmentMember: segments.some((segment) => segment.id === 'seg_confirmed'),
      });
      throw new Error('transport_interrupted');
    });

    await expect(projectNewsletterContact('user-1')).rejects.toThrow('transport_interrupted');
    const reservation = mocks.rows.get(`newsletterContactReservations/${hash}`);
    expect(reservation).toMatchObject({ uid: 'user-1', recipientHash: hash, state: 'creating' });
    expect(reservation.recoveryEmailCiphertext).toEqual(expect.any(String));
    expect(JSON.stringify(reservation).toLowerCase()).not.toContain('learner@example.test');

    process.env.NEWSLETTER_TOKEN_SECRET_PREVIOUS = process.env.NEWSLETTER_TOKEN_SECRET;
    process.env.NEWSLETTER_TOKEN_SECRET = 'newsletter-rotated-secret-with-32-characters';
    mocks.authGetUser.mockRejectedValue(Object.assign(new Error('missing'), { code: 'auth/user-not-found' }));
    await expect(deleteNewsletterResendContact({
      uid: 'user-1', recipientHash: hash, recoverInert: true,
    })).resolves.toMatchObject({ deleted: true, contactId: 'contact-unknown-outcome' });
    expect(mocks.contactRemove).toHaveBeenCalledWith('contact-unknown-outcome');
  });

  it('recovers a crash-before-settlement contact ID and deprojects it before a changed email can re-opt in', async () => {
    const oldHash = newsletterRecipientHash('old-address@example.test');
    const expired = new Date(Date.now() - 600_000);
    mocks.rows.set('users/user-1/newsletter/consent', {
      state: 'subscribed',
      recipientHash: oldHash,
      pendingProviderContactId: 'contact-interrupted',
      projectionState: 'applying',
      consentConfirmedAt: new Date(Date.now() - 900_000),
    });
    mocks.rows.set(contactMapPath('contact-interrupted'), {
      uid: 'user-1',
      contactId: 'contact-interrupted',
      recipientHash: oldHash,
      state: 'projecting',
      selfProjectionStartedAt: expired,
      selfProjectionGuardUntil: new Date(expired.getTime() + 300_000),
    });
    mocks.rows.set('newsletterProjectionQueue/user-1', {
      uid: 'user-1', state: 'pending', desiredState: 'subscribed',
      recipientHash: oldHash, contactId: 'contact-interrupted', nextAttemptAt: new Date(0),
    });
    mocks.authGetUser.mockResolvedValue({
      uid: 'user-1', email: 'new-address@example.test', emailVerified: true, disabled: false,
    });

    const sweep = await sweepActiveNewsletterContacts({ limit: 10 });
    expect(sweep).toMatchObject({ scanned: 1, fenced: 1, failed: 0, healthy: true });
    expect(mocks.contactUpdate).toHaveBeenCalledWith({ id: 'contact-interrupted', unsubscribed: true });
    expect(mocks.rows.get('users/user-1/newsletter/consent')).toMatchObject({
      state: 'unsubscribed',
      stopReason: 'auth_email_changed',
      providerContactId: 'contact-interrupted',
      pendingProviderContactId: null,
      projectionState: 'opted_out',
    });

    mocks.send.mockClear();
    const next = await requestNewsletterSubscription('user-1', {
      consentVersion: NEWSLETTER_CONSENT_VERSION, locale: 'en',
    });
    expect(next).toMatchObject({ status: 'pending', confirmation: 'sent' });
    expect(mocks.rows.get('users/user-1/newsletter/consent')).toMatchObject({
      state: 'pending',
      recipientHash: newsletterRecipientHash('new-address@example.test'),
      pendingProviderContactId: null,
    });
    expect(mocks.send).toHaveBeenCalledTimes(1);
  });

  it('bounded-sweeps active contacts and fences an email change without a Settings visit', async () => {
    const eligibleHash = newsletterRecipientHash('learner@example.test');
    const changedHash = newsletterRecipientHash('old-address@example.test');
    mocks.rows.set('users/user-a/newsletter/consent', {
      state: 'subscribed', recipientHash: eligibleHash, providerContactId: 'contact-a',
    });
    mocks.rows.set('users/user-b/newsletter/consent', {
      state: 'subscribed', recipientHash: changedHash, providerContactId: 'contact-b',
    });
    mocks.rows.set(contactMapPath('contact-a'), {
      uid: 'user-a', contactId: 'contact-a', recipientHash: eligibleHash, state: 'active',
    });
    mocks.rows.set(contactMapPath('contact-b'), {
      uid: 'user-b', contactId: 'contact-b', recipientHash: changedHash, state: 'active',
    });
    mocks.authGetUser.mockImplementation(async (uid) => uid === 'user-a'
      ? { uid, email: 'learner@example.test', emailVerified: true, disabled: false }
      : { uid, email: 'new-address@example.test', emailVerified: true, disabled: false });
    mocks.contactGet.mockResolvedValue({ data: {
      id: 'contact-a', email: 'learner@example.test', unsubscribed: false,
    } });

    const first = await sweepActiveNewsletterContacts({ limit: 1 });
    const second = await sweepActiveNewsletterContacts({ limit: 1 });
    const wrap = await sweepActiveNewsletterContacts({ limit: 1 });
    expect(first.scanned).toBeLessThanOrEqual(1);
    expect(second.scanned).toBeLessThanOrEqual(1);
    expect(first.scanned + second.scanned).toBe(2);
    expect(wrap).toMatchObject({ scanned: 0, wrapped: true });
    expect(mocks.rows.get('users/user-b/newsletter/consent')).toMatchObject({
      state: 'unsubscribed', stopReason: 'auth_email_changed', projectionState: 'opted_out',
    });
    expect(mocks.rows.get(contactMapPath('contact-b'))).toMatchObject({
      state: 'opted_out', sweepReason: 'auth_email_changed',
    });
  });

  it('sweep fences an active contact whose provider email no longer matches its DOI hash', async () => {
    const hash = newsletterRecipientHash('learner@example.test');
    mocks.rows.set('users/user-1/newsletter/consent', {
      state: 'subscribed', recipientHash: hash,
      providerContactId: 'contact-provider-email-change',
      consentConfirmedAt: new Date(Date.now() - 60_000),
    });
    mocks.rows.set(contactMapPath('contact-provider-email-change'), {
      uid: 'user-1', contactId: 'contact-provider-email-change', recipientHash: hash, state: 'active',
    });
    Object.assign(mocks.provider, {
      exists: true, id: 'contact-provider-email-change', email: 'different@example.test',
      unsubscribed: false, segmentMember: true,
    });

    const sweep = await sweepActiveNewsletterContacts({ limit: 10 });
    expect(sweep).toMatchObject({ scanned: 1, eligible: 0, fenced: 1, failed: 0, healthy: true });
    expect(mocks.rows.get('users/user-1/newsletter/consent')).toMatchObject({
      state: 'unsubscribed', stopReason: 'contact.email_changed', projectionState: 'opted_out',
    });
    expect(mocks.provider.unsubscribed).toBe(true);
    expect(mocks.provider.segmentMember).toBe(false);
  });

  it('paginates the full Resend segment census and removes imported contacts without HablaYa consent', async () => {
    const hash = newsletterRecipientHash('learner@example.test');
    mocks.rows.set('users/user-1/newsletter/consent', {
      state: 'subscribed', recipientHash: hash, providerContactId: 'contact-current',
    });
    mocks.rows.set(contactMapPath('contact-current'), {
      uid: 'user-1', contactId: 'contact-current', recipientHash: hash, state: 'active',
    });
    mocks.contactList
      .mockResolvedValueOnce({
        data: {
          data: [{ id: 'contact-imported', email: 'imported@example.test', unsubscribed: false }],
          has_more: true,
        },
      })
      .mockResolvedValueOnce({
        data: {
          data: [{ id: 'contact-current', email: 'learner@example.test', unsubscribed: false }],
          has_more: false,
        },
      });
    mocks.contactUpdate.mockResolvedValueOnce({ data: { id: 'contact-imported' } });

    const census = await censusNewsletterProviderSegment({ pageSize: 1, maxPages: 5 });
    expect(census).toEqual({
      pages: 2,
      scanned: 2,
      eligible: 1,
      fenced: 1,
      failed: 0,
      complete: true,
      zeroFailures: true,
    });
    expect(mocks.contactList).toHaveBeenNthCalledWith(1, {
      segmentId: 'seg_confirmed', limit: 1,
    });
    expect(mocks.contactList).toHaveBeenNthCalledWith(2, {
      segmentId: 'seg_confirmed', limit: 1, after: 'contact-imported',
    });
    expect(mocks.contactUpdate).toHaveBeenCalledWith({ id: 'contact-imported', unsubscribed: true });
    expect(mocks.topicUpdate).not.toHaveBeenCalled();
    expect(mocks.segmentRemove).toHaveBeenCalledWith({
      contactId: 'contact-imported', segmentId: 'seg_confirmed',
    });
    expect(JSON.stringify([...mocks.rows.values()])).not.toContain('imported@example.test');
    expect(mocks.rows.get('newsletterReconcileState/providerCensus')).toMatchObject({
      complete: true, zeroFailures: true, failed: 0,
    });
  });

  it('never emits a zero-failure census marker when provider pagination is incomplete', async () => {
    mocks.contactList.mockResolvedValueOnce({
      data: {
        data: [{ id: 'contact-page-1', email: 'page1@example.test', unsubscribed: false }],
        has_more: true,
      },
    });
    const census = await censusNewsletterProviderSegment({ pageSize: 1, maxPages: 1 });
    expect(census).toMatchObject({
      pages: 1, scanned: 1, fenced: 1, failed: 0, complete: false, zeroFailures: false,
    });
    expect(mocks.rows.get('newsletterReconcileState/providerCensus')).toMatchObject({
      inProgress: true, complete: false, zeroFailures: false, cursorAfter: 'contact-page-1',
    });

    mocks.contactList.mockResolvedValueOnce({ data: { data: [], has_more: false } });
    const resumed = await censusNewsletterProviderSegment({ pageSize: 1, maxPages: 1 });
    expect(resumed).toMatchObject({
      pages: 2, scanned: 1, fenced: 1, failed: 0, complete: true, zeroFailures: true,
    });
    expect(mocks.contactList).toHaveBeenNthCalledWith(2, {
      segmentId: 'seg_confirmed', limit: 1, after: 'contact-page-1',
    });
    expect(mocks.rows.get('newsletterReconcileState/providerCensus')).toMatchObject({
      inProgress: false, complete: true, zeroFailures: true, cursorAfter: null,
    });
  });

  it('rejects malformed provider census pages and invalidates any older green marker', async () => {
    mocks.rows.set('newsletterReconcileState/providerCensus', {
      runId: 'abcdefabcdefabcdefabcdef',
      inProgress: false,
      complete: true,
      zeroFailures: true,
      lastZeroFailureCensusRunId: 'abcdefabcdefabcdefabcdef',
    });
    mocks.contactList.mockResolvedValueOnce({ data: { data: {}, has_more: false } });

    await expect(censusNewsletterProviderSegment()).rejects.toMatchObject({
      status: 502, message: 'newsletter_census_response_malformed',
    });
    expect(mocks.rows.get('newsletterReconcileState/providerCensus')).toMatchObject({
      inProgress: true,
      complete: false,
      zeroFailures: false,
      lastError: 'newsletter_census_response_malformed',
      censusOwnerId: null,
    });
  });

  it('invalidates an older green census marker before reading a new provider page', async () => {
    mocks.rows.set('newsletterReconcileState/providerCensus', {
      runId: 'a'.repeat(24),
      inProgress: false,
      complete: true,
      zeroFailures: true,
      lastZeroFailureCensusRunId: 'a'.repeat(24),
    });
    mocks.contactList.mockImplementationOnce(async () => {
      expect(mocks.rows.get('newsletterReconcileState/providerCensus')).toMatchObject({
        inProgress: true, complete: false, zeroFailures: false, cursorAfter: null,
      });
      expect(mocks.rows.get('newsletterReconcileState/providerCensus').runId).not.toBe('a'.repeat(24));
      return { data: { data: [], has_more: false } };
    });

    const census = await censusNewsletterProviderSegment({ pageSize: 1, maxPages: 1 });
    const stored = mocks.rows.get('newsletterReconcileState/providerCensus');
    expect(census).toMatchObject({ complete: true, zeroFailures: true });
    expect(stored).toMatchObject({
      inProgress: false,
      complete: true,
      zeroFailures: true,
      lastZeroFailureCensusRunId: stored.runId,
    });
  });

  it('leases the provider census so concurrent runs cannot overwrite its cursor or green marker', async () => {
    let releasePage;
    let pageStarted;
    const started = new Promise((resolve) => { pageStarted = resolve; });
    const gate = new Promise((resolve) => { releasePage = resolve; });
    mocks.contactList.mockImplementationOnce(async () => {
      pageStarted();
      return gate;
    });

    const first = censusNewsletterProviderSegment();
    await started;
    const second = await censusNewsletterProviderSegment();
    expect(second).toMatchObject({ complete: false, zeroFailures: false, busy: true });
    releasePage({ data: { data: [], has_more: false } });
    await expect(first).resolves.toMatchObject({ complete: true, zeroFailures: true });
    expect(mocks.rows.get('newsletterReconcileState/providerCensus')).toMatchObject({
      inProgress: false, complete: true, zeroFailures: true, censusOwnerId: null,
    });
  });

  it('re-reads a mapping before census fencing and preserves a concurrent fresh projection generation', async () => {
    const hash = newsletterRecipientHash('learner@example.test');
    mocks.rows.set('users/user-1/newsletter/consent', {
      state: 'subscribed', recipientHash: hash, providerContactId: 'contact-census-race',
      activationForbidden: true, reconsentRequired: true, projectionGeneration: 'old-generation',
    });
    mocks.rows.set(contactMapPath('contact-census-race'), {
      uid: 'user-1', contactId: 'contact-census-race', recipientHash: hash, state: 'active',
      activationForbidden: true, reconsentRequired: true, projectionGeneration: 'old-generation',
    });
    Object.assign(mocks.provider, {
      exists: true, id: 'contact-census-race', email: 'learner@example.test',
      unsubscribed: false, segmentMember: true,
    });
    mocks.contactList.mockResolvedValueOnce({ data: { data: [{
      id: 'contact-census-race', email: 'learner@example.test', unsubscribed: true,
    }], has_more: false } });
    mocks.authGetUser.mockImplementation(async () => {
      mocks.rows.set('users/user-1/newsletter/consent', {
        state: 'subscribed', recipientHash: hash, providerContactId: 'contact-census-race',
        activationForbidden: false, reconsentRequired: false, projectionGeneration: 'fresh-generation',
      });
      mocks.rows.set(contactMapPath('contact-census-race'), {
        uid: 'user-1', contactId: 'contact-census-race', recipientHash: hash, state: 'active',
        activationForbidden: false, reconsentRequired: false, projectionGeneration: 'fresh-generation',
      });
      return {
        uid: 'user-1', email: 'learner@example.test', emailVerified: true, disabled: false,
      };
    });
    mocks.contactUpdate.mockClear();

    const census = await censusNewsletterProviderSegment();
    expect(census).toMatchObject({ complete: true, eligible: 1, fenced: 0, failed: 0 });
    expect(mocks.contactUpdate).not.toHaveBeenCalled();
    expect(mocks.rows.get(contactMapPath('contact-census-race'))).toMatchObject({
      state: 'active', projectionGeneration: 'fresh-generation', activationForbidden: false,
    });
  });

  it('deprojects a census contact when its mapping disappears before validation', async () => {
    const hash = newsletterRecipientHash('learner@example.test');
    const contactPath = contactMapPath('contact-census-disappears');
    mocks.rows.set('users/user-1/newsletter/consent', {
      state: 'subscribed', recipientHash: hash, providerContactId: 'contact-census-disappears',
      projectionGeneration: 'census-generation',
    });
    mocks.rows.set(contactPath, {
      uid: 'user-1', contactId: 'contact-census-disappears', recipientHash: hash,
      state: 'active', projectionGeneration: 'census-generation',
    });
    Object.assign(mocks.provider, {
      exists: true, id: 'contact-census-disappears', email: 'learner@example.test',
      unsubscribed: false, segmentMember: true,
    });
    mocks.contactList.mockResolvedValueOnce({ data: { data: [{
      id: 'contact-census-disappears', email: 'learner@example.test', unsubscribed: true,
    }], has_more: false } });
    mocks.authGetUser.mockImplementationOnce(async () => {
      mocks.rows.delete(contactPath);
      return {
        uid: 'user-1', email: 'learner@example.test', emailVerified: true, disabled: false,
      };
    });

    const census = await censusNewsletterProviderSegment();
    expect(census).toMatchObject({
      complete: true, zeroFailures: true, eligible: 0, fenced: 1, failed: 0,
    });
    expect(mocks.provider.unsubscribed).toBe(true);
    expect(mocks.provider.segmentMember).toBe(false);
  });

  it('marks a census contact with an unknown global unsubscribe state as failed', async () => {
    mocks.contactList.mockResolvedValueOnce({ data: { data: [{
      id: 'contact-malformed-state', email: 'malformed@example.test',
    }], has_more: false } });

    const census = await censusNewsletterProviderSegment();
    expect(census).toMatchObject({
      complete: true, zeroFailures: false, eligible: 0, fenced: 0, failed: 1,
    });
    expect(mocks.rows.get('newsletterReconcileState/providerCensus')).toMatchObject({
      complete: true, zeroFailures: false, failed: 1,
    });
  });

  it('invalidates an in-flight census when unsubscribe wins and provider removal fails', async () => {
    const hash = newsletterRecipientHash('learner@example.test');
    mocks.rows.set('users/user-1/newsletter/consent', {
      state: 'subscribed', recipientHash: hash, providerContactId: 'contact-census-withdrawal',
      projectionState: 'projected', projectionGeneration: 'current-generation',
    });
    mocks.rows.set(contactMapPath('contact-census-withdrawal'), {
      uid: 'user-1', contactId: 'contact-census-withdrawal', recipientHash: hash,
      state: 'active', projectionGeneration: 'current-generation',
    });
    Object.assign(mocks.provider, {
      exists: true, id: 'contact-census-withdrawal', email: 'learner@example.test',
      unsubscribed: false, segmentMember: true,
    });
    let releasePage;
    let pageStarted;
    const started = new Promise((resolve) => { pageStarted = resolve; });
    const gate = new Promise((resolve) => { releasePage = resolve; });
    mocks.contactList.mockImplementationOnce(async () => {
      pageStarted();
      return gate;
    });
    mocks.contactUpdate.mockRejectedValue(new Error('provider unavailable'));

    const running = censusNewsletterProviderSegment();
    await started;
    await expect(unsubscribeNewsletter('user-1')).resolves.toMatchObject({
      status: 'unsubscribed', projection: 'pending',
    });
    expect(mocks.rows.get('newsletterReconcileState/providerCensus')).toMatchObject({
      complete: false, zeroFailures: false, restartRequired: true,
    });
    releasePage({ data: { data: [{
      id: 'contact-census-withdrawal', email: 'learner@example.test', unsubscribed: false,
    }], has_more: false } });

    await expect(running).resolves.toMatchObject({
      complete: false, zeroFailures: false, mutated: true,
    });
    expect(mocks.rows.get('newsletterReconcileState/providerCensus')).toMatchObject({
      inProgress: false, complete: false, zeroFailures: false,
      restartRequired: true, lastError: 'newsletter_census_mutated',
    });
  });

  it('uses the provider census to remove even mapped contacts while the newsletter flag is off', async () => {
    const hash = newsletterRecipientHash('learner@example.test');
    process.env.NEWSLETTER_ENABLED = '0';
    mocks.rows.set('users/user-1/newsletter/consent', {
      state: 'subscribed', recipientHash: hash, providerContactId: 'contact-active',
      projectionState: 'projected',
    });
    mocks.rows.set(contactMapPath('contact-active'), {
      uid: 'user-1', contactId: 'contact-active', recipientHash: hash, state: 'active',
    });
    mocks.contactList.mockResolvedValueOnce({
      data: {
        data: [{ id: 'contact-active', email: 'learner@example.test', unsubscribed: false }],
        has_more: false,
      },
    });

    const census = await censusNewsletterProviderSegment();
    expect(census).toMatchObject({
      complete: false, fenced: 1, failed: 0, zeroFailures: false, mutated: true,
    });
    expect(mocks.contactUpdate).toHaveBeenCalledWith({ id: 'contact-active', unsubscribed: true });
    expect(mocks.segmentAdd).not.toHaveBeenCalled();
    expect(mocks.rows.get(contactMapPath('contact-active'))).toMatchObject({
      state: 'opted_out', sweepReason: 'newsletter_disabled',
    });
    expect(mocks.rows.get('users/user-1/newsletter/consent')).toMatchObject({
      state: 'unsubscribed',
      stopReason: 'newsletter_disabled',
      projectionState: 'opted_out',
      providerContactId: 'contact-active',
      pendingProviderContactId: null,
      reconsentRequired: true,
    });

    const mapping = mocks.rows.get(contactMapPath('contact-active'));
    const eventAt = new Date(mapping.selfDeprojectionStartedAt).toISOString();
    mocks.contactGet.mockResolvedValueOnce({ data: {
      id: 'contact-active', email: 'learner@example.test', unsubscribed: true,
    } });
    const delayedSelfEvent = await applyNewsletterResendWebhook({
      type: 'contact.updated',
      created_at: eventAt,
      data: {
        id: 'contact-active', email: 'learner@example.test', segment_ids: [],
        unsubscribed: true, updated_at: eventAt,
      },
    }, { eventId: 'evt-flag-off-self-deprojection' });
    expect(delayedSelfEvent).toMatchObject({ withdrawn: false, stale: true, contactState: 'opted_out' });
    expect(mocks.rows.get('users/user-1/newsletter/consent')).toMatchObject({
      state: 'unsubscribed', stopReason: 'newsletter_disabled', reconsentRequired: true,
    });

    const laterAt = new Date(new Date(mapping.selfDeprojectionCompletedAt).getTime() + 1_000).toISOString();
    mocks.contactGet.mockResolvedValueOnce({ data: {
      id: 'contact-active', email: 'learner@example.test', unsubscribed: true,
    } });
    const laterProviderStop = await applyNewsletterResendWebhook({
      type: 'contact.updated',
      created_at: laterAt,
      data: {
        id: 'contact-active', email: 'learner@example.test', segment_ids: [],
        unsubscribed: true, updated_at: laterAt,
      },
    }, { eventId: 'evt-flag-off-later-provider-stop' });
    expect(laterProviderStop).toMatchObject({ withdrawn: false, stale: true, contactState: 'opted_out' });
    expect(mocks.rows.get('users/user-1/newsletter/consent')).toMatchObject({
      state: 'unsubscribed', stopReason: 'newsletter_disabled', reconsentRequired: true,
    });

    process.env.NEWSLETTER_ENABLED = '1';
    await expect(requestNewsletterSubscription('user-1', {
      consentVersion: NEWSLETTER_CONSENT_VERSION,
      locale: 'en',
    })).resolves.toMatchObject({ status: 'pending', confirmation: 'sent', replay: false });
    expect(mocks.rows.get('users/user-1/newsletter/consent')).toMatchObject({
      state: 'pending', consentSource: 'settings_explicit_opt_in',
    });
    expect(mocks.contactUpdate).toHaveBeenCalledTimes(1);
    expect(mocks.segmentAdd).not.toHaveBeenCalled();
  });

  it('live-checks active mappings and withdraws when a provider deletion webhook was missed', async () => {
    const hash = newsletterRecipientHash('learner@example.test');
    mocks.rows.set('users/user-1/newsletter/consent', {
      state: 'subscribed', recipientHash: hash, providerContactId: 'contact-missed-delete',
      consentConfirmedAt: new Date(Date.now() - 60_000), projectionState: 'projected',
    });
    mocks.rows.set(contactMapPath('contact-missed-delete'), {
      uid: 'user-1', contactId: 'contact-missed-delete', recipientHash: hash, state: 'active',
    });
    mocks.contactGet.mockResolvedValueOnce({ error: { statusCode: 404, name: 'not_found' } });

    const sweep = await sweepActiveNewsletterContacts({ limit: 10 });
    expect(sweep).toMatchObject({ scanned: 1, eligible: 0, fenced: 1, failed: 0, healthy: true });
    expect(mocks.rows.get('users/user-1/newsletter/consent')).toMatchObject({
      state: 'unsubscribed', stopReason: 'contact.deleted', projectionState: 'opted_out',
    });
    expect(mocks.rows.get(contactMapPath('contact-missed-delete'))).toMatchObject({
      state: 'deleted', sweepReason: 'contact.deleted',
    });
  });

  it('transfers an inert prepared contact to a newly verified account without stale deletion refs', async () => {
    const hash = newsletterRecipientHash('learner@example.test');
    const contactPath = contactMapPath('contact-reused');
    const ownerPath = `newsletterRecipientOwners/${hash}`;
    const reservationPath = `newsletterContactReservations/${hash}`;
    mocks.rows.set('users/user-a/newsletter/consent', {
      state: 'unsubscribed', recipientHash: hash, providerContactId: 'contact-reused',
      projectionState: 'opted_out', stopReason: 'auth_email_changed',
    });
    mocks.rows.set('users/user-b/newsletter/consent', {
      state: 'subscribed', recipientHash: hash, projectionState: 'pending',
    });
    mocks.rows.set(contactPath, {
      uid: 'user-a', contactId: 'contact-reused', recipientHash: hash, state: 'opted_out',
    });
    mocks.rows.set(ownerPath, { uid: 'user-b', recipientHash: hash });
    for (const path of [contactPath, ownerPath, reservationPath]) {
      mocks.rows.set(externalRefPath('user-a', path), { path, kind: 'stale_newsletter_ref' });
    }
    mocks.authGetUser.mockResolvedValue({
      uid: 'user-b', email: 'learner@example.test', emailVerified: true, disabled: false,
    });
    Object.assign(mocks.provider, {
      exists: true,
      id: 'contact-reused',
      email: 'learner@example.test',
      unsubscribed: true,
      segmentMember: true,
      topicOptedIn: false,
    });

    await expect(projectNewsletterContact('user-b')).resolves.toMatchObject({
      state: 'projected', contactId: 'contact-reused',
    });
    expect(mocks.rows.get(contactPath)).toMatchObject({
      uid: 'user-b', contactId: 'contact-reused', recipientHash: hash, state: 'active',
    });
    for (const path of [contactPath, ownerPath, reservationPath]) {
      expect(mocks.rows.has(externalRefPath('user-a', path))).toBe(false);
    }
    expect(mocks.rows.has(externalRefPath('user-b', contactPath))).toBe(true);
    expect(mocks.rows.has(externalRefPath('user-b', ownerPath))).toBe(true);
  });

  it('treats provider global opt-out found by census as a consent withdrawal', async () => {
    const hash = newsletterRecipientHash('learner@example.test');
    mocks.rows.set('users/user-1/newsletter/consent', {
      state: 'subscribed',
      recipientHash: hash,
      providerContactId: 'contact-native-stop',
      consentConfirmedAt: new Date(Date.now() - 60_000),
    });
    mocks.rows.set(contactMapPath('contact-native-stop'), {
      uid: 'user-1', contactId: 'contact-native-stop', recipientHash: hash, state: 'active',
    });
    Object.assign(mocks.provider, {
      exists: true, id: 'contact-native-stop', email: 'learner@example.test',
      unsubscribed: true, segmentMember: true,
    });
    mocks.contactList.mockResolvedValueOnce({
      data: {
        data: [{ id: 'contact-native-stop', email: 'learner@example.test', unsubscribed: true }],
        has_more: false,
      },
    });
    const census = await censusNewsletterProviderSegment();
    expect(census).toMatchObject({
      complete: false, fenced: 1, failed: 0, zeroFailures: false, mutated: true,
    });
    expect(mocks.rows.get('users/user-1/newsletter/consent')).toMatchObject({
      state: 'unsubscribed', stopReason: 'contact.unsubscribed', projectionState: 'opted_out',
    });
    expect(mocks.rows.get(contactMapPath('contact-native-stop'))).toMatchObject({
      state: 'opted_out', sweepReason: 'contact.unsubscribed',
    });
  });

  it('keeps subscribed projection pending while the feature flag is off and never opts a provider contact in', async () => {
    const hash = newsletterRecipientHash('learner@example.test');
    process.env.NEWSLETTER_ENABLED = '0';
    mocks.rows.set('users/user-1/newsletter/consent', {
      state: 'subscribed', recipientHash: hash, projectionState: 'pending',
    });
    mocks.rows.set('newsletterProjectionQueue/user-1', {
      uid: 'user-1', state: 'pending', desiredState: 'subscribed',
      recipientHash: hash, nextAttemptAt: new Date(0), leaseUntil: null, attempts: 0,
    });
    const result = await reconcileNewsletterProjections({ now: new Date('2026-08-22T12:00:00Z') });
    expect(result).toMatchObject({ configured: true, attempted: 1, completed: 0, failed: 1 });
    expect(mocks.rows.get('newsletterProjectionQueue/user-1')).toMatchObject({
      state: 'pending', desiredState: 'subscribed', attempts: 1,
    });
    expect(mocks.contactCreate).not.toHaveBeenCalled();
    expect(mocks.contactUpdate).not.toHaveBeenCalled();
    expect(mocks.segmentAdd).not.toHaveBeenCalled();
    expect(mocks.topicUpdate).not.toHaveBeenCalled();
  });

  it('migrates the consent-bound legacy suspended contact before a stale queue id can mask it', async () => {
    const hash = newsletterRecipientHash('learner@example.test');
    mocks.rows.set('users/user-1/newsletter/consent', {
      state: 'subscribed', recipientHash: hash, providerContactId: 'contact-legacy',
      projectionState: 'pending', consentConfirmedAt: new Date(Date.now() - 60_000),
    });
    mocks.rows.set(contactMapPath('contact-legacy'), {
      uid: 'user-1', contactId: 'contact-legacy', recipientHash: hash,
      state: 'projection_suspended',
    });
    mocks.rows.set('newsletterProjectionQueue/user-1', {
      uid: 'user-1', state: 'pending', desiredState: 'subscribed',
      recipientHash: hash, contactId: 'contact-stale-queue', nextAttemptAt: new Date(0),
      leaseUntil: null, attempts: 0,
    });
    Object.assign(mocks.provider, {
      exists: true,
      id: 'contact-legacy',
      email: 'learner@example.test',
      unsubscribed: false,
      segmentMember: true,
    });

    const result = await reconcileNewsletterProjections({ now: new Date('2026-08-22T12:00:00Z') });
    expect(result).toMatchObject({ configured: true, attempted: 1, completed: 1, failed: 0 });
    expect(mocks.rows.get('users/user-1/newsletter/consent')).toMatchObject({
      state: 'unsubscribed',
      stopReason: 'newsletter_reconsent_required',
      reconsentRequired: true,
      projectionState: 'opted_out',
    });
    expect(mocks.contactUpdate.mock.calls.some(([payload]) => payload?.unsubscribed === false)).toBe(false);
    expect(mocks.contactUpdate).toHaveBeenCalledWith({ id: 'contact-legacy', unsubscribed: true });
    expect(mocks.provider.unsubscribed).toBe(true);
    expect(mocks.provider.segmentMember).toBe(false);
  });

  it('durably latches a failed suspension so a stale subscribe retry cannot reactivate', async () => {
    const hash = newsletterRecipientHash('learner@example.test');
    mocks.rows.set('users/user-1/newsletter/consent', {
      state: 'subscribed', recipientHash: hash, providerContactId: 'contact-latched',
      projectionState: 'pending', consentConfirmedAt: new Date(Date.now() - 60_000),
    });
    mocks.rows.set(contactMapPath('contact-latched'), {
      uid: 'user-1', contactId: 'contact-latched', recipientHash: hash,
      state: 'projection_suspended', selfDeprojectionReason: 'newsletter_reconsent_required',
    });
    Object.assign(mocks.provider, {
      exists: true, id: 'contact-latched', email: 'learner@example.test',
      unsubscribed: false, segmentMember: true,
    });
    mocks.contactUpdate.mockRejectedValue(new Error('provider_unavailable'));

    const failedSweep = await sweepActiveNewsletterContacts({ limit: 10 });
    expect(failedSweep).toMatchObject({ scanned: 1, eligible: 0, fenced: 0, failed: 1, healthy: false });
    expect(mocks.rows.get('users/user-1/newsletter/consent')).toMatchObject({
      state: 'unsubscribed', activationForbidden: true, reconsentRequired: true,
      projectionState: 'deprojecting',
    });
    expect(mocks.rows.get(contactMapPath('contact-latched'))).toMatchObject({
      state: 'sweep_failed', activationForbidden: true, reconsentRequired: true,
    });
    expect(mocks.rows.has('newsletterProjectionQueue/user-1')).toBe(false);

    mocks.rows.set('newsletterProjectionQueue/user-1', {
      uid: 'user-1', state: 'pending', desiredState: 'subscribed', recipientHash: hash,
      contactId: 'contact-latched', nextAttemptAt: new Date(0), leaseUntil: null, attempts: 3,
    });
    mocks.contactUpdate.mockImplementation(async ({ id, email, unsubscribed }) => {
      if (!mocks.provider.exists) return { error: { statusCode: 404, name: 'not_found' } };
      if (id && id !== mocks.provider.id) return { error: { statusCode: 404, name: 'not_found' } };
      if (email && String(email).toLowerCase() !== mocks.provider.email) {
        return { error: { statusCode: 404, name: 'not_found' } };
      }
      if (typeof unsubscribed === 'boolean') mocks.provider.unsubscribed = unsubscribed;
      return { data: { id: mocks.provider.id } };
    });
    mocks.contactUpdate.mockClear();

    const reconciled = await reconcileNewsletterProjections({ now: new Date() });
    expect(reconciled).toMatchObject({ attempted: 1, completed: 1, failed: 0 });
    expect(mocks.contactUpdate.mock.calls.some(([payload]) => payload?.unsubscribed === false)).toBe(false);
    expect(mocks.rows.get('users/user-1/newsletter/consent')).toMatchObject({
      state: 'unsubscribed', activationForbidden: true, reconsentRequired: true,
      projectionState: 'opted_out',
    });

    mocks.send.mockClear();
    await requestNewsletterSubscription('user-1', {
      consentVersion: NEWSLETTER_CONSENT_VERSION, locale: 'en',
    });
    const confirmed = await confirmNewsletterToken(extractConfirmationToken());
    expect(confirmed).toMatchObject({ status: 'subscribed', projection: 'projected' });
    expect(mocks.rows.get('users/user-1/newsletter/consent')).toMatchObject({
      state: 'subscribed', activationForbidden: false, reconsentRequired: false,
    });
  });

  it('preserves immutable consent events and updates latest withdrawal across opt-in cycles', async () => {
    await requestNewsletterSubscription('user-1', {
      consentVersion: NEWSLETTER_CONSENT_VERSION, locale: 'en',
    });
    await confirmNewsletterToken(extractConfirmationToken());
    await unsubscribeNewsletter('user-1');
    const firstWithdrawal = new Date('2026-08-01T00:00:00.000Z');
    mocks.rows.set('users/user-1/newsletter/consent', {
      ...mocks.rows.get('users/user-1/newsletter/consent'),
      firstUnsubscribedAt: firstWithdrawal,
      lastUnsubscribedAt: firstWithdrawal,
      unsubscribedAt: firstWithdrawal,
    });
    mocks.send.mockClear();
    await requestNewsletterSubscription('user-1', {
      consentVersion: NEWSLETTER_CONSENT_VERSION, locale: 'en',
    });
    await confirmNewsletterToken(extractConfirmationToken());
    await unsubscribeNewsletter('user-1');

    const consent = mocks.rows.get('users/user-1/newsletter/consent');
    expect(new Date(consent.firstUnsubscribedAt).toISOString()).toBe(firstWithdrawal.toISOString());
    expect(new Date(consent.lastUnsubscribedAt).getTime()).toBeGreaterThan(firstWithdrawal.getTime());
    expect(new Date(consent.unsubscribedAt).getTime()).toBe(new Date(consent.lastUnsubscribedAt).getTime());
    const events = [...mocks.rows.entries()]
      .filter(([path]) => path.startsWith('users/user-1/newsletterEvents/'))
      .map(([, data]) => data);
    expect(events.filter((event) => event.type === 'opt_in_requested')).toHaveLength(2);
    expect(events.filter((event) => event.type === 'opt_in_confirmed')).toHaveLength(2);
    expect(events.filter((event) => event.type === 'withdrawn').length).toBeGreaterThanOrEqual(2);
    expect(JSON.stringify(events).toLowerCase()).not.toContain('learner@example.test');
    const createKeys = mocks.contactCreate.mock.calls.map(([, options]) => options?.idempotencyKey);
    expect(createKeys).toHaveLength(2);
    expect(new Set(createKeys).size).toBe(2);
  });

  it('does not project contacts before explicit confirmation', async () => {
    await requestNewsletterSubscription('user-1', {
      consentVersion: NEWSLETTER_CONSENT_VERSION,
      locale: 'en',
    });
    await expect(projectNewsletterContact('user-1')).rejects.toMatchObject({
      status: 409, message: 'newsletter_not_subscribed',
    });
    expect(mocks.contactCreate).not.toHaveBeenCalled();
    expect(mocks.rows.has(providerMapPath('email-confirm-1'))).toBe(true);
  });

  it('treats an already-removed Resend contact as successful privacy cleanup', async () => {
    mocks.contactRemove.mockResolvedValueOnce({ error: { statusCode: 404, name: 'not_found' } });
    await expect(deleteNewsletterResendContact({ contactId: 'contact-gone' }))
      .resolves.toEqual({ missing: true });
  });

  it('invalidates a prior green census before account contact deletion I/O can fail', async () => {
    mocks.rows.set('newsletterReconcileState/providerCensus', {
      runId: 'a'.repeat(24), complete: true, zeroFailures: true,
      lastZeroFailureCensusRunId: 'a'.repeat(24),
    });
    Object.assign(mocks.provider, {
      exists: true, id: 'contact-delete-fails', email: 'learner@example.test',
      unsubscribed: false, segmentMember: true,
    });
    mocks.contactRemove.mockRejectedValueOnce(new Error('provider unavailable'));

    await expect(deleteNewsletterResendContact({ contactId: 'contact-delete-fails' }))
      .rejects.toThrow('provider unavailable');
    expect(mocks.rows.get('newsletterReconcileState/providerCensus')).toMatchObject({
      complete: false, zeroFailures: false, restartRequired: true,
      lastInvalidationReason: 'newsletter_contact_delete',
    });
  });

  it('atomically latches newsletter delivery when account deletion starts', async () => {
    const hash = newsletterRecipientHash('learner@example.test');
    const contactPath = contactMapPath('contact-account-delete');
    mocks.rows.set('newsletterReconcileState/providerCensus', {
      runId: 'b'.repeat(24), complete: true, zeroFailures: true,
      lastZeroFailureCensusRunId: 'b'.repeat(24),
    });
    mocks.rows.set('users/user-1/newsletter/consent', {
      state: 'subscribed', recipientHash: hash, providerContactId: 'contact-account-delete',
      projectionState: 'projected', projectionGeneration: 'active-generation',
    });
    mocks.rows.set(contactPath, {
      uid: 'user-1', contactId: 'contact-account-delete', recipientHash: hash,
      state: 'active', projectionGeneration: 'active-generation',
    });

    await beginNewsletterAccountDeletion('user-1', {
      jobPatch: { stage: 'provider_cleanup', uid: 'user-1' },
    });

    expect(mocks.rows.get(deletionJobPath('user-1'))).toMatchObject({
      stage: 'provider_cleanup', uid: 'user-1',
    });
    expect(mocks.rows.get('newsletterReconcileState/providerCensus')).toMatchObject({
      complete: false, zeroFailures: false, restartRequired: true,
      lastInvalidationReason: 'newsletter_delivery_withdrawn',
    });
    expect(mocks.rows.get('users/user-1/newsletter/consent')).toMatchObject({
      state: 'unsubscribed', activationForbidden: true, reconsentRequired: true,
      stopReason: 'account_deletion_pending', projectionState: 'pending',
    });
    expect(mocks.rows.get(contactPath)).toMatchObject({
      state: 'deletion_locked', activationForbidden: true, reconsentRequired: true,
    });
    expect(mocks.rows.get('newsletterProjectionQueue/user-1')).toMatchObject({
      desiredState: 'unsubscribed', contactId: 'contact-account-delete', recipientHash: hash,
    });
    expect(mocks.contactUpdate).not.toHaveBeenCalled();
    expect(mocks.contactRemove).not.toHaveBeenCalled();
  });

  it('never lets an old account-deletion job revoke a contact transferred to a new owner', async () => {
    const hash = newsletterRecipientHash('learner@example.test');
    const contactPath = contactMapPath('contact-transferred');
    mocks.rows.set('users/user-a/newsletter/consent', {
      state: 'unsubscribed', recipientHash: hash, providerContactId: 'contact-transferred',
      projectionState: 'opted_out', projectionGeneration: 'old-owner-generation',
    });
    mocks.rows.set('users/user-b/newsletter/consent', {
      state: 'subscribed', recipientHash: hash, providerContactId: 'contact-transferred',
      projectionState: 'projected', projectionGeneration: 'new-owner-generation',
    });
    mocks.rows.set(contactPath, {
      uid: 'user-b', contactId: 'contact-transferred', recipientHash: hash,
      state: 'active', projectionGeneration: 'new-owner-generation',
    });
    Object.assign(mocks.provider, {
      exists: true, id: 'contact-transferred', email: 'learner@example.test',
      unsubscribed: false, segmentMember: true,
    });

    await beginNewsletterAccountDeletion('user-a', {
      jobPatch: { stage: 'provider_cleanup', uid: 'user-a' },
    });
    expect(mocks.rows.has('newsletterProjectionQueue/user-a')).toBe(false);
    expect(mocks.rows.get('users/user-a/newsletter/consent')).toMatchObject({
      providerContactId: null, pendingProviderContactId: null, projectionState: 'opted_out',
    });

    // Also exercise a queue item claimed before the ownership transfer.
    mocks.rows.set('newsletterProjectionQueue/user-a', {
      uid: 'user-a', state: 'pending', desiredState: 'unsubscribed',
      recipientHash: hash, contactId: 'contact-transferred',
      projectionGeneration: 'old-owner-generation', nextAttemptAt: new Date(0),
      leaseUntil: null, attempts: 0,
    });
    const reconciled = await reconcileNewsletterProjections({ now: new Date() });
    expect(reconciled).toMatchObject({ attempted: 1, completed: 1, failed: 0 });
    expect(mocks.contactRemove).not.toHaveBeenCalled();
    expect(mocks.contactUpdate).not.toHaveBeenCalled();
    expect(mocks.rows.get(contactPath)).toMatchObject({
      uid: 'user-b', state: 'active', projectionGeneration: 'new-owner-generation',
    });
    expect(mocks.rows.get('users/user-b/newsletter/consent')).toMatchObject({
      state: 'subscribed', providerContactId: 'contact-transferred',
    });
    expect(mocks.provider.unsubscribed).toBe(false);
    expect(mocks.provider.segmentMember).toBe(true);
  });

  it('blocks a same-recipient DOI until the prior provider withdrawal is proven complete', async () => {
    const hash = newsletterRecipientHash('learner@example.test');
    mocks.rows.set('users/user-1/newsletter/consent', {
      state: 'unsubscribed', recipientHash: hash, providerContactId: 'contact-cleanup-pending',
      projectionState: 'pending', projectionGeneration: 'withdrawal-generation',
    });

    await expect(requestNewsletterSubscription('user-1', {
      consentVersion: NEWSLETTER_CONSENT_VERSION, locale: 'en',
    })).rejects.toMatchObject({
      status: 503, message: 'newsletter_previous_recipient_cleanup_pending',
    });
    expect(mocks.send).not.toHaveBeenCalled();

    mocks.rows.set('users/user-1/newsletter/consent', {
      ...mocks.rows.get('users/user-1/newsletter/consent'), projectionState: 'opted_out',
    });
    Object.assign(mocks.provider, {
      exists: true, id: 'contact-cleanup-pending', email: 'learner@example.test',
      unsubscribed: true, segmentMember: false,
    });
    await expect(requestNewsletterSubscription('user-1', {
      consentVersion: NEWSLETTER_CONSENT_VERSION, locale: 'en',
    })).resolves.toMatchObject({ status: 'pending', confirmation: 'sent' });
    expect(mocks.contactRemove).toHaveBeenCalledWith('contact-cleanup-pending');
    expect(mocks.send).toHaveBeenCalledTimes(1);
  });

  it('fences a signed provider activation while newsletter configuration is disabled', async () => {
    const hash = newsletterRecipientHash('learner@example.test');
    process.env.NEWSLETTER_ENABLED = '0';
    mocks.rows.set('users/user-1/newsletter/consent', {
      state: 'subscribed', recipientHash: hash, providerContactId: 'contact-config-off',
      projectionState: 'projected', projectionGeneration: 'current-generation',
    });
    mocks.rows.set(contactMapPath('contact-config-off'), {
      uid: 'user-1', contactId: 'contact-config-off', recipientHash: hash,
      state: 'active', projectionGeneration: 'current-generation',
    });
    Object.assign(mocks.provider, {
      exists: true, id: 'contact-config-off', email: 'learner@example.test',
      unsubscribed: false, segmentMember: true,
    });

    await expect(applyNewsletterResendWebhook({
      type: 'contact.updated', created_at: new Date().toISOString(),
      data: {
        id: 'contact-config-off', email: 'learner@example.test',
        segment_ids: ['seg_confirmed'], unsubscribed: false,
      },
    }, { eventId: 'evt-config-off-reactivation' })).resolves.toMatchObject({
      state: 'suspended', fenced: true,
    });
    expect(mocks.provider.unsubscribed).toBe(true);
    expect(mocks.provider.segmentMember).toBe(false);
  });

  it('rechecks Auth after provider pagination before accepting a provider activation', async () => {
    const hash = newsletterRecipientHash('learner@example.test');
    mocks.rows.set('users/user-1/newsletter/consent', {
      state: 'subscribed', recipientHash: hash, providerContactId: 'contact-auth-race',
      projectionState: 'projected', projectionGeneration: 'current-generation',
    });
    mocks.rows.set(contactMapPath('contact-auth-race'), {
      uid: 'user-1', contactId: 'contact-auth-race', recipientHash: hash,
      state: 'active', projectionGeneration: 'current-generation',
    });
    Object.assign(mocks.provider, {
      exists: true, id: 'contact-auth-race', email: 'learner@example.test',
      unsubscribed: false, segmentMember: true,
    });
    mocks.authGetUser.mockReset()
      .mockResolvedValueOnce({
        uid: 'user-1', email: 'learner@example.test', emailVerified: true, disabled: false,
      })
      .mockResolvedValueOnce({
        uid: 'user-1', email: 'learner@example.test', emailVerified: true, disabled: true,
      });

    await expect(applyNewsletterResendWebhook({
      type: 'contact.updated', created_at: new Date().toISOString(),
      data: {
        id: 'contact-auth-race', email: 'learner@example.test',
        segment_ids: ['seg_confirmed'], unsubscribed: false,
      },
    }, { eventId: 'evt-auth-pagination-race' })).resolves.toMatchObject({
      state: 'suspended', fenced: true,
    });
    expect(mocks.authGetUser).toHaveBeenCalledTimes(2);
    expect(mocks.provider.unsubscribed).toBe(true);
    expect(mocks.provider.segmentMember).toBe(false);
  });

  it('deprojects an identity-drifted census contact before recording a successful fence', async () => {
    Object.assign(mocks.provider, {
      exists: true, id: 'contact-census-email-drift', email: 'changed@example.test',
      unsubscribed: false, segmentMember: true,
    });
    mocks.contactList.mockResolvedValueOnce({ data: { data: [{
      id: 'contact-census-email-drift', email: 'learner@example.test', unsubscribed: false,
    }], has_more: false } });

    const census = await censusNewsletterProviderSegment();
    expect(census).toMatchObject({
      complete: true, zeroFailures: true, eligible: 0, fenced: 1, failed: 0,
    });
    expect(mocks.contactUpdate).toHaveBeenCalledWith({
      id: 'contact-census-email-drift', unsubscribed: true,
    });
    expect(mocks.provider.unsubscribed).toBe(true);
    expect(mocks.provider.segmentMember).toBe(false);
  });

  it.each(['creating', 'created_inert'])(
    'keeps a bounded %s reservation out of a green census without cancelling its DOI',
    async (state) => {
      const hash = newsletterRecipientHash('learner@example.test');
      mocks.rows.set(`newsletterContactReservations/${hash}`, {
        uid: 'user-1', recipientHash: hash, contactId: 'contact-reserved-census',
        state, updatedAt: new Date(),
      });
      Object.assign(mocks.provider, {
        exists: true, id: 'contact-reserved-census', email: 'learner@example.test',
        unsubscribed: false, segmentMember: true,
      });
      mocks.contactList.mockResolvedValueOnce({ data: { data: [{
        id: 'contact-reserved-census', email: 'learner@example.test', unsubscribed: false,
      }], has_more: false } });

      const census = await censusNewsletterProviderSegment();
      expect(census).toMatchObject({
        complete: true, zeroFailures: false, eligible: 0, fenced: 0, failed: 1,
      });
      expect(mocks.contactUpdate).not.toHaveBeenCalled();
      expect(mocks.segmentRemove).not.toHaveBeenCalled();
    },
  );

  it('deprojects an expired unmapped reservation during the provider census', async () => {
    const hash = newsletterRecipientHash('learner@example.test');
    mocks.rows.set(`newsletterContactReservations/${hash}`, {
      uid: 'user-1', recipientHash: hash, contactId: 'contact-expired-reservation',
      state: 'created_inert', updatedAt: new Date(Date.now() - 10 * 60 * 1000),
    });
    Object.assign(mocks.provider, {
      exists: true, id: 'contact-expired-reservation', email: 'learner@example.test',
      unsubscribed: false, segmentMember: true,
    });
    mocks.contactList.mockResolvedValueOnce({ data: { data: [{
      id: 'contact-expired-reservation', email: 'learner@example.test', unsubscribed: false,
    }], has_more: false } });

    const census = await censusNewsletterProviderSegment();
    expect(census).toMatchObject({
      complete: true, zeroFailures: true, eligible: 0, fenced: 1, failed: 0,
    });
    expect(mocks.provider.unsubscribed).toBe(true);
    expect(mocks.provider.segmentMember).toBe(false);
  });

  it('restarts a paginated census when its feature or segment contract changes', async () => {
    mocks.contactList.mockResolvedValueOnce({ data: { data: [{
      id: 'contact-old-contract', email: 'old-contract@example.test', unsubscribed: false,
    }], has_more: true } });
    const first = await censusNewsletterProviderSegment({ pageSize: 1, maxPages: 1 });
    expect(first).toMatchObject({ complete: false, pages: 1, scanned: 1 });

    process.env.NEWSLETTER_ENABLED = '0';
    mocks.contactList.mockResolvedValueOnce({ data: { data: [], has_more: false } });
    const second = await censusNewsletterProviderSegment({ pageSize: 1, maxPages: 1 });
    expect(second).toMatchObject({ complete: true, pages: 1, scanned: 0, zeroFailures: true });
    expect(mocks.contactList).toHaveBeenNthCalledWith(2, {
      segmentId: 'seg_confirmed', limit: 1,
    });
  });

  it('never records a green census while a subscribed projection queue is pending', async () => {
    const hash = newsletterRecipientHash('learner@example.test');
    mocks.rows.set('newsletterProjectionQueue/user-1', {
      uid: 'user-1', state: 'pending', desiredState: 'subscribed',
      recipientHash: hash, nextAttemptAt: new Date(0), leaseUntil: null,
    });
    mocks.contactList.mockResolvedValueOnce({ data: { data: [], has_more: false } });

    const blocked = await censusNewsletterProviderSegment();
    expect(blocked).toMatchObject({
      complete: true, zeroFailures: false, activationPending: true,
    });
    expect(mocks.rows.get('newsletterReconcileState/providerCensus')).toMatchObject({
      complete: true, zeroFailures: false, activationPending: true,
    });

    mocks.rows.delete('newsletterProjectionQueue/user-1');
    mocks.contactList.mockResolvedValueOnce({ data: { data: [], has_more: false } });
    await expect(censusNewsletterProviderSegment()).resolves.toMatchObject({
      complete: true, zeroFailures: true,
    });
  });

  it('treats a provider contact that is still projecting as a census retry, not eligible', async () => {
    const hash = newsletterRecipientHash('learner@example.test');
    mocks.rows.set('users/user-1/newsletter/consent', {
      state: 'subscribed', recipientHash: hash, pendingProviderContactId: 'contact-projecting',
      projectionState: 'applying', projectionGeneration: 'projecting-generation',
    });
    mocks.rows.set(contactMapPath('contact-projecting'), {
      uid: 'user-1', contactId: 'contact-projecting', recipientHash: hash,
      state: 'projecting', projectionGeneration: 'projecting-generation',
      selfProjectionStartedAt: new Date(), selfProjectionGuardUntil: new Date(Date.now() + 60_000),
    });
    Object.assign(mocks.provider, {
      exists: true, id: 'contact-projecting', email: 'learner@example.test',
      unsubscribed: true, segmentMember: true,
    });
    mocks.contactList.mockResolvedValueOnce({ data: { data: [{
      id: 'contact-projecting', email: 'learner@example.test', unsubscribed: true,
    }], has_more: false } });

    const census = await censusNewsletterProviderSegment();
    expect(census).toMatchObject({
      complete: true, zeroFailures: false, eligible: 0, fenced: 0, failed: 1,
    });
    expect(mocks.contactUpdate).not.toHaveBeenCalled();
    expect(mocks.segmentRemove).not.toHaveBeenCalled();
  });

  it('keeps account deletion locked when an older deprojection settles and blocks transfer', async () => {
    const hash = newsletterRecipientHash('learner@example.test');
    const contactPath = contactMapPath('contact-delete-race');
    mocks.rows.set('users/user-a/newsletter/consent', {
      state: 'subscribed', recipientHash: hash, providerContactId: 'contact-delete-race',
      projectionState: 'projected', projectionGeneration: 'owner-a-generation',
    });
    mocks.rows.set(contactPath, {
      uid: 'user-a', contactId: 'contact-delete-race', recipientHash: hash,
      state: 'active', projectionGeneration: 'owner-a-generation',
    });
    Object.assign(mocks.provider, {
      exists: true, id: 'contact-delete-race', email: 'learner@example.test',
      unsubscribed: false, segmentMember: true,
    });
    mocks.authGetUser.mockResolvedValue({
      uid: 'user-a', email: 'learner@example.test', emailVerified: true, disabled: true,
    });
    let releaseUpdate;
    let updateStarted;
    const updateGate = new Promise((resolve) => { releaseUpdate = resolve; });
    const started = new Promise((resolve) => { updateStarted = resolve; });
    mocks.contactUpdate.mockImplementationOnce(async ({ unsubscribed }) => {
      updateStarted();
      await updateGate;
      mocks.provider.unsubscribed = unsubscribed;
      return { data: { id: 'contact-delete-race' } };
    });

    const oldDeprojection = applyNewsletterResendWebhook({
      type: 'contact.updated', created_at: new Date().toISOString(),
      data: {
        id: 'contact-delete-race', email: 'learner@example.test',
        segment_ids: ['seg_confirmed'], unsubscribed: false,
      },
    }, { eventId: 'evt-delete-settlement-race' });
    await started;
    await beginNewsletterAccountDeletion('user-a', {
      jobPatch: { stage: 'provider_cleanup', uid: 'user-a' },
    });
    releaseUpdate();
    await expect(oldDeprojection).rejects.toMatchObject({
      status: 503, message: 'newsletter_contact_deprojection_settlement_conflict',
    });
    expect(mocks.rows.get(contactPath)).toMatchObject({
      uid: 'user-a', state: 'deletion_locked', activationForbidden: true,
    });

    mocks.rows.set('users/user-b/newsletter/consent', {
      state: 'subscribed', recipientHash: hash, projectionState: 'pending',
    });
    mocks.authGetUser.mockResolvedValue({
      uid: 'user-b', email: 'learner@example.test', emailVerified: true, disabled: false,
    });
    await expect(projectNewsletterContact('user-b')).rejects.toMatchObject({
      status: 503, message: 'newsletter_contact_mapping_conflict',
    });
    expect(mocks.contactUpdate.mock.calls.some(([payload]) => payload?.unsubscribed === false)).toBe(false);
  });

  it('locks an unmapped queued contact across provider I/O before allowing owner transfer', async () => {
    const hash = newsletterRecipientHash('learner@example.test');
    const contactPath = contactMapPath('contact-unmapped-race');
    mocks.rows.set('users/user-a/newsletter/consent', {
      state: 'unsubscribed', recipientHash: hash, providerContactId: 'contact-unmapped-race',
      projectionState: 'pending', projectionGeneration: 'withdrawal-generation',
    });
    mocks.rows.set('newsletterProjectionQueue/user-a', {
      uid: 'user-a', state: 'pending', desiredState: 'unsubscribed',
      recipientHash: hash, contactId: 'contact-unmapped-race',
      projectionGeneration: 'withdrawal-generation', nextAttemptAt: new Date(0),
      leaseUntil: null, attempts: 0,
    });
    Object.assign(mocks.provider, {
      exists: true, id: 'contact-unmapped-race', email: 'learner@example.test',
      unsubscribed: false, segmentMember: true,
    });
    let releaseUpdate;
    let updateStarted;
    const updateGate = new Promise((resolve) => { releaseUpdate = resolve; });
    const started = new Promise((resolve) => { updateStarted = resolve; });
    mocks.contactUpdate.mockImplementationOnce(async ({ unsubscribed }) => {
      updateStarted();
      await updateGate;
      mocks.provider.unsubscribed = unsubscribed;
      return { data: { id: 'contact-unmapped-race' } };
    });

    const reconciliation = reconcileNewsletterProjections({ now: new Date() });
    await started;
    expect(mocks.rows.get(contactPath)).toMatchObject({
      uid: 'user-a', state: 'deprojecting', activationForbidden: true,
    });
    mocks.rows.set('users/user-b/newsletter/consent', {
      state: 'subscribed', recipientHash: hash, projectionState: 'pending',
    });
    mocks.authGetUser.mockResolvedValue({
      uid: 'user-b', email: 'learner@example.test', emailVerified: true, disabled: false,
    });
    await expect(projectNewsletterContact('user-b')).rejects.toMatchObject({
      status: 503, message: 'newsletter_contact_mapping_conflict',
    });
    releaseUpdate();
    await expect(reconciliation).resolves.toMatchObject({ attempted: 1, completed: 1, failed: 0 });
    expect(mocks.rows.get(contactPath)).toMatchObject({ uid: 'user-a', state: 'opted_out' });

    await expect(projectNewsletterContact('user-b')).rejects.toMatchObject({
      status: 409, message: 'newsletter_reconsent_required',
    });
    expect(mocks.rows.get(contactPath)).toMatchObject({ uid: 'user-b', state: 'deleted' });
    expect(mocks.contactUpdate.mock.calls.some(([payload]) => payload?.unsubscribed === false)).toBe(false);
  });

  it('never uses a changed Auth email as fallback for an older hash withdrawal', async () => {
    const oldHash = newsletterRecipientHash('old@example.test');
    mocks.rows.set('users/user-1/newsletter/consent', {
      state: 'subscribed', recipientHash: oldHash, projectionState: 'projected',
    });
    mocks.authGetUser.mockResolvedValue({
      uid: 'user-1', email: 'new@example.test', emailVerified: true, disabled: false,
    });

    await expect(unsubscribeNewsletter('user-1')).resolves.toMatchObject({
      status: 'unsubscribed', projection: 'pending',
    });
    expect(mocks.contactUpdate).not.toHaveBeenCalled();

    const reconciled = await reconcileNewsletterProjections({ now: new Date() });
    expect(reconciled).toMatchObject({ attempted: 1, completed: 0, failed: 1 });
    expect(mocks.contactUpdate).not.toHaveBeenCalled();
    expect(mocks.rows.get('newsletterProjectionQueue/user-1')).toMatchObject({
      state: 'pending', desiredState: 'unsubscribed', attempts: 1,
    });
  });
});
