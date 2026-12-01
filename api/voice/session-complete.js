// Complete a voice session from server-observed conversation evidence.

import { requireUser, corsHeaders, jsonResponse, handleError } from '../../lib/auth-node.js';
import { readBody } from '../../lib/http.js';
import { db } from '../../lib/firebase-admin.js';
import { ensureLanguageTrack, trackSubdocPath } from '../../lib/languageTracks.js';
import { awardProgressEvent, resolveTzOffset } from '../../lib/progress-events.js';
import { resolveTrustedPracticeContext } from '../../lib/practice-runs.js';
import { FieldValue } from 'firebase-admin/firestore';
import { recordActivitySummary } from '../../lib/activity-summary.js';
import { buildActivityCompletionResult } from '../../lib/activity-result.js';
import { appendQualifiedPracticeOutbox, tryRecordQualifiedPractice, QUALIFIED_PRACTICE_POLICY_VERSION } from '../../lib/qualified-practice.js';

function safeId(value, max = 160) {
  const id = String(value || '').trim();
  if (!id || id.length > max || !/^[a-zA-Z0-9._:-]+$/.test(id)) return '';
  return id;
}

function toMillis(value) {
  if (!value) return 0;
  if (Number.isFinite(Number(value))) return Number(value);
  if (typeof value.toMillis === 'function') {
    try { return value.toMillis(); } catch { return 0; }
  }
  if (typeof value.toDate === 'function') {
    try { return value.toDate().getTime(); } catch { return 0; }
  }
  return 0;
}

function completedResponse(session = {}) {
  const startXp = Math.max(0, Number(session.startXp || session.startXpDelta || 0));
  const turnXp = Math.max(0, Number(session.turnXp || 0));
  const endXp = Math.max(0, Number(session.endXp || 0));
  const totalXp = Math.max(0, Number(session.totalXp || session.sessionXp || (startXp + turnXp + endXp)));
  const courseContext = session.courseContext?.creditAuthorized === true
    ? session.courseContext
    : {};
  const response = {
    ok: true,
    replay: true,
    status: session.status || 'ended',
    qualified: session.qualified === true,
    turnCount: Math.max(0, Number(session.turnCount || 0)),
    activeMinutes: Math.max(0, Number(session.activeMinutes || session.elapsedMinutes || 0)),
    // A completed-session response is always a replay. Keep the historical
    // award available for the recap, but never invite the client to animate or
    // apply that XP a second time.
    xpDelta: 0,
    originalXpDelta: endXp,
    startXp,
    turnXp,
    endXp,
    totalXp,
    sessionXp: totalXp,
  };
  return {
    ...response,
    completion: buildActivityCompletionResult({
      activityId: 'voice-session',
      attemptId: session.voiceSessionId || null,
      score: session.qualified === true ? 1 : 0,
      saved: true,
      replay: true,
      progress: { xpDelta: 0 },
      skill: 'speaking',
      ...courseContext,
    }),
  };
}

function trustedCourseContext(session = {}) {
  return session.courseContext?.creditAuthorized === true
    ? session.courseContext
    : {
        topicId: null,
        lessonId: null,
        canDoId: null,
        courseRunId: '',
        source: 'voice',
        questStep: '',
        creditAuthorized: false,
        curriculum: null,
      };
}

function originalXpFromProgress(result = {}, fallback = 0) {
  return Math.max(
    0,
    Number(result?.replay ? result?.originalXpDelta : result?.xpDelta)
      || Number(fallback)
      || 0,
  );
}

async function saveVoiceActivitySummary({
  uid,
  language,
  voiceSessionId,
  courseContext,
} = {}) {
  let summary;
  try {
    summary = await recordActivitySummary({
      uid,
      language,
      activityId: 'voice-session',
      mode: 'conversation',
      skill: 'speaking',
      score: 1,
      responseModality: 'speaking',
      topicId: courseContext.topicId,
      lessonId: courseContext.lessonId,
      canDoId: courseContext.canDoId,
      courseRunId: courseContext.courseRunId,
      source: courseContext.source,
      questStep: courseContext.questStep,
      eventId: `voice-session:${voiceSessionId}:ended`,
    });
  } catch {
    summary = null;
  }
  if (summary?.ok !== true) {
    const error = new Error('voice_activity_summary_not_saved');
    error.status = 503;
    error.detail = { retryable: true };
    throw error;
  }
  return summary;
}

