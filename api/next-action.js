// Node runtime - one prescriptive next action for the Today dashboard.

import { requireUser, corsHeaders, jsonResponse, handleError } from '../lib/auth-node.js';
import { db } from '../lib/firebase-admin.js';
import { ensureLanguageTrack, trackCollectionPath, trackSubdocPath } from '../lib/languageTracks.js';
import { buildPromptCards } from '../lib/promptCatalog.js';
import { getCorrectnessSummary } from '../lib/correctness.js';
import { DEFAULT_LEVEL } from '../lib/levels.js';
import { attachCurriculumToPlan } from '../lib/curriculum.js';
import { buildActivityRecommendations } from '../lib/activity-catalog.js';
import { beginnerLessonAction, chooseNextAction } from '../lib/next-action-policy.js';
import { applyA0ScaffoldingToPlan } from '../lib/a0-scaffold.js';
import { readPlanForTrack, readProgressSummaryForTrack } from '../lib/learner-state.js';
import {
  buildCourseState,
  buildGuidedSession,
  summarizeActivityEvidence,
} from '../lib/course-state.js';
import {
  ensureAccountProgressSummary,
  overlayAccountProgress,
  seedAccountProgress,
} from '../lib/account-progress.js';
import { getCoursePackV3 } from '../lib/course-v3.js';
import {
  mapLegacyLessonProgress,
  progressAliasesForLesson,
  projectCoursePlanV3,
} from '../lib/course-v3-plan.js';
import {
  courseV3Access,
  isCourseV3Plan,
} from '../lib/course-v3-access.js';
import { courseV3RuntimePairAvailable } from '../lib/course-v3-runtime.js';
import { courseLanguageProfile } from '../lib/course-language-profiles.js';
import {
  appendCourseContextV3,
  courseContextParamsV3,
  mergeCourseContextV3,
} from '../app/lib/courseContextV3.js';

const COURSE_CONTEXT_V3_FIELDS = Object.freeze([
  'targetLanguage',
  'nativeLanguage',
  'level',
  'chapterId',
  'topicId',
  'lessonId',
  'contentId',
  'contentVersion',
  'questStep',
  'courseRunId',
  'source',
  'dialect',
  'script',
  'returnTo',
  'canDoId',
  'outcomeId',
  'missionId',
]);

function completeCourseContextV3(input = {}) {
  const normalized = mergeCourseContextV3(input);
  return Object.fromEntries(COURSE_CONTEXT_V3_FIELDS.map((field) => [
    field,
    normalized[field] || null,
  ]));
}

function normalizeRuntimePlanV3(storedPlan, {
  targetLanguage,
  nativeLanguage,
  level,
  track = null,
} = {}) {
  if (!storedPlan) return { plan: null, catalog: null };
  const access = courseV3Access(process.env);
  const runtimeLevel = storedPlan.level || level;
  const runtimeNativeLanguage = storedPlan.nativeLanguage || nativeLanguage;
  const pack = getCoursePackV3(targetLanguage, runtimeLevel);
  if (!pack || !courseV3RuntimePairAvailable(
    access,
    targetLanguage,
    runtimeNativeLanguage,
  )) {
    return {
      plan: isCourseV3Plan(storedPlan) ? null : storedPlan,
      catalog: null,
    };
  }
  if (!pack) return { plan: storedPlan, catalog: null };
  try {
    const reviewStatus = String(pack.review?.status || 'draft');
    const plan = projectCoursePlanV3({
      existingPlan: storedPlan,
      targetLanguage,
      nativeLanguage: runtimeNativeLanguage,
      level: runtimeLevel,
      hoursPerWeek: storedPlan.hoursPerWeek || track?.hoursPerWeek || 5,
      goals: storedPlan.goals || track?.goals || [],
      includePrivate: false,
      metadata: {
        dialectChoice: storedPlan.dialectChoice ?? track?.dialectChoice ?? pack.defaultDialect ?? null,
        scriptChoice: storedPlan.scriptChoice ?? track?.scriptChoice ?? null,
        defaultDialect: pack.defaultDialect || null,
        scripts: (pack.scripts || []).map((script) => ({ ...script })),
        catalogReviewStatus: reviewStatus,
        catalogPublished: reviewStatus === 'published',
        catalogContractValidated: true,
      },
    });
    return {
      plan,
      catalog: {
        schema: pack.schema,
        packId: pack.id,
        catalogVersion: pack.catalogVersion,
        contentVersion: pack.contentVersion,
        reviewStatus,
        published: reviewStatus === 'published',
      },
    };
  } catch (error) {
    console.warn('[next-action] course_v3_projection_failed', error?.message || error);
    return { plan: storedPlan, catalog: null };
  }
}

