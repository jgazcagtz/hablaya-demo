import {
  normalizeCurriculumContext,
  topicById,
} from './curriculum.js';
import { db } from './firebase-admin.js';
import { readPlanForTrack } from './learner-state.js';
import { buildCourseState, flattenCourseLessons } from './course-state.js';
import { validLevelOrNull } from './levels.js';

function safeCourseId(value, max = 160) {
  const id = String(value || '').trim();
  if (!id || id.length > max || !/^[a-zA-Z0-9._:-]+$/.test(id)) return '';
  return id;
}

/**
 * Validate the course context attached to a server-owned activity attempt.
 *
 * Topic Quest evidence is accepted only when the complete route contract
 * matches the canonical topic/lesson pair and expected step. Invalid or
 * incomplete client context is deliberately downgraded to ordinary
 * exploratory activity context so it cannot advance a guided session.
 */
export function verifiedActivityCourseContext(input = {}, {
  curriculum = null,
  expectedQuestStep = '',
  fallbackSource = 'activity',
} = {}) {
  const requestedTopicId = safeCourseId(input.topicId, 120);
  const curriculumTopicId = safeCourseId(curriculum?.topicId, 120);
  const topicId = curriculumTopicId || requestedTopicId;
  const topic = topicId ? topicById(topicId) : null;
  const requestedLessonId = safeCourseId(input.lessonId, 120);
  const curriculumLessonId = safeCourseId(curriculum?.lessonId, 120);
  const lessonId = curriculumLessonId || requestedLessonId;
  const expectedCanDoId = topic ? `${topic.topicId}:can-do:1` : '';
  const requestedCanDoId = safeCourseId(input.canDoId, 120);
  const canonicalCanDoId = expectedCanDoId || requestedCanDoId;
  const requestedSource = safeCourseId(input.courseSource || input.source, 40);
  const courseRunId = safeCourseId(input.courseRunId, 160);
  const questStep = safeCourseId(input.questStep, 40);
  const expectedRunId = topic && lessonId
    ? `topic-quest:${topic.topicId}:${lessonId}`
    : '';
  const expectedSteps = new Set(
    (Array.isArray(expectedQuestStep) ? expectedQuestStep : [expectedQuestStep])
      .map((value) => String(value || '').trim())
      .filter(Boolean),
  );
  const validQuest = requestedSource === 'topic_quest'
    && Boolean(expectedRunId)
    && courseRunId === expectedRunId
    && expectedSteps.has(questStep)
    && (!requestedTopicId || requestedTopicId === topic.topicId)
    && (!requestedLessonId || requestedLessonId === lessonId)
    && (!requestedCanDoId || requestedCanDoId === canonicalCanDoId);

  if (validQuest) {
    return {
      topicId: topic.topicId,
      lessonId,
      canDoId: canonicalCanDoId,
      courseRunId: expectedRunId,
      source: 'topic_quest',
      questStep,
      verified: true,
    };
  }

  return {
    topicId: topic?.topicId || null,
    lessonId: topic && lessonId ? lessonId : null,
    canDoId: topic ? canonicalCanDoId : null,
    courseRunId: '',
    source: safeCourseId(fallbackSource, 40) || 'activity',
    questStep: '',
    verified: false,
  };
}

function stateRows(snapshot) {
  return (snapshot?.docs || []).map((doc) => ({
    id: doc.id,
    ...(doc.data?.() || {}),
  }));
}

async function readCollectionRows(path) {
  try {
    const store = db();
    if (typeof store?.collection !== 'function') return [];
    return stateRows(await store.collection(path).get());
  } catch {
    return [];
  }
}

async function readActivitySummary(uid, language) {
  try {
    const snap = await db()
      .doc(`users/${uid}/languageTracks/${language}/activitySummary/current`)
      .get();
    return snap?.exists ? (snap.data?.() || {}) : null;
  } catch {
    return null;
  }
}

function requestedLevel(input = {}, curriculum = null) {
  return validLevelOrNull(
    input.level
      || input.cefrLevel
      || input.curriculum?.level
      || curriculum?.level,
  );
}

function deniedCourseContext(fallbackSource, reason = 'unauthorized') {
  return {
    topicId: null,
    lessonId: null,
    canDoId: null,
    courseRunId: '',
    source: safeCourseId(fallbackSource, 40) || 'activity',
    questStep: '',
    verified: false,
    creditAuthorized: false,
    authorizationReason: reason,
    topicStatus: null,
    masteryReady: false,
    masteryAttempted: false,
    masteryPassed: false,
    curriculum: null,
  };
}

function planTargetsLanguage(plan = null, language = '') {
  const explicit = String(plan?.targetLanguage || plan?.track?.targetLanguage || '')
    .trim()
    .toLowerCase();
  return !explicit || explicit === String(language || '').trim().toLowerCase();
}

/**
 * Authorize curriculum credit against server-owned course state.
 *
 * This is deliberately stricter than verifiedActivityCourseContext. A client
 * can keep exploring any activity and still earn account XP/skill exposure,
 * but topic mission credit is only attached when the active language-track
 * plan owns the exact lesson, its canonical topic matches the track CEFR band,
 * prerequisites are met, and the lesson is currently available. Topic Quest
 * evidence additionally has to match the server-resolved active guided run.
 */
