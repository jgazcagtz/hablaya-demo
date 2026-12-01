// Node runtime — slim profile read + whitelisted profile write for the
// authenticated user. GET returns the topbar/settings card payload; PATCH
// accepts a small set of editable fields and marks the active plan stale
// when learning preferences change.

import { requireUser, corsHeaders, jsonResponse, handleError } from '../lib/auth-node.js';
import { logWarn } from '../lib/logger.js';
import { db } from '../lib/firebase-admin.js';
import { FieldValue } from 'firebase-admin/firestore';
import { isAllowedLang } from '../lib/languages.js';
import {
  compactTrack,
  ensureLanguageTrack,
  listTracks,
  readTrack,
  setActiveLanguageTrack,
  writeTrack,
} from '../lib/languageTracks.js';
import { consume, RateLimitError } from '../lib/ratelimit.js';
import {
  expandGoalHints, getGoalsFor, GOALS_VERSION, MAX_GOALS,
} from '../lib/languageGoals.js';
import { sanitizeSupporterStatus } from '../lib/support.js';
import {
  assertTargetLanguageAccess,
  backfillFreeTargetLanguage,
  languageAccessSummary,
  hasAllLanguageAccess,
  hasCompletedPlacement,
} from '../lib/entitlements.js';
import { ABSOLUTE_BEGINNER_LEVEL, DEFAULT_LEVEL, HABLAYA_LEVELS } from '../lib/levels.js';
import { normalizeVoicePreferences, validateVoicePreferences } from '../lib/voice-preferences.js';

const ALLOWED_LEVELS = HABLAYA_LEVELS;
const ALLOWED_PERSONAS = ['sophia', 'marco', 'yuki', 'lucas', 'nina'];
// Legacy 5 goal ids — kept as a fallback so users mid-migration with old
// values (server backfilled `goalsVersion=2` but their array is still
// ['exam','travel']) can still PATCH without 400. Any other id must match
// /^[a-z][a-z0-9_]{0,40}$/ — the namespace used by lib/languageGoals.js
// (jlpt_n3, salsa_music, mexico_business, …). The server doesn't enforce
// "must be a real id for the target language" because the user might
// switch target language between two PATCHes; expandGoalHints is the
// downstream resolver and is safe with unknown ids.
const LEGACY_GOAL_IDS = new Set(['travel', 'work', 'exam', 'conversational', 'move']);
const GOAL_ID_RE = /^[a-z][a-z0-9_]{0,40}$/;
const PROFILE_UPDATE_DAILY_LIMIT = 50;

// Fields whose change invalidates the active plan (different content shape).
const PLAN_AFFECTING = new Set([
  'cefrLevel', 'nativeLanguage', 'targetLanguage', 'hoursPerWeek', 'goals', 'dialectChoice',
]);

function isValidGoalId(g) {
  return typeof g === 'string' && (LEGACY_GOAL_IDS.has(g) || GOAL_ID_RE.test(g));
}

import { readBody as _readJson, SMALL_MAX_BODY_BYTES } from '../lib/http.js';

const readBody = (req) => _readJson(req, { maxBytes: SMALL_MAX_BODY_BYTES });

