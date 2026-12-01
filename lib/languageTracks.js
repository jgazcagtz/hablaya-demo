// Per-language learner track helpers.
//
// Durable learning state now lives at:
//   users/{uid}/languageTracks/{lang}
// with language-scoped subcollections below each track. The existing
// users/{uid} profile fields are kept as a compatibility mirror of the
// active track so older surfaces continue to render while routes migrate.

import { FieldValue } from 'firebase-admin/firestore';
import { db } from './firebase-admin.js';
import { ALLOWED_LANGS, isAllowedLang, pickAllowed } from './languages.js';
import { assertTargetLanguageAccess } from './entitlements.js';
import { DEFAULT_LEVEL, validLevelOrNull } from './levels.js';
import { normalizeVoicePreferences } from './voice-preferences.js';

const VALID_LANGS = new Set(ALLOWED_LANGS);
const TRACK_PATCH_FIELDS = [
  'targetLanguage',
  'nativeLanguage',
  'cefrLevel',
  'cefrSource',
  'cefrAssessedAt',
  'cefrLevelSuggestion',
  'cefrLevelSuggestionAt',
  'cefrLevelDemotionSuggestion',
  'cefrLevelDemotionSuggestionAt',
  'goals',
  'goalHints',
  'goalsVersion',
  'dialectChoice',
  'hoursPerWeek',
  'planStaleAt',
  'isProvisional',
  'voicePreferences',
];

function withoutUndefined(obj) {
  return Object.fromEntries(Object.entries(obj || {}).filter(([, value]) => value !== undefined));
}

function validLevel(level) {
  return validLevelOrNull(level);
}

function validLang(code) {
  return VALID_LANGS.has(code) ? code : null;
}

function requestedLanguage(incoming = {}) {
  return validLang(incoming.targetLanguage) || validLang(incoming.language) || null;
}

function requestedNativeLanguage(incoming = {}) {
  return validLang(incoming.nativeLanguage) || null;
}

function nativeTargetCollisionError() {
  const err = new Error('validation_failed');
  err.status = 400;
  err.detail = { details: ['native_and_target_must_differ'] };
  return err;
}

function fallbackNativeLanguage(targetLanguage, preferred = 'es') {
  const fallback = validLang(preferred) || 'es';
  if (fallback !== targetLanguage) return fallback;
  return targetLanguage === 'en' ? 'es' : 'en';
}

function resolveNativeLanguageForTarget({ incoming = {}, profile = {}, defaults = {}, targetLanguage }) {
  const explicitNative = requestedNativeLanguage(incoming);
  const profileNative = validLang(profile.nativeLanguage);
  const defaultNative = validLang(defaults.nativeLanguage);
  const nativeLanguage = explicitNative || profileNative || defaultNative || fallbackNativeLanguage(targetLanguage);
  if (nativeLanguage === targetLanguage) {
    // Reject a collision the caller is actively trying to write, but recover
    // from legacy stored/default values so read-only learner routes still load.
    if (explicitNative) throw nativeTargetCollisionError();
    return fallbackNativeLanguage(targetLanguage, defaultNative);
  }
  return nativeLanguage;
}

export function trackDocPath(uid, language) {
  return `users/${uid}/languageTracks/${pickAllowed(language, 'en')}`;
}

export function trackCollectionPath(uid, language, collection) {
  return `${trackDocPath(uid, language)}/${collection}`;
}

export function trackSubdocPath(uid, language, collection, docId) {
  return `${trackCollectionPath(uid, language, collection)}/${docId}`;
}

const SAFE_PLACEMENT_SCORE_KEYS = ['reading', 'grammar', 'vocab', 'listening', 'writing', 'speaking'];

export function compactPlacementEvidence(evidence) {
  if (!evidence || typeof evidence !== 'object') return null;
  const rawScores = evidence.skillScores && typeof evidence.skillScores === 'object'
    ? evidence.skillScores
    : {};
  const skillScores = {};
  for (const key of SAFE_PLACEMENT_SCORE_KEYS) {
    const value = rawScores[key];
    if (value === null) skillScores[key] = null;
    else if (Number.isFinite(value)) skillScores[key] = Math.max(0, Math.min(100, Number(value)));
  }
  const assessedAt = evidence.assessedAt?.toMillis?.()
    ?? (Number.isFinite(evidence.assessedAt) ? Number(evidence.assessedAt) : null);
  return {
    skillScores,
    receptiveBand: validLevel(evidence.receptiveBand) || null,
    productiveBand: validLevel(evidence.productiveBand) || null,
    speakingBand: validLevel(evidence.speakingBand) || null,
    itemCount: Number.isFinite(evidence.itemCount)
      ? Math.max(0, Math.min(100, Math.trunc(evidence.itemCount)))
      : null,
    writingSampleSkipped: evidence.writingSampleSkipped === true,
    speakingSampleSkipped: evidence.speakingSampleSkipped === true,
    assessedAt,
  };
}

