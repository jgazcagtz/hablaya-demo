import { FieldValue } from 'firebase-admin/firestore';
import { db } from './firebase-admin.js';
import { trackSubdocPath } from './languageTracks.js';
import {
  CURRICULUM_VERSION,
  DEFAULT_MASTERY_CRITERIA,
  normalizeCurriculumContext,
  topicById,
} from './curriculum.js';

export const MASTERY_WEIGHTS = {
  masteryCheck: 0.4,
  missions: 0.35,
  correctness: 0.15,
  spacedReview: 0.1,
};

export const SPACED_REVIEW_INTERVAL_DAYS = [1, 3, 7, 21];

const MISSION_KEYS = ['lesson', 'talk', 'voice', 'practice', 'games', 'vocab', 'masteryCheck'];

const MISSION_LABELS = {
  lesson: 'Lesson',
  talk: 'Talk',
  voice: 'Voice',
  practice: 'Practice',
  games: 'Games',
  vocab: 'Vocab',
  masteryCheck: 'Mastery check',
};

function clamp01(value, fallback = 0) {
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(0, Math.min(1, n > 1 ? n / 100 : n));
}

function clampScore100(value) {
  const n = Number(value);
  if (!Number.isFinite(n)) return 0;
  return Math.max(0, Math.min(100, Math.round(n)));
}

function toMillis(value) {
  if (!value) return 0;
  if (typeof value === 'number') return value;
  if (typeof value === 'string') {
    const parsed = Date.parse(value);
    return Number.isFinite(parsed) ? parsed : 0;
  }
  if (typeof value.toMillis === 'function') {
    try { return value.toMillis(); } catch { return 0; }
  }
  if (typeof value.toDate === 'function') {
    try { return value.toDate().getTime(); } catch { return 0; }
  }
  return 0;
}

const DAY_MS = 86400000;

export function spacedReviewStatus(progress = {}, now = Date.now(), requiredCount = null) {
  const firstCompleted = toMillis(progress.firstCompletedAt);
  const required = Math.max(0, Math.min(
    SPACED_REVIEW_INTERVAL_DAYS.length,
    Math.round(Number(requiredCount ?? progress.masteryCriteria?.spacedReviewCount) || 1),
  ));
  if (!firstCompleted) {
    return {
      completedCount: 0,
      requiredCount: required,
      done: required === 0,
      scheduleComplete: false,
      nextIntervalDays: SPACED_REVIEW_INTERVAL_DAYS[0],
      dueAt: null,
      due: false,
      repair: false,
      overdueDays: 0,
    };
  }

  const reviewEvidence = (Array.isArray(progress.spacedReviews) ? progress.spacedReviews : [])
    .map((review) => ({
      reviewedAt: toMillis(review?.reviewedAt || review?.at),
      passed: review?.passed !== false,
    }))
    .filter((review) => review.reviewedAt > 0 && review.reviewedAt <= now);
  const reviews = reviewEvidence
    .filter((review) => review.passed)
    .map((review) => review.reviewedAt)
    .sort((a, b) => a - b);
  let anchor = firstCompleted;
  let completedCount = 0;
  let reviewIndex = 0;
  for (const intervalDays of SPACED_REVIEW_INTERVAL_DAYS) {
    const dueAt = anchor + intervalDays * DAY_MS;
    while (reviewIndex < reviews.length && reviews[reviewIndex] < dueAt) reviewIndex += 1;
    if (reviewIndex >= reviews.length) break;
    anchor = reviews[reviewIndex];
    completedCount += 1;
    reviewIndex += 1;
  }

  const scheduleComplete = completedCount >= SPACED_REVIEW_INTERVAL_DAYS.length;
  const nextIntervalDays = scheduleComplete
    ? null
    : SPACED_REVIEW_INTERVAL_DAYS[completedCount];
  const dueAt = scheduleComplete || nextIntervalDays == null
    ? null
    : anchor + nextIntervalDays * DAY_MS;
  const latestFailureAt = Math.max(
    0,
    ...reviewEvidence
      .filter((review) => !review.passed && review.reviewedAt > anchor)
      .map((review) => review.reviewedAt),
  );
  const repair = completedCount < required && latestFailureAt > 0;
  const effectiveIntervalDays = repair ? 1 : nextIntervalDays;
  const effectiveDueAt = repair ? latestFailureAt + DAY_MS : dueAt;
  const due = effectiveDueAt != null && effectiveDueAt <= now;
  return {
    completedCount,
    requiredCount: required,
    done: completedCount >= required,
    scheduleComplete,
    nextIntervalDays: effectiveIntervalDays,
    dueAt: effectiveDueAt,
    due,
    repair,
    overdueDays: due ? Math.max(0, Math.floor((now - effectiveDueAt) / DAY_MS)) : 0,
  };
}

