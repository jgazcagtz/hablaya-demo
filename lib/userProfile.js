// Server-side user profile resolution.
//
// Every AI route used to trust the client's request body for `level`,
// `targetLanguage`, etc. That created two problems:
//   1. A misbehaving / outdated client could send the wrong level and
//      pollute the AI's calibration.
//   2. The placement test result wasn't surfaced anywhere — the level was
//      stored on the plan doc but routes never read it.
//
// Now: AI routes call `getProfile(uid)` and resolve the active language track.
// Request body language wins when the learner intentionally switches tracks;
// the profile remains the fallback for legacy clients that do not send a
// language.

import { db } from './firebase-admin.js';
import { ALLOWED_LANGS } from './languages.js';
import { DEFAULT_LEVEL, validLevelOrNull } from './levels.js';
import { isSupporterActive, sanitizeSupporterStatus } from './support.js';

const VALID_LANGS = new Set(ALLOWED_LANGS);

// Fetch the user profile from Firestore. Returns the canonical fields we
// route on. If the user doc is missing or unreadable, returns an empty
// object — callers fall back to body values in that case.
class ProfileAccessError extends Error {
  constructor(message, status) { super(message); this.status = status; }
}

export async function getProfile(uid, { requireLanguageAccess = false } = {}) {
  if (!uid) {
    if (requireLanguageAccess) throw new ProfileAccessError('profile_required', 409);
    return {};
  }
  try {
    const snap = await db().doc(`users/${uid}`).get();
    if (!snap.exists) {
      if (requireLanguageAccess) throw new ProfileAccessError('profile_required', 409);
      return {};
    }
    const d = snap.data() || {};
    const profile = {
      cefrLevel: validLevelOrNull(d.cefrLevel),
      cefrSource: d.cefrSource || null,
      cefrAssessedAt: d.cefrAssessedAt || null,
      cefrLevelSuggestion: validLevelOrNull(d.cefrLevelSuggestion),
      activeTargetLanguage: VALID_LANGS.has(d.activeTargetLanguage) ? d.activeTargetLanguage : null,
      nativeLanguage: VALID_LANGS.has(d.nativeLanguage) ? d.nativeLanguage : null,
      targetLanguage: VALID_LANGS.has(d.targetLanguage) ? d.targetLanguage : null,
      freeTargetLanguage: VALID_LANGS.has(d.freeTargetLanguage) ? d.freeTargetLanguage : null,
      supporter: sanitizeSupporterStatus(d.supporter),
      goals: Array.isArray(d.goals) ? d.goals.slice(0, 6) : null,
      goalHints: Array.isArray(d.goalHints) ? d.goalHints.slice(0, 24) : null,
      goalsVersion: typeof d.goalsVersion === 'number' ? d.goalsVersion : null,
      dialectChoice: d.dialectChoice || null,
      hoursPerWeek: Number.isFinite(d.hoursPerWeek) ? d.hoursPerWeek : null,
      placementEvidence: d.placementEvidence && typeof d.placementEvidence === 'object'
        ? d.placementEvidence
        : null,
      placementSkillScores: d.placementSkillScores && typeof d.placementSkillScores === 'object'
        ? d.placementSkillScores
        : null,
      placementReceptiveBand: d.placementReceptiveBand || null,
      placementProductiveBand: d.placementProductiveBand || null,
      placementSpeakingBand: d.placementSpeakingBand || null,
    };
    if (requireLanguageAccess && !isSupporterActive(profile.supporter)
        && !profile.freeTargetLanguage && !profile.activeTargetLanguage && !profile.targetLanguage) {
      throw new ProfileAccessError('profile_language_required', 409);
    }
    return profile;
  } catch (e) {
    if (e instanceof ProfileAccessError) throw e;
    console.warn('[userProfile] read_failed', uid, e?.message || e);
    if (requireLanguageAccess) throw new ProfileAccessError('profile_unavailable', 503);
    return {};
  }
}

// Resolve the level/language tuple for an AI request. Body/request language
// wins so a live picker change can switch tracks immediately; profile values
// are the fallback. `defaults` is the last-resort if neither has a value.
//
// Usage:
//   const profile = await getProfile(user.uid);
//   const { level, targetLanguage, nativeLanguage } = resolveLanguagePrefs(profile, body, {
//     level: 'A2', targetLanguage: 'en', nativeLanguage: 'es',
//   });
export function resolveLanguagePrefs(profile = {}, body = {}, defaults = {}) {
  const level = validLevelOrNull(body.level)
    || profile.cefrLevel
    || defaults.level
    || DEFAULT_LEVEL;
  const targetLanguage = (VALID_LANGS.has(body.targetLanguage) ? body.targetLanguage : null)
    || (VALID_LANGS.has(body.language) ? body.language : null)
    || profile.activeTargetLanguage
    || profile.targetLanguage
    || defaults.targetLanguage
    || 'en';
  const nativeLanguage = (VALID_LANGS.has(body.nativeLanguage) ? body.nativeLanguage : null)
    || profile.nativeLanguage
    || defaults.nativeLanguage
    || 'es';
  return { level, targetLanguage, nativeLanguage };
}
