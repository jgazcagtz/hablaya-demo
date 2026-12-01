import { createHash, createHmac, timingSafeEqual } from 'node:crypto';
import { Resend } from 'resend';

import { adminAuth, db } from './firebase-admin.js';
import { isEmailRecipientSuppressed } from './email-suppression.js';
import { HABLAYA_SUPPORT_EMAIL } from './email-program-config.js';
import {
  privacyDeletionJobDoc,
  recordExternalRefInTransaction,
} from './external-refs.js';
import { ALLOWED_LANGS } from './languages.js';
import {
  LEARNING_REMINDER_TOKEN_SECRET_MIN_LENGTH,
  learningReminderConfiguration,
} from './learning-reminders-config.js';
import { trackCollectionPath, trackSubdocPath } from './languageTracks.js';

export const LEARNING_REMINDER_CONSENT_VERSION = '2026-08-27';
export const LEARNING_REMINDER_CONTENT_VERSION = '2026-08-27.1';
export const LEARNING_REMINDER_DISPATCH_LIMIT = 20;
export const LEARNING_REMINDER_START_DAILY_CAP = 3;
export const LEARNING_REMINDER_VALUE_MOMENTS = Object.freeze([
  'activity_completed',
  'mission_completed',
  'weekly_plan_ready',
]);
export const LEARNING_REMINDER_FREQUENCIES = Object.freeze(['smart', 'weekly', 'daily']);

const DAY_MS = 24 * 60 * 60 * 1000;
const HOUR_MS = 60 * 60 * 1000;
const PROMPT_COOLDOWN_MS = DAY_MS;
const PROMPT_LONG_SNOOZE_MS = 7 * DAY_MS;
const SEND_LEASE_MS = 15 * 60 * 1000;
const IDEMPOTENCY_RECOVERY_MS = 23 * HOUR_MS;
const TOKEN_TTL_MS = 45 * DAY_MS;
const AUTO_PAUSE_AGE_MS = 30 * DAY_MS;
const STATUS_ACTIVE = 'active';
const SEND_WINDOW_START = 8;
const SEND_WINDOW_END = 20;
const DEFAULT_SEND_HOUR = 18;

const USER_DOC = (uid) => db().doc(`users/${uid}/retention/learningReminders`);
const SCHEDULE_DOC = (uid) => db().doc(`learningReminderSchedules/${uid}`);
const DELIVERY_DOC = (key) => db().doc(`learningReminderDeliveries/${key}`);
const TOKEN_DOC = (hash) => db().doc(`learningReminderUnsubscribeTokens/${hash}`);
const PROVIDER_DOC = (providerId) => db().doc(`learningReminderProviderDeliveries/${sha256(providerId)}`);

const CADENCE = Object.freeze({
  smart: Object.freeze({ minGapMs: 48 * HOUR_MS, windowMs: 7 * DAY_MS, maxInWindow: 2 }),
  weekly: Object.freeze({ minGapMs: 7 * DAY_MS, windowMs: 7 * DAY_MS, maxInWindow: 1 }),
  daily: Object.freeze({ minGapMs: DAY_MS, windowMs: DAY_MS, maxInWindow: 1 }),
});

const EMAIL_COPY = Object.freeze({
  en: Object.freeze({
    due_review: Object.freeze({
      subject: 'A quick review is ready in HablaYa',
      body: 'A short review is ready. Returning now can help strengthen what you have already practised.',
      cta: 'Open my review',
    }),
    resumable_mission: Object.freeze({
      subject: 'Your next mission step is ready',
      body: 'You have a learning mission ready to continue. Pick up with the next short step when you are ready.',
      cta: 'Continue my mission',
    }),
    weekly_plan: Object.freeze({
      subject: 'Your weekly next step is ready',
      body: 'Your next useful learning action is ready in HablaYa. One focused session is enough to restart your week.',
      cta: 'See my next step',
    }),
    footer: 'You chose learning reminders in HablaYa settings. You can pause or stop them at any time.',
  }),
  es: Object.freeze({
    due_review: Object.freeze({
      subject: 'Tienes un repaso breve listo en HablaYa',
      body: 'Tienes un repaso corto listo. Volver ahora puede ayudarte a reforzar lo que ya practicaste.',
      cta: 'Abrir mi repaso',
    }),
    resumable_mission: Object.freeze({
      subject: 'El siguiente paso de tu misión está listo',
      body: 'Tienes una misión de aprendizaje lista para continuar. Retoma el siguiente paso corto cuando quieras.',
      cta: 'Continuar mi misión',
    }),
    weekly_plan: Object.freeze({
      subject: 'Tu siguiente paso semanal esta listo',
      body: 'Tu siguiente acción útil de aprendizaje está lista en HablaYa. Una sesión enfocada basta para retomar tu semana.',
      cta: 'Ver mi siguiente paso',
    }),
    footer: 'Elegiste recordatorios de aprendizaje en HablaYa. Puedes pausarlos o detenerlos en cualquier momento.',
  }),
});

function httpError(message, status, detail = null) {
  const error = new Error(message);
  error.status = status;
  if (detail) error.detail = detail;
  return error;
}

function sha256(value) {
  return createHash('sha256').update(String(value), 'utf8').digest('hex');
}

function hmacWithSecret(value, secret, length = 43) {
  return createHmac('sha256', secret)
    .update(String(value), 'utf8')
    .digest('base64url')
    .slice(0, length);
}

function requiredSecret(name) {
  const value = String(process.env[name] || '').trim();
  if (!value) throw httpError('learning_reminders_config_missing', 503);
  return value;
}

function signingSecret() {
  return requiredSecret('LEARNING_REMINDERS_TOKEN_SECRET');
}

function signingSecrets() {
  const current = signingSecret();
  const previous = String(process.env.LEARNING_REMINDERS_TOKEN_SECRET_PREVIOUS || '').trim();
  return previous.length >= LEARNING_REMINDER_TOKEN_SECRET_MIN_LENGTH && previous !== current
    ? [current, previous]
    : [current];
}

function hmac(value, length = 43) {
  return hmacWithSecret(value, signingSecret(), length);
}

function recipientHash(email) {
  return sha256(String(email || '').trim().toLowerCase());
}

function dateMillis(value) {
  if (value == null) return 0;
  const raw = value?.toMillis?.()
    ?? (value instanceof Date ? value.getTime() : new Date(value).getTime());
  return Number.isFinite(raw) ? raw : 0;
}

function isoDate(value) {
  const millis = dateMillis(value);
  return millis ? new Date(millis).toISOString() : null;
}

function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, (char) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  })[char]);
}

function normalizeTimezone(value) {
  const timezone = String(value || 'UTC').trim().slice(0, 80) || 'UTC';
  try {
    Intl.DateTimeFormat('en-US', { timeZone: timezone }).format(new Date());
  } catch {
    throw httpError('invalid_timezone', 400);
  }
  return timezone;
}

function normalizePreferredHour(value) {
  const hour = value == null || value === '' ? DEFAULT_SEND_HOUR : Number(value);
  if (!Number.isInteger(hour) || hour < SEND_WINDOW_START || hour > SEND_WINDOW_END) {
    throw httpError('invalid_preferred_hour', 400);
  }
  return hour;
}

function normalizePreferredWeekday(value) {
  const weekday = value == null || value === '' ? 1 : Number(value);
  if (!Number.isInteger(weekday) || weekday < 0 || weekday > 6) {
    throw httpError('invalid_preferred_weekday', 400);
  }
  return weekday;
}

function normalizeFrequency(value) {
  const frequency = String(value || 'smart').trim().toLowerCase();
  if (!LEARNING_REMINDER_FREQUENCIES.includes(frequency)) {
    throw httpError('invalid_frequency', 400);
  }
  return frequency;
}

function normalizeLocale(value) {
  return String(value || '').trim().toLowerCase().startsWith('es') ? 'es' : 'en';
}

function normalizeTargetLanguage(value) {
  const targetLanguage = String(value || '').trim().toLowerCase();
  return ALLOWED_LANGS.includes(targetLanguage) ? targetLanguage : '';
}

function normalizeRequestId(value) {
  const requestId = String(value || '').trim();
  if (!requestId) return '';
  if (!/^[A-Za-z0-9_-]{8,120}$/.test(requestId)) throw httpError('invalid_request_id', 400);
  return requestId;
}

function normalizeValueMoment(value) {
  const moment = String(value || '').trim();
  if (!LEARNING_REMINDER_VALUE_MOMENTS.includes(moment)) {
    throw httpError('invalid_value_moment', 400);
  }
  return moment;
}

export function zonedDateParts(value, timezone) {
  const date = value instanceof Date ? value : new Date(value);
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: normalizeTimezone(timezone),
    year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', second: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(date);
  const read = (type) => Number(parts.find((part) => part.type === type)?.value || 0);
  return {
    year: read('year'),
    month: read('month'),
    day: read('day'),
    hour: read('hour'),
    minute: read('minute'),
    second: read('second'),
  };
}