export function missionKeyForEvent(event, payload = {}) {
  const explicit = String(payload?.mission || payload?.surface || '').trim().toLowerCase();
  if (explicit && MISSION_KEYS.includes(explicit)) return explicit;
  if (event === 'lesson_completed') return 'lesson';
  if (event === 'mastery_check_completed') return 'masteryCheck';
  if (event === 'chat_turn') return 'talk';
  if (event === 'voice_turn') return 'voice';
  if (event === 'practice_completed') return 'practice';
  if (event === 'game_completed') return 'games';
  if (event === 'word_learned' || event === 'vocab_review') return 'vocab';
  return null;
}

export function curriculumContextFromPayload(payload = {}, fallback = {}) {
  if (!payload || typeof payload !== 'object') return null;
  const source = payload.curriculum && typeof payload.curriculum === 'object'
    ? payload.curriculum
    : payload;
  if (!source.topicId && !payload.topicId) return null;
  return normalizeCurriculumContext({
    ...source,
    topicId: source.topicId || payload.topicId,
    lessonId: source.lessonId || payload.lessonId,
    skillTargets: source.skillTargets || payload.skillTargets,
    vocabDomains: source.vocabDomains || payload.vocabDomains,
    grammarFocus: source.grammarFocus || payload.grammarFocus,
    canDo: source.canDo || payload.canDo,
  }, fallback);
}

export function computeMissionRatio(progress = {}, topic = null) {
  const required = topic?.missionRequirements || progress.missionRequirements || {};
  const completed = progress.missions || {};
  const weights = MISSION_KEYS
    .map((key) => [key, Math.max(0, Number(required[key]) || 0)])
    .filter(([, needed]) => needed > 0);
  if (!weights.length) return 0;
  const ratio = weights.reduce((sum, [key, needed]) => {
    const done = Math.max(0, Number(completed[key]) || 0);
    return sum + Math.min(1, done / needed);
  }, 0) / weights.length;
  return clamp01(ratio);
}

export function computeTopicMastery(progress = {}, topic = null, now = Date.now()) {
  const criteria = topic?.masteryCriteria || progress.masteryCriteria || DEFAULT_MASTERY_CRITERIA;
  const legacyUnlocked = progress.unlocked === true && Number(progress.unlockEvidenceVersion || 1) < 2;
  const validCheckpoint = Number(progress.masteryCheck?.evidenceVersion || 0) >= 2
    && progress.masteryCheck?.source === 'explicit_checkpoint';
  const masteryScore = validCheckpoint ? clamp01(progress.masteryCheck?.score, 0) : 0;
  const masteryPassed = validCheckpoint && (
    progress.masteryCheck?.passed === true
    || masteryScore >= clamp01(criteria.masteryCheckScore, DEFAULT_MASTERY_CRITERIA.masteryCheckScore)
  );
  const missions = computeMissionRatio(progress, topic);
  const correctness = Array.isArray(progress.correctnessSamples) && progress.correctnessSamples.length
    ? progress.correctnessSamples.reduce((sum, sample) => sum + clamp01(sample.score ?? (sample.correct ? 1 : 0), 0), 0) / progress.correctnessSamples.length
    : clamp01(progress.recentCorrectness, 0);
  const review = spacedReviewStatus(progress, now, criteria.spacedReviewCount);
  const spacedReview = review.done ? 1 : 0;
  const score = Math.round(100 * (
    masteryScore * MASTERY_WEIGHTS.masteryCheck
    + missions * MASTERY_WEIGHTS.missions
    + correctness * MASTERY_WEIGHTS.correctness
    + spacedReview * MASTERY_WEIGHTS.spacedReview
  ));
  return {
    score: clampScore100(score),
    masteryCheckScore: masteryScore,
    masteryCheckPassed: masteryPassed,
    missionRatio: missions,
    recentCorrectness: clamp01(correctness),
    spacedReviewDone: spacedReview === 1,
    spacedReviewCompleted: review.completedCount,
    review,
    unlocked: legacyUnlocked || (score >= (Number(criteria.unlockScore) || 75) && masteryPassed),
    legacyUnlocked,
    evidenceVersion: legacyUnlocked ? 1 : (validCheckpoint ? 2 : 0),
  };
}

