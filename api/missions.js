import { createHash } from 'node:crypto';
import { FieldValue } from 'firebase-admin/firestore';
import { requireUser, corsHeaders, jsonResponse, handleError } from '../lib/auth-node.js';
import { db } from '../lib/firebase-admin.js';
import { readBody as readJson, SMALL_MAX_BODY_BYTES } from '../lib/http.js';
import { ALLOWED_LANGS } from '../lib/languages.js';
import { ensureLanguageTrack } from '../lib/languageTracks.js';
import { DEFAULT_LEVEL } from '../lib/levels.js';
import { awardProgressEvent, resolveTzOffset } from '../lib/progress-events.js';
import { activityAttemptRef, assertOpenActivityAttempt } from '../lib/activity-attempts.js';
import { activitySummaryRef, recordActivitySummary } from '../lib/activity-summary.js';
import { consume } from '../lib/ratelimit.js';
import { buildActivityCompletionResult } from '../lib/activity-result.js';
import { recordOpsEvent } from '../lib/ops-telemetry.js';
import {
  MISSION_RUN_TTL_MS,
  listMissionManifests,
  missionManifest,
  missionStep,
  publicMissionMetadata,
  validateMissionManifest,
} from '../lib/mission-catalog.js';
import {
  MISSION_SPEAKING_MIN_SCORE,
  gradeMissionStep,
  missionCompletionScore,
  missionCorrectAnswer,
  missionResponseDigest,
  publicMissionRun,
} from '../lib/mission-runs.js';
import {
  missionAudioReceiptDigest,
  verifyMissionAudioReceipt,
} from '../lib/mission-audio-receipts.js';

const readBody = (req) => readJson(req, { maxBytes: SMALL_MAX_BODY_BYTES });
const REQUEST_ID_RE = /^[A-Za-z0-9._:-]{6,120}$/;
const EVIDENCE_KINDS = new Set(['audio_played', 'recording_completed']);
const MISSION_REQUEST_LEDGER_LIMIT = 96;
const MISSION_STEP_HISTORY_LIMIT = 60;
const MISSION_REQUEST_ACTION_LIMITS = Object.freeze({
  save_exit: 12,
  record_evidence: 12,
});
// Daily completion quota, mirroring the games API's GAME_MUTATION_DAILY_LIMITS.
// Missions had no mutation ceiling, so XP could be farmed by repeating
// completions; 40/day is far above any legitimate session length.
const MISSION_MUTATION_DAILY_LIMITS = Object.freeze({
  complete_run: 40,
});

function cleanText(value, max = 160) {
  return String(value || '').replace(/\s+/g, ' ').trim().slice(0, max);
}

function hasInvalidLanguage(value) {
  return value != null && value !== '' && !ALLOWED_LANGS.includes(String(value).slice(0, 5));
}

function deterministicAttemptId(uid, language, requestId) {
  const digest = createHash('sha256').update(`${uid}\u0000${language}\u0000${requestId}`).digest('hex').slice(0, 32);
  return `mission_${digest}`;
}

function missionRequestIdHash(requestId) {
  return createHash('sha256').update(String(requestId || '')).digest('hex');
}

function missionRequestPayloadDigest(action, payload = {}) {
  return createHash('sha256')
    .update(`${String(action || '')}\u0000${JSON.stringify(payload)}`)
    .digest('hex');
}

function missionRequestLedger(attempt = {}) {
  return Array.isArray(attempt.metadata?.requestLedger)
    ? attempt.metadata.requestLedger.filter((entry) => entry?.requestIdHash)
    : [];
}

function missionRequestReplay(attempt, { requestId, action, payloadDigest }) {
  const requestIdHash = missionRequestIdHash(requestId);
  const prior = missionRequestLedger(attempt)
    .find((entry) => entry.requestIdHash === requestIdHash);
  if (!prior) return null;
  if (prior.action !== action || prior.payloadDigest !== payloadDigest) {
    throw Object.assign(new Error('mission_request_conflict'), { status: 409 });
  }
  return prior;
}

