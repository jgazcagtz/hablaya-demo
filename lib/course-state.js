import { CURRICULUM_SKILLS, CURRICULUM_VERSION, topicById } from './curriculum.js';
import { a0RevisionReviewRequired } from './a0-scaffold.js';
import {
  computeTopicMastery,
  spacedReviewStatus,
  summarizeCurriculumProgress,
} from './curriculumProgress.js';

export const COURSE_STATE_VERSION = 1;
export const SKILL_PROFILE_VERSION = 1;
export const GUIDED_SESSION_VERSION = 1;
const GUIDED_STEP_IDS = Object.freeze(['learn', 'retrieve', 'produce', 'review']);

const PROFILE_SKILLS = CURRICULUM_SKILLS.filter((skill) =>
  ['speaking', 'listening', 'reading', 'writing', 'grammar', 'vocab', 'pronunciation'].includes(skill));

const MISSION_SURFACES = {
  lesson: 'plan',
  talk: 'talk',
  voice: 'talk',
  practice: 'practice',
  games: 'games',
  vocab: 'vocab',
  masteryCheck: 'mastery_check',
};

function clamp01(value) {
  const n = Number(value);
  if (!Number.isFinite(n)) return 0;
  return Math.max(0, Math.min(1, n > 1 ? n / 100 : n));
}

function clampPct(value) {
  const n = Number(value);
  if (!Number.isFinite(n)) return 0;
  return Math.max(0, Math.min(100, n));
}

function cleanId(value, max = 160) {
  const id = String(value || '').trim();
  return id ? id.slice(0, max) : null;
}

function rowMap(rows = [], keys = ['topicId', 'lessonId', 'id']) {
  if (rows instanceof Map) return rows;
  if (rows && typeof rows === 'object' && !Array.isArray(rows)) {
    return new Map(Object.entries(rows).map(([id, row]) => [id, { id, ...(row || {}) }]));
  }
  return new Map((Array.isArray(rows) ? rows : []).map((row) => [
    keys.map((key) => row?.[key]).find(Boolean),
    row || {},
  ]).filter(([id]) => id));
}

export function flattenCourseLessons(plan = null) {
  const lessons = [];
  (plan?.units || []).forEach((unit, unitIndex) => {
    (unit.lessons || []).forEach((lesson, lessonIndex) => {
      lessons.push({
        id: lesson.id || `u${unitIndex}l${lessonIndex}`,
        unitIndex,
        lessonIndex,
        unitTitle: unit.title || `Unit ${unitIndex + 1}`,
        title: lesson.title || `Lesson ${lessonIndex + 1}`,
        learnerCopy: lesson.learnerCopy || {
          title: lesson.title || `Lesson ${lessonIndex + 1}`,
          canDo: lesson.description || '',
        },
        type: lesson.type || 'conversation',
        contentRevision: lesson.contentRevision || null,
        topicId: lesson.topicId || lesson.curriculum?.topicId || null,
        curriculum: lesson.curriculum || null,
      });
    });
  });
  return lessons;
}

function safeTopic(topic = {}) {
  if (!topic) return null;
  return {
    topicId: topic.topicId || null,
    title: topic.title || '',
    learnerCopy: topic.learnerCopy || null,
    level: topic.level || null,
    order: Number(topic.order) || 0,
    canDo: Array.isArray(topic.canDo) ? topic.canDo : [],
    skillTargets: Array.isArray(topic.skillTargets) ? topic.skillTargets : [],
    masteryScore: Number(topic.masteryScore) || 0,
    status: topic.status || 'locked',
    unlocked: topic.unlocked === true,
    prerequisiteMet: topic.prerequisiteMet === true,
    prerequisites: Array.isArray(topic.prerequisites) ? topic.prerequisites : [],
    lessons: topic.lessons || { completed: 0, total: 0 },
    lessonAnchorId: topic.lessonAnchorId || null,
    missionChecklist: Array.isArray(topic.missionChecklist) ? topic.missionChecklist : [],
    checkpoint: topic.checkpoint || null,
    masteryReady: topic.masteryReady === true,
    review: topic.review || null,
    reviewRequired: topic.reviewRequired === true,
    weakSkill: topic.weakSkill || null,
    repair: topic.repair || null,
  };
}

