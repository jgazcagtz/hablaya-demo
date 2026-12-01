import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  api: vi.fn(),
  user: null,
}));

vi.mock('../app/api.js', () => ({ api: mocks.api }));
vi.mock('../app/auth.js', () => ({ currentUser: () => mocks.user }));
vi.mock('../app/components/modal.js', () => ({ openModal: vi.fn() }));
vi.mock('../app/components/toast.js', () => ({ showToast: vi.fn() }));
vi.mock('/i18n/index.js', () => ({
  getLang: () => 'en',
  t: () => undefined,
}));

const {
  LEARNING_REMINDER_CONSENT_VERSION,
  LEARNING_REMINDER_ENDPOINT,
  LEARNING_REMINDER_MAX_HOUR,
  LEARNING_REMINDER_MIN_HOUR,
  LEARNING_REMINDER_MIN_PROMPT_INTERVAL_MS,
  isLearningReminderPromptLocallyEligible,
  isLearningReminderValueMoment,
  learningReminderAction,
  learningReminderActionConfirmed,
  learningReminderDismissBackoffMs,
  learningReminderFeatureFlags,
  normalizeLearningReminderStatus,
  offerLearningReminderAfterValueMoment,
  readLearningReminderPromptState,
  requestLearningReminderStatus,
  startLearningReminders,
  updateLearningReminders,
} = await import('../app/lib/learningReminders.js');
const {
  learningReminderPromptStorageKey,
  legacyLearningReminderPromptStorageKey,
} = await import('../app/lib/sessionCleanup.js');

const read = (path) => readFileSync(path, 'utf8');
const locales = ['ar', 'de', 'en', 'es', 'fr', 'hi', 'id', 'it', 'ja', 'ko', 'nl', 'pl', 'pt', 'ru', 'tr', 'zh'];

function memoryStorage(initialValue = null) {
  let value = initialValue;
  return {
    getItem: vi.fn(() => value),
    setItem: vi.fn((_key, next) => { value = next; }),
  };
}

function keyedMemoryStorage(entries = {}) {
  const values = new Map(Object.entries(entries));
  return {
    getItem: vi.fn((key) => values.get(key) ?? null),
    setItem: vi.fn((key, value) => { values.set(key, String(value)); }),
    removeItem: vi.fn((key) => { values.delete(key); }),
  };
}