function appendMissionRequest(attempt, { requestId, action, payloadDigest }) {
  const ledger = missionRequestLedger(attempt);
  const replay = missionRequestReplay(attempt, { requestId, action, payloadDigest });
  if (replay) return ledger;
  const actionLimit = MISSION_REQUEST_ACTION_LIMITS[action];
  if (actionLimit && ledger.filter((entry) => entry.action === action).length >= actionLimit) {
    throw Object.assign(new Error('mission_request_action_limit_reached'), { status: 429 });
  }
  if (ledger.length >= MISSION_REQUEST_LEDGER_LIMIT) {
    throw Object.assign(new Error('mission_request_limit_reached'), { status: 429 });
  }
  return [...ledger, {
    requestIdHash: missionRequestIdHash(requestId),
    action,
    payloadDigest,
    recordedAtMs: Date.now(),
  }];
}

function legacyRequestAction(attempt = {}, requestId = '') {
  const response = (Array.isArray(attempt.responseHistory) ? attempt.responseHistory : [])
    .find((entry) => entry?.requestId === requestId);
  if (response) return 'step';
  const evidence = Object.values(attempt.evidence || {})
    .find((entry) => entry?.requestId === requestId);
  if (evidence) return 'record_evidence';
  if (attempt.metadata?.saveRequestId === requestId) return 'save_exit';
  if (attempt.metadata?.requestId === requestId) return 'start_run';
  return '';
}

function normalizedStepAction(value, type = '') {
  if (value === 'advance' || value === 'advance_step') return 'advance_step';
  if (value === 'submit' || value === 'submit_step') return 'submit_step';
  return ['inspect', 'listen', 'speak'].includes(type) ? 'advance_step' : 'submit_step';
}

function deliveredMissionReceipt(evidence = {}, stepId, receiptDigest, nowMs = Date.now()) {
  const delivered = evidence.audioDeliveredItems?.[stepId];
  const rows = Array.isArray(delivered?.receipts) ? delivered.receipts : [];
  return rows.find((row) => row?.receiptDigest === receiptDigest
    && row?.status === 'delivered'
    && Number(row?.deliveredAtMs || 0) > 0
    && Number(row?.expiresAtMs || 0) > nowMs) || null;
}

async function resolveTrack(user, input = {}) {
  if (hasInvalidLanguage(input.language || input.targetLanguage)) {
    throw Object.assign(new Error('invalid_language'), { status: 400 });
  }
  return ensureLanguageTrack(user.uid, {
    targetLanguage: input.language || input.targetLanguage,
  }, {
    level: DEFAULT_LEVEL,
    targetLanguage: 'en',
    nativeLanguage: 'es',
  }, { create: false, activate: false });
}

function runPointer(attempt, missionId, status = 'active') {
  return {
    attemptId: attempt.attemptId,
    missionId,
    status,
    currentStepId: String(attempt.metadata?.currentStepId || ''),
    progress: publicMissionRun(
      missionManifest(missionId, attempt.language, attempt.metadata?.manifestVersion),
      attempt,
    )?.progress || null,
    expiresAt: attempt.expiresAt,
    updatedAtMs: Date.now(),
  };
}

async function readAttempt(uid, language, attemptId) {
  const snap = await activityAttemptRef(uid, language, attemptId).get();
  return snap.exists ? snap.data() : null;
}

async function activeRunFor(uid, language) {
  const summarySnap = await activitySummaryRef(uid, language).get();
  const pointer = summarySnap.exists ? summarySnap.data()?.activeMission : null;
  if (!pointer?.attemptId || !pointer?.missionId) return null;
  const attempt = await readAttempt(uid, language, pointer.attemptId);
  if (!attempt || attempt.status !== 'open') return null;
  const expiry = attempt.expiresAt?.toMillis?.() ?? attempt.expiresAt?.getTime?.() ?? Number(attempt.expiresAt || 0);
  if (expiry <= Date.now()) return null;
  const manifest = missionManifest(pointer.missionId, language, attempt.metadata?.manifestVersion);
  if (!manifest) return null;
  return publicMissionRun(manifest, attempt);
}

async function handleState(req, res, user, url) {
  const requestedLanguage = url.searchParams.get('language') || url.searchParams.get('targetLanguage') || '';
  const resolved = await resolveTrack(user, { language: requestedLanguage });
  const language = resolved.targetLanguage;
  const catalog = listMissionManifests(language).map(publicMissionMetadata);
  const activeRun = await activeRunFor(user.uid, language);
  return jsonResponse(res, 200, {
    ok: true,
    schema: 'MissionStateV1',
    language,
    catalog,
    activeRun,
    resumeWindowDays: 7,
  }, corsHeaders(req));
}

