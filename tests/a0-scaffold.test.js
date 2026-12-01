import { describe, it, expect } from 'vitest';
import { getA0LessonScaffold, applyA0ScaffoldingToPlan, a0RevisionReviewRequired, A0_CONTENT_REVISION, A0_TOPIC_ORDER } from '../lib/a0-scaffold.js';
import { buildCurriculumFallbackPlan, attachCurriculumToPlan } from '../lib/curriculum.js';
import { buildCourseState } from '../lib/course-state.js';
import { getCoursePackV3, publicCoursePackV3 } from '../lib/course-v3.js';
import { publicPlan } from '../lib/public-plan.js';
import { auditCourseCatalogV3 } from '../lib/course-v3-audit.js';

describe('supported EN/ES A0 course', () => {
  it.each([['en', 'es'], ['es', 'en']])('teaches concrete %s phrases with %s support in every lesson', (targetLanguage, nativeLanguage) => {
    const plan = buildCurriculumFallbackPlan({ targetLanguage, nativeLanguage, level: 'A0' });
    expect(plan.units.map((unit) => unit.topicId)).toEqual(A0_TOPIC_ORDER);
    for (const lesson of plan.units.flatMap((unit) => unit.lessons)) {
      expect(lesson.estimatedMinutes).toBeGreaterThanOrEqual(3);
      expect(lesson.estimatedMinutes).toBeLessThanOrEqual(5);
      expect(lesson.scaffold.phraseSet.length).toBeLessThanOrEqual(5);
      expect(lesson.scaffold.nativeLanguage).toBe(nativeLanguage);
      expect(lesson.scaffold.steps.map((step) => step.kind)).toEqual(['see', 'choose', 'copy', 'repeat', 'use', 'recall']);
      expect(lesson.exercises.every((exercise) => exercise.answer && (exercise.sourceText || exercise.publicTargetText))).toBe(true);
      const choice = lesson.exercises[0];
      expect(choice.options).toHaveLength(2);
      expect(choice.options).toContain(choice.answer);
      expect(lesson.scaffold.steps[4].substitution.slotOptions).toHaveLength(2);
      expect(lesson.scaffold.steps[5].retrievalTiming).toBe('after_another_task_or_next_session');
      expect(lesson.exercises.map((exercise) => exercise.scaffoldStage).slice(-2)).toEqual(['use', 'recall']);
      expect(lesson.exercises.at(-1)).toMatchObject({ initiallyHideModel: true, answer: lesson.scaffold.currentPhrase.target });
    }
    const learnerPlan = JSON.stringify(publicPlan(plan));
    expect(learnerPlan).not.toMatch(/"(?:answer|acceptedAnswers|assessment)":/);
  });

  it('upgrades stored canonical content without changing lesson IDs or custom material', () => {
    const fresh = buildCurriculumFallbackPlan({ level: 'A0' });
    const old = structuredClone(fresh);
    old.units.reverse();
    const ids = old.units.flatMap((unit) => unit.lessons.map((lesson) => lesson.id)).sort();
    const upgraded = applyA0ScaffoldingToPlan(old);
    expect(upgraded.units.flatMap((unit) => unit.lessons.map((lesson) => lesson.id)).sort()).toEqual(ids);
    expect(attachCurriculumToPlan(upgraded).units.map((unit) => unit.topicId)).toEqual(A0_TOPIC_ORDER);
    const custom = { level: 'A0', targetLanguage: 'en', nativeLanguage: 'es', units: [{ lessons: [{ id: 'my-own-lesson', description: 'My saved task', exercises: [{ answer: 'mine' }] }] }] };
    expect(applyA0ScaffoldingToPlan(custom)).toBe(custom);
  });

  it('keeps old completion and score while offering revised lesson review', () => {
    const plan = buildCurriculumFallbackPlan({ level: 'A0' });
    const lesson = plan.units[0].lessons[0];
    const stored = { id: lesson.id, status: 'completed', score: 0.94, completedAt: 'old-date' };
    const before = structuredClone(stored);
    const state = buildCourseState({ plan, lessonProgress: [stored] });
    expect(state.completedLessons).toBe(1);
    expect(state.topics.find((item) => item.topicId === lesson.topicId)).toMatchObject({ reviewRequired: true, lessons: { completed: 1 } });
    expect(state.reviewDue.some((item) => item.lessonId === lesson.id && item.surface === 'lesson')).toBe(true);
    expect(stored).toEqual(before);
    expect(a0RevisionReviewRequired(lesson, { ...stored, completedContentRevision: A0_CONTENT_REVISION })).toBe(false);
  });

  it.each(['en', 'es'])('gated %s A0 keeps private keys separate and uses taught two-choice answers', (language) => {
    const pack = getCoursePackV3(language, 'A0');
    for (const chapter of pack.chapters) {
      for (const lesson of chapter.lessons) {
        expect(lesson.scaffold.phraseSet.length).toBeLessThanOrEqual(5);
        for (const exercise of lesson.exercises.filter((item) => item.responseType === 'single_choice')) {
          expect(exercise.options).toHaveLength(2);
          expect(exercise.options).toContain(exercise.assessment.answer);
          expect(exercise.publicTargetText).toBe(exercise.assessment.answer);
        }
      }
      // Four short readings per chapter; the deepened A0 texts stay under 30 words.
      expect(chapter.readings.every((item) => item.text.split(/\s+/).length <= 30)).toBe(true);
    }
    expect(JSON.stringify(publicCoursePackV3(pack))).not.toMatch(/"(?:answer|acceptedAnswers|assessment)":/);
  });

  it.each(['en', 'es'])('aligns %s A1/A2 short tasks and assessed models', (language) => {
    // The leak-free prompt shows only the opening frame (first three model
    // words plus an ellipsis); the full model stays in private assessment data.
    const frameOf = (model) => `${model.replace(/[.!?¿¡]/g, '').split(/\s+/).filter(Boolean).slice(0, 3).join(' ')}…`;
    for (const level of ['A1', 'A2']) {
      for (const chapter of getCoursePackV3(language, level).chapters) {
        const model = chapter.productionTask.assessment.modelResponse;
        expect(model.split(/\s+/).length).toBeLessThanOrEqual(level === 'A1' ? 10 : 26);
        expect(chapter.productionTask.speakingPrompt).toContain(frameOf(model));
        expect(chapter.productionTask.speakingPrompt).not.toContain(model);
        expect(chapter.productionTask.assessment.answer).toBe(model);
        expect(chapter.productionTask.assessment.acceptedAnswers).toContain(model);
        expect(chapter.productionTask.assessment.acceptedAnswers.length).toBeGreaterThanOrEqual(2);
        const masteryModel = chapter.masteryCheck.assessment.modelResponse;
        expect(masteryModel).not.toBe(model);
        expect(chapter.masteryCheck.assessment.answer).toBe(masteryModel);
        expect(chapter.masteryCheck.assessment.acceptedAnswers).toContain(masteryModel);
        expect(model).not.toMatch(/I suggest checking|propongo comprobar|we need to|necesitamos/);
      }
    }
  });

  it('keeps Spanish task facts declarative while instructions address usted in every mode', () => {
    const chapter = getCoursePackV3('es', 'B2').chapters.find((item) => item.topicId === 'b2-debate');
    const task = chapter.productionTask;
    expect(task.register).toBe('usted');
    expect(task.speakingPrompt).toMatch(/^Prepare una respuesta oral\./);
    expect(task.writingPrompt).toMatch(/^Prepare una respuesta escrita\./);
    expect(task.interactionPrompt).toMatch(/^Interprete el papel y responda a la otra persona\./);
    for (const prompt of [task.speakingPrompt, task.writingPrompt, task.interactionPrompt]) {
      // The authored task gives concrete evidence to discuss; register changes
      // must not turn those reported facts into commands to the learner.
      expect(prompt).toContain('aumentaron un veinte por ciento las visitas a pie');
      expect(prompt).toContain('tres de cada diez comercios informaron de retrasos en las entregas.');
      expect(prompt).toContain('Faltan puntos de acceso adaptados.');
      expect(prompt).toContain('valore una prueba de centro sin coches');
      expect(prompt).toContain('Defienda una postura, reconozca la objeción comercial y establezca condiciones para continuar.');
      expect(prompt).not.toMatch(/\b(?:Prepara|Interpreta|responde|valora|Defiende|reconoce|establece)\b/);
    }
    expect(chapter.scenario.at(-1)).toBe('el panel matiza sus afirmaciones e identifica contrapartidas');
  });

  it('rejects untaught A0 answer keys and excessive phrase load', () => {
    const broken = structuredClone(getCoursePackV3('en', 'A0'));
    const lesson = broken.chapters[0].lessons[0];
    lesson.scaffold.phraseSet.push({ target: 'An untaught abstraction.', meaning: 'Una abstracción no enseñada.' });
    lesson.exercises[0].assessment.answer = 'An absent answer.';
    const result = auditCourseCatalogV3([broken], { strictRelease: true, releaseTier: 'ai_beta', targetLanguages: ['en'], maxIssues: 2000 });
    expect(result.ok).toBe(false);
    expect(result.issues).toEqual(expect.arrayContaining([
      expect.stringContaining(':a0_phrase_load_exceeded'),
      expect.stringContaining(':a0_answer_not_taught'),
      expect.stringContaining(':a0_invalid_two_choice_answer'),
    ]));
  });
});
