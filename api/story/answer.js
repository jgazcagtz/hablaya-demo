// Node runtime — grade a learner's choice on a Story Mode scene.
//
//   POST /api/story/answer
//     body { language, level, theme, storyId, sceneIndex, choiceIndex }
//   →  200 { correct, feedback, correctText, correctIndex }
//
// The story doc itself encodes the correctness flag on each choice option
// (see lib/storyPrompts.js — STORY_SCHEMA.scenes.choice.options[].correct),
// so grading is just a lookup. We don't call the LLM for this; the choice
// was already graded at generation time.
//
// Side effect: every graded answer is appended to the rolling correctness
// buffer (lib/correctness.js) so recalibration can require ≥ 75% over 30
// items before promoting the learner.

import { requireUser, corsHeaders, jsonResponse, handleError } from '../../lib/auth-node.js';
import { logWarn } from '../../lib/logger.js';
import { db } from '../../lib/firebase-admin.js';
import { readBody } from '../../lib/http.js';
import { recordCorrectness } from '../../lib/correctness.js';
import { ALLOWED_LANGS } from '../../lib/languages.js';
import { ensureLanguageTrack } from '../../lib/languageTracks.js';
import { DEFAULT_LEVEL, HABLAYA_LEVELS } from '../../lib/levels.js';
import { awardProgressEvent, resolveTzOffset } from '../../lib/progress-events.js';
import { activityAttemptRef, assertOpenActivityAttempt } from '../../lib/activity-attempts.js';
import { FieldValue } from 'firebase-admin/firestore';
import { recordOpsEvent } from '../../lib/ops-telemetry.js';
import { recordActivitySummary } from '../../lib/activity-summary.js';
import { buildActivityCompletionResult } from '../../lib/activity-result.js';
import { validateStoryQuality } from '../../lib/story-quality.js';
import { requireActivityPersistence } from '../../lib/activity-persistence.js';
import {
  legacyStoryDocumentPath,
  safeStoryIdentityValue,
  storyDocumentPath,
  storyIdentity,
  trustedStoryRef,
} from '../../lib/story-identity.js';

const ALLOWED_LEVELS = new Set(HABLAYA_LEVELS);

function trustedStoryCourseContext(metadata = {}) {
  const candidate = metadata?.courseContext && typeof metadata.courseContext === 'object'
    ? metadata.courseContext
    : metadata;
  if (candidate?.creditAuthorized === true) return candidate;
  return {
    topicId: null,
    lessonId: null,
    canDoId: null,
    courseRunId: '',
    source: 'story',
    questStep: '',
    creditAuthorized: false,
    curriculum: null,
  };
}

function storyIdentityForAttempt(attempt = {}, fallback = {}) {
  const metadata = attempt.metadata && typeof attempt.metadata === 'object' ? attempt.metadata : {};
  const stored = metadata.storyIdentity && typeof metadata.storyIdentity === 'object'
    ? metadata.storyIdentity
    : {};
  const curriculum = metadata.curriculum && typeof metadata.curriculum === 'object'
    ? metadata.curriculum
    : metadata.courseContext?.curriculum || {};
  return storyIdentity({
    language: stored.language || fallback.language,
    nativeLanguage: stored.nativeLanguage || fallback.nativeLanguage,
    level: stored.level || metadata.level || fallback.level,
    theme: stored.theme || metadata.theme || fallback.theme,
    topicId: stored.topicId || metadata.topicId || curriculum.topicId || fallback.topicId,
    dialect: stored.dialect || metadata.dialect || curriculum.dialect || fallback.dialect,
    script: stored.script || metadata.script || curriculum.script || fallback.script,
    contentVersion: stored.contentVersion || metadata.contentVersion || curriculum.contentVersion || fallback.contentVersion,
  });
}