async function handleStart(req, res, user) {
  const body = await readBody(req);
  const requestId = cleanText(body.requestId, 120);
  const missionId = cleanText(body.missionId, 80);
  if (!REQUEST_ID_RE.test(requestId) || !missionId) {
    return jsonResponse(res, 400, { error: 'invalid_mission_start' }, corsHeaders(req));
  }
  const resolved = await resolveTrack(user, body);
  const language = resolved.targetLanguage;
  const manifest = missionManifest(missionId, language);
  if (!manifest || !validateMissionManifest(manifest)) {
    return jsonResponse(res, 400, { error: 'invalid_mission' }, corsHeaders(req));
  }
  const attemptId = deterministicAttemptId(user.uid, language, requestId);
  const attemptRef = activityAttemptRef(user.uid, language, attemptId);
  const summaryRef = activitySummaryRef(user.uid, language);
  const result = await db().runTransaction(async (tx) => {
    const [existing, summarySnap] = await Promise.all([tx.get(attemptRef), tx.get(summaryRef)]);
    if (existing.exists) {
      const prior = existing.data();
      if (prior.sourceId !== missionId) throw Object.assign(new Error('mission_request_conflict'), { status: 409 });
      return { replay: true, attempt: prior };
    }
    const now = Date.now();
    const activeMission = summarySnap.exists ? summarySnap.data()?.activeMission : null;
    const activeExpiryMs = activeMission?.expiresAt?.toMillis?.()
      ?? activeMission?.expiresAt?.getTime?.()
      ?? Number(activeMission?.expiresAt || 0);
    if (activeMission?.attemptId && activeMission.attemptId !== attemptId && activeExpiryMs > now) {
      throw Object.assign(new Error('mission_active_run_exists'), { status: 409 });
    }
    const attempt = {
      attemptId,
      uid: user.uid,
      language,
      type: 'scenario_mission',
      sourceId: missionId,
      mode: missionId,
      curriculum: null,
      answers: {},
      evidence: {},
      responseHistory: [],
      status: 'open',
      metadata: {
        manifestVersion: manifest.version,
        requestId,
        currentStepId: manifest.entryStepId,
        visitedStepIds: [],
        stepAttempts: {},
        firstTryCorrect: true,
        repairCount: 0,
        pathStepCount: 6,
        startedAtMs: now,
        savedAtMs: 0,
        requestLedgerVersion: 1,
        requestLedger: [{
          requestIdHash: missionRequestIdHash(requestId),
          action: 'start_run',
          payloadDigest: missionRequestPayloadDigest('start_run', { missionId }),
          recordedAtMs: now,
        }],
      },
      createdAt: FieldValue.serverTimestamp(),
      updatedAt: FieldValue.serverTimestamp(),
      expiresAt: new Date(now + MISSION_RUN_TTL_MS),
    };
    tx.create(attemptRef, attempt);
    tx.set(summaryRef, { activeMission: runPointer(attempt, missionId), updatedAt: FieldValue.serverTimestamp() }, { merge: true });
    return { replay: false, attempt };
  });
  await recordActivitySummary({
    uid: user.uid,
    language,
    activityId: `mission:${missionId}`,
    mode: missionId,
    skill: manifest.skills[0],
    status: 'started',
    responseModality: 'scenario',
    source: 'play',
    eventId: `mission:start:${attemptId}`,
  });
  return jsonResponse(res, result.replay ? 200 : 201, {
    ok: true,
    replay: result.replay,
    language,
    run: publicMissionRun(manifest, result.attempt),
  }, corsHeaders(req));
}

function evidenceForStep(attempt, stepId) {
  return attempt.evidence?.[stepId] || null;
}

