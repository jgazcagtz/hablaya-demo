import { api } from '../api.js';
import { currentUser } from '../auth.js';
import { openModal } from '../components/modal.js';
import { showToast } from '../components/toast.js';
import { trackEvent } from './analytics.js';
import {
  learningReminderPromptStorageKey,
  legacyLearningReminderPromptStorageKey,
} from './sessionCleanup.js';
import { getLang, t } from '/i18n/index.js';

export const LEARNING_REMINDER_ENDPOINT = '/api/learning-reminders';
export const LEARNING_REMINDER_CONSENT_VERSION = '2026-08-27';
export const LEARNING_REMINDER_MIN_PROMPT_INTERVAL_MS = 24 * 60 * 60 * 1000;
export const LEARNING_REMINDER_MIN_HOUR = 8;
export const LEARNING_REMINDER_MAX_HOUR = 20;

const VALUE_MOMENTS = new Set(['activity_completed', 'mission_completed', 'weekly_plan_ready']);
const FREQUENCIES = new Set(['smart', 'weekly', 'daily']);
const ACTIONS = new Set(['status', 'claim_prompt', 'dismiss_prompt', 'never_ask', 'start', 'update', 'stop']);
const ACTIVE_STATES = new Set(['active', 'paused', 'paused_auto']);
let coordinatorRequest = null;
let activePrompt = null;

function tr(key, fallback, vars = {}) {
  return t(key, vars) || fallback;
}

function timestampMillis(value) {
  if (value == null || value === '') return null;
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  if (value instanceof Date) return Number.isFinite(value.getTime()) ? value.getTime() : null;
  if (typeof value?.toMillis === 'function') {
    const parsed = value.toMillis();
    return Number.isFinite(parsed) ? parsed : null;
  }
  const parsed = Date.parse(String(value));
  return Number.isFinite(parsed) ? parsed : null;
}

function boundedInteger(value, min, max, fallback) {
  const parsed = Number(value);
  if (!Number.isFinite(parsed)) return fallback;
  return Math.max(min, Math.min(max, Math.round(parsed)));
}

function storageOrNull(storage) {
  if (storage) return storage;
  try { return globalThis.localStorage || null; } catch { return null; }
}

function promptStorageKey(uid = currentUser()?.uid) {
  return learningReminderPromptStorageKey(uid);
}

export function learningReminderFeatureFlags(config = globalThis.window?.__habla?.config) {
  const flags = config?.learningReminders;
  return {
    enabled: flags?.enabled === true,
    promptEnabled: flags?.enabled === true && flags?.promptEnabled === true,
  };
}

export function normalizeLearningReminderStatus(payload = {}) {
  const source = payload?.learningReminders && typeof payload.learningReminders === 'object'
    ? payload.learningReminders
    : payload;
  const rawState = String(source?.state || 'not_started').trim().toLowerCase();
  const state = [
    'not_started', 'active', 'paused', 'paused_auto', 'stopped', 'completed',
    'unsubscribed', 'suppressed', 'unavailable',
  ].includes(rawState) ? rawState : 'unavailable';
  const rawFrequency = String(source?.frequency || 'smart').trim().toLowerCase();
  return {
    enabled: source?.enabled === true,
    promptEnabled: source?.promptEnabled === true,
    state,
    frequency: FREQUENCIES.has(rawFrequency) ? rawFrequency : 'smart',
    maxPerWeek: boundedInteger(source?.maxPerWeek, 1, 7, rawFrequency === 'daily' ? 7 : 3),
    timezone: String(source?.timezone || resolvedTimezone()).slice(0, 80),
    preferredHour: boundedInteger(source?.preferredHour, LEARNING_REMINDER_MIN_HOUR, LEARNING_REMINDER_MAX_HOUR, 18),
    preferredWeekday: boundedInteger(source?.preferredWeekday, 0, 6, 1),
    dismissCount: Math.max(0, boundedInteger(source?.dismissCount, 0, 1000, 0)),
    nextPromptAt: timestampMillis(source?.nextPromptAt || source?.nextEligibleAt),
    nextSendAt: timestampMillis(source?.nextSendAt),
    neverAsk: source?.neverAsk === true,
    consentVersion: String(source?.consentVersion || ''),
    pauseReason: String(source?.pauseReason || '').trim(),
  };
}

