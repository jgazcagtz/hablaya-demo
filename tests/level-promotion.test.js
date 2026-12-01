import { beforeEach, describe, expect, it, vi } from 'vitest';
import { buildCurriculumFallbackPlan } from '../lib/curriculum.js';

const mocks = vi.hoisted(() => ({
  docs: new Map(),
}));

function snapshot(path) {
  return mocks.docs.has(path)
    ? { exists: true, data: () => mocks.docs.get(path) }
    : { exists: false, data: () => ({}) };
}

function setStored(path, value, options = {}) {
  const next = options.merge
    ? { ...(mocks.docs.get(path) || {}), ...value }
    : { ...value };
  mocks.docs.set(path, next);
}

vi.mock('firebase-admin/firestore', () => ({
  FieldValue: {
    serverTimestamp: () => 'server-time',
  },
}));

vi.mock('../lib/firebase-admin.js', () => ({
  db: () => ({
    doc: (path) => ({ path }),
    runTransaction: async (fn) => fn({
      get: async (ref) => snapshot(ref.path),
      set: (ref, value, options) => setStored(ref.path, value, options),
    }),
  }),
}));

const {
  promoteCompletedLevel,
  promotedPlanFrom,
} = await import('../lib/level-promotion.js');

const base = 'users/user-1/languageTracks/en';

function seedLevel(level = 'A1') {
  const plan = buildCurriculumFallbackPlan({
    nativeLanguage: 'es',
    targetLanguage: 'en',
    level,
    goals: ['travel'],
    hoursPerWeek: 4,
  });
  mocks.docs.set(`${base}`, {
    targetLanguage: 'en',
    nativeLanguage: 'es',
    cefrLevel: level,
    goals: ['travel'],
    hoursPerWeek: 4,
  });
  mocks.docs.set(`${base}/plan/current`, {
    ...plan,
    dialectChoice: 'neutral',
    goalHints: ['travel conversations'],
    goalsVersion: 2,
  });
  mocks.docs.set(`${base}/levelCheckpoints/${level}`, {
    level,
    passed: true,
    score: 0.86,
    itemCount: 6,
    evidenceVersion: 1,
    attemptId: `checkpoint-${level}`,
  });
  mocks.docs.set('users/user-1', {
    activeTargetLanguage: 'en',
    targetLanguage: 'en',
    cefrLevel: level,
  });
  return plan;
}

beforeEach(() => {
  mocks.docs.clear();
});