function localDateTimeToUtc(parts, timezone) {
  const target = Date.UTC(
    parts.year, parts.month - 1, parts.day,
    parts.hour || 0, parts.minute || 0, parts.second || 0,
  );
  let guess = target;
  for (let index = 0; index < 4; index += 1) {
    const seen = zonedDateParts(new Date(guess), timezone);
    const represented = Date.UTC(
      seen.year, seen.month - 1, seen.day,
      seen.hour, seen.minute, seen.second,
    );
    const correction = target - represented;
    guess += correction;
    if (correction === 0) break;
  }
  return new Date(guess);
}

function addLocalDays(parts, days) {
  const shifted = new Date(Date.UTC(parts.year, parts.month - 1, parts.day + days));
  return {
    year: shifted.getUTCFullYear(),
    month: shifted.getUTCMonth() + 1,
    day: shifted.getUTCDate(),
  };
}

export function nextLocalSendAt({
  now = new Date(),
  timezone = 'UTC',
  preferredHour = DEFAULT_SEND_HOUR,
  notBefore = null,
} = {}) {
  const zone = normalizeTimezone(timezone);
  const hour = normalizePreferredHour(preferredHour);
  const baseline = new Date(Math.max(dateMillis(now) || Date.now(), dateMillis(notBefore)));
  const local = zonedDateParts(baseline, zone);
  for (let offset = 0; offset < 370; offset += 1) {
    const day = addLocalDays(local, offset);
    const candidate = localDateTimeToUtc({ ...day, hour, minute: 0, second: 0 }, zone);
    if (candidate.getTime() >= baseline.getTime()) return candidate;
  }
  throw httpError('learning_reminder_schedule_unavailable', 500);
}

function nextLocalWeekdaySendAt({
  now = new Date(),
  timezone = 'UTC',
  preferredHour = DEFAULT_SEND_HOUR,
  preferredWeekday = 1,
  notBefore = null,
} = {}) {
  const zone = normalizeTimezone(timezone);
  const hour = normalizePreferredHour(preferredHour);
  const weekday = normalizePreferredWeekday(preferredWeekday);
  const baseline = new Date(Math.max(dateMillis(now) || Date.now(), dateMillis(notBefore)));
  const local = zonedDateParts(baseline, zone);
  const localWeekday = new Date(Date.UTC(local.year, local.month - 1, local.day)).getUTCDay();
  let offset = (weekday - localWeekday + 7) % 7;
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const day = addLocalDays(local, offset);
    const candidate = localDateTimeToUtc({ ...day, hour, minute: 0, second: 0 }, zone);
    if (candidate.getTime() >= baseline.getTime()) return candidate;
    offset += 7;
  }
  throw httpError('learning_reminder_schedule_unavailable', 500);
}

export function cadencePolicy(frequency = 'smart') {
  return CADENCE[normalizeFrequency(frequency)];
}

export function nextCadenceSendAt({
  now = new Date(),
  timezone = 'UTC',
  preferredHour = DEFAULT_SEND_HOUR,
  preferredWeekday = 1,
  frequency = 'smart',
  recentSentAtMs = [],
} = {}) {
  const nowMs = dateMillis(now) || Date.now();
  const normalizedFrequency = normalizeFrequency(frequency);
  const policy = cadencePolicy(normalizedFrequency);
  const sent = (Array.isArray(recentSentAtMs) ? recentSentAtMs : [])
    .map((value) => Number(value))
    .filter((value) => Number.isFinite(value) && value > 0 && value <= nowMs)
    .sort((a, b) => a - b);
  let eligibleAt = nowMs;
  const last = sent.at(-1) || 0;
  if (last) eligibleAt = Math.max(eligibleAt, last + policy.minGapMs);
  const inWindow = sent.filter((value) => value > nowMs - policy.windowMs);
  if (inWindow.length >= policy.maxInWindow) {
    eligibleAt = Math.max(eligibleAt, inWindow.at(-policy.maxInWindow) + policy.windowMs);
  }
  const scheduler = normalizedFrequency === 'weekly' ? nextLocalWeekdaySendAt : nextLocalSendAt;
  return scheduler({
    now: new Date(nowMs),
    timezone,
    preferredHour,
    preferredWeekday,
    notBefore: new Date(eligibleAt),
  });
}

function maximumPerWeek(frequency) {
  if (frequency === 'daily') return 7;
  return frequency === 'weekly' ? 1 : 2;
}

function statusProjection(data = {}, configuration = learningReminderConfiguration()) {
  const frequency = LEARNING_REMINDER_FREQUENCIES.includes(data.frequency)
    ? data.frequency
    : 'smart';
  return {
    enabled: configuration.ready,
    promptEnabled: configuration.promptReady,
    state: data.state || 'not_started',
    frequency,
    maxPerWeek: maximumPerWeek(frequency),
    timezone: data.timezone || null,
    preferredHour: Number.isInteger(data.preferredHour) ? data.preferredHour : DEFAULT_SEND_HOUR,
    preferredWeekday: Number.isInteger(data.preferredWeekday) ? data.preferredWeekday : 1,
    dismissCount: Math.max(0, Number(data.dismissCount || 0)),
    nextPromptAt: isoDate(data.nextPromptAt),
    nextSendAt: isoDate(data.nextSendAt),
    neverAsk: data.neverAsk === true,
    consentVersion: data.consentVersion || null,
    pauseReason: data.pauseReason || null,
  };
}

function requireSendReady() {
  const configuration = learningReminderConfiguration();
  if (!configuration.requested) throw httpError('learning_reminders_disabled', 503);
  if (!configuration.ready) throw httpError('learning_reminders_config_missing', 503);
  return configuration;
}

function accountDeletionPendingError() {
  return httpError('learning_reminders_account_deletion_pending', 409);
}

export function learningRemindersEnabled() {
  return learningReminderConfiguration().ready;
}

export async function getLearningReminderStatus(uid) {
  const snapshot = await USER_DOC(uid).get();
  return statusProjection(snapshot.exists ? snapshot.data() : {});
}

export async function claimLearningReminderPrompt(uid, input = {}) {
  const valueMoment = normalizeValueMoment(input.valueMoment);
  const configuration = learningReminderConfiguration();
  if (!configuration.promptReady) {
    return { show: false, reason: 'disabled', ...(await getLearningReminderStatus(uid)) };
  }
  const now = new Date();
  let result;
  await db().runTransaction(async (tx) => {
    const userRef = USER_DOC(uid);
    const deletionSnapshot = await tx.get(privacyDeletionJobDoc(uid));
    const snapshot = await tx.get(userRef);
    const current = snapshot.exists ? snapshot.data() || {} : {};
    if (deletionSnapshot.exists) {
      result = { show: false, reason: 'account_deletion_pending', ...statusProjection(current, configuration) };
      return;
    }
    const blockedState = ['active', 'paused', 'paused_auto', 'stopped', 'unsubscribed', 'suppressed']
      .includes(current.state);
    const nextEligibleMs = Math.max(
      dateMillis(current.nextPromptAt),
      dateMillis(current.lastPromptAt) + PROMPT_COOLDOWN_MS,
    );
    if (current.neverAsk === true || blockedState || nextEligibleMs > now.getTime()) {
      result = {
        show: false,
        reason: current.neverAsk === true ? 'never_ask'
          : blockedState ? 'state_ineligible' : 'cooldown',
        ...(nextEligibleMs > now.getTime() ? { nextEligibleAt: new Date(nextEligibleMs).toISOString() } : {}),
        ...statusProjection(current, configuration),
      };
      return;
    }
    const promptBucket = Math.floor(now.getTime() / PROMPT_COOLDOWN_MS);
    const promptId = hmac(`prompt:${uid}:${valueMoment}:${promptBucket}`, 32);
    const nextPromptAt = new Date(now.getTime() + PROMPT_COOLDOWN_MS);
    const next = {
      ...current,
      state: current.state || 'not_started',
      promptClaimId: promptId,
      promptValueMoment: valueMoment,
      promptClaimedAt: now,
      lastPromptAt: now,
      nextPromptAt,
      updatedAt: now,
    };
    tx.set(userRef, next, { merge: true });
    result = {
      show: true,
      promptId,
      nextEligibleAt: nextPromptAt.toISOString(),
      ...statusProjection(next, configuration),
    };
  });
  return result;
}

export async function dismissLearningReminderPrompt(uid, input = {}) {
  const promptId = String(input.promptId || '').trim();
  if (!/^[A-Za-z0-9_-]{32}$/.test(promptId)) throw httpError('invalid_prompt_id', 400);
  const now = new Date();
  let result;
  await db().runTransaction(async (tx) => {
    const ref = USER_DOC(uid);
    const deletionSnapshot = await tx.get(privacyDeletionJobDoc(uid));
    const snapshot = await tx.get(ref);
    if (deletionSnapshot.exists) throw accountDeletionPendingError();
    if (!snapshot.exists) throw httpError('prompt_not_found', 404);
    const current = snapshot.data() || {};
    if (current.lastDismissedPromptId === promptId) {
      result = { replay: true, ...statusProjection(current) };
      return;
    }
    if (current.promptClaimId !== promptId) throw httpError('stale_prompt', 409);
    const dismissCount = Math.max(0, Number(current.dismissCount || 0)) + 1;
    const snoozeMs = dismissCount >= 3 ? PROMPT_LONG_SNOOZE_MS : PROMPT_COOLDOWN_MS;
    const nextPromptAt = new Date(now.getTime() + snoozeMs);
    const next = {
      dismissCount,
      state: 'not_started',
      lastDismissedPromptId: promptId,
      lastDismissedAt: now,
      promptClaimId: null,
      promptValueMoment: null,
      nextPromptAt,
      updatedAt: now,
    };
    tx.set(ref, next, { merge: true });
    result = { replay: false, ...statusProjection({ ...current, ...next }) };
  });
  return result;
}

