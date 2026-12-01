import { FieldValue } from 'firebase-admin/firestore';
import { db } from './firebase-admin.js';
import { ALLOWED_LANGS, isAllowedLang, pickAllowed } from './languages.js';
import { isSupporterActive, sanitizeSupporterStatus } from './support.js';
import { ACCESS_POLICY } from './access-policy.js';

export class LanguageEntitlementError extends Error {
  constructor({ freeTargetLanguage, requestedLanguage }) {
    super('language_unlock_required');
    this.status = 403;
    this.detail = {
      freeTargetLanguage: freeTargetLanguage || null,
      requestedLanguage: requestedLanguage || null,
      unlockLanguages: ALLOWED_LANGS,
      donationRequired: true,
      donationReason: 'language_unlock',
    };
  }
}

function validLang(code) {
  return isAllowedLang(code) ? code : null;
}

function currentTargetLanguage(profile = {}) {
  return validLang(profile.activeTargetLanguage)
    || validLang(profile.targetLanguage)
    || null;
}

export function hasAllLanguageAccess(profile = {}) {
  return isSupporterActive(profile.supporter);
}

export function hasCompletedPlacement(profile = {}) {
  return !!(profile.placementCompletedAt
    || profile.placementEvidence?.auditId
    || profile.placementEvidence?.assessedAt
    || profile.cefrSource === 'placement');
}

export function assertPlacementRetakeAccess({ profile = {}, track = {} } = {}) {
  const retake = hasCompletedPlacement(profile) || hasCompletedPlacement(track);
  if (retake && !hasAllLanguageAccess(profile)) {
    const error = new Error('placement_retake_unlock_required');
    error.status = 403;
    error.detail = { donationRequired: true, donationReason: 'placement_retake' };
    throw error;
  }
  return { retake, allowed: true };
}

export function getFreeTargetLanguage(profile = {}) {
  return validLang(profile.freeTargetLanguage)
    || currentTargetLanguage(profile)
    || null;
}

export function languageAccessSummary(profile = {}) {
  const supporter = sanitizeSupporterStatus(profile.supporter);
  const allLanguages = !!supporter.active;
  return {
    allLanguages,
    freeTargetLanguage: validLang(profile.freeTargetLanguage) || currentTargetLanguage(profile),
    supportedLanguages: ALLOWED_LANGS,
    source: allLanguages ? (supporter.source || 'supporter') : 'free_language',
    policyVersion: ACCESS_POLICY.version,
    freeTargetLanguageCount: ACCESS_POLICY.freeTargetLanguageCount,
    placementRetakes: allLanguages,
    initialPlacementFree: ACCESS_POLICY.initialPlacementFree,
  };
}

async function lockFreeTargetLanguage(uid, language, source = 'first_target_language') {
  const target = validLang(language);
  if (!uid || !target) return null;
  const firestore = db();
  const ref = firestore.doc(`users/${uid}`);
  return firestore.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    const current = snap.exists ? snap.data() || {} : {};
    const existing = validLang(current.freeTargetLanguage);
    if (existing) return existing;
    if (hasAllLanguageAccess(current)) return currentTargetLanguage(current);
    const locked = currentTargetLanguage(current) || target;
    tx.set(ref, {
      freeTargetLanguage: locked,
      freeTargetLanguageLockedAt: FieldValue.serverTimestamp(),
      freeTargetLanguageSource: source,
      updatedAt: FieldValue.serverTimestamp(),
    }, { merge: true });
    return locked;
  });
}

export async function backfillFreeTargetLanguage(uid, profile = {}, { source = 'profile_load' } = {}) {
  if (!uid || hasAllLanguageAccess(profile)) return profile;
  const explicit = validLang(profile.freeTargetLanguage);
  if (explicit) return profile;
  const target = currentTargetLanguage(profile);
  if (!target) return profile;
  const locked = await lockFreeTargetLanguage(uid, target, source);
  return {
    ...profile,
    freeTargetLanguage: locked,
    freeTargetLanguageSource: source,
  };
}

export async function assertTargetLanguageAccess({
  uid,
  profile = {},
  requestedLanguage,
  allowLock = false,
  source = 'target_language',
} = {}) {
  const target = validLang(requestedLanguage) || currentTargetLanguage(profile) || pickAllowed(requestedLanguage, 'en');
  if (!uid || !target) return { targetLanguage: target, allLanguages: hasAllLanguageAccess(profile), freeTargetLanguage: getFreeTargetLanguage(profile) };
  if (hasAllLanguageAccess(profile)) {
    return { targetLanguage: target, allLanguages: true, freeTargetLanguage: getFreeTargetLanguage(profile) };
  }

  let locked = validLang(profile.freeTargetLanguage) || currentTargetLanguage(profile);
  if (!locked && allowLock) {
    locked = await lockFreeTargetLanguage(uid, target, source);
  }
  if (locked && target !== locked) {
    throw new LanguageEntitlementError({ freeTargetLanguage: locked, requestedLanguage: target });
  }
  return { targetLanguage: target, allLanguages: false, freeTargetLanguage: locked || null };
}