export function nextRepairAction(progress = {}, topic = null) {
  const skillCounts = progress.skillMisses && typeof progress.skillMisses === 'object' ? progress.skillMisses : {};
  const weakestFromMisses = Object.entries(skillCounts).sort((a, b) => Number(b[1] || 0) - Number(a[1] || 0))[0]?.[0];
  const fallback = topic?.skillTargets?.[0] || progress.skillTargets?.[0] || 'speaking';
  const weakSkill = String(progress.weakSkill || weakestFromMisses || fallback).toLowerCase();
  const surface = weakSkill === 'pronunciation' || weakSkill === 'listening'
    ? 'voice'
    : weakSkill === 'vocab'
      ? 'vocab'
      : weakSkill === 'grammar' || weakSkill === 'writing'
        ? 'practice'
        : 'talk';
  return {
    skill: weakSkill,
    surface,
    code: weakSkill === 'pronunciation'
      ? 'pronunciation_shadow'
      : weakSkill === 'listening'
        ? 'listening_answer'
        : weakSkill === 'vocab'
          ? 'vocab_review'
          : weakSkill === 'grammar'
            ? 'grammar_repair'
            : 'topic_roleplay',
    topicId: topic?.topicId || progress.topicId || null,
  };
}

export function isTopicUnlocked(progress = {}, topic = null, now = Date.now()) {
  return computeTopicMastery(progress, topic, now).unlocked;
}

function eventScore(event, payload = {}) {
  if (event === 'can_do_reflection') return null;
  if (payload.correctness === true) return 1;
  if (payload.correctness === false) return 0;
  const raw = payload.score ?? payload.accuracy ?? payload.pronunciationScore ?? payload.overallScore;
  if (raw == null) return null;
  const n = Number(raw);
  if (!Number.isFinite(n)) return null;
  return clamp01(n > 1 ? n / 100 : n);
}

function weakSkillFromPayload(payload = {}, topic = null) {
  const explicit = String(payload.weakSkill || payload.skill || '').toLowerCase();
  if (explicit) return explicit;
  const weakWords = Array.isArray(payload.weakWords) ? payload.weakWords : [];
  if (weakWords.length) return 'vocab';
  return topic?.skillTargets?.[0] || null;
}