async function readStoryForAttempt({ attempt, storyId, language, nativeLanguage, level, theme, body = {} }) {
  const exactRef = trustedStoryRef(attempt?.metadata?.storyRef, { storyId, language });
  if (exactRef) {
    const exact = await db().doc(exactRef.path).get();
    return { snap: exact, source: 'attempt_ref', identity: exactRef.identity };
  }

  // Compatibility for attempts created before StoryRefV2. Reconstruct the
  // scoped tuple from server-owned attempt metadata and the resolved track.
  const identity = storyIdentityForAttempt(attempt, {
    language,
    nativeLanguage,
    level,
    theme,
    topicId: body.topicId,
    dialect: body.dialect,
    script: body.script,
    contentVersion: body.contentVersion,
  });
  const scoped = await db().doc(storyDocumentPath(identity, storyId)).get();
  if (scoped.exists) return { snap: scoped, source: 'scoped_fallback', identity };

  // Explicit final fallback for true legacy tuples. Native-language identity
  // must match when the legacy document carries it, preventing cross-pair use.
  const legacy = await db().doc(legacyStoryDocumentPath(identity, storyId)).get();
  const legacyNative = safeStoryIdentityValue(legacy.data?.()?.nativeLanguage, '', 16);
  if (legacy.exists && (!legacyNative || legacyNative === identity.nativeLanguage)) {
    return { snap: legacy, source: 'legacy_fallback', identity };
  }
  return { snap: scoped, source: 'not_found', identity };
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
    const user = await requireUser(req);
    const body = await readBody(req);
    let language = ALLOWED_LANGS.includes(body.language) ? body.language : null;
    const level = ALLOWED_LEVELS.has(body.level) ? body.level : null;
    const theme = typeof body.theme === 'string' ? body.theme : null;
    const storyId = typeof body.storyId === 'string' ? body.storyId : null;
    const sceneIndex = Number(body.sceneIndex);
    const choiceIndex = Number(body.choiceIndex);
    const attemptId = typeof body.attemptId === 'string' ? body.attemptId : '';
    const requestId = typeof body.requestId === 'string' && body.requestId.trim()
      ? body.requestId.replace(/[^a-zA-Z0-9._:-]/g, '_').slice(0, 100)
      : `legacy:${sceneIndex}:${choiceIndex}`;
    const action = body.action === 'complete' ? 'complete' : 'answer';

    if (!language || !level || !theme || !storyId || !attemptId
        || (action === 'answer' && (!Number.isInteger(sceneIndex) || sceneIndex < 0
        || !Number.isInteger(choiceIndex) || choiceIndex < 0))) {
      return jsonResponse(res, 400, { error: 'invalid_request' }, corsHeaders(req));
    }
    const resolvedTrack = await ensureLanguageTrack(user.uid, { targetLanguage: language, level }, {
      level: DEFAULT_LEVEL, targetLanguage: 'en', nativeLanguage: 'es',
    }, { entitlementSource: 'story_answer' });
    language = resolvedTrack.targetLanguage;

    const attemptRef = activityAttemptRef(user.uid, language, attemptId);
    const attemptEnvelopeSnap = await attemptRef.get();
    const attemptEnvelope = attemptEnvelopeSnap.exists ? attemptEnvelopeSnap.data() : null;
    if (!attemptEnvelope
        || attemptEnvelope.uid !== user.uid
        || attemptEnvelope.language !== language
        || attemptEnvelope.type !== 'story'
        || attemptEnvelope.mode !== theme
        || attemptEnvelope.sourceId !== storyId) {
      return jsonResponse(res, 400, { error: 'invalid_activity_attempt' }, corsHeaders(req));
    }
    const storyRead = await readStoryForAttempt({
      attempt: attemptEnvelope,
      storyId,
      language,
      nativeLanguage: resolvedTrack.nativeLanguage,
      level,
      theme,
      body,
    });
    const snap = storyRead.snap;
    if (!snap.exists) {
      return jsonResponse(res, 404, { error: 'story_not_found' }, corsHeaders(req));
    }
    const story = snap.data() || {};
    const storyQuality = validateStoryQuality(story, {
      language,
      nativeLanguage: resolvedTrack.nativeLanguage,
      level,
      theme,
    });
    if (!storyQuality.ok) {
      return jsonResponse(res, 422, { error: 'story_not_gradable' }, corsHeaders(req));
    }

    if (action === 'complete') {
      const choiceSceneIndexes = storyQuality.choiceSceneIndexes;
      const completion = await db().runTransaction(async (tx) => {
        const attemptSnap = await tx.get(attemptRef);
        const raw = attemptSnap.exists ? attemptSnap.data() : null;
        if (raw?.status === 'submitted'
            && raw.uid === user.uid && raw.language === language
            && raw.type === 'story' && raw.mode === theme && raw.sourceId === storyId) {
          return {
            replay: true,
            firstTryScore: Number(raw.completionScore || 0),
            context: raw.metadata || {},
          };
        }
        const attempt = assertOpenActivityAttempt(raw, {
          uid: user.uid, language, type: 'story', mode: theme,
        });
        if (attempt.sourceId !== storyId) throw Object.assign(new Error('invalid_activity_attempt'), { status: 400 });
        const answers = attempt.answers || {};
        if (!choiceSceneIndexes.every((index) => answers[String(index)]?.correct === true)) {
          throw Object.assign(new Error('story_incomplete'), { status: 409 });
        }
        const graded = choiceSceneIndexes.map((index) => answers[String(index)]);
        const firstTryScore = graded.length
          ? graded.filter((answer) => answer?.firstTryCorrect === true).length / graded.length
          : 1;
        tx.set(attemptRef, {
          status: 'submitted',
          completionScore: firstTryScore,
          completedAt: FieldValue.serverTimestamp(),
        }, { merge: true });
        return { replay: false, firstTryScore, context: attempt.metadata || {} };
      });
      const courseContext = trustedStoryCourseContext(completion.context);
      const tzOffset = await resolveTzOffset(user.uid, body.tzOffsetMinutes);
      const progress = await awardProgressEvent({
        uid: user.uid,
        // Story is valuable reading exposure, but it is not the server-owned
        // core lesson and must not satisfy the lesson mission.
        event: 'practice_completed',
        payload: {
          kind: 'story',
          language,
          storyId,
          theme,
          skill: 'reading',
          score: completion.firstTryScore,
          topicId: courseContext.topicId,
          lessonId: courseContext.lessonId,
          canDoId: courseContext.canDoId,
          courseRunId: courseContext.courseRunId,
          source: courseContext.source,
          questStep: courseContext.questStep,
          ...(courseContext.creditAuthorized ? {
            curriculum: courseContext.curriculum,
          } : {}),
        },
        language,
        tzOffsetMinutes: tzOffset,
        displayName: resolvedTrack.profile?.displayName || '',
        eventId: `story:${language}:${attemptId}:complete`,
      });
      await requireActivityPersistence(() => recordActivitySummary({
        uid: user.uid,
        language,
        activityId: 'story',
        mode: theme,
        skill: 'reading',
        score: completion.firstTryScore,
        responseModality: 'choice',
        topicId: courseContext.topicId,
        lessonId: courseContext.lessonId,
        canDoId: courseContext.canDoId,
        courseRunId: courseContext.courseRunId,
        source: courseContext.source,
        questStep: courseContext.questStep,
        eventId: `story:${language}:${attemptId}:complete`,
      }));
      return jsonResponse(res, 200, {
        ok: true,
        ...completion,
        progress,
        completion: buildActivityCompletionResult({
          activityId: 'story',
          attemptId,
          score: completion.firstTryScore,
          saved: true,
          replay: completion.replay,
          progress,
          skill: 'reading',
          topicId: courseContext.topicId,
          lessonId: courseContext.lessonId,
          courseRunId: courseContext.courseRunId,
          source: courseContext.source,
          questStep: courseContext.questStep,
        }),
      }, corsHeaders(req));
    }

    const scene = (story.scenes || [])[sceneIndex];
    const choice = scene?.choice;
    const options = choice?.options;
    if (!Array.isArray(options) || options.length === 0) {
      return jsonResponse(res, 422, { error: 'scene_has_no_choice' }, corsHeaders(req));
    }
    const picked = options[choiceIndex];
    if (!picked) {
      return jsonResponse(res, 400, { error: 'invalid_choice_index' }, corsHeaders(req));
    }

    const correct = !!picked.correct;
    const correctIndex = options.findIndex((o) => o && o.correct === true);
    const correctText = correctIndex >= 0 ? options[correctIndex].text : null;

    const attemptResult = await db().runTransaction(async (tx) => {
      const attemptSnap = await tx.get(attemptRef);
      const attempt = assertOpenActivityAttempt(attemptSnap.exists ? attemptSnap.data() : null, {
        uid: user.uid, language, type: 'story', mode: theme,
      });
      if (attempt.sourceId !== storyId) throw Object.assign(new Error('invalid_activity_attempt'), { status: 400 });
      const key = String(sceneIndex);
      const answers = { ...(attempt.answers || {}) };
      const prior = answers[key] || {};
      const history = Array.isArray(prior.attempts) ? prior.attempts : [];
      const replayed = Object.entries(answers).map(([storedSceneIndex, answer]) => ({
        storedSceneIndex,
        answer,
        entry: (Array.isArray(answer?.attempts) ? answer.attempts : [])
          .find((entry) => entry?.requestId === requestId),
      })).find((row) => row.entry);
      if (replayed) {
        if (replayed.storedSceneIndex !== key || replayed.entry.choiceIndex !== choiceIndex) {
          throw Object.assign(new Error('story_answer_request_conflict'), { status: 409 });
        }
        const replayHistory = Array.isArray(replayed.answer?.attempts) ? replayed.answer.attempts : [];
        return {
          replay: true,
          firstAttempt: replayHistory[0]?.requestId === requestId,
          prior: {
            ...replayed.answer,
            // A replay must reproduce this request's historical result. The
            // scene aggregate may have become correct after a later repair.
            correct: replayed.entry.correct === true,
            submittedCorrect: replayed.entry.correct === true,
            submittedChoiceIndex: replayed.entry.choiceIndex,
          },
        };
      }
      if (prior.correct === true) {
        return {
          replay: true,
          firstAttempt: false,
          prior: { ...prior, submittedCorrect: true, submittedChoiceIndex: prior.correctIndex },
        };
      }
      const submitted = {
        requestId,
        correct,
        choiceIndex,
        answeredAtMs: Date.now(),
      };
      const nextHistory = [...history, submitted].slice(-8);
      answers[key] = {
        correct: prior.correct === true || correct,
        firstTryCorrect: history.length ? prior.firstTryCorrect === true : correct,
        choiceIndex,
        correctIndex,
        attempts: nextHistory,
        answeredAtMs: submitted.answeredAtMs,
      };
      tx.set(attemptRef, { answers, updatedAt: FieldValue.serverTimestamp() }, { merge: true });
      return {
        replay: false,
        firstAttempt: history.length === 0,
        prior: { ...answers[key], submittedCorrect: correct, submittedChoiceIndex: choiceIndex },
      };
    });

    // Fire-and-forget — the learner-facing response is more important than
    // a Firestore write that might add 50ms.
    const effectiveCorrect = attemptResult.prior?.submittedCorrect
      ?? attemptResult.prior?.correct
      ?? correct;
    const effectiveCorrectIndex = attemptResult.prior?.correctIndex ?? correctIndex;
    const effectiveChoiceIndex = Number.isInteger(attemptResult.prior?.submittedChoiceIndex)
      ? attemptResult.prior.submittedChoiceIndex
      : choiceIndex;
    const effectiveChoice = options[effectiveChoiceIndex] || picked;
    if (!attemptResult.replay && attemptResult.firstAttempt) {
      recordCorrectness(user.uid, { source: 'story', correct, language })
        .catch((e) => logWarn('story.answer', 'correctness_record_failed', { err: e?.message || e }));
    }

    return jsonResponse(res, 200, {
      correct: effectiveCorrect,
      feedback: effectiveChoice.feedback || (attemptResult.prior?.submittedCorrect
        ? 'Nice — that\'s the natural choice.'
        : 'Not quite — see the suggested phrase.'),
      ...(effectiveCorrect ? {
        correctText,
        correctIndex: effectiveCorrectIndex,
      } : {}),
      replay: attemptResult.replay,
      firstTryCorrect: attemptResult.prior?.firstTryCorrect ?? correct,
    }, corsHeaders(req));
  } catch (err) {
    if (/attempt|answer_replayed/i.test(String(err?.message || ''))) {
      recordOpsEvent('invalid_activity_attempt', { code: err?.message, route: '/api/story/answer' }).catch(() => {});
    }
    return handleError(err, req, res);
  }
}