describe('Smart Learning Reminder coordinator', () => {
  beforeEach(() => {
    mocks.api.mockReset();
    mocks.user = { uid: 'learner-1', emailVerified: true };
  });

  afterEach(() => {
    delete globalThis.window;
  });

  it('fails closed unless both public feature flags are literal true', () => {
    expect(learningReminderFeatureFlags()).toEqual({ enabled: false, promptEnabled: false });
    expect(learningReminderFeatureFlags({ learningReminders: { enabled: true } }))
      .toEqual({ enabled: true, promptEnabled: false });
    expect(learningReminderFeatureFlags({ learningReminders: { enabled: 'true', promptEnabled: true } }))
      .toEqual({ enabled: false, promptEnabled: false });
    expect(learningReminderFeatureFlags({ learningReminders: { enabled: true, promptEnabled: true } }))
      .toEqual({ enabled: true, promptEnabled: true });
  });

  it('accepts only durable, allow-listed value moments and never claims on disabled or invalid calls', async () => {
    for (const moment of ['activity_completed', 'mission_completed', 'weekly_plan_ready']) {
      expect(isLearningReminderValueMoment(moment)).toBe(true);
    }
    for (const moment of ['', 'page_loaded', 'route_opened', 'activity_started']) {
      expect(isLearningReminderValueMoment(moment)).toBe(false);
    }

    globalThis.window = { __habla: { config: { learningReminders: { enabled: true, promptEnabled: false } } } };
    await expect(offerLearningReminderAfterValueMoment({ valueMoment: 'activity_completed' }))
      .resolves.toEqual({ shown: false, reason: 'feature_disabled' });
    await expect(offerLearningReminderAfterValueMoment({ valueMoment: 'page_loaded' }))
      .resolves.toEqual({ shown: false, reason: 'invalid_value_moment' });
    expect(mocks.api).not.toHaveBeenCalled();
  });

  it('enforces a full local 24-hour floor and the required dismissal backoff', () => {
    const now = Date.UTC(2026, 7, 27, 18);
    expect(isLearningReminderPromptLocallyEligible('learner-1', {
      now,
      storage: memoryStorage(JSON.stringify({ lastShownAt: now - LEARNING_REMINDER_MIN_PROMPT_INTERVAL_MS + 1 })),
    })).toBe(false);
    expect(isLearningReminderPromptLocallyEligible('learner-1', {
      now,
      storage: memoryStorage(JSON.stringify({ lastShownAt: now - LEARNING_REMINDER_MIN_PROMPT_INTERVAL_MS })),
    })).toBe(true);
    expect(isLearningReminderPromptLocallyEligible('learner-1', {
      now,
      storage: memoryStorage(JSON.stringify({ nextEligibleAt: now + 1 })),
    })).toBe(false);
    expect(isLearningReminderPromptLocallyEligible('learner-1', {
      now,
      storage: memoryStorage(JSON.stringify({ neverAsk: true })),
    })).toBe(false);

    expect(learningReminderDismissBackoffMs(1)).toBe(LEARNING_REMINDER_MIN_PROMPT_INTERVAL_MS);
    expect(learningReminderDismissBackoffMs(2)).toBe(LEARNING_REMINDER_MIN_PROMPT_INTERVAL_MS);
    expect(learningReminderDismissBackoffMs(3)).toBe(7 * LEARNING_REMINDER_MIN_PROMPT_INTERVAL_MS);
    expect(learningReminderDismissBackoffMs(20)).toBe(7 * LEARNING_REMINDER_MIN_PROMPT_INTERVAL_MS);
  });

  it('uses opaque account scopes, preserves shared-browser isolation, and migrates the current legacy cooldown', () => {
    const now = Date.UTC(2026, 7, 27, 18);
    const uidA = 'learner-a@example.test';
    const uidB = 'learner-b@example.test';
    const keyA = learningReminderPromptStorageKey(uidA);
    const keyB = learningReminderPromptStorageKey(uidB);
    const legacyA = legacyLearningReminderPromptStorageKey(uidA);
    const storage = keyedMemoryStorage({
      [legacyA]: JSON.stringify({
        lastShownAt: now - 1,
        dismissCount: 2,
        neverAsk: false,
      }),
    });

    expect(keyA).not.toBe(keyB);
    expect(keyA).not.toContain(uidA);
    expect(keyA).not.toContain(encodeURIComponent(uidA));
    expect(readLearningReminderPromptState(uidA, { storage })).toMatchObject({
      key: keyA,
      lastShownAt: now - 1,
      dismissCount: 2,
    });
    expect(storage.getItem(legacyA)).toBeNull();
    expect(storage.getItem(keyA)).not.toBeNull();
    expect(isLearningReminderPromptLocallyEligible(uidA, { now, storage })).toBe(false);
    expect(isLearningReminderPromptLocallyEligible(uidB, { now, storage })).toBe(true);
  });

  it('removes the current reversible legacy key when opaque persistence is unavailable', () => {
    const now = Date.UTC(2026, 7, 27, 18);
    const uid = 'quota-limited@example.test';
    const key = learningReminderPromptStorageKey(uid);
    const legacyKey = legacyLearningReminderPromptStorageKey(uid);
    const storage = keyedMemoryStorage({
      [legacyKey]: JSON.stringify({ lastShownAt: now - 1, neverAsk: true }),
    });
    storage.setItem.mockImplementation(() => { throw new Error('quota'); });

    expect(readLearningReminderPromptState(uid, { storage })).toMatchObject({
      key,
      lastShownAt: now - 1,
      neverAsk: true,
    });
    expect(storage.getItem(legacyKey)).toBeNull();
    expect(storage.getItem(key)).toBeNull();
  });

  it('keeps opaque state authoritative when both opaque and legacy entries exist', () => {
    const uid = 'conflict@example.test';
    const key = learningReminderPromptStorageKey(uid);
    const legacyKey = legacyLearningReminderPromptStorageKey(uid);
    const storage = keyedMemoryStorage({
      [key]: JSON.stringify({ lastShownAt: 200, neverAsk: true }),
      [legacyKey]: JSON.stringify({ lastShownAt: 100, neverAsk: false }),
    });

    expect(readLearningReminderPromptState(uid, { storage })).toMatchObject({
      lastShownAt: 200,
      neverAsk: true,
    });
    expect(storage.getItem(legacyKey)).toBeNull();
    expect(storage.getItem(key)).toBe(JSON.stringify({ lastShownAt: 200, neverAsk: true }));
  });

  it('normalizes server status and constrains delivery time to the backend window', () => {
    const low = normalizeLearningReminderStatus({
      enabled: true,
      promptEnabled: true,
      state: 'paused_auto',
      frequency: 'daily',
      preferredHour: 2,
      pauseReason: 'bounce_safety',
    });
    expect(low).toMatchObject({
      enabled: true,
      promptEnabled: true,
      state: 'paused_auto',
      frequency: 'daily',
      preferredHour: LEARNING_REMINDER_MIN_HOUR,
      pauseReason: 'bounce_safety',
    });
    expect(normalizeLearningReminderStatus({ state: 'active', preferredHour: 23 }).preferredHour)
      .toBe(LEARNING_REMINDER_MAX_HOUR);
    expect(normalizeLearningReminderStatus({ state: 'invented', frequency: 'hourly' }))
      .toMatchObject({ state: 'unavailable', frequency: 'smart' });
  });

  it('does not report success for queued, empty, or wrong-state responses', () => {
    expect(learningReminderActionConfirmed('start', {})).toBe(false);
    expect(learningReminderActionConfirmed('start', { state: 'active', queued: true })).toBe(false);
    expect(learningReminderActionConfirmed('start', { state: 'paused' })).toBe(false);
    expect(learningReminderActionConfirmed('start', { state: 'active' })).toBe(true);
    expect(learningReminderActionConfirmed('stop', { state: 'active' })).toBe(false);
    expect(learningReminderActionConfirmed('stop', { state: 'stopped' })).toBe(true);
    expect(learningReminderActionConfirmed('never_ask', { state: 'stopped', neverAsk: true })).toBe(true);
  });

  it('sends explicit current consent and only backend-supported action shapes', async () => {
    mocks.api.mockResolvedValue({ enabled: true, state: 'active', preferredHour: 18 });
    await startLearningReminders({ frequency: 'weekly', preferredHour: 3, promptId: 'prompt-123' });
    expect(mocks.api).toHaveBeenLastCalledWith(LEARNING_REMINDER_ENDPOINT, expect.objectContaining({
      method: 'POST',
      offlineQueue: false,
      body: expect.objectContaining({
        action: 'start',
        consent: true,
        consentVersion: LEARNING_REMINDER_CONSENT_VERSION,
        frequency: 'weekly',
        preferredHour: LEARNING_REMINDER_MIN_HOUR,
        locale: 'en',
        promptId: 'prompt-123',
      }),
    }));

    await updateLearningReminders({ paused: true, preferredHour: 23 });
    expect(mocks.api).toHaveBeenLastCalledWith(LEARNING_REMINDER_ENDPOINT, expect.objectContaining({
      body: { action: 'update', paused: true, preferredHour: LEARNING_REMINDER_MAX_HOUR },
    }));

    mocks.api.mockResolvedValue({ enabled: true, state: 'paused', preferredHour: 18 });
    await expect(requestLearningReminderStatus()).resolves.toMatchObject({ state: 'paused' });
    expect(mocks.api).toHaveBeenLastCalledWith(LEARNING_REMINDER_ENDPOINT, expect.objectContaining({
      method: 'GET',
      offlineQueue: false,
    }));
    await expect(learningReminderAction('subscribe')).rejects.toThrow('invalid_learning_reminder_action');
  });
});

