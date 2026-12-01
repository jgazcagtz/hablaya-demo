import { describe, expect, it } from 'vitest';

import {
  COURSE_V3_EXPECTED_COUNTS,
  COURSE_V3_LESSON_KINDS,
  COURSE_V3_LEXICAL_MINIMUMS,
} from '../content/course-v3/catalog-blueprints.js';
import {
  COURSE_LANGUAGE_PROFILES,
  courseLanguageFocus,
  courseLanguageProfile,
  validateCourseLanguageProfiles,
} from '../lib/course-language-profiles.js';
import {
  buildCourseCatalogV3,
  buildCoursePackV3,
  buildLocaleOverlaysV3,
  coursePackToPlan,
  privateAssessmentBundleV3,
  publicCoursePackV3,
  splitCoursePackV3,
} from '../lib/course-v3.js';
import { auditCourseCatalogV3, courseCatalogSummaryV3 } from '../lib/course-v3-audit.js';
import { topicsForLevel, validateCurriculumPlan } from '../lib/curriculum.js';
import { ALLOWED_LANGS } from '../lib/languages.js';
import { HABLAYA_LEVELS } from '../lib/levels.js';

describe('Course & Library V3 catalog', () => {
  it('defines a validated specialist profile for every supported language', () => {
    expect(Object.keys(COURSE_LANGUAGE_PROFILES)).toEqual(ALLOWED_LANGS);
    expect(validateCourseLanguageProfiles()).toEqual({ ok: true, issues: [] });

    expect(courseLanguageProfile('ar')).toMatchObject({
      rtl: true,
      defaultDialect: 'msa',
      transliterationPolicy: 'A0_optional_then_fade',
    });
    expect(courseLanguageProfile('ja').scripts.map((script) => script.id)).toEqual([
      'hiragana',
      'katakana',
      'kanji',
    ]);
    expect(courseLanguageProfile('zh').pronunciationScoring).toMatchObject({
      mode: 'segmental_only',
      canAwardMastery: false,
    });
    expect(courseLanguageProfile('zh').pronunciationScoring.excludedEvidence).toContain('tone contour');
    expect(courseLanguageFocus('de', 'B2')).toMatchObject({
      language: 'de',
      level: 'B2',
      scripts: ['latin'],
    });
  });

  it('builds the exact 16-language A0-C2 deterministic catalog', () => {
    const catalog = buildCourseCatalogV3();
    const overlays = buildLocaleOverlaysV3();
    expect(courseCatalogSummaryV3(catalog, overlays)).toMatchObject(COURSE_V3_EXPECTED_COUNTS);

    for (const pack of catalog) {
      expect(pack.schema).toBe('CoursePackV3');
      expect(pack.review.status).toBe('automated_pass');
      expect(pack.review.linguistReviewedBy).toBeNull();
      expect(pack.externallyCertified).toBe(false);
      expect(pack.chapters.map((chapter) => chapter.topicId)).toEqual(
        topicsForLevel(pack.level).map((topic) => topic.topicId),
      );
      expect(pack.chapters).toHaveLength(6);

      for (const chapter of pack.chapters) {
        expect(chapter.lessons.map((lesson) => lesson.kind)).toEqual(COURSE_V3_LESSON_KINDS);
        expect(chapter.vocabulary.length).toBeGreaterThanOrEqual(COURSE_V3_LEXICAL_MINIMUMS[pack.level]);
        const assetCount = ['A0', 'A1', 'A2'].includes(pack.level) ? 4 : 2;
        expect(chapter.readings).toHaveLength(assetCount);
        expect(chapter.listenings).toHaveLength(assetCount);
        expect(chapter.skillTargets).toEqual(expect.arrayContaining([
          'reading',
          'listening',
          'speaking',
          'writing',
          'vocab',
        ]));
      }
    }
  });

  it('produces 240 different-language locale overlays without claiming publication', () => {
    const overlays = buildLocaleOverlaysV3();
    expect(overlays).toHaveLength(16 * 15);
    expect(new Set(overlays.map((overlay) => overlay.id)).size).toBe(overlays.length);
    expect(overlays.every((overlay) => overlay.targetLanguage !== overlay.nativeLanguage)).toBe(true);
    expect(overlays.every((overlay) => overlay.chapters.length === 42)).toBe(true);
    expect(overlays.every((overlay) => overlay.review.status === 'automated_pass')).toBe(true);
  });

  it('keeps answers and rubrics out of public packs', () => {
    const pack = buildCoursePackV3({ language: 'es', level: 'A0' });
    const { publicPack, assessmentBundle } = splitCoursePackV3(pack);
    const publicJson = JSON.stringify(publicPack);

    expect(publicJson).not.toMatch(/"assessment"\s*:/);
    expect(publicJson).not.toMatch(/"answerKey"\s*:/);
    expect(publicJson).not.toMatch(/"rubricKey"\s*:/);
    expect(Object.keys(assessmentBundle.items).length).toBeGreaterThan(100);
    expect(publicCoursePackV3(pack)).toEqual(publicPack);
    expect(privateAssessmentBundleV3(pack)).toEqual(assessmentBundle);
  });

  it('semantically redacts model hints and answer-bearing interaction maps from every public exercise', () => {
    const issues = [];
    let exerciseCount = 0;
    let authoredModelHintCount = 0;
    let redactedModelHintCount = 0;
    let redactedMappingCount = 0;
    const modelCue = /\b(?:after attempting|despu[eé]s del intento|compare with (?:this|the) model|compara con (?:este|el) modelo|model response|respuesta modelo)\b/iu;

    for (const sourcePack of buildCourseCatalogV3()) {
      const publicPack = publicCoursePackV3(sourcePack);
      sourcePack.chapters.forEach((sourceChapter, chapterIndex) => {
        const publicChapter = publicPack.chapters[chapterIndex];
        sourceChapter.lessons.forEach((sourceLesson, lessonIndex) => {
          const publicLesson = publicChapter.lessons[lessonIndex];
          sourceLesson.exercises.forEach((sourceExercise, exerciseIndex) => {
            exerciseCount += 1;
            const publicExercise = publicLesson.exercises[exerciseIndex];
            const publicHints = Array.isArray(publicExercise.hintSteps)
              ? publicExercise.hintSteps
              : [];
            const sourceHints = Array.isArray(sourceExercise.hintSteps)
              ? sourceExercise.hintSteps
              : [];
            if (sourceHints.some((hint) => modelCue.test(String(hint)))) {
              authoredModelHintCount += 1;
            }
            if (publicHints.length > 2 || publicHints.some((hint) => modelCue.test(String(hint)))) {
              issues.push(`${publicExercise.id}:model_hint_exposed`);
            }
            if (sourceHints.length > publicHints.length) {
              redactedModelHintCount += 1;
            }
            const sourcePairs = sourceExercise.pairs || sourceExercise.matches;
            if (Array.isArray(sourcePairs) && sourcePairs.length) {
              redactedMappingCount += 1;
              const authoredRightOrder = sourcePairs.map((pair) => (
                Array.isArray(pair) ? pair[1] : pair.right ?? pair.answer ?? pair.match
              ));
              if (
                publicExercise.pairs?.length !== sourcePairs.length
                || publicExercise.pairs.some((pair) => Object.hasOwn(pair, 'right'))
                || publicExercise.pairOptions?.length !== new Set(authoredRightOrder).size
              ) {
                issues.push(`${publicExercise.id}:match_controls_unrenderable`);
              }
              if (JSON.stringify(publicExercise.pairOptions) === JSON.stringify(authoredRightOrder)) {
                issues.push(`${publicExercise.id}:pair_mapping_order_exposed`);
              }
            }
            for (const field of ['sequence', 'orderItems']) {
              const sourceItems = sourceExercise[field];
              if (!Array.isArray(sourceItems) || !sourceItems.length) continue;
              redactedMappingCount += 1;
              const publicItems = publicExercise[field];
              if (
                !Array.isArray(publicItems)
                || publicItems.length !== sourceItems.length
                || JSON.stringify([...publicItems].sort()) !== JSON.stringify([...sourceItems].sort())
              ) {
                issues.push(`${publicExercise.id}:${field}_controls_unrenderable`);
              }
              let canonical = [];
              try {
                canonical = Array.isArray(sourceExercise.correctOrder)
                  ? sourceExercise.correctOrder
                  : JSON.parse(String(sourceExercise.assessment?.answer || '[]'));
              } catch {
                canonical = [];
              }
              if (canonical.length > 1 && JSON.stringify(publicItems) === JSON.stringify(canonical)) {
                issues.push(`${publicExercise.id}:${field}_canonical_order_exposed`);
              }
            }
            if (Object.hasOwn(publicExercise, 'correctOrder')) {
              issues.push(`${publicExercise.id}:correctOrder_exposed`);
            }
          });
        });
      });
    }

    expect(exerciseCount).toBeGreaterThan(9_000);
    expect(authoredModelHintCount).toBeGreaterThan(0);
    // Every authored model cue is redacted; the authored third step above A0
    // is after-attempt guidance, so redactions are a superset of model cues.
    expect(redactedModelHintCount).toBeGreaterThanOrEqual(authoredModelHintCount);
    expect(redactedMappingCount).toBeGreaterThan(0);
    expect(issues).toEqual([]);
  });

  it('projects a stable public-safe six-by-six legacy plan', () => {
    const pack = buildCoursePackV3({ language: 'ja', level: 'B1' });
    const plan = coursePackToPlan(pack, {
      nativeLanguage: 'es',
      hoursPerWeek: 4,
      goals: ['travel'],
    });

    expect(plan).toMatchObject({
      source: 'course_catalog',
      targetLanguage: 'ja',
      nativeLanguage: 'es',
      level: 'B1',
      catalogVersion: 3,
      contentVersion: '3.3.0',
      hoursPerWeek: 4,
    });
    expect(plan).not.toHaveProperty('provider');
    expect(plan).not.toHaveProperty('model');
    expect(plan.units).toHaveLength(6);
    expect(plan.units.every((unit) => unit.lessons.length === 6)).toBe(true);
    expect(plan.units.map((unit) => unit.topicId)).toEqual(
      topicsForLevel('B1').map((topic) => topic.topicId),
    );
    const sourceChapter = pack.chapters[0];
    const projectedUnit = plan.units[0];
    const projectedLesson = projectedUnit.lessons[0];
    expect(projectedUnit).toMatchObject({
      outcomeId: sourceChapter.outcomeId,
      missionId: sourceChapter.missionId,
      successCriteria: sourceChapter.successCriteria,
      voiceMission: sourceChapter.voiceMission,
      grammarInstruction: sourceChapter.grammarInstruction,
      pronunciationInstruction: sourceChapter.pronunciationInstruction,
      cultureInstruction: sourceChapter.cultureInstruction,
      register: sourceChapter.register,
    });
    expect(projectedLesson).toMatchObject({
      outcomeId: sourceChapter.outcomeId,
      missionId: sourceChapter.missionId,
      successCriteria: sourceChapter.lessons[0].successCriteria,
      learningSequence: ['teach', 'notice', 'practise', 'transfer', 'retrieve'],
      grammarInstruction: sourceChapter.grammarInstruction,
      pronunciationInstruction: sourceChapter.pronunciationInstruction,
      cultureInstruction: sourceChapter.cultureInstruction,
      register: sourceChapter.lessons[0].register,
    });
    expect(validateCurriculumPlan(plan)).toMatchObject({ ok: true, issues: [] });
    expect(JSON.stringify(plan)).not.toMatch(/"assessment"\s*:/);
    expect(JSON.stringify(plan)).not.toMatch(/"answer"\s*:/);
  });

  it('passes structural audit and deliberately fails strict release before human review', () => {
    const catalog = buildCourseCatalogV3();
    const overlays = buildLocaleOverlaysV3();
    const structural = auditCourseCatalogV3(catalog, { overlays });
    const strict = auditCourseCatalogV3(catalog, {
      overlays,
      strictRelease: true,
      maxIssues: 200,
    });

    expect(structural.ok, structural.issues.join('\n')).toBe(true);
    expect(structural.summary).toMatchObject(COURSE_V3_EXPECTED_COUNTS);
    expect(strict.ok).toBe(false);
    expect(strict.mode).toBe('strict-release');
    expect(strict.issues.some((issue) => issue.endsWith(':not_published'))).toBe(true);
    expect(strict.issues.some((issue) => issue.endsWith(':missing_linguist_reviewer'))).toBe(true);
  });

  it('materializes learner-visible chapter fields from editorial overrides', () => {
    const topicId = topicsForLevel('A0')[0].topicId;
    const lessons = Object.fromEntries(COURSE_V3_LESSON_KINDS.map((kind) => [
      kind,
      {
        title: `Título ${kind}`,
        description: `Descripción ${kind}`,
        exercises: {
          '01': { prompt: `Instrucción uno ${kind}` },
          '02': { prompt: `Instrucción dos ${kind}` },
          '03': { prompt: `Instrucción tres ${kind}` },
        },
      },
    ]));
    const pack = buildCoursePackV3({
      language: 'es',
      level: 'A0',
      contentSource: {
        es: {
          A0: {
            provenance: { source: 'editorial-source-es-a0' },
            chapters: {
              [topicId]: {
                title: 'Sonidos y escritura',
                canDo: ['Reconozco la escritura.', 'Copio sonidos clave.'],
                grammarFocus: ['relación entre sonido y letra'],
                vocabDomains: ['alfabeto', 'nombres', 'instrucciones del aula'],
                pronunciationFocus: ['vocales y consonantes principales'],
                cultureFocus: ['cómo se deletrean los nombres'],
                provenance: { source: 'editorial-source-es-a0-chapter-1' },
                productionTask: {
                  speakingPrompt: 'Di tu nombre con claridad.',
                  writingPrompt: 'Copia y etiqueta tres palabras.',
                  interactionPrompt: 'Pide que repitan un nombre.',
                },
                lessons,
              },
            },
          },
        },
      },
    });
    const chapter = pack.chapters[0];

    expect(pack.provenance.source).toBe('editorial-source-es-a0');
    expect(chapter).toMatchObject({
      title: 'Sonidos y escritura',
      canDo: ['Reconozco la escritura.', 'Copio sonidos clave.'],
      grammarFocus: ['relación entre sonido y letra'],
      vocabDomains: ['alfabeto', 'nombres', 'instrucciones del aula'],
      pronunciationFocus: ['vocales y consonantes principales'],
      cultureFocus: ['cómo se deletrean los nombres'],
      productionTask: {
        speakingPrompt: 'Di tu nombre con claridad.',
        writingPrompt: 'Copia y etiqueta tres palabras.',
        interactionPrompt: 'Pide que repitan un nombre.',
      },
    });
    expect(chapter.provenance.source).toBe('editorial-source-es-a0-chapter-1');
    expect(chapter.lessons.every((lesson) => (
      lesson.canDo[0] === 'Reconozco la escritura.'
      && lesson.title.startsWith('Título ')
      && lesson.description.startsWith('Descripción ')
      && lesson.exercises.every((exercise) => exercise.prompt.startsWith('Instrucción '))
    ))).toBe(true);
  });

  it('is deterministic for every language and level input', () => {
    for (const language of ALLOWED_LANGS) {
      for (const level of HABLAYA_LEVELS) {
        expect(buildCoursePackV3({ language, level })).toEqual(buildCoursePackV3({ language, level }));
      }
    }
    expect(() => buildCoursePackV3({ language: 'es', level: 'Z9' })).toThrow(/Unsupported course level/);
    expect(() => buildCoursePackV3({ language: 'xx', level: 'A0' })).toThrow(/Unsupported course language/);
  });
});
