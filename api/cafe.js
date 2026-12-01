// Node runtime — Café Mode multi-persona dialogue.
//
//   POST /api/cafe  body { topic, language, level, history?, userInput?, personas? }
//                   → { speaker: { id, name, color }, text, ts }
//
// Each call returns ONE next-turn from one of the two AI personas. The
// client orchestrates a back-and-forth, optionally injecting the user
// message between turns.
//
// Provider routing: DeepSeek/GLM failover through the shared provider
// router. Each turn is a tight 1-3 sentence reply.
//
// Cost guard: 600 turns/day per user (silent abuse cap).
// Bucket name: `cafe_turns_daily`.

import { requireUser, corsHeaders, jsonResponse, handleError } from '../lib/auth-node.js';
import { consume, RateLimitError, CAFE_TURNS_DAILY_LIMIT } from '../lib/ratelimit.js';
import { chatText, engineAlias, planJSON } from '../lib/providers.js';
import { nameOf, LEVEL_GUIDANCE, turnTuningFor, sanitizeInline } from '../lib/prompts.js';
import { getProfile } from '../lib/userProfile.js';
import { ensureLanguageTrack, trackSubdocPath } from '../lib/languageTracks.js';
import { ALLOWED_LANGS } from '../lib/languages.js';
import { DEFAULT_LEVEL, HABLAYA_LEVELS } from '../lib/levels.js';
import { readBody } from '../lib/http.js';
import { consumeIPSafe } from '../lib/ratelimit-ip.js';
import { logError, logWarn } from '../lib/logger.js';
import { recordCorrectness } from '../lib/correctness.js';
import { createActivityAttempt, activityAttemptRef, assertOpenActivityAttempt } from '../lib/activity-attempts.js';
import { awardProgressEvent, resolveTzOffset } from '../lib/progress-events.js';
import { FieldValue } from 'firebase-admin/firestore';
import { recordActivitySummary } from '../lib/activity-summary.js';
import { resolveActivityCourseContext } from '../lib/course-context.js';
import { buildActivityCompletionResult } from '../lib/activity-result.js';
import { requireActivityPersistence } from '../lib/activity-persistence.js';
import { db } from '../lib/firebase-admin.js';
import { createHash, randomUUID } from 'node:crypto';

const PERSONAS = {
  sophia: { id: 'sophia', name: 'Sophia', color: '#f72585', vibe: 'warm and curious' },
  marco:  { id: 'marco',  name: 'Marco',  color: '#4895ef', vibe: 'sharp and witty' },
  yuki:   { id: 'yuki',   name: 'Yuki',   color: '#06b6d4', vibe: 'calm and methodical' },
  lucas:  { id: 'lucas',  name: 'Lucas',  color: '#ffd700', vibe: 'energetic and encouraging' },
  nina:   { id: 'nina',   name: 'Nina',   color: '#a855f7', vibe: 'playful and witty' },
};

const ALLOWED_LEVELS = HABLAYA_LEVELS;
const CAFE_FINISH_LEASE_MS = 30_000;

function cleanContextValue(value, max = 120) {
  return typeof value === 'string'
    ? value.replace(/[^\p{L}\p{N}._:-]/gu, '-').slice(0, max)
    : null;
}

function storedCourseContext(metadata = {}) {
  const context = metadata?.courseContext && typeof metadata.courseContext === 'object'
    ? metadata.courseContext
    : metadata;
  if (context?.creditAuthorized === true) return context;
  return {
    topicId: null,
    lessonId: null,
    canDoId: null,
    courseRunId: '',
    source: 'cafe',
    questStep: '',
    creditAuthorized: false,
    curriculum: null,
  };
}

function cleanTranscript(history = []) {
  return (Array.isArray(history) ? history : [])
    .map((line) => ({
      role: line?.role === 'user' ? 'user' : 'persona',
      personaId: cleanContextValue(line?.personaId, 40),
      text: sanitizeInline(String(line?.text || '').trim(), 400),
      ...(line?.role === 'user' ? {
        modality: line?.modality === 'speech' && line?.speechVerified === true ? 'speech' : 'typed',
        speechVerified: line?.modality === 'speech' && line?.speechVerified === true,
        speechEvidenceId: cleanContextValue(line?.speechEvidenceId, 120),
        speechScore: Math.max(0, Math.min(1, Number(line?.speechScore) || 0)),
      } : {}),
    }))
    .filter((line) => line.text)
    .slice(-40);
}