export function progressPatchForEvent(current = {}, { event, payload = {}, topic = null, now = Date.now() } = {}) {
  const missionKey = missionKeyForEvent(event, payload);
  const score = eventScore(event, payload);
  const previous = current && typeof current === 'object' ? current : {};
  const missions = { ...(previous.missions || {}) };
  if (missionKey) missions[missionKey] = Math.max(0, Number(missions[missionKey]) || 0) + 1;
  const correctnessSamples = Array.isArray(previous.correctnessSamples)
    ? previous.correctnessSamples.slice(-9)
    : [];
  if (score != null) {
    correctnessSamples.push({
      score,
      correct: score >= 0.7,
      source: event,
      at: now,
    });
  }
  const masteryCheck = event === 'mastery_check_completed'
    ? {
      score: score == null ? 1 : score,
      passed: (score == null ? 1 : score) >= (topic?.masteryCriteria?.masteryCheckScore || DEFAULT_MASTERY_CRITERIA.masteryCheckScore),
      checkedAt: now,
      lessonId: payload.lessonId || previous.masteryCheck?.lessonId || null,
      itemCount: Math.max(3, Math.round(Number(payload.itemCount) || 0)),
      skillScores: payload.skillScores && typeof payload.skillScores === 'object' ? payload.skillScores : {},
      evidenceVersion: 2,
      source: 'explicit_checkpoint',
    }
    : previous.masteryCheck || null;
  const spacedReviews = Array.isArray(previous.spacedReviews) ? previous.spacedReviews.slice(-10) : [];
  if (payload.spacedReview === true || event === 'vocab_review') {
    const review = spacedReviewStatus(previous, now, topic?.masteryCriteria?.spacedReviewCount);
    const grade = Number(payload.grade);
    const reviewScore = Number.isFinite(grade)
      ? Math.max(0, Math.min(1, grade / 5))
      : score;
    const passed = typeof payload.reviewPassed === 'boolean'
      ? payload.reviewPassed
      : Number.isFinite(grade)
        ? grade >= 3
        : payload.correctness === true
          || (payload.correctness !== false && reviewScore != null && reviewScore >= 0.7);
    spacedReviews.push({
      reviewedAt: now,
      intervalDays: passed
        ? Number(payload.intervalDays) || review.nextIntervalDays || SPACED_REVIEW_INTERVAL_DAYS[SPACED_REVIEW_INTERVAL_DAYS.length - 1]
        : 1,
      passed,
      grade: Number.isFinite(grade) ? grade : null,
      score: reviewScore,
      source: event,
    });
  }
  const weakSkill = event === 'can_do_reflection'
    ? previous.weakSkill || null
    : weakSkillFromPayload(payload, topic) || previous.weakSkill || null;
  const skillMisses = { ...(previous.skillMisses || {}) };
  if (weakSkill && score != null && score < 0.7) {
    skillMisses[weakSkill] = Math.max(0, Number(skillMisses[weakSkill]) || 0) + 1;
  }
  const next = {
    ...previous,
    curriculumVersion: CURRICULUM_VERSION,
    topicId: topic?.topicId || previous.topicId || payload.topicId || null,
    topicTitle: topic?.title || previous.topicTitle || payload.topicTitle || null,
    level: topic?.level || previous.level || payload.level || null,
    canDo: topic?.canDo || previous.canDo || payload.canDo || [],
    skillTargets: topic?.skillTargets || previous.skillTargets || payload.skillTargets || [],
    missionRequirements: topic?.missionRequirements || previous.missionRequirements || {},
    masteryCriteria: topic?.masteryCriteria || previous.masteryCriteria || DEFAULT_MASTERY_CRITERIA,
    missions,
    masteryCheck,
    correctnessSamples,
    recentCorrectness: correctnessSamples.length
      ? correctnessSamples.reduce((sum, sample) => sum + clamp01(sample.score, 0), 0) / correctnessSamples.length
      : clamp01(previous.recentCorrectness, 0),
    spacedReviews,
    weakSkill,
    skillMisses,
    lastEvent: event,
    lastActivityAt: now,
    attempts: Math.max(0, Number(previous.attempts) || 0) + 1,
    reflection: event === 'can_do_reflection'
      ? {
          value: ['needs_help', 'almost', 'can_do'].includes(payload.reflection) ? payload.reflection : 'almost',
          skill: String(payload.skill || topic?.skillTargets?.[0] || '').slice(0, 40),
          reflectedAt: now,
        }
      : previous.reflection || null,
  };
  if (event === 'lesson_completed' && !previous.firstCompletedAt) next.firstCompletedAt = now;
  const mastery = computeTopicMastery(next, topic, now);
  next.mastery = mastery;
  next.masteryScore = mastery.score;
  next.unlocked = mastery.unlocked;
  next.unlockEvidenceVersion = mastery.evidenceVersion;
  if (mastery.legacyUnlocked) next.legacyUnlocked = true;
  next.repair = mastery.unlocked ? null : nextRepairAction(next, topic);
  return next;
}