export async function neverAskLearningReminder(uid) {
  const now = new Date();
  let result;
  await db().runTransaction(async (tx) => {
    const ref = USER_DOC(uid);
    const deletionSnapshot = await tx.get(privacyDeletionJobDoc(uid));
    const snapshot = await tx.get(ref);
    if (deletionSnapshot.exists) throw accountDeletionPendingError();
    const current = snapshot.exists ? snapshot.data() || {} : {};
    const next = {
      neverAsk: true,
      neverAskAt: current.neverAskAt || now,
      promptClaimId: null,
      promptValueMoment: null,
      nextPromptAt: null,
      state: current.state || 'not_started',
      updatedAt: now,
    };
    tx.set(ref, next, { merge: true });
    result = statusProjection({ ...current, ...next });
  });
  return result;
}

function tokenFor(uid, programId) {
  const opaque = hmac(`learning-unsubscribe:${uid}:${programId}`, 43);
  return `${opaque}.${hmac(`learning-unsubscribe:wrapper:${opaque}`, 22)}`;
}

export function inspectLearningReminderUnsubscribeToken(token) {
  const normalized = String(token || '').trim();
  const parts = normalized.split('.');
  if (parts.length !== 2
    || !/^[A-Za-z0-9_-]{43}$/.test(parts[0])
    || !/^[A-Za-z0-9_-]{22}$/.test(parts[1])) {
    throw httpError('invalid_unsubscribe_token', 400);
  }
  const actual = Buffer.from(parts[1], 'ascii');
  let valid = false;
  for (const secret of signingSecrets()) {
    const expected = Buffer.from(
      hmacWithSecret(`learning-unsubscribe:wrapper:${parts[0]}`, secret, 22),
      'ascii',
    );
    if (actual.length === expected.length) valid = timingSafeEqual(actual, expected) || valid;
  }
  if (!valid) throw httpError('invalid_unsubscribe_token', 400);
  return normalized;
}

async function eligibleAuthUser(uid) {
  const user = await adminAuth().getUser(uid);
  if (user.disabled) throw httpError('account_disabled', 409);
  if (!user.email) throw httpError('account_email_missing', 409);
  if (user.emailVerified !== true) throw httpError('verified_email_required', 403);
  const email = String(user.email).trim().toLowerCase();
  if (await isEmailRecipientSuppressed(email)) {
    throw httpError('learning_reminder_recipient_suppressed', 409);
  }
  return { email, recipientHash: recipientHash(email) };
}

export async function startLearningReminders(uid, input = {}) {
  requireSendReady();
  if (input.consent !== true) throw httpError('learning_reminder_consent_required', 400);
  if (String(input.consentVersion || '') !== LEARNING_REMINDER_CONSENT_VERSION) {
    throw httpError('learning_reminder_consent_version_required', 400);
  }
  const requestId = normalizeRequestId(input.requestId);
  const promptId = String(input.promptId || '').trim();
  if (promptId && !/^[A-Za-z0-9_-]{32}$/.test(promptId)) throw httpError('invalid_prompt_id', 400);
  const frequency = normalizeFrequency(input.frequency);
  const timezone = normalizeTimezone(input.timezone);
  const preferredHour = normalizePreferredHour(input.preferredHour);
  const preferredWeekday = normalizePreferredWeekday(input.preferredWeekday);
  const locale = normalizeLocale(input.locale);
  const requestedTargetLanguage = normalizeTargetLanguage(input.targetLanguage);
  const authUser = await eligibleAuthUser(uid);
  const now = new Date();
  let result;
  await db().runTransaction(async (tx) => {
    const userRef = USER_DOC(uid);
    const scheduleRef = SCHEDULE_DOC(uid);
    const deletionSnapshot = await tx.get(privacyDeletionJobDoc(uid));
    const snapshot = await tx.get(userRef);
    if (deletionSnapshot.exists) throw accountDeletionPendingError();
    const current = snapshot.exists ? snapshot.data() || {} : {};
    const requestIdHash = requestId ? sha256(requestId) : '';
    const sameConsent = current.state === STATUS_ACTIVE
      && current.consentVersion === LEARNING_REMINDER_CONSENT_VERSION
      && current.recipientHash === authUser.recipientHash;
    if (sameConsent || (requestIdHash && current.requestIdHash === requestIdHash
      && current.recipientHash === authUser.recipientHash)) {
      result = { replay: true, ...statusProjection(current) };
      return;
    }
    if (promptId && current.promptClaimId !== promptId) throw httpError('stale_prompt', 409);
    const startDay = now.toISOString().slice(0, 10);
    const startsToday = current.startDay === startDay
      ? Math.max(0, Number(current.startCount || 0))
      : 0;
    if (startsToday >= LEARNING_REMINDER_START_DAILY_CAP) {
      throw httpError('learning_reminder_start_rate_limited', 429);
    }
    const attemptMarker = requestId || `${now.toISOString()}:${current.programId || 'new'}`;
    const programId = hmac(`program:${uid}:${authUser.recipientHash}:${attemptMarker}`, 32);
    const unsubscribeToken = tokenFor(uid, programId);
    const unsubscribeTokenHash = sha256(unsubscribeToken);
    const nextSendAt = nextCadenceSendAt({
      now,
      timezone,
      preferredHour,
      preferredWeekday,
      frequency,
      recentSentAtMs: [],
    });
    const row = {
      program: 'learning_reminders',
      programId,
      state: STATUS_ACTIVE,
      consentVersion: LEARNING_REMINDER_CONSENT_VERSION,
      consentSource: promptId ? 'value_moment_prompt' : 'settings',
      consentedAt: now,
      startedAt: now,
      frequency,
      timezone,
      preferredHour,
      preferredWeekday,
      locale,
      ...(requestedTargetLanguage ? { targetLanguage: requestedTargetLanguage } : {}),
      recipientHash: authUser.recipientHash,
      requestIdHash: requestIdHash || null,
      startDay,
      startCount: startsToday + 1,
      unsubscribeTokenHash,
      neverAsk: false,
      dismissCount: 0,
      lastDismissedPromptId: null,
      promptClaimId: null,
      nextPromptAt: null,
      nextSendAt,
      recentSentAtMs: [],
      unansweredSendCount: 0,
      lastSentAt: null,
      pauseReason: null,
      stoppedAt: null,
      updatedAt: now,
    };
    tx.set(userRef, row, { merge: true });
    tx.set(scheduleRef, { uid, ...row }, { merge: false });
    tx.set(TOKEN_DOC(unsubscribeTokenHash), {
      uid,
      programId,
      createdAt: now,
      expiresAt: new Date(now.getTime() + TOKEN_TTL_MS),
    }, { merge: false });
    recordExternalRefInTransaction(tx, uid, {
      path: scheduleRef.path,
      kind: 'learning_reminder_schedule',
    });
    recordExternalRefInTransaction(tx, uid, {
      path: TOKEN_DOC(unsubscribeTokenHash).path,
      kind: 'learning_reminder_unsubscribe_token',
    });
    result = { replay: false, ...statusProjection(row) };
  });
  return result;
}