function validatePatch(body) {
  if (!body || typeof body !== 'object') {
    return { error: 'invalid_body' };
  }
  const updates = {};
  const errors = [];

  if ('voicePreferences' in body) {
    const preferences = validateVoicePreferences(body.voicePreferences);
    if (preferences.error) errors.push(preferences.error);
    else updates.voicePreferences = preferences.value;
  }

  if ('displayName' in body) {
    if (body.displayName === null) {
      updates.displayName = null;
    } else if (typeof body.displayName !== 'string') {
      errors.push('displayName_must_be_string');
    } else {
      const trimmed = body.displayName.trim();
      if (trimmed.length === 0) errors.push('displayName_empty');
      else if (trimmed.length > 80) errors.push('displayName_too_long');
      else updates.displayName = trimmed;
    }
  }

  if ('photoURL' in body) {
    if (body.photoURL === null || body.photoURL === '') {
      updates.photoURL = null;
    } else if (typeof body.photoURL !== 'string') {
      errors.push('photoURL_must_be_string');
    } else if (body.photoURL.length > 512) {
      errors.push('photoURL_too_long');
    } else if (!/^https:\/\//.test(body.photoURL)) {
      errors.push('photoURL_must_be_https');
    } else {
      updates.photoURL = body.photoURL;
    }
  }

  if ('cefrLevel' in body) {
    if (!ALLOWED_LEVELS.includes(body.cefrLevel)) {
      errors.push('cefrLevel_invalid');
    } else {
      updates.cefrLevel = body.cefrLevel;
      updates.cefrSource = body.cefrLevel === ABSOLUTE_BEGINNER_LEVEL ? 'a0_self_start' : 'self';
      updates.cefrAssessedAt = FieldValue.serverTimestamp();
    }
  }

  if ('nativeLanguage' in body) {
    if (!isAllowedLang(body.nativeLanguage)) errors.push('nativeLanguage_invalid');
    else updates.nativeLanguage = body.nativeLanguage;
  }

  if ('targetLanguage' in body) {
    if (!isAllowedLang(body.targetLanguage)) errors.push('targetLanguage_invalid');
    else updates.targetLanguage = body.targetLanguage;
  }

  if ('hoursPerWeek' in body) {
    const n = Number(body.hoursPerWeek);
    if (!Number.isFinite(n) || n < 1 || n > 50) errors.push('hoursPerWeek_out_of_range');
    else updates.hoursPerWeek = Math.round(n);
  }

  if ('persona' in body) {
    if (!ALLOWED_PERSONAS.includes(body.persona)) errors.push('persona_invalid');
    else updates.persona = body.persona;
  }

  if ('goals' in body) {
    if (!Array.isArray(body.goals)) {
      errors.push('goals_must_be_array');
    } else {
      const invalid = body.goals.filter((g) => !isValidGoalId(g));
      if (invalid.length) errors.push('goals_invalid_entries');
      else if (body.goals.length > MAX_GOALS) errors.push('goals_too_many');
      else updates.goals = body.goals;
    }
  }

  if ('dialectChoice' in body) {
    if (body.dialectChoice === null) {
      // Explicit clear — legitimate when the user changes target language
      // and the new language has no dialectChoice option set.
      updates.dialectChoice = null;
    } else if (typeof body.dialectChoice !== 'string') {
      errors.push('dialectChoice_must_be_string');
    } else if (body.dialectChoice.length > 40 || !/^[a-z][a-z0-9_]{0,39}$/.test(body.dialectChoice)) {
      errors.push('dialectChoice_invalid');
    } else {
      updates.dialectChoice = body.dialectChoice;
    }
  }

  // Client may send goalsVersion to mark the migration completed; we ignore
  // the value and stamp the server's own constant on the actual write so a
  // racing client can't pin themselves to an old version.
  if ('goalsVersion' in body) {
    if (typeof body.goalsVersion !== 'number') errors.push('goalsVersion_must_be_number');
    // The server-set value goes on at write time, not validated against body.
  }

  // Reject unknown fields so a typo or injection attempt is loud.
  const knownKeys = new Set([
    'displayName', 'photoURL', 'cefrLevel', 'nativeLanguage', 'targetLanguage',
    'hoursPerWeek', 'persona', 'goals', 'dialectChoice', 'goalsVersion', 'voicePreferences',
  ]);
  for (const k of Object.keys(body)) {
    if (!knownKeys.has(k)) errors.push(`unknown_field:${k}`);
  }

  // Cross-field check: a user editing both at once must keep them distinct.
  // The single-field case is handled at merge-time in the handler below.
  if ('nativeLanguage' in body && 'targetLanguage' in body
      && body.nativeLanguage === body.targetLanguage) {
    errors.push('native_and_target_must_differ');
  }

  if (errors.length) return { error: 'validation_failed', details: errors };
  if (Object.keys(updates).length === 0) return { error: 'no_fields_supplied' };
  return { updates };
}

