// Node runtime — finalize a placement session.
//
//   POST /api/placement/complete
//     body: { sessionId, writingSample? }
//     returns: { cefrLevel, receptiveBand, productiveBand, skillScores, summary }
//
// Grades the optional writing sample, aggregates final CEFR with 70/30
// receptive/productive weighting, writes the user doc + audit doc.

import { requireUser, corsHeaders, jsonResponse, handleError } from '../../lib/auth-node.js';
import { randomUUID } from 'node:crypto';
import { logWarn } from '../../lib/logger.js';
import { db } from '../../lib/firebase-admin.js';
import { FieldValue } from 'firebase-admin/firestore';
import { consume, RateLimitError } from '../../lib/ratelimit.js';
import { planJSON } from '../../lib/providers.js';
import {
  placementWritingRubricPrompt,
  PLACEMENT_RUBRIC_SCHEMA,
  aggregateFinalBand,
  skillSubScores,
} from '../../lib/placementPrompts.js';
import { ensureLanguageTrack, trackSubdocPath, writeTrack } from '../../lib/languageTracks.js';
import { DEFAULT_LEVEL } from '../../lib/levels.js';
import { prepareVoiceCompletion, VOICE_PLACEMENT_MODE } from '../../lib/placementVoice.js';
import { assertPlacementRetakeAccess, hasAllLanguageAccess } from '../../lib/entitlements.js';

const COMPLETE_DAILY_LIMIT = 5;
const MAX_WRITING_CHARS = 800;
const COMPLETION_LEASE_MS = 2 * 60 * 1000;

import { readBody } from '../../lib/http.js';

function storedCompletionResult(session = {}) {
  const stored = session.completionResult;
  if (stored && typeof stored === 'object' && typeof stored.cefrLevel === 'string') {
    return stored;
  }
  if (typeof session.finalBand !== 'string' || !session.finalBand) return null;
  // Backward-compatible replay for sessions completed before completionResult
  // was persisted. The client tolerates missing per-skill detail and can still
  // confirm the authoritative CEFR result without rerunning finalization.
  return {
    cefrLevel: session.finalBand,
    receptiveBand: session.receptiveBand || session.finalReceptiveBand || null,
    productiveBand: session.productiveBand || null,
    speakingBand: session.speakingBand || null,
    skillScores: {},
    auditId: session.auditId || null,
    planStale: true,
  };
}

function timestampMillis(value) {
  const millis = value?.toMillis?.() ?? new Date(value || 0).getTime();
  return Number.isFinite(millis) ? millis : 0;
}

async function releaseCompletionLease(ref, leaseId) {
  if (!ref || !leaseId) return;
  await db().runTransaction(async (tx) => {
    const snapshot = await tx.get(ref);
    if (!snapshot.exists) return;
    const live = snapshot.data() || {};
    if (live.done || live.completionLeaseId !== leaseId) return;
    const uid = ref.path.split('/')[1];
    const accountRef = db().doc(`users/${uid}`);
    const accountSnap = await tx.get(accountRef);
    const account = accountSnap.data() || {};
    tx.set(ref, {
      completionLeaseId: null,
      completionLeaseUntil: null,
      updatedAt: FieldValue.serverTimestamp(),
    }, { merge: true });
    if (account.placementCompletionLeaseId === leaseId) {
      tx.set(accountRef, { placementCompletionLeaseId: null, placementCompletionLeaseUntil: null, placementCompletionSessionId: null }, { merge: true });
    }
  });
}