async function handleEvidence(req, res, user) {
  const body = await readBody(req);
  const attemptId = cleanText(body.attemptId, 120);
  const stepId = cleanText(body.stepId, 80);
  const requestId = cleanText(body.requestId, 120);
  const kind = cleanText(body.kind, 40);
  if (!attemptId || !stepId || !REQUEST_ID_RE.test(requestId) || !EVIDENCE_KINDS.has(kind)) {
    return jsonResponse(res, 400, { error: 'invalid_mission_evidence' }, corsHeaders(req));
  }
  const resolved = await resolveTrack(user, body);
  const language = resolved.targetLanguage;
  const durationMs = Math.max(0, Math.min(120000, Math.round(Number(body.durationMs) || 0)));
  const audioReceipt = String(body.audioReceipt || '').trim().slice(0, 2048);
  const pronunciationEvidenceId = cleanText(body.pronunciationEvidenceId, 120);
  const audioReceiptDigest = kind === 'audio_played' && audioReceipt
    ? missionAudioReceiptDigest(audioReceipt)
    : '';
  const action = 'record_evidence';
  const payloadDigest = missionRequestPayloadDigest(action, {
    stepId,
    kind,
    ...(kind === 'recording_completed' ? { pronunciationEvidenceId } : { durationMs }),
    audioReceiptDigest,
  });
  const ref = activityAttemptRef(user.uid, language, attemptId);
  const result = await db().runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    const current = assertOpenActivityAttempt(snap.exists ? snap.data() : null, {
      uid: user.uid, language, type: 'scenario_mission',
    });
    const ledgerReplay = missionRequestReplay(current, { requestId, action, payloadDigest });
    if (ledgerReplay) return { replay: true, attempt: current };
    const legacyAction = legacyRequestAction(current, requestId);
    if (legacyAction && legacyAction !== action) {
      throw Object.assign(new Error('mission_request_conflict'), { status: 409 });
    }
    const priorEvidence = current.evidence?.[stepId];
    if (priorEvidence?.requestId === requestId) {
      const sameLegacyPayload = priorEvidence.kind === kind
        && (kind === 'recording_completed'
          ? priorEvidence.pronunciationEvidenceId === pronunciationEvidenceId
          : Number(priorEvidence.durationMs || 0) === durationMs)
        && (!priorEvidence.audioReceiptDigest
          || priorEvidence.audioReceiptDigest === audioReceiptDigest);
      if (!sameLegacyPayload) {
        throw Object.assign(new Error('mission_request_conflict'), { status: 409 });
      }
      return { replay: true, attempt: current };
    }
    if (current.metadata?.currentStepId !== stepId) throw Object.assign(new Error('mission_step_conflict'), { status: 409 });
    const step = missionStep(
      missionManifest(current.sourceId, language, current.metadata?.manifestVersion),
      stepId,
    );
    if (!step || (step.type === 'listen' && kind !== 'audio_played') || (step.type === 'speak' && kind !== 'recording_completed')) {
      throw Object.assign(new Error('invalid_mission_evidence'), { status: 400 });
    }
    const evidence = { ...(current.evidence || {}) };
    let authoritativeAudioDelivery = null;
    if (kind === 'audio_played') {
      if (!audioReceipt) {
        throw Object.assign(new Error('mission_audio_receipt_required'), { status: 409 });
      }
      const verified = verifyMissionAudioReceipt(audioReceipt, {
        uid: user.uid,
        language,
        attemptId,
        stepId,
      });
      const priorReceiptUse = Object.values(evidence)
        .find((entry) => entry?.audioReceiptDigest === verified.receiptDigest);
      if (priorReceiptUse && priorReceiptUse.requestId !== requestId) {
        throw Object.assign(new Error('mission_audio_receipt_reused'), { status: 409 });
      }
      authoritativeAudioDelivery = deliveredMissionReceipt(evidence, stepId, verified.receiptDigest);
      if (!authoritativeAudioDelivery) {
        throw Object.assign(new Error('mission_audio_stream_required'), { status: 409 });
      }
    }
    let authoritativeRecording = null;
    if (kind === 'recording_completed') {
      const pronunciationRequests = evidence.pronunciationRequests
        && typeof evidence.pronunciationRequests === 'object'
        ? evidence.pronunciationRequests
        : {};
      authoritativeRecording = pronunciationEvidenceId
        ? pronunciationRequests[pronunciationEvidenceId]
        : null;
      if (
        !authoritativeRecording
        || authoritativeRecording.stepId !== stepId
        || authoritativeRecording.authority !== 'pronunciation_api'
        || authoritativeRecording.serverScored !== true
        || authoritativeRecording.speechDetected !== true
        || Number(authoritativeRecording.durationMs || 0) < 500
        || Number(authoritativeRecording.score) < MISSION_SPEAKING_MIN_SCORE
      ) {
        throw Object.assign(new Error('mission_speaking_evidence_required'), { status: 409 });
      }
      const priorPronunciationUse = Object.values(evidence)
        .find((entry) => entry?.pronunciationEvidenceId === pronunciationEvidenceId);
      if (priorPronunciationUse && priorPronunciationUse.requestId !== requestId) {
        throw Object.assign(new Error('mission_speaking_evidence_reused'), { status: 409 });
      }
    }
    evidence[stepId] = {
      requestId,
      kind,
      durationMs: authoritativeRecording?.durationMs ?? durationMs,
      recordedAtMs: Date.now(),
      ...(audioReceiptDigest ? { audioReceiptDigest } : {}),
      ...(authoritativeAudioDelivery ? {
        audioDeliveryAuthority: 'mission_audio_delivery',
        serverVerifiedDelivery: true,
        audioDeliveredAtMs: authoritativeAudioDelivery.deliveredAtMs,
      } : {}),
      ...(authoritativeRecording ? {
        pronunciationEvidenceId,
        score: authoritativeRecording.score,
        authority: 'pronunciation_api',
        serverScored: true,
      } : {}),
    };
    const metadata = {
      ...current.metadata,
      requestLedgerVersion: 1,
      requestLedger: appendMissionRequest(current, { requestId, action, payloadDigest }),
    };
    const attempt = { ...current, evidence, metadata };
    tx.set(ref, { evidence, metadata, updatedAt: FieldValue.serverTimestamp() }, { merge: true });
    return { replay: false, attempt };
  });
  return jsonResponse(res, 200, {
    ok: true,
    replay: result.replay,
    saved: true,
    run: publicMissionRun(
      missionManifest(result.attempt.sourceId, language, result.attempt.metadata?.manifestVersion),
      result.attempt,
    ),
  }, corsHeaders(req));
}

