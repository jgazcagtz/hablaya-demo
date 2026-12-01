import { createHash, createHmac } from 'node:crypto';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => {
  const rows = new Map();
  const send = vi.fn();
  const authGetUser = vi.fn();
  const suppressed = vi.fn();
  let collectionGetHook = null;

  const snapshot = (path) => ({
    exists: rows.has(path),
    data: () => rows.get(path),
    id: path.split('/').at(-1),
    path,
  });
  const write = (path, value, options = {}) => {
    rows.set(path, options?.merge ? { ...(rows.get(path) || {}), ...value } : { ...value });
  };
  const doc = (path) => ({
    path,
    get: async () => snapshot(path),
    set: async (value, options) => write(path, value, options),
    delete: async () => rows.delete(path),
  });
  const database = {
    doc,
    async runTransaction(callback) {
      return callback({
        get: async (ref) => snapshot(ref.path),
        set: (ref, value, options) => write(ref.path, value, options),
        delete: (ref) => rows.delete(ref.path),
      });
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
          if (collectionGetHook) await collectionGetHook({ name, filters, docs });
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
    suppressed,
    database,
    setCollectionGetHook(value) { collectionGetHook = value; },
    reset() {
      rows.clear();
      send.mockReset();
      authGetUser.mockReset();
      suppressed.mockReset();
      collectionGetHook = null;
    },
  };
});

vi.mock('../lib/firebase-admin.js', () => ({
  db: () => mocks.database,
  adminAuth: () => ({ getUser: mocks.authGetUser }),
}));

vi.mock('../lib/email-suppression.js', () => ({
  isEmailRecipientSuppressed: mocks.suppressed,
}));

vi.mock('resend', () => ({
  Resend: class {
    constructor() {
      this.emails = { send: mocks.send };
    }
  },
}));

import {
  __learningReminderTest,
  applyLearningReminderResendWebhook,
  claimLearningReminderPrompt,
  deliverLearningReminder,
  dispatchDueLearningReminders,
  dismissLearningReminderPrompt,
  inspectLearningReminderUnsubscribeToken,
  LEARNING_REMINDER_CONSENT_VERSION,
  neverAskLearningReminder,
  renderLearningReminderEmail,
  startLearningReminders,
  stopLearningReminders,
  unsubscribeLearningReminderToken,
  updateLearningReminders,
} from '../lib/learning-reminders.js';

const uid = 'learner-1';
const preferencePath = `users/${uid}/retention/learningReminders`;
const schedulePath = `learningReminderSchedules/${uid}`;
const readyInput = (overrides = {}) => ({
  consent: true,
  consentVersion: LEARNING_REMINDER_CONSENT_VERSION,
  requestId: 'request_12345678',
  frequency: 'smart',
  timezone: 'America/Mexico_City',
  preferredHour: 18,
  preferredWeekday: 1,
  locale: 'en',
  targetLanguage: 'es',
  ...overrides,
});

function tokenFor(programId, secret = process.env.LEARNING_REMINDERS_TOKEN_SECRET) {
  const opaque = createHmac('sha256', secret)
    .update(`learning-unsubscribe:${uid}:${programId}`, 'utf8')
    .digest('base64url')
    .slice(0, 43);
  const mac = createHmac('sha256', secret)
    .update(`learning-unsubscribe:wrapper:${opaque}`, 'utf8')
    .digest('base64url')
    .slice(0, 22);
  return `${opaque}.${mac}`;
}

function providerPath(providerId) {
  return `learningReminderProviderDeliveries/${createHash('sha256').update(providerId).digest('hex')}`;
}

beforeEach(() => {
  vi.useRealTimers();
  mocks.reset();
  process.env.LEARNING_REMINDERS_ENABLED = '1';
  process.env.LEARNING_REMINDERS_PROMPT_ENABLED = '1';
  process.env.LEARNING_REMINDERS_TOKEN_SECRET = 'learning-reminder-secret-with-32-characters';
  delete process.env.LEARNING_REMINDERS_TOKEN_SECRET_PREVIOUS;
  process.env.RESEND_API_KEY = 're_test';
  process.env.RESEND_WEBHOOK_SECRET = 'whsec_test';
  process.env.CRON_SECRET = 'cron_test';
  process.env.RESEND_LEARNING_REMINDERS_FROM = 'HablaYa <learning@updates.hablaya.cloud>';
  process.env.PUBLIC_SITE_URL = 'https://hablaya.cloud';
  process.env.EMAIL_POSTAL_ADDRESS = '123 Test Street, Test City 00000';
  mocks.authGetUser.mockResolvedValue({
    email: 'learner@example.test',
    emailVerified: true,
    disabled: false,
  });
  mocks.suppressed.mockResolvedValue(false);
  mocks.send.mockResolvedValue({ data: { id: 'provider-1' } });
});