function runtimeLesson(plan, anchor = {}) {
  const lessonId = String(anchor.lessonId || '').trim();
  const contentId = String(anchor.contentId || '').trim();
  const topicId = String(anchor.topicId || '').trim();
  let topicFallback = null;
  for (const unit of Array.isArray(plan?.units) ? plan.units : []) {
    for (const lesson of Array.isArray(unit?.lessons) ? unit.lessons : []) {
      if (!topicFallback && topicId && (lesson.topicId || lesson.curriculum?.topicId) === topicId) {
        topicFallback = lesson;
      }
      if ((lessonId && progressAliasesForLesson(lesson).includes(lessonId))
        || (contentId && (lesson.contentId === contentId || lesson.id === contentId))) {
        return lesson;
      }
    }
  }
  return topicFallback;
}

function mapActivitySummaryToV3(activitySummary, plan) {
  if (!activitySummary || !plan || plan.schemaVersion < 4) return activitySummary;
  const aliases = new Map();
  for (const unit of plan.units || []) {
    for (const lesson of unit.lessons || []) {
      for (const alias of progressAliasesForLesson(lesson)) aliases.set(alias, lesson.id);
    }
  }
  const mapEntry = (entry) => {
    if (!entry || typeof entry !== 'object') return entry;
    const previousLessonId = String(entry.lessonId || '');
    const lessonId = aliases.get(previousLessonId) || previousLessonId;
    let courseRunId = String(entry.courseRunId || '');
    if (lessonId && previousLessonId && lessonId !== previousLessonId
      && courseRunId.endsWith(`:${previousLessonId}`)) {
      courseRunId = `${courseRunId.slice(0, -previousLessonId.length)}${lessonId}`;
    }
    return {
      ...entry,
      ...(lessonId ? { lessonId } : {}),
      ...(courseRunId ? { courseRunId } : {}),
    };
  };
  return {
    ...activitySummary,
    recent: Array.isArray(activitySummary.recent) ? activitySummary.recent.map(mapEntry) : activitySummary.recent,
    byActivity: activitySummary.byActivity && typeof activitySummary.byActivity === 'object'
      ? Object.fromEntries(Object.entries(activitySummary.byActivity).map(([id, entry]) => [id, mapEntry(entry)]))
      : activitySummary.byActivity,
  };
}

function runtimeCourseContext({
  track = {},
  plan = null,
  courseState = null,
  anchor = {},
  source = '',
} = {}) {
  const lesson = runtimeLesson(plan, {
    lessonId: anchor.lessonId || courseState?.currentLessonId,
    contentId: anchor.contentId,
    topicId: anchor.topicId || courseState?.currentTopicId,
  }) || courseState?.currentLesson || null;
  const topicId = anchor.topicId
    || lesson?.topicId
    || lesson?.curriculum?.topicId
    || courseState?.currentTopicId
    || null;
  const profile = courseLanguageProfile(track.targetLanguage);
  const primaryScript = (plan?.scripts || []).find((item) => item?.primary)?.id
    || plan?.scripts?.[0]?.id
    || profile?.scripts?.find((item) => item.primary)?.id
    || profile?.scripts?.[0]?.id
    || null;
  return completeCourseContextV3({
    targetLanguage: track.targetLanguage,
    nativeLanguage: track.nativeLanguage,
    level: anchor.level || courseState?.level || track.level || plan?.level,
    chapterId: anchor.chapterId || lesson?.chapterId || topicId,
    topicId,
    lessonId: anchor.lessonId || lesson?.id || lesson?.lessonId,
    contentId: anchor.contentId || lesson?.contentId || lesson?.id,
    contentVersion: anchor.contentVersion || lesson?.contentVersion || plan?.contentVersion,
    questStep: anchor.questStep,
    courseRunId: anchor.courseRunId,
    source: anchor.source || source || 'next_action',
    dialect: anchor.dialect || plan?.dialectChoice || plan?.defaultDialect || profile?.defaultDialect,
    script: anchor.script || plan?.scriptChoice || primaryScript,
    returnTo: anchor.returnTo || 'learn',
    canDoId: anchor.canDoId,
    outcomeId: lesson?.outcomeId || lesson?.learningOutcomeId || anchor.outcomeId || anchor.canDoId,
    missionId: lesson?.missionId || anchor.missionId,
  });
}