export async function writeCurriculumProgress({
  uid,
  language = 'en',
  event,
  payload = {},
  fallbackLevel = null,
  now = Date.now(),
} = {}) {
  if (!uid || !event) return null;
  const context = curriculumContextFromPayload(payload, { fallbackLevel });
  if (!context?.topicId) return null;
  const topic = topicById(context.topicId) || topicById(payload.topicId);
  if (!topic) return null;
  const ref = db().doc(trackSubdocPath(uid, language, 'curriculumProgress', topic.topicId));
  const result = await db().runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    const cur = snap.exists ? (snap.data() || {}) : {};
    const next = progressPatchForEvent(cur, { event, payload: { ...payload, ...context }, topic, now });
    tx.set(ref, {
      ...next,
      updatedAt: FieldValue.serverTimestamp(),
    }, { merge: true });
    return next;
  });
  return result;
}

export function summarizeCurriculumProgress(rows = [], plan = null, now = Date.now()) {
  const topics = plan?.curriculum?.topics || [];
  const byId = new Map((Array.isArray(rows) ? rows : []).map((row) => [row.topicId || row.id, row]));
  const learnerCopyByTopic = new Map();
  (plan?.units || []).forEach((unit) => {
    (unit.lessons || []).forEach((lesson) => {
      const topicId = lesson.topicId || lesson.curriculum?.topicId;
      if (!topicId || learnerCopyByTopic.has(topicId)) return;
      learnerCopyByTopic.set(topicId, lesson.learnerCopy || {
        title: lesson.title || '',
        canDo: lesson.description || '',
      });
    });
  });
  const topicSummaries = topics.map((topic) => {
    const progress = byId.get(topic.topicId) || {};
    const mastery = computeTopicMastery(progress, topic, now);
    const review = mastery.review || spacedReviewStatus(progress, now, topic.masteryCriteria?.spacedReviewCount);
    const requirements = topic.missionRequirements || {};
    const missions = progress.missions || {};
    const missionChecklist = MISSION_KEYS
      .map((key) => {
        const required = Math.max(0, Number(requirements[key]) || 0);
        if (!required) return null;
        const done = Math.max(0, Number(missions[key]) || 0);
        return {
          key,
          label: MISSION_LABELS[key] || key,
          done,
          required,
          complete: done >= required,
        };
      })
      .filter(Boolean);
    const checkpointNeeds = [
      mastery.masteryCheckPassed ? null : 'mastery_check',
      mastery.spacedReviewDone ? null : 'spaced_review',
      mastery.missionRatio >= 1 ? null : 'mission_checklist',
    ].filter(Boolean);
    return {
      topicId: topic.topicId,
      title: topic.title,
      learnerCopy: learnerCopyByTopic.get(topic.topicId) || null,
      level: topic.level,
      order: topic.order,
      canDo: topic.canDo || [],
      skillTargets: topic.skillTargets || [],
      vocabDomains: topic.vocabDomains || [],
      masteryScore: mastery.score || 0,
      unlocked: !!mastery.unlocked,
      mastery,
      review,
      weakSkill: progress.weakSkill || topic.skillTargets?.[0] || null,
      repair: mastery.unlocked ? null : nextRepairAction(progress, topic),
      missions,
      missionRequirements: requirements,
      missionChecklist,
      checkpoint: {
        ready: !!mastery.unlocked,
        code: mastery.unlocked ? 'passed' : 'needs_work',
        needs: checkpointNeeds,
      },
      lastActivityAt: progress.lastActivityAt || null,
    };
  });
  const currentTopic = topicSummaries.find((topic) => !topic.unlocked) || topicSummaries[topicSummaries.length - 1] || null;
  const currentIndex = currentTopic ? topicSummaries.findIndex((topic) => topic.topicId === currentTopic.topicId) : -1;
  const upcomingTopic = currentIndex >= 0 ? (topicSummaries[currentIndex + 1] || null) : null;
  const stuckTopics = topicSummaries.filter((topic) => !topic.unlocked && topic.masteryScore > 0 && topic.masteryScore < 75);
  return {
    curriculumVersion: CURRICULUM_VERSION,
    currentTopic,
    upcomingTopic,
    topics: topicSummaries,
    stuckTopics,
    weakSkill: currentTopic?.weakSkill || null,
    nextRepair: currentTopic?.repair || null,
  };
}