function profileResponse(uid, email, profile, { activeTrack = null, tracks = [] } = {}) {
  const activeTargetLanguage = profile.activeTargetLanguage || profile.targetLanguage || activeTrack?.targetLanguage || null;
  const completedPlacement = hasCompletedPlacement(profile) || hasCompletedPlacement(activeTrack || {});
  const retakeRequiresDonation = completedPlacement && !hasAllLanguageAccess(profile);
  return {
    uid,
    email,
    displayName: profile.displayName || null,
    photoURL: profile.photoURL || null,
    // Default persona so the picker has a sensible "active" tile for existing
    // users who never set one. Mirrors DEFAULT_PERSONA in app/lib/personas.js.
    persona: profile.persona || 'sophia',
    language: profile.language || null,
    cefrLevel: profile.cefrLevel || null,
    cefrSource: profile.cefrSource || null,
    cefrAssessedAt: profile.cefrAssessedAt?.toMillis?.() || null,
    cefrLevelSuggestion: profile.cefrLevelSuggestion || null,
    cefrLevelSuggestionAt: profile.cefrLevelSuggestionAt?.toMillis?.() || null,
    cefrLevelDemotionSuggestion: profile.cefrLevelDemotionSuggestion || null,
    cefrLevelDemotionSuggestionAt: profile.cefrLevelDemotionSuggestionAt?.toMillis?.() || null,
    activeTargetLanguage,
    activeTrack,
    voicePreferences: normalizeVoicePreferences(activeTrack?.voicePreferences),
    tracks,
    targetLanguage: profile.targetLanguage || null,
    nativeLanguage: profile.nativeLanguage || null,
    hoursPerWeek: profile.hoursPerWeek || null,
    goals: profile.goals || null,
    // Adaptive-goals fields — null on legacy profiles. Settings reads
    // goalsVersion to decide whether to surface the "Refresh goals" chip.
    dialectChoice: profile.dialectChoice || null,
    goalsVersion: typeof profile.goalsVersion === 'number' ? profile.goalsVersion : null,
    goalHints: Array.isArray(profile.goalHints) ? profile.goalHints : null,
    planStaleAt: profile.planStaleAt?.toMillis?.() || null,
    supporter: sanitizeSupporterStatus(profile.supporter),
    freeTargetLanguage: profile.freeTargetLanguage || null,
    languageAccess: languageAccessSummary(profile),
    placementAccess: {
      hasCompleted: completedPlacement,
      canStart: !retakeRequiresDonation,
      retakeRequiresDonation,
    },
  };
}

async function responseForProfile(uid, email, profile) {
  const activeLang = profile.activeTargetLanguage || profile.targetLanguage || 'en';
  const [tracks, activeSnap] = await Promise.all([
    listTracks(uid),
    readTrack(uid, activeLang).catch(() => ({ exists: false, data: null })),
  ]);
  const activeTrack = activeSnap.exists
    ? compactTrack(activeLang, activeSnap.data)
    : compactTrack(activeLang, profile);
  const mergedTracks = tracks.some((track) => track.targetLanguage === activeTrack?.targetLanguage)
    ? tracks
    : (activeTrack ? [activeTrack, ...tracks] : tracks);
  return profileResponse(uid, email, profile, { activeTrack, tracks: mergedTracks });
}

async function saveVoiceComfort(uid, profileRef, targetLanguage, patch) {
  const trackRef = db().doc(`users/${uid}/languageTracks/${targetLanguage}`);
  // Couple the track write and compatibility mirror to the active-language
  // read. A concurrent switch retries this transaction, then rejects a stale
  // control save instead of reactivating its previous language.
  return db().runTransaction(async (transaction) => {
    const [profileSnap, trackSnap] = await Promise.all([
      transaction.get(profileRef), transaction.get(trackRef),
    ]);
    const profile = profileSnap.data() || {};
    if ((profile.activeTargetLanguage || profile.targetLanguage) !== targetLanguage) {
      const error = new Error('voice_preferences_target_changed');
      error.status = 409;
      throw error;
    }
    const track = trackSnap.exists ? trackSnap.data() || {} : profile;
    const preferences = { ...normalizeVoicePreferences(track.voicePreferences), ...patch };
    const seed = {};
    // A legacy account may still have only its top-level learning profile.
    // Creating a comfort-only track must not hide its assessed CEFR or goals.
    if (!trackSnap.exists) {
      for (const key of [
        'nativeLanguage', 'cefrLevel', 'cefrSource', 'cefrAssessedAt',
        'cefrLevelSuggestion', 'cefrLevelSuggestionAt', 'cefrLevelDemotionSuggestion',
        'cefrLevelDemotionSuggestionAt', 'goals', 'goalHints', 'goalsVersion',
        'dialectChoice', 'hoursPerWeek', 'planStaleAt', 'isProvisional',
        'placementEvidence', 'placementReceptiveBand', 'placementProductiveBand', 'placementSpeakingBand',
      ]) {
        if (profile[key] !== undefined) seed[key] = profile[key];
      }
    }
    const updatedAt = FieldValue.serverTimestamp();
    transaction.set(trackRef, { ...seed, targetLanguage, voicePreferences: preferences, updatedAt }, { merge: true });
    transaction.set(profileRef, { voicePreferences: preferences, updatedAt }, { merge: true });
  });
}