function safeLesson(lesson = null) {
  if (!lesson) return null;
  return {
    id: lesson.id,
    unitIndex: lesson.unitIndex,
    lessonIndex: lesson.lessonIndex,
    unitTitle: lesson.unitTitle,
    title: lesson.title,
    learnerCopy: lesson.learnerCopy || null,
    type: lesson.type,
    topicId: lesson.topicId,
    status: lesson.status || null,
  };
}

export function summarizeActivityEvidence(activitySummary = null, now = Date.now()) {
  const recent = Array.isArray(activitySummary?.recent) ? activitySummary.recent : [];
  const learningItems = activitySummary?.learningItems && typeof activitySummary.learningItems === 'object'
    ? Object.values(activitySummary.learningItems)
    : [];
  const scored = recent.filter((entry) => Number.isFinite(Number(entry?.score)));
  const completed = recent.filter((entry) => entry?.status === 'completed');
  const abandoned = recent.filter((entry) => entry?.status === 'abandoned');
  const activityDue = completed.filter((entry) => {
    const dueAt = Number(entry?.nextDueAtMs);
    return Number.isFinite(dueAt) && dueAt > 0 && dueAt <= now;
  });
  const learningDue = learningItems.filter((item) => {
    const dueAt = Number(item?.nextDueAt);
    return Number.isFinite(dueAt) && dueAt > 0 && dueAt <= now;
  });
  const weakItems = [...new Set([
    ...recent.flatMap((entry) => Array.isArray(entry?.weakItems) ? entry.weakItems : []),
    ...learningItems
      .filter((item) => item?.firstTryCorrect === false || item?.lastCorrect === false)
      .map((item) => item?.weakItem),
  ].map((item) => String(item || '').trim()).filter(Boolean))];
  const nextLearningItemDueAtMs = Math.min(
    ...learningItems.map((item) => Number(item?.nextDueAt)).filter((value) => Number.isFinite(value) && value > 0),
    Number.POSITIVE_INFINITY,
  );
  const weakSkills = [...new Set(scored
    .filter((entry) => clamp01(entry.score) < 0.7)
    .map((entry) => String(entry.skill || '').trim())
    .filter(Boolean))].slice(0, 6);
  return {
    version: Number(activitySummary?.version) || 1,
    recentCount: recent.length,
    scoredCount: scored.length,
    completedCount: completed.length,
    abandonedCount: abandoned.length,
    dueCount: activityDue.length + learningDue.length,
    activityDueCount: activityDue.length,
    learningItemDueCount: learningDue.length,
    learningItemCount: learningItems.length,
    weakItemCount: weakItems.length,
    nextLearningItemDueAtMs: Number.isFinite(nextLearningItemDueAtMs) ? nextLearningItemDueAtMs : null,
    nextActionEligible: activityDue.length > 0 || learningDue.length > 0 || weakItems.length > 0,
    weakSkills,
    recentModalities: [...new Set(recent
      .map((entry) => String(entry?.responseModality || '').trim())
      .filter(Boolean))].slice(0, 6),
    recentActivityIds: recent
      .map((entry) => String(entry?.activityId || '').trim())
      .filter(Boolean)
      .slice(0, 8),
    lastCompletedAtMs: Math.max(0, ...completed.map((entry) => Number(entry?.completedAtMs) || 0)),
  };
}

function guidedHref(surface, params = {}) {
  const query = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value !== null && value !== undefined && value !== '') query.set(key, String(value));
  }
  return `#${surface}${query.toString() ? `?${query.toString()}` : ''}`;
}

