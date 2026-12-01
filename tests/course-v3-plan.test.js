import { describe, expect, it } from 'vitest';

import {
  findCourseLessonV3,
  mapLegacyLessonProgress,
  projectCoursePlanV3,
} from '../lib/course-v3-plan.js';

describe('Course V3 plan compatibility', () => {
  it('keeps assessment metadata server-only by default', () => {
    const plan = projectCoursePlanV3({
      targetLanguage: 'es',
      nativeLanguage: 'en',
      level: 'A0',
    });
    const json = JSON.stringify(plan);
    expect(json).not.toMatch(/"assessment"\s*:/);
    expect(json).not.toMatch(/"answer"\s*:/);
    expect(json).not.toMatch(/"answerKey"\s*:/);
    expect(json).not.toMatch(/"rubricKey"\s*:/);
    expect(json).not.toMatch(/"modelResponseKey"\s*:/);
    expect(json).not.toMatch(/"misconceptionFeedbackKey"\s*:/);
    expect(plan.units[0].lessons[0].exercises[0].assessmentRef).toBeTruthy();
  });

  it('keeps stable content ids while retaining legacy progress aliases', () => {
    const existingPlan = {
      targetLanguage: 'es',
      nativeLanguage: 'en',
      level: 'A0',
      units: Array.from({ length: 6 }, (_, unitIndex) => ({
        lessons: Array.from({ length: 4 }, (_, lessonIndex) => ({
          id: `legacy-u${unitIndex + 1}-l${lessonIndex + 1}`,
        })),
      })),
    };
    const plan = projectCoursePlanV3({
      existingPlan,
      targetLanguage: 'es',
      nativeLanguage: 'en',
      level: 'A0',
    });
    const first = plan.units[0].lessons[0];
    expect(first.id).toMatch(/^es-a0-/);
    expect(first.legacyLessonId).toBe('legacy-u1-l1');
    expect(findCourseLessonV3(plan, 'legacy-u1-l1')?.contentId).toBe(first.contentId);
  });

  it('maps completed legacy progress without deleting the source row', () => {
    const plan = projectCoursePlanV3({
      existingPlan: {
        targetLanguage: 'ja',
        nativeLanguage: 'en',
        level: 'A1',
        units: [{ lessons: [{ id: 'legacy-lesson' }] }],
      },
      targetLanguage: 'ja',
      nativeLanguage: 'en',
      level: 'A1',
    });
    const stableId = plan.units[0].lessons[0].id;
    const result = mapLegacyLessonProgress({
      'legacy-lesson': { status: 'completed', score: 0.9 },
    }, plan);
    expect(result.progress['legacy-lesson'].status).toBe('completed');
    expect(result.progress[stableId]).toMatchObject({
      status: 'completed',
      score: 0.9,
      migratedFromLessonId: 'legacy-lesson',
    });
    expect(result.migrations).toHaveLength(1);
  });
});