describe('Smart Learning Reminder consent and prompt lifecycle', () => {
  it('allows at most one prompt per 24h and snoozes seven days on the third dismissal', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-08-27T12:00:00.000Z'));
    for (let index = 1; index <= 3; index += 1) {
      const claim = await claimLearningReminderPrompt(uid, { valueMoment: 'activity_completed' });
      expect(claim.show).toBe(true);
      const dismissed = await dismissLearningReminderPrompt(uid, { promptId: claim.promptId });
      expect(dismissed.dismissCount).toBe(index);
      const delta = new Date(dismissed.nextPromptAt).getTime() - Date.now();
      expect(delta).toBe(index === 3 ? 7 * 86400000 : 86400000);
      if (index < 3) vi.advanceTimersByTime(86400000 + 1000);
    }
    const immediate = await claimLearningReminderPrompt(uid, { valueMoment: 'mission_completed' });
    expect(immediate).toMatchObject({ show: false, reason: 'cooldown' });
  });

  it('persists Never ask again independently of newsletter or challenge consent', async () => {
    mocks.rows.set(`users/${uid}/newsletter/subscription`, { state: 'confirmed' });
    mocks.rows.set(`users/${uid}/retention/email`, { state: 'active' });
    const status = await neverAskLearningReminder(uid);
    expect(status).toMatchObject({ neverAsk: true });
    expect(mocks.rows.get(preferencePath)).toMatchObject({ neverAsk: true });
    expect(mocks.rows.get(`users/${uid}/newsletter/subscription`)).toEqual({ state: 'confirmed' });
    expect(mocks.rows.get(`users/${uid}/retention/email`)).toEqual({ state: 'active' });
  });

  it('requires fresh explicit program consent and creates only the new schedule/token program', async () => {
    await expect(startLearningReminders(uid, readyInput({ consent: false })))
      .rejects.toMatchObject({ message: 'learning_reminder_consent_required', status: 400 });
    await expect(startLearningReminders(uid, readyInput({ consentVersion: '2026-08-21' })))
      .rejects.toMatchObject({ message: 'learning_reminder_consent_version_required', status: 400 });

    const started = await startLearningReminders(uid, readyInput());
    expect(started).toMatchObject({ state: 'active', frequency: 'smart', maxPerWeek: 2 });
    expect(mocks.rows.get(preferencePath)).toMatchObject({
      program: 'learning_reminders',
      consentVersion: LEARNING_REMINDER_CONSENT_VERSION,
      consentSource: 'settings',
      state: 'active',
    });
    expect(mocks.rows.get(schedulePath)).toMatchObject({ uid, state: 'active' });
    expect([...mocks.rows.keys()].some((path) => path.startsWith('learningReminderUnsubscribeTokens/'))).toBe(true);
    expect(mocks.rows.has(`retentionEmailQueue/${uid}`)).toBe(false);
  });

  it('fails closed before consent persistence for unverified or globally suppressed recipients', async () => {
    mocks.authGetUser.mockResolvedValueOnce({ email: 'learner@example.test', emailVerified: false });
    await expect(startLearningReminders(uid, readyInput()))
      .rejects.toMatchObject({ message: 'verified_email_required', status: 403 });
    expect(mocks.rows.has(preferencePath)).toBe(false);

    mocks.suppressed.mockResolvedValueOnce(true);
    await expect(startLearningReminders(uid, readyInput()))
      .rejects.toMatchObject({ message: 'learning_reminder_recipient_suppressed', status: 409 });
    expect(mocks.rows.has(preferencePath)).toBe(false);
  });

  it('keeps Pause reversible while Stop withdraws consent and requires a fresh Start', async () => {
    await startLearningReminders(uid, readyInput());
    expect(await updateLearningReminders(uid, { paused: true })).toMatchObject({
      state: 'paused', pauseReason: 'user_pause',
    });
    expect(mocks.rows.has(schedulePath)).toBe(false);
    expect(await updateLearningReminders(uid, { paused: false })).toMatchObject({ state: 'active' });
    expect(mocks.rows.has(schedulePath)).toBe(true);

    expect(await stopLearningReminders(uid)).toMatchObject({ state: 'stopped', neverAsk: true });
    expect(mocks.rows.has(schedulePath)).toBe(false);
    await expect(updateLearningReminders(uid, { paused: false }))
      .rejects.toMatchObject({ message: 'fresh_learning_reminder_consent_required', status: 409 });
  });

  it('durably limits fresh consent-program starts to three per UTC day', async () => {
    for (let index = 0; index < 3; index += 1) {
      await startLearningReminders(uid, readyInput({ requestId: `request_${index}_12345678` }));
      await stopLearningReminders(uid);
    }
    await expect(startLearningReminders(uid, readyInput({ requestId: 'request_4_12345678' })))
      .rejects.toMatchObject({ message: 'learning_reminder_start_rate_limited', status: 429 });
    expect(mocks.rows.get(preferencePath).startCount).toBe(3);
  });
});