export function compactTrack(code, data = {}) {
  if (!code && !data?.targetLanguage) return null;
  const targetLanguage = pickAllowed(data.targetLanguage || code, 'en');
  return {
    targetLanguage,
    nativeLanguage: pickAllowed(data.nativeLanguage, 'es'),
    cefrLevel: validLevel(data.cefrLevel) || DEFAULT_LEVEL,
    cefrSource: data.cefrSource || (data.isProvisional ? 'provisional' : null),
    cefrAssessedAt: data.cefrAssessedAt?.toMillis?.() || null,
    cefrLevelSuggestion: validLevel(data.cefrLevelSuggestion) || null,
    cefrLevelDemotionSuggestion: validLevel(data.cefrLevelDemotionSuggestion) || null,
    cefrLevelDemotionSuggestionAt: data.cefrLevelDemotionSuggestionAt?.toMillis?.() || null,
    goals: Array.isArray(data.goals) ? data.goals.slice(0, 6) : null,
    hoursPerWeek: Number.isFinite(data.hoursPerWeek) ? data.hoursPerWeek : null,
    dialectChoice: data.dialectChoice || null,
    goalsVersion: typeof data.goalsVersion === 'number' ? data.goalsVersion : null,
    placementEvidence: compactPlacementEvidence(data.placementEvidence),
    voicePreferences: normalizeVoicePreferences(data.voicePreferences),
    planStaleAt: data.planStaleAt?.toMillis?.() || null,
    isProvisional: data.isProvisional === true,
    createdAt: data.createdAt?.toMillis?.() || null,
    updatedAt: data.updatedAt?.toMillis?.() || null,
  };
}

function provisionalTrackFrom({ language, nativeLanguage, level, profile = {}, incoming = {}, defaults = {}, useIncomingLevel = false }) {
  const sameAsProfile = language && profile.targetLanguage === language;
  const profileLevel = sameAsProfile ? validLevel(profile.cefrLevel) : null;
  const incomingLevel = useIncomingLevel ? validLevel(incoming.level) : null;
  const fallbackLevel = validLevel(defaults.level) || DEFAULT_LEVEL;
  return withoutUndefined({
    targetLanguage: language,
    nativeLanguage,
    cefrLevel: profileLevel || incomingLevel || fallbackLevel,
    cefrSource: sameAsProfile ? (profile.cefrSource || 'self') : 'provisional',
    cefrAssessedAt: sameAsProfile ? profile.cefrAssessedAt : null,
    cefrLevelSuggestion: sameAsProfile ? profile.cefrLevelSuggestion : null,
    goals: sameAsProfile && Array.isArray(profile.goals) ? profile.goals.slice(0, 6) : (Array.isArray(incoming.goals) ? incoming.goals.slice(0, 6) : []),
    goalHints: sameAsProfile && Array.isArray(profile.goalHints) ? profile.goalHints.slice(0, 24) : null,
    goalsVersion: sameAsProfile && typeof profile.goalsVersion === 'number' ? profile.goalsVersion : null,
    dialectChoice: sameAsProfile ? (profile.dialectChoice || null) : null,
    voicePreferences: normalizeVoicePreferences(sameAsProfile ? profile.voicePreferences : null),
    hoursPerWeek: Number.isFinite(incoming.hoursPerWeek)
      ? Math.round(incoming.hoursPerWeek)
      : (Number.isFinite(profile.hoursPerWeek) ? profile.hoursPerWeek : defaults.hoursPerWeek),
    isProvisional: !sameAsProfile,
  });
}

export async function readUserProfile(uid) {
  if (!uid) return {};
  const snap = await db().doc(`users/${uid}`).get();
  return snap.exists ? (snap.data() || {}) : {};
}

export async function readTrack(uid, language) {
  const lang = pickAllowed(language, 'en');
  const snap = await db().doc(trackDocPath(uid, lang)).get();
  return snap.exists ? { exists: true, language: lang, data: snap.data() || {} } : { exists: false, language: lang, data: null };
}

export async function listTracks(uid) {
  try {
    const snap = await db().collection(`users/${uid}/languageTracks`).get();
    return (snap.docs || []).map((doc) => compactTrack(doc.id, doc.data() || {})).filter(Boolean);
  } catch {
    return [];
  }
}