async function gradeWritingSample({ targetLanguage, band, sample, nativeLanguage }) {
  const sys = placementWritingRubricPrompt({ targetLanguage, band, sample, nativeLanguage });
  const userMsg = `Score the sample now and return ONLY the JSON.`;
  const result = await planJSON({
    schema: PLACEMENT_RUBRIC_SCHEMA,
    requested: 'deepseek',
    messages: [
      { role: 'system', content: sys },
      { role: 'user', content: userMsg },
    ],
    temperature: 0.2,
    maxTokens: 600,
  });
  return { rubric: result.plan, provider: result.provider, model: result.model };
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

  let completionLeaseRef = null;
  let completionLeaseId = null;
  try {
    const user = await requireUser(req);
    const body = await readBody(req);
    const sessionId = String(body.sessionId || '').slice(0, 64);
    const writingSample = typeof body.writingSample === 'string'
      ? body.writingSample.slice(0, MAX_WRITING_CHARS) : '';
    const skipped = body.skipped === true;

    if (!sessionId) return jsonResponse(res, 400, { error: 'sessionId_required' }, corsHeaders(req));
    if (!/^[A-Za-z0-9_-]{8,64}$/.test(sessionId)) {
      return jsonResponse(res, 400, { error: 'invalid_sessionId' }, corsHeaders(req));
    }

    const resolvedTrack = await ensureLanguageTrack(user.uid, {
      targetLanguage: body.targetLanguage || body.language,
    }, {
      level: DEFAULT_LEVEL, targetLanguage: 'en', nativeLanguage: 'es',
    }, { create: false, activate: false });
    let sessionRef = db().doc(trackSubdocPath(user.uid, resolvedTrack.targetLanguage, 'placementSessions', sessionId));
    let sessionSnap = await sessionRef.get();
    if (!sessionSnap.exists) {
      const legacyRef = db().doc(`users/${user.uid}/placementSessions/${sessionId}`);
      const legacySnap = await legacyRef.get();
      if (legacySnap.exists) {
        sessionRef = legacyRef;
        sessionSnap = legacySnap;
      }
    }
    if (!sessionSnap.exists) {
      return jsonResponse(res, 404, { error: 'session_not_found' }, corsHeaders(req));
    }
    let session = sessionSnap.data();
    if (session.done) {
      const replay = storedCompletionResult(session);
      if (replay) return jsonResponse(res, 200, replay, corsHeaders(req));
      return jsonResponse(res, 410, { error: 'session_done' }, corsHeaders(req));
    }
    if (session.currentIndex < session.total) {
      return jsonResponse(res, 400, { error: 'session_incomplete', need: session.total - session.currentIndex }, corsHeaders(req));
    }

    completionLeaseRef = sessionRef;
    completionLeaseId = randomUUID();
    let claim = null;
    await db().runTransaction(async (tx) => {
      const liveSnapshot = await tx.get(sessionRef);
      if (!liveSnapshot.exists) {
        claim = { error: 'session_not_found', status: 404 };
        return;
      }
      const live = liveSnapshot.data() || {};
      if (live.done) {
        const replay = storedCompletionResult(live);
        claim = replay
          ? { replay }
          : { error: 'session_done', status: 410 };
        return;
      }
      if (live.currentIndex < live.total) {
        claim = { error: 'session_incomplete', status: 400, need: live.total - live.currentIndex };
        return;
      }
      if (live.completionLeaseId
          && timestampMillis(live.completionLeaseUntil) > Date.now()) {
        claim = { error: 'completion_in_progress', status: 409, retryable: true };
        return;
      }
      const accountRef = db().doc(`users/${user.uid}`);
      const accountSnap = await tx.get(accountRef);
      const account = accountSnap.data() || {};
      const ownsCompletedResult = account.placementCompletedSessionId === sessionId
        || account.placementEvidence?.auditId === `completion_${sessionId}`;
      if (!ownsCompletedResult) assertPlacementRetakeAccess({ profile: account });
      // Reserve the one free assessment across sessions, not just this session.
      // This closes the pre-start-many-sessions bypass while preserving retries.
      if (!hasAllLanguageAccess(account)) {
        if (account.placementCompletionSessionId && account.placementCompletionSessionId !== sessionId
          && timestampMillis(account.placementCompletionLeaseUntil) > Date.now()) {
          claim = { error: 'completion_in_progress', status: 409, retryable: true };
          return;
        }
        tx.set(accountRef, { placementCompletionSessionId: sessionId, placementCompletionLeaseId: completionLeaseId,
          placementCompletionLeaseUntil: new Date(Date.now() + COMPLETION_LEASE_MS),
        }, { merge: true });
      }
      tx.set(sessionRef, {
        completionLeaseId,
        completionLeaseUntil: new Date(Date.now() + COMPLETION_LEASE_MS),
        updatedAt: FieldValue.serverTimestamp(),
      }, { merge: true });
      claim = { session: live };
    });

    if (claim?.replay) {
      completionLeaseId = null;
      return jsonResponse(res, 200, claim.replay, corsHeaders(req));
    }
    if (claim?.error) {
      completionLeaseId = null;
      return jsonResponse(res, claim.status, {
        error: claim.error,
        ...(claim.need != null ? { need: claim.need } : {}),
        ...(claim.retryable ? { retryable: true } : {}),
      }, corsHeaders(req));
    }
    session = claim.session;
    let prepared = session.completionPrepared?.version === 1
      ? session.completionPrepared
      : null;

    if (!prepared) {
      try {
        await consume({ uid: user.uid, bucket: 'placement_complete_daily', limit: COMPLETE_DAILY_LIMIT });
      } catch (e) {
        await releaseCompletionLease(completionLeaseRef, completionLeaseId);
        completionLeaseId = null;
        if (e instanceof RateLimitError) {
          return jsonResponse(res, 429, { error: 'rate_limited', bucket: 'placement_complete_daily' }, corsHeaders(req));
        }
        throw e;
      }

      let candidate;
      if (session.mode === VOICE_PLACEMENT_MODE) {
        candidate = await prepareVoiceCompletion(session, sessionId);
      } else {
      // Productive grading is the only non-deterministic part of finalization.
      // Persist its result before any audit/track side effects so a retry after
      // a partial write cannot regrade into a different CEFR result.
      let rubric = null;
      let productiveBand = null;
      let writingSampleSkipped = true;
      if (!skipped && writingSample.trim().length >= 10) {
        try {
          const out = await gradeWritingSample({
            targetLanguage: session.targetLanguage,
            band: session.writingPromptBand || session.band,
            sample: writingSample,
            nativeLanguage: session.nativeLanguage,
          });
          rubric = out.rubric;
          productiveBand = rubric?.suggestedBand || null;
          writingSampleSkipped = false;
        } catch (e) {
          logWarn('placement.complete', 'rubric_failed', { uid: user.uid, sessionId, err: e?.message || e });
          // Continue without productive score — receptive-only is still valid.
        }
      }
      const speakingBand = session.speakingBand || session.speaking?.suggestedBand || null;
      const speakingSampleSkipped = !speakingBand;

      // Build flat items[] for aggregation, filtering out any entries that
      // might be corrupted (missing band/skill). This prevents a single bad
      // item ref from crashing the entire finalization.
      const itemsForAgg = session.items.slice(0, session.total).map((it, i) => ({
        band: it?.band || null,
        skill: it?.skill || null,
        idx: i,
      })).filter((it) => it.band && it.skill);
      const answersForAgg = session.answers.slice(0, session.total).map((a, i) => ({
        correct: !!a?.correct,
        band: a?.band || itemsForAgg[i]?.band || null,
      }));

      if (itemsForAgg.length === 0) {
        await releaseCompletionLease(completionLeaseRef, completionLeaseId);
        completionLeaseId = null;
        return jsonResponse(res, 500, { error: 'session_corrupt_no_items' }, corsHeaders(req));
      }

      const { finalBand, receptiveBand } = aggregateFinalBand({
        items: itemsForAgg,
        answers: answersForAgg,
        productiveBand,
        speakingBand,
      });
      const subScores = skillSubScores(itemsForAgg, answersForAgg);
      const auditId = `completion_${sessionId}`;
      const completionResult = {
        cefrLevel: finalBand,
        receptiveBand,
        productiveBand: productiveBand || null,
        speakingBand: speakingBand || null,
        skillScores: subScores,
        auditId,
        planStale: true,
      };
      candidate = {
        version: 1,
        auditId,
        finalBand,
        receptiveBand,
        productiveBand: productiveBand || null,
        speakingBand: speakingBand || null,
        skillScores: subScores,
        rubric: rubric || null,
        writingSample: writingSample || null,
        writingSampleSkipped,
        speakingSampleSkipped,
        completionResult,
      };
      }

      await db().runTransaction(async (tx) => {
        const liveSnapshot = await tx.get(sessionRef);
        if (!liveSnapshot.exists) throw Object.assign(new Error('session_not_found'), { status: 404 });
        const live = liveSnapshot.data() || {};
        if (live.completionLeaseId !== completionLeaseId) {
          throw Object.assign(new Error('completion_lease_lost'), { status: 409 });
        }
        if (live.completionPrepared?.version === 1) {
          prepared = live.completionPrepared;
          return;
        }
        tx.set(sessionRef, {
          completionPrepared: candidate,
          completionPreparedAt: FieldValue.serverTimestamp(),
          updatedAt: FieldValue.serverTimestamp(),
        }, { merge: true });
        prepared = candidate;
      });
    }

    const {
      auditId,
      finalBand,
      receptiveBand,
      productiveBand,
      speakingBand,
      skillScores: subScores,
      rubric,
      writingSample: preparedWritingSample,
      writingSampleSkipped,
      speakingSampleSkipped,
      completionResult,
    } = prepared;
    const speakingRubric = session.speakingRubric || session.speaking?.rubric || null;
    const speakingSamples = Array.isArray(session.speakingSamples)
      ? session.speakingSamples
      : (Array.isArray(session.speaking?.samples) ? session.speaking.samples : []);
    const auditRef = db().doc(trackSubdocPath(user.uid, session.targetLanguage, 'placements', auditId));

    // Audit doc: full transcript so we can debug bad placements later.
    await auditRef.set({
      sessionId,
      targetLanguage: session.targetLanguage,
      nativeLanguage: session.nativeLanguage,
      finalBand, receptiveBand, productiveBand, speakingBand,
      skillScores: subScores,
      itemCount: session.total,
      items: session.items,
      answers: session.answers,
      rubric,
      speakingRubric,
      writingSample: preparedWritingSample,
      speakingSamples,
      writingSampleSkipped,
      speakingSampleSkipped,
      mode: session.mode || 'mixed_v1',
      assessmentScope: completionResult.assessmentScope || 'mixed_skills',
      isProvisional: completionResult.isProvisional === true,
      createdAt: FieldValue.serverTimestamp(),
    });

    // User doc: cefrLevel becomes the source of truth used by all AI routes.
    await writeTrack(user.uid, session.targetLanguage, {
      cefrLevel: finalBand,
      cefrAssessedAt: FieldValue.serverTimestamp(),
      cefrSource: 'placement',
      cefrLevelSuggestion: null, // clear any stale suggestion from passive recalibration
      placementEvidence: {
        auditId,
        skillScores: subScores,
        receptiveBand,
        productiveBand: productiveBand || null,
        speakingBand: speakingBand || null,
        itemCount: session.total,
        writingSampleSkipped,
        speakingSampleSkipped,
        assessedAt: FieldValue.serverTimestamp(),
      },
      // Flat aliases preserve compatibility with older plan readers.
      placementSkillScores: subScores,
      placementReceptiveBand: receptiveBand,
      placementProductiveBand: productiveBand || null,
      placementSpeakingBand: speakingBand || null,
      planStaleAt: FieldValue.serverTimestamp(),
      // Don't overwrite targetLanguage/nativeLanguage here — onboarding already
      // set those, and a later "re-take" shouldn't change the user's chosen
      // language pair (just the level).
      nativeLanguage: session.nativeLanguage,
      isProvisional: completionResult.isProvisional === true,
    }, { activate: true });

    // Account-wide durable proof remains after switching tracks/self-ratings.
    await db().doc(`users/${user.uid}`).set({ placementCompletedAt: FieldValue.serverTimestamp(), placementCompletedSessionId: sessionId,
      placementCompletionSessionId: null, placementCompletionLeaseId: null, placementCompletionLeaseUntil: null,
    }, { merge: true });

    // Mark session done so it can't be replayed.
    await sessionRef.set({
      done: true,
      finalBand,
      completionResult,
      completedAt: FieldValue.serverTimestamp(),
      completionPrepared: null,
      completionLeaseId: null,
      completionLeaseUntil: null,
    }, { merge: true });
    completionLeaseId = null;

    return jsonResponse(res, 200, completionResult, corsHeaders(req));
  } catch (err) {
    try {
      await releaseCompletionLease(completionLeaseRef, completionLeaseId);
    } catch (releaseError) {
      logWarn('placement.complete', 'lease_release_failed', { err: releaseError?.message || releaseError });
    }
    return handleError(err, req, res);
  }
}