async function handleStep(req, res, user, { advanceOnly = false } = {}) {
  const body = await readBody(req);
  const attemptId = cleanText(body.attemptId, 120);
  const stepId = cleanText(body.stepId, 80);
  const requestId = cleanText(body.requestId, 120);
  if (!attemptId || !stepId || !REQUEST_ID_RE.test(requestId)) {
    return jsonResponse(res, 400, { error: 'invalid_mission_step_submission' }, corsHeaders(req));
  }
  const resolved = await resolveTrack(user, body);
  const language = resolved.targetLanguage;
  const ref = activityAttemptRef(user.uid, language, attemptId);
  const summaryRef = activitySummaryRef(user.uid, language);
  const submittedAction = advanceOnly ? 'advance_step' : 'submit_step';
  const submittedDigest = missionResponseDigest(body.response);
  const payloadDigest = missionRequestPayloadDigest(submittedAction, {
    stepId,
    responseDigest: submittedDigest,
  });
  const transactionResult = await db().runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    const attempt = assertOpenActivityAttempt(snap.exists ? snap.data() : null, {
      uid: user.uid, language, type: 'scenario_mission',
    });
    const manifest = missionManifest(attempt.sourceId, language, attempt.metadata?.manifestVersion);
    const history = Array.isArray(attempt.responseHistory) ? [...attempt.responseHistory] : [];
    const ledgerReplay = missionRequestReplay(attempt, {
      requestId,
      action: submittedAction,
      payloadDigest,
    });
    const legacyAction = legacyRequestAction(attempt, requestId);
    if (legacyAction && legacyAction !== 'step') {
      throw Object.assign(new Error('mission_request_conflict'), { status: 409 });
    }
    const replay = history.find((entry) => entry.requestId === requestId);
    if (replay) {
      if (replay.stepId !== stepId
        || replay.responseDigest !== submittedDigest
        || normalizedStepAction(replay.action, replay.type) !== submittedAction) {
        throw Object.assign(new Error('mission_request_conflict'), { status: 409 });
      }
      const replayStep = missionStep(manifest, replay.stepId);
      return {
        replay: true,
        attempt,
        feedback: replay.correct
          ? { correct: true }
          : { correct: false, correctAnswer: missionCorrectAnswer(replayStep), explanationKey: replayStep?.explanationKey },
      };
    }
    if (ledgerReplay) {
      throw Object.assign(new Error('mission_request_replay_unavailable'), { status: 409 });
    }
    if (!manifest || attempt.metadata?.currentStepId !== stepId) {
      throw Object.assign(new Error('mission_step_conflict'), { status: 409 });
    }
    const step = missionStep(manifest, stepId);
    if (!step) throw Object.assign(new Error('invalid_mission_step'), { status: 400 });
    if (history.length >= MISSION_STEP_HISTORY_LIMIT) {
      throw Object.assign(new Error('mission_attempt_limit_reached'), { status: 429 });
    }
    if (advanceOnly && !['inspect', 'listen', 'speak'].includes(step.type)) {
      throw Object.assign(new Error('invalid_mission_advance'), { status: 400 });
    }
    const graded = gradeMissionStep(step, body.response, evidenceForStep(attempt, stepId));
    if (!graded.valid) throw Object.assign(new Error(graded.error || 'invalid_mission_response'), { status: 400 });
    const previousAttempts = attempt.metadata?.stepAttempts?.[stepId] || {};
    const attemptNumber = Math.max(0, Number(previousAttempts.attempts || 0)) + 1;
    const correct = graded.correct === true;
    const stepAttempts = {
      ...(attempt.metadata?.stepAttempts || {}),
      [stepId]: {
        attempts: attemptNumber,
        correct,
        firstTryCorrect: attemptNumber === 1 && correct,
        lastAtMs: Date.now(),
      },
    };
    const responseHistory = [...history, {
      requestId,
      stepId,
      action: submittedAction,
      type: step.type,
      correct,
      attemptNumber,
      responseDigest: submittedDigest,
      answeredAtMs: Date.now(),
    }];
    const repairCount = Number(attempt.metadata?.repairCount || 0) + (correct ? 0 : 1);
    const visitedStepIds = correct
      ? [...new Set([...(attempt.metadata?.visitedStepIds || []), stepId])]
      : [...(attempt.metadata?.visitedStepIds || [])];
    const nextStepId = correct ? (graded.nextStepId ?? step.nextStepId ?? '') : stepId;
    const metadata = {
      ...attempt.metadata,
      requestLedgerVersion: 1,
      currentStepId: nextStepId,
      visitedStepIds,
      stepAttempts,
      firstTryCorrect: attempt.metadata?.firstTryCorrect !== false && attemptNumber === 1 && correct,
      repairCount,
      branchId: graded.branchId || attempt.metadata?.branchId || '',
      savedAtMs: 0,
      updatedAtMs: Date.now(),
      requestLedger: appendMissionRequest(attempt, {
        requestId,
        action: submittedAction,
        payloadDigest,
      }),
    };
    const nextAttempt = { ...attempt, metadata, responseHistory };
    tx.set(ref, { metadata, responseHistory, updatedAt: FieldValue.serverTimestamp() }, { merge: true });
    tx.set(summaryRef, {
      activeMission: runPointer(nextAttempt, attempt.sourceId, nextStepId ? 'active' : 'ready_to_complete'),
      updatedAt: FieldValue.serverTimestamp(),
    }, { merge: true });
    return {
      replay: false,
      attempt: nextAttempt,
      feedback: correct
        ? { correct: true, repaired: attemptNumber > 1 }
        : { correct: false, correctAnswer: missionCorrectAnswer(step), explanationKey: step.explanationKey },
    };
  });
  const manifest = missionManifest(
    transactionResult.attempt.sourceId,
    language,
    transactionResult.attempt.metadata?.manifestVersion,
  );
  return jsonResponse(res, 200, {
    ok: true,
    replay: transactionResult.replay,
    feedback: transactionResult.feedback,
    run: publicMissionRun(manifest, transactionResult.attempt),
  }, corsHeaders(req));
}