describe('CEFR level promotion', () => {
  it('builds the deterministic V3 next-band pack while preserving preferences', () => {
    const currentPlan = seedLevel('A1');
    const promoted = promotedPlanFrom({
      currentPlan: mocks.docs.get(`${base}/plan/current`),
      track: mocks.docs.get(base),
      checkpoint: mocks.docs.get(`${base}/levelCheckpoints/A1`),
      language: 'en',
      toLevel: 'A2',
    });

    expect(promoted).toMatchObject({
      level: 'A2',
      targetLanguage: 'en',
      nativeLanguage: 'es',
      goals: ['travel'],
      hoursPerWeek: 4,
      dialectChoice: 'neutral',
      schemaVersion: 4,
      source: 'course_catalog',
      catalogVersion: 3,
      contentVersion: '3.3.0',
      packId: 'course-v3-en-a2',
      catalogReviewStatus: 'automated_pass',
      catalogPublished: false,
      catalogContractValidated: true,
      externallyCertified: false,
      promotion: {
        fromLevel: 'A1',
        toLevel: 'A2',
        checkpointAttemptId: 'checkpoint-A1',
      },
      curriculumGovernance: { ok: true },
    });
    expect(currentPlan.level).toBe('A1');
    expect(promoted.units).toHaveLength(6);
    expect(promoted.units.every((unit) => unit.lessons.length === 6)).toBe(true);
    expect(promoted.units.flatMap((unit) => unit.lessons).map((lesson) => lesson.lessonKind))
      .toEqual(expect.arrayContaining(['discover', 'vocabulary_form', 'reading', 'listening', 'production', 'mastery']));
    expect(promoted.units.every((unit) => (
      unit.lessons.map((lesson) => [lesson.lessonKind, lesson.exercises.length])
        .every(([lessonKind, exerciseCount]) => exerciseCount === ({
          discover: 10,
          vocabulary_form: 12,
          reading: 10,
          listening: 10,
          production: 9,
          mastery: 12,
        })[lessonKind])
    ))).toBe(true);
    expect(promoted).not.toHaveProperty('provider');
    expect(promoted).not.toHaveProperty('model');
    expect(promoted.weeklySyllabus.minutesPerWeek).toBe(240);
  });

  it('atomically promotes once and makes retries idempotent', async () => {
    seedLevel('A1');
    const first = await promoteCompletedLevel({
      uid: 'user-1',
      language: 'en',
      fromLevel: 'A1',
    });
    const replay = await promoteCompletedLevel({
      uid: 'user-1',
      language: 'en',
      fromLevel: 'A1',
    });

    expect(first).toEqual({
      status: 'promoted',
      promoted: true,
      terminal: false,
      replay: false,
      fromLevel: 'A1',
      toLevel: 'A2',
    });
    expect(replay).toEqual({
      ...first,
      replay: true,
    });
    expect(mocks.docs.get(base)).toMatchObject({
      cefrLevel: 'A2',
      cefrSource: 'course_checkpoint',
    });
    expect(mocks.docs.get(`${base}/plan/current`)).toMatchObject({
      level: 'A2',
      targetLanguage: 'en',
      goals: ['travel'],
    });
    expect(mocks.docs.get(`${base}/planHistory/A1`)).toMatchObject({
      level: 'A1',
      archivedForPromotionTo: 'A2',
    });
    expect(mocks.docs.get(`${base}/levelCheckpoints/A1`)).toMatchObject({
      promotionStatus: 'completed',
      promotedTo: 'A2',
    });
    expect(mocks.docs.get('users/user-1')).toMatchObject({
      cefrLevel: 'A2',
      cefrSource: 'course_checkpoint',
    });
    expect(mocks.docs.get('users/user-1/plan/current')).toMatchObject({
      level: 'A2',
    });
  });

  it('marks C2 terminal without changing or replacing the active C2 plan', async () => {
    seedLevel('C2');
    const before = mocks.docs.get(`${base}/plan/current`);
    const first = await promoteCompletedLevel({
      uid: 'user-1',
      language: 'en',
      fromLevel: 'C2',
    });
    const replay = await promoteCompletedLevel({
      uid: 'user-1',
      language: 'en',
      fromLevel: 'C2',
    });

    expect(first).toEqual({
      status: 'terminal',
      promoted: false,
      terminal: true,
      replay: false,
      fromLevel: 'C2',
      toLevel: null,
    });
    expect(replay).toEqual({ ...first, replay: true });
    expect(mocks.docs.get(base).cefrLevel).toBe('C2');
    expect(mocks.docs.get(`${base}/plan/current`)).toBe(before);
    expect(mocks.docs.get(`${base}/levelCheckpoints/C2`)).toMatchObject({
      terminal: true,
      promotionStatus: 'terminal',
    });
  });

  it('does not overwrite the compatibility mirror when another language is active', async () => {
    seedLevel('A1');
    mocks.docs.set('users/user-1', {
      activeTargetLanguage: 'pt',
      targetLanguage: 'pt',
      cefrLevel: 'B1',
    });
    mocks.docs.set('users/user-1/plan/current', {
      targetLanguage: 'pt',
      level: 'B1',
      marker: 'keep-active-portuguese',
    });

    await promoteCompletedLevel({
      uid: 'user-1',
      language: 'en',
      fromLevel: 'A1',
    });

    expect(mocks.docs.get(base).cefrLevel).toBe('A2');
    expect(mocks.docs.get(`${base}/plan/current`).level).toBe('A2');
    expect(mocks.docs.get('users/user-1')).toMatchObject({
      activeTargetLanguage: 'pt',
      cefrLevel: 'B1',
    });
    expect(mocks.docs.get('users/user-1/plan/current')).toEqual({
      targetLanguage: 'pt',
      level: 'B1',
      marker: 'keep-active-portuguese',
    });
  });

  it('allows a later evidence-backed re-promotion after an explicit level reset', async () => {
    seedLevel('A1');
    await promoteCompletedLevel({
      uid: 'user-1',
      language: 'en',
      fromLevel: 'A1',
    });

    const resetPlan = buildCurriculumFallbackPlan({
      nativeLanguage: 'es',
      targetLanguage: 'en',
      level: 'A1',
      goals: ['travel'],
      hoursPerWeek: 4,
    });
    mocks.docs.set(base, {
      ...mocks.docs.get(base),
      cefrLevel: 'A1',
      cefrSource: 'placement',
    });
    mocks.docs.set(`${base}/plan/current`, resetPlan);
    mocks.docs.set(`${base}/levelCheckpoints/A1`, {
      level: 'A1',
      passed: true,
      score: 0.91,
      itemCount: 6,
      evidenceVersion: 1,
      attemptId: 'checkpoint-A1-retake',
    });
    mocks.docs.set('users/user-1', {
      activeTargetLanguage: 'en',
      targetLanguage: 'en',
      cefrLevel: 'A1',
    });

    const second = await promoteCompletedLevel({
      uid: 'user-1',
      language: 'en',
      fromLevel: 'A1',
    });

    expect(second).toMatchObject({
      status: 'promoted',
      replay: false,
      fromLevel: 'A1',
      toLevel: 'A2',
    });
    expect(mocks.docs.get(`${base}/levelPromotions/A1`)).toMatchObject({
      checkpointAttemptId: 'checkpoint-A1-retake',
      checkpointScore: 0.91,
    });
  });

  it('rejects promotion without canonical checkpoint evidence', async () => {
    seedLevel('A1');
    mocks.docs.set(`${base}/levelCheckpoints/A1`, {
      level: 'A1',
      passed: true,
      score: 0.9,
      itemCount: 3,
      evidenceVersion: 1,
    });

    await expect(promoteCompletedLevel({
      uid: 'user-1',
      language: 'en',
      fromLevel: 'A1',
    })).rejects.toMatchObject({
      message: 'level_checkpoint_not_passed',
      status: 409,
    });
    expect(mocks.docs.get(base).cefrLevel).toBe('A1');
  });
});