export async function updateLearningReminders(uid, input = {}) {
  // Pausing is a protective user action and must remain available during a
  // provider/config outage. Resuming or editing an active schedule still
  // requires the complete fail-closed send path.
  if (input.paused !== true) requireSendReady();
  const now = new Date();
  let result;
  await db().runTransaction(async (tx) => {
    const userRef = USER_DOC(uid);
    const scheduleRef = SCHEDULE_DOC(uid);
    const deletionSnapshot = await tx.get(privacyDeletionJobDoc(uid));
    const userSnapshot = await tx.get(userRef);
    const scheduleSnapshot = await tx.get(scheduleRef);
    if (deletionSnapshot.exists) throw accountDeletionPendingError();
    if (!userSnapshot.exists) throw httpError('learning_reminders_not_started', 409);
    const current = userSnapshot.data() || {};
    const schedule = scheduleSnapshot.exists ? scheduleSnapshot.data() || {} : {};
    if (current.consentVersion !== LEARNING_REMINDER_CONSENT_VERSION) {
      throw httpError('fresh_learning_reminder_consent_required', 409);
    }
    const wantsResume = input.paused === false;
    const wantsPause = input.paused === true;
    if (wantsResume && current.state !== 'paused') {
      throw httpError('fresh_learning_reminder_consent_required', 409);
    }
    if (!wantsPause && !wantsResume && current.state !== STATUS_ACTIVE && current.state !== 'paused') {
      throw httpError('learning_reminders_not_editable', 409);
    }
    const frequency = input.frequency == null
      ? normalizeFrequency(current.frequency)
      : normalizeFrequency(input.frequency);
    const timezone = input.timezone == null
      ? normalizeTimezone(current.timezone)
      : normalizeTimezone(input.timezone);
    const preferredHour = input.preferredHour == null
      ? normalizePreferredHour(current.preferredHour)
      : normalizePreferredHour(input.preferredHour);
    const preferredWeekday = input.preferredWeekday == null
      ? normalizePreferredWeekday(current.preferredWeekday)
      : normalizePreferredWeekday(input.preferredWeekday);
    const nextState = wantsPause ? 'paused' : wantsResume ? STATUS_ACTIVE : current.state;
    const recentSentAtMs = Array.isArray(schedule.recentSentAtMs)
      ? schedule.recentSentAtMs
      : (Array.isArray(current.recentSentAtMs) ? current.recentSentAtMs : []);
    const nextSendAt = nextState === STATUS_ACTIVE
      ? nextCadenceSendAt({
          now,
          timezone,
          preferredHour,
          preferredWeekday,
          frequency,
          recentSentAtMs,
        })
      : null;
    const patch = {
      frequency,
      timezone,
      preferredHour,
      preferredWeekday,
      state: nextState,
      pauseReason: wantsPause ? 'user_pause' : null,
      ...(wantsPause ? { pausedAt: now } : {}),
      nextSendAt,
      updatedAt: now,
    };
    tx.set(userRef, patch, { merge: true });
    if (nextState === STATUS_ACTIVE) {
      tx.set(scheduleRef, { uid, ...current, ...schedule, ...patch }, { merge: true });
      recordExternalRefInTransaction(tx, uid, {
        path: scheduleRef.path,
        kind: 'learning_reminder_schedule',
      });
    } else if (scheduleSnapshot.exists) {
      tx.delete(scheduleRef);
    }
    result = statusProjection({ ...current, ...patch });
  });
  return result;
}

export async function stopLearningReminders(uid, reason = 'user_stop') {
  const now = new Date();
  let result;
  await db().runTransaction(async (tx) => {
    const userRef = USER_DOC(uid);
    const deletionSnapshot = await tx.get(privacyDeletionJobDoc(uid));
    const snapshot = await tx.get(userRef);
    if (deletionSnapshot.exists) {
      result = { state: 'stopped', ignored: true, reason: 'account_deletion_pending' };
      return;
    }
    const current = snapshot.exists ? snapshot.data() || {} : {};
    const patch = {
      state: 'stopped',
      stopReason: reason,
      stoppedAt: current.stoppedAt || now,
      nextSendAt: null,
      neverAsk: true,
      nextPromptAt: null,
      promptClaimId: null,
      updatedAt: now,
    };
    tx.set(userRef, patch, { merge: true });
    tx.delete(SCHEDULE_DOC(uid));
    result = statusProjection({ ...current, ...patch });
  });
  return result;
}

export async function unsubscribeLearningReminderToken(token, reason = 'unsubscribe') {
  const normalized = inspectLearningReminderUnsubscribeToken(token);
  const tokenHash = sha256(normalized);
  const now = new Date();
  let outcome = 'invalid';
  await db().runTransaction(async (tx) => {
    const tokenRef = TOKEN_DOC(tokenHash);
    const tokenSnapshot = await tx.get(tokenRef);
    if (!tokenSnapshot.exists) return;
    const tokenRow = tokenSnapshot.data() || {};
    if (!tokenRow.uid) return;
    const deletionSnapshot = await tx.get(privacyDeletionJobDoc(tokenRow.uid));
    if (deletionSnapshot.exists) {
      outcome = 'deletion_pending';
      return;
    }
    if (dateMillis(tokenRow.expiresAt) && dateMillis(tokenRow.expiresAt) <= now.getTime()) {
      tx.delete(tokenRef);
      outcome = 'expired';
      return;
    }
    const userRef = USER_DOC(tokenRow.uid);
    const userSnapshot = await tx.get(userRef);
    if (!userSnapshot.exists) {
      outcome = 'stale';
      return;
    }
    const current = userSnapshot.data() || {};
    if (current.programId !== tokenRow.programId) {
      outcome = 'stale';
      return;
    }
    tx.set(userRef, {
      state: 'unsubscribed',
      stopReason: reason,
      unsubscribedAt: now,
      nextSendAt: null,
      neverAsk: true,
      nextPromptAt: null,
      updatedAt: now,
    }, { merge: true });
    tx.delete(SCHEDULE_DOC(tokenRow.uid));
    tx.set(tokenRef, { lastUsedAt: now }, { merge: true });
    recordExternalRefInTransaction(tx, tokenRow.uid, {
      path: tokenRef.path,
      kind: 'learning_reminder_unsubscribe_token',
    });
    outcome = 'applied';
  });
  if (outcome === 'invalid') throw httpError('invalid_unsubscribe_token', 404);
  if (outcome === 'expired') throw httpError('expired_unsubscribe_token', 410);
  if (outcome === 'deletion_pending') throw accountDeletionPendingError();
  if (outcome !== 'applied') throw httpError('stale_unsubscribe_token', 409);
  return { state: 'unsubscribed' };
}

async function exactCount(query) {
  try {
    if (typeof query?.count === 'function') {
      const aggregate = await query.count().get();
      const count = aggregate?.data?.()?.count;
      if (Number.isFinite(count)) return count;
    }
  } catch {}
  const fallback = await query.get();
  return fallback.docs?.length || 0;
}

function topicQuestResume(recent, nowMs) {
  const groups = new Map();
  for (const entry of Array.isArray(recent) ? recent : []) {
    const source = String(entry?.source || '');
    const activityId = String(entry?.activityId || '');
    const scenarioMission = source === 'play' && activityId.startsWith('mission:');
    if (!scenarioMission && !['topic_quest', 'mission'].includes(source)) continue;
    const runId = String(entry.courseRunId || entry.topicId || entry.activityId || '').trim();
    if (!runId) continue;
    const group = groups.get(runId) || {
      runId,
      steps: new Set(),
      latestAtMs: 0,
      latestStatus: '',
      hasStart: false,
      scenarioMission,
    };
    const at = Number(entry.recordedAtMs || entry.completedAtMs || entry.startedAtMs || 0);
    if (Number.isFinite(at) && at >= group.latestAtMs) group.latestStatus = String(entry.status || '');
    group.latestAtMs = Math.max(group.latestAtMs, Number.isFinite(at) ? at : 0);
    if (['started', 'saved'].includes(entry.status)) group.hasStart = true;
    if (entry.status === 'completed' && entry.questStep) group.steps.add(String(entry.questStep));
    groups.set(runId, group);
  }
  const required = ['learn', 'retrieve', 'produce', 'review'];
  return [...groups.values()]
    .filter((group) => group.latestAtMs > 0
      && nowMs - group.latestAtMs >= DAY_MS
      && !(group.scenarioMission && group.latestStatus === 'completed')
      && (group.hasStart || group.steps.size > 0)
      && (group.scenarioMission || required.some((step) => !group.steps.has(step))))
    .sort((a, b) => b.latestAtMs - a.latestAtMs)[0] || null;
}

function activeMissionResume(pointer, nowMs) {
  if (!pointer || typeof pointer !== 'object') return null;
  const runId = String(pointer.attemptId || pointer.missionId || '').trim();
  const latestAtMs = Number(pointer.updatedAtMs || 0);
  const expiryAtMs = dateMillis(pointer.expiresAt);
  const state = String(pointer.status || '');
  if (!runId
    || !['active', 'saved', 'ready_to_complete'].includes(state)
    || !Number.isFinite(latestAtMs)
    || latestAtMs <= 0
    || nowMs - latestAtMs < DAY_MS
    || (expiryAtMs && expiryAtMs <= nowMs)) return null;
  return { runId, latestAtMs, scenarioMission: true };
}