async function handleSaveExit(req, res, user) {
  const body = await readBody(req);
  const attemptId = cleanText(body.attemptId, 120);
  const requestId = cleanText(body.requestId, 120);
  if (!attemptId || !REQUEST_ID_RE.test(requestId)) {
    return jsonResponse(res, 400, { error: 'invalid_mission_save' }, corsHeaders(req));
  }
  const resolved = await resolveTrack(user, body);
  const language = resolved.targetLanguage;
  const ref = activityAttemptRef(user.uid, language, attemptId);
  const summaryRef = activitySummaryRef(user.uid, language);
  const action = 'save_exit';
  const payloadDigest = missionRequestPayloadDigest(action, { attemptId, language });
  const result = await db().runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    const current = assertOpenActivityAttempt(snap.exists ? snap.data() : null, {
      uid: user.uid, language, type: 'scenario_mission',
    });
    const ledgerReplay = missionRequestReplay(current, { requestId, action, payloadDigest });
    if (ledgerReplay) {
      return { replay: true, attempt: current };
    }
    const legacyAction = legacyRequestAction(current, requestId);
    if (legacyAction && legacyAction !== action) {
      throw Object.assign(new Error('mission_request_conflict'), { status: 409 });
    }
    if (current.metadata?.saveRequestId === requestId) {
      return { replay: true, attempt: current };
    }
    const metadata = {
      ...current.metadata,
      requestLedgerVersion: 1,
      savedAtMs: Date.now(),
      saveRequestId: requestId,
      requestLedger: appendMissionRequest(current, { requestId, action, payloadDigest }),
    };
    const next = { ...current, metadata };
    tx.set(ref, { metadata, updatedAt: FieldValue.serverTimestamp() }, { merge: true });
    tx.set(summaryRef, { activeMission: runPointer(next, current.sourceId, 'saved'), updatedAt: FieldValue.serverTimestamp() }, { merge: true });
    return { replay: false, attempt: next };
  });
  const attempt = result.attempt;
  await recordActivitySummary({
    uid: user.uid,
    language,
    activityId: `mission:${attempt.sourceId}`,
    mode: attempt.sourceId,
    skill: 'scenario',
    status: 'saved',
    responseModality: 'scenario',
    source: 'play',
    eventId: `mission:save:${attemptId}:${requestId}`,
  });
  return jsonResponse(res, 200, {
    ok: true,
    replay: result.replay,
    saved: true,
    run: publicMissionRun(
      missionManifest(attempt.sourceId, language, attempt.metadata?.manifestVersion),
      attempt,
    ),
  }, corsHeaders(req));
}