function cafeAssessment(attempt = {}) {
  const learnerLines = cleanTranscript(attempt.transcript).filter((line) => line.role === 'user');
  const speechTurns = learnerLines.filter((line) => line.modality === 'speech' && line.speechVerified === true);
  const typedTurns = learnerLines.filter((line) => line.modality !== 'speech');
  return {
    learnerTurnCount: learnerLines.length,
    speechTurnCount: speechTurns.length,
    typedTurnCount: typedTurns.length,
    eligible: learnerLines.length >= 2,
    skill: speechTurns.length ? 'speaking' : 'writing',
    responseModality: speechTurns.length && typedTurns.length
      ? 'mixed'
      : speechTurns.length ? 'speaking' : 'typed',
  };
}

function buildSystemPrompt({ persona, partnerName, topic, language, nativeLanguage, level }) {
  const target = nameOf(language, 'en');
  const native = nameOf(nativeLanguage, 'en');
  const levelGuide = LEVEL_GUIDANCE[level] || LEVEL_GUIDANCE.A2;
  return [
    `You are ${persona.name}, a ${persona.vibe} ${target} speaker chatting at a café with your friend ${partnerName} and a language learner.`,
    `The learner is at CEFR ${level} and natively speaks ${native}.`,
    `Topic: "${topic}".`,
    // Pull the level-specific vocab/tense constraint into the prompt so an
    // A1 learner doesn't get B2-length conditional rambles. The single line
    // mirrors the chat tutor preamble's level guidance for consistency.
    `Level guidance: ${levelGuide}`,
    `Speak ONLY in ${target} (no translations) — KEEP YOUR REPLY TO 1–3 short sentences.`,
    `The learner is the main conversation partner. React to their last line first; ${partnerName} is only a supporting character.`,
    `End every turn with one short, level-appropriate invitation for the learner to answer.`,
    `If the learner just spoke (their line is marked "Learner:"), incorporate it warmly. Never repeat what others said. Don't open with "As an AI".`,
    `Plain text only — no markdown, no quotes around your line.`,
  ].join('\n');
}

const CAFE_FEEDBACK_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  properties: {
    score: { type: 'number', minimum: 0, maximum: 1 },
    correctness: { type: 'boolean' },
    feedback: { type: 'string' },
    nextStep: { type: 'string' },
    weakItems: { type: 'array', items: { type: 'string' } },
  },
  required: ['score', 'correctness', 'feedback', 'nextStep', 'weakItems'],
};

async function gradeCafeSession({ topic, language, nativeLanguage, level, history, userInput }) {
  const learnerLines = [
    ...history.filter((h) => h?.role === 'user').map((h) => h.text),
    userInput,
  ].map((line) => sanitizeInline(String(line || '').trim(), 400)).filter(Boolean).slice(-8);
  if (learnerLines.length < 2) {
    return {
      score: 0,
      correctness: false,
      feedback: 'Join the conversation with at least two meaningful turns before wrapping up.',
      nextStep: 'Answer the tutor, then add one more detail or question.',
      weakItems: [],
      gradedBy: 'empty_session',
    };
  }
  const result = await planJSON({
    schema: CAFE_FEEDBACK_SCHEMA,
    temperature: 0.1,
    maxTokens: 700,
    messages: [
      {
        role: 'system',
        content: [
          'You are grading a short cafe roleplay session for a language learner.',
          'Return strict JSON only.',
          'Score 0..1 for communicative success at the CEFR level.',
          'Feedback should be brief, encouraging, and practical.',
        ].join('\n'),
      },
      {
        role: 'user',
        content: JSON.stringify({
          topic,
          targetLanguage: language,
          nativeLanguage,
          level,
          learnerLines,
          recentContext: history.slice(-12).map((h) => ({
            role: h.role || '',
            personaId: h.personaId || '',
            text: sanitizeInline(String(h.text || ''), 300),
          })),
        }),
      },
    ],
  });
  const plan = result.plan || {};
  const score = Math.max(0, Math.min(1, Number(plan.score) || 0));
  return {
    score,
    correctness: typeof plan.correctness === 'boolean' ? plan.correctness : score >= 0.7,
    feedback: String(plan.feedback || '').slice(0, 500) || 'Good conversation practice. Keep answers complete and natural.',
    nextStep: String(plan.nextStep || '').slice(0, 300) || 'Try the same scene again with one extra detail.',
    weakItems: Array.isArray(plan.weakItems) ? plan.weakItems.map((s) => String(s || '').trim()).filter(Boolean).slice(0, 5) : [],
    gradedBy: 'rubric',
  };
}