export async function readLearningReminderSignals(uid, preference = {}, now = new Date()) {
  const nowMs = dateMillis(now) || Date.now();
  const profileSnapshot = await db().doc(`users/${uid}`).get();
  const profile = profileSnapshot.exists ? profileSnapshot.data() || {} : {};
  const targetLanguage = normalizeTargetLanguage(
    preference.targetLanguage || profile.activeTargetLanguage || profile.targetLanguage,
  );
  if (!targetLanguage) {
    return {
      targetLanguage: null,
      dueReviewCount: 0,
      resumableMission: null,
      lastCompletedAtMs: 0,
      weeklyPlanAvailable: false,
      weeklyPlanReady: false,
    };
  }
  const vocab = db().collection(trackCollectionPath(uid, targetLanguage, 'vocab'));
  const dueQuery = vocab
    .where('archived', '==', false)
    .where('nextDueAt', '<=', new Date(nowMs));
  const [dueReviewCount, summarySnapshot, planSnapshot] = await Promise.all([
    exactCount(dueQuery).catch(() => 0),
    db().doc(trackSubdocPath(uid, targetLanguage, 'activitySummary', 'current')).get(),
    db().doc(trackSubdocPath(uid, targetLanguage, 'plan', 'current')).get(),
  ]);
  const summary = summarySnapshot.exists ? summarySnapshot.data() || {} : {};
  const recent = Array.isArray(summary.recent) ? summary.recent : [];
  const completionEvidence = [
    ...recent,
    ...Object.values(summary.byActivity && typeof summary.byActivity === 'object'
      ? summary.byActivity
      : {}),
  ];
  const lastCompletedAtMs = completionEvidence.reduce((latest, entry) => {
    const completedAtMs = Number(entry?.completedAtMs || 0) || 0;
    return Math.max(latest, completedAtMs);
  }, 0);
  const resumableMission = activeMissionResume(summary.activeMission, nowMs)
    || topicQuestResume(recent, nowMs);
  const plan = planSnapshot.exists ? planSnapshot.data() || {} : {};
  const weeklyPlanAvailable = Array.isArray(plan?.weeklySyllabus?.tasks)
    && plan.weeklySyllabus.tasks.length > 0;
  return {
    targetLanguage,
    dueReviewCount,
    resumableMission,
    lastCompletedAtMs,
    weeklyPlanAvailable,
    weeklyPlanReady: weeklyPlanAvailable
      && lastCompletedAtMs > 0
      && nowMs - lastCompletedAtMs >= 72 * HOUR_MS,
  };
}

function utcWeekBucket(nowMs) {
  const date = new Date(nowMs);
  const day = date.getUTCDay();
  const mondayOffset = (day + 6) % 7;
  return new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate() - mondayOffset))
    .toISOString().slice(0, 10);
}

export function selectLearningReminderCandidate(signals = {}, now = new Date()) {
  const nowMs = dateMillis(now) || Date.now();
  if (Number(signals.dueReviewCount || 0) > 0) {
    return { reason: 'due_review', bucket: new Date(nowMs).toISOString().slice(0, 10) };
  }
  if (signals.resumableMission) {
    const mission = signals.resumableMission;
    return {
      reason: 'resumable_mission',
      bucket: `${sha256(mission.runId).slice(0, 16)}-${Math.floor(Number(mission.latestAtMs || 0) / DAY_MS)}`,
    };
  }
  if (signals.weeklyPlanReady === true) {
    return { reason: 'weekly_plan', bucket: utcWeekBucket(nowMs) };
  }
  return null;
}

function deliveryKey(uid, programId, candidate) {
  return hmac(
    `delivery:${uid}:${programId}:${candidate.reason}:${candidate.bucket}:${LEARNING_REMINDER_CONTENT_VERSION}`,
    40,
  );
}

function providerIdempotencyKey(key) {
  return `learning-reminder-${hmac(`provider:${key}`, 32)}`;
}

function unsubscribeUrl(token) {
  const origin = learningReminderConfiguration().siteOrigin;
  if (!origin) throw httpError('learning_reminders_config_missing', 503);
  return `${origin}/api/learning-reminders/unsubscribe?token=${encodeURIComponent(token)}`;
}

export function renderLearningReminderEmail({ reason, locale = 'en', unsubscribeToken }) {
  const language = normalizeLocale(locale);
  const copy = EMAIL_COPY[language];
  const definition = copy[reason];
  if (!definition) throw httpError('invalid_learning_reminder_reason', 400);
  const configuration = learningReminderConfiguration();
  if (!configuration.siteOrigin || !configuration.postalAddress) {
    throw httpError('learning_reminders_config_missing', 503);
  }
  const actionHash = {
    due_review: '#vocab',
    resumable_mission: '#practice?scenario=missions',
    weekly_plan: '#today',
  }[reason];
  const actionUrl = `${configuration.siteOrigin}/app.html?lr_reason=${encodeURIComponent(reason)}${actionHash}`;
  const stopUrl = unsubscribeUrl(unsubscribeToken);
  const text = `${definition.subject}\n\n${definition.body}\n\n${definition.cta}: ${actionUrl}\n\n${copy.footer}\nSupport: ${HABLAYA_SUPPORT_EMAIL}\nHablaYa - ${configuration.postalAddress}\nUnsubscribe: ${stopUrl}`;
  const html = `<!doctype html><html lang="${language}"><body style="font-family:system-ui,-apple-system,sans-serif;color:#172033;max-width:600px;margin:auto;padding:28px"><h1 style="font-size:24px">${escapeHtml(definition.subject)}</h1><p style="font-size:16px;line-height:1.6">${escapeHtml(definition.body)}</p><p><a href="${escapeHtml(actionUrl)}" style="display:inline-block;background:#3157d5;color:#fff;text-decoration:none;padding:12px 18px;border-radius:8px">${escapeHtml(definition.cta)}</a></p><hr style="border:0;border-top:1px solid #e5e7eb;margin:28px 0"><p style="font-size:13px;line-height:1.5;color:#667085">${escapeHtml(copy.footer)} <a href="${escapeHtml(stopUrl)}">Unsubscribe</a>.<br>Support: <a href="mailto:${escapeHtml(HABLAYA_SUPPORT_EMAIL)}">${escapeHtml(HABLAYA_SUPPORT_EMAIL)}</a><br>HablaYa - ${escapeHtml(configuration.postalAddress)}</p></body></html>`;
  return { ...definition, text, html, actionUrl, unsubscribeUrl: stopUrl };
}

function cadenceAllows(schedule, nowMs) {
  const policy = cadencePolicy(schedule.frequency);
  const recent = (Array.isArray(schedule.recentSentAtMs) ? schedule.recentSentAtMs : [])
    .map(Number)
    .filter((value) => Number.isFinite(value) && value > nowMs - policy.windowMs && value <= nowMs)
    .sort((a, b) => a - b);
  const last = recent.at(-1) || dateMillis(schedule.lastSentAt);
  return (!last || nowMs - last >= policy.minGapMs) && recent.length < policy.maxInWindow;
}

async function cancelClaim(uid, key, reason, { pause = false } = {}) {
  const now = new Date();
  await db().runTransaction(async (tx) => {
    const deliveryRef = DELIVERY_DOC(key);
    const scheduleRef = SCHEDULE_DOC(uid);
    const userRef = USER_DOC(uid);
    const deliverySnapshot = await tx.get(deliveryRef);
    const scheduleSnapshot = await tx.get(scheduleRef);
    const userSnapshot = await tx.get(userRef);
    const delivery = deliverySnapshot.exists ? deliverySnapshot.data() || {} : {};
    if (!deliverySnapshot.exists || delivery.uid !== uid || delivery.state !== 'sending') return;
    tx.set(deliveryRef, { state: 'skipped', skipReason: reason, leaseUntil: null, updatedAt: now }, { merge: true });
    if (pause) {
      const patch = { state: 'paused_auto', pauseReason: reason, nextSendAt: null, updatedAt: now };
      if (scheduleSnapshot.exists) tx.delete(scheduleRef);
      if (userSnapshot.exists) tx.set(userRef, patch, { merge: true });
    }
  });
}

async function pauseIneligibleLearningReminder(uid, schedule, reason) {
  const now = new Date();
  let applied = false;
  await db().runTransaction(async (tx) => {
    const scheduleRef = SCHEDULE_DOC(uid);
    const userRef = USER_DOC(uid);
    const [scheduleSnapshot, userSnapshot] = await Promise.all([
      tx.get(scheduleRef),
      tx.get(userRef),
    ]);
    if (!scheduleSnapshot.exists || !userSnapshot.exists) return;
    const currentSchedule = scheduleSnapshot.data() || {};
    const currentUser = userSnapshot.data() || {};
    if (currentSchedule.programId !== schedule.programId
      || currentUser.programId !== schedule.programId
      || currentSchedule.state !== STATUS_ACTIVE
      || currentUser.state !== STATUS_ACTIVE) return;
    tx.delete(scheduleRef);
    tx.set(userRef, {
      state: 'paused_auto',
      pauseReason: reason,
      nextSendAt: null,
      updatedAt: now,
    }, { merge: true });
    applied = true;
  });
  return applied
    ? { state: 'paused_auto', reason }
    : { state: 'not_scheduled' };
}

