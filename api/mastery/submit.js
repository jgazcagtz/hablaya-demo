// Node runtime - server-owned grading and atomic mastery progress commit.

import { requireUser, corsHeaders, jsonResponse, handleError } from '../../lib/auth-node.js';
import { db } from '../../lib/firebase-admin.js';
import { readBody, SMALL_MAX_BODY_BYTES } from '../../lib/http.js';
import { consume, RateLimitError } from '../../lib/ratelimit.js';
import { consumeIPSafe } from '../../lib/ratelimit-ip.js';
import { planJSON } from '../../lib/providers.js';
import { ensureLanguageTrack, trackSubdocPath } from '../../lib/languageTracks.js';
import { DEFAULT_LEVEL } from '../../lib/levels.js';
import { topicById } from '../../lib/curriculum.js';
import { sameDrillText } from '../../lib/drill-item-validation.js';
import {
  MASTERY_FEEDBACK_CODES,
  MASTERY_PRODUCTIVE_SCHEMA,
  masteryProductiveRubricPrompt,
} from '../../lib/masteryPrompts.js';
import { awardProgressEvent, resolveTzOffset } from '../../lib/progress-events.js';
import { recordCorrectness } from '../../lib/correctness.js';
import { logError, logWarn } from '../../lib/logger.js';
import { buildActivityCompletionResult } from '../../lib/activity-result.js';
import { authorizeTopicMasteryContext } from '../../lib/mastery-authorization.js';
import { promoteCompletedLevel } from '../../lib/level-promotion.js';

const MAX_RESPONSE_CHARS = 1200;
const MAX_RESPONSES = 8;
const MASTERY_DAILY_LIMIT = 80;

function httpError(message, status, detail) {
  const err = new Error(message);
  err.status = status;
  if (detail) err.detail = detail;
  return err;
}

function expiresAtMs(value) {
  return value?.toMillis?.() ?? value?.getTime?.() ?? Number(value || 0);
}

function safeAttemptId(value) {
  const id = String(value || '').trim();
  return /^[a-zA-Z0-9_-]{16,80}$/.test(id) ? id : '';
}

function cleanResponses(value) {
  if (!Array.isArray(value) || value.length > MAX_RESPONSES) return null;
  const seen = new Set();
  const out = [];
  for (const response of value) {
    if (!response || typeof response !== 'object' || Array.isArray(response)) return null;
    const itemId = String(response.itemId || '').trim().slice(0, 80);
    const answer = String(response.value ?? '').replace(/\s+/g, ' ').trim().slice(0, MAX_RESPONSE_CHARS);
    const inputMode = response.inputMode === 'speech' ? 'speech' : 'writing';
    if (!itemId || seen.has(itemId)) return null;
    seen.add(itemId);
    out.push({ itemId, value: answer, inputMode });
  }
  return out;
}

function feedbackCodeForScore(score) {
  if (score >= 0.8) return MASTERY_FEEDBACK_CODES[0];
  if (score >= 0.5) return MASTERY_FEEDBACK_CODES[1];
  return MASTERY_FEEDBACK_CODES[2];
}

function repairAction(skill, topicId) {
  const activity = skill === 'pronunciation'
    ? 'pronunciation-tuneup'
    : skill === 'listening'
      ? 'listening-boost'
      : skill === 'grammar'
        ? 'grammar-repair'
        : 'daily-warmup';
  const params = new URLSearchParams({
    scenario: 'mixed',
    activity,
    ...(topicId ? { topicId } : {}),
  });
  return {
    href: `#practice?${params.toString()}`,
    reasonKey: 'mastery.repair.reason',
    reasonVars: { skill },
    skill,
  };
}

function levelRepairAction(skill, level) {
  const repair = repairAction(skill, null);
  const params = new URLSearchParams(String(repair.href).split('?')[1] || '');
  params.set('source', 'band_checkpoint_repair');
  params.set('level', level);
  return {
    ...repair,
    href: `#practice?${params.toString()}`,
    scope: 'level',
    level,
  };
}

function masteryCompletion(result = {}, attempt = {}, progress = null, replay = false) {
  const levelScope = result.scope === 'level' || attempt.scope === 'level';
  return buildActivityCompletionResult({
    activityId: 'mastery-check',
    attemptId: result.attemptId || attempt.attemptId,
    score: result.score,
    saved: true,
    replay,
    progress,
    skill: Object.entries(result.skillScores || {}).sort((a, b) => Number(a[1]) - Number(b[1]))[0]?.[0]
      || 'speaking',
    topicId: levelScope ? null : (result.topicId || attempt.topicId),
    lessonId: attempt.lessonId || null,
    source: levelScope ? 'band-checkpoint' : 'mastery-check',
  });
}

