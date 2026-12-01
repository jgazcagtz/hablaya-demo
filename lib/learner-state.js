// Track-safe readers for learner state that still support the pre-language-track
// storage layout. Legacy documents are only accepted when their language can be
// tied to the requested track; an explicitly requested language never receives
// an unrelated legacy plan/progress document.

import { db } from './firebase-admin.js';
import { attachCurriculumToPlan } from './curriculum.js';
import { DEFAULT_LEVEL } from './levels.js';
import { pickAllowed } from './languages.js';
import { trackSubdocPath } from './languageTracks.js';
import { FieldValue } from 'firebase-admin/firestore';

export const LEARNER_STATE_MIGRATION_VERSION = 1;

function normalizedLanguage(value) {
  const raw = String(value || '').trim().toLowerCase();
  return raw ? pickAllowed(raw, '') : '';
}

export function stateLanguage(value = {}) {
  return normalizedLanguage(
    value.targetLanguage
      || value.language
      || value.track?.targetLanguage
      || value.metadata?.targetLanguage,
  );
}

export function profileTargetsLanguage(profile = {}, language) {
  const expected = normalizedLanguage(language);
  if (!expected) return false;
  const active = normalizedLanguage(profile.activeTargetLanguage);
  const target = normalizedLanguage(profile.targetLanguage);
  return active === expected || (!active && target === expected);
}

export function legacyStateMatchesTrack(value = {}, {
  language,
  profile = {},
  allowUnscopedLegacy = false,
} = {}) {
  const expected = normalizedLanguage(language);
  if (!expected) return false;
  const explicit = stateLanguage(value);
  if (explicit) return explicit === expected;
  if (allowUnscopedLegacy !== true) return false;
  if (profileTargetsLanguage(profile, expected)) return true;
  return !normalizedLanguage(profile.activeTargetLanguage)
    && !normalizedLanguage(profile.targetLanguage);
}

async function profileForLegacy(uid, suppliedProfile) {
  if (suppliedProfile && typeof suppliedProfile === 'object') return suppliedProfile;
  try {
    const snap = await db().doc(`users/${uid}`).get();
    return snap.exists ? (snap.data() || {}) : {};
  } catch {
    return {};
  }
}

async function migrateLegacyTrackState({
  uid,
  language,
  collection,
  docId = 'current',
  value,
} = {}) {
  const ref = db().doc(trackSubdocPath(uid, language, collection, docId));
  try {
    return await db().runTransaction(async (tx) => {
      const existing = await tx.get(ref);
      if (existing.exists) return { migrated: false, value: existing.data() || {} };
      const migrated = {
        ...(value || {}),
        targetLanguage: language,
        stateMigrationVersion: LEARNER_STATE_MIGRATION_VERSION,
        stateMigrationSource: 'legacy',
        stateMigratedAt: FieldValue.serverTimestamp(),
      };
      tx.set(ref, migrated, { merge: false });
      return { migrated: true, value: migrated };
    });
  } catch {
    // A legacy read remains usable if migration is temporarily unavailable;
    // the next request retries the idempotent copy.
    return { migrated: false, value: value || {} };
  }
}

export async function readPlanForTrack({
  uid,
  language,
  level = DEFAULT_LEVEL,
  profile = null,
  allowUnscopedLegacy = false,
} = {}) {
  if (!uid || !language) return { plan: null, source: 'none' };
  const expected = normalizedLanguage(language);
  const trackSnap = await db().doc(trackSubdocPath(uid, expected, 'plan', 'current')).get();
  if (trackSnap.exists) {
    const source = trackSnap.data() || {};
    const explicit = stateLanguage(source);
    if (explicit && explicit !== expected) return { plan: null, source: 'track_mismatch' };
    return {
      plan: attachCurriculumToPlan(source, { level: source.level || level }),
      source: 'track',
    };
  }

  const legacySnap = await db().doc(`users/${uid}/plan/current`).get();
  if (!legacySnap.exists) return { plan: null, source: 'none' };
  const source = legacySnap.data() || {};
  const legacyProfile = await profileForLegacy(uid, profile);
  if (!legacyStateMatchesTrack(source, {
    language: expected,
    profile: legacyProfile,
    allowUnscopedLegacy,
  })) {
    return { plan: null, source: 'legacy_mismatch' };
  }
  const migration = await migrateLegacyTrackState({
    uid,
    language: expected,
    collection: 'plan',
    value: source,
  });
  return {
    plan: attachCurriculumToPlan(migration.value, { level: migration.value.level || level }),
    source: migration.migrated ? 'legacy_migrated' : 'legacy',
  };
}

export async function readProgressSummaryForTrack({
  uid,
  language,
  profile = null,
  allowUnscopedLegacy = false,
} = {}) {
  if (!uid || !language) return { summary: null, source: 'none' };
  const expected = normalizedLanguage(language);
  const trackSnap = await db().doc(trackSubdocPath(uid, expected, 'progress', 'summary')).get();
  if (trackSnap.exists) {
    const source = trackSnap.data() || {};
    const explicit = stateLanguage(source);
    if (explicit && explicit !== expected) return { summary: null, source: 'track_mismatch' };
    return { summary: source, source: 'track' };
  }

  const legacySnap = await db().doc(`users/${uid}/progress/summary`).get();
  if (!legacySnap.exists) return { summary: null, source: 'none' };
  const source = legacySnap.data() || {};
  if (Number(source.accountProgressVersion || 0) >= 1) {
    return { summary: null, source: 'account_only' };
  }
  const legacyProfile = await profileForLegacy(uid, profile);
  if (!legacyStateMatchesTrack(source, {
    language: expected,
    profile: legacyProfile,
    allowUnscopedLegacy,
  })) {
    return { summary: null, source: 'legacy_mismatch' };
  }
  const migration = await migrateLegacyTrackState({
    uid,
    language: expected,
    collection: 'progress',
    docId: 'summary',
    value: source,
  });
  return {
    summary: migration.value,
    source: migration.migrated ? 'legacy_migrated' : 'legacy',
  };
}