export function learningReminderActionConfirmed(action, payload = {}) {
  const status = normalizeLearningReminderStatus(payload);
  if (payload?.queued === true || payload?.persisted === false || payload?.ok === false) return false;
  if (action === 'start') return status.state === 'active';
  if (action === 'update') return ACTIVE_STATES.has(status.state);
  if (action === 'stop') return ['stopped', 'unsubscribed'].includes(status.state);
  if (action === 'never_ask') return status.neverAsk === true;
  if (action === 'dismiss_prompt') {
    return payload?.dismissed === true || status.nextPromptAt !== null || status.dismissCount > 0;
  }
  if (action === 'claim_prompt') return payload?.show === true;
  return action === 'status' && status.state !== 'unavailable';
}

export function readLearningReminderPromptState(uid, { storage } = {}) {
  const key = promptStorageKey(uid);
  if (!key) return { key: '', lastShownAt: null, nextEligibleAt: null, dismissCount: 0, neverAsk: false };
  const store = storageOrNull(storage);
  const legacyKey = legacyLearningReminderPromptStorageKey(uid);
  let raw = null;
  let legacyRaw = null;
  try {
    raw = store?.getItem?.(key) ?? null;
    legacyRaw = legacyKey ? (store?.getItem?.(legacyKey) ?? null) : null;
    const parsed = JSON.parse(raw ?? legacyRaw ?? '{}');
    const state = {
      key,
      lastShownAt: timestampMillis(parsed?.lastShownAt),
      nextEligibleAt: timestampMillis(parsed?.nextEligibleAt),
      dismissCount: Math.max(0, boundedInteger(parsed?.dismissCount, 0, 1000, 0)),
      neverAsk: parsed?.neverAsk === true,
    };
    // Migrate only this authenticated account's old reversible key. The server
    // remains authoritative for eligibility, so remove the identity-bearing
    // legacy key even if local persistence is unavailable. The parsed state is
    // still returned for this runtime and no new reversible key is ever written.
    if (legacyRaw !== null) {
      if (raw === null && typeof store?.setItem === 'function') {
        try {
          store.setItem(key, JSON.stringify({
            lastShownAt: state.lastShownAt,
            nextEligibleAt: state.nextEligibleAt,
            dismissCount: state.dismissCount,
            neverAsk: state.neverAsk,
          }));
        } catch {}
      }
      try { store?.removeItem?.(legacyKey); } catch {}
    }
    return state;
  } catch {
    return { key, lastShownAt: null, nextEligibleAt: null, dismissCount: 0, neverAsk: false };
  }
}

function writeLearningReminderPromptState(uid, patch = {}, { storage } = {}) {
  const store = storageOrNull(storage);
  const previous = readLearningReminderPromptState(uid, { storage: store });
  if (!previous.key) return previous;
  const next = { ...previous, ...patch };
  delete next.key;
  try { store?.setItem?.(previous.key, JSON.stringify(next)); } catch {}
  return { key: previous.key, ...next };
}

export function isLearningReminderPromptLocallyEligible(uid, {
  now = Date.now(),
  storage,
} = {}) {
  const state = readLearningReminderPromptState(uid, { storage });
  const current = Number(now) || Date.now();
  if (state.neverAsk) return false;
  if (state.nextEligibleAt && state.nextEligibleAt > current) return false;
  if (state.lastShownAt && current - state.lastShownAt < LEARNING_REMINDER_MIN_PROMPT_INTERVAL_MS) return false;
  return true;
}

export function isLearningReminderValueMoment(valueMoment) {
  return VALUE_MOMENTS.has(String(valueMoment || '').trim().toLowerCase());
}

export function learningReminderDismissBackoffMs(nextDismissCount) {
  const count = Math.max(1, boundedInteger(nextDismissCount, 1, 1000, 1));
  return count >= 3
    ? 7 * LEARNING_REMINDER_MIN_PROMPT_INTERVAL_MS
    : LEARNING_REMINDER_MIN_PROMPT_INTERVAL_MS;
}

export function resolvedTimezone() {
  try { return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC'; }
  catch { return 'UTC'; }
}

function requestId() {
  try { return crypto.randomUUID(); }
  catch { return `lr-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`; }
}

function offlineError() {
  const error = new Error('learning_reminders_offline');
  error.code = 'offline';
  error.status = 0;
  return error;
}

function requireOnline() {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) throw offlineError();
}

