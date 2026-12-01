// Shared server-side prompt evidence loader. Both GET /api/prompts and
// practice-run creation use this module so a prompt ID always resolves to the
// same learner evidence and canonical curriculum context.

import { db } from './firebase-admin.js';
import { trackCollectionPath, trackSubdocPath } from './languageTracks.js';
import { attachCurriculumToPlan } from './curriculum.js';
import { getCorrectnessSummary } from './correctness.js';
import { buildPromptCards } from './promptCatalog.js';
import { DEFAULT_LEVEL } from './levels.js';
import { readPlanForTrack, readProgressSummaryForTrack } from './learner-state.js';
import { buildCourseState } from './course-state.js';
import { applyA0ScaffoldingToPlan } from './a0-scaffold.js';

// The prompt catalog contains private model instructions and completion goals.
// Only this learner-safe projection may cross GET /api/prompts. Cached clients
// keep working through promptId while the server reconstructs the full mission.
export function publicPromptCard(prompt = {}) {
  const curriculum = prompt.curriculum?.topicId ? {
    topicId: prompt.curriculum.topicId,
    lessonId: prompt.curriculum.lessonId || null,
    skillTargets: Array.isArray(prompt.curriculum.skillTargets) ? prompt.curriculum.skillTargets : [],
    vocabDomains: Array.isArray(prompt.curriculum.vocabDomains) ? prompt.curriculum.vocabDomains : [],
  } : null;
  return {
    id: prompt.id || '',
    category: prompt.category || '',
    skill: prompt.skill || '',
    level: prompt.level || '',
    titleKey: prompt.titleKey || '',
    titleVars: prompt.titleVars || {},
    nativeHintKey: prompt.nativeHintKey || '',
    nativeHintVars: prompt.nativeHintVars || {},
    displayTextKey: prompt.displayTextKey || '',
    displayVars: prompt.displayVars || {},
    targetPhrase: prompt.targetPhrase || '',
    ...(prompt.teaching ? { teaching: prompt.teaching, nativeHint: prompt.nativeHint || '' } : {}),
    topicKey: prompt.topicKey || '',
    topicVars: prompt.topicVars || {},
    recommendedMode: prompt.recommendedMode || 'text',
    voiceMode: prompt.voiceMode || 'free_talk',
    scaffoldLevel: prompt.scaffoldLevel || '',
    completionRule: prompt.completionRule || null,
    reasonCode: prompt.reasonCode || 'activity.reason.scenario',
    reasonVars: prompt.reasonVars || {},
    curriculum,
    launch: prompt.launch || null,
  };
}

export function flattenPromptLessons(plan, progress = {}) {
  const enriched = attachCurriculumToPlan(applyA0ScaffoldingToPlan(plan || {}), { level: plan?.level || DEFAULT_LEVEL });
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
        lessonKind: lesson.lessonKind || lesson.kind || '',
        status: progress[id]?.status || null,
        topicId: lesson.topicId || lesson.curriculum?.topicId || null,
        curriculum: lesson.curriculum || null,
      });
    });
  });
  return list;
}

async function readTrackPlan(uid, language, {
  level = DEFAULT_LEVEL,
  profile = null,
  allowUnscopedLegacy = false,
} = {}) {
  const { plan: source } = await readPlanForTrack({
    uid,
    language,
    level,
    profile,
    allowUnscopedLegacy,
  });
  if (!source) return null;
  return {
    ...source,
    sourceLevel: source.level || null,
  };
}

async function readCollectionMap(uid, language, collection) {
  try {
    const snap = await db().collection(trackCollectionPath(uid, language, collection)).get();
    const out = {};
    snap.docs.forEach((doc) => { out[doc.id] = { id: doc.id, ...(doc.data() || {}) }; });
    return out;
  } catch {
    return {};
  }
}

async function readRecentCollection(uid, language, collection, limit = 16) {
  try {
    const snap = await db().collection(trackCollectionPath(uid, language, collection))
      .orderBy('updatedAt', 'desc')
      .limit(limit)
      .get();
    return snap.docs.map((doc) => ({ id: doc.id, ...(doc.data() || {}) }));
  } catch {
    return [];
  }
}

async function readVocab(uid, language) {
  try {
    const snap = await db().collection(trackCollectionPath(uid, language, 'vocab'))
      .orderBy('firstSeenAt', 'desc')
      .limit(24)
      .get();
    return snap.docs.map((doc) => ({ id: doc.id, ...doc.data() })).filter((item) => !item.archived);
  } catch {
    return [];
  }
}

export async function buildPromptSetForTrack({ uid, resolved, effectiveLevel }) {
  const language = resolved.targetLanguage;
  const [
    summaryRead,
    plan,
    lessonProgress,
    vocab,
    correctness,
    curriculumMap,
    practiceRuns,
    activitySummarySnap,
    levelCheckpointSnap,
  ] = await Promise.all([
    readProgressSummaryForTrack({
      uid,
      language,
      profile: resolved.profile,
      allowUnscopedLegacy: !resolved.trackExists,
    }),
    readTrackPlan(uid, language, {
      level: effectiveLevel,
      profile: resolved.profile,
      allowUnscopedLegacy: !resolved.trackExists,
    }),
    readCollectionMap(uid, language, 'lessonProgress'),
    readVocab(uid, language),
    getCorrectnessSummary(uid, { language }),
    readCollectionMap(uid, language, 'curriculumProgress'),
    readRecentCollection(uid, language, 'practiceRuns', 16),
    db().doc(trackSubdocPath(uid, language, 'activitySummary', 'current')).get().catch(() => null),
    db().doc(trackSubdocPath(uid, language, 'levelCheckpoints', effectiveLevel)).get().catch(() => null),
  ]);
  const activitySummary = activitySummarySnap?.exists ? (activitySummarySnap.data() || {}) : null;
  const storedLevelCheckpoint = levelCheckpointSnap?.exists ? (levelCheckpointSnap.data() || {}) : null;
  const levelCheckpoint = storedLevelCheckpoint
    ? {
        ...storedLevelCheckpoint,
        completedAtMs: storedLevelCheckpoint.completedAt?.toMillis?.()
          ?? Number(storedLevelCheckpoint.completedAtMs || 0),
      }
    : null;
  const courseState = buildCourseState({
    plan,
    lessonProgress,
    curriculumProgress: Object.values(curriculumMap),
    activitySummary,
    levelCheckpoint,
  });
  const summary = { ...(summaryRead.summary || {}), courseState };
  const lessons = flattenPromptLessons(plan, lessonProgress);
  const nextLesson = (!plan?.sourceLevel || plan.sourceLevel === effectiveLevel)
    ? lessons.find((lesson) => lesson.id === courseState.currentLessonId) || null
    : null;
  const goals = Array.isArray(resolved.track?.goals) ? resolved.track.goals : [];
  const prompts = buildPromptCards({
    language,
    nativeLanguage: resolved.nativeLanguage,
    level: effectiveLevel,
    summary,
    nextLesson,
    vocab,
    goals,
    correctness,
    curriculumProgress: Object.values(curriculumMap),
    practiceRuns,
  });
  return {
    summary,
    plan,
    courseState,
    nextLesson,
    prompts,
    evidence: { vocab, correctness, curriculumProgress: Object.values(curriculumMap), practiceRuns },
  };
}

export async function findPromptForTrack({ uid, resolved, effectiveLevel, promptId }) {
  if (!promptId) return null;
  const result = await buildPromptSetForTrack({ uid, resolved, effectiveLevel });
  return result.prompts.find((prompt) => prompt.id === promptId) || null;
}