export default async function handler(req, res) {
  if (req.method === 'OPTIONS') {
    res.statusCode = 204;
    for (const [k, v] of Object.entries(corsHeaders(req))) res.setHeader(k, v);
    return res.end();
  }

  try {
    const user = await requireUser(req);
    const ref = db().doc(`users/${user.uid}`);

    if (req.method === 'GET') {
      const snap = await ref.get();
      let profile = snap.exists ? snap.data() : {};
      profile = await backfillFreeTargetLanguage(user.uid, profile, { source: 'profile_load' });
      return jsonResponse(res, 200, await responseForProfile(user.uid, user.email, profile), corsHeaders(req));
    }

    if (req.method === 'PATCH' || req.method === 'POST') {
      let body;
      try {
        body = await readBody(req);
      } catch {
        return jsonResponse(res, 400, { error: 'invalid_json' }, corsHeaders(req));
      }

      const v = validatePatch(body);
      if (v.error) {
        return jsonResponse(res, 400, { error: v.error, details: v.details || null }, corsHeaders(req));
      }

      try {
        await consume({
          uid: user.uid,
          bucket: 'profile_update_daily',
          limit: PROFILE_UPDATE_DAILY_LIMIT,
          units: 1,
        });
      } catch (e) {
        if (e instanceof RateLimitError) {
          return jsonResponse(res, 429, {
            error: 'profile_update_quota_exceeded',
            limit: e.limit,
            used: e.used,
          }, corsHeaders(req));
        }
        throw e;
      }

      const currentSnap = await ref.get();
      const current = currentSnap.exists ? currentSnap.data() : {};
      const comfortOnly = 'voicePreferences' in v.updates
        && Object.keys(body).every((key) => key === 'voicePreferences' || key === 'targetLanguage');
      if (comfortOnly) {
        const targetLanguage = v.updates.targetLanguage || current.activeTargetLanguage || current.targetLanguage;
        if (!isAllowedLang(targetLanguage)) {
          return jsonResponse(res, 409, { error: 'voice_preferences_target_changed' }, corsHeaders(req));
        }
        await saveVoiceComfort(user.uid, ref, targetLanguage, v.updates.voicePreferences);
        const fresh = await ref.get();
        return jsonResponse(res, 200, {
          ok: true,
          planStale: false,
          profile: await responseForProfile(user.uid, user.email, fresh.data() || {}),
        }, corsHeaders(req));
      }
      if ('targetLanguage' in v.updates) {
        await assertTargetLanguageAccess({
          uid: user.uid,
          profile: current,
          requestedLanguage: v.updates.targetLanguage,
          allowLock: true,
          source: current.targetLanguage || current.activeTargetLanguage ? 'profile_switch' : 'first_profile_target',
        });
      }

      // Single-field native/target update: must not collide with the stored
      // other side. (validatePatch already covered the both-at-once case.)
      if (('nativeLanguage' in v.updates) !== ('targetLanguage' in v.updates)) {
        const merged = {
          nativeLanguage: v.updates.nativeLanguage ?? current.nativeLanguage,
          targetLanguage: v.updates.targetLanguage ?? current.targetLanguage,
        };
        if (merged.nativeLanguage && merged.nativeLanguage === merged.targetLanguage) {
          return jsonResponse(res, 400, {
            error: 'validation_failed',
            details: ['native_and_target_must_differ'],
          }, corsHeaders(req));
        }
      }

      // If learning prefs change, mark the active plan stale so the client
      // can prompt regeneration. We do not auto-regenerate (would surprise
      // the user with a Claude call from a profile save).
      const planAffected = Object.keys(v.updates).some((k) => PLAN_AFFECTING.has(k));
      const writes = { ...v.updates, updatedAt: FieldValue.serverTimestamp() };
      // A self-selected level must not erase evidence that a legacy learner
      // already used their initial placement, even on pre-evidence profiles.
      if (hasCompletedPlacement(current) && !current.placementCompletedAt) {
        writes.placementCompletedAt = current.cefrAssessedAt || FieldValue.serverTimestamp();
      }
      const trackPatch = {};
      let activeLang = v.updates.targetLanguage || current.activeTargetLanguage || current.targetLanguage || 'en';

      if ('voicePreferences' in v.updates) {
        const active = await readTrack(user.uid, activeLang);
        // Never inherit the previous language's pace on a target switch.
        writes.voicePreferences = {
          ...normalizeVoicePreferences(active.data?.voicePreferences),
          ...v.updates.voicePreferences,
        };
      }

      // Preserve a legacy top-level profile as its own track before switching
      // away from it. Without this, the first language switch on an old account
      // would orphan the previous plan/level in compatibility fields only.
      if ('targetLanguage' in v.updates && current.targetLanguage) {
        await ensureLanguageTrack(user.uid, {
          targetLanguage: current.activeTargetLanguage || current.targetLanguage,
          nativeLanguage: current.nativeLanguage,
          level: current.cefrLevel,
          goals: current.goals,
          hoursPerWeek: current.hoursPerWeek,
        }, {
          level: DEFAULT_LEVEL,
          targetLanguage: current.targetLanguage,
          nativeLanguage: current.nativeLanguage || 'es',
          hoursPerWeek: current.hoursPerWeek || 5,
        }, { profile: current, create: true, activate: false, useIncomingLevelForNewTrack: true, enforceEntitlement: false });
      }

      // When goals change, recompute the cached prompt-ready hints + stamp
      // the goalsVersion so future AI calls don't need to re-expand. Use the
      // resolved targetLanguage (from this patch OR the existing profile).
      if ('goals' in v.updates) {
        const targetLang = v.updates.targetLanguage || current.targetLanguage || 'en';
        try {
          writes.goalHints = expandGoalHints(targetLang, v.updates.goals);
        } catch {
          writes.goalHints = null;
        }
        writes.goalsVersion = GOALS_VERSION;
      }
      // dialectChoice change without a goals change still bumps the version
      // (signals migration completion) — but only when the dialect is valid
      // for the resolved target language.
      else if ('dialectChoice' in v.updates && v.updates.dialectChoice) {
        const targetLang = v.updates.targetLanguage || current.targetLanguage || 'en';
        const groups = getGoalsFor(targetLang);
        if (groups.dialectChoice && !groups.dialectChoice.options.includes(v.updates.dialectChoice)) {
          // Reject silently — clear it instead of persisting an invalid value.
          writes.dialectChoice = null;
        } else {
          writes.goalsVersion = GOALS_VERSION;
        }
      }

      for (const key of [
        'targetLanguage', 'nativeLanguage', 'cefrLevel', 'cefrSource',
        'cefrAssessedAt', 'goals', 'goalHints', 'goalsVersion',
        'dialectChoice', 'hoursPerWeek', 'voicePreferences',
      ]) {
        if (writes[key] !== undefined) trackPatch[key] = writes[key];
      }
      if ('cefrLevel' in v.updates) {
        trackPatch.cefrSource = writes.cefrSource;
        trackPatch.cefrAssessedAt = writes.cefrAssessedAt;
      }
      if (planAffected) {
        writes.planStaleAt = FieldValue.serverTimestamp();
        trackPatch.planStaleAt = FieldValue.serverTimestamp();
      }

      if ('targetLanguage' in v.updates) {
        const explicitSwitchLevel = 'cefrLevel' in v.updates ? trackPatch.cefrLevel : null;
        const switched = await setActiveLanguageTrack(user.uid, {
          ...trackPatch,
          targetLanguage: activeLang,
          nativeLanguage: trackPatch.nativeLanguage || current.nativeLanguage || 'es',
          level: explicitSwitchLevel || DEFAULT_LEVEL,
          hoursPerWeek: trackPatch.hoursPerWeek || current.hoursPerWeek || 5,
        }, {
          level: DEFAULT_LEVEL,
          targetLanguage: activeLang,
          nativeLanguage: current.nativeLanguage || 'es',
          hoursPerWeek: current.hoursPerWeek || 5,
        }, { useIncomingLevelForNewTrack: !!explicitSwitchLevel });
        activeLang = switched.targetLanguage;
      }

      await ref.set({
        ...writes,
        activeTargetLanguage: activeLang,
        targetLanguage: activeLang,
      }, { merge: true });
      if (Object.keys(trackPatch).length) {
        await writeTrack(user.uid, activeLang, trackPatch, { activate: true });
      }

      if (planAffected) {
        try {
          await db().doc(`users/${user.uid}/plan/current`).set({
            staleAt: FieldValue.serverTimestamp(),
          }, { merge: true });
        } catch (e) {
          logWarn('me', 'plan_stale_mark_failed', { uid: user.uid, err: e?.message || e });
        }
      }

      const fresh = await ref.get();
      let profile = fresh.data() || {};
      profile = await backfillFreeTargetLanguage(user.uid, profile, { source: 'profile_write' });
      return jsonResponse(res, 200, {
        ok: true,
        planStale: planAffected,
        profile: await responseForProfile(user.uid, user.email, profile),
      }, corsHeaders(req));
    }

    return jsonResponse(res, 405, { error: 'method_not_allowed' }, corsHeaders(req));
  } catch (err) {
    return handleError(err, req, res);
  }
}
