import { coursePackToPlan, getCoursePackV3 } from './course-v3.js';
import { normalizeLevel } from './levels.js';

function sameTrack(plan, language, level) {
  if (!plan || typeof plan !== 'object') return false;
  return String(plan.targetLanguage || plan.language || '').toLowerCase() === String(language || '').toLowerCase()
    && normalizeLevel(plan.level) === normalizeLevel(level);
}

function lessonRows(plan) {
  const rows = [];
  (Array.isArray(plan?.units) ? plan.units : []).forEach((unit, unitIndex) => {
    (Array.isArray(unit?.lessons) ? unit.lessons : []).forEach((lesson, lessonIndex) => {
      rows.push({ unitIndex, lessonIndex, lesson });
    });
  });
  return rows;
}

/**
 * V2 plans used model-generated lesson ids. Keep them as progress aliases
 * while making the catalog content id authoritative. This lets a learner
 * retain completed work without allowing an old id to select arbitrary V3
 * content.
 */
export function attachLegacyLessonAliases(v3Plan, legacyPlan) {
  if (!v3Plan || !sameTrack(legacyPlan, v3Plan.targetLanguage, v3Plan.level)) return v3Plan;
  const legacyByPosition = new Map(lessonRows(legacyPlan).map((row) => [
    `${row.unitIndex}:${row.lessonIndex}`,
    row.lesson,
  ]));
  return {
    ...v3Plan,
    units: v3Plan.units.map((unit, unitIndex) => ({
      ...unit,
      lessons: unit.lessons.map((lesson, lessonIndex) => {
        const legacy = legacyByPosition.get(`${unitIndex}:${lessonIndex}`);
        const legacyId = String(legacy?.id || '').trim();
        return legacyId && legacyId !== lesson.id
          ? { ...lesson, legacyLessonId: legacyId, progressAliases: [legacyId] }
          : lesson;
      }),
    })),
  };
}

export function projectCoursePlanV3({
  existingPlan = null,
  targetLanguage,
  nativeLanguage,
  level,
  hoursPerWeek = 5,
  goals = [],
  includePrivate = false,
  localize,
  metadata = {},
} = {}) {
  const pack = getCoursePackV3(targetLanguage, level);
  if (!pack) throw Object.assign(new Error('course_pack_not_found'), { status: 404 });
  const projected = coursePackToPlan(pack, {
    nativeLanguage,
    hoursPerWeek,
    goals,
    includePrivate,
    localize,
  });
  return attachLegacyLessonAliases({
    ...projected,
    schemaVersion: 4,
    courseStateVersion: 2,
    ...metadata,
  }, existingPlan);
}

export function resolveProgressId(lesson = {}) {
  return String(lesson.id || lesson.contentId || '').trim();
}

export function progressAliasesForLesson(lesson = {}) {
  return [...new Set([
    resolveProgressId(lesson),
    String(lesson.legacyLessonId || '').trim(),
    ...(Array.isArray(lesson.progressAliases) ? lesson.progressAliases : []),
  ].filter(Boolean))];
}

/**
 * Mirrors legacy progress rows onto stable V3 ids in memory. No source row is
 * deleted and callers may persist the returned migrations opportunistically.
 */
export function mapLegacyLessonProgress(progress = {}, v3Plan = null) {
  const source = progress instanceof Map
    ? Object.fromEntries(progress)
    : Array.isArray(progress)
      ? Object.fromEntries(progress.map((row) => [row?.lessonId || row?.id, row]).filter(([id]) => id))
      : { ...(progress || {}) };
  const mapped = { ...source };
  const migrations = [];
  for (const { lesson } of lessonRows(v3Plan)) {
    const stableId = resolveProgressId(lesson);
    if (!stableId || mapped[stableId]) continue;
    const legacyId = progressAliasesForLesson(lesson).find((id) => id !== stableId && source[id]);
    if (!legacyId) continue;
    const legacy = source[legacyId] || {};
    mapped[stableId] = {
      ...legacy,
      id: stableId,
      lessonId: stableId,
      migratedFromLessonId: legacyId,
      contentId: lesson.contentId || stableId,
      contentVersion: lesson.contentVersion || v3Plan?.contentVersion || null,
    };
    migrations.push({ from: legacyId, to: stableId, row: mapped[stableId] });
  }
  return { progress: mapped, migrations };
}

export function findCourseLessonV3(plan, lessonId) {
  const requested = String(lessonId || '').trim();
  if (!requested) return null;
  for (const { unitIndex, lessonIndex, lesson } of lessonRows(plan)) {
    if (!progressAliasesForLesson(lesson).includes(requested) && lesson.contentId !== requested) continue;
    const unit = plan.units[unitIndex] || {};
    return {
      ...lesson,
      id: lesson.id,
      requestedLessonId: requested,
      unitIndex,
      lessonIndex,
      unitTitle: unit.title || `Unit ${unitIndex + 1}`,
    };
  }
  return null;
}