async function awardVoiceSessionEnd({
  uid,
  body,
  session,
  resolved,
  language,
  voiceSessionId,
  conversationId,
  activeMinutes,
  courseContext,
} = {}) {
  const trustedPractice = await resolveTrustedPracticeContext({
    uid,
    resolved,
    effectiveLevel: session.level || resolved.level,
    practiceRunId: body.practiceRunId || session.practiceRunId,
    promptId: session.promptId || '',
    topicId: '',
  });
  const tzOffsetMinutes = await resolveTzOffset(uid, body.tzOffsetMinutes);
  return awardProgressEvent({
    uid,
    event: 'session_ended',
    payload: {
      minutes: activeMinutes,
      skill: 'speaking',
      source: 'voice',
      conversationId: conversationId || session.conversationId || null,
      voiceSessionId,
      practiceContext: trustedPractice.context || {},
      curriculum: courseContext.creditAuthorized ? courseContext.curriculum : null,
      topicId: courseContext.topicId || '',
      lessonId: courseContext.lessonId || '',
      canDoId: courseContext.canDoId || '',
      courseRunId: courseContext.courseRunId || '',
      questStep: courseContext.questStep || '',
    },
    language,
    tzOffsetMinutes,
    eventId: `voice-session:${voiceSessionId}:ended`,
  });
}

async function reconcileEndedSession({
  uid,
  body,
  session,
  sessionRef,
  resolved,
  language,
  voiceSessionId,
  conversationId,
} = {}) {
  if (session.qualified !== true) return session;

  const courseContext = trustedCourseContext(session);
  let sideEffects = session.sideEffects && typeof session.sideEffects === 'object'
    ? { ...session.sideEffects }
    : {};
  let endXp = Math.max(0, Number(session.endXp || 0));

  // Older or partially-written ended sessions may not have reconciliation
  // flags. Replaying the deterministic progress event proves the award exists
  // without creating a second one.
  if (sideEffects.progressSaved !== true) {
    const progress = await awardVoiceSessionEnd({
      uid,
      body,
      session,
      resolved,
      language,
      voiceSessionId,
      conversationId,
      activeMinutes: Math.max(0, Number(session.activeMinutes || session.elapsedMinutes || 0)),
      courseContext,
    });
    endXp = Math.max(endXp, originalXpFromProgress(progress));
    sideEffects = {
      ...sideEffects,
      progressSaved: true,
      progressEventId: `voice-session:${voiceSessionId}:ended`,
      progressSavedAt: FieldValue.serverTimestamp(),
    };
    await sessionRef.set({ endXp, sideEffects }, { merge: true });
  }

  if (sideEffects.activitySummarySaved !== true) {
    await saveVoiceActivitySummary({
      uid,
      language,
      voiceSessionId,
      courseContext,
    });
    sideEffects = {
      ...sideEffects,
      activitySummarySaved: true,
      activitySummaryEventId: `voice-session:${voiceSessionId}:ended`,
      activitySummarySavedAt: FieldValue.serverTimestamp(),
      reconciledAt: FieldValue.serverTimestamp(),
    };
    await sessionRef.set({ sideEffects }, { merge: true });
  }

  const startXp = Math.max(0, Number(session.startXp || session.startXpDelta || 0));
  const turnXp = Math.max(0, Number(session.turnXp || 0));
  const totalXp = startXp + turnXp + endXp;
  await sessionRef.set({
    endXp,
    totalXp,
    sessionXp: totalXp,
    sideEffects,
    correctionLedger: [],
    updatedAt: FieldValue.serverTimestamp(),
  }, { merge: true });
  return {
    ...session,
    endXp,
    totalXp,
    sessionXp: totalXp,
    sideEffects,
  };
}

function activeMinutesFromTurnEvidence({ startedAtMs = 0, turnDocs = [], lastTurnAt } = {}) {
  const times = turnDocs.map((doc) => toMillis(doc.data()?.recordedAt)).filter((value) => value > 0).sort((a, b) => a - b);
  if (!times.length) {
    const fallback = toMillis(lastTurnAt);
    if (fallback > 0) times.push(fallback);
  }
  if (!times.length) return 0;
  let activeMs = startedAtMs > 0
    ? Math.min(2 * 60_000, Math.max(0, times[0] - startedAtMs))
    : 0;
  for (let index = 1; index < times.length; index += 1) {
    // A learner can pause to think, but an abandoned open connection must not
    // become study time. Count at most three minutes between observed turns.
    activeMs += Math.min(3 * 60_000, Math.max(0, times[index] - times[index - 1]));
  }
  return Math.max(0, Math.min(120, activeMs / 60_000));
}