describe('Smart Learning Reminder delivery safety', () => {
  async function seedDueReview({ unansweredSendCount = 0, ageDays = 0 } = {}) {
    await startLearningReminders(uid, readyInput());
    const old = new Date(Date.now() - ageDays * 86400000);
    mocks.rows.set(`users/${uid}`, { targetLanguage: 'es' });
    mocks.rows.set(`users/${uid}/languageTracks/es/vocab/word-1`, {
      archived: false,
      nextDueAt: new Date(Date.now() - 1000),
    });
    for (const path of [preferencePath, schedulePath]) {
      mocks.rows.set(path, {
        ...mocks.rows.get(path),
        startedAt: old,
        nextSendAt: new Date(Date.now() - 1000),
        unansweredSendCount,
      });
    }
  }

  it('revalidates the same eligible reason immediately before a mocked provider send', async () => {
    await seedDueReview();
    const result = await deliverLearningReminder(uid);
    expect(result).toMatchObject({ state: 'sent', advanced: true });
    expect(mocks.send).toHaveBeenCalledTimes(1);
    const [payload, options] = mocks.send.mock.calls[0];
    expect(payload.subject).toBe('A quick review is ready in HablaYa');
    expect(payload.text).not.toContain('word-1');
    expect(payload.html).not.toContain('word-1');
    expect(payload.headers['List-Unsubscribe-Post']).toBe('List-Unsubscribe=One-Click');
    expect(payload.tags).toEqual(expect.arrayContaining([
      { name: 'campaign', value: 'learning-reminders' },
      { name: 'reason', value: 'due_review' },
    ]));
    expect(options.idempotencyKey).toMatch(/^learning-reminder-/);
    expect(mocks.authGetUser).toHaveBeenCalledTimes(3); // start + two send-side checks
    expect(mocks.suppressed).toHaveBeenCalledTimes(3);
  });

  it('pauses and requires fresh consent when the verified account email changes', async () => {
    await seedDueReview();
    mocks.authGetUser.mockResolvedValue({
      email: 'changed-address@example.test', emailVerified: true, disabled: false,
    });

    const result = await deliverLearningReminder(uid);

    expect(result).toEqual({ state: 'paused_auto', reason: 'recipient_changed' });
    expect(mocks.send).not.toHaveBeenCalled();
    expect(mocks.rows.has(schedulePath)).toBe(false);
    expect(mocks.rows.get(preferencePath)).toMatchObject({
      state: 'paused_auto', pauseReason: 'recipient_changed', nextSendAt: null,
    });
  });

  it.each([
    ['disabled account', { email: 'learner@example.test', emailVerified: true, disabled: true }, false, 'account_disabled'],
    ['unverified email', { email: 'learner@example.test', emailVerified: false, disabled: false }, false, 'email_unverified'],
    ['suppressed recipient', { email: 'learner@example.test', emailVerified: true, disabled: false }, true, 'recipient_suppressed'],
  ])('pauses an ineligible schedule for a %s instead of retrying forever', async (_label, authUser, suppressed, reason) => {
    await seedDueReview();
    mocks.authGetUser.mockResolvedValue(authUser);
    mocks.suppressed.mockResolvedValue(suppressed);

    const result = await deliverLearningReminder(uid);

    expect(result).toEqual({ state: 'paused_auto', reason });
    expect(mocks.send).not.toHaveBeenCalled();
    expect(mocks.rows.has(schedulePath)).toBe(false);
    expect(mocks.rows.get(preferencePath)).toMatchObject({
      state: 'paused_auto', pauseReason: reason, nextSendAt: null,
    });
  });

  it('uses privacy-safe reason-specific deep links in reminder CTAs', async () => {
    await seedDueReview();
    const token = 'privacy-safe-test-token';
    const expected = {
      due_review: 'https://hablaya.cloud/app.html?lr_reason=due_review#vocab',
      resumable_mission: 'https://hablaya.cloud/app.html?lr_reason=resumable_mission#practice?scenario=missions',
      weekly_plan: 'https://hablaya.cloud/app.html?lr_reason=weekly_plan#today',
    };
    for (const [reason, actionUrl] of Object.entries(expected)) {
      const email = renderLearningReminderEmail({ reason, locale: 'en', unsubscribeToken: token });
      expect(email.actionUrl).toBe(actionUrl);
      expect(email.actionUrl).not.toContain(uid);
      expect(email.actionUrl).not.toContain('word-1');
    }
  });

  it('cancels a claimed send when the due review disappears during revalidation', async () => {
    await seedDueReview();
    let dueReads = 0;
    mocks.setCollectionGetHook(async ({ name }) => {
      if (!name.endsWith('/vocab')) return;
      dueReads += 1;
      if (dueReads === 1) mocks.rows.delete(`users/${uid}/languageTracks/es/vocab/word-1`);
    });
    const result = await deliverLearningReminder(uid);
    expect(result).toEqual({ state: 'revalidated_out' });
    expect(mocks.send).not.toHaveBeenCalled();
    const delivery = [...mocks.rows.entries()].find(([path]) => path.startsWith('learningReminderDeliveries/'))?.[1];
    expect(delivery).toMatchObject({ state: 'skipped', skipReason: 'candidate_changed' });
  });

  it('auto-pauses immediately after the third email without a learner completion', async () => {
    await seedDueReview({ unansweredSendCount: 2 });
    const result = await deliverLearningReminder(uid);
    expect(result).toMatchObject({ state: 'sent', paused: true, pauseReason: 'three_unanswered' });
    expect(mocks.rows.get(preferencePath)).toMatchObject({
      state: 'paused_auto', unansweredSendCount: 3, nextSendAt: null,
    });
    expect(mocks.rows.has(schedulePath)).toBe(false);
  });

  it('auto-pauses at 30 days before calling the provider', async () => {
    await seedDueReview({ ageDays: 31 });
    mocks.rows.delete(`users/${uid}/languageTracks/es/vocab/word-1`);
    const result = await deliverLearningReminder(uid);
    expect(result).toMatchObject({ state: 'paused_auto', reason: 'thirty_day_limit' });
    expect(mocks.send).not.toHaveBeenCalled();
    expect(mocks.rows.get(preferencePath)).toMatchObject({
      state: 'paused_auto', pauseReason: 'thirty_day_limit',
    });
  });

  it('pauses rather than retrying an ambiguous provider outcome', async () => {
    await seedDueReview();
    mocks.send.mockRejectedValueOnce(Object.assign(new Error('socket reset'), { name: 'FetchError' }));
    await expect(deliverLearningReminder(uid)).rejects.toMatchObject({
      message: 'learning_reminder_provider_error',
      deliveryState: 'paused_auto',
    });
    expect(mocks.rows.get(preferencePath)).toMatchObject({
      state: 'paused_auto', pauseReason: 'provider_uncertain',
    });
    expect(mocks.rows.has(schedulePath)).toBe(false);
  });

  it('never replays an unresolved provider call after the provider idempotency window', async () => {
    await seedDueReview();
    const schedule = mocks.rows.get(schedulePath);
    const candidate = {
      reason: 'due_review',
      bucket: new Date().toISOString().slice(0, 10),
    };
    const key = __learningReminderTest.deliveryKey(uid, schedule.programId, candidate);
    mocks.rows.set(`learningReminderDeliveries/${key}`, {
      uid,
      programId: schedule.programId,
      reason: candidate.reason,
      bucket: candidate.bucket,
      state: 'sending',
      createdAt: new Date(Date.now() - 24 * 60 * 60 * 1000),
      leaseUntil: new Date(Date.now() - 1000),
      providerIdempotencyKey: 'learning-reminder-stable-key',
    });
    const result = await deliverLearningReminder(uid);
    expect(result).toMatchObject({ state: 'paused_auto', reason: 'provider_uncertain' });
    expect(mocks.send).not.toHaveBeenCalled();
    expect(mocks.rows.get(`learningReminderDeliveries/${key}`)).toMatchObject({
      state: 'uncertain', failureCode: 'idempotency_window_expired',
    });
  });

  it('keeps the shared cron inert while its independent feature flag is off', async () => {
    process.env.LEARNING_REMINDERS_ENABLED = '0';
    await expect(dispatchDueLearningReminders()).resolves.toEqual({
      enabled: false, attempted: 0, sent: 0, skipped: 0, failed: 0,
    });
    expect(mocks.send).not.toHaveBeenCalled();
  });

  it('dispatches only due active schedules through the same revalidated send path', async () => {
    const queriedCollections = [];
    mocks.setCollectionGetHook(({ name }) => { queriedCollections.push(name); });
    await seedDueReview();
    await expect(dispatchDueLearningReminders()).resolves.toMatchObject({
      enabled: true, attempted: 1, sent: 1, skipped: 0, failed: 0,
    });
    expect(mocks.send).toHaveBeenCalledTimes(1);
    expect(queriedCollections).toContain('learningReminderSchedules');
    expect(queriedCollections).not.toContain('learningReminderUnsubscribeTokens');
  });
});