async function claimLearningReminderDelivery(uid, authUser, candidate, signals, now = new Date()) {
  let claim;
  await db().runTransaction(async (tx) => {
    const scheduleRef = SCHEDULE_DOC(uid);
    const userRef = USER_DOC(uid);
    const deletionSnapshot = await tx.get(privacyDeletionJobDoc(uid));
    const scheduleSnapshot = await tx.get(scheduleRef);
    const userSnapshot = await tx.get(userRef);
    if (deletionSnapshot.exists) {
      claim = { state: 'deletion_pending' };
      return;
    }
    if (!scheduleSnapshot.exists || !userSnapshot.exists) {
      claim = { state: 'not_scheduled' };
      return;
    }
    const schedule = scheduleSnapshot.data() || {};
    const user = userSnapshot.data() || {};
    const recipientChanged = schedule.recipientHash !== authUser.recipientHash
      || user.recipientHash !== authUser.recipientHash;
    const consentStale = schedule.programId !== user.programId
      || user.consentVersion !== LEARNING_REMINDER_CONSENT_VERSION;
    if (schedule.state !== STATUS_ACTIVE || user.state !== STATUS_ACTIVE) {
      claim = { state: 'ineligible' };
      return;
    }
    if (recipientChanged || consentStale) {
      const reason = recipientChanged ? 'recipient_changed' : 'consent_stale';
      tx.delete(scheduleRef);
      tx.set(userRef, {
        state: 'paused_auto',
        pauseReason: reason,
        nextSendAt: null,
        updatedAt: now,
      }, { merge: true });
      claim = { state: 'paused_auto', reason };
      return;
    }
    if (dateMillis(schedule.nextSendAt) > now.getTime() || !cadenceAllows(schedule, now.getTime())) {
      claim = { state: 'not_due' };
      return;
    }
    const ageMs = now.getTime() - dateMillis(schedule.startedAt || user.startedAt);
    if (ageMs >= AUTO_PAUSE_AGE_MS || Number(schedule.unansweredSendCount || 0) >= 3) {
      const pauseReason = ageMs >= AUTO_PAUSE_AGE_MS ? 'thirty_day_limit' : 'three_unanswered';
      tx.delete(scheduleRef);
      tx.set(userRef, { state: 'paused_auto', pauseReason, nextSendAt: null, updatedAt: now }, { merge: true });
      claim = { state: 'paused_auto', reason: pauseReason };
      return;
    }
    const key = deliveryKey(uid, schedule.programId, candidate);
    const deliveryRef = DELIVERY_DOC(key);
    const deliverySnapshot = await tx.get(deliveryRef);
    const prior = deliverySnapshot.exists ? deliverySnapshot.data() || {} : {};
    if (['sent', 'delivered', 'failed', 'suppressed'].includes(prior.state)) {
      claim = { state: 'duplicate' };
      return;
    }
    if (prior.state === 'sending' && dateMillis(prior.leaseUntil) > now.getTime()) {
      claim = { state: 'leased' };
      return;
    }
    if (prior.state === 'sending'
      && dateMillis(prior.createdAt)
      && now.getTime() - dateMillis(prior.createdAt) >= IDEMPOTENCY_RECOVERY_MS) {
      tx.set(deliveryRef, {
        state: 'uncertain',
        failureCode: 'idempotency_window_expired',
        leaseUntil: null,
        updatedAt: now,
      }, { merge: true });
      tx.delete(scheduleRef);
      tx.set(userRef, {
        state: 'paused_auto',
        pauseReason: 'provider_uncertain',
        nextSendAt: null,
        updatedAt: now,
      }, { merge: true });
      claim = { state: 'paused_auto', reason: 'provider_uncertain' };
      return;
    }
    const unansweredBefore = dateMillis(schedule.lastSentAt)
      && Number(signals.lastCompletedAtMs || 0) > dateMillis(schedule.lastSentAt)
      ? 0
      : Math.max(0, Number(schedule.unansweredSendCount || 0));
    const row = {
      uid,
      programId: schedule.programId,
      reason: candidate.reason,
      bucket: candidate.bucket,
      contentVersion: LEARNING_REMINDER_CONTENT_VERSION,
      recipientHash: authUser.recipientHash,
      state: 'sending',
      leaseUntil: new Date(now.getTime() + SEND_LEASE_MS),
      providerIdempotencyKey: prior.providerIdempotencyKey || providerIdempotencyKey(key),
      createdAt: prior.createdAt || now,
      updatedAt: now,
    };
    tx.set(deliveryRef, row, { merge: true });
    recordExternalRefInTransaction(tx, uid, {
      path: deliveryRef.path,
      kind: 'learning_reminder_delivery',
    });
    claim = {
      state: 'claimed',
      key,
      schedule,
      user,
      unansweredBefore,
      providerIdempotencyKey: row.providerIdempotencyKey,
    };
  });
  return claim;
}

async function authorizeProviderPayload(uid, key, authUser, candidate, payloadHash) {
  let outcome = { allowed: false, reason: 'state_changed' };
  await db().runTransaction(async (tx) => {
    const deletionSnapshot = await tx.get(privacyDeletionJobDoc(uid));
    const deliverySnapshot = await tx.get(DELIVERY_DOC(key));
    const scheduleSnapshot = await tx.get(SCHEDULE_DOC(uid));
    const userSnapshot = await tx.get(USER_DOC(uid));
    if (deletionSnapshot.exists || !deliverySnapshot.exists
      || !scheduleSnapshot.exists || !userSnapshot.exists) return;
    const delivery = deliverySnapshot.data() || {};
    const schedule = scheduleSnapshot.data() || {};
    const user = userSnapshot.data() || {};
    const allowed = delivery.uid === uid
      && delivery.state === 'sending'
      && dateMillis(delivery.leaseUntil) > Date.now()
      && delivery.reason === candidate.reason
      && delivery.bucket === candidate.bucket
      && schedule.state === STATUS_ACTIVE
      && user.state === STATUS_ACTIVE
      && schedule.programId === delivery.programId
      && user.programId === delivery.programId
      && schedule.recipientHash === authUser.recipientHash
      && user.recipientHash === authUser.recipientHash;
    if (!allowed) return;
    if (delivery.providerPayloadHash && delivery.providerPayloadHash !== payloadHash) {
      const now = new Date();
      tx.set(DELIVERY_DOC(key), {
        state: 'uncertain',
        failureCode: 'provider_payload_changed',
        leaseUntil: null,
        updatedAt: now,
      }, { merge: true });
      tx.delete(SCHEDULE_DOC(uid));
      tx.set(USER_DOC(uid), {
        state: 'paused_auto',
        pauseReason: 'provider_payload_changed',
        nextSendAt: null,
        updatedAt: now,
      }, { merge: true });
      outcome = { allowed: false, reason: 'provider_payload_changed' };
      return;
    }
    if (!delivery.providerPayloadHash) {
      tx.set(DELIVERY_DOC(key), { providerPayloadHash: payloadHash, updatedAt: new Date() }, { merge: true });
    }
    outcome = { allowed: true };
  });
  return outcome;
}

async function persistTokenForDelivery(uid, programId, token) {
  const now = new Date();
  const hash = sha256(token);
  await db().runTransaction(async (tx) => {
    const ref = TOKEN_DOC(hash);
    const deletionSnapshot = await tx.get(privacyDeletionJobDoc(uid));
    const snapshot = await tx.get(ref);
    if (deletionSnapshot.exists) throw accountDeletionPendingError();
    const current = snapshot.exists ? snapshot.data() || {} : {};
    if (snapshot.exists && (current.uid !== uid || current.programId !== programId)) {
      throw httpError('unsubscribe_token_collision', 500);
    }
    tx.set(ref, {
      uid,
      programId,
      createdAt: current.createdAt || now,
      lastIssuedAt: now,
      expiresAt: new Date(now.getTime() + TOKEN_TTL_MS),
    }, { merge: true });
    recordExternalRefInTransaction(tx, uid, {
      path: ref.path,
      kind: 'learning_reminder_unsubscribe_token',
    });
  });
}

async function settleProviderFailure(uid, key, code) {
  const now = new Date();
  await db().runTransaction(async (tx) => {
    const deliverySnapshot = await tx.get(DELIVERY_DOC(key));
    const scheduleSnapshot = await tx.get(SCHEDULE_DOC(uid));
    const userSnapshot = await tx.get(USER_DOC(uid));
    if (!deliverySnapshot.exists) return;
    tx.set(DELIVERY_DOC(key), {
      state: 'uncertain',
      failureCode: String(code || 'provider_error').slice(0, 80),
      leaseUntil: null,
      updatedAt: now,
    }, { merge: true });
    if (scheduleSnapshot.exists) tx.delete(SCHEDULE_DOC(uid));
    if (userSnapshot.exists) {
      tx.set(USER_DOC(uid), {
        state: 'paused_auto',
        pauseReason: 'provider_uncertain',
        nextSendAt: null,
        updatedAt: now,
      }, { merge: true });
    }
  });
}

async function autoPauseExpiredSchedule(uid, schedule, now = new Date()) {
  const ageExceeded = now.getTime() - dateMillis(schedule.startedAt) >= AUTO_PAUSE_AGE_MS;
  const unansweredExceeded = Number(schedule.unansweredSendCount || 0) >= 3;
  if (!ageExceeded && !unansweredExceeded) return null;
  const pauseReason = ageExceeded ? 'thirty_day_limit' : 'three_unanswered';
  let applied = false;
  await db().runTransaction(async (tx) => {
    const deletionSnapshot = await tx.get(privacyDeletionJobDoc(uid));
    const scheduleSnapshot = await tx.get(SCHEDULE_DOC(uid));
    const userSnapshot = await tx.get(USER_DOC(uid));
    if (deletionSnapshot.exists) return;
    if (!scheduleSnapshot.exists || !userSnapshot.exists) return;
    const currentSchedule = scheduleSnapshot.data() || {};
    const currentUser = userSnapshot.data() || {};
    if (currentSchedule.programId !== schedule.programId
      || currentSchedule.state !== STATUS_ACTIVE
      || currentUser.programId !== schedule.programId
      || currentUser.state !== STATUS_ACTIVE) return;
    tx.delete(SCHEDULE_DOC(uid));
    tx.set(USER_DOC(uid), {
      state: 'paused_auto',
      pauseReason,
      nextSendAt: null,
      updatedAt: now,
    }, { merge: true });
    applied = true;
  });
  return applied ? { state: 'paused_auto', reason: pauseReason } : { state: 'not_scheduled' };
}