export default async function handler(req, res) {
  if (req.method === 'OPTIONS') {
    res.statusCode = 204;
    for (const [key, value] of Object.entries(corsHeaders(req))) res.setHeader(key, value);
    return res.end();
  }
  if (req.method !== 'POST') {
    return jsonResponse(res, 405, { error: 'method_not_allowed' }, corsHeaders(req));
  }

  try {
    const user = await requireUser(req);
    const body = await readBody(req);
    const conversationId = safeId(body.conversationId);
    const voiceSessionId = safeId(body.voiceSessionId) || (conversationId ? `legacy-${conversationId}` : '');
    if (!voiceSessionId) {
      return jsonResponse(res, 400, { error: 'voice_session_id_required' }, corsHeaders(req));
    }

    const resolved = await ensureLanguageTrack(user.uid, {
      targetLanguage: body.language || 'en',
    }, { targetLanguage: 'en' }, { create: false, activate: false });
    const language = resolved.targetLanguage;
    const sessionRef = db().doc(trackSubdocPath(user.uid, language, 'voiceSessions', voiceSessionId));
    const [sessionSnap, turnProgressSnap] = await Promise.all([
      sessionRef.get(),
      sessionRef.collection('turns').get(),
    ]);
    const session = sessionSnap.exists ? (sessionSnap.data() || {}) : null;
    const qualificationInput = { uid: user.uid, language, evidence: { kind: 'voice_session', voiceSessionId } };
    if (session && ['ended', 'ended_no_activity'].includes(session.status)) {
      const qualifiedPractice = session.qualificationPolicyVersion === QUALIFIED_PRACTICE_POLICY_VERSION
        ? await tryRecordQualifiedPractice(qualificationInput) : null;
      const reconciled = await reconcileEndedSession({
        uid: user.uid,
        body,
        session,
        sessionRef,
        resolved,
        language,
        voiceSessionId,
        conversationId,
      });
      await sessionRef.set({ correctionLedger: [] }, { merge: true });
      return jsonResponse(res, 200, { ...completedResponse(reconciled), qualifiedPractice }, corsHeaders(req));
    }
    const expectedTurnIds = Array.isArray(session?.turnIds) ? session.turnIds : [];
    const expectedTurnIdSet = new Set(expectedTurnIds.map(String));
    const recordedTurnIds = new Set(turnProgressSnap.docs.map((doc) => String(doc.data()?.turnId || doc.id || '')));
    const hasAllTurnEvidence = expectedTurnIds.every((turnId) => recordedTurnIds.has(String(turnId)));
    if (!session
        || (session.conversationId && (!conversationId || session.conversationId !== conversationId))
        || !hasAllTurnEvidence) {
      return jsonResponse(res, 409, {
        error: 'voice_session_evidence_pending',
        retryable: true,
      }, corsHeaders(req));
    }

    const qualified = expectedTurnIds.length > 0 && hasAllTurnEvidence;
    let qualifiedPractice = null;
    if (qualified) {
      // Persist the earned evidence/clock before optional XP or summary writes.
      // Re-entering after a partial failure preserves this original endedAt.
      await db().runTransaction(async (tx) => {
        const currentSnap = await tx.get(sessionRef);
        const current = currentSnap.data() || {};
        if (current.qualificationPolicyVersion !== QUALIFIED_PRACTICE_POLICY_VERSION) {
          tx.set(sessionRef, {
            qualified: true,
            qualificationPolicyVersion: QUALIFIED_PRACTICE_POLICY_VERSION,
            status: 'ending',
            turnCount: expectedTurnIds.length,
            endedAt: FieldValue.serverTimestamp(),
          }, { merge: true });
        }
        appendQualifiedPracticeOutbox(tx, qualificationInput);
      });
      qualifiedPractice = await tryRecordQualifiedPractice(qualificationInput);
    }
    const startedAtMs = Number(session.startedAtMs || body.startedAtMs || 0);
    const activeMinutes = qualified
      ? activeMinutesFromTurnEvidence({ startedAtMs, turnDocs: turnProgressSnap.docs, lastTurnAt: session.lastTurnAt })
      : 0;
    const courseContext = trustedCourseContext(session);
    let sideEffects = session.sideEffects && typeof session.sideEffects === 'object'
      ? { ...session.sideEffects }
      : {};
    let result = null;
    let progressWasReplay = false;
    let endXp = Math.max(0, Number(session.endXp || 0));
    if (qualified && sideEffects.progressSaved !== true) {
      result = await awardVoiceSessionEnd({
        uid: user.uid,
        body,
        session,
        resolved,
        language,
        voiceSessionId,
        conversationId,
        activeMinutes,
        courseContext,
      });
      progressWasReplay = result?.replay === true;
      endXp = Math.max(endXp, originalXpFromProgress(result));
      sideEffects = {
        ...sideEffects,
        progressSaved: true,
        progressEventId: `voice-session:${voiceSessionId}:ended`,
        progressSavedAt: FieldValue.serverTimestamp(),
      };
      // Persist the confirmed award before starting the next side effect. If a
      // later write fails, a retry can skip the award and continue safely.
      await sessionRef.set({ endXp, sideEffects }, { merge: true });
    } else if (qualified) {
      progressWasReplay = true;
    }

    let summaryWasReplay = false;
    if (qualified && sideEffects.activitySummarySaved !== true) {
      const summary = await saveVoiceActivitySummary({
        uid: user.uid,
        language,
        voiceSessionId,
        courseContext,
      });
      summaryWasReplay = summary?.replay === true;
      sideEffects = {
        ...sideEffects,
        activitySummarySaved: true,
        activitySummaryEventId: `voice-session:${voiceSessionId}:ended`,
        activitySummarySavedAt: FieldValue.serverTimestamp(),
        reconciledAt: FieldValue.serverTimestamp(),
      };
      await sessionRef.set({ sideEffects }, { merge: true });
    } else if (qualified) {
      summaryWasReplay = true;
    }
    const turnXp = turnProgressSnap.docs.reduce(
      (sum, doc) => expectedTurnIdSet.has(String(doc.data()?.turnId || doc.id || ''))
        ? sum + Math.max(0, Number(doc.data()?.xpDelta || 0))
        : sum,
      0,
    );
    const startXp = Math.max(0, Number(session.startXp || session.startXpDelta || 0));
    if (!qualified) endXp = 0;
    const totalXp = startXp + turnXp + endXp;
    const status = qualified ? 'ended' : 'ended_no_activity';
    const replay = qualified && (progressWasReplay || summaryWasReplay);
    await sessionRef.set({
      status,
      qualified,
      ...(!qualified ? { endedAt: FieldValue.serverTimestamp() } : {}),
      activeMinutes,
      elapsedMinutes: activeMinutes,
      turnCount: expectedTurnIds.length,
      turnXp,
      startXp,
      endXp,
      totalXp,
      sessionXp: totalXp,
      correctionLedger: [],
      ...(qualified ? { sideEffects } : {}),
      updatedAt: FieldValue.serverTimestamp(),
    }, { merge: true });

    const responseXpDelta = replay ? 0 : endXp;
    const response = {
      ok: true,
      replay,
      status,
      qualified,
      qualifiedPractice,
      turnCount: expectedTurnIds.length,
      activeMinutes,
      progress: result?.summary || null,
      xpDelta: responseXpDelta,
      originalXpDelta: endXp,
      turnXp,
      startXp,
      endXp,
      totalXp,
      sessionXp: totalXp,
    };
    return jsonResponse(res, 200, {
      ...response,
      completion: buildActivityCompletionResult({
        activityId: 'voice-session',
        attemptId: voiceSessionId,
        score: qualified ? 1 : 0,
        saved: true,
        replay,
        progress: { xpDelta: responseXpDelta },
        skill: 'speaking',
        ...courseContext,
      }),
    }, corsHeaders(req));
  } catch (error) {
    return handleError(error, req, res);
  }
}

export const __voiceSessionCompleteTest = {
  safeId,
  toMillis,
  completedResponse,
  activeMinutesFromTurnEvidence,
  originalXpFromProgress,
};