export async function requestLearningReminderStatus({ signal } = {}) {
  requireOnline();
  const payload = await api(LEARNING_REMINDER_ENDPOINT, {
    method: 'GET',
    signal,
    silent: true,
    offlineQueue: false,
  });
  return normalizeLearningReminderStatus(payload || {});
}

export async function learningReminderAction(action, body = {}, options = {}) {
  const normalizedAction = String(action || '').trim().toLowerCase();
  if (!ACTIONS.has(normalizedAction)) throw new TypeError('invalid_learning_reminder_action');
  requireOnline();
  return api(LEARNING_REMINDER_ENDPOINT, {
    method: 'POST',
    body: { ...body, action: normalizedAction },
    signal: options.signal,
    timeoutMs: options.timeoutMs,
    silent: true,
    offlineQueue: false,
  });
}

export async function startLearningReminders({
  frequency = 'smart',
  preferredHour = 18,
  preferredWeekday = 1,
  timezone = resolvedTimezone(),
  locale = getLang() || 'en',
  promptId,
  valueMoment,
} = {}) {
  const cadence = FREQUENCIES.has(String(frequency).toLowerCase()) ? String(frequency).toLowerCase() : 'smart';
  return learningReminderAction('start', {
    consent: true,
    consentVersion: LEARNING_REMINDER_CONSENT_VERSION,
    frequency: cadence,
    preferredHour: boundedInteger(preferredHour, LEARNING_REMINDER_MIN_HOUR, LEARNING_REMINDER_MAX_HOUR, 18),
    preferredWeekday: boundedInteger(preferredWeekday, 0, 6, 1),
    timezone: String(timezone || resolvedTimezone()).slice(0, 80),
    locale: String(locale || 'en').trim().toLowerCase().slice(0, 16) || 'en',
    ...(promptId ? { promptId: String(promptId) } : {}),
    ...(isLearningReminderValueMoment(valueMoment) ? { valueMoment } : {}),
  });
}

export async function updateLearningReminders(patch = {}) {
  const body = {
    ...(patch.frequency && FREQUENCIES.has(String(patch.frequency).toLowerCase())
      ? { frequency: String(patch.frequency).toLowerCase() }
      : {}),
    ...(patch.preferredHour != null
      ? { preferredHour: boundedInteger(patch.preferredHour, LEARNING_REMINDER_MIN_HOUR, LEARNING_REMINDER_MAX_HOUR, 18) }
      : {}),
    ...(patch.preferredWeekday != null ? { preferredWeekday: boundedInteger(patch.preferredWeekday, 0, 6, 1) } : {}),
    ...(patch.timezone ? { timezone: String(patch.timezone).slice(0, 80) } : {}),
    ...(typeof patch.paused === 'boolean' ? { paused: patch.paused } : {}),
  };
  return learningReminderAction('update', body);
}

export async function stopLearningReminders() {
  return learningReminderAction('stop');
}

function promptErrorMessage(error) {
  if (error?.code === 'offline' || (typeof navigator !== 'undefined' && navigator.onLine === false)) {
    return tr('learningReminders.errorOffline', 'You are offline. Reminder settings were not changed.');
  }
  return tr('learningReminders.errorAction', 'We could not update reminders. Nothing was changed; try again.');
}

function setPromptError(body, message = '') {
  const slot = body?.querySelector?.('[data-slot="learning-reminder-error"]');
  if (!slot) return;
  slot.textContent = message;
  slot.hidden = !message;
}

function radioOption(value, titleKey, fallbackTitle, bodyKey, fallbackBody) {
  const label = document.createElement('label');
  label.className = 'learning-reminder-frequency-option';
  const input = document.createElement('input');
  input.type = 'radio';
  input.name = 'learning-reminder-prompt-frequency';
  input.value = value;
  input.checked = value === 'smart';
  const copy = document.createElement('span');
  const strong = document.createElement('strong');
  strong.textContent = tr(titleKey, fallbackTitle);
  const small = document.createElement('small');
  small.textContent = tr(bodyKey, fallbackBody);
  copy.append(strong, small);
  label.append(input, copy);
  return label;
}