async function handleComplete(req, res, user) {
  const body = await readBody(req);
  const attemptId = cleanText(body.attemptId, 120);
  if (!attemptId) return jsonResponse(res, 400, { error: 'invalid_mission_completion' }, corsHeaders(req));
  const resolved = await resolveTrack(user, body);
  const language = resolved.targetLanguage;
  const attemptRef = activityAttemptRef(user.uid, language, attemptId);
  const summaryRef = activitySummaryRef(user.uid, language);
  const result = await db().runTransaction(async (tx) => {
    const snap = await tx.get(attemptRef);
    if (!snap.exists) throw Object.assign(new Error('invalid_activity_attempt'), { status: 400 });
    const attempt = snap.data();
    if (attempt.uid !== user.uid || attempt.language !== language || attempt.type !== 'scenario_mission') {
      throw Object.assign(new Error('invalid_activity_attempt'), { status: 400 });
    }
    const manifest = missionManifest(attempt.sourceId, language, attempt.metadata?.manifestVersion);
    if (!manifest) throw Object.assign(new Error('invalid_mission'), { status: 400 });
    if (attempt.status === 'submitted') return { replay: true, attempt, result: attempt.result || missionCompletionScore(manifest, attempt) };
    assertOpenActivityAttempt(attempt, { uid: user.uid, language, type: 'scenario_mission' });
    if (attempt.metadata?.currentStepId) throw Object.assign(new Error('mission_not_complete'), { status: 409 });
    const completion = missionCompletionScore(manifest, attempt);
    const completedAttempt = { ...attempt, status: 'submitted', result: completion };
    tx.set(attemptRef, {
      status: 'submitted',
      result: completion,
      completedAt: FieldValue.serverTimestamp(),
      updatedAt: FieldValue.serverTimestamp(),
    }, { merge: true });
    tx.set(summaryRef, { activeMission: null, updatedAt: FieldValue.serverTimestamp() }, { merge: true });
    return { replay: false, attempt: completedAttempt, result: completion };
  });
  const manifest = missionManifest(
    result.attempt.sourceId,
    language,
    result.attempt.metadata?.manifestVersion,
  );
  const tzOffset = await resolveTzOffset(user.uid, body.tzOffsetMinutes);
  const progress = await awardProgressEvent({
    uid: user.uid,
    event: 'practice_completed',
    payload: {
      kind: 'scenario_mission',
      missionId: manifest.id,
      language,
      score: result.result.score,
      accuracy: result.result.accuracy,
      firstTryAccuracy: result.result.firstTryAccuracy,
      repairs: result.result.repairs,
      skill: manifest.skills[0],
      skillDelta: result.result.firstTryAccuracy >= 80 ? 3 : 2,
    },
    language,
    tzOffsetMinutes: tzOffset,
    displayName: resolved.profile?.displayName || '',
    eventId: `mission:${language}:${attemptId}`,
  });
  const weakItems = Object.entries(result.attempt.metadata?.stepAttempts || {})
    .filter(([, value]) => Number(value?.attempts || 0) > 1)
    .map(([stepId]) => missionCorrectAnswer(missionStep(manifest, stepId)))
    .map((value) => cleanText(value, 160))
    .filter(Boolean);
  await recordActivitySummary({
    uid: user.uid,
    language,
    activityId: `mission:${manifest.id}`,
    mode: manifest.id,
    skill: manifest.skills[0],
    status: 'completed',
    score: result.result.accuracy,
    weakItems,
    responseModality: 'scenario',
    source: 'play',
    eventId: `mission:complete:${attemptId}`,
    nextDueAtMs: Date.now() + 24 * 60 * 60 * 1000,
  });
  return jsonResponse(res, 200, {
    ok: true,
    replay: result.replay,
    result: result.result,
    awardedBadges: progress.awardedBadges || [],
    progressSummary: progress.summary || null,
    completion: buildActivityCompletionResult({
      activityId: `mission:${manifest.id}`,
      attemptId,
      score: result.result.accuracy,
      saved: true,
      replay: result.replay,
      progress,
      skill: manifest.skills[0],
      source: 'play',
    }),
  }, corsHeaders(req));
}