export async function mirrorActiveTrack(uid, track = {}) {
  if (!uid || !track?.targetLanguage) return;
  const patch = withoutUndefined({
    activeTargetLanguage: track.targetLanguage,
    targetLanguage: track.targetLanguage,
    nativeLanguage: track.nativeLanguage,
    cefrLevel: track.cefrLevel,
    cefrSource: track.cefrSource,
    cefrAssessedAt: track.cefrAssessedAt,
    cefrLevelSuggestion: track.cefrLevelSuggestion ?? null,
    cefrLevelDemotionSuggestion: track.cefrLevelDemotionSuggestion ?? null,
    cefrLevelDemotionSuggestionAt: track.cefrLevelDemotionSuggestionAt ?? null,
    goals: track.goals,
    goalHints: track.goalHints,
    goalsVersion: track.goalsVersion,
    dialectChoice: track.dialectChoice ?? null,
    hoursPerWeek: track.hoursPerWeek,
    voicePreferences: track.voicePreferences === undefined ? undefined : normalizeVoicePreferences(track.voicePreferences),
    placementEvidence: track.placementEvidence,
    placementSkillScores: track.placementSkillScores,
    placementReceptiveBand: track.placementReceptiveBand,
    placementProductiveBand: track.placementProductiveBand,
    placementSpeakingBand: track.placementSpeakingBand,
    planStaleAt: track.planStaleAt,
    updatedAt: FieldValue.serverTimestamp(),
  });
  await db().doc(`users/${uid}`).set(patch, { merge: true });
}

export async function writeTrack(uid, language, patch, { activate = false } = {}) {
  const lang = pickAllowed(language, 'en');
  const clean = withoutUndefined({
    ...patch,
    targetLanguage: lang,
    updatedAt: FieldValue.serverTimestamp(),
  });
  await db().doc(trackDocPath(uid, lang)).set(clean, { merge: true });
  if (activate) await mirrorActiveTrack(uid, clean);
  return clean;
}

export async function ensureLanguageTrack(uid, incoming = {}, defaults = {}, opts = {}) {
  const {
    create = true,
    activate = false,
    profile: suppliedProfile,
    useIncomingLevelForNewTrack = false,
    enforceEntitlement = true,
    lockEntitlement,
    entitlementSource = 'language_track',
  } = opts;
  const profile = suppliedProfile || await readUserProfile(uid);
  const language = requestedLanguage(incoming)
    || validLang(profile.activeTargetLanguage)
    || validLang(profile.targetLanguage)
    || validLang(defaults.targetLanguage)
    || 'en';
  if (enforceEntitlement) {
    const explicitRequest = requestedLanguage(incoming);
    const shouldCheck = !!explicitRequest || create || activate;
    if (shouldCheck) {
      await assertTargetLanguageAccess({
        uid,
        profile,
        requestedLanguage: language,
        allowLock: lockEntitlement !== undefined ? !!lockEntitlement : !!(create || activate),
        source: entitlementSource,
      });
    }
  }
  const nativeLanguage = resolveNativeLanguageForTarget({ incoming, profile, defaults, targetLanguage: language });
  const trackSnap = await readTrack(uid, language);
  let track = trackSnap.exists ? { ...trackSnap.data } : null;
  let created = false;

  if (!track && create) {
    track = provisionalTrackFrom({
      language,
      nativeLanguage,
      level: incoming.level,
      profile,
      incoming,
      defaults,
      useIncomingLevel: useIncomingLevelForNewTrack,
    });
    await db().doc(trackDocPath(uid, language)).set({
      ...track,
      createdAt: FieldValue.serverTimestamp(),
      updatedAt: FieldValue.serverTimestamp(),
    }, { merge: true });
    created = true;
  }

  if (!track) {
    track = provisionalTrackFrom({
      language,
      nativeLanguage,
      level: incoming.level,
      profile,
      incoming,
      defaults,
      useIncomingLevel: useIncomingLevelForNewTrack,
    });
  }

  const trackLevel = validLevel(track.cefrLevel);
  const incomingLevel = validLevel(incoming.level);
  const resolved = {
    targetLanguage: language,
    nativeLanguage: requestedNativeLanguage(incoming)
      || (validLang(track.nativeLanguage) === language ? null : validLang(track.nativeLanguage))
      || nativeLanguage,
    level: trackLevel
      || incomingLevel
      || validLevel(defaults.level)
      || DEFAULT_LEVEL,
  };

  const normalizedTrack = {
    ...track,
    voicePreferences: normalizeVoicePreferences(track.voicePreferences),
    targetLanguage: language,
    nativeLanguage: resolved.nativeLanguage,
    cefrLevel: resolved.level,
  };

  if (activate) {
    await mirrorActiveTrack(uid, normalizedTrack);
  }

  return {
    profile,
    track: normalizedTrack,
    trackExists: trackSnap.exists,
    trackCreated: created,
    activeTargetLanguage: language,
    targetLanguage: resolved.targetLanguage,
    nativeLanguage: resolved.nativeLanguage,
    level: resolved.level,
  };
}

export async function setActiveLanguageTrack(uid, incoming = {}, defaults = {}, opts = {}) {
  const resolved = await ensureLanguageTrack(uid, incoming, defaults, {
    ...opts,
    create: true,
    activate: true,
  });
  return resolved;
}

export function copyTrackFields(input = {}) {
  const out = {};
  for (const key of TRACK_PATCH_FIELDS) {
    if (input[key] !== undefined) out[key] = input[key];
  }
  return out;
}

export function isAllowedTrackLanguage(code) {
  return isAllowedLang(code);
}