function learningReminderPromptBody() {
  const body = document.createElement('div');
  body.className = 'learning-reminder-prompt';

  const description = document.createElement('p');
  description.id = 'learning-reminder-prompt-description';
  description.className = 'learning-reminder-prompt-lead';
  description.textContent = tr(
    'learningReminders.promptBody',
    'Choose how often HablaYa may email a short practice nudge. Pause or stop anytime in Settings.',
  );

  const fieldset = document.createElement('fieldset');
  fieldset.className = 'learning-reminder-frequency-grid';
  const legend = document.createElement('legend');
  legend.textContent = tr('learningReminders.frequencyLabel', 'Reminder frequency');
  fieldset.append(
    legend,
    radioOption('smart', 'learningReminders.smart', 'Smart', 'learningReminders.smartBody', 'Only when a useful review is due.'),
    radioOption('weekly', 'learningReminders.weekly', 'Weekly', 'learningReminders.weeklyBody', 'One reminder each week.'),
    radioOption('daily', 'learningReminders.daily', 'Daily', 'learningReminders.dailyBody', 'One reminder on active learning days.'),
  );

  const consent = document.createElement('label');
  consent.className = 'learning-reminder-consent';
  const checkbox = document.createElement('input');
  checkbox.type = 'checkbox';
  checkbox.dataset.learningReminderOptIn = 'true';
  checkbox.setAttribute('aria-describedby', 'learning-reminder-consent-details');
  const consentCopy = document.createElement('span');
  consentCopy.id = 'learning-reminder-consent-details';
  consentCopy.textContent = tr(
    'learningReminders.promptConsent',
    'Yes, email me Smart Learning Reminders. This is separate from HablaYa Weekly and the legacy 7-day challenge.',
  );
  consent.append(checkbox, consentCopy);

  const privacy = document.createElement('p');
  privacy.className = 'learning-reminder-separate-consent';
  privacy.textContent = tr(
    'learningReminders.separateConsent',
    'This optional consent is only for Smart Learning Reminders and can be withdrawn at any time.',
  );
  const privacyLink = document.createElement('a');
  privacyLink.href = '/privacy#email-communications';
  privacyLink.textContent = tr('learningReminders.privacyLink', 'How HablaYa handles email and consent');
  privacy.append(' ', privacyLink);

  const error = document.createElement('p');
  error.className = 'field-error learning-reminder-modal-error';
  error.dataset.slot = 'learning-reminder-error';
  error.setAttribute('role', 'alert');
  error.setAttribute('aria-live', 'assertive');
  error.hidden = true;

  body.append(description, fieldset, consent, privacy, error);
  return body;
}

async function recordPromptDismissal(uid, promptId, context = {}) {
  const now = Date.now();
  const local = readLearningReminderPromptState(uid);
  const dismissCount = local.dismissCount + 1;
  const fallbackDelay = learningReminderDismissBackoffMs(dismissCount);
  writeLearningReminderPromptState(uid, {
    dismissCount,
    nextEligibleAt: now + fallbackDelay,
  });
  try {
    const result = await learningReminderAction('dismiss_prompt', { promptId: String(promptId) });
    const status = normalizeLearningReminderStatus(result || {});
    writeLearningReminderPromptState(uid, {
      dismissCount: status.dismissCount || dismissCount,
      nextEligibleAt: status.nextPromptAt || timestampMillis(result?.nextEligibleAt) || now + fallbackDelay,
      neverAsk: status.neverAsk,
    });
    trackEvent('learning_reminder_prompt_dismissed', {
      surface: String(context.surface || 'value_moment').slice(0, 48),
      value_moment: String(context.valueMoment || '').slice(0, 48),
      reason: String(context.reason || 'dismissed').slice(0, 48),
      result: 'persisted',
    });
  } catch {
    // The local backoff still prevents repeated interruption on this device.
    // Settings remains the truthful place to inspect cross-device state.
    trackEvent('learning_reminder_prompt_dismissed', {
      surface: String(context.surface || 'value_moment').slice(0, 48),
      value_moment: String(context.valueMoment || '').slice(0, 48),
      reason: String(context.reason || 'dismissed').slice(0, 48),
      result: 'local_only',
    });
  }
}