describe('Smart Learning Reminder settings and modal contracts', () => {
  it('renders a separate, initially unchecked consent with every management control', () => {
    const settings = read('app/views/settings.js');
    const checkbox = settings.match(/<input type="checkbox" id="learning-reminders-opt-in"[^>]*>/)?.[0] || '';

    expect(settings).toContain('data-slot="learning-reminders-card"');
    expect(settings).toContain('separate from HablaYa Weekly and the legacy 7-day challenge');
    expect(checkbox).not.toBe('');
    expect(checkbox).not.toMatch(/\schecked(?:\s|=|>)/i);
    expect(checkbox).toContain('disabled');
    for (const frequency of ['smart', 'weekly', 'daily']) {
      expect(settings).toContain(`name="learning-reminder-frequency" value="${frequency}"`);
    }
    expect(settings).toContain('min="08:00" max="20:00"');
    for (const action of ['start', 'save', 'pause', 'resume', 'stop', 'retry']) {
      expect(settings).toContain(`data-act="learning-reminders-${action}"`);
    }
    expect(settings).toContain("updateLearningReminders({ paused: true })");
    expect(settings).toContain("updateLearningReminders({ paused: false })");
    expect(settings).toContain("['not_started', 'paused_auto', 'stopped', 'completed']");
    expect(settings).toContain('const canResume = serviceAvailable && !blocked && paused;');
    expect(settings).toContain('resume.disabled = !canResume;');
    expect(settings).toContain('stop.disabled = false');
  });

  it('keeps the earned prompt callable-only, server-claimed, explicit, and dismissible', () => {
    const coordinator = read('app/lib/learningReminders.js');
    const modal = read('app/components/modal.js');

    expect(coordinator).not.toMatch(/addEventListener\s*\(\s*['"](?:load|DOMContentLoaded)/i);
    expect(coordinator).not.toMatch(/setInterval\s*\(/);
    expect(coordinator).toContain("learningReminderAction('claim_prompt'");
    expect(coordinator).toContain("claim?.show !== true");
    expect(coordinator).toContain("reason: 'invalid_claim'");
    expect(coordinator).toContain("learningReminderAction('dismiss_prompt', { promptId:");
    expect(coordinator).toContain('checkbox.type = \'checkbox\'');
    expect(coordinator).toContain("disabled: true");
    expect(coordinator).toContain("id: 'never_ask'");
    expect(coordinator).toContain("closeLabel: tr('common.dismiss', 'Dismiss')");
    expect(modal).toContain('initialFocus = null');
    expect(modal).toContain('onClose = null');
    expect(modal).toContain("closeReason = 'escape'");
    expect(modal).toContain("closeReason = 'backdrop'");
    expect(modal).toContain('controlDisabledState');
  });

  it('offers reminders only after durable activity and mission completions', () => {
    const games = read('app/views/games.js');
    const practice = read('app/views/practice.js');
    const missions = read('app/views/missions.js');

    expect(games).toContain("valueMoment: 'activity_completed'");
    expect(games.indexOf("valueMoment: 'activity_completed'"))
      .toBeGreaterThan(games.indexOf("/api/games?action=complete_run"));
    expect(practice).toContain("valueMoment: 'activity_completed'");
    expect(practice.indexOf("valueMoment: 'activity_completed'"))
      .toBeGreaterThan(practice.indexOf("action: 'complete'"));
    expect(missions).toContain("valueMoment: 'mission_completed'");
    expect(missions.indexOf("valueMoment: 'mission_completed'"))
      .toBeGreaterThan(missions.indexOf("/api/missions?action=complete_run"));
  });

  it('provides visible focus, large controls, safe-area padding, and a one-column mobile sheet', () => {
    const css = read('style.css');

    expect(css).toContain('.modal-learning-reminder :where(input[type="radio"], input[type="checkbox"]):focus-visible');
    expect(css).toContain('.modal-learning-reminder .learning-reminder-never-action');
    expect(css).toMatch(/\.learning-reminder-frequency-option[\s\S]*?min-height:\s*48px/);
    expect(css).toMatch(/@media \(max-width: 520px\)[\s\S]*?dialog\.modal-learning-reminder\[open\][\s\S]*?safe-area-inset-bottom/);
    expect(css).toMatch(/dialog\.modal-learning-reminder \.modal-actions \{[\s\S]*?grid-template-columns:\s*minmax\(0, 1fr\)/);
  });

  it('localizes every visible reminder state in all 16 supported locales', () => {
    const keys = [
      'title', 'settingsBody', 'separateConsent', 'statusLoading', 'frequencyLabel',
      'smart', 'smartBody', 'weekly', 'weeklyBody', 'daily', 'dailyBody',
      'preferredTime', 'timeHint', 'settingsConsent', 'enable', 'reenable', 'save',
      'pause', 'resume', 'stop', 'statusNeverAsk', 'statusOff', 'statusActive',
      'statusPaused', 'statusPausedAuto', 'statusStopped', 'statusCompleted',
      'statusUnavailable', 'nextSend', 'pausedAutoBody', 'errorOffline', 'errorLoad',
      'errorAction', 'consentRequired', 'promptTitle', 'promptBody', 'promptConsent',
      'promptStart', 'neverAsk', 'privacyLink', 'started', 'saved', 'pausedToast',
      'resumedToast', 'stoppedToast',
    ];

    for (const locale of locales) {
      const dictionary = JSON.parse(read(`i18n/${locale}.json`));
      for (const key of keys) {
        const value = dictionary.learningReminders?.[key];
        expect(value, `${locale}.learningReminders.${key}`).toBeTypeOf('string');
        expect(value.trim(), `${locale}.learningReminders.${key}`).not.toBe('');
        expect(value, `${locale}.learningReminders.${key}`).not.toContain('learningReminders.');
      }
      expect(dictionary.learningReminders.nextSend, `${locale}.learningReminders.nextSend`).toContain('{date}');
    }
  });
});
