import { describe, expect, it } from 'vitest';
import { ADVANCED_ENGLISH_MODELS } from '../content/course-v3/advanced-english-models.js';
import { ADVANCED_SPANISH_MODELS } from '../content/course-v3/advanced-spanish-models.js';
import { topicsForLevel } from '../lib/curriculum.js';
import { getCoursePackV3, publicCoursePackV3 } from '../lib/course-v3.js';
import { auditCourseCatalogV3 } from '../lib/course-v3-audit.js';
import { publicActivityItem } from '../lib/activity-attempts.js';

const levels = ['B1', 'B2', 'C1', 'C2'];
const topicIds = levels.flatMap((level) => topicsForLevel(level).map((topic) => topic.topicId));
const genericTaskDescription = /I suggest checking the detail with|propongo comprobar el dato con|Before deciding at|Antes de decidir en|two adults making a practical decision|dos personas adultas que deben tomar una decisión práctica/iu;
const countWords = (value) => String(value).trim().split(/\s+/u).length;
const textValues = (value) => typeof value === 'string' ? [value] : value && typeof value === 'object' ? Object.values(value).flatMap(textValues) : [];

describe('topical B1–C2 productive responses', () => {
  it.each([['en', ADVANCED_ENGLISH_MODELS], ['es', ADVANCED_SPANISH_MODELS]])('covers all 24 %s topics with distinct, bounded responses and self-contained tasks', (language, models) => {
    expect(Object.keys(models).sort()).toEqual([...topicIds].sort());
    const allResponses = [];
    const designBounds = { B1: [35, 80], B2: [55, 110], C1: [75, 145], C2: [90, 160] };
    for (const [topicId, row] of Object.entries(models)) {
      const [min, max] = designBounds[topicId.slice(0, 2).toUpperCase()];
      for (const kind of ['production', 'mastery']) {
        const model = row[kind];
        const task = row[`${kind}Prompt`];
        expect(countWords(model), `${language}:${topicId}:${kind}`).toBeGreaterThanOrEqual(min);
        expect(countWords(model), `${language}:${topicId}:${kind}`).toBeLessThanOrEqual(max);
        expect(countWords(task)).toBeGreaterThanOrEqual(20);
        expect(task.length).toBeLessThanOrEqual(500);
        expect(model.length).toBeLessThanOrEqual(1200);
        expect(model).not.toMatch(genericTaskDescription);
        expect(task).not.toMatch(/\b(?:research online|find sources|investiga en internet|busque fuentes)\b/iu);
        allResponses.push(model);
      }
      expect(row.production).not.toBe(row.mastery);
      expect(row.productionPrompt).not.toBe(row.masteryPrompt);
    }
    expect(new Set(allResponses).size).toBe(48);
  });

  it.each([['en', ADVANCED_ENGLISH_MODELS], ['es', ADVANCED_SPANISH_MODELS]])('materializes %s response examples consistently without exposing private models', (language, models) => {
    let chaptersChecked = 0;
    let exercisesChecked = 0;
    for (const level of levels) {
      const pack = getCoursePackV3(language, level);
      const learnerPack = publicCoursePackV3(pack);
      for (const [index, chapter] of pack.chapters.entries()) {
        const row = models[chapter.topicId];
        const publicChapter = learnerPack.chapters[index];
        expect(chapter.productionTask.assessment).toMatchObject({ answer: row.production, modelResponse: row.production });
        expect(chapter.masteryCheck.assessment).toMatchObject({ answer: row.mastery, modelResponse: row.mastery });
        expect(chapter.productionTask.speakingPrompt).not.toMatch(genericTaskDescription);
        const learnerJson = JSON.stringify(publicChapter);
        expect(learnerJson).not.toMatch(/"(?:answer|assessment|acceptedAnswers|modelResponse)":/u);
        expect(textValues(publicChapter)).not.toContain(row.production);
        expect(textValues(publicChapter)).not.toContain(row.mastery);
        for (const kind of ['production', 'mastery']) {
          const lesson = chapter.lessons.find((item) => item.kind === kind);
          const model = row[kind];
          const scenario = row[`${kind}Prompt`];
          // Only the productive response formats are rewritten with the
          // authored model; constructive builders (word_bank, sequence, ...)
          // keep their own generated answers.
          for (const exercise of lesson.exercises.filter((item) => (
            ['speaking', 'interaction', 'writing'].includes(item.skill)
            && ['audio_recording', 'short_text', 'long_text'].includes(item.responseType)
          ))) {
            expect(exercise.assessment).toMatchObject({ answer: model, acceptedAnswers: [model], modelResponse: model });
            expect(exercise.sourceText).toBe(scenario);
            expect(exercise.prompt.length).toBeLessThanOrEqual(240);
            expect(publicActivityItem(exercise).sourceText).toBe(scenario);
            expect(exercise.hintSteps[2]).toContain(model);
            expect(exercise.hintSteps.slice(0, 2).join(' ')).not.toContain(model);
            expect(exercise.publicTargetText || '').toBe('');
            if (['speaking', 'interaction'].includes(exercise.skill)) expect(exercise.responseType).toBe('audio_recording');
            exercisesChecked += 1;
          }
        }
        chaptersChecked += 1;
      }
    }
    expect(chaptersChecked).toBe(24);
    expect(exercisesChecked).toBeGreaterThanOrEqual(96);
  });

  it('models the communicative distinction instead of only naming the skill', () => {
    expect(ADVANCED_ENGLISH_MODELS['b1-narratives'].production).toMatch(/At first.*Afterwards.*next meeting/su);
    expect(ADVANCED_ENGLISH_MODELS['b2-debate'].production).toMatch(/provided.*but.*second trial/su);
    expect(ADVANCED_ENGLISH_MODELS['c1-implicit-meaning'].production).toContain('I do not want to assume');
    expect(ADVANCED_ENGLISH_MODELS['c2-expert-improvisation'].production).toContain('my earlier statement was too broad');
    expect(ADVANCED_SPANISH_MODELS['c2-native-like-nuance'].production).toContain('sin atribuirle un motivo');
    expect(ADVANCED_SPANISH_MODELS['c2-specialized-domains'].production).toContain('no permiten concluir');
    expect(getCoursePackV3('en', 'B1').chapters[0].productionTask.assessment.rubric).toContain('connected sentences');
    expect(getCoursePackV3('es', 'C2').chapters[0].productionTask.assessment.rubric).toContain('distinciones semánticas precisas');
  });

  it('rejects a return to a generic advanced task-description model', () => {
    const broken = structuredClone(getCoursePackV3('en', 'C1'));
    broken.chapters[0].productionTask.assessment.modelResponse = 'I suggest checking the detail with two adults making a practical decision and confirming the next step.';
    const result = auditCourseCatalogV3([broken], { strictRelease: true, releaseTier: 'ai_beta', targetLanguages: ['en'], maxIssues: 2000 });
    expect(result.issues).toEqual(expect.arrayContaining([expect.stringContaining(':generic_productive_model')]));
  });
});