function cleanRequestId(value = '') {
  return String(value || '').trim().replace(/[^a-zA-Z0-9._:-]/g, '-').slice(0, 120);
}

function learnerTurnFromBody(body = {}) {
  if (!Object.prototype.hasOwnProperty.call(body, 'userInput') || body.userInput == null || body.userInput === '') {
    return '';
  }
  if (typeof body.userInput !== 'string' || body.userInput.length > 400) {
    throw Object.assign(new Error('invalid_cafe_learner_turn'), { status: 400 });
  }
  const value = sanitizeInline(body.userInput.trim(), 400);
  if (!value || value.split(/\s+/u).length > 100) {
    throw Object.assign(new Error('invalid_cafe_learner_turn'), { status: 400 });
  }
  return value;
}

function turnFingerprint(userInput = '') {
  return createHash('sha256').update(String(userInput || '')).digest('hex').slice(0, 24);
}

function speechEvidenceFromAttempt(attempt = {}, evidenceId = '') {
  if (!evidenceId) return null;
  const evidence = attempt?.evidence?.speechTurns?.[evidenceId];
  if (
    !evidence
    || evidence.authority !== 'pronunciation_api'
    || (evidence.speechVerified !== true && evidence.serverScored !== true)
    || evidence.speechDetected !== true
    || !String(evidence.transcript || '').trim()
  ) {
    throw Object.assign(new Error('invalid_cafe_speech_evidence'), { status: 409 });
  }
  return {
    evidenceId,
    text: sanitizeInline(String(evidence.transcript).trim(), 400),
    score: evidence.serverScored === true
      ? Math.max(0, Math.min(1, Number(evidence.score) || 0))
      : null,
    scored: evidence.serverScored === true,
    consumed: evidence.consumed === true,
    consumedRequestId: cleanRequestId(evidence.consumedRequestId),
  };
}

function personaPair(value) {
  const ids = Array.isArray(value) && value.length === 2 ? value : ['sophia', 'marco'];
  const first = PERSONAS[ids[0]] || PERSONAS.sophia;
  const secondCandidate = PERSONAS[ids[1]] || PERSONAS.marco;
  const second = secondCandidate.id === first.id
    ? (first.id === PERSONAS.marco.id ? PERSONAS.sophia : PERSONAS.marco)
    : secondCandidate;
  return [first, second];
}

function publicCafeTurn(attemptId, record = {}, replay = false) {
  const speaker = PERSONAS[record.speakerId] || PERSONAS.sophia;
  const partner = PERSONAS[record.partnerId] || PERSONAS.marco;
  return {
    attemptId,
    requestId: record.requestId,
    saved: true,
    replay,
    turnCount: Number(record.turnCount) || 0,
    learnerTurnCount: Number(record.learnerTurnCount) || 0,
    speechTurnCount: Number(record.speechTurnCount) || 0,
    topic: String(record.topic || ''),
    speaker: { id: speaker.id, name: speaker.name, color: speaker.color },
    partner: { id: partner.id, name: partner.name, color: partner.color },
    text: String(record.text || ''),
    engine: String(record.engine || ''),
    ts: Number(record.ts) || Date.now(),
  };
}

async function applyCafeCompletionSideEffects({
  user,
  resolved,
  language,
  attemptId,
  attempt,
  feedback,
  tzOffsetMinutes,
}) {
  const progressContext = storedCourseContext(attempt.metadata);
  const topic = String(attempt.metadata?.topic || attempt.sourceId || 'cafe').slice(0, 120);
  const assessment = cafeAssessment(attempt);
  if (!assessment.eligible) {
    return {
      progress: {
        xpDelta: 0,
        replay: false,
        evidenceOnly: true,
        eligible: false,
        reason: 'minimum_learner_turns_not_met',
      },
      progressContext: {
        ...progressContext,
        creditAuthorized: false,
        curriculum: null,
      },
      assessment,
    };
  }
  const tzOffset = await resolveTzOffset(user.uid, tzOffsetMinutes);
  const progress = await awardProgressEvent({
    uid: user.uid,
    event: 'practice_completed',
    payload: {
      kind: 'cafe',
      skill: assessment.skill,
      score: feedback.score,
      language,
      topic,
      ...progressContext,
    },
    language,
    tzOffsetMinutes: tzOffset,
    displayName: resolved.profile?.displayName || '',
    eventId: `cafe:${language}:${attemptId}:complete`,
  });
  await requireActivityPersistence(() => recordActivitySummary({
    uid: user.uid,
    language,
    activityId: 'cafe',
    mode: 'roleplay',
    skill: assessment.skill,
    score: feedback.score,
    weakItems: feedback.weakItems,
    responseModality: assessment.responseModality,
    topicId: progressContext.topicId,
    lessonId: progressContext.lessonId,
    canDoId: progressContext.canDoId,
    courseRunId: progressContext.courseRunId,
    source: progressContext.source || 'cafe',
    questStep: progressContext.questStep,
    eventId: `cafe:${language}:${attemptId}:complete`,
  }));
  return { progress, progressContext, assessment };
}

