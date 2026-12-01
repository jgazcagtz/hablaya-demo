// Node runtime — idempotent post-sign-in handler.
//
// Called by the client after a successful sign-in/sign-up flow (email/password
// or Google). Verifies the Firebase ID token, ensures a `users/{uid}` Firestore
// doc exists with the slim profile fields, and returns the basic user info.

import { requireUser, corsHeaders, jsonResponse, handleError } from '../lib/auth-node.js';
import { logWarn } from '../lib/logger.js';
import { db } from '../lib/firebase-admin.js';
import { FieldValue } from 'firebase-admin/firestore';
import { consumeIPSafe, IPRateLimitError } from '../lib/ratelimit-ip.js';
import { GOALS_VERSION, expandGoalHints } from '../lib/languageGoals.js';
import { ensureLanguageTrack, mirrorActiveTrack, readTrack } from '../lib/languageTracks.js';
import { readBody as _readJson, SMALL_MAX_BODY_BYTES } from '../lib/http.js';
import { applyPendingSupportForUser, sanitizeSupporterStatus } from '../lib/support.js';
import { DEFAULT_LEVEL } from '../lib/levels.js';
import { recordAcquisitionAvailability } from '../lib/acquisition-availability.js';

// Best-effort JSON body reader. The endpoint is fine without a body, so any
// failure (oversize, malformed) is treated as "no fields supplied".
async function readJsonBody(req) {
  try {
    const body = await _readJson(req, { maxBytes: SMALL_MAX_BODY_BYTES });
    return body && Object.keys(body).length ? body : null;
  } catch {
    return null;
  }
}