export function buildGuidedSession({
  courseState = null,
  currentTopic = null,
  currentLesson = null,
  nextLesson = null,
  level = null,
  language = null,
  completedStepIds = [],
  activitySummary = null,
} = {}) {
  const topic = currentTopic || courseState?.currentTopic || null;
  const lesson = currentLesson || courseState?.currentLesson || nextLesson || null;
  const topicId = topic?.topicId || lesson?.topicId || lesson?.curriculum?.topicId || null;
  const lessonId = lesson?.id || lesson?.lessonId || null;
  if (!topicId || !lessonId) return null;

  const localizedCanDo = topic?.learnerCopy?.canDo;
  const rawCanDo = localizedCanDo
    ? [localizedCanDo]
    : Array.isArray(topic?.canDo)
      ? topic.canDo
      : Array.isArray(lesson?.curriculum?.canDo)
        ? lesson.curriculum.canDo
        : [];
  const firstCanDo = rawCanDo[0];
  const canDoId = (firstCanDo && typeof firstCanDo === 'object' && firstCanDo.id)
    || lesson?.curriculum?.canDoId
    || `${topicId}:can-do:1`;
  const sessionId = `topic-quest:${topicId}:${lessonId}`;
  const context = {
    curriculumVersion: courseState?.curriculumVersion || CURRICULUM_VERSION,
    level: level || courseState?.level || topic?.level || null,
    language: language || null,
    topicId,
    topicTitle: topic?.learnerCopy?.title || topic?.title || lesson?.curriculum?.topicTitle || '',
    lessonId,
    lessonTitle: lesson?.title || '',
    unitIndex: Number.isInteger(lesson?.unitIndex) ? lesson.unitIndex : null,
    lessonIndex: Number.isInteger(lesson?.lessonIndex) ? lesson.lessonIndex : null,
    canDoId,
    canDo: rawCanDo.slice(0, 3).map((value) => (
      value && typeof value === 'object' ? String(value.text || value.label || value.id || '') : value
    )).filter(Boolean),
    courseRunId: sessionId,
    source: 'topic_quest',
  };
  const common = {
    topicId,
    lessonId,
    canDoId,
    courseRunId: sessionId,
    source: 'topic_quest',
    quest: 'topic',
  };
  const definitions = [
    {
      id: 'learn',
      label: 'Learn',
      surface: 'talk',
      durationMinutes: 2,
      href: guidedHref('talk', { mode: 'text', ...common, questStep: 'learn' }),
    },
    {
      id: 'retrieve',
      label: 'Retrieve',
      surface: 'practice',
      durationMinutes: 2,
       href: guidedHref('practice', {
         scenario: 'mixed',
         activity: 'daily-warmup',
         ...common,
         questStep: 'retrieve',
       }),
    },
    {
      id: 'produce',
      label: 'Produce',
      surface: 'talk',
      durationMinutes: 2,
      href: guidedHref('talk', { mode: 'voice', ...common, questStep: 'produce' }),
    },
    {
      id: 'review',
      label: 'Review',
      surface: 'vocab',
      durationMinutes: 2,
      href: guidedHref('vocab', { ...common, reason: 'guided-review', questStep: 'review' }),
    },
  ];
  const recentActivity = Array.isArray(activitySummary?.recent) ? activitySummary.recent : null;
  const evidenceStepIds = recentActivity
    ? recentActivity
        .filter((entry) => (
          entry?.courseRunId === sessionId
          && entry?.source === 'topic_quest'
          && entry?.status === 'completed'
          && entry?.questStep
        ))
        .map((entry) => String(entry.questStep))
    : null;
  const completed = new Set(
    (evidenceStepIds || (Array.isArray(completedStepIds) ? completedStepIds : []))
      .map((value) => String(value))
      .filter((value) => definitions.some((step) => step.id === value)),
  );
  const steps = definitions.map((step, index) => ({
    ...step,
    order: index + 1,
    status: completed.has(step.id) ? 'completed' : 'pending',
    courseContext: { ...context },
  }));
  const currentStep = steps.find((step) => step.status !== 'completed') || null;
  return {
    schemaVersion: GUIDED_SESSION_VERSION,
    id: sessionId,
    resumeKey: `guided-session:${sessionId}`,
    kind: 'topic_quest',
    title: 'Topic Quest',
    durationMinutes: 8,
    durationRange: { min: 5, max: 10 },
    status: currentStep ? (completed.size ? 'in_progress' : 'ready') : 'completed',
    currentStepId: currentStep?.id || null,
    completedStepIds: steps.filter((step) => step.status === 'completed').map((step) => step.id),
    courseContext: context,
    steps,
  };
}