export async function deliverLearningReminder(uid) {
  requireSendReady();
  const scheduleSnapshot = await SCHEDULE_DOC(uid).get();
  if (!scheduleSnapshot.exists) return { state: 'not_scheduled' };
  const schedule = scheduleSnapshot.data() || {};
  if (schedule.state !== STATUS_ACTIVE || dateMillis(schedule.nextSendAt) > Date.now()) {
    return { state: 'not_due' };
  }
  const autoPause = await autoPauseExpiredSchedule(uid, schedule);
  if (autoPause) return autoPause;
  let authUser;
  try {
    authUser = await eligibleAuthUser(uid);
  } catch (error) {
    const pauseReasons = new Map([
      ['account_disabled', 'account_disabled'],
      ['account_email_missing', 'account_email_missing'],
      ['verified_email_required', 'email_unverified'],
      ['learning_reminder_recipient_suppressed', 'recipient_suppressed'],
    ]);
    const pauseReason = pauseReasons.get(error?.message);
    if (!pauseReason) throw error;
    return pauseIneligibleLearningReminder(uid, schedule, pauseReason);
  }
  const initialSignals = await readLearningReminderSignals(uid, schedule);
  const initialCandidate = selectLearningReminderCandidate(initialSignals);
  if (!initialCandidate) {
    const nextSendAt = nextCadenceSendAt({
      now: new Date(Date.now() + DAY_MS),
      timezone: schedule.timezone,
      preferredHour: schedule.preferredHour,
      preferredWeekday: schedule.preferredWeekday,
      frequency: schedule.frequency,
      recentSentAtMs: schedule.recentSentAtMs,
    });
    await db().runTransaction(async (tx) => {
      const live = await tx.get(SCHEDULE_DOC(uid));
      const user = await tx.get(USER_DOC(uid));
      if (!live.exists || live.data()?.programId !== schedule.programId) return;
      tx.set(SCHEDULE_DOC(uid), { nextSendAt, updatedAt: new Date() }, { merge: true });
      if (user.exists && user.data()?.programId === schedule.programId) {
        tx.set(USER_DOC(uid), { nextSendAt, updatedAt: new Date() }, { merge: true });
      }
    });
    return { state: 'no_candidate' };
  }
  const claim = await claimLearningReminderDelivery(
    uid,
    authUser,
    initialCandidate,
    initialSignals,
  );
  if (claim.state !== 'claimed') return claim;

  const unsubscribeToken = tokenFor(uid, claim.schedule.programId);
  await persistTokenForDelivery(uid, claim.schedule.programId, unsubscribeToken);
  const email = renderLearningReminderEmail({
    reason: initialCandidate.reason,
    locale: claim.schedule.locale,
    unsubscribeToken,
  });
  const configuration = learningReminderConfiguration();
  const providerPayload = {
    from: configuration.sender,
    to: [authUser.email],
    replyTo: HABLAYA_SUPPORT_EMAIL,
    subject: email.subject,
    text: email.text,
    html: email.html,
    headers: {
      'List-Unsubscribe': `<${email.unsubscribeUrl}>`,
      'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click',
    },
    tags: [
      { name: 'campaign', value: 'learning-reminders' },
      { name: 'reason', value: initialCandidate.reason },
      { name: 'delivery_key', value: claim.key },
    ],
  };

  // Provider-side revalidation is intentionally repeated after token/render
  // work. The final transaction is the last operation before Resend.
  const currentAuthUser = await eligibleAuthUser(uid);
  const currentSignals = await readLearningReminderSignals(uid, claim.schedule);
  const currentCandidate = selectLearningReminderCandidate(currentSignals);
  if (currentAuthUser.recipientHash !== authUser.recipientHash
    || !currentCandidate
    || currentCandidate.reason !== initialCandidate.reason
    || currentCandidate.bucket !== initialCandidate.bucket) {
    await cancelClaim(uid, claim.key, 'candidate_changed');
    return { state: 'revalidated_out' };
  }
  const authorization = await authorizeProviderPayload(
    uid,
    claim.key,
    currentAuthUser,
    currentCandidate,
    sha256(JSON.stringify(providerPayload)),
  );
  if (!authorization.allowed) {
    if (authorization.reason === 'provider_payload_changed') {
      return { state: 'paused_auto', reason: authorization.reason };
    }
    await cancelClaim(uid, claim.key, authorization.reason);
    return { state: 'revalidated_out' };
  }
  const revalidatedUnansweredBefore = dateMillis(claim.schedule.lastSentAt)
    && Number(currentSignals.lastCompletedAtMs || 0) > dateMillis(claim.schedule.lastSentAt)
    ? 0
    : claim.unansweredBefore;

  let response;
  try {
    response = await new Resend(requiredSecret('RESEND_API_KEY')).emails.send(providerPayload, {
      idempotencyKey: claim.providerIdempotencyKey,
    });
  } catch (error) {
    await settleProviderFailure(uid, claim.key, error?.name || 'provider_transport_error');
    const providerError = httpError('learning_reminder_provider_error', 502);
    providerError.deliveryState = 'paused_auto';
    throw providerError;
  }
  if (response?.error || !response?.data?.id) {
    await settleProviderFailure(uid, claim.key, response?.error?.name || 'provider_response_invalid');
    const providerError = httpError('learning_reminder_provider_error', 502);
    providerError.deliveryState = 'paused_auto';
    throw providerError;
  }

  const providerId = String(response.data.id);
  const now = new Date();
  let result = { state: 'sent', providerId };
  await db().runTransaction(async (tx) => {
    const deletionSnapshot = await tx.get(privacyDeletionJobDoc(uid));
    const deliverySnapshot = await tx.get(DELIVERY_DOC(claim.key));
    const scheduleSnapshot = await tx.get(SCHEDULE_DOC(uid));
    const userSnapshot = await tx.get(USER_DOC(uid));
    const providerSnapshot = await tx.get(PROVIDER_DOC(providerId));
    if (deletionSnapshot.exists || !deliverySnapshot.exists) {
      result = { state: 'sent', providerId, ignored: true, reason: 'account_deletion_pending' };
      return;
    }
    const liveDelivery = deliverySnapshot.data() || {};
    const liveSchedule = scheduleSnapshot.exists ? scheduleSnapshot.data() || {} : null;
    const liveUser = userSnapshot.exists ? userSnapshot.data() || {} : null;
    if (liveDelivery.uid !== uid || liveDelivery.programId !== claim.schedule.programId) {
      throw httpError('learning_reminder_delivery_mapping_invalid', 503);
    }
    if (providerSnapshot.exists) {
      const mapping = providerSnapshot.data() || {};
      if (mapping.deliveryKey !== claim.key || mapping.uid !== uid) {
        throw httpError('learning_reminder_provider_mapping_invalid', 503);
      }
    }
    if (!['delivered', 'failed', 'suppressed'].includes(liveDelivery.state)) {
      tx.set(DELIVERY_DOC(claim.key), {
        state: 'sent',
        providerId,
        sentAt: now,
        leaseUntil: null,
        updatedAt: now,
      }, { merge: true });
    }
    if (!providerSnapshot.exists) {
      tx.set(PROVIDER_DOC(providerId), {
        deliveryKey: claim.key,
        uid,
        createdAt: now,
      }, { merge: false });
    }
    recordExternalRefInTransaction(tx, uid, {
      path: PROVIDER_DOC(providerId).path,
      kind: 'learning_reminder_provider_delivery',
    });
    if (!liveSchedule || !liveUser
      || liveSchedule.programId !== claim.schedule.programId
      || liveUser.programId !== claim.schedule.programId
      || liveSchedule.state !== STATUS_ACTIVE
      || liveUser.state !== STATUS_ACTIVE) {
      result = { state: 'sent', providerId, advanced: false };
      return;
    }
    const recentSentAtMs = [
      ...(Array.isArray(liveSchedule.recentSentAtMs) ? liveSchedule.recentSentAtMs : []),
      now.getTime(),
    ].map(Number).filter((value) => Number.isFinite(value) && value > now.getTime() - 7 * DAY_MS).slice(-8);
    const unansweredSendCount = revalidatedUnansweredBefore + 1;
    const mustPause = unansweredSendCount >= 3
      || now.getTime() - dateMillis(liveSchedule.startedAt) >= AUTO_PAUSE_AGE_MS;
    if (mustPause) {
      const pauseReason = unansweredSendCount >= 3 ? 'three_unanswered' : 'thirty_day_limit';
      tx.delete(SCHEDULE_DOC(uid));
      tx.set(USER_DOC(uid), {
        state: 'paused_auto',
        pauseReason,
        unansweredSendCount,
        recentSentAtMs,
        lastSentAt: now,
        nextSendAt: null,
        updatedAt: now,
      }, { merge: true });
      result = { state: 'sent', providerId, advanced: false, paused: true, pauseReason };
      return;
    }
    const nextSendAt = nextCadenceSendAt({
      now,
      timezone: liveSchedule.timezone,
      preferredHour: liveSchedule.preferredHour,
      preferredWeekday: liveSchedule.preferredWeekday,
      frequency: liveSchedule.frequency,
      recentSentAtMs,
    });
    const patch = {
      recentSentAtMs,
      unansweredSendCount,
      lastSentAt: now,
      lastCandidateReason: initialCandidate.reason,
      nextSendAt,
      updatedAt: now,
    };
    tx.set(SCHEDULE_DOC(uid), patch, { merge: true });
    tx.set(USER_DOC(uid), patch, { merge: true });
    result = { state: 'sent', providerId, advanced: true };
  });
  return result;
}