export default async function handler(req, res) {
  if (req.method === 'OPTIONS') {
    res.statusCode = 204;
    for (const [key, value] of Object.entries(corsHeaders(req))) res.setHeader(key, value);
    return res.end();
  }
  try {
    const user = await requireUser(req);
    const url = new URL(req.url, 'http://x');
    const action = url.searchParams.get('action') || (req.method === 'GET' ? 'state' : '');
    if (req.method === 'POST' && MISSION_MUTATION_DAILY_LIMITS[action]) {
      await consume({
        uid: user.uid,
        bucket: `missions_${action}_daily`,
        limit: MISSION_MUTATION_DAILY_LIMITS[action],
        units: 1,
      });
    }
    if (req.method === 'GET' && action === 'state') return await handleState(req, res, user, url);
    if (req.method === 'POST' && action === 'start_run') return await handleStart(req, res, user);
    if (req.method === 'POST' && action === 'record_evidence') return await handleEvidence(req, res, user);
    if (req.method === 'POST' && action === 'submit_step') return await handleStep(req, res, user);
    if (req.method === 'POST' && action === 'advance_step') return await handleStep(req, res, user, { advanceOnly: true });
    if (req.method === 'POST' && action === 'save_exit') return await handleSaveExit(req, res, user);
    if (req.method === 'POST' && action === 'complete_run') return await handleComplete(req, res, user);
    return jsonResponse(res, 405, { error: 'method_not_allowed' }, corsHeaders(req));
  } catch (error) {
    if (/mission|activity_attempt/i.test(String(error?.message || ''))) {
      recordOpsEvent('invalid_activity_attempt', { code: error?.message, route: '/api/missions' }).catch(() => {});
    }
    return handleError(error, req, res);
  }
}

export const __missionsTest = {
  deterministicAttemptId,
  hasInvalidLanguage,
  missionRequestIdHash,
  missionRequestPayloadDigest,
  runPointer,
};