function promotionNextAction(promotion = null) {
  if (!promotion) return null;
  if (promotion.terminal) {
    return {
      type: 'course_complete',
      level: promotion.fromLevel,
      href: '#you?tab=progress',
    };
  }
  return {
    type: 'level_started',
    level: promotion.toLevel,
    href: '#learn',
  };
}

async function reconcileLevelPromotion({ uid, language, result } = {}) {
  if (result?.scope !== 'level' || result?.passed !== true) return null;
  try {
    return await promoteCompletedLevel({
      uid,
      language,
      fromLevel: result.level,
    });
  } catch (error) {
    logWarn('mastery.submit', 'level_promotion_failed', {
      uid,
      language,
      level: result.level,
      err: error?.message || error,
    });
    if (!error?.status) {
      error.status = 503;
      error.message = 'level_promotion_pending';
    }
    throw error;
  }
}

function gradeObjective(item, response, language) {
  const candidates = item.responseType === 'typed_recall'
    ? (Array.isArray(item.acceptedAnswers) ? item.acceptedAnswers : [item.answer])
    : [item.answer];
  const correct = candidates.some((answer) => sameDrillText(response.value, answer, language));
  return {
    itemId: item.id,
    skill: item.skill,
    score: correct ? 1 : 0,
    feedbackCode: correct ? 'mastery.feedback.secure' : 'mastery.feedback.repair',
    weakItems: correct ? [] : [item.answer].filter(Boolean),
  };
}

async function gradeProductive({ attempt, topic, items }) {
  const nonEmpty = items.filter((item) => item.response);
  const empty = items.filter((item) => !item.response).map((item) => ({
    itemId: item.id,
    skill: item.skill,
    score: 0,
    feedbackCode: 'mastery.feedback.repair',
    weakItems: [],
  }));
  if (!nonEmpty.length) return empty;
  const prompt = masteryProductiveRubricPrompt({
    targetLanguage: attempt.language,
    nativeLanguage: attempt.nativeLanguage,
    level: attempt.level,
    topic,
    items: nonEmpty,
  });
  const graded = await planJSON({
    schema: MASTERY_PRODUCTIVE_SCHEMA,
    requested: 'deepseek',
    messages: [
      { role: 'system', content: prompt },
      { role: 'user', content: 'Grade every supplied item and return only the JSON.' },
    ],
    temperature: 0.1,
    maxTokens: 1000,
    timeoutMs: 30000,
  });
  const byId = new Map((graded.plan?.results || []).map((row) => [String(row.itemId), row]));
  const results = nonEmpty.map((item) => {
    const row = byId.get(item.id);
    if (!row || !Number.isFinite(Number(row.score))) throw new Error('invalid_productive_grade');
    const score = Math.max(0, Math.min(100, Number(row.score))) / 100;
    return {
      itemId: item.id,
      skill: item.skill,
      score,
      feedbackCode: MASTERY_FEEDBACK_CODES.includes(row.feedbackCode)
        ? row.feedbackCode
        : feedbackCodeForScore(score),
      weakItems: Array.isArray(row.weakItems)
        ? row.weakItems.map((word) => String(word || '').trim().slice(0, 80)).filter(Boolean).slice(0, 5)
        : [],
    };
  });
  return [...results, ...empty];
}

function aggregateGrades(grades) {
  const score = grades.reduce((sum, row) => sum + row.score, 0) / grades.length;
  const buckets = new Map();
  for (const row of grades) {
    if (!buckets.has(row.skill)) buckets.set(row.skill, []);
    buckets.get(row.skill).push(row.score);
  }
  const skillScores = Object.fromEntries([...buckets].map(([skill, values]) => [
    skill,
    Number((values.reduce((sum, value) => sum + value, 0) / values.length).toFixed(3)),
  ]));
  const weakSkill = Object.entries(skillScores).sort((a, b) => a[1] - b[1])[0]?.[0] || 'speaking';
  return {
    score: Number(score.toFixed(3)),
    skillScores,
    weakSkill,
    weakItems: [...new Set(grades.flatMap((row) => row.weakItems || []))].slice(0, 8),
  };
}