export async function dispatchDueLearningReminders({ limit = LEARNING_REMINDER_DISPATCH_LIMIT } = {}) {
  const configuration = learningReminderConfiguration();
  if (!configuration.requested) {
    return { enabled: false, attempted: 0, sent: 0, skipped: 0, failed: 0 };
  }
  requireSendReady();
  // Firestore TTL owns token cleanup. Unsubscribe validation independently
  // rejects expired tokens, so dispatch does not require an expiresAt index.
  const cappedLimit = Math.min(
    LEARNING_REMINDER_DISPATCH_LIMIT,
    Math.max(1, Number(limit) || LEARNING_REMINDER_DISPATCH_LIMIT),
  );
  const due = await db().collection('learningReminderSchedules')
    .where('state', '==', STATUS_ACTIVE)
    .where('nextSendAt', '<=', new Date())
    .orderBy('nextSendAt', 'asc')
    .limit(cappedLimit)
    .get();
  const summary = { enabled: true, attempted: due.size, sent: 0, skipped: 0, failed: 0 };
  for (const row of due.docs || []) {
    try {
      const sent = await deliverLearningReminder(row.id);
      if (sent.state === 'sent') summary.sent += 1;
      else summary.skipped += 1;
    } catch {
      summary.failed += 1;
    }
  }
  return summary;
}

const RESEND_EVENT_TYPES = new Set([
  'email.delivered',
  'email.bounced',
  'email.complained',
  'email.suppressed',
  'email.failed',
]);
const STOP_EVENT_TYPES = new Set(['email.bounced', 'email.complained', 'email.suppressed']);

function eventPrecedence(type) {
  if (STOP_EVENT_TYPES.has(type)) return 3;
  if (type === 'email.failed') return 2;
  if (type === 'email.delivered') return 1;
  return 0;
}

function taggedDeliveryKey(event) {
  const tags = event?.data?.tags;
  const value = Array.isArray(tags)
    ? tags.find((tag) => tag?.name === 'delivery_key')?.value
    : tags?.delivery_key;
  const normalized = String(value || '').trim();
  return /^[A-Za-z0-9_-]{40}$/.test(normalized) ? normalized : '';
}

function taggedCampaign(event) {
  const tags = event?.data?.tags;
  return String(Array.isArray(tags)
    ? tags.find((tag) => tag?.name === 'campaign')?.value
    : tags?.campaign || '').trim();
}

export async function applyLearningReminderResendWebhook(event, { eventId = '' } = {}) {
  const type = String(event?.type || '');
  const providerId = String(event?.data?.email_id || '').trim();
  if (!providerId || !RESEND_EVENT_TYPES.has(type)) return { ignored: true };
  const providerSnapshot = await PROVIDER_DOC(providerId).get();
  let mapping = providerSnapshot.exists ? providerSnapshot.data() || {} : null;
  let mappingFromTags = false;
  if (!mapping) {
    if (taggedCampaign(event) !== 'learning-reminders') return { ignored: true };
    const key = taggedDeliveryKey(event);
    if (!key) throw httpError('learning_reminder_provider_mapping_pending', 503);
    const deliverySnapshot = await DELIVERY_DOC(key).get();
    const delivery = deliverySnapshot.exists ? deliverySnapshot.data() || {} : null;
    if (!delivery?.uid) throw httpError('learning_reminder_provider_mapping_pending', 503);
    mapping = { deliveryKey: key, uid: delivery.uid };
    mappingFromTags = true;
  }
  const { deliveryKey: key, uid } = mapping;
  if (!key || !uid) throw httpError('learning_reminder_provider_mapping_invalid', 503);
  const eventAtMs = dateMillis(event?.created_at);
  if (!eventAtMs) throw httpError('invalid_provider_event_time', 400);
  const normalizedEventId = String(eventId || '').trim().slice(0, 200);
  const now = new Date();
  const nextState = type === 'email.delivered' ? 'delivered'
    : type === 'email.failed' ? 'failed' : 'suppressed';
  let outcome = { ignored: false, state: nextState };
  await db().runTransaction(async (tx) => {
    const deliveryRef = DELIVERY_DOC(key);
    const userRef = USER_DOC(uid);
    const scheduleRef = SCHEDULE_DOC(uid);
    const providerRef = PROVIDER_DOC(providerId);
    const deletionSnapshot = await tx.get(privacyDeletionJobDoc(uid));
    const deliverySnapshot = await tx.get(deliveryRef);
    const userSnapshot = await tx.get(userRef);
    const scheduleSnapshot = await tx.get(scheduleRef);
    const liveProviderSnapshot = await tx.get(providerRef);
    if (deletionSnapshot.exists) {
      outcome = { ignored: true, reason: 'account_deletion_pending' };
      return;
    }
    if (!deliverySnapshot.exists) throw httpError('learning_reminder_delivery_mapping_pending', 503);
    const delivery = deliverySnapshot.data() || {};
    if (delivery.uid !== uid) throw httpError('learning_reminder_delivery_mapping_invalid', 503);
    if (liveProviderSnapshot.exists) {
      const liveMapping = liveProviderSnapshot.data() || {};
      if (liveMapping.deliveryKey !== key || liveMapping.uid !== uid) {
        throw httpError('learning_reminder_provider_mapping_invalid', 503);
      }
    }
    if (normalizedEventId && delivery.providerEventId === normalizedEventId) {
      outcome = { ignored: false, duplicate: true, state: delivery.state || nextState };
      return;
    }
    const previousAt = dateMillis(delivery.providerEventAt);
    const previousPrecedence = eventPrecedence(delivery.providerEvent);
    if (previousAt > eventAtMs
      || (previousAt === eventAtMs && previousPrecedence >= eventPrecedence(type))
      || (previousPrecedence === 3 && eventPrecedence(type) < 3)) {
      outcome = { ignored: false, stale: true, state: delivery.state || nextState };
      return;
    }
    tx.set(deliveryRef, {
      state: nextState,
      providerEvent: type,
      providerEventAt: new Date(eventAtMs),
      providerEventReceivedAt: now,
      ...(normalizedEventId ? { providerEventId: normalizedEventId } : {}),
      updatedAt: now,
    }, { merge: true });
    if (!liveProviderSnapshot.exists && mappingFromTags) {
      tx.set(providerRef, { deliveryKey: key, uid, createdAt: now }, { merge: false });
    }
    recordExternalRefInTransaction(tx, uid, {
      path: providerRef.path,
      kind: 'learning_reminder_provider_delivery',
    });
    const user = userSnapshot.exists ? userSnapshot.data() || {} : null;
    const schedule = scheduleSnapshot.exists ? scheduleSnapshot.data() || {} : null;
    const sameCurrentRecipient = delivery.recipientHash
      && user?.recipientHash === delivery.recipientHash;
    const sameCurrentProgram = user?.programId === delivery.programId;
    if (STOP_EVENT_TYPES.has(type) && userSnapshot.exists
      && (sameCurrentProgram || sameCurrentRecipient)) {
      tx.set(userRef, {
        state: 'suppressed',
        stopReason: type,
        suppressedAt: now,
        neverAsk: true,
        nextSendAt: null,
        updatedAt: now,
      }, { merge: true });
      if (scheduleSnapshot.exists
        && (schedule?.programId === delivery.programId
          || (delivery.recipientHash && schedule?.recipientHash === delivery.recipientHash))) {
        tx.delete(scheduleRef);
      }
    } else if (type === 'email.failed' && userSnapshot.exists && sameCurrentProgram) {
      tx.set(userRef, {
        state: 'paused_auto',
        pauseReason: 'provider_failed',
        nextSendAt: null,
        updatedAt: now,
      }, { merge: true });
      if (scheduleSnapshot.exists && schedule?.programId === delivery.programId) tx.delete(scheduleRef);
    }
  });
  return outcome;
}

export const __learningReminderTest = {
  CADENCE,
  DAY_MS,
  EMAIL_COPY,
  PROMPT_COOLDOWN_MS,
  PROMPT_LONG_SNOOZE_MS,
  SEND_WINDOW_END,
  SEND_WINDOW_START,
  dateMillis,
  deliveryKey,
  normalizeFrequency,
  normalizePreferredHour,
  normalizeTimezone,
  topicQuestResume,
  activeMissionResume,
};