/**
 * Keep an in-flight Topic Quest anchored to the lesson that started it.
 *
 * Completing the Learn step also completes its lesson, so the normal course
 * resolver may already point at the next lesson on the following request. The
 * server-owned activity summary is the durable source for an unfinished quest:
 * it lets every client reload resume the same courseRunId until all four steps
 * have trustworthy completion evidence.
 */
export function resolveActiveGuidedAnchor({
  activitySummary = null,
  lessons = [],
  topics = [],
} = {}) {
  const recent = Array.isArray(activitySummary?.recent) ? activitySummary.recent : [];
  if (!recent.length) return null;
  const lessonById = new Map((Array.isArray(lessons) ? lessons : [])
    .filter((lesson) => lesson?.id)
    .map((lesson) => [String(lesson.id), lesson]));
  const topicByTopicId = new Map((Array.isArray(topics) ? topics : [])
    .filter((topic) => topic?.topicId)
    .map((topic) => [String(topic.topicId), topic]));
  const runs = new Map();

  for (const entry of recent) {
    const topicId = String(entry?.topicId || '');
    const lessonId = String(entry?.lessonId || '');
    const courseRunId = String(entry?.courseRunId || '');
    const questStep = String(entry?.questStep || '');
    if (
      entry?.source !== 'topic_quest'
      || (entry?.status && entry.status !== 'completed')
      || !GUIDED_STEP_IDS.includes(questStep)
      || !topicId
      || !lessonId
      || courseRunId !== `topic-quest:${topicId}:${lessonId}`
    ) continue;
    const lesson = lessonById.get(lessonId);
    const topic = topicByTopicId.get(topicId);
    if (!lesson || !topic || String(lesson.topicId || '') !== topicId) continue;
    const run = runs.get(courseRunId) || {
      courseRunId,
      topicId,
      lessonId,
      completedStepIds: new Set(),
      lastCompletedAtMs: 0,
      topic,
      lesson,
    };
    run.completedStepIds.add(questStep);
    run.lastCompletedAtMs = Math.max(run.lastCompletedAtMs, Number(entry.completedAtMs) || 0);
    runs.set(courseRunId, run);
  }

  return [...runs.values()]
    .filter((run) => run.completedStepIds.size > 0 && run.completedStepIds.size < GUIDED_STEP_IDS.length)
    .sort((a, b) => b.lastCompletedAtMs - a.lastCompletedAtMs)
    .map((run) => ({
      ...run,
      completedStepIds: GUIDED_STEP_IDS.filter((step) => run.completedStepIds.has(step)),
    }))[0] || null;
}

function requirementForTopic(topic, currentLesson) {
  if (!topic) return null;
  const topicId = topic.topicId;
  const lessonId = currentLesson?.id || null;
  const courseContext = lessonId ? {
    lessonId,
    canDoId: `${topicId}:can-do:1`,
    courseRunId: `course:${topicId}:${lessonId}`,
    source: 'course_roadmap',
  } : {
    lessonId: null,
    canDoId: null,
    courseRunId: '',
    source: 'course_roadmap',
  };
  if (topic.status === 'repair') {
    return {
      type: 'repair',
      surface: topic.repair?.surface || 'practice',
      missionKey: null,
      topicId,
      ...courseContext,
      dueAt: null,
      skill: topic.repair?.skill || topic.weakSkill || null,
      repairCode: topic.repair?.code || null,
      reasonCode: 'course.repair',
    };
  }
  const missing = (topic.missionChecklist || []).find((mission) => !mission.complete);
  if (missing) {
    const type = missing.key === 'masteryCheck' ? 'mastery_check' : 'mission';
    return {
      type,
      surface: MISSION_SURFACES[missing.key] || 'progress',
      missionKey: missing.key,
      topicId,
      ...courseContext,
      dueAt: null,
      reasonCode: `course.mission.${missing.key}`,
    };
  }
  if (!topic.mastery?.masteryCheckPassed) {
    return {
      type: 'mastery_check',
      surface: 'mastery_check',
      missionKey: 'masteryCheck',
      topicId,
      ...courseContext,
      dueAt: null,
      reasonCode: 'course.mastery_check',
    };
  }
  if (!topic.review?.done) {
    return {
      type: topic.review?.due ? 'review' : 'review_scheduled',
      surface: 'vocab',
      missionKey: 'spacedReview',
      topicId,
      ...courseContext,
      dueAt: topic.review?.dueAt || null,
      reasonCode: topic.review?.due ? 'course.review_due' : 'course.review_scheduled',
    };
  }
  return null;
}