function localizationOnly(value = {}) {
  if (!value || typeof value !== 'object') return value;
  const out = { ...value };
  if (out.titleKey) delete out.title;
  if (out.subKey) delete out.sub;
  if (out.labelKey) delete out.label;
  return out;
}

function attachActionContext(action, context) {
  if (!action || typeof action !== 'object') return action;
  const normalizedContext = completeCourseContextV3(context);
  const contextualTarget = (target) => {
    if (!target || typeof target !== 'object') return target;
    return localizationOnly({
      ...target,
      href: target.href ? appendCourseContextV3(target.href, normalizedContext) : target.href,
      courseContext: normalizedContext,
    });
  };
  return localizationOnly({
    ...action,
    href: action.href ? appendCourseContextV3(action.href, normalizedContext) : action.href,
    courseContext: normalizedContext,
    primary: contextualTarget(action.primary),
    secondary: contextualTarget(action.secondary),
  });
}

function contextualizeGuidedSession(session, runtime) {
  if (!session) return null;
  const sessionContext = runtimeCourseContext({
    ...runtime,
    anchor: session.courseContext || {},
    source: 'topic_quest',
  });
  const steps = (session.steps || []).map((step) => {
    const stepContext = runtimeCourseContext({
      ...runtime,
      anchor: {
        ...sessionContext,
        ...(step.courseContext || {}),
        questStep: step.id,
      },
      source: 'topic_quest',
    });
    const { label: _label, ...rest } = step;
    return {
      ...rest,
      labelKey: `topicQuest.step.${step.id}`,
      href: appendCourseContextV3(step.href || `#${step.surface || 'practice'}`, stepContext),
      courseContext: stepContext,
    };
  });
  const { title: _title, ...rest } = session;
  return {
    ...rest,
    titleKey: 'topicQuest.title',
    courseContext: sessionContext,
    steps,
  };
}

function clampLimit(value, fallback = 3) {
  if (value === null || value === undefined || value === '') return fallback;
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(1, Math.min(12, Math.round(n)));
}

function clampRecommendationLimit(value, fallback = 24) {
  if (value === null || value === undefined || value === '') return fallback;
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(4, Math.min(40, Math.round(n)));
}

async function safe(label, fn, fallback) {
  try {
    return await fn();
  } catch (e) {
    console.warn('[next-action] read_failed', label, e?.message || e);
    return fallback;
  }
}

function flattenLessons(plan, progress = {}) {
  // CoursePackV3 already owns the exact chapter/lesson topology. Running the
  // legacy positional attachment over six-lesson chapters would recreate the
  // old lesson-six/topic-shift bug, so only enrich genuinely legacy plans.
  const enriched = plan?.schemaVersion >= 4
    ? plan
    : attachCurriculumToPlan(plan || {}, { level: plan?.level || DEFAULT_LEVEL });
  const list = [];
  (enriched?.units || []).forEach((unit, ui) => {
    (unit.lessons || []).forEach((lesson, li) => {
      const id = lesson.id || `u${ui}l${li}`;
      list.push({
        id,
        unitIndex: ui,
        lessonIndex: li,
        unitTitle: unit.title || `Unit ${ui + 1}`,
        title: lesson.title || `Lesson ${li + 1}`,
        type: lesson.type || 'conversation',
        status: progress[id]?.status || null,
        topicId: lesson.topicId || lesson.curriculum?.topicId || null,
        chapterId: lesson.chapterId || lesson.topicId || lesson.curriculum?.topicId || null,
        contentId: lesson.contentId || id,
        contentVersion: lesson.contentVersion || enriched?.contentVersion || null,
        contentRevision: lesson.contentRevision || null,
        lessonKind: lesson.lessonKind || null,
        estimatedMinutes: lesson.estimatedMinutes || null,
        progressAliases: progressAliasesForLesson(lesson),
        curriculum: lesson.curriculum || null,
        learnerCopy: lesson.learnerCopy || { title: lesson.title || '', canDo: lesson.description || '' },
      });
    });
  });
  return list;
}

async function readLessonProgress(uid, language) {
  const snap = await db().collection(trackCollectionPath(uid, language, 'lessonProgress')).get();
  const out = {};
  snap.docs.forEach((doc) => { out[doc.id] = doc.data() || {}; });
  return out;
}

async function readCurriculumProgress(uid, language) {
  const snap = await db().collection(trackCollectionPath(uid, language, 'curriculumProgress')).get();
  return (snap.docs || []).map((doc) => ({ id: doc.id, ...(doc.data() || {}) }));
}