describe('Smart Learning Reminder unsubscribe and provider webhook', () => {
  it('accepts the immediately previous signing secret during the 45-day rotation window', async () => {
    await startLearningReminders(uid, readyInput());
    const programId = mocks.rows.get(preferencePath).programId;
    const previous = process.env.LEARNING_REMINDERS_TOKEN_SECRET;
    const token = tokenFor(programId, previous);
    process.env.LEARNING_REMINDERS_TOKEN_SECRET_PREVIOUS = previous;
    process.env.LEARNING_REMINDERS_TOKEN_SECRET = 'rotated-learning-reminder-secret-32-chars';
    expect(inspectLearningReminderUnsubscribeToken(token)).toBe(token);
    expect(await unsubscribeLearningReminderToken(token)).toEqual({ state: 'unsubscribed' });
    expect(mocks.rows.get(preferencePath)).toMatchObject({ state: 'unsubscribed', neverAsk: true });
    expect(mocks.rows.has(schedulePath)).toBe(false);
  });

  it('maps signed provider suppressions to the reminder program and stops its schedule', async () => {
    await startLearningReminders(uid, readyInput());
    const key = 'k'.repeat(40);
    mocks.rows.set(`learningReminderDeliveries/${key}`, {
      uid,
      programId: mocks.rows.get(preferencePath).programId,
      state: 'sent',
      recipientHash: 'recipient-hash',
    });
    mocks.rows.set(providerPath('provider-1'), { deliveryKey: key, uid });
    const outcome = await applyLearningReminderResendWebhook({
      type: 'email.complained',
      created_at: '2026-08-27T12:00:00.000Z',
      data: { email_id: 'provider-1' },
    }, { eventId: 'evt-1' });
    expect(outcome).toEqual({ ignored: false, state: 'suppressed' });
    expect(mocks.rows.get(preferencePath)).toMatchObject({
      state: 'suppressed', stopReason: 'email.complained', neverAsk: true,
    });
    expect(mocks.rows.has(schedulePath)).toBe(false);
  });

  it('does not let a delayed old-address webhook stop a newly consented different recipient', async () => {
    await startLearningReminders(uid, readyInput());
    const oldProgramId = mocks.rows.get(preferencePath).programId;
    const oldRecipientHash = mocks.rows.get(preferencePath).recipientHash;
    const key = 'o'.repeat(40);
    mocks.rows.set(`learningReminderDeliveries/${key}`, {
      uid,
      programId: oldProgramId,
      recipientHash: oldRecipientHash,
      state: 'sent',
    });
    mocks.rows.set(providerPath('provider-old'), { deliveryKey: key, uid });
    await stopLearningReminders(uid);
    mocks.authGetUser.mockResolvedValue({
      email: 'new-address@example.test', emailVerified: true, disabled: false,
    });
    await startLearningReminders(uid, readyInput({ requestId: 'new_address_request_123' }));
    const newProgramId = mocks.rows.get(preferencePath).programId;

    await applyLearningReminderResendWebhook({
      type: 'email.bounced',
      created_at: '2026-08-27T12:00:00.000Z',
      data: { email_id: 'provider-old' },
    }, { eventId: 'evt-old' });

    expect(mocks.rows.get(preferencePath)).toMatchObject({
      state: 'active', programId: newProgramId,
    });
    expect(mocks.rows.get(schedulePath)).toMatchObject({ state: 'active', programId: newProgramId });
  });
});
