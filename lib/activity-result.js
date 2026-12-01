function clamp01(value) {
  const numeric = Number(value);
  if (!Number.isFinite(numeric)) return 0;
  const normalized = numeric > 1 ? numeric / 100 : numeric;
  return Math.max(0, Math.min(1, normalized));
}

function cleanId(value, max = 160) {
  const result = String(value || '').trim();
  return result ? result.slice(0, max) : null;
}

/**
 * Additive, shared completion envelope for learner activities.
 *
 * Existing top-level response fields remain intact for compatibility. New
 * clients can consume this stable envelope across lessons, games, practice,
 * vocabulary, stories, roleplay, and pronunciation.
 */
export function buildActivityCompletionResult({
  activityId,
  attemptId = null,
  score = 0,
  saved = true,
  replay = false,
  progress = null,
  skill = null,
  topicId = null,
  lessonId = null,
  canDoId = null,
  courseRunId = null,
  source = null,
  questStep = null,
  nextAction = null,
} = {}) {
  const canonicalScore01 = clamp01(score);
  const persisted = saved === true;
  const recommendationKind = canonicalScore01 < 0.7 ? 'repair' : 'extension';
  const recommendation = recommendationKind === 'repair'
    ? {
        kind: 'repair',
        label: 'Repair weak points',
        href: '#practice?scenario=mixed&activity=mistake-remix&source=completion',
      }
    : {
        kind: 'extension',
        label: 'Continue your course',
        href: '#learn',
      };

  return {
    schemaVersion: 1,
    activityId: cleanId(activityId, 80),
    attemptId: cleanId(attemptId),
    saved: persisted,
    savedStatus: persisted ? 'saved' : 'not_saved',
    replay: replay === true,
    canonicalScore01,
    xpDelta: Math.max(0, Number(progress?.xpDelta) || 0),
    skillEvidence: skill ? {
      skill: cleanId(skill, 40),
      score01: canonicalScore01,
      recorded: persisted,
    } : null,
    curriculumDelta: topicId ? {
      topicId: cleanId(topicId, 120),
      lessonId: cleanId(lessonId, 120),
      canDoId: cleanId(canDoId, 120),
      courseRunId: cleanId(courseRunId),
      source: cleanId(source, 40),
      questStep: cleanId(questStep, 40),
      evidenceRecorded: persisted,
      mastery01Delta: null,
    } : null,
    recommendation,
    nextCourseAction: nextAction && typeof nextAction === 'object'
      ? nextAction
      : {
          kind: 'course',
          label: 'Continue your course',
          href: '#learn',
        },
  };
}

export const __activityResultTest = {
  clamp01,
};