function explicitChoices(action, recommendations = [], { firstConversation = false } = {}) {
  const primaryHref = action?.primary?.href || action?.href || '#today';
  const primary = {
    ...action,
    href: primaryHref,
    cta: action?.primary || null,
  };
  const seen = new Set([primaryHref]);
  const alternatives = [];
  // Three alternates so the story/café recommendations always survive the
  // cut alongside the policy secondary — the ranking already ordered them.
  const maxAlternatives = 3;
  if (action?.secondary?.href && !seen.has(action.secondary.href)) {
    seen.add(action.secondary.href);
    alternatives.push({
      id: `${action.kind || 'next'}:secondary`,
      kind: action.kind || 'alternative',
      titleKey: action.secondary.labelKey || action.titleKey || 'home.next.orDoSomethingElse',
      titleVars: action.secondary.labelVars || action.titleVars || {},
      labelKey: action.secondary.labelKey || null,
      labelVars: action.secondary.labelVars || {},
      href: action.secondary.href,
      icon: action.secondary.icon || null,
      surface: String(action.secondary.href).match(/^#([^?]+)/)?.[1] || null,
      courseContext: action.secondary.courseContext || action.courseContext || null,
      source: 'policy_secondary',
    });
  }
  // A learner with no conversation yet always sees the two Talk entry points
  // (voice and text) even when a course action owns the primary card.
  if (firstConversation) {
    for (const chip of [
      { id: 'first-talk:voice', kind: 'first-talk', titleKey: 'home.next.speak', labelKey: 'home.next.speak', icon: 'fa-microphone', href: '#talk?mode=voice', surface: 'talk', source: 'first_conversation' },
      { id: 'first-talk:text', kind: 'first-talk', titleKey: 'home.next.type', labelKey: 'home.next.type', icon: 'fa-keyboard', href: '#talk?mode=text', surface: 'talk', source: 'first_conversation' },
    ]) {
      if (seen.has(chip.href)) continue;
      seen.add(chip.href);
      alternatives.push(chip);
    }
  }
  for (const recommendation of recommendations) {
    if (alternatives.length >= maxAlternatives) break;
    const href = recommendation?.href || '';
    if (!href || seen.has(href)) continue;
    seen.add(href);
    alternatives.push({ ...recommendation, source: recommendation.source || 'activity_recommendation' });
  }
  return { primary, alternatives: alternatives.slice(0, maxAlternatives) };
}

function courseContextParams(anchor = {}, base = {}) {
  return new URLSearchParams(courseContextParamsV3(anchor, base));
}

function courseAuthorityAction(courseState, fallback, runtime = {}) {
  const baselineContext = runtimeCourseContext({
    ...runtime,
    courseState,
    source: 'next_action',
  });
  if (!courseState || courseState.status === 'no_plan') {
    return attachActionContext(fallback, baselineContext);
  }
  // First-session suggestion: during the post-onboarding activation window,
  // and for cold accounts with no conversation evidence, the invitation to
  // speak or type with the tutor outranks course authority. The course step
  // stays one tap away as an alternative chip.
  if (fallback?.kind === 'plan-ready' || fallback?.kind === 'first-talk') {
    return attachActionContext(fallback, baselineContext);
  }
  const contextualAction = (action, anchor = {}, source = 'course_roadmap') => (
    attachActionContext(action, runtimeCourseContext({
      ...runtime,
      courseState,
      anchor,
      source,
    }))
  );
  const nextRequirement = courseState.nextRequirement || null;
  const dueReview = courseState.reviewDue?.[0] || null;
  if (dueReview) {
    const reviewAnchor = nextRequirement?.type === 'review'
      ? { ...dueReview, ...nextRequirement }
      : dueReview;
    const params = courseContextParams(reviewAnchor, {
      reason: 'review',
    });
    return contextualAction({
      kind: 'course-review',
      titleKey: 'roadmap.requirementReview',
      titleVars: {},
      subKey: 'course.review_due',
      subVars: {},
      reasonKey: 'course.review_due',
      reasonVars: {},
      href: `#vocab?${params.toString()}`,
      primary: {
        labelKey: 'home.startReview',
        labelVars: {},
        icon: 'fa-brain',
        href: `#vocab?${params.toString()}`,
      },
      secondary: fallback?.primary || null,
      analytics: { kind: 'course-review', topicId: dueReview.topicId },
    }, reviewAnchor);
  }
  const topic = courseState.currentTopic || null;
  const lesson = courseState.currentLesson || null;
  if (fallback?.kind === 'public-practice-return'
    && nextRequirement?.type !== 'band_checkpoint_repair'
    && topic?.status !== 'repair' && nextRequirement?.type !== 'repair') {
    return attachActionContext(fallback, baselineContext);
  }
  if (nextRequirement?.type === 'band_checkpoint'
    || nextRequirement?.type === 'band_checkpoint_repair') {
    const params = new URLSearchParams({
      scenario: 'mixed',
      activity: 'mastery-check',
      scope: 'level',
      level: nextRequirement.level || courseState.level || '',
    });
    const href = `#practice?${params.toString()}`;
    const repair = nextRequirement.type === 'band_checkpoint_repair';
    const checkpointAnchor = {
      level: nextRequirement.level || courseState.level || '',
      source: 'course_roadmap',
    };
    return contextualAction({
      kind: repair ? 'course-band-repair' : 'course-band-checkpoint',
      titleKey: repair ? 'roadmap.requirementBandRepair' : 'roadmap.requirementBandCheckpoint',
      titleVars: { level: courseState.level || '' },
      subKey: repair ? 'course.repair' : 'course.mastery_check',
      subVars: { level: courseState.level || '' },
      reasonKey: nextRequirement.reasonCode,
      reasonVars: { level: courseState.level || '' },
      href,
      primary: {
        labelKey: repair ? 'roadmap.requirementBandRepair' : 'roadmap.requirementBandCheckpoint',
        labelVars: { level: courseState.level || '' },
        icon: 'fa-flag-checkered',
        href,
      },
      secondary: fallback?.primary || null,
      analytics: {
        kind: repair ? 'course-band-repair' : 'course-band-checkpoint',
        level: courseState.level || '',
        skill: nextRequirement.skill || null,
      },
    }, checkpointAnchor);
  }
  if (topic?.status === 'repair' || nextRequirement?.type === 'repair') {
    const repairTopic = courseState.topics?.find((item) => item.topicId === nextRequirement?.topicId)
      || topic;
    const repairSurface = nextRequirement?.surface || repairTopic?.repair?.surface || 'practice';
    const repairAnchor = {
      topicId: nextRequirement?.topicId || repairTopic?.topicId || topic?.topicId || '',
      lessonId: nextRequirement?.lessonId || lesson?.id || '',
      canDoId: nextRequirement?.canDoId || '',
      courseRunId: nextRequirement?.courseRunId || '',
      source: nextRequirement?.source || 'course_roadmap',
    };
    const params = courseContextParams(repairAnchor, { scenario: 'mixed' });
    const href = repairSurface === 'voice'
      ? `#talk?${courseContextParams(repairAnchor, { mode: 'voice' }).toString()}`
      : repairSurface === 'talk'
        ? `#talk?${courseContextParams(repairAnchor, { mode: 'text' }).toString()}`
        : repairSurface === 'vocab'
          ? `#vocab?${courseContextParams(repairAnchor, { reason: 'repair' }).toString()}`
          : repairSurface === 'games'
            ? `#games?${courseContextParams(repairAnchor).toString()}`
          : `#practice?${params.toString()}`;
    return contextualAction({
      kind: 'course-repair',
      titleKey: 'roadmap.requirementRepair',
      titleVars: {},
      subKey: 'course.repair',
      subVars: {},
      reasonKey: 'course.repair',
      reasonVars: {},
      href,
      primary: {
        labelKey: 'home.next.repairCta',
        labelVars: {},
        icon: 'fa-screwdriver-wrench',
        href,
      },
      secondary: fallback?.primary || null,
      analytics: {
        kind: 'course-repair',
        topicId: nextRequirement?.topicId || repairTopic?.topicId || null,
        lessonId: nextRequirement?.lessonId || lesson?.id || null,
        surface: repairSurface,
      },
    }, repairAnchor);
  }
  if (topic?.status === 'mastery_ready') {
    const masteryAnchor = {
      topicId: nextRequirement?.topicId || topic.topicId,
      lessonId: nextRequirement?.lessonId || lesson?.id || '',
      canDoId: nextRequirement?.canDoId || '',
      courseRunId: nextRequirement?.courseRunId || '',
      source: nextRequirement?.source || 'course_roadmap',
    };
    const params = courseContextParams(masteryAnchor, {
      scenario: 'mixed',
      activity: 'mastery-check',
    });
    return contextualAction({
      kind: 'course-mastery',
      titleKey: 'roadmap.requirementMastery',
      titleVars: {},
      subKey: 'course.mastery_check',
      subVars: {},
      reasonKey: 'course.mastery_check',
      reasonVars: {},
      href: `#practice?${params.toString()}`,
      primary: {
        labelKey: 'roadmap.requirementMastery',
        labelVars: {},
        icon: 'fa-clipboard-check',
        href: `#practice?${params.toString()}`,
      },
      secondary: fallback?.primary || null,
      analytics: { kind: 'course-mastery', topicId: topic.topicId },
    }, masteryAnchor);
  }
  const guidedSession = courseState.guidedSession || null;
  const firstStep = guidedSession?.steps?.find((step) => step.status !== 'completed');
  const guidedContext = guidedSession?.courseContext || null;
  if (guidedContext?.lessonId && firstStep?.href) {
    const isResume = Array.isArray(guidedSession.completedStepIds)
      && guidedSession.completedStepIds.length > 0;
    const sessionAnchor = {
      ...guidedContext,
      questStep: firstStep.id,
      source: 'topic_quest',
    };
    // The first A0 learning step opens its authored lesson, with the same
    // quest identifiers. Completed steps keep their existing resume target.
    if (courseState.level === 'A0' && firstStep.id === 'learn') {
      const authoredLesson = runtimeLesson(runtime.plan, guidedContext);
      const beginnerAction = beginnerLessonAction({
        nextLesson: authoredLesson ? { ...authoredLesson, status: lesson?.status,
          unitIndex: lesson?.unitIndex, lessonIndex: lesson?.lessonIndex } : null,
        track: { ...runtime.track, level: 'A0' },
      });
      if (beginnerAction) return contextualAction(beginnerAction, sessionAnchor, 'topic_quest');
    }
    return contextualAction({
      kind: 'course-session',
      titleKey: 'chat.promptCards.nextLesson.title',
      titleVars: {},
      subKey: 'course.next_lesson',
      subVars: {},
      reasonKey: 'course.next_lesson',
      reasonVars: {},
      href: firstStep.href,
      primary: {
        labelKey: isResume ? 'topicQuest.resume' : 'topicQuest.startCta',
        labelVars: {},
        icon: 'fa-route',
        href: firstStep.href,
      },
      secondary: fallback?.primary || null,
      curriculum: guidedContext,
      lessonId: guidedContext.lessonId,
      estimatedMinutes: firstStep.durationMinutes || null,
      analytics: {
        kind: 'course-session',
        topicId: guidedContext.topicId,
        lessonId: guidedContext.lessonId,
        questStep: firstStep.id,
        level: courseState.level,
      },
    }, sessionAnchor, 'topic_quest');
  }
  return attachActionContext(fallback, baselineContext);
}

async function exactCount(query) {
  try {
    if (typeof query?.count === 'function') {
      const aggregate = await query.count().get();
      const count = aggregate?.data?.()?.count;
      if (Number.isFinite(count)) return count;
    }
  } catch {}
  // Older test/emulator SDKs may not expose aggregate queries. Reading the
  // complete filtered query is deliberately slower but remains exact; never
  // infer a learner's due count from an arbitrary limited sample.
  const fallback = await query.get();
  return fallback.docs?.length || 0;
}

async function readVocab(uid, language) {
  const col = db().collection(trackCollectionPath(uid, language, 'vocab'));
  const active = col.where('archived', '==', false);
  const dueQuery = active.where('nextDueAt', '<=', new Date());
  let snap;
  try {
    snap = await active.limit(50).get();
  } catch {
    snap = await col.limit(50).get();
  }
  const now = Date.now();
  const items = snap.docs.map((doc) => ({ id: doc.id, ...doc.data() })).filter((item) => !item.archived);
  const due = await exactCount(dueQuery).catch(() => items.filter((item) => {
    const dueAt = item.nextDueAt?.toMillis?.() || Number(item.nextDueAt || 0);
    return !dueAt || dueAt <= now;
  }).length);
  return { items, due };
}

async function readGameSummary(uid, language) {
  const snap = await db().doc(trackSubdocPath(uid, language, 'games', 'summary')).get();
  const raw = snap.exists ? (snap.data() || {}) : {};
  return {
    runs: Math.max(0, Number(raw.runs || 0) || 0),
    totalScore: Math.max(0, Number(raw.totalScore || 0) || 0),
    bestScores: raw.bestScores && typeof raw.bestScores === 'object' ? raw.bestScores : {},
    modeRuns: raw.modeRuns && typeof raw.modeRuns === 'object' ? raw.modeRuns : {},
    daily: raw.daily && typeof raw.daily === 'object' ? raw.daily : {},
  };
}

async function readLastConversation(uid, language) {
  const snap = await db().collection(trackCollectionPath(uid, language, 'conversations'))
    .orderBy('updatedAt', 'desc')
    .limit(1)
    .get();
  return snap.docs[0] ? { id: snap.docs[0].id, ...snap.docs[0].data() } : null;
}

export default async function handler(req, res) {
  if (req.method === 'OPTIONS') {
    res.statusCode = 204;
    for (const [k, v] of Object.entries(corsHeaders(req))) res.setHeader(k, v);
    return res.end();
  }
  if (req.method !== 'GET') return jsonResponse(res, 405, { error: 'method_not_allowed' }, corsHeaders(req));

  try {
    const user = await requireUser(req);
    const url = new URL(req.url, 'http://x');
    const requestedLanguage = url.searchParams.get('language') || url.searchParams.get('targetLanguage') || undefined;
    // The Today view signals the post-onboarding activation window so the
    // shared policy can promote the "start your first conversation" card.
    const activationRequested = url.searchParams.get('activation') === '1';
    const limit = clampLimit(url.searchParams.get('promptLimit'));
    const recommendationLimit = clampRecommendationLimit(url.searchParams.get('recommendationLimit'));
    const resolved = await ensureLanguageTrack(user.uid, { targetLanguage: requestedLanguage }, {
      level: DEFAULT_LEVEL, targetLanguage: 'en', nativeLanguage: 'es',
    }, { create: false, activate: false });
    const language = resolved.targetLanguage;
    const track = {
      targetLanguage: language,
      nativeLanguage: resolved.nativeLanguage,
      level: resolved.level,
    };

    const [
      summaryRead,
      planRead,
      progress,
      curriculumProgress,
      vocab,
      lastConversation,
      correctness,
      gameSummary,
      activitySummarySnap,
      levelCheckpointSnap,
      tutorTipSnap,
    ] = await Promise.all([
      safe('summary', () => readProgressSummaryForTrack({
        uid: user.uid,
        language,
        profile: resolved.profile,
        allowUnscopedLegacy: !requestedLanguage && !resolved.trackExists,
      }), { summary: null }),
      safe('plan', () => readPlanForTrack({
        uid: user.uid,
        language,
        level: resolved.level,
        profile: resolved.profile,
        allowUnscopedLegacy: !requestedLanguage && !resolved.trackExists,
      }), { plan: null }),
      safe('lessons', () => readLessonProgress(user.uid, language), {}),
      safe('curriculum', () => readCurriculumProgress(user.uid, language), []),
      safe('vocab', () => readVocab(user.uid, language), { items: [], due: 0 }),
      safe('conversation', () => readLastConversation(user.uid, language), null),
      safe('correctness', () => getCorrectnessSummary(user.uid, { language }), null),
      safe('games', () => readGameSummary(user.uid, language), { runs: 0, totalScore: 0, bestScores: {}, modeRuns: {}, daily: {} }),
      safe('activity_summary', () => db().doc(trackSubdocPath(user.uid, language, 'activitySummary', 'current')).get(), null),
      safe('level_checkpoint', () => db().doc(
        trackSubdocPath(user.uid, language, 'levelCheckpoints', resolved.level),
      ).get(), null),
      safe('tutor_tip', () => db().doc(trackSubdocPath(user.uid, language, 'tutorTip', 'current')).get(), null),
    ]);
    // The most recent graded Café next-step, persisted by its completion
    // handler. Seven days of freshness keeps Today's advice current without
    // surfacing advice from a long-abandoned topic.
    const tutorTipRecord = tutorTipSnap?.exists ? (tutorTipSnap.data() || {}) : null;
    const tutorTipUpdatedAtMs = Number(tutorTipRecord?.updatedAtMs) || 0;
    const tutorTip = tutorTipRecord?.text && tutorTipUpdatedAtMs
      && Date.now() - tutorTipUpdatedAtMs < 7 * 24 * 3600 * 1000
      ? {
        text: String(tutorTipRecord.text).slice(0, 300),
        source: String(tutorTipRecord.source || 'cafe').slice(0, 24),
        topic: String(tutorTipRecord.topic || '').slice(0, 120),
      }
      : null;
    const trackSummary = summaryRead?.summary || {};
    const accountSummary = await safe(
      'account_progress',
      () => ensureAccountProgressSummary({
        uid: user.uid,
        language,
        trackSummary,
      }),
      seedAccountProgress({}, trackSummary, { language }),
    );
    const summary = overlayAccountProgress(trackSummary, accountSummary);
    const normalizedPlan = normalizeRuntimePlanV3(applyA0ScaffoldingToPlan(planRead?.plan || null), {
      targetLanguage: language,
      nativeLanguage: resolved.nativeLanguage,
      level: resolved.level,
      track: resolved.track,
    });
    const plan = normalizedPlan.plan;
    const mappedProgress = plan?.schemaVersion >= 4
      ? mapLegacyLessonProgress(progress, plan)
      : { progress, migrations: [] };
    const runtimeProgress = mappedProgress.progress;
    const lessons = flattenLessons(plan, runtimeProgress);
    const nextLesson = lessons.find((lesson) => lesson.status !== 'completed') || null;
    const reflectionSnap = nextLesson?.curriculum?.topicId
      ? await safe('reflection', () => db().doc(trackSubdocPath(user.uid, language, 'curriculumProgress', nextLesson.curriculum.topicId)).get(), null)
      : null;
    const reflection = reflectionSnap?.exists ? reflectionSnap.data()?.reflection || null : null;
    const storedActivitySummary = activitySummarySnap?.exists ? (activitySummarySnap.data() || {}) : null;
    const storedLevelCheckpoint = levelCheckpointSnap?.exists ? (levelCheckpointSnap.data() || {}) : null;
    const levelCheckpoint = storedLevelCheckpoint
      ? {
          ...storedLevelCheckpoint,
          completedAtMs: storedLevelCheckpoint.completedAt?.toMillis?.()
            ?? Number(storedLevelCheckpoint.completedAtMs || 0),
        }
      : null;
    const activitySummary = mapActivitySummaryToV3(storedActivitySummary, plan);
    const activityEvidence = summarizeActivityEvidence(activitySummary);
    const courseState = buildCourseState({
      plan,
      lessonProgress: runtimeProgress,
      curriculumProgress,
      activitySummary,
      levelCheckpoint,
    });
    const recommendationReflection = reflection || (activityEvidence.weakSkills[0]
      ? { value: 'needs_help', skill: activityEvidence.weakSkills[0], source: 'activity_summary' }
      : null);
    const prompts = buildPromptCards({
      language,
      nativeLanguage: resolved.nativeLanguage,
      level: resolved.level,
      summary,
      nextLesson,
      vocab: vocab.items,
      goals: Array.isArray(resolved.track?.goals) ? resolved.track.goals : [],
    }).slice(0, limit);
    const policyAction = chooseNextAction({
      activationPlanReady: activationRequested ? { source: 'client_handoff' } : null,
      progress: summary,
      vocab,
      prompt: prompts[0],
      lastConversation,
      correctness,
      track,
      nextLesson,
    });
    const runtime = {
      track,
      plan,
      courseState,
    };
    const action = courseAuthorityAction(courseState, policyAction, runtime);
    const rawRecommendations = buildActivityRecommendations({
      surface: 'all',
      due: vocab.due,
      totalVocab: vocab.items?.length || 0,
      savedVocabCount: vocab.items?.length || 0,
      correctness,
      nextLesson,
      gameSummary,
      dailyXp: summary.dailyXp,
      dailyGoalXp: summary.dailyGoalXp,
      language,
      nativeLanguage: resolved.nativeLanguage,
      level: resolved.level,
      audioBoost: true,
      reflection: recommendationReflection,
      activitySummary,
      activityEvidence,
    }, { surface: 'all', limit: recommendationLimit });
    const recommendationContext = action?.courseContext || runtimeCourseContext({
      ...runtime,
      source: 'next_action',
    });
    const recommendations = rawRecommendations.map((recommendation) => (
      attachActionContext(recommendation, recommendationContext)
    ));
    const rawGuidedSession = courseState.guidedSession || buildGuidedSession({
      courseState,
      nextLesson,
      level: resolved.level,
      language,
      activitySummary,
    });
    const guidedSession = contextualizeGuidedSession(rawGuidedSession, runtime);
    const responseCourseState = {
      ...courseState,
      guidedSession,
    };
    const { primary, alternatives } = explicitChoices(action, recommendations, {
      firstConversation: !lastConversation,
    });

    return jsonResponse(res, 200, {
      action,
      primary,
      alternatives,
      tutorTip,
      courseContext: action?.courseContext || recommendationContext,
      courseCatalog: normalizedPlan.catalog,
      courseState: responseCourseState,
      guidedSession,
      recommendations,
      track,
      signals: {
        due: vocab.due,
        correctness,
        nextLesson,
        promptId: prompts[0]?.id || null,
        gameSummary,
        reflection,
        activityEvidence,
        progressMigrationCount: mappedProgress.migrations.length,
      },
    }, corsHeaders(req));
  } catch (err) {
    return handleError(err, req, res);
  }
}