export function authorizeActivityCourseContext(input = {}, {
  plan = null,
  trackLevel = null,
  language = '',
  lessonProgress = [],
  curriculumProgress = [],
  activitySummary = null,
  expectedQuestStep = '',
  fallbackSource = 'activity',
} = {}) {
  const denied = (reason) => deniedCourseContext(fallbackSource, reason);
  if (!plan || !Array.isArray(plan.units)) return denied('missing_active_plan');
  if (!planTargetsLanguage(plan, language)) return denied('language_track_mismatch');

  const activeLevel = validLevelOrNull(trackLevel);
  const planLevel = validLevelOrNull(plan.level);
  const inputCurriculum = input.curriculum && typeof input.curriculum === 'object'
    ? input.curriculum
    : null;
  const claimedLevel = requestedLevel(input, inputCurriculum);
  if (!activeLevel || !planLevel || planLevel !== activeLevel) return denied('course_level_mismatch');
  if (claimedLevel && claimedLevel !== activeLevel) return denied('requested_level_mismatch');

  const requestedTopicId = safeCourseId(
    input.topicId || inputCurriculum?.topicId,
    120,
  );
  const requestedLessonId = safeCourseId(
    input.lessonId || inputCurriculum?.lessonId,
    120,
  );
  if (!requestedTopicId || !requestedLessonId) return denied('course_pointer_required');

  const lesson = flattenCourseLessons(plan)
    .find((candidate) => String(candidate?.id || '') === requestedLessonId);
  if (!lesson) return denied('lesson_not_in_active_plan');
  if (String(lesson.topicId || '') !== requestedTopicId) return denied('lesson_topic_mismatch');

  const topic = topicById(requestedTopicId);
  if (!topic || topic.level !== activeLevel) return denied('canonical_topic_level_mismatch');

  const courseState = buildCourseState({
    plan,
    lessonProgress,
    curriculumProgress,
    activitySummary,
  });
  const topicState = (courseState.topics || [])
    .find((candidate) => candidate?.topicId === topic.topicId);
  if (!topicState || topicState.prerequisiteMet !== true || topicState.status === 'locked') {
    return denied('topic_locked');
  }

  const activeGuided = courseState.guidedSession?.courseContext || null;
  const isActiveGuidedLesson = activeGuided?.topicId === topic.topicId
    && activeGuided?.lessonId === lesson.id;
  const isCurrentLesson = courseState.currentTopicId === topic.topicId
    && courseState.currentLessonId === lesson.id;
  const progressRow = (Array.isArray(lessonProgress) ? lessonProgress : [])
    .find((row) => String(row?.lessonId || row?.id || '') === lesson.id);
  const isStartedLesson = ['in_progress', 'completed'].includes(String(progressRow?.status || ''));
  const isReviewAvailable = topicState.status === 'review_due'
    || (courseState.reviewDue || []).some((review) => review?.topicId === topic.topicId);
  if (!isCurrentLesson && !isActiveGuidedLesson && !isStartedLesson && !isReviewAvailable) {
    return denied('lesson_not_currently_available');
  }

  const canonicalCurriculum = normalizeCurriculumContext({
    ...(lesson.curriculum || {}),
    topicId: topic.topicId,
    lessonId: lesson.id,
    level: activeLevel,
    type: lesson.type || '',
  }, { fallbackLevel: activeLevel });
  if (!canonicalCurriculum) return denied('invalid_canonical_curriculum');

  const structural = verifiedActivityCourseContext(input, {
    curriculum: canonicalCurriculum,
    expectedQuestStep,
    fallbackSource,
  });
  const requestedSource = safeCourseId(input.courseSource || input.source, 40);
  const requestedQuest = requestedSource === 'topic_quest';
  if (requestedQuest) {
    const expectedRunId = `topic-quest:${topic.topicId}:${lesson.id}`;
    if (
      structural.verified !== true
      || !isActiveGuidedLesson
      || activeGuided?.courseRunId !== expectedRunId
    ) {
      return denied('topic_quest_not_active');
    }
  }

  const context = structural.verified
    ? structural
    : {
        topicId: topic.topicId,
        lessonId: lesson.id,
        canDoId: `${topic.topicId}:can-do:1`,
        courseRunId: `course:${topic.topicId}:${lesson.id}`,
        source: safeCourseId(fallbackSource, 40) || 'activity',
        questStep: '',
        verified: true,
      };
  return {
    ...context,
    creditAuthorized: true,
    authorizationReason: structural.verified ? 'active_topic_quest' : 'active_course_lesson',
    topicStatus: topicState.status,
    masteryReady: topicState.masteryReady === true,
    masteryAttempted: Number(topicState.mastery?.evidenceVersion || 0) >= 2,
    masteryPassed: topicState.mastery?.masteryCheckPassed === true,
    curriculum: canonicalCurriculum,
  };
}

export async function resolveActivityCourseContext({
  uid,
  language,
  trackLevel,
  profile = null,
  input = {},
  expectedQuestStep = '',
  fallbackSource = 'activity',
  state = null,
} = {}) {
  if (!uid || !language) return deniedCourseContext(fallbackSource, 'missing_track_identity');

  let authorizationState = state;
  if (!authorizationState) {
    const planRead = await readPlanForTrack({
      uid,
      language,
      level: trackLevel,
      profile,
      allowUnscopedLegacy: false,
    }).catch(() => ({ plan: null, source: 'none' }));
    if (!planRead?.plan) return deniedCourseContext(fallbackSource, planRead?.source || 'missing_active_plan');
    const base = `users/${uid}/languageTracks/${language}`;
    const [lessonProgress, curriculumProgress, activitySummary] = await Promise.all([
      readCollectionRows(`${base}/lessonProgress`),
      readCollectionRows(`${base}/curriculumProgress`),
      readActivitySummary(uid, language),
    ]);
    authorizationState = {
      plan: planRead.plan,
      lessonProgress,
      curriculumProgress,
      activitySummary,
    };
  }

  return authorizeActivityCourseContext(input, {
    ...authorizationState,
    language,
    trackLevel,
    expectedQuestStep,
    fallbackSource,
  });
}

export const __courseContextTest = {
  safeCourseId,
  deniedCourseContext,
  planTargetsLanguage,
};
