// Node runtime - pronunciation scoring via ElevenLabs transcription + token alignment.
// Accepts a base64 audio clip + the targetText (what the user was trying to say).
// Returns an overall 0..1 score, per-word match scores, and a duration metric.

import { createHash } from 'node:crypto';
import { requireUser, corsHeaders, jsonResponse, handleError } from '../lib/auth-node.js';
import { consume, RateLimitError } from '../lib/ratelimit.js';
import {
  readBody as _readJson,
  BodyTooLargeError,
  AUDIO_MAX_BODY_BYTES as MAX_AUDIO_BYTES,
  AUDIO_BASE64_MAX_BODY_BYTES as MAX_BODY_BYTES,
} from '../lib/http.js';
import { consumeIPSafe } from '../lib/ratelimit-ip.js';
import { elevenLabsIsolationRetryEnabled, isolateAudio, transcribeAudio } from '../lib/elevenlabs.js';
import { logError, logWarn } from '../lib/logger.js';
import { pickAllowed } from '../lib/languages.js';
import { getProfile } from '../lib/userProfile.js';
import { assertTargetLanguageAccess } from '../lib/entitlements.js';
import { recordCorrectness } from '../lib/correctness.js';
import { buildPronunciationFeedback } from '../lib/pronunciation-feedback.js';
import { awardProgressEvent, resolveTzOffset } from '../lib/progress-events.js';
import { recordActivitySummary } from '../lib/activity-summary.js';
import { resolveActivityCourseContext } from '../lib/course-context.js';
import { buildActivityCompletionResult } from '../lib/activity-result.js';
import { ensureLanguageTrack, trackSubdocPath } from '../lib/languageTracks.js';
import { db } from '../lib/firebase-admin.js';
import { FieldValue } from 'firebase-admin/firestore';
import { activityAttemptRef, assertOpenActivityAttempt } from '../lib/activity-attempts.js';
import { requireActivityPersistence } from '../lib/activity-persistence.js';
import { missionManifest, missionStep } from '../lib/mission-catalog.js';
import { coursePhraseBinding } from '../lib/course-activity-content.js';
import { budgetedTimeout, createDeadline } from '../lib/deadline.js';

const readBody = (req) => _readJson(req, { maxBytes: MAX_BODY_BYTES });
const MISSION_PRONUNCIATION_REQUEST_LIMIT = 12;
const CAFE_SPEECH_REQUEST_LIMIT = 20;
const MAX_TARGET_TEXT_CHARS = 600;
const MAX_TARGET_TOKENS = 80;
const MAX_PRONUNCIATION_TOKEN_CHARS = 80;

// Wall-clock budget for the whole request. The route runs sequential external
// calls (STT → optional audio isolation → STT again); with the ElevenLabs
// defaults of 20s each, the worst case is 60s inside a 30s `maxDuration`, which
// is what produced the platform 504s. 27s leaves margin for Firestore work and
// for answering with a retryable JSON error before Vercel kills the function.
const DEFAULT_PRONUNCIATION_BUDGET_MS = 27_000;
// Per STT call ceiling. Two of these plus the isolation leg have to fit in the
// route budget, so a single transcription may never claim more than half of it.
const STT_CEILING_MS = 12_000;
const STT_LIMIT_MS = 9_000;
// The isolation retry costs isolation + a second transcription. Only attempt it
// when that much budget is still on the clock.
const ISOLATION_MIN_REMAINING_MS = 14_000;
const ISOLATION_CEILING_MS = 8_000;
const MIN_USEFUL_REMAINING_MS = 5_000;
const MAX_ISOLATED_AUDIO_BYTES = 16 * 1024 * 1024;

// Read per request so an operator can retune the budget from the Vercel env
// without a redeploy, and so tests can shrink it deterministically.
function pronunciationBudgetMs() {
  const n = Number(process.env.PRONUNCIATION_BUDGET_MS);
  return Number.isFinite(n) && n > 0 ? n : DEFAULT_PRONUNCIATION_BUDGET_MS;
}