export function buildCourseState({
  plan = null,
  lessonProgress = {},
  curriculumProgress = [],
  activitySummary = null,
  levelCheckpoint = null,
  now = Date.now(),
} = {}) {
  const lessons = flattenCourseLessons(plan);
  const lessonRows = rowMap(lessonProgress, ['lessonId', 'id']);
  const curriculumRows = rowMap(curriculumProgress, ['topicId', 'id']);
  const curriculumSummary = summarizeCurriculumProgress([...curriculumRows.values()], plan, now);
  const summaryByTopic = new Map((curriculumSummary.topics || []).map((topic) => [topic.topicId, topic]));
  const planTopicIds = new Set(summaryByTopic.keys());

  const lessonStates = lessons.map((lesson) => {
    const stored = lessonRows.get(lesson.id) || {};
    return {
      ...lesson,
      status: stored.status || null,
      started: stored.status === 'in_progress' || stored.status === 'completed',
      completed: stored.status === 'completed',
      reviewRequired: a0RevisionReviewRequired(lesson, stored),
    };
  });

  const effectiveUnlockedByTopic = new Map();
  const topicStates = (plan?.curriculum?.topics || []).map((canonical) => {
    const summary = summaryByTopic.get(canonical.topicId) || {};
    const stored = curriculumRows.get(canonical.topicId) || {};
    const mastery = summary.mastery || computeTopicMastery(stored, canonical, now);
    const prerequisites = Array.isArray(canonical.prerequisites) ? canonical.prerequisites : [];
    const prerequisiteMet = prerequisites.every((topicId) => {
      // Placement into a CEFR band satisfies prerequisites outside this plan.
      if (!planTopicIds.has(topicId)) return true;
      return effectiveUnlockedByTopic.get(topicId) === true;
    });
    const topicLessons = lessonStates.filter((lesson) => lesson.topicId === canonical.topicId);
    const lessonAnchor = topicLessons.find((lesson) => lesson.reviewRequired)
      || topicLessons.find((lesson) => !lesson.completed && lesson.available)
      || [...topicLessons].reverse().find((lesson) => lesson.completed || lesson.started)
      || topicLessons[0]
      || null;
    const completedLessons = topicLessons.filter((lesson) => lesson.completed).length;
    const localizedCanDo = topicLessons
      .map((lesson) => lesson.learnerCopy?.canDo)
      .find(Boolean);
    const review = summary.review || spacedReviewStatus(stored, now, canonical.masteryCriteria?.spacedReviewCount);
    const hasActivity = completedLessons > 0
      || topicLessons.some((lesson) => lesson.started)
      || Number(stored.attempts) > 0
      || Number(summary.masteryScore) > 0;
    const learningMissions = (summary.missionChecklist || [])
      .filter((mission) => mission.key !== 'masteryCheck');
    const masteryReady = learningMissions.length > 0
      && learningMissions.every((mission) => mission.complete)
      && !mastery.masteryCheckPassed;
    let status = 'locked';
    if (prerequisiteMet) status = hasActivity ? 'in_progress' : 'available';
    const unlocked = mastery.unlocked === true && prerequisiteMet;
    effectiveUnlockedByTopic.set(canonical.topicId, unlocked);
    const revisionReview = topicLessons.some((lesson) => lesson.reviewRequired);
    if (revisionReview) review.due = true;
    if (unlocked) status = review.due ? 'review_due' : 'mastered';
    return {
      ...summary,
      topicId: canonical.topicId,
      title: canonical.title,
      learnerCopy: {
        title: topicLessons[0]?.unitTitle || canonical.title,
        canDo: localizedCanDo || canonical.canDo?.[0] || '',
      },
      level: canonical.level,
      order: canonical.order,
      canDo: canonical.canDo || [],
      skillTargets: canonical.skillTargets || [],
      lessonAnchorId: lessonAnchor?.id || null,
      prerequisites,
      prerequisiteMet,
      reviewRequired: revisionReview,
      unlocked,
      mastery: {
        ...mastery,
        unlocked,
        blockedByPrerequisite: mastery.unlocked === true && !prerequisiteMet,
      },
      masteryScore: mastery.score || 0,
      masteryReady,
      checkpoint: {
        ...(summary.checkpoint || {}),
        ready: prerequisiteMet && (masteryReady || unlocked),
        code: unlocked ? 'passed' : masteryReady && prerequisiteMet ? 'ready' : 'needs_work',
      },
      review,
      status,
      hasActivity,
      hasCorrectnessEvidence: (
        Array.isArray(stored.correctnessSamples) && stored.correctnessSamples.length > 0
      ) || (stored.recentCorrectness !== null
        && stored.recentCorrectness !== undefined
        && Number.isFinite(Number(stored.recentCorrectness))),
      hasWeakEvidence: Boolean(stored.weakSkill) && Number(stored.attempts) > 0,
      lessons: {
        completed: completedLessons,
        total: topicLessons.length,
      },
    };
  });

  const topicStateById = new Map(topicStates.map((topic) => [topic.topicId, topic]));
  lessonStates.forEach((lesson) => {
    const topic = topicStateById.get(lesson.topicId);
    lesson.available = !!topic?.prerequisiteMet || lesson.completed || lesson.started;
    if (!lesson.available && !lesson.completed) lesson.status = 'locked';
  });

  const currentTopic = topicStates.find((topic) => !topic.unlocked && topic.prerequisiteMet)
    || topicStates[topicStates.length - 1]
    || null;
  if (currentTopic && !currentTopic.unlocked) {
    const checkpointFailed = Number(currentTopic.mastery?.evidenceVersion) >= 2
      && currentTopic.mastery?.masteryCheckPassed !== true;
    const weakCorrectness = currentTopic.hasCorrectnessEvidence
      && Number(currentTopic.mastery?.recentCorrectness) < 0.7;
    currentTopic.status = checkpointFailed || weakCorrectness || currentTopic.hasWeakEvidence
      ? 'repair'
      : currentTopic.masteryReady
        ? 'mastery_ready'
        : 'current';
  }
  const currentLesson = currentTopic
    ? lessonStates.find((lesson) => lesson.topicId === currentTopic.topicId && !lesson.completed && lesson.available) || null
    : lessonStates.find((lesson) => !lesson.completed && lesson.available) || null;
  const lessonAnchorForTopic = (topicId) => {
    const candidates = lessonStates.filter((lesson) => lesson.topicId === topicId);
    return candidates.find((lesson) => lesson.reviewRequired)
      || candidates.find((lesson) => !lesson.completed && lesson.available)
      || [...candidates].reverse().find((lesson) => lesson.completed || lesson.started)
      || candidates[0]
      || null;
  };
  const missionAnchorLesson = currentTopic
    ? lessonAnchorForTopic(currentTopic.topicId)
    : currentLesson;
  const dueReviews = topicStates
    .filter((topic) => topic.review?.due)
    .map((topic) => {
      const anchor = lessonAnchorForTopic(topic.topicId);
      return {
        topicId: topic.topicId,
        title: topic.title,
        lessonId: anchor?.id || null,
        canDoId: anchor ? `${topic.topicId}:can-do:1` : null,
        courseRunId: anchor ? `course:${topic.topicId}:${anchor.id}` : '',
        source: 'course_roadmap',
        dueAt: topic.review.dueAt,
        intervalDays: topic.review.nextIntervalDays,
        overdueDays: topic.review.overdueDays || 0,
        surface: topic.reviewRequired ? 'lesson' : 'vocab',
        reviewRequired: topic.reviewRequired === true,
      };
    })
    .sort((a, b) => Number(a.dueAt || 0) - Number(b.dueAt || 0));

  const completedLessons = lessonStates.filter((lesson) => lesson.completed).length;
  const allMastered = topicStates.length > 0 && topicStates.every((topic) => topic.unlocked);
  const checkpointScore = clamp01(levelCheckpoint?.score);
  const checkpointItemCount = Math.max(0, Number(levelCheckpoint?.itemCount) || 0);
  const checkpointEvidenceVersion = Math.max(0, Number(levelCheckpoint?.evidenceVersion) || 0);
  const checkpointAttempted = checkpointEvidenceVersion > 0 || checkpointItemCount > 0;
  const checkpointPassed = levelCheckpoint?.passed === true
    && checkpointEvidenceVersion >= 1
    && checkpointItemCount >= 4;
  const levelReadiness = {
    level: plan?.level || null,
    coreTopicsMastered: topicStates.filter((topic) => topic.unlocked).length,
    coreTopicCount: topicStates.length,
    allCoreTopicsMastered: allMastered,
    readyForCheckpoint: allMastered && !checkpointPassed,
    promoted: allMastered && checkpointPassed,
    checkpoint: {
      status: checkpointPassed
        ? 'passed'
        : !allMastered
          ? 'locked'
          : checkpointAttempted
            ? 'repair'
            : 'ready',
      passed: checkpointPassed,
      attempted: checkpointAttempted,
      score01: checkpointAttempted ? checkpointScore : null,
      itemCount: checkpointItemCount,
      evidenceVersion: checkpointEvidenceVersion,
      completedAtMs: Number(levelCheckpoint?.completedAtMs) || 0,
      weakSkill: String(levelCheckpoint?.weakSkill || ''),
    },
  };
  const anyActivity = completedLessons > 0 || topicStates.some((topic) => topic.hasActivity);
  const nextRequirement = dueReviews.length
    ? {
        type: 'review',
        surface: 'vocab',
        missionKey: 'spacedReview',
        topicId: dueReviews[0].topicId,
        lessonId: dueReviews[0].lessonId,
        canDoId: dueReviews[0].canDoId,
        courseRunId: dueReviews[0].courseRunId,
        source: dueReviews[0].source,
        dueAt: dueReviews[0].dueAt,
        reasonCode: 'course.review_due',
      }
    : allMastered
      ? checkpointPassed
        ? null
        : {
            type: checkpointAttempted ? 'band_checkpoint_repair' : 'band_checkpoint',
            surface: 'mastery_check',
            missionKey: null,
            topicId: null,
            lessonId: null,
            dueAt: null,
            level: plan?.level || null,
            scope: 'level',
            skill: String(levelCheckpoint?.weakSkill || '') || null,
            reasonCode: checkpointAttempted
              ? 'course.band_checkpoint_repair'
              : 'course.band_checkpoint',
          }
      : requirementForTopic(currentTopic, missionAnchorLesson);

  const courseState = {
    schemaVersion: COURSE_STATE_VERSION,
    curriculumVersion: plan?.curriculumVersion || CURRICULUM_VERSION,
    level: plan?.level || null,
    status: !plan
      ? 'no_plan'
      : allMastered && checkpointPassed
        ? 'level_complete'
        : allMastered
          ? 'checkpoint_ready'
        : anyActivity
          ? 'in_progress'
          : 'not_started',
    completedLessons,
    totalLessons: lessonStates.length,
    completionPct: lessonStates.length ? (completedLessons / lessonStates.length) * 100 : 0,
    masteredTopics: topicStates.filter((topic) => topic.unlocked).length,
    totalTopics: topicStates.length,
    currentTopicId: currentTopic?.topicId || null,
    currentLessonId: currentLesson?.id || null,
    currentTopic: safeTopic(currentTopic),
    currentLesson: safeLesson(currentLesson),
    weeklyTarget: plan
      ? {
          hoursPerWeek: Math.max(1, Math.min(20, Number(
            plan?.weeklySyllabus?.hoursPerWeek ?? plan?.hoursPerWeek,
          ) || 5)),
          minutesPerWeek: Math.max(60, Number(
            plan?.weeklySyllabus?.minutesPerWeek,
          ) || (Math.max(1, Math.min(20, Number(plan?.hoursPerWeek) || 5)) * 60)),
          currentTopicId: currentTopic?.topicId || plan?.weeklySyllabus?.currentTopicId || null,
          tasks: (Array.isArray(plan?.weeklySyllabus?.tasks) ? plan.weeklySyllabus.tasks : [])
            .slice(0, 8)
            .map((task) => ({
              id: cleanId(task?.id || '', 40),
              label: String(task?.label || '').slice(0, 120),
              minutes: Math.max(0, Number(task?.minutes) || 0),
              surface: cleanId(task?.surface || '', 40),
            }))
            .filter((task) => task.id),
        }
      : null,
    nextRequirement,
    levelReadiness,
    reviewDue: dueReviews,
    activityEvidence: summarizeActivityEvidence(activitySummary, now),
    topics: topicStates.map(safeTopic),
  };
  const activeGuidedAnchor = resolveActiveGuidedAnchor({
    activitySummary,
    lessons: lessonStates,
    topics: topicStates,
  });
  courseState.activeGuidedCourseRunId = activeGuidedAnchor?.courseRunId || null;
  courseState.guidedSession = buildGuidedSession({
    courseState,
    currentTopic: activeGuidedAnchor?.topic || currentTopic,
    currentLesson: activeGuidedAnchor?.lesson || currentLesson,
    level: courseState.level,
    language: plan?.targetLanguage || null,
    activitySummary,
  });
  return courseState;
}