function closePromptDialog(dialog, reason) {
  if (typeof dialog?.closeWithReason === 'function') dialog.closeWithReason(reason);
  else {
    try { dialog?.close?.(); } catch {}
  }
}

export function openLearningReminderPrompt(claim = {}, context = {}) {
  const promptId = String(claim?.promptId || '').trim();
  if (typeof document === 'undefined' || claim?.show !== true || !promptId || activePrompt?.open) return null;
  const user = currentUser();
  if (!user?.uid) return null;
  const body = learningReminderPromptBody();
  const checkbox = body.querySelector('[data-learning-reminder-opt-in]');
  let handled = false;
  let dialog;

  const actions = [
    {
      id: 'not_now',
      label: tr('common.notNow', 'Not now'),
      dismissReason: 'not_now',
      onClick: () => {
        handled = true;
        void recordPromptDismissal(user.uid, promptId, { ...context, reason: 'not_now' });
      },
    },
    {
      id: 'never_ask',
      label: tr('learningReminders.neverAsk', "Don't ask again"),
      className: 'learning-reminder-never-action',
      close: false,
      lockDismissalWhilePending: true,
      onClick: async () => {
        setPromptError(body);
        try {
          const result = await learningReminderAction('never_ask', { promptId });
          if (!learningReminderActionConfirmed('never_ask', result)) throw new Error('never_ask_not_confirmed');
          writeLearningReminderPromptState(user.uid, { neverAsk: true, nextEligibleAt: null });
          trackEvent('learning_reminder_prompt_never_ask', {
            surface: String(context.surface || 'value_moment').slice(0, 48),
            value_moment: String(context.valueMoment || '').slice(0, 48),
            result: 'persisted',
          });
          handled = true;
          closePromptDialog(dialog, 'never_ask');
        } catch (error) {
          setPromptError(body, promptErrorMessage(error));
        }
        return false;
      },
    },
    {
      id: 'start',
      label: tr('learningReminders.promptStart', 'Turn on reminders'),
      kind: 'primary',
      className: 'learning-reminder-start-action',
      close: false,
      disabled: true,
      lockDismissalWhilePending: true,
      onClick: async () => {
        setPromptError(body);
        if (checkbox?.checked !== true) {
          setPromptError(body, tr('learningReminders.consentRequired', 'Check the reminder consent box first.'));
          checkbox?.focus?.();
          return false;
        }
        const frequency = body.querySelector('input[name="learning-reminder-prompt-frequency"]:checked')?.value || 'smart';
        try {
          const result = await startLearningReminders({
            frequency,
            promptId,
            valueMoment: context.valueMoment,
          });
          if (!learningReminderActionConfirmed('start', result)) throw new Error('start_not_confirmed');
          writeLearningReminderPromptState(user.uid, { neverAsk: false, dismissCount: 0, nextEligibleAt: null });
          trackEvent('learning_reminder_program_started', {
            surface: 'value_moment_prompt',
            value_moment: String(context.valueMoment || '').slice(0, 48),
            frequency,
            result: 'active',
          });
          handled = true;
          closePromptDialog(dialog, 'accepted');
          showToast(tr('learningReminders.started', 'Smart Learning Reminders are on.'), 'success');
        } catch (error) {
          setPromptError(body, promptErrorMessage(error));
        }
        return false;
      },
    },
  ];

  dialog = openModal({
    title: tr('learningReminders.promptTitle', 'Keep your learning momentum?'),
    body,
    actions,
    className: 'modal-learning-reminder',
    descriptionId: 'learning-reminder-prompt-description',
    initialFocus: '[data-learning-reminder-opt-in]',
    closeLabel: tr('common.dismiss', 'Dismiss'),
    onClose: ({ reason }) => {
      activePrompt = null;
      if (!handled && ['escape', 'close_button', 'backdrop', 'programmatic'].includes(reason)) {
        handled = true;
        void recordPromptDismissal(user.uid, promptId, { ...context, reason });
      }
    },
  });
  activePrompt = dialog;
  const startButton = dialog.querySelector('[data-modal-action="start"]');
  checkbox?.addEventListener('change', () => {
    if (startButton) startButton.disabled = checkbox.checked !== true;
  });
  return dialog;
}