export const __masterySubmitTest = {
  cleanResponses,
  feedbackCodeForScore,
  gradeObjective,
  aggregateGrades,
  levelRepairAction,
  promotionNextAction,
};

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
    await consumeIPSafe(req, { bucket: 'mastery_submit', limit: 30, windowSec: 60 });
    const body = await readBody(req, { maxBytes: SMALL_MAX_BODY_BYTES });
    const attemptId = safeAttemptId(body.attemptId);
    const responses = cleanResponses(body.responses);
    if (!attemptId || !responses) throw httpError('invalid_mastery_submission', 400);

    const track = await ensureLanguageTrack(user.uid, {
      targetLanguage: body.language || body.targetLanguage,
    }, {
      level: DEFAULT_LEVEL, targetLanguage: 'en', nativeLanguage: 'es',
    }, { create: false, activate: false });
    const language = track.targetLanguage;
    const attemptRef = db().doc(trackSubdocPath(user.uid, language, 'masteryAttempts', attemptId));
    const attemptSnap = await attemptRef.get();
    if (!attemptSnap.exists) throw httpError('mastery_attempt_not_found', 404);
    const attempt = attemptSnap.data() || {};
    if (attempt.uid !== user.uid || attempt.language !== language) throw httpError('invalid_mastery_attempt', 403);
    if (attempt.status === 'submitted' && attempt.result) {
      const promotion = await reconcileLevelPromotion({
        uid: user.uid,
        language,
        result: attempt.result,
      });
      return jsonResponse(res, 200, {
        ...attempt.result,
        replay: true,
        ...(promotion ? {
          promotion,
          nextAction: promotionNextAction(promotion),
        } : {}),
        completion: masteryCompletion(attempt.result, attempt, null, true),
      }, corsHeaders(req));
    }
    if (attempt.status !== 'open') throw httpError('invalid_mastery_attempt', 409);
    if (expiresAtMs(attempt.expiresAt) <= Date.now()) throw httpError('mastery_attempt_expired', 410);
    try {
      await consume({ uid: user.uid, bucket: 'mastery_daily', limit: MASTERY_DAILY_LIMIT });
    } catch (error) {
      if (error instanceof RateLimitError) {
        return jsonResponse(res, 429, { error: 'rate_limited', bucket: 'mastery_daily' }, corsHeaders(req));
      }
      throw error;
    }

    const items = Array.isArray(attempt.items) ? attempt.items : [];
    const scope = attempt.scope === 'level' ? 'level' : 'topic';
    const topicIds = Array.isArray(attempt.topicIds)
      ? [...new Set(attempt.topicIds.map((topicId) => String(topicId || '').trim()).filter(Boolean))]
      : [];
    const topic = scope === 'topic' ? topicById(attempt.topicId) : attempt.curriculum;
    const validLevelTopics = scope !== 'level' || (
      topicIds.length === 6
      && topicIds.every((topicId) => topicById(topicId)?.level === attempt.level)
      && items.length === topicIds.length
      && new Set(items.map((item) => item.topicId)).size === topicIds.length
      && items.every((item) => topicIds.includes(item.topicId))
    );
    if (!topic || items.length < 4 || items.length > 6 || !validLevelTopics) {
      throw httpError('invalid_mastery_attempt', 400);
    }
    if (track.level !== attempt.level) {
      throw httpError('mastery_attempt_no_longer_authorized', 409);
    }
    if (scope === 'topic') {
      const authorization = await authorizeTopicMasteryContext({
        uid: user.uid,
        language,
        trackLevel: track.level,
        profile: track.profile,
        input: {
          level: attempt.level,
          topicId: attempt.topicId,
          lessonId: attempt.lessonId,
          curriculum: attempt.curriculum,
        },
      });
      if (authorization.authorized !== true) {
        throw httpError('mastery_attempt_no_longer_authorized', 409);
      }
    }
    if (Number(attempt.contractVersion || 0) >= 2) {
      const requiredAudioIds = Array.isArray(attempt.requiredEvidence?.audioItemIds)
        ? attempt.requiredEvidence.audioItemIds
        : items.filter((item) => item.responseType === 'listen_choice').map((item) => item.id);
      const playedAudio = attempt.evidence?.audioItems && typeof attempt.evidence.audioItems === 'object'
        ? attempt.evidence.audioItems
        : {};
      if (requiredAudioIds.some((itemId) => !playedAudio[itemId])) {
        throw httpError('mastery_listening_evidence_required', 409);
      }
    }
    const responseById = new Map(responses.map((response) => [response.itemId, response]));
    if (responses.some((response) => !items.some((item) => item.id === response.itemId))) {
      throw httpError('invalid_mastery_submission', 400);
    }
    const completed = items.map((item) => ({
      ...item,
      response: responseById.get(item.id)?.value || '',
      inputMode: responseById.get(item.id)?.inputMode || 'writing',
    }));
    const objective = completed
      .filter((item) => item.responseType !== 'productive')
      .map((item) => gradeObjective(item, responseById.get(item.id) || { value: '' }, language));
    let productive;
    try {
      productive = await gradeProductive({
        attempt,
        topic,
        items: completed.filter((item) => item.responseType === 'productive'),
      });
    } catch (error) {
      logError('mastery.submit', 'productive_grading_failed', {
        uid: user.uid, attemptId, language, err: error?.message || error,
      });
      return jsonResponse(res, 502, { error: 'mastery_grading_unavailable', retryable: true }, corsHeaders(req));
    }
    const grades = [...objective, ...productive];
    if (grades.length !== items.length) throw httpError('invalid_mastery_attempt', 400);
    const aggregate = aggregateGrades(grades);
    const passScore = scope === 'level'
      ? 0.75
      : topic.masteryCriteria?.masteryCheckScore || 0.75;
    const passed = aggregate.score >= passScore;
    const result = {
      attemptId,
      scope,
      level: attempt.level,
      topicId: scope === 'topic' ? topic.topicId : null,
      topicIds: scope === 'level' ? topicIds : [topic.topicId],
      score: aggregate.score,
      skillScores: aggregate.skillScores,
      passed,
      feedbackCode: feedbackCodeForScore(aggregate.score),
      feedbackByItem: grades.map(({ itemId, skill, score, feedbackCode }) => ({ itemId, skill, score, feedbackCode })),
      repair: passed
        ? null
        : scope === 'level'
          ? levelRepairAction(aggregate.weakSkill, attempt.level)
          : repairAction(aggregate.weakSkill, topic.topicId),
    };
    const sharedEvidence = {
      score: aggregate.score,
      itemCount: items.length,
      skillScores: aggregate.skillScores,
      weakSkill: aggregate.weakSkill,
      weakItems: aggregate.weakItems,
      level: attempt.level,
      passed,
      attemptId,
    };
    const payload = scope === 'level'
      ? {
          ...sharedEvidence,
          evidenceVersion: 1,
          topicIds,
          scope: 'level',
          skill: aggregate.weakSkill,
          source: 'band-checkpoint',
        }
      : {
          ...sharedEvidence,
          topicId: topic.topicId,
          lessonId: attempt.lessonId || null,
          evidenceVersion: 2,
          curriculum: attempt.curriculum,
        };
    const checkpointEvidence = scope === 'level' ? {
      ...sharedEvidence,
      evidenceVersion: 1,
      topicIds,
      scope: 'level',
    } : null;
    const tzOffsetMinutes = await resolveTzOffset(user.uid, body.tzOffsetMinutes);
    const levelCheckpointRef = scope === 'level'
      ? db().doc(trackSubdocPath(user.uid, language, 'levelCheckpoints', attempt.level))
      : null;
    const progress = await awardProgressEvent({
      uid: user.uid,
      event: scope === 'level' ? 'level_checkpoint_completed' : 'mastery_check_completed',
      payload,
      language,
      tzOffsetMinutes,
      displayName: track.profile?.displayName || '',
      eventId: scope === 'level'
        ? `level-checkpoint:${language}:${attemptId}`
        : `mastery:${attemptId}`,
      ...(scope === 'level'
        ? {
            levelCheckpoint: {
              ref: levelCheckpointRef,
              attemptRef,
              result: checkpointEvidence,
              attemptResult: result,
            },
          }
        : { masteryAttempt: { ref: attemptRef, result } }),
    });
    recordCorrectness(user.uid, {
      source: 'mastery',
      correct: passed,
      score: aggregate.score,
      language,
      skill: aggregate.weakSkill,
      weakItems: aggregate.weakItems,
      lessonId: attempt.lessonId || undefined,
      context: scope === 'level' ? `band:${attempt.level}` : topic.topicId,
    }).catch((error) => logWarn('mastery.submit', 'correctness_failed', { err: error?.message || error }));
    if (progress.replay === true) {
      const committed = await attemptRef.get().catch(() => null);
      const committedResult = committed?.exists ? committed.data()?.result : null;
      const replayResult = committedResult || result;
      const promotion = await reconcileLevelPromotion({
        uid: user.uid,
        language,
        result: replayResult,
      });
      return jsonResponse(res, 200, {
        ...replayResult,
        replay: true,
        progress,
        ...(promotion ? {
          promotion,
          nextAction: promotionNextAction(promotion),
        } : {}),
        completion: masteryCompletion(replayResult, attempt, progress, true),
      }, corsHeaders(req));
    }
    const promotion = await reconcileLevelPromotion({
      uid: user.uid,
      language,
      result,
    });
    return jsonResponse(res, 200, {
      ...result,
      replay: false,
      progress,
      ...(promotion ? {
        promotion,
        nextAction: promotionNextAction(promotion),
      } : {}),
      completion: masteryCompletion(result, attempt, progress, false),
    }, corsHeaders(req));
  } catch (error) {
    return handleError(error, req, res);
  }
}
