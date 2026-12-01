import { describe, expect, it } from 'vitest';

import {
  ACTIVITY_BINDINGS,
  CURRICULUM_SKILLS,
  CURRICULUM_TOPICS,
  CURRICULUM_VERSION,
  attachCurriculumToPlan,
  buildCurriculumFallbackPlan,
  topicById,
  topicsForLevel,
  validateCurriculumPlan,
} from '../lib/curriculum.js';
import { HABLAYA_LEVELS } from '../lib/levels.js';

describe('curriculum spine', () => {
  it('covers A0-C2 with stable unique topic ids and required teaching metadata', () => {
    const ids = new Set();
    for (const level of HABLAYA_LEVELS) {
      const topics = topicsForLevel(level);
      expect(topics.length).toBeGreaterThanOrEqual(6);
      for (const topic of topics) {
        expect(topic.topicId).toMatch(new RegExp(`^${level.toLowerCase()}-`));
        expect(ids.has(topic.topicId)).toBe(false);
        ids.add(topic.topicId);
        expect(topic.canDo.length).toBeGreaterThan(0);
        expect(topic.skillTargets.every((skill) => CURRICULUM_SKILLS.includes(skill))).toBe(true);
        expect(topic.activityBindings.every((binding) => ACTIVITY_BINDINGS.includes(binding))).toBe(true);
        for (const [missionKey, required] of Object.entries(topic.missionRequirements)) {
          if (required <= 0) continue;
          const binding = missionKey === 'masteryCheck' ? 'mastery_check' : missionKey;
          expect(topic.activityBindings, `${topic.topicId}:${missionKey}`).toContain(binding);
        }
        expect(topic.activityBindings).toContain('spaced_review');
        expect(topic.grammarFocus.length).toBeGreaterThan(0);
        expect(topic.vocabDomains.length).toBeGreaterThan(0);
        expect(topic.missionRequirements.masteryCheck).toBeGreaterThanOrEqual(1);
        expect(topic.masteryCriteria.unlockScore).toBe(75);
      }
    }
  });

  it('uses valid prerequisites and attaches lesson-level metadata to legacy plans', () => {
    for (const topic of CURRICULUM_TOPICS) {
      for (const prerequisite of topic.prerequisites) {
        expect(topicById(prerequisite)).toBeTruthy();
      }
    }

    const plan = attachCurriculumToPlan({
      level: 'A2',
      units: [{
        title: 'Unit',
        lessons: [{
          id: 'l1',
          title: 'Lesson',
          type: 'conversation',
          description: 'Practice.',
          exercises: [],
        }],
      }],
    });

    expect(plan.curriculumVersion).toBe(CURRICULUM_VERSION);
    expect(plan.units[0].lessons[0].topicId).toMatch(/^a2-/);
    expect(plan.units[0].lessons[0].curriculum.canDo.length).toBeGreaterThan(0);
    expect(plan.units[0].lessons[0].skillTargets).toContain('speaking');
  });

  it('makes pronunciation explicit in two topics at every post-A0 level', () => {
    for (const level of HABLAYA_LEVELS.slice(1)) {
      const pronunciationTopics = topicsForLevel(level).filter((topic) => topic.skillTargets.includes('pronunciation'));
      expect(pronunciationTopics.length, level).toBeGreaterThanOrEqual(2);
    }
    const a0Coverage = new Set(topicsForLevel('A0').flatMap((topic) => topic.skillTargets));
    for (const skill of ['listening', 'speaking', 'pronunciation', 'reading', 'vocab']) expect(a0Coverage).toContain(skill);
    const c2Coverage = new Set(topicsForLevel('C2').flatMap((topic) => topic.skillTargets));
    expect(c2Coverage.has('grammar')).toBe(true);
    expect(c2Coverage.has('pronunciation')).toBe(true);
  });

  it('flags obvious governance issues after canonical attachment', () => {
    const validation = validateCurriculumPlan({
      level: 'B1',
      units: [{
        title: 'Generic unit',
        lessons: [{
          id: 'l1',
          title: 'Generic practice',
          type: 'conversation',
          description: 'Random practice on various topics.',
          exercises: [],
        }],
      }],
    });

    expect(validation.ok).toBe(false);
    expect(validation.issues).toContain('too_few_lessons');
    expect(validation.issues.some((issue) => issue.endsWith('_generic_content'))).toBe(true);
  });

  it('builds a complete fallback course track from the canonical topics', () => {
    const plan = buildCurriculumFallbackPlan({
      nativeLanguage: 'es',
      targetLanguage: 'en',
      level: 'A0',
      goals: ['travel'],
      hoursPerWeek: 3,
    });
    const lessons = plan.units.flatMap((unit) => unit.lessons);
    const validation = validateCurriculumPlan(plan);

    expect(plan.title).toContain('A0');
    expect(plan.summary).toContain('revision espaciada');
    expect(plan.units).toHaveLength(6);
    expect(lessons).toHaveLength(24);
    expect(plan.units.every((unit) => unit.lessons.length >= 4 && unit.lessons.length <= 6)).toBe(true);
    expect(lessons.every((lesson) => lesson.exercises.length === 5)).toBe(true);
    expect(lessons[0].topicId).toBe('a0-greetings');
    expect(lessons[0].canDo.length).toBeGreaterThan(0);
    expect(lessons[0].missionRequirements.masteryCheck).toBeGreaterThanOrEqual(1);
    expect(validation.ok).toBe(true);
  });

  it('accepts the V3.2 activity ceilings while retaining legacy plan bounds', () => {
    const plan = buildCurriculumFallbackPlan({
      nativeLanguage: 'es',
      targetLanguage: 'en',
      level: 'A0',
      goals: ['travel'],
      hoursPerWeek: 3,
    });
    const lessonKinds = [
      ['discover', 10],
      ['vocabulary_form', 12],
      ['reading', 10],
      ['listening', 10],
      ['production', 9],
      ['mastery', 12],
    ];
    const lessons = plan.units.flatMap((unit) => unit.lessons);

    lessonKinds.forEach(([lessonKind, count], index) => {
      lessons[index].lessonKind = lessonKind;
      lessons[index].exercises = Array.from({ length: count }, (_, exerciseIndex) => ({
        type: 'choice',
        prompt: `${lessonKind} ${exerciseIndex + 1}`,
      }));
    });

    expect(validateCurriculumPlan(plan)).toMatchObject({ ok: true, issues: [] });

    lessons[1].exercises.push(
      { type: 'choice', prompt: 'Over the reviewed ceiling 1' },
      { type: 'choice', prompt: 'Over the reviewed ceiling 2' },
    );
    expect(validateCurriculumPlan(plan).issues).toContain('u0l1_invalid_exercise_count');

    delete lessons[1].lessonKind;
    lessons[1].exercises = lessons[1].exercises.slice(0, 4);
    expect(validateCurriculumPlan(plan)).toMatchObject({ ok: true, issues: [] });
    delete lessons[1].contentRevision;
    delete lessons[1].scaffold;
    lessons[1].exercises.push({ type: 'choice', prompt: 'Legacy plans still have four checks' });
    expect(validateCurriculumPlan(plan).issues).toContain('u0l1_invalid_exercise_count');
  });
});