export function buildSkillProfile({
  legacySkills = {},
  curriculumProgress = [],
  placementEvidence = null,
  activitySummary = null,
} = {}) {
  const exposure = {};
  const exposurePct = {};
  const masterySamples = new Map(PROFILE_SKILLS.map((skill) => [skill, []]));
  for (const skill of PROFILE_SKILLS) {
    exposurePct[skill] = clampPct(legacySkills?.[skill]);
    exposure[skill] = exposurePct[skill] / 100;
  }

  const placementScores = placementEvidence?.skillScores && typeof placementEvidence.skillScores === 'object'
    ? placementEvidence.skillScores
    : {};
  for (const [skill, value] of Object.entries(placementScores)) {
    if (masterySamples.has(skill)) masterySamples.get(skill).push(clamp01(value));
  }

  for (const row of Array.isArray(curriculumProgress) ? curriculumProgress : []) {
    const topic = topicById(row?.topicId || row?.id);
    if (!topic) continue;
    const checkpointScores = row?.masteryCheck?.skillScores && typeof row.masteryCheck.skillScores === 'object'
      ? row.masteryCheck.skillScores
      : {};
    for (const [skill, value] of Object.entries(checkpointScores)) {
      if (masterySamples.has(skill)) masterySamples.get(skill).push(clamp01(value));
    }
    const mastery = row?.mastery || computeTopicMastery(row, topic);
    if (Number(mastery?.evidenceVersion) < 1 && Number(row?.attempts) <= 0) continue;
    for (const skill of topic.skillTargets || []) {
      if (masterySamples.has(skill)) masterySamples.get(skill).push(clamp01(mastery.score));
    }
  }
  const activityProfiles = activitySummary?.byActivity && typeof activitySummary.byActivity === 'object'
    ? Object.values(activitySummary.byActivity)
    : [];
  for (const entry of activityProfiles) {
    const skill = String(entry?.skill || '').trim().toLowerCase();
    if (!masterySamples.has(skill) || !Number.isFinite(Number(entry?.score))) continue;
    masterySamples.get(skill).push(clamp01(entry.score));
  }

  const mastery = {};
  const evidenceCounts = {};
  for (const skill of PROFILE_SKILLS) {
    const samples = masterySamples.get(skill) || [];
    evidenceCounts[skill] = samples.length;
    mastery[skill] = samples.length
      ? samples.reduce((sum, value) => sum + value, 0) / samples.length
      : 0;
  }
  return {
    schemaVersion: SKILL_PROFILE_VERSION,
    scale: '0_to_1',
    exposure,
    exposurePct,
    mastery,
    mastery01: { ...mastery },
    evidenceCounts,
    hasMasteryEvidence: Object.values(evidenceCounts).some((count) => count > 0),
  };
}
