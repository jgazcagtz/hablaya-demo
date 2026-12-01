const DEFAULT_SKILLS = Object.freeze([
  'speaking',
  'listening',
  'reading',
  'writing',
  'grammar',
  'vocab',
]);

function clamp01(value) {
  const number = Number(value);
  if (!Number.isFinite(number)) return 0;
  return Math.max(0, Math.min(1, number));
}

function exposure01(value) {
  const number = Number(value);
  if (!Number.isFinite(number)) return 0;
  return Math.max(0, Math.min(100, number)) / 100;
}

export function normalizeProgressSummary(value = null) {
  if (!value || typeof value !== 'object') return {};
  const summary = value.summary;
  return summary && typeof summary === 'object' ? summary : value;
}

/**
 * Keep evidence-backed mastery and activity exposure on their declared scales.
 * Legacy `skills` values are 0-100 exposure; they must never be rendered as
 * 0-1 mastery.
 */
export function learnerSkillView(value = null, skillIds = DEFAULT_SKILLS) {
  const summary = normalizeProgressSummary(value);
  const profile = summary.skillProfile && typeof summary.skillProfile === 'object'
    ? summary.skillProfile
    : {};
  const mastery = profile.mastery01 && typeof profile.mastery01 === 'object'
    ? profile.mastery01
    : profile.mastery && typeof profile.mastery === 'object'
      ? profile.mastery
      : {};
  const evidenceCounts = profile.evidenceCounts && typeof profile.evidenceCounts === 'object'
    ? profile.evidenceCounts
    : {};
  const hasMasteryEvidence = profile.hasMasteryEvidence === true
    || skillIds.some((skill) => Number(evidenceCounts[skill]) > 0);
  if (hasMasteryEvidence) {
    return {
      metric: 'mastery',
      hasSignal: true,
      values: Object.fromEntries(skillIds.map((skill) => [skill, clamp01(mastery[skill])])),
    };
  }

  const exposure = profile.exposurePct && typeof profile.exposurePct === 'object'
    ? profile.exposurePct
    : summary.skills && typeof summary.skills === 'object'
      ? summary.skills
      : {};
  const hasExposure = skillIds.some((skill) => Number(exposure[skill]) > 0);
  return {
    metric: 'exposure',
    hasSignal: hasExposure,
    values: Object.fromEntries(skillIds.map((skill) => [skill, exposure01(exposure[skill])])),
  };
}

export const __skillProfileTest = { clamp01, exposure01 };
