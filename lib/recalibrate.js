// Passive recalibration of the user's CEFR level.
//
// v1 used a pure engagement proxy (days-at-level + daily-goals-met) which
// silently graduated learners who'd grinded XP without ever proving
// comprehension. v2 (this file) gates level changes on actual graded
// outcomes from the correctness store (lib/correctness.js). The engagement
// gates are still required — we don't promote a learner who's only been
// active for three days even if they ace 100% — but the new correctness
// gate is the one that prevents false promotions.
//
// Promotion criteria:
//   1. CEFR level is A1..C1 (not C2).
//   2. ≥ MIN_DAYS_AT_LEVEL days at the current level.
//   3. ≥ MIN_DAILY_GOALS_MET daily-goals met (engagement floor).
//   4. NEW: ≥ MIN_GRADED_FOR_DECISION graded items recorded.
//   5. NEW: rolling correctness rate ≥ PROMOTION_RATE.
//
//   Backwards-compat: users with NO correctness signal at all (legacy
//   accounts before this module shipped) fall through to the v1 engagement-
//   only path. New graded items push them onto the v2 path automatically.
//
// Demotion criteria (v2 — new):
//   1. CEFR level is A2..C2 (not A1).
//   2. ≥ MIN_GRADED_FOR_DECISION graded items.
//   3. Rolling correctness rate < DEMOTION_RATE.
//
//   Demotion is *gentle* — we set cefrLevelDemotionSuggestion and let the
//   frontend surface a soft "Want to revisit some basics?" CTA. We never
//   auto-demote.
//
// Wiring: api/progress.js calls maybeSuggestPromotion after each XP event
// as fire-and-forget. Graders (api/lessons.js, api/story.js, api/cafe.js,
// api/placement/*) call recordCorrectness from lib/correctness.js, also
// fire-and-forget, so the buffer fills up as the learner uses the app.

import { db } from './firebase-admin.js';
import { FieldValue } from 'firebase-admin/firestore';
import { getCorrectnessSummary } from './correctness.js';
import { isAllowedLang, pickAllowed } from './languages.js';
import { trackDocPath, trackSubdocPath } from './languageTracks.js';
import { HABLAYA_LEVELS } from './levels.js';

const BAND_ORDER = HABLAYA_LEVELS;
const MIN_DAYS_AT_LEVEL    = 21;
const MIN_DAILY_GOALS_MET  = 14;
const MIN_GRADED_FOR_DECISION = 30;
const PROMOTION_RATE = 0.75;
const DEMOTION_RATE  = 0.50;

function nextBand(current) {
  const i = BAND_ORDER.indexOf(current);
  if (i < 0 || i >= BAND_ORDER.length - 1) return null;
  return BAND_ORDER[i + 1];
}

function prevBand(current) {
  const i = BAND_ORDER.indexOf(current);
  if (i <= 0) return null;
  return BAND_ORDER[i - 1];
}

function daysSince(timestamp) {
  if (!timestamp) return Infinity;
  const ts = typeof timestamp.toMillis === 'function' ? timestamp.toMillis() : Number(timestamp);
  if (!Number.isFinite(ts)) return Infinity;
  return Math.max(0, Math.floor((Date.now() - ts) / 86400000));
}

// Pure function — given the inputs the side-effecting helper would fetch,
// decide whether a promotion suggestion is warranted. Easy to unit-test.
export function shouldSuggestPromotion({ profile, summary, correctness }) {
  const current = profile?.cefrLevel;
  if (!current || !BAND_ORDER.includes(current)) return null;
  const target = nextBand(current);
  if (!target) return null;
  if (profile.cefrLevelSuggestion === target) return null;
  if (profile.cefrSource === 'placement') {
    const days = daysSince(profile.cefrAssessedAt);
    if (days < MIN_DAYS_AT_LEVEL) return null;
  }
  // Engagement floor — must have actually shown up to learn.
  const dailyGoalsMet = Number(summary?.dailyGoalsMet) || 0;
  if (dailyGoalsMet < MIN_DAILY_GOALS_MET) return null;
  const days = daysSince(profile.cefrAssessedAt) || daysSince(profile.createdAt);
  if (days < MIN_DAYS_AT_LEVEL) return null;
  // Correctness gate. Once any graded data exists for this user, we require
  // the full window (≥30 items, ≥75% correct) before promoting. Users with
  // ZERO graded items fall through to the v1 engagement-only behaviour for
  // backwards compat with legacy accounts.
  const total30 = Number(correctness?.total30) || 0;
  const rate30  = Number(correctness?.rate30);
  if (total30 > 0) {
    if (total30 < MIN_GRADED_FOR_DECISION) return null;
    if (!Number.isFinite(rate30) || rate30 < PROMOTION_RATE) return null;
  }
  return target;
}