function promptSurfaceIsSafe() {
  if (typeof document === 'undefined' || document.visibilityState === 'hidden') return false;
  if (document.querySelector('dialog[open], [role="dialog"][aria-modal="true"]')) return false;
  if (document.querySelector('[data-recording="true"], [data-timed-activity="true"]')) return false;
  return true;
}

/**
 * Earned-moment coordinator. Callers must invoke this only after a durable
 * activity/mission completion or when a weekly plan has been prepared. This
 * module intentionally has no boot-time listener and never prompts on load.
 */
export async function offerLearningReminderAfterValueMoment({ valueMoment, surface = '' } = {}) {
  const moment = String(valueMoment || '').trim().toLowerCase();
  if (!isLearningReminderValueMoment(moment)) return { shown: false, reason: 'invalid_value_moment' };
  const flags = learningReminderFeatureFlags();
  if (!flags.promptEnabled) return { shown: false, reason: 'feature_disabled' };
  const user = currentUser();
  if (!user?.uid || user.emailVerified !== true) return { shown: false, reason: 'verified_email_required' };
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return { shown: false, reason: 'offline' };
  if (!promptSurfaceIsSafe()) return { shown: false, reason: 'surface_busy' };
  if (!isLearningReminderPromptLocallyEligible(user.uid)) return { shown: false, reason: 'local_cooldown' };
  if (coordinatorRequest || activePrompt?.open) return { shown: false, reason: 'already_pending' };

  coordinatorRequest = (async () => {
    try {
      const claim = await learningReminderAction('claim_prompt', {
        valueMoment: moment,
        surface: String(surface || '').slice(0, 48),
        requestId: requestId(),
        locale: getLang() || 'en',
        timezone: resolvedTimezone(),
      });
      trackEvent('learning_reminder_prompt_claimed', {
        surface: String(surface || 'value_moment').slice(0, 48),
        value_moment: moment,
        result: claim?.show === true ? 'eligible' : 'ineligible',
        reason: String(claim?.reason || (claim?.show === true ? 'claimed' : 'server_ineligible')).slice(0, 48),
      });
      if (claim?.show !== true) {
        const nextEligibleAt = timestampMillis(claim?.nextEligibleAt || claim?.nextPromptAt);
        if (nextEligibleAt) writeLearningReminderPromptState(user.uid, { nextEligibleAt });
        return { shown: false, reason: String(claim?.reason || 'server_ineligible') };
      }
      const promptId = String(claim?.promptId || '').trim();
      if (!promptId) return { shown: false, reason: 'invalid_claim' };
      if (!promptSurfaceIsSafe()) {
        const nextEligibleAt = timestampMillis(claim?.nextEligibleAt || claim?.nextPromptAt);
        if (nextEligibleAt) writeLearningReminderPromptState(user.uid, { nextEligibleAt });
        return { shown: false, reason: 'surface_became_busy' };
      }
      const now = Date.now();
      const serverNext = timestampMillis(claim?.nextEligibleAt || claim?.nextPromptAt) || 0;
      writeLearningReminderPromptState(user.uid, {
        lastShownAt: now,
        nextEligibleAt: Math.max(now + LEARNING_REMINDER_MIN_PROMPT_INTERVAL_MS, serverNext),
        dismissCount: normalizeLearningReminderStatus(claim).dismissCount,
        neverAsk: false,
      });
      const dialog = openLearningReminderPrompt({ ...claim, promptId }, { valueMoment: moment, surface });
      if (dialog?.open) {
        trackEvent('learning_reminder_prompt_shown', {
          surface: String(surface || 'value_moment').slice(0, 48),
          value_moment: moment,
          dismiss_count: normalizeLearningReminderStatus(claim).dismissCount,
        });
      }
      return dialog?.open ? { shown: true, promptId } : { shown: false, reason: 'dialog_unavailable' };
    } catch (error) {
      return { shown: false, reason: error?.code === 'offline' ? 'offline' : 'request_failed' };
    } finally {
      coordinatorRequest = null;
    }
  })();
  return coordinatorRequest;
}

export const __learningRemindersTest = Object.freeze({
  frequencies: () => [...FREQUENCIES],
  valueMoments: () => [...VALUE_MOMENTS],
  timestampMillis,
  promptStorageKey,
  promptSurfaceIsSafe,
});