// `isolateAudio` streams: it clears its own timer once headers arrive and hands
// back the raw body. Buffering that body here — under its own deadline — is what
// keeps a stalled isolation socket from eating the rest of the route budget.
async function readIsolatedAudio(stream, timeoutMs, maxBytes = MAX_ISOLATED_AUDIO_BYTES) {
  if (!stream) return Buffer.alloc(0);
  let timer;
  const budgetMs = Math.max(1_000, Number(timeoutMs) || 1_000);
  const abortRead = () => { try { Promise.resolve(stream.cancel?.()).catch(() => {}); } catch { /* ignore */ } };
  try {
    return await Promise.race([
      (async () => {
        const chunks = [];
        let total = 0;
        for await (const chunk of stream) {
          total += chunk.length;
          if (total > maxBytes) {
            throw Object.assign(new Error('isolated_audio_too_large'), { code: 'fetch_failed' });
          }
          chunks.push(Buffer.from(chunk));
        }
        return Buffer.concat(chunks);
      })(),
      new Promise((_resolve, reject) => {
        timer = setTimeout(() => {
          abortRead();
          reject(Object.assign(new Error('isolated_audio_read_timeout'), { code: 'fetch_failed' }));
        }, budgetMs);
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

function cleanCourseRef(value, max = 120) {
  return typeof value === 'string'
    ? value.replace(/[^\p{L}\p{N}._:-]/gu, '-').slice(0, max)
    : null;
}

function cleanRequestRef(value, max = 120) {
  return String(value || '')
    .trim()
    .replace(/[^a-zA-Z0-9._:-]/g, '-')
    .slice(0, max);
}

function safeOpaqueRef(value, max = 160) {
  const id = String(value || '').trim();
  if (!id || id.length > max || !/^[a-zA-Z0-9._:-]+$/.test(id)) return '';
  return id;
}

async function loadVoicePronunciationSession({
  uid,
  language,
  voiceSessionId,
}) {
  if (!voiceSessionId) return null;
  const ref = db().doc(trackSubdocPath(
    uid,
    language,
    'voiceSessions',
    voiceSessionId,
  ));
  const snap = await ref.get();
  const session = snap.exists ? (snap.data() || {}) : null;
  if (
    !session
    || String(session.voiceSessionId || voiceSessionId) !== voiceSessionId
    || String(session.language || language) !== language
    || !['live', 'ended', 'ended_no_activity'].includes(String(session.status || ''))
  ) {
    throw Object.assign(new Error('voice_pronunciation_session_not_verified'), { status: 409 });
  }
  return { ref, session, voiceSessionId };
}

async function persistVoicePronunciationEvidence({
  linkedVoiceSession,
  requestId,
  language,
  score,
}) {
  if (!linkedVoiceSession) return null;
  const { ref: sessionRef, voiceSessionId } = linkedVoiceSession;
  const evidenceRef = sessionRef.collection('pronunciationEvidence').doc(requestId);
  return db().runTransaction(async (tx) => {
    const [sessionSnap, evidenceSnap] = await Promise.all([
      tx.get(sessionRef),
      tx.get(evidenceRef),
    ]);
    const session = sessionSnap.exists ? (sessionSnap.data() || {}) : null;
    if (
      !session
      || String(session.voiceSessionId || voiceSessionId) !== voiceSessionId
      || String(session.language || language) !== language
      || !['live', 'ended', 'ended_no_activity'].includes(String(session.status || ''))
    ) {
      throw Object.assign(new Error('voice_pronunciation_session_not_verified'), { status: 409 });
    }
    if (evidenceSnap.exists) {
      const prior = evidenceSnap.data() || {};
      if (
        prior.serverScored !== true
        || prior.authority !== 'pronunciation_api'
        || prior.voiceSessionId !== voiceSessionId
        || prior.requestId !== requestId
      ) {
        throw Object.assign(new Error('voice_pronunciation_evidence_conflict'), { status: 409 });
      }
      return {
        replay: true,
        evidenceId: requestId,
        score: Math.max(0, Math.min(1, Number(prior.score) || 0)),
      };
    }
    const storedScore = Math.max(0, Math.min(1, Number(score) || 0));
    tx.set(evidenceRef, {
      evidenceId: requestId,
      requestId,
      voiceSessionId,
      language,
      authority: 'pronunciation_api',
      serverScored: true,
      score: storedScore,
      recordedAt: FieldValue.serverTimestamp(),
      recordedAtMs: Date.now(),
    });
    return {
      replay: false,
      evidenceId: requestId,
      score: storedScore,
    };
  });
}

function practiceTargetText(item = {}) {
  return String(item.publicTargetText || item.sentence || item.audioText || item.answer || '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 240);
}

function practiceEvidenceState(raw = {}) {
  const source = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
  return {
    eventIds: source.eventIds && typeof source.eventIds === 'object' ? { ...source.eventIds } : {},
    audioItems: source.audioItems && typeof source.audioItems === 'object' ? { ...source.audioItems } : {},
    pronunciationItems: source.pronunciationItems && typeof source.pronunciationItems === 'object'
      ? { ...source.pronunciationItems }
      : {},
    pronunciationRequests: source.pronunciationRequests && typeof source.pronunciationRequests === 'object'
      ? { ...source.pronunciationRequests }
      : {},
    savedItems: source.savedItems && typeof source.savedItems === 'object' ? { ...source.savedItems } : {},
    mediaTranscriptionId: cleanRequestRef(source.mediaTranscriptionId || ''),
    mediaTranscribed: source.mediaTranscribed === true,
    weakWords: Array.isArray(source.weakWords) ? source.weakWords.slice(0, 12) : [],
  };
}

async function loadPracticePronunciation({
  uid,
  language,
  practiceAttemptId,
  practiceItemId,
}) {
  if (!practiceAttemptId && !practiceItemId) return null;
  if (!practiceAttemptId || !practiceItemId) {
    throw Object.assign(new Error('invalid_practice_pronunciation_context'), { status: 400 });
  }
  const ref = activityAttemptRef(uid, language, practiceAttemptId);
  const snap = await ref.get();
  const attempt = assertOpenActivityAttempt(snap.exists ? snap.data() : null, {
    uid,
    language,
    type: 'practice',
  });
  const item = (Array.isArray(attempt.items) ? attempt.items : [])
    .find((candidate) => String(candidate?.id || '') === practiceItemId);
  if (!item || item.responseType !== 'pronunciation') {
    throw Object.assign(new Error('invalid_practice_pronunciation_item'), { status: 400 });
  }
  const targetText = practiceTargetText(item);
  if (!targetText) {
    throw Object.assign(new Error('invalid_practice_pronunciation_target'), { status: 400 });
  }
  return { ref, attempt, item, targetText };
}

async function persistPracticePronunciation({
  uid,
  language,
  practiceAttemptId,
  practiceItemId,
  requestId,
  score,
  weakWords,
  targetText,
  audioDigest,
  durationMs,
  speechDetected,
}) {
  const ref = activityAttemptRef(uid, language, practiceAttemptId);
  return db().runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    const attempt = assertOpenActivityAttempt(snap.exists ? snap.data() : null, {
      uid,
      language,
      type: 'practice',
    });
    const item = (Array.isArray(attempt.items) ? attempt.items : [])
      .find((candidate) => String(candidate?.id || '') === practiceItemId);
    if (!item || item.responseType !== 'pronunciation') {
      throw Object.assign(new Error('invalid_practice_pronunciation_item'), { status: 400 });
    }
    if (practiceTargetText(item) !== targetText) {
      throw Object.assign(new Error('practice_pronunciation_target_changed'), { status: 409 });
    }
    const evidence = practiceEvidenceState(attempt.evidence);
    const prior = evidence.pronunciationRequests[requestId];
    if (prior) {
      if (prior.itemId !== practiceItemId || prior.audioDigest !== audioDigest) {
        throw Object.assign(new Error('practice_pronunciation_request_conflict'), { status: 409 });
      }
      return { replay: true, score: Number(prior.score) || 0, weakWords: prior.weakWords || [] };
    }
    if (speechDetected !== true || Math.round(Number(durationMs) || 0) < 300) {
      throw Object.assign(new Error('practice_pronunciation_no_speech'), { status: 409 });
    }
    const normalizedWeakWords = [...new Set((Array.isArray(weakWords) ? weakWords : [])
      .map((word) => String(word || '').trim())
      .filter(Boolean))].slice(0, 8);
    const stored = {
      itemId: practiceItemId,
      score: Math.max(0, Math.min(1, Number(score) || 0)),
      weakWords: normalizedWeakWords,
      speechDetected: true,
      durationMs: Math.max(300, Math.min(120000, Math.round(Number(durationMs) || 0))),
      audioDigest,
      recordedAtMs: Date.now(),
    };
    evidence.eventIds[`pronunciation:${requestId}`] = stored.recordedAtMs;
    evidence.pronunciationItems[practiceItemId] = {
      score: stored.score,
      requestId,
      weakWords: normalizedWeakWords,
      recordedAtMs: stored.recordedAtMs,
    };
    evidence.pronunciationRequests[requestId] = stored;
    evidence.weakWords = [...new Set([
      ...evidence.weakWords,
      ...normalizedWeakWords,
    ])].slice(0, 12);
    tx.set(ref, {
      evidence,
      updatedAt: FieldValue.serverTimestamp(),
    }, { merge: true });
    return { replay: false, score: stored.score, weakWords: normalizedWeakWords };
  });
}

function privateDigest(value) {
  return createHash('sha256').update(value).digest('hex');
}

function pronunciationReceiptId(requestId) {
  return createHash('sha256').update(String(requestId || '')).digest('hex');
}

function pronunciationRequestFingerprint({
  language,
  targetText,
  audioDigest,
  audioMime,
  activityKind,
  voiceSessionId,
  toneScore,
  body = {},
}) {
  return createHash('sha256').update(JSON.stringify({
    language,
    targetText: String(targetText || '').normalize('NFKC').trim(),
    audioDigest,
    audioMime,
    activityKind,
    voiceSessionId: String(voiceSessionId || ''),
    toneScore: Number.isFinite(Number(toneScore)) ? Number(toneScore) : null,
    topicId: cleanCourseRef(body.topicId),
    lessonId: cleanCourseRef(body.lessonId),
    canDoId: cleanCourseRef(body.canDoId),
    courseRunId: cleanCourseRef(body.courseRunId, 180),
    questStep: cleanCourseRef(body.questStep, 80),
    source: cleanCourseRef(body.source, 80),
    tzOffsetMinutes: Number.isFinite(Number(body.tzOffsetMinutes)) ? Number(body.tzOffsetMinutes) : null,
  })).digest('hex');
}

function replayPronunciationResponse(response = {}) {
  return {
    ...response,
    replay: true,
    ...(response.progress ? { progress: { ...response.progress, replay: true } } : {}),
    ...(response.completion ? { completion: { ...response.completion, replay: true } } : {}),
    ...(response.evidence ? { evidence: { ...response.evidence, replay: true } } : {}),
  };
}

async function loadMissionPronunciation({
  uid,
  language,
  missionAttemptId,
  missionStepId,
}) {
  if (!missionAttemptId && !missionStepId) return null;
  if (!missionAttemptId || !missionStepId) {
    throw Object.assign(new Error('invalid_mission_pronunciation_context'), { status: 400 });
  }
  const ref = activityAttemptRef(uid, language, missionAttemptId);
  const snap = await ref.get();
  const attempt = assertOpenActivityAttempt(snap.exists ? snap.data() : null, {
    uid,
    language,
    type: 'scenario_mission',
  });
  if (String(attempt.metadata?.currentStepId || '') !== missionStepId) {
    throw Object.assign(new Error('mission_pronunciation_step_conflict'), { status: 409 });
  }
  const manifest = missionManifest(attempt.sourceId, language, attempt.metadata?.manifestVersion);
  const step = missionStep(manifest, missionStepId);
  const targetText = String(step?.targetText || '').replace(/\s+/g, ' ').trim().slice(0, 240);
  if (!step || step.type !== 'speak' || !targetText) {
    throw Object.assign(new Error('invalid_mission_pronunciation_step'), { status: 400 });
  }
  return { ref, attempt, step, targetText };
}

async function persistMissionPronunciation({
  uid,
  language,
  missionAttemptId,
  missionStepId,
  requestId,
  targetText,
  audioDigest,
  durationMs,
  score,
  speechDetected,
}) {
  const ref = activityAttemptRef(uid, language, missionAttemptId);
  return db().runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    const attempt = assertOpenActivityAttempt(snap.exists ? snap.data() : null, {
      uid,
      language,
      type: 'scenario_mission',
    });
    if (String(attempt.metadata?.currentStepId || '') !== missionStepId) {
      throw Object.assign(new Error('mission_pronunciation_step_conflict'), { status: 409 });
    }
    const step = missionStep(
      missionManifest(attempt.sourceId, language, attempt.metadata?.manifestVersion),
      missionStepId,
    );
    if (step?.type !== 'speak' || String(step.targetText || '').replace(/\s+/g, ' ').trim().slice(0, 240) !== targetText) {
      throw Object.assign(new Error('mission_pronunciation_target_changed'), { status: 409 });
    }
    const evidence = attempt.evidence && typeof attempt.evidence === 'object'
      ? { ...attempt.evidence }
      : {};
    const requests = evidence.pronunciationRequests && typeof evidence.pronunciationRequests === 'object'
      ? { ...evidence.pronunciationRequests }
      : {};
    const prior = requests[requestId];
    if (prior) {
      if (
        prior.stepId !== missionStepId
        || prior.audioDigest !== audioDigest
        || prior.authority !== 'pronunciation_api'
        || prior.serverScored !== true
      ) {
        throw Object.assign(new Error('mission_pronunciation_request_conflict'), { status: 409 });
      }
      return { ...prior, evidenceId: requestId, replay: true };
    }
    if (Object.keys(requests).length >= MISSION_PRONUNCIATION_REQUEST_LIMIT) {
      throw Object.assign(new Error('mission_pronunciation_request_limit_reached'), { status: 429 });
    }
    if (speechDetected !== true) {
      throw Object.assign(new Error('mission_pronunciation_no_speech'), { status: 409 });
    }
    const stored = {
      stepId: missionStepId,
      authority: 'pronunciation_api',
      serverScored: true,
      speechDetected: true,
      score: Math.max(0, Math.min(1, Number(score) || 0)),
      durationMs: Math.max(500, Math.min(120000, Math.round(Number(durationMs) || 0))),
      audioDigest,
      recordedAtMs: Date.now(),
    };
    requests[requestId] = stored;
    evidence.pronunciationRequests = requests;
    tx.set(ref, {
      evidence,
      updatedAt: FieldValue.serverTimestamp(),
    }, { merge: true });
    return { ...stored, evidenceId: requestId, replay: false };
  });
}

async function loadCafePronunciation({ uid, language, cafeAttemptId }) {
  if (!cafeAttemptId) return null;
  const ref = activityAttemptRef(uid, language, cafeAttemptId);
  const snap = await ref.get();
  const attempt = assertOpenActivityAttempt(snap.exists ? snap.data() : null, {
    uid,
    language,
    type: 'cafe',
  });
  return { ref, attempt, cafeAttemptId };
}

function isVerifiedCafeSpeechEvidence(evidence = {}) {
  return evidence?.authority === 'pronunciation_api'
    && evidence?.speechDetected === true
    && Boolean(String(evidence?.transcript || '').trim())
    && (evidence?.speechVerified === true || evidence?.serverScored === true);
}

async function persistCafePronunciation({
  uid,
  language,
  cafeAttemptId,
  requestId,
  transcript,
  audioDigest,
  durationMs,
  speechDetected,
}) {
  const ref = activityAttemptRef(uid, language, cafeAttemptId);
  return db().runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    const attempt = assertOpenActivityAttempt(snap.exists ? snap.data() : null, {
      uid,
      language,
      type: 'cafe',
    });
    const evidence = attempt.evidence && typeof attempt.evidence === 'object'
      ? { ...attempt.evidence }
      : {};
    const requests = evidence.speechTurns && typeof evidence.speechTurns === 'object'
      ? { ...evidence.speechTurns }
      : {};
    const prior = requests[requestId];
    if (prior) {
      if (
        prior.audioDigest !== audioDigest
        || !isVerifiedCafeSpeechEvidence(prior)
      ) {
        throw Object.assign(new Error('cafe_speech_request_conflict'), { status: 409 });
      }
      return { ...prior, evidenceId: requestId, replay: true };
    }
    if (Object.keys(requests).length >= CAFE_SPEECH_REQUEST_LIMIT) {
      throw Object.assign(new Error('cafe_speech_request_limit_reached'), { status: 429 });
    }
    if (speechDetected !== true || !String(transcript || '').trim()) {
      throw Object.assign(new Error('cafe_speech_not_detected'), { status: 409 });
    }
    const stored = {
      authority: 'pronunciation_api',
      speechVerified: true,
      serverScored: false,
      verificationKind: 'transcription',
      speechDetected: true,
      transcript: String(transcript).replace(/\s+/g, ' ').trim().slice(0, 400),
      durationMs: Math.max(500, Math.min(120000, Math.round(Number(durationMs) || 0))),
      audioDigest,
      consumed: false,
      recordedAtMs: Date.now(),
    };
    requests[requestId] = stored;
    evidence.speechTurns = requests;
    tx.set(ref, {
      evidence,
      updatedAt: FieldValue.serverTimestamp(),
    }, { merge: true });
    return { ...stored, evidenceId: requestId, replay: false };
  });
}

function cafePronunciationResponse(evidence, { attemptId }) {
  return {
    overallScore: null,
    score: null,
    transcript: evidence.transcript,
    replay: evidence.replay === true,
    progress: { xpDelta: 0, replay: evidence.replay === true, evidenceOnly: true },
    evidence: {
      kind: 'cafe_speech_verified',
      id: evidence.evidenceId,
      requestId: evidence.evidenceId,
      saved: true,
      attemptId,
      score: evidence.score,
      authority: 'pronunciation_api',
      verified: true,
      scored: false,
      replay: evidence.replay === true,
    },
  };
}

function missionPronunciationResponse(evidence, { attemptId, stepId }) {
  const score = Math.max(0, Math.min(1, Number(evidence?.score) || 0));
  return {
    overallScore: score,
    score,
    replay: evidence?.replay === true,
    progress: {
      xpDelta: 0,
      evidenceOnly: true,
      replay: evidence?.replay === true,
    },
    evidence: {
      kind: 'pronunciation_scored',
      id: evidence.evidenceId,
      requestId: evidence.evidenceId,
      saved: true,
      attemptId,
      stepId,
      score,
      authority: 'pronunciation_api',
      verified: true,
      replay: evidence?.replay === true,
    },
  };
}

function tokenize(s) {
  // Normalize unicode and strip combining diacritics so "café" matches "cafe".
  // Without this, accented Spanish/French/Portuguese tokens score badly.
  return String(s || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[¿¡!?.,;:"'()\[\]{}]/g, ' ')
    .split(/\s+/).filter(Boolean);
}

function lev(a, b) {
  const m = a.length, n = b.length;
  if (!m) return n; if (!n) return m;
  const prev = new Array(n + 1);
  for (let j = 0; j <= n; j++) prev[j] = j;
  for (let i = 1; i <= m; i++) {
    let curPrev = prev[0]; prev[0] = i;
    for (let j = 1; j <= n; j++) {
      const tmp = prev[j];
      const cost = a[i-1] === b[j-1] ? 0 : 1;
      prev[j] = Math.min(prev[j] + 1, prev[j-1] + 1, curPrev + cost);
      curPrev = tmp;
    }
  }
  return prev[n];
}

function tokenScore(target, spoken) {
  if (!target || !spoken) return 0;
  const d = lev(target, spoken);
  return Math.max(0, 1 - d / Math.max(target.length, spoken.length));
}

// Fluency factor applied to the per-word average.
//
// A learner who chants every syllable at 0.5 wps shouldn't out-score a
// natural-paced speaker — the per-word Levenshtein average is identical for
// both. Anchor a "natural" band of 1.5–2.5 wps (English/Spanish conversational
// median ≈ 2.0 wps) and decay linearly to 0.7× as pace drifts further out.
// Hard floor at 0.7×: even nonsense-pace utterances that match the target
// tokens deserve partial credit.
//
// Skipped (returns 1.0) for very short utterances (<3 target tokens) where
// duration estimates are too noisy to be meaningful.
export function paceFactor(pace, targetTokenCount = 999) {
  if (!Number.isFinite(pace) || pace <= 0) return 1.0;
  if (targetTokenCount < 3) return 1.0;
  if (pace >= 1.5 && pace <= 2.5) return 1.0;
  const dist = pace < 1.5 ? (1.5 - pace) : (pace - 2.5);
  // dist of 1.0 wps off the band → factor 0.7.
  const factor = 1.0 - dist * 0.3;
  return Math.max(0.7, factor);
}

export default async function handler(req, res) {
  if (req.method === 'OPTIONS') {
    res.statusCode = 204;
    for (const [k, v] of Object.entries(corsHeaders(req))) res.setHeader(k, v);
    return res.end();
  }
  if (req.method !== 'POST') return jsonResponse(res, 405, { error: 'method_not_allowed' }, corsHeaders(req));

  try {
    const deadline = createDeadline(pronunciationBudgetMs());
    const user = await requireUser(req);
    await consumeIPSafe(req, { bucket: 'pronunciation', limit: 60, windowSec: 60 });
    const declared = parseInt(req.headers['content-length'] || '0', 10);
    if (Number.isFinite(declared) && declared > MAX_BODY_BYTES) {
      return jsonResponse(res, 413, { error: 'audio_too_large', max: MAX_AUDIO_BYTES }, corsHeaders(req));
    }
    let body;
    try {
      body = await readBody(req);
    } catch (e) {
      if (e instanceof BodyTooLargeError) {
        return jsonResponse(res, 413, { error: 'audio_too_large', max: MAX_AUDIO_BYTES }, corsHeaders(req));
      }
      throw e;
    }
    let { audioBase64, targetText, language = 'en', toneScore, mime } = body;
    const requestId = String(body.requestId || '').trim();
    if (!/^[a-zA-Z0-9._:-]{8,120}$/.test(requestId)) {
      return jsonResponse(res, 400, { error: 'pronunciation_request_id_required' }, corsHeaders(req));
    }
    language = pickAllowed(String(language || '').slice(0, 5), 'en');
    const audioMime = ['audio/webm', 'audio/wav', 'audio/mpeg', 'audio/mp4', 'audio/ogg']
      .includes(String(mime || '').toLowerCase())
      ? String(mime).toLowerCase()
      : 'audio/webm';
    const audioFilename = audioMime.includes('wav') ? 'speech.wav'
      : audioMime.includes('mpeg') ? 'speech.mp3'
        : audioMime.includes('mp4') ? 'speech.mp4'
          : audioMime.includes('ogg') ? 'speech.ogg'
            : 'speech.webm';
    const profile = await getProfile(user.uid);
    await assertTargetLanguageAccess({ uid: user.uid, profile, requestedLanguage: language, allowLock: false, source: 'pronunciation' });
    const resolvedTrack = await ensureLanguageTrack(user.uid, {
      targetLanguage: language,
    }, {
      targetLanguage: 'en',
      nativeLanguage: 'es',
    }, {
      profile,
      create: false,
      activate: false,
      enforceEntitlement: false,
    });
    const practiceAttemptId = cleanRequestRef(body.practiceAttemptId || '');
    const practiceItemId = cleanRequestRef(body.practiceItemId || '', 80);
    const missionAttemptId = cleanRequestRef(body.missionAttemptId || '');
    const missionStepId = cleanRequestRef(body.missionStepId || '', 80);
    const cafeAttemptId = cleanRequestRef(body.cafeAttemptId || '');
    const voiceSessionId = safeOpaqueRef(body.voiceSessionId);
    const linkedContextCount = Number(Boolean(practiceAttemptId || practiceItemId))
      + Number(Boolean(missionAttemptId || missionStepId))
      + Number(Boolean(cafeAttemptId))
      + Number(Boolean(voiceSessionId));
    if (linkedContextCount > 1) {
      return jsonResponse(res, 400, { error: 'conflicting_pronunciation_context' }, corsHeaders(req));
    }
    const linkedPractice = await loadPracticePronunciation({
      uid: user.uid,
      language,
      practiceAttemptId,
      practiceItemId,
    });
    if (body.voiceSessionId && !voiceSessionId) {
      return jsonResponse(res, 400, { error: 'invalid_voice_session_id' }, corsHeaders(req));
    }
    const linkedMission = await loadMissionPronunciation({
      uid: user.uid,
      language,
      missionAttemptId,
      missionStepId,
    });
    const linkedCafe = await loadCafePronunciation({
      uid: user.uid,
      language,
      cafeAttemptId,
    });
    const linkedVoiceSession = await loadVoicePronunciationSession({
      uid: user.uid,
      language,
      voiceSessionId,
    });
    if (linkedPractice) targetText = linkedPractice.targetText;
    if (linkedMission) targetText = linkedMission.targetText;
    if (!linkedCafe) {
      if (typeof targetText !== 'string') {
        return jsonResponse(res, 400, { error: 'invalid_target_text' }, corsHeaders(req));
      }
      if (targetText.length > MAX_TARGET_TEXT_CHARS) {
        return jsonResponse(res, 400, { error: 'target_text_too_long' }, corsHeaders(req));
      }
      targetText = targetText.replace(/\s+/g, ' ').trim();
      const boundedTargetTokens = tokenize(targetText);
      if (!targetText
          || boundedTargetTokens.length > MAX_TARGET_TOKENS
          || boundedTargetTokens.some((token) => [...token].length > MAX_PRONUNCIATION_TOKEN_CHARS)) {
        return jsonResponse(res, 400, { error: 'invalid_target_text' }, corsHeaders(req));
      }
    }
    if (!audioBase64 || (!targetText && !linkedCafe)) {
      return jsonResponse(res, 400, { error: 'invalid_request' }, corsHeaders(req));
    }
    const activityKind = linkedPractice
      ? 'practice_pronunciation'
      : linkedMission ? 'mission_pronunciation'
        : String(body.activityKind || 'pronunciation').replace(/[^a-z0-9_-]/gi, '_').slice(0, 40);
    // Final guard: even if Content-Length and stream stayed under the JSON cap,
    // the decoded audio could exceed our server-side audio limit.
    const decodedLen = Math.floor(audioBase64.length * 3 / 4);
    if (decodedLen > MAX_AUDIO_BYTES) {
      return jsonResponse(res, 413, { error: 'audio_too_large', max: MAX_AUDIO_BYTES }, corsHeaders(req));
    }

    const audioBuffer = Buffer.from(audioBase64, 'base64');
    const audioDigest = privateDigest(audioBuffer);
    const practiceAudioDigest = linkedPractice ? audioDigest : '';
    const missionAudioDigest = linkedMission ? audioDigest : '';
    const cafeAudioDigest = linkedCafe ? audioDigest : '';
    const genericReceiptRef = !linkedPractice && !linkedMission && !linkedCafe
      ? db().doc(trackSubdocPath(
          user.uid,
          language,
          'pronunciationRequests',
          pronunciationReceiptId(requestId),
        ))
      : null;
    const genericRequestFingerprint = genericReceiptRef
      ? pronunciationRequestFingerprint({
          language,
          targetText,
          audioDigest,
          audioMime,
          activityKind,
          voiceSessionId,
          toneScore,
          body,
        })
      : '';
    if (genericReceiptRef) {
      const receiptSnap = await genericReceiptRef.get();
      if (receiptSnap.exists) {
        const receipt = receiptSnap.data() || {};
        if (receipt.requestFingerprint !== genericRequestFingerprint) {
          throw Object.assign(new Error('pronunciation_request_conflict'), { status: 409 });
        }
        if (receipt.response && typeof receipt.response === 'object') {
          return jsonResponse(res, 200, replayPronunciationResponse(receipt.response), corsHeaders(req));
        }
      }
    }
    const priorMissionEvidence = linkedMission?.attempt?.evidence?.pronunciationRequests?.[requestId];
    if (priorMissionEvidence) {
      if (
        priorMissionEvidence.stepId !== missionStepId
        || priorMissionEvidence.audioDigest !== missionAudioDigest
        || priorMissionEvidence.authority !== 'pronunciation_api'
        || priorMissionEvidence.serverScored !== true
      ) {
        throw Object.assign(new Error('mission_pronunciation_request_conflict'), { status: 409 });
      }
      return jsonResponse(res, 200, missionPronunciationResponse({
        ...priorMissionEvidence,
        evidenceId: requestId,
        replay: true,
      }, {
        attemptId: missionAttemptId,
        stepId: missionStepId,
      }), corsHeaders(req));
    }
    const priorCafeEvidence = linkedCafe?.attempt?.evidence?.speechTurns?.[requestId];
    if (priorCafeEvidence) {
      if (
        priorCafeEvidence.audioDigest !== cafeAudioDigest
        || !isVerifiedCafeSpeechEvidence(priorCafeEvidence)
      ) {
        throw Object.assign(new Error('cafe_speech_request_conflict'), { status: 409 });
      }
      return jsonResponse(res, 200, cafePronunciationResponse({
        ...priorCafeEvidence,
        evidenceId: requestId,
        replay: true,
      }, {
        attemptId: cafeAttemptId,
      }), corsHeaders(req));
    }

    try {
      await consume({ uid: user.uid, bucket: 'pron_daily', limit: 200 });
    } catch (e) {
      if (e instanceof RateLimitError) return jsonResponse(res, 429, { error: 'rate_limited' }, corsHeaders(req));
      throw e;
    }

    let transcription;
    // Never start an external call we cannot afford to finish: a platform 504 is
    // unparseable for the client, a 503 with retryable is not.
    if (!deadline.hasAtLeast(MIN_USEFUL_REMAINING_MS)) {
      logWarn('pronunciation', 'budget_exhausted_before_stt', {
        elapsedMs: deadline.elapsedMs(),
        budgetMs: deadline.budgetMs,
      });
      return jsonResponse(res, 503, { error: 'pronunciation_timeout', retryable: true }, corsHeaders(req));
    }
    try {
      transcription = await transcribeAudio({
        audio: audioBuffer,
        mime: audioMime,
        filename: audioFilename,
        language,
        timestamps: true,
        timeoutMs: budgetedTimeout(deadline, STT_CEILING_MS, { reserveMs: STT_LIMIT_MS }),
      });
    } catch (e) {
      if (e?.code === 'missing_elevenlabs_key') {
        return jsonResponse(res, 503, { error: 'stt_unavailable' }, corsHeaders(req));
      }
      logError('pronunciation', 'elevenlabs_stt_failed', {
        language,
        status: e?.status || null,
        code: e?.code || null,
        err: e?.message || e,
      });
      return jsonResponse(res, 502, {
        error: 'elevenlabs_stt_failed',
        retryable: true,
      }, corsHeaders(req));
    }
    // The isolation retry costs isolation + a second transcription per
    // attempt (3 billable legs where 1 suffices for most speech). Opt-in
    // since 2026-11-17: default OFF, re-enable with
    // ELEVENLABS_ISOLATION_RETRY_ENABLED=true (plus the general isolation
    // flag). The single-pass result still scores and returns normally.
    if (!String(transcription?.text || '').trim() && elevenLabsIsolationRetryEnabled()) {
      if (!deadline.hasAtLeast(ISOLATION_MIN_REMAINING_MS)) {
        // Skipping the isolation retry is cheaper than a 504: the caller still
        // gets a scored (empty) transcription it can act on.
        logWarn('pronunciation', 'audio_isolation_skipped_no_budget', {
          remainingMs: deadline.remainingMs(),
          requiredMs: ISOLATION_MIN_REMAINING_MS,
        });
      } else {
        try {
          const isolated = await isolateAudio({
            audio: audioBuffer,
            mime: audioMime,
            filename: audioFilename,
            timeoutMs: budgetedTimeout(deadline, ISOLATION_CEILING_MS, { reserveMs: STT_CEILING_MS }),
          });
          const isolatedAudio = await readIsolatedAudio(
            isolated?.body,
            deadline.remainingMs() - 1_000,
          );
          if (isolatedAudio.length) {
            transcription = await transcribeAudio({
              audio: isolatedAudio,
              mime: isolated.contentType || 'audio/mpeg',
              filename: 'speech-isolated.mp3',
              language,
              timestamps: true,
              timeoutMs: budgetedTimeout(deadline, STT_CEILING_MS, { reserveMs: 1_000 }),
            });
          }
        } catch (e) {
          logWarn('pronunciation', 'audio_isolation_retry_failed', {
            language,
            status: e?.status || null,
            code: e?.code || null,
          });
        }
      }
    }
    const spokenText = (transcription?.text || '').trim();
    const wordTimings = Array.isArray(transcription?.words)
      ? transcription.words
          .filter((w) => !w.type || w.type === 'word')
          .map((w) => ({
            word: String(w.word || w.text || '').trim(),
            start: Number(w.start || 0),
            end: Number(w.end || 0),
          }))
          .filter((w) => w.word)
      : [];
    const starts = wordTimings.map((w) => w.start).filter(Number.isFinite);
    const ends = wordTimings.map((w) => w.end).filter(Number.isFinite);
    const totalDuration = starts.length && ends.length
      ? Math.max(0.5, Math.max(...ends) - Math.min(...starts))
      : 1;

    const targetTokens = tokenize(targetText).slice(0, MAX_TARGET_TOKENS);
    const spokenTokens = tokenize(spokenText)
      .slice(0, MAX_TARGET_TOKENS * 2)
      .map((token) => [...token].slice(0, MAX_PRONUNCIATION_TOKEN_CHARS).join(''));
    const perWord = targetTokens.map((tok) => {
      let best = { score: 0, match: '' };
      for (const sp of spokenTokens) {
        const s = tokenScore(tok, sp);
        if (s > best.score) best = { score: s, match: sp };
      }
      return {
        word: tok,
        score: Number(best.score.toFixed(2)),
        suggestion: best.score < 0.6 ? `Heard "${best.match}"` : '',
      };
    });
    const baseScore = perWord.length
      ? perWord.reduce((a, b) => a + b.score, 0) / perWord.length
      : 0;
    const pace = targetTokens.length / Math.max(totalDuration, 0.5);
    const fluency = paceFactor(pace, targetTokens.length);
    const overallScore = baseScore * fluency;
    const roundedScore = Number(overallScore.toFixed(2));
    const weakWords = perWord
      .filter((item) => Number(item.score) < 0.75)
      .sort((a, b) => Number(a.score) - Number(b.score))
      .slice(0, 5)
      .map((item) => item.word)
      .filter(Boolean);
    const feedback = buildPronunciationFeedback({
      language,
      perWord,
      weakItems: weakWords,
      accuracyScore: baseScore,
      fluencyScore: fluency,
      pace,
      toneScore,
    });

    const persistedPracticeEvidence = linkedPractice
      ? await persistPracticePronunciation({
          uid: user.uid,
          language,
          practiceAttemptId,
          practiceItemId,
          requestId,
          score: roundedScore,
          weakWords: feedback.weakItems,
          targetText: linkedPractice.targetText,
          audioDigest: practiceAudioDigest,
          durationMs: Math.round(totalDuration * 1000),
          speechDetected: spokenTokens.length > 0,
        })
      : null;
    const persistedMissionEvidence = linkedMission
      ? await persistMissionPronunciation({
          uid: user.uid,
          language,
          missionAttemptId,
          missionStepId,
          requestId,
          targetText: linkedMission.targetText,
          audioDigest: missionAudioDigest,
          durationMs: Math.round(totalDuration * 1000),
          score: roundedScore,
          speechDetected: spokenTokens.length > 0,
        })
      : null;
    const persistedCafeEvidence = linkedCafe
      ? await persistCafePronunciation({
          uid: user.uid,
          language,
          cafeAttemptId,
          requestId,
          transcript: spokenText,
          audioDigest: cafeAudioDigest,
          durationMs: Math.round(totalDuration * 1000),
          speechDetected: spokenTokens.length > 0,
        })
      : null;
    if (persistedMissionEvidence) {
      return jsonResponse(res, 200, missionPronunciationResponse(persistedMissionEvidence, {
        attemptId: missionAttemptId,
        stepId: missionStepId,
      }), corsHeaders(req));
    }
    if (persistedCafeEvidence) {
      return jsonResponse(res, 200, cafePronunciationResponse(persistedCafeEvidence, {
        attemptId: cafeAttemptId,
      }), corsHeaders(req));
    }
    let effectiveScore = persistedPracticeEvidence?.score ?? persistedMissionEvidence?.score ?? roundedScore;
    const effectiveWeakWords = persistedPracticeEvidence?.weakWords ?? feedback.weakItems;
    const persistedVoiceEvidence = linkedPractice || linkedMission
      ? null
      : await persistVoicePronunciationEvidence({
          linkedVoiceSession,
          requestId,
          language,
          score: effectiveScore,
        });
    if (persistedVoiceEvidence) effectiveScore = persistedVoiceEvidence.score;

    // A pronunciation sub-step inside Practice is evidence for that
    // server-owned attempt. Only Practice completion may advance its course
    // step, so do not let the browser turn this sub-score into separate course
    // credit.
    const linkedActivity = linkedPractice || linkedMission;
    const courseContext = linkedActivity
      ? {
          topicId: cleanCourseRef(linkedActivity.attempt.curriculum?.topicId),
          lessonId: cleanCourseRef(linkedActivity.attempt.curriculum?.lessonId),
          canDoId: null,
          courseRunId: '',
          source: linkedPractice ? 'practice_pronunciation' : 'mission_pronunciation',
          questStep: '',
          creditAuthorized: false,
          curriculum: null,
        }
      : await resolveActivityCourseContext({
          uid: user.uid,
          language,
          trackLevel: resolvedTrack.level,
          profile,
          input: body,
          expectedQuestStep: 'produce',
          fallbackSource: 'pronunciation',
        });
    const karaokeBinding = activityKind === 'karaoke' && courseContext.creditAuthorized
      ? coursePhraseBinding({
          text: targetText,
          language,
          level: resolvedTrack.level,
          topicId: courseContext.topicId,
        })
      : null;
    const courseCreditAllowed = activityKind !== 'karaoke' || Boolean(karaokeBinding);
    const creditContext = courseContext.creditAuthorized && courseCreditAllowed
      ? courseContext
      : {
          topicId: null,
          lessonId: null,
          canDoId: null,
          courseRunId: '',
          source: courseContext.source || 'pronunciation',
          questStep: '',
          creditAuthorized: false,
          curriculum: null,
        };
    const recordPronunciationOutcome = () => recordCorrectness(user.uid, {
      source: 'pronunciation',
      correct: effectiveScore >= 0.7,
      score: effectiveScore,
      language,
      skill: 'pronunciation',
      weakItems: effectiveWeakWords,
      focusType: feedback.focus?.type,
      ...(feedback.toneScore != null ? { toneScore: feedback.toneScore } : {}),
      context: targetTokens.slice(0, 8).join(' '),
    }).catch((e) => logWarn('pronunciation', 'correctness_record_failed', {
      uid: user.uid,
      language,
      err: e?.message || e,
    }));
    let progress;
    if (linkedActivity) {
      // This is one evidence step inside a larger server-owned Practice
      // attempt. XP and activity-summary completion are awarded exactly once
      // by /api/drills?action=complete, never per recording.
      progress = {
        xpDelta: 0,
        replay: (persistedPracticeEvidence || persistedMissionEvidence)?.replay === true,
        evidenceOnly: true,
      };
      if (linkedPractice && progress.replay !== true) recordPronunciationOutcome();
    } else {
      const tzOffsetMinutes = await resolveTzOffset(user.uid, body.tzOffsetMinutes);
      progress = await awardProgressEvent({
        uid: user.uid,
        event: 'voice_turn',
        payload: {
          kind: activityKind,
          skill: 'pronunciation',
          score: effectiveScore,
          language,
          topicId: creditContext.topicId,
          lessonId: creditContext.lessonId,
          canDoId: creditContext.canDoId,
          courseRunId: creditContext.courseRunId,
          source: creditContext.source,
          questStep: creditContext.questStep,
          ...(creditContext.creditAuthorized ? {
            curriculum: creditContext.curriculum,
          } : {}),
        },
        language,
        tzOffsetMinutes,
        displayName: profile?.displayName || '',
        eventId: `pronunciation:${language}:${requestId}`,
      });
      if (progress?.replay !== true && persistedVoiceEvidence?.replay !== true) {
        recordPronunciationOutcome();
      }
      await requireActivityPersistence(() => recordActivitySummary({
        uid: user.uid,
        language,
        activityId: activityKind,
        mode: activityKind,
        skill: 'pronunciation',
        score: effectiveScore,
        weakItems: effectiveWeakWords,
        responseModality: 'speaking',
        topicId: creditContext.topicId,
        lessonId: creditContext.lessonId,
        canDoId: creditContext.canDoId,
        courseRunId: creditContext.courseRunId,
        source: creditContext.source,
        questStep: creditContext.questStep,
        eventId: `pronunciation:${language}:${requestId}`,
      }));
    }

    const responseBody = {
      overallScore: effectiveScore,
      score: effectiveScore,
      replay: progress?.replay === true
        || (persistedPracticeEvidence || persistedMissionEvidence || persistedVoiceEvidence)?.replay === true,
      // Surface the breakdown so the client can show "great words, slow down"
      // style nudges instead of one opaque number.
      accuracyScore: Number(baseScore.toFixed(2)),
      fluencyScore: Number(fluency.toFixed(2)),
      fluency: Number(fluency.toFixed(2)),
      perWord,
      pace: Number(pace.toFixed(2)),
      weakItems: effectiveWeakWords,
      weakWords: effectiveWeakWords,
      focusWord: feedback.focusWord,
      focus: feedback.focus,
      ...(feedback.toneScore != null ? { toneScore: feedback.toneScore } : {}),
      feedbackVersion: feedback.feedbackVersion,
      ...(karaokeBinding ? { contentBinding: karaokeBinding } : {}),
      progress,
      ...(persistedVoiceEvidence
        ? {
            evidence: {
              kind: 'pronunciation_scored',
              id: persistedVoiceEvidence.evidenceId,
              requestId: persistedVoiceEvidence.evidenceId,
              voiceSessionId,
              score: persistedVoiceEvidence.score,
              authority: 'pronunciation_api',
              verified: true,
              replay: persistedVoiceEvidence.replay === true,
            },
          }
        : {}),
      ...(linkedMission
        ? {
            evidence: {
              kind: 'pronunciation_scored',
              id: persistedMissionEvidence.evidenceId,
              requestId: persistedMissionEvidence.evidenceId,
              saved: true,
              attemptId: missionAttemptId,
              stepId: missionStepId,
              score: persistedMissionEvidence.score,
              authority: 'pronunciation_api',
              verified: true,
              replay: persistedMissionEvidence.replay === true,
            },
          }
        : linkedPractice
        ? {
            evidence: {
              kind: 'pronunciation_scored',
              saved: true,
              attemptId: practiceAttemptId,
              itemId: practiceItemId,
            },
          }
        : {
            completion: buildActivityCompletionResult({
              activityId: activityKind,
              attemptId: requestId,
              score: effectiveScore,
              saved: true,
              replay: progress?.replay,
              progress,
              skill: 'pronunciation',
              ...creditContext,
            }),
          }),
    };
    if (genericReceiptRef) {
      const stored = await db().runTransaction(async (tx) => {
        const snap = await tx.get(genericReceiptRef);
        if (snap.exists) {
          const prior = snap.data() || {};
          if (prior.requestFingerprint !== genericRequestFingerprint) {
            throw Object.assign(new Error('pronunciation_request_conflict'), { status: 409 });
          }
          return { replay: true, response: prior.response || responseBody };
        }
        tx.set(genericReceiptRef, {
          requestId,
          requestFingerprint: genericRequestFingerprint,
          activityKind,
          response: responseBody,
          createdAt: FieldValue.serverTimestamp(),
        }, { merge: false });
        return { replay: false, response: responseBody };
      });
      return jsonResponse(res, 200, stored.replay
        ? replayPronunciationResponse(stored.response)
        : stored.response, corsHeaders(req));
    }
    return jsonResponse(res, 200, responseBody, corsHeaders(req));
  } catch (err) {
    return handleError(err, req, res);
  }
}

export const __pronunciationTest = {
  pronunciationReceiptId,
  pronunciationRequestFingerprint,
  replayPronunciationResponse,
};