export default async function handler(req, res) {
  if (req.method === 'OPTIONS') {
    res.statusCode = 204;
    for (const [k, v] of Object.entries(corsHeaders(req))) res.setHeader(k, v);
    return res.end();
  }
  if (req.method !== 'POST') {
    return jsonResponse(res, 405, { error: 'method_not_allowed' }, corsHeaders(req));
  }

  try {
    try {
      await consumeIPSafe(req, { bucket: 'post_signin', limit: 100, windowSec: 3600 });
    } catch (e) {
      if (e instanceof IPRateLimitError) {
        return jsonResponse(res, 429, {
          error: 'ip_rate_limited',
          retryAfter: e.retryAfter,
        }, { ...corsHeaders(req), 'Retry-After': String(e.retryAfter) });
      }
      throw e;
    }

    const user = await requireUser(req);
    const claims = user.claims || {};
    const email = user.email || claims.email || null;

    // Optional client-supplied displayName — only honored on first-creation
    // so a returning user who later changes their display name in Firebase
    // Auth doesn't get clobbered by a stale value from the email-signup form.
    let suppliedDisplayName = null;
    let suppliedAvailability = null;
    try {
      const body = await readJsonBody(req);
      suppliedAvailability = body?.acquisitionContextAvailabilityV1 || null;
      if (body && typeof body.displayName === 'string') {
        const trimmed = body.displayName.trim();
        if (trimmed) suppliedDisplayName = trimmed.slice(0, 80);
      }
    } catch { /* ignore malformed body */ }

    const ref = db().doc(`users/${user.uid}`);
    const snap = await ref.get();

    const updates = { lastLogin: FieldValue.serverTimestamp() };
    let createdProfile = false;

    if (!snap.exists) {
      updates.email = email;
      updates.displayName = suppliedDisplayName || claims.name || null;
      if (suppliedDisplayName) updates.name = suppliedDisplayName;
      updates.photoURL = claims.picture || null;
      updates.createdAt = FieldValue.serverTimestamp();
      // Initialize CEFR fields as null — placement test populates them, or
      // onboarding falls back to self-rating which writes cefrSource:'self'.
      updates.cefrLevel = null;
      updates.cefrAssessedAt = null;
      updates.cefrSource = null;
      createdProfile = true;
    } else {
      // Backfill: existing users with a plan doc but no cefrLevel get the plan
      // level copied onto the profile so the new server-side level resolution
      // works for legacy accounts. This runs once per legacy user (the
      // condition fails on subsequent logins because cefrLevel is now set).
      const existing = snap.data() || {};
      if (existing.cefrLevel == null) {
        try {
          const planSnap = await db().doc(`users/${user.uid}/plan/current`).get();
          if (planSnap.exists) {
            const planLevel = planSnap.data()?.level;
            if (typeof planLevel === 'string' && /^[ABC][12]$/.test(planLevel)) {
              updates.cefrLevel = planLevel;
              updates.cefrAssessedAt = FieldValue.serverTimestamp();
              updates.cefrSource = 'self';
              // Pull other plan-tier fields onto the profile so the new
              // userProfile helper can resolve them server-side.
              const planTarget = planSnap.data()?.targetLanguage;
              const planNative = planSnap.data()?.nativeLanguage;
              const planGoals = planSnap.data()?.goals;
              const planHours = planSnap.data()?.hoursPerWeek;
              if (typeof planTarget === 'string' && existing.targetLanguage == null) updates.targetLanguage = planTarget;
              if (typeof planNative === 'string' && existing.nativeLanguage == null) updates.nativeLanguage = planNative;
              if (Array.isArray(planGoals) && existing.goals == null) updates.goals = planGoals.slice(0, 6);
              if (Number.isFinite(planHours) && existing.hoursPerWeek == null) updates.hoursPerWeek = planHours;
            }
          }
        } catch (e) {
          // Non-fatal — backfill is opportunistic. The user can re-take placement.
          logWarn('post-signin', 'cefr_backfill_failed', { uid: user.uid, err: e?.message || e });
        }
      }

      // Adaptive-goals backfill: existing users with goals but no
      // goalsVersion get stamped at v2 + their hints expanded so future AI
      // calls have language-aware context. Legacy goal ids ('exam',
      // 'conversational') pass through expandGoalHints as plain literals so
      // the AI prompt still receives intent. The "Refresh goals for X"
      // opt-in chip on /you surfaces only when this stamp ran (older
      // generic goals — user has the chance to upgrade interactively).
      if ((existing.goalsVersion == null || existing.goalsVersion < GOALS_VERSION)
          && Array.isArray(existing.goals)) {
        updates.goalsVersion = GOALS_VERSION;
        const target = existing.targetLanguage || updates.targetLanguage || 'en';
        try {
          updates.goalHints = expandGoalHints(target, existing.goals);
        } catch (e) {
          logWarn('post-signin', 'goal_hint_expand_failed', { uid: user.uid, err: e?.message || e });
        }
      }
    }

    await ref.set(updates, { merge: true });

    let acquisitionContextAvailabilityAcknowledged = false;
    if (suppliedAvailability) {
      try { acquisitionContextAvailabilityAcknowledged = await recordAcquisitionAvailability(user.uid, suppliedAvailability); }
      catch { /* Optional measurement must never prevent account bootstrap. */ }
    }

    let supportResult = null;
    if (email) {
      try {
        supportResult = await applyPendingSupportForUser(user.uid, email, { optionalHash: true });
      } catch (e) {
        logWarn('post-signin', 'support_claim_failed', { uid: user.uid, err: e?.message || e });
      }
    }

    const fresh = await ref.get();
    const profile = fresh.data() || {};
    const activeTargetLanguage = profile.activeTargetLanguage || profile.targetLanguage || null;
    if (activeTargetLanguage) {
      try {
        const ensured = await ensureLanguageTrack(user.uid, {
          targetLanguage: activeTargetLanguage,
          nativeLanguage: profile.nativeLanguage || 'es',
          level: profile.cefrLevel || DEFAULT_LEVEL,
          goals: profile.goals,
          hoursPerWeek: profile.hoursPerWeek || 5,
        }, {
          level: DEFAULT_LEVEL,
          targetLanguage: activeTargetLanguage,
          nativeLanguage: profile.nativeLanguage || 'es',
          hoursPerWeek: profile.hoursPerWeek || 5,
        }, { profile, create: true, activate: false, useIncomingLevelForNewTrack: true, entitlementSource: 'post_signin_backfill' });
        const trackSnap = await readTrack(user.uid, ensured.targetLanguage);
        await mirrorActiveTrack(user.uid, {
          ...(trackSnap.data || ensured.track),
          targetLanguage: ensured.targetLanguage,
          nativeLanguage: ensured.nativeLanguage,
          cefrLevel: ensured.level,
        });
      } catch (e) {
        logWarn('post-signin', 'track_backfill_failed', { uid: user.uid, err: e?.message || e });
      }
    }

    return jsonResponse(res, 200, {
      uid: user.uid,
      email,
      displayName: profile.displayName || null,
      profileCreated: createdProfile,
      ...(suppliedAvailability ? { acquisitionContextAvailabilityAcknowledged } : {}),
      cefrLevel: profile.cefrLevel || null,
      cefrSource: profile.cefrSource || null,
      activeTargetLanguage: profile.activeTargetLanguage || profile.targetLanguage || null,
      supporter: sanitizeSupporterStatus(supportResult?.supporter || profile.supporter),
    }, corsHeaders(req));
  } catch (err) {
    return handleError(err, req, res);
  }
}