export default async function handler(req, res) {
  if (req.method === 'OPTIONS') {
    res.statusCode = 204;
    for (const [k, v] of Object.entries(corsHeaders(req))) res.setHeader(k, v);
    return res.end();
  }
  if (req.method !== 'POST') return jsonResponse(res, 405, { error: 'method_not_allowed' }, corsHeaders(req));

  try {
    const user = await requireUser(req);
    const url = new URL(req.url, 'http://x');
    const action = url.searchParams.get('action');
    await consumeIPSafe(req, { bucket: 'cafe', limit: 120, windowSec: 60 });
    const body = await readBody(req);
    // Profile (placement-test or self-rated) is the source of truth for
    // level + language pair. Body still wins for legacy clients.
    const profile = await getProfile(user.uid);
    const resolved = await ensureLanguageTrack(user.uid, { level: body.level, targetLanguage: body.language, nativeLanguage: body.nativeLanguage }, {
      level: DEFAULT_LEVEL, targetLanguage: 'en', nativeLanguage: 'es',
    }, { profile, create: true, activate: false });
    const language = resolved.targetLanguage;
    const nativeLanguage = resolved.nativeLanguage;
    const level = resolved.level;
    let topic = String(body.topic || 'a casual chat at a coffee shop').slice(0, 120);
    const clientHistory = Array.isArray(body.history) ? body.history.slice(-12) : [];
    let userInput = learnerTurnFromBody(body);
    const speechEvidenceId = cleanRequestId(body.speechEvidenceId);
    if (body.speechEvidenceId && !speechEvidenceId) {
      return jsonResponse(res, 400, { error: 'invalid_cafe_speech_evidence' }, corsHeaders(req));
    }
    if (speechEvidenceId && userInput) {
      return jsonResponse(res, 400, { error: 'conflicting_cafe_learner_input' }, corsHeaders(req));
    }
    let attemptId = typeof body.attemptId === 'string'
      ? body.attemptId.replace(/[^a-zA-Z0-9._:-]/g, '_').slice(0, 100)
      : '';
    let attemptRef = attemptId ? activityAttemptRef(user.uid, language, attemptId) : null;
    let attempt = null;
    if (attemptRef) {
      const attemptSnap = await attemptRef.get();
      attempt = attemptSnap.exists ? attemptSnap.data() : null;
    }
    const context = attempt
      ? storedCourseContext(attempt.metadata)
      : await resolveActivityCourseContext({
          uid: user.uid,
          language,
          trackLevel: level,
          profile: resolved.profile,
          input: body,
          expectedQuestStep: 'produce',
          fallbackSource: 'cafe',
        });
    if (context.creditAuthorized && context.curriculum?.topicTitle) {
      topic = String(context.curriculum.topicTitle).slice(0, 120);
    }

    if (action === 'feedback' || body.action === 'feedback') {
      // Legacy unsaved recap remains readable, but it cannot mutate progress.
      // Every started Café session has an attempt and is graded exclusively
      // from its server-owned transcript below.
      if (!attemptId) {
        let feedback;
        try {
          feedback = await gradeCafeSession({
            topic,
            language,
            nativeLanguage,
            level,
            history: cleanTranscript(clientHistory),
            userInput,
          });
        } catch (e) {
          logError('cafe', 'feedback_failed', {
            uid: user.uid,
            language,
            nativeLanguage,
            level,
            topic,
            err: e?.message || e,
          });
          return jsonResponse(res, 502, { error: 'cafe_feedback_unavailable', retryable: true }, corsHeaders(req));
        }
        recordCorrectness(user.uid, {
          source: 'cafe',
          correct: !!feedback.correctness,
          score: feedback.score,
          language,
          skill: 'conversation',
          weakItems: feedback.weakItems,
          context: topic,
        }).catch(() => {});
        return jsonResponse(res, 200, {
          ok: true,
          saved: false,
          replay: false,
          attemptId: null,
          ...feedback,
          completion: buildActivityCompletionResult({
            activityId: 'cafe',
            attemptId: null,
            score: feedback.score,
            saved: false,
            replay: false,
            progress: null,
            skill: 'conversation',
            source: 'cafe',
          }),
        }, corsHeaders(req));
      }
      if (!attempt) {
        return jsonResponse(res, 404, { error: 'activity_attempt_not_found' }, corsHeaders(req));
      }
      const finishRequestId = cleanRequestId(body.requestId);
      if (!/^[a-zA-Z0-9._:-]{8,120}$/.test(finishRequestId)) {
        return jsonResponse(res, 400, { error: 'cafe_finish_request_id_required' }, corsHeaders(req));
      }
      const reservation = await db().runTransaction(async (tx) => {
        const snap = await tx.get(attemptRef);
        const current = snap.exists ? snap.data() : null;
        if (!current) throw Object.assign(new Error('activity_attempt_not_found'), { status: 404 });
        if (current.status === 'submitted' && current.completion) {
          return { replay: true, attempt: current, feedback: current.completion };
        }
        const participation = cafeAssessment(current);
        if (!participation.eligible) {
          throw Object.assign(new Error('cafe_minimum_participation_required'), {
            status: 409,
            learnerTurnCount: participation.learnerTurnCount,
          });
        }
        if (current.status === 'finishing') {
          const sameRequest = current.finishRequestId === finishRequestId;
          const startedAtMs = Number(current.finishStartedAtMs) || 0;
          const stale = !startedAtMs || Date.now() - startedAtMs >= CAFE_FINISH_LEASE_MS;
          if (!sameRequest && !stale) {
            throw Object.assign(new Error('cafe_finish_request_conflict'), { status: 409 });
          }
          if (!sameRequest) {
            tx.set(attemptRef, {
              finishRequestId,
              finishStartedAtMs: Date.now(),
              updatedAt: FieldValue.serverTimestamp(),
            }, { merge: true });
          }
          return {
            replay: false,
            resumed: true,
            attempt: {
              ...current,
              finishRequestId,
              finishStartedAtMs: sameRequest ? startedAtMs : Date.now(),
            },
          };
        }
        assertOpenActivityAttempt(current, { uid: user.uid, language, type: 'cafe' });
        tx.set(attemptRef, {
          status: 'finishing',
          finishRequestId,
          finishStartedAtMs: Date.now(),
          updatedAt: FieldValue.serverTimestamp(),
        }, { merge: true });
        return { replay: false, attempt: current };
      });

      let feedback = reservation.feedback;
      let authoritativeAttempt = reservation.attempt;
      let replay = reservation.replay;
      const sessionTopic = String(
        authoritativeAttempt.metadata?.topic
        || authoritativeAttempt.curriculum?.topicTitle
        || authoritativeAttempt.sourceId
        || topic,
      ).slice(0, 120);
      const sessionLevel = ALLOWED_LEVELS.includes(authoritativeAttempt.metadata?.level)
        ? authoritativeAttempt.metadata.level
        : level;
      const sessionNativeLanguage = ALLOWED_LANGS.includes(authoritativeAttempt.metadata?.nativeLanguage)
        ? authoritativeAttempt.metadata.nativeLanguage
        : nativeLanguage;

      if (!replay) {
        try {
          feedback = await gradeCafeSession({
            topic: sessionTopic,
            language,
            nativeLanguage: sessionNativeLanguage,
            level: sessionLevel,
            history: cleanTranscript(authoritativeAttempt.transcript),
            userInput: '',
          });
        } catch (e) {
          await db().runTransaction(async (tx) => {
            const snap = await tx.get(attemptRef);
            const current = snap.exists ? snap.data() : null;
            if (current?.status === 'finishing' && current.finishRequestId === finishRequestId) {
              tx.set(attemptRef, {
                status: 'open',
                finishRequestId: null,
                finishStartedAtMs: null,
                updatedAt: FieldValue.serverTimestamp(),
              }, { merge: true });
            }
          }).catch(() => {});
          logError('cafe', 'feedback_failed', {
            uid: user.uid,
            language,
            nativeLanguage: sessionNativeLanguage,
            level: sessionLevel,
            topic: sessionTopic,
            err: e?.message || e,
          });
          return jsonResponse(res, 502, { error: 'cafe_feedback_unavailable', retryable: true }, corsHeaders(req));
        }
        const committed = await db().runTransaction(async (tx) => {
          const snap = await tx.get(attemptRef);
          const current = snap.exists ? snap.data() : null;
          if (current?.status === 'submitted' && current.completion) {
            return { replay: true, attempt: current, feedback: current.completion };
          }
          if (!current || current.status !== 'finishing' || current.finishRequestId !== finishRequestId) {
            throw Object.assign(new Error('cafe_finish_request_conflict'), { status: 409 });
          }
          tx.set(attemptRef, {
            status: 'submitted',
            completion: { ...feedback, requestId: finishRequestId },
            completedAt: FieldValue.serverTimestamp(),
            updatedAt: FieldValue.serverTimestamp(),
          }, { merge: true });
          return {
            replay: false,
            attempt: { ...current, status: 'submitted', completion: feedback },
            feedback,
          };
        });
        replay = committed.replay;
        authoritativeAttempt = committed.attempt;
        feedback = committed.feedback;
      }

      const completionAssessment = cafeAssessment(authoritativeAttempt);
      if (!replay && completionAssessment.eligible) recordCorrectness(user.uid, {
        source: 'cafe',
        correct: !!feedback.correctness,
        score: feedback.score,
        language,
        skill: completionAssessment.skill,
        weakItems: feedback.weakItems,
        context: sessionTopic,
      }).catch((e) => logWarn('cafe', 'correctness_record_failed', {
        uid: user.uid,
        language,
        err: e?.message || e,
      }));
      const { progress, progressContext, assessment } = await applyCafeCompletionSideEffects({
        user,
        resolved,
        language,
        attemptId,
        attempt: authoritativeAttempt,
        feedback,
        tzOffsetMinutes: body.tzOffsetMinutes,
      });
      // Persist the graded next-step so Today can echo it as the tutor tip —
      // previously it was returned once and discarded on recap dismiss.
      // Millisecond timestamps keep /api/next-action's freshness check cheap.
      if (!replay && completionAssessment.eligible && feedback?.nextStep) {
        db().doc(trackSubdocPath(user.uid, language, 'tutorTip', 'current')).set({
          text: String(feedback.nextStep).slice(0, 300),
          source: 'cafe',
          topic: String(sessionTopic).slice(0, 120),
          updatedAtMs: Date.now(),
          updatedAt: FieldValue.serverTimestamp(),
        }, { merge: true }).catch((e) => logWarn('cafe', 'tutor_tip_save_failed', {
          uid: user.uid,
          language,
          err: e?.message || e,
        }));
      }
      return jsonResponse(res, 200, {
        ok: true,
        saved: true,
        replay,
        attemptId,
        ...feedback,
        assessment,
        progress,
        completion: buildActivityCompletionResult({
          activityId: 'cafe',
          attemptId,
          score: feedback.score,
          saved: true,
          replay,
          progress,
          skill: assessment.skill,
          ...progressContext,
        }),
      }, corsHeaders(req));
    }

    if (attempt) {
      assertOpenActivityAttempt(attempt, { uid: user.uid, language, type: 'cafe' });
    } else {
      const [firstPersona, secondPersona] = personaPair(body.personas);
      const created = await createActivityAttempt({
        uid: user.uid,
        language,
        type: 'cafe',
        sourceId: topic,
        mode: 'roleplay',
        curriculum: context.creditAuthorized ? context.curriculum : null,
        metadata: {
          level,
          nativeLanguage,
          topic,
          personas: [firstPersona.id, secondPersona.id],
          ...context,
          courseContext: context,
        },
      });
      attemptId = created.attemptId;
      attemptRef = created.ref || activityAttemptRef(user.uid, language, attemptId);
      const createdSnap = await attemptRef.get();
      attempt = createdSnap.exists ? createdSnap.data() : null;
      if (!attempt) throw Object.assign(new Error('activity_attempt_not_found'), { status: 404 });
    }

    // Browser history/topic/personas are no longer trusted after the attempt
    // exists. Every subsequent prompt is reconstructed from stored state.
    const authoritativeHistory = cleanTranscript(attempt.transcript);
    const sessionTopic = String(
      attempt.metadata?.topic
      || attempt.curriculum?.topicTitle
      || attempt.sourceId
      || topic,
    ).slice(0, 120);
    const sessionLevel = ALLOWED_LEVELS.includes(attempt.metadata?.level)
      ? attempt.metadata.level
      : level;
    const sessionNativeLanguage = ALLOWED_LANGS.includes(attempt.metadata?.nativeLanguage)
      ? attempt.metadata.nativeLanguage
      : nativeLanguage;
    const [p1, p2] = personaPair(attempt.metadata?.personas);
    const requestId = cleanRequestId(body.requestId) || `legacy-${randomUUID()}`;
    const speechEvidence = speechEvidenceFromAttempt(attempt, speechEvidenceId);
    if (speechEvidence) {
      if (speechEvidence.consumed && speechEvidence.consumedRequestId !== requestId) {
        return jsonResponse(res, 409, { error: 'cafe_speech_evidence_already_used' }, corsHeaders(req));
      }
      userInput = speechEvidence.text;
    }
    const inputHash = turnFingerprint(`${speechEvidenceId || 'typed'}:${userInput}`);
    const priorRequest = attempt.turnRequests?.[requestId];
    if (priorRequest) {
      if (priorRequest.inputHash !== inputHash) {
        return jsonResponse(res, 409, { error: 'cafe_turn_request_conflict' }, corsHeaders(req));
      }
      return jsonResponse(res, 200, publicCafeTurn(attemptId, priorRequest, true), corsHeaders(req));
    }
    const baseTurnVersion = Number(attempt.turnVersion) || authoritativeHistory.length;
    if (body.expectedTurnCount != null
      && Number.isFinite(Number(body.expectedTurnCount))
      && Number(body.expectedTurnCount) !== baseTurnVersion) {
      return jsonResponse(res, 409, {
        error: 'cafe_turn_conflict',
        expectedTurnCount: baseTurnVersion,
      }, corsHeaders(req));
    }

    // Silent abuse-guard daily bucket.
    try {
      await consume({ uid: user.uid, bucket: 'cafe_turns_daily', limit: CAFE_TURNS_DAILY_LIMIT });
    } catch (e) {
      if (e instanceof RateLimitError) return jsonResponse(res, 429, {
        error: 'cafe_turns_exhausted', limit: e.limit, used: e.used,
      }, corsHeaders(req));
      throw e;
    }

    // Decide whose turn it is. If the last entry was AI persona X, the next is Y.
    // If the user just spoke, alternate based on the *previous* AI line.
    const aiLines = authoritativeHistory.filter((h) => h.role === 'persona' && h.personaId);
    const lastAi = aiLines[aiLines.length - 1];
    const nextSpeaker = lastAi?.personaId === p1.id ? p2 : p1;
    const partner = nextSpeaker.id === p1.id ? p2 : p1;

    const sys = buildSystemPrompt({
      persona: nextSpeaker,
      partnerName: partner.name,
      topic: sessionTopic,
      language,
      nativeLanguage: sessionNativeLanguage,
      level: sessionLevel,
    });

    // Translate history into LLM-friendly chat turns. Each AI line shows the
    // partner's name so the model knows who said what; learner lines are tagged.
    const messages = [{ role: 'system', content: sys }];
    for (const h of authoritativeHistory) {
      if (h.role === 'persona') {
        const speakerName = (PERSONAS[h.personaId]?.name) || 'Friend';
        messages.push({ role: speakerName === nextSpeaker.name ? 'assistant' : 'user', content: `${speakerName}: ${h.text}` });
      } else if (h.role === 'user') {
        messages.push({ role: 'user', content: `Learner: ${h.text}` });
      }
    }
    if (userInput) {
      const learnerLabel = speechEvidence ? 'Learner (verified speech)' : 'Learner (typed)';
      messages.push({ role: 'user', content: `${learnerLabel}: <<< ${userInput} >>>` });
    } else if (!aiLines.length) {
      // Bootstrapping: kick the conversation off.
      messages.push({ role: 'user', content: `Open the café conversation about ${sessionTopic}. Greet the learner.` });
    } else {
      messages.push({ role: 'user', content: `Continue the conversation naturally.` });
    }

    // Level-adaptive generation knobs — A1 gets short, predictable replies;
    // C2 gets longer, more expressive ones. Constants previously hard-coded
    // at temperature 0.85 / maxTokens 220 (i.e. B2 settings) regardless of
    // learner level.
    const tuning = turnTuningFor(sessionLevel);
    let result;
    try {
      result = await chatText({
        task: 'conversation',
        messages,
        temperature: tuning.temperature,
        maxTokens: tuning.maxTokens,
      });
    } catch (e) {
      logError('cafe', 'turn_failed', {
        uid: user.uid,
        language,
        nativeLanguage: sessionNativeLanguage,
        level: sessionLevel,
        topic: sessionTopic,
        err: e?.message || e,
      });
      return jsonResponse(res, 502, { error: 'cafe_unavailable', retryable: true }, corsHeaders(req));
    }

    const text = (result.text || '').trim().replace(/^["'""]|["'""]$/g, '');
    if (!text) return jsonResponse(res, 502, { error: 'cafe_unavailable', retryable: true }, corsHeaders(req));
    const generatedRecord = {
      requestId,
      inputHash,
      speakerId: nextSpeaker.id,
      partnerId: partner.id,
      text,
      engine: engineAlias(result.provider),
      ts: Date.now(),
      topic: sessionTopic,
      learnerModality: speechEvidence ? 'speech' : userInput ? 'typed' : '',
      speechEvidenceId: speechEvidence?.evidenceId || '',
      turnCount: baseTurnVersion + (userInput ? 2 : 1),
    };
    const committed = await db().runTransaction(async (tx) => {
      const snap = await tx.get(attemptRef);
      const current = snap.exists ? snap.data() : null;
      assertOpenActivityAttempt(current, { uid: user.uid, language, type: 'cafe' });
      const prior = current.turnRequests?.[requestId];
      if (prior) {
        if (prior.inputHash !== inputHash) {
          throw Object.assign(new Error('cafe_turn_request_conflict'), { status: 409 });
        }
        return { record: prior, replay: true };
      }
      const currentTranscript = cleanTranscript(current.transcript);
      const currentTurnVersion = Number(current.turnVersion) || currentTranscript.length;
      if (currentTurnVersion !== baseTurnVersion) {
        throw Object.assign(new Error('cafe_turn_conflict'), { status: 409 });
      }
      const record = {
        ...generatedRecord,
        turnCount: currentTurnVersion + (userInput ? 2 : 1),
      };
      const currentEvidence = current.evidence && typeof current.evidence === 'object'
        ? { ...current.evidence }
        : {};
      if (speechEvidence) {
        const speechTurns = currentEvidence.speechTurns && typeof currentEvidence.speechTurns === 'object'
          ? { ...currentEvidence.speechTurns }
          : {};
        const currentSpeech = speechTurns[speechEvidence.evidenceId];
        if (
          !currentSpeech
          || currentSpeech.authority !== 'pronunciation_api'
          || (currentSpeech.speechVerified !== true && currentSpeech.serverScored !== true)
          || (currentSpeech.consumed === true && currentSpeech.consumedRequestId !== requestId)
        ) {
          throw Object.assign(new Error('cafe_speech_evidence_conflict'), { status: 409 });
        }
        speechTurns[speechEvidence.evidenceId] = {
          ...currentSpeech,
          consumed: true,
          consumedRequestId: requestId,
          consumedAtMs: Date.now(),
        };
        currentEvidence.speechTurns = speechTurns;
      }
      const turnRequests = Object.fromEntries([
        ...Object.entries(
          current.turnRequests && typeof current.turnRequests === 'object'
            ? current.turnRequests
            : {},
        ).slice(-39),
        [requestId, record],
      ]);
      const transcript = cleanTranscript([
        ...currentTranscript,
        ...(userInput ? [{
          role: 'user',
          text: userInput,
          modality: speechEvidence ? 'speech' : 'typed',
          speechVerified: Boolean(speechEvidence),
          speechEvidenceId: speechEvidence?.evidenceId || null,
          speechScore: speechEvidence?.scored ? speechEvidence.score : 0,
        }] : []),
        { role: 'persona', personaId: nextSpeaker.id, text },
      ]);
      const assessment = cafeAssessment({ transcript });
      record.learnerTurnCount = assessment.learnerTurnCount;
      record.speechTurnCount = assessment.speechTurnCount;
      tx.set(attemptRef, {
        transcript,
        evidence: currentEvidence,
        turnCount: transcript.length,
        turnVersion: record.turnCount,
        turnRequests,
        updatedAt: FieldValue.serverTimestamp(),
      }, { merge: true });
      return { record, replay: false };
    });
    return jsonResponse(
      res,
      200,
      publicCafeTurn(attemptId, committed.record, committed.replay),
      corsHeaders(req),
    );
  } catch (err) {
    return handleError(err, req, res);
  }
}

export const __cafeTest = {
  CAFE_FINISH_LEASE_MS,
  cafeAssessment,
  cleanTranscript,
};