// Pure function — should we suggest a soft demotion ("review the basics")?
export function shouldSuggestDemotion({ profile, correctness }) {
  const current = profile?.cefrLevel;
  if (!current || !BAND_ORDER.includes(current)) return null;
  const target = prevBand(current);
  if (!target) return null;
  if (profile.cefrLevelDemotionSuggestion === target) return null;
  // Don't suggest demotion right after a placement test — the user just
  // self-rated, give them a chance to settle in before second-guessing.
  if (profile.cefrSource === 'placement') {
    const days = daysSince(profile.cefrAssessedAt);
    if (days < MIN_DAYS_AT_LEVEL) return null;
  }
  const total30 = Number(correctness?.total30) || 0;
  const rate30  = Number(correctness?.rate30);
  if (total30 < MIN_GRADED_FOR_DECISION) return null;
  if (!Number.isFinite(rate30)) return null;
  if (rate30 >= DEMOTION_RATE) return null;
  return target;
}

// Side-effecting helper. Reads profile + summary + correctness, computes
// promotion AND demotion suggestions, persists whichever has changed.
// Returns the promotion target (or null) for backwards-compat with the
// previous signature; demotion is best-effort and not surfaced via return.
function suggestionDocPath(uid, language) {
  return language && isAllowedLang(language)
    ? trackDocPath(uid, pickAllowed(language, 'en'))
    : `users/${uid}`;
}

function summaryDocPath(uid, language) {
  return language && isAllowedLang(language)
    ? trackSubdocPath(uid, pickAllowed(language, 'en'), 'progress', 'summary')
    : `users/${uid}/progress/summary`;
}

export async function maybeSuggestPromotion(uid, { language } = {}) {
  if (!uid) return null;
  const safeLanguage = language && isAllowedLang(language) ? pickAllowed(language, 'en') : null;
  try {
    const [userSnap, profileSnap, summarySnap, correctness] = await Promise.all([
      db().doc(`users/${uid}`).get(),
      db().doc(suggestionDocPath(uid, safeLanguage)).get(),
      db().doc(summaryDocPath(uid, safeLanguage)).get(),
      getCorrectnessSummary(uid, { language: safeLanguage }),
    ]);
    const userProfile = userSnap.exists ? userSnap.data() : {};
    const scopedProfile = profileSnap.exists ? profileSnap.data() : {};
    const profile = safeLanguage ? { ...userProfile, ...scopedProfile } : userProfile;
    const summary = summarySnap.exists ? summarySnap.data() : {};
    const updates = {};

    const promoteTarget = shouldSuggestPromotion({ profile, summary, correctness });
    if (promoteTarget && profile.cefrLevelSuggestion !== promoteTarget) {
      updates.cefrLevelSuggestion = promoteTarget;
      updates.cefrLevelSuggestionAt = FieldValue.serverTimestamp();
    }

    const demoteTarget = shouldSuggestDemotion({ profile, correctness });
    if (demoteTarget && profile.cefrLevelDemotionSuggestion !== demoteTarget) {
      updates.cefrLevelDemotionSuggestion = demoteTarget;
      updates.cefrLevelDemotionSuggestionAt = FieldValue.serverTimestamp();
    } else if (!demoteTarget && profile.cefrLevelDemotionSuggestion) {
      // User recovered (rate climbed back above DEMOTION_RATE). Clear the
      // banner so we don't keep nagging.
      updates.cefrLevelDemotionSuggestion = FieldValue.delete();
      updates.cefrLevelDemotionSuggestionAt = FieldValue.delete();
    }

    if (Object.keys(updates).length) {
      await db().doc(suggestionDocPath(uid, safeLanguage)).set(updates, { merge: true });
      if (safeLanguage && userProfile.activeTargetLanguage === safeLanguage) {
        await db().doc(`users/${uid}`).set(updates, { merge: true });
      }
    }
    return promoteTarget;
  } catch (e) {
    console.warn('[recalibrate] suggestion_check_failed', uid, safeLanguage || 'legacy', e?.message || e);
    return null;
  }
}
