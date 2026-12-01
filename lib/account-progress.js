// Account-wide progress authority.
//
// CEFR, mastery, skills, vocabulary, and course state remain under a language
// track. Lifetime XP, streak, the daily XP goal, and the account level derived
// from XP are shared by every track and live at users/{uid}/progress/summary.

import { FieldValue } from 'firebase-admin/firestore';
import { db } from './firebase-admin.js';

export const ACCOUNT_PROGRESS_VERSION = 1;

export function accountProgressPath(uid) {
  return `users/${uid}/progress/summary`;
}

export function accountEventPath(uid, eventId) {
  return `users/${uid}/events/${eventId}`;
}

export function accountDailyXpPath(uid, day) {
  return `users/${uid}/dailyXp/${day}`;
}

function nonNegative(value, fallback = 0) {
  const number = Number(value);
  return Number.isFinite(number) ? Math.max(0, number) : fallback;
}

function positiveGoal(value, fallback = 50) {
  const number = Number(value);
  return Number.isFinite(number) && number > 0 ? number : fallback;
}

function dayKey(value) {
  return /^\d{4}-\d{2}-\d{2}$/.test(String(value || '')) ? String(value) : '';
}

function activitySeed(account = {}, track = {}) {
  const accountDay = dayKey(account.lastActiveDay);
  const trackDay = dayKey(track.lastActiveDay);
  if (accountDay > trackDay) return account;
  if (trackDay > accountDay) return track;
  return {
    lastActiveDay: accountDay || trackDay,
    streak: Math.max(nonNegative(account.streak), nonNegative(track.streak)),
    dailyXp: Math.max(nonNegative(account.dailyXp), nonNegative(track.dailyXp)),
  };
}

export function isAccountProgress(value = {}) {
  return Number(value?.accountProgressVersion) >= ACCOUNT_PROGRESS_VERSION;
}

/**
 * Build the account authority from an existing authority document or from the
 * pre-migration root/track summaries. Migration intentionally uses the maximum
 * lifetime XP instead of summing summaries: older deployments mirrored some
 * values between paths, so summing could manufacture XP.
 */
export function seedAccountProgress(account = {}, track = {}, { language = '' } = {}) {
  if (isAccountProgress(account)) {
    return {
      accountProgressVersion: ACCOUNT_PROGRESS_VERSION,
      accountScope: 'account',
      xp: nonNegative(account.xp),
      streak: nonNegative(account.streak),
      dailyXp: nonNegative(account.dailyXp),
      dailyGoalXp: positiveGoal(account.dailyGoalXp, 50),
      dailyGoalsMet: nonNegative(account.dailyGoalsMet),
      lastActiveDay: dayKey(account.lastActiveDay),
      streakFreezesAvailable: nonNegative(account.streakFreezesAvailable, 2),
      streakFreezesUsed: nonNegative(account.streakFreezesUsed),
      lastFreezeRequestId: String(account.lastFreezeRequestId || '').slice(0, 80),
      lastStreakFreezeAt: account.lastStreakFreezeAt || null,
      lastEvent: String(account.lastEvent || '').slice(0, 48),
      migratedFromLanguage: String(account.migratedFromLanguage || '').slice(0, 16),
    };
  }

  const activity = activitySeed(account, track);
  return {
    accountProgressVersion: ACCOUNT_PROGRESS_VERSION,
    accountScope: 'account',
    xp: Math.max(nonNegative(account.xp), nonNegative(track.xp)),
    streak: nonNegative(activity.streak),
    dailyXp: nonNegative(activity.dailyXp),
    dailyGoalXp: positiveGoal(account.dailyGoalXp, positiveGoal(track.dailyGoalXp, 50)),
    dailyGoalsMet: Math.max(nonNegative(account.dailyGoalsMet), nonNegative(track.dailyGoalsMet)),
    lastActiveDay: dayKey(activity.lastActiveDay),
    streakFreezesAvailable: nonNegative(
      account.streakFreezesAvailable,
      nonNegative(track.streakFreezesAvailable, 2),
    ),
    streakFreezesUsed: Math.max(
      nonNegative(account.streakFreezesUsed),
      nonNegative(track.streakFreezesUsed),
    ),
    lastFreezeRequestId: String(
      account.lastFreezeRequestId || track.lastFreezeRequestId || '',
    ).slice(0, 80),
    lastStreakFreezeAt: account.lastStreakFreezeAt || track.lastStreakFreezeAt || null,
    lastEvent: String(account.lastEvent || track.lastEvent || '').slice(0, 48),
    migratedFromLanguage: String(language || account.targetLanguage || track.targetLanguage || '').slice(0, 16),
  };
}

export function accountProgressFields(value = {}) {
  const normalized = seedAccountProgress(value);
  return {
    accountProgressVersion: normalized.accountProgressVersion,
    accountScope: normalized.accountScope,
    xp: normalized.xp,
    streak: normalized.streak,
    dailyXp: normalized.dailyXp,
    dailyGoalXp: normalized.dailyGoalXp,
    dailyGoalsMet: normalized.dailyGoalsMet,
    lastActiveDay: normalized.lastActiveDay,
    streakFreezesAvailable: normalized.streakFreezesAvailable,
    streakFreezesUsed: normalized.streakFreezesUsed,
    lastFreezeRequestId: normalized.lastFreezeRequestId,
    lastStreakFreezeAt: normalized.lastStreakFreezeAt,
    lastEvent: normalized.lastEvent,
    migratedFromLanguage: normalized.migratedFromLanguage,
  };
}

export function overlayAccountProgress(trackSummary = {}, accountSummary = {}) {
  const account = seedAccountProgress(accountSummary, trackSummary);
  return {
    ...(trackSummary && typeof trackSummary === 'object' ? trackSummary : {}),
    ...accountProgressFields(account),
    // Explicit aliases make the public meaning clear while existing clients
    // continue to consume `xp` and `level`.
    lifetimeXp: account.xp,
  };
}

/**
 * Lazily and idempotently establishes the root account authority. The
 * transaction prevents simultaneous first reads in two languages from
 * repeatedly replacing the migration seed.
 */
export async function ensureAccountProgressSummary({
  uid,
  language = '',
  trackSummary = {},
} = {}) {
  if (!uid) return seedAccountProgress({}, trackSummary, { language });
  const database = db();
  const ref = database.doc(accountProgressPath(uid));
  const initialSnap = await ref.get();
  const initial = initialSnap.exists ? (initialSnap.data() || {}) : {};
  if (isAccountProgress(initial)) return seedAccountProgress(initial);

  const migrate = (current) => ({
    ...seedAccountProgress(current, trackSummary, { language }),
    migratedAt: FieldValue.serverTimestamp(),
    updatedAt: FieldValue.serverTimestamp(),
  });

  if (typeof database.runTransaction !== 'function') {
    const seeded = migrate(initial);
    if (typeof ref.set === 'function') await ref.set(seeded, { merge: true });
    return seedAccountProgress(seeded);
  }

  return database.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    const current = snap.exists ? (snap.data() || {}) : {};
    if (isAccountProgress(current)) return seedAccountProgress(current);
    const seeded = migrate(current);
    tx.set(ref, seeded, { merge: true });
    return seedAccountProgress(seeded);
  });
}
