import { beforeAll, describe, expect, it } from 'vitest';

import {
  buildCourseCatalogV3,
  buildLocaleOverlaysV3,
} from '../lib/course-v3.js';
import { auditCourseCatalogV3 } from '../lib/course-v3-audit.js';
import { courseV3RuntimeReleaseAudit } from '../lib/course-v3-runtime.js';
import {
  EN_ES_AUTHENTIC_DETAILS,
  EN_ES_TOPIC_LEXIS,
} from '../content/course-v3/en-es-authentic-details.js';
import {
  EN_ES_AUTHENTIC_READINGS_FOUNDATION,
} from '../content/course-v3/en-es-authentic-readings-foundation.js';
import {
  EN_ES_AUTHENTIC_READINGS_ADVANCED,
} from '../content/course-v3/en-es-authentic-readings-advanced.js';
import {
  EN_ES_AUTHENTIC_LISTENINGS_FOUNDATION,
} from '../content/course-v3/en-es-authentic-listenings-foundation.js';
import {
  EN_ES_AUTHENTIC_LISTENINGS_ADVANCED,
} from '../content/course-v3/en-es-authentic-listenings-advanced.js';

let baseCatalog;
let baseOverlays;

function normalizeEvidenceText(value) {
  return String(value || '')
    .normalize('NFKC')
    .toLocaleLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

const SEMANTIC_DETAIL_STOP_WORDS = new Set([
  'the', 'a', 'an', 'and', 'or', 'but', 'to', 'of', 'in', 'on', 'at', 'for',
  'from', 'with', 'by', 'as', 'is', 'are', 'was', 'were', 'be', 'been',
  'being', 'it', 'its', 'this', 'that', 'these', 'those', 'she', 'he', 'they',
  'her', 'his', 'their', 'we', 'our', 'you', 'your', 'i', 'my',
  'el', 'la', 'los', 'las', 'un', 'una', 'unos', 'unas', 'y', 'o', 'pero',
  'de', 'del', 'en', 'con', 'por', 'para', 'desde', 'como', 'es', 'son',
  'fue', 'fueron', 'ser', 'esta', 'este', 'estos', 'estas', 'su', 'sus',
  'ella', 'ellos', 'ellas', 'nos', 'nuestro', 'usted', 'yo', 'mi', 'que',
  'se', 'al', 'lo', 'le', 'les',
]);

function semanticDetailTokens(value) {
  return String(value || '')
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .toLocaleLowerCase()
    .match(/[\p{L}\p{N}]+/gu)
    ?.filter((token) => token.length > 2 && !SEMANTIC_DETAIL_STOP_WORDS.has(token))
    || [];
}

function semanticNegations(value) {
  return [...new Set(
    String(value || '')
      .normalize('NFD')
      .replace(/\p{Diacritic}/gu, '')
      .toLocaleLowerCase()
      .match(/\b(?:not|no|never|without|cannot|cant|nunca|sin|tampoco)\b/gu)
      ?.map((token) => (['without', 'sin'].includes(token) ? 'no' : token))
      || [],
  )].sort();
}

function shortQuotedSemanticAnchors(value) {
  return [...String(value || '').matchAll(/[\u201c\u00ab"]([^\u201d\u00bb"]+)[\u201d\u00bb"]/gu)]
    .map((match) => normalizeEvidenceText(match[1]))
    .filter((anchor) => anchor.split(' ').length <= 6);
}

function hasSemanticDetailEvidence(detail, corpus) {
  if (String(corpus || '').includes(detail)) return true;
  const detailTokens = [...new Set(semanticDetailTokens(detail))];
  if (detailTokens.length < 5) return false;
  const requiredNumbers = String(detail || '').match(/\d+(?:[.,]\d+)?/g) || [];
  const requiredNegations = semanticNegations(detail);
  const requiredQuotes = shortQuotedSemanticAnchors(detail);
  return String(corpus || '')
    .split(/\n|(?<=[.!?])\s+/u)
    .some((segment) => {
      const segmentTokens = new Set(semanticDetailTokens(segment));
      const shared = detailTokens.filter((token) => segmentTokens.has(token)).length;
      const recall = shared / detailTokens.length;
      const union = new Set([...detailTokens, ...segmentTokens]).size;
      const normalizedSegment = normalizeEvidenceText(segment);
      return shared >= 5
        && recall >= 0.72
        && shared / Math.max(1, union) >= 0.35
        && semanticNegations(segment).join('|') === requiredNegations.join('|')
        && requiredNumbers.every((number) => String(segment).includes(number))
        && requiredQuotes.every((anchor) => normalizedSegment.includes(anchor));
    });
}

function collectRubrics(value, collected = []) {
  if (Array.isArray(value)) {
    value.forEach((item) => collectRubrics(item, collected));
    return collected;
  }
  if (!value || typeof value !== 'object') return collected;
  for (const [key, item] of Object.entries(value)) {
    if (key === 'rubric' && typeof item === 'string') collected.push(item);
    collectRubrics(item, collected);
  }
  return collected;
}

function expectedStaticReading(chapter, index) {
  const advanced = EN_ES_AUTHENTIC_READINGS_ADVANCED[chapter.topicId]
    ?.[chapter.language]?.[index];
  return advanced?.text
    || EN_ES_AUTHENTIC_READINGS_FOUNDATION[chapter.topicId]?.[chapter.language]?.[index];
}

function expectedStaticListening(chapter, index) {
  return EN_ES_AUTHENTIC_LISTENINGS_ADVANCED[chapter.topicId]?.[chapter.language]?.[index]
    || EN_ES_AUTHENTIC_LISTENINGS_FOUNDATION[chapter.topicId]?.[chapter.language]?.[index];
}

function quotedSpans(value) {
  return [...String(value || '').matchAll(/[“«"]([^”»"]+)[”»"]/gu)]
    .map((match) => normalizeEvidenceText(match[1]))
    .filter(Boolean);
}

function publishedReview(extra = {}) {
  return {
    schema: 'ContentReviewV3',
    status: 'published',
    automatedChecks: ['schema', 'stable_ids'],
    linguistReviewedBy: 'linguist@example.test',
    publishedBy: 'lead-editor@example.test',
    ...extra,
  };
}

beforeAll(() => {
  baseCatalog = buildCourseCatalogV3();
  baseOverlays = buildLocaleOverlaysV3();
});

describe('Course V3 evidence-backed audit contract', () => {
  it('keeps generated drafts structurally honest without treating them as releasable', () => {
    const structural = auditCourseCatalogV3(baseCatalog, { overlays: baseOverlays });
    const strict = auditCourseCatalogV3(baseCatalog, {
      overlays: baseOverlays,
      strictRelease: true,
      maxIssues: 500,
    });

    expect(structural).toMatchObject({ ok: true, mode: 'structural' });
    expect(strict).toMatchObject({ ok: false, mode: 'strict-release' });
    expect(strict.issues).toEqual(expect.arrayContaining([
      expect.stringContaining(':not_published'),
      expect.stringContaining(':missing_linguist_reviewer'),
      expect.stringContaining(':missing_publisher'),
    ]));
    expect(strict.issues.some((issue) => (
      issue.endsWith(':automated_check_cannot_verify_cultural_claims')
    ))).toBe(false);
  });

  it('counts every failure even when stored examples are capped', () => {
    const result = auditCourseCatalogV3(baseCatalog, {
      overlays: baseOverlays,
      strictRelease: true,
      maxIssues: 3,
    });

    expect(result.ok).toBe(false);
    expect(result.issues).toHaveLength(3);
    expect(result.truncated).toBe(true);
    expect(result.issueCount).toBeGreaterThan(result.issues.length);
    expect(Object.values(result.issueCounts).reduce((sum, count) => sum + count, 0))
      .toBe(result.issueCount);
    expect(result.issueCounts).toMatchObject({
      missing_surface: 13440,
      missing_text: 1680,
      missing_transcript: 1680,
    });
  });

  it('accepts the materialized English/Spanish AI beta while preserving published human gates', () => {
    const targetLanguages = ['en', 'es'];
    const overlayPairs = [
      { targetLanguage: 'en', nativeLanguage: 'es' },
      { targetLanguage: 'es', nativeLanguage: 'en' },
    ];
    const pairIds = new Set(overlayPairs.map(
      ({ targetLanguage, nativeLanguage }) => `${targetLanguage}:${nativeLanguage}`,
    ));
    const catalog = baseCatalog.filter((pack) => targetLanguages.includes(pack.language));
    const overlays = baseOverlays.filter((overlay) => pairIds.has(
      `${overlay.targetLanguage}:${overlay.nativeLanguage}`,
    ));
    const auditOptions = {
      overlays,
      strictRelease: true,
      targetLanguages,
      overlayPairs,
    };

    const beta = auditCourseCatalogV3(catalog, {
      ...auditOptions,
      releaseTier: 'ai_beta',
    });
    expect(beta).toMatchObject({
      ok: true,
      mode: 'strict-release',
      releaseTier: 'ai_beta',
      issueCount: 0,
      summary: {
        packs: 14,
        chapters: 84,
        lessons: 504,
        readings: 240,
        listenings: 240,
        localeOverlays: 2,
        vocabularyItems: 1920,
      },
    });

    const published = auditCourseCatalogV3(catalog, {
      ...auditOptions,
      releaseTier: 'published',
    });
    expect(published).toMatchObject({
      ok: false,
      releaseTier: 'published',
      issueCount: 553,
      issueCounts: {
        not_published: 184,
        missing_linguist_reviewer: 184,
        missing_publisher: 184,
        course_audio_not_release_ready: 1,
      },
    });
    expect(Object.keys(published.issueCounts).sort()).toEqual([
      'course_audio_not_release_ready',
      'missing_linguist_reviewer',
      'missing_publisher',
      'not_published',
    ]);

    const editorialOnly = auditCourseCatalogV3(catalog, {
      ...auditOptions,
      releaseTier: 'published',
      audioReadiness: { ok: true },
    });
    expect(editorialOnly.issueCount).toBe(552);
    expect(editorialOnly.issueCounts).not.toHaveProperty('course_audio_not_release_ready');
  });

  it('accepts each reciprocal AI-beta runtime release slice independently', () => {
    for (const [targetLanguage, nativeLanguage] of [['en', 'es'], ['es', 'en']]) {
      const result = courseV3RuntimeReleaseAudit({
        enabled: true,
        mode: 'release',
        targetLanguages: [targetLanguage],
        overlayPairs: [{ targetLanguage, nativeLanguage }],
        releaseTier: 'ai_beta',
      });

      expect(result, `${targetLanguage}:${nativeLanguage} runtime release slice`).toMatchObject({
        ok: true,
        mode: 'strict-release',
        releaseTier: 'ai_beta',
        issueCount: 0,
        summary: {
          packs: 7,
          chapters: 42,
          lessons: 252,
          readings: 120,
          listenings: 120,
          localeOverlays: 1,
          vocabularyItems: 960,
        },
      });
    }
  });

  it('enforces the Course V3.3 pedagogical-quality and interactive-activity contract', () => {
    const targetLanguages = ['en', 'es'];
    const overlayPairs = [
      { targetLanguage: 'en', nativeLanguage: 'es' },
      { targetLanguage: 'es', nativeLanguage: 'en' },
    ];
    const catalog = baseCatalog.filter((pack) => targetLanguages.includes(pack.language));
    const overlays = baseOverlays.filter((overlay) => (
      overlayPairs.some((pair) => (
        pair.targetLanguage === overlay.targetLanguage
        && pair.nativeLanguage === overlay.nativeLanguage
      ))
    ));
    const englishA0 = catalog.find((pack) => pack.language === 'en' && pack.level === 'A0');
    const chapter = englishA0.chapters[0];

    expect(englishA0.contentVersion).toBe('3.3.0');
    expect(chapter.vocabulary.length).toBeGreaterThanOrEqual(28);
    expect(chapter.vocabulary.length).toBeLessThanOrEqual(32);
    expect(chapter.lessons.flatMap((lesson) => lesson.exercises)).toHaveLength(63);
    expect(chapter.readings.every((asset) => asset.comprehension.length === 5)).toBe(true);
    expect(chapter.listenings.every((asset) => asset.comprehension.length === 5)).toBe(true);
    for (const exercise of chapter.lessons.flatMap((lesson) => lesson.exercises)) {
      expect(exercise.responseType).toBeTruthy();
      expect(exercise.skill).toBeTruthy();
      expect(exercise.evidenceRole).toBeTruthy();
      expect(exercise.hintSteps).toHaveLength(3);
    }
    const spanishRubrics = collectRubrics(
      catalog.filter((pack) => pack.language === 'es'),
    );
    const englishTaxonomy = /\b(?:context|vocab|pronunciation|grammar|listening|reading|mediation|writing|speaking|interaction|noticing|sound_discrimination|guided_practice|retrieval|collocation|transfer|personalization|prediction|gist|detail|inference|sequence|dictation|repair|guided_production|production|mastery|comprehension)\b/i;
    expect(spanishRubrics.length).toBeGreaterThan(0);
    expect(
      spanishRubrics.filter((rubric) => englishTaxonomy.test(rubric)),
      'Spanish assessment rubrics must not expose English taxonomy identifiers',
    ).toEqual([]);
    const pronunciationInstructions = { en: new Set(), es: new Set() };
    const cultureInstructions = { en: new Set(), es: new Set() };
    for (const pack of catalog) {
      const side = pack.language === 'es' ? 1 : 0;
      const readingGenres = new Set();
      const listeningGenres = new Set();
      for (const courseChapter of pack.chapters) {
        pronunciationInstructions[pack.language].add(
          normalizeEvidenceText(courseChapter.pronunciationInstruction),
        );
        cultureInstructions[pack.language].add(
          normalizeEvidenceText(courseChapter.cultureInstruction),
        );
        if (pack.level === 'A0') {
          // Pre-A1 recognition intentionally repeats taught phrases; unseen
          // narrative/inference and unique-prompt quotas belong to A1 and above.
          expect(courseChapter.lessons.every((lesson) => (
            lesson.scaffold?.phraseSet.length <= 5 && lesson.estimatedMinutes <= 5
          ))).toBe(true);
          for (const asset of [...courseChapter.readings, ...courseChapter.listenings]) {
            const stimulus = normalizeEvidenceText(asset.text || asset.transcript);
            for (const item of asset.comprehension) {
              expect(stimulus).toContain(normalizeEvidenceText(item.assessment.answer));
              expect(item.nativeInstruction).toBeTruthy();
              expect(item.publicTargetText).toBeTruthy();
            }
          }
          continue;
        }
        const authoredCorpus = [
          ...courseChapter.readings.map((asset) => asset.text),
          ...courseChapter.listenings.map((asset) => asset.transcript),
        ].join('\n');
        const usedAuthenticDetails = EN_ES_AUTHENTIC_DETAILS[courseChapter.topicId][pack.language]
          .filter((detail) => hasSemanticDetailEvidence(detail, authoredCorpus));
        expect(
          usedAuthenticDetails.length,
          `${pack.id}:${courseChapter.topicId}:authentic-detail coverage`,
        ).toBeGreaterThanOrEqual(5);
        const lexicalSurfaces = new Set(courseChapter.vocabulary.map((item) => item.surface));
        const expectedTopicLexis = EN_ES_TOPIC_LEXIS[courseChapter.topicId]
          .slice(0, Math.min(10, courseChapter.vocabulary.length - 8))
          .map((pair) => pair[side]);
        expect(expectedTopicLexis.every((surface) => lexicalSurfaces.has(surface))).toBe(true);
        for (const item of courseChapter.vocabulary) {
          const normalizedSurface = normalizeEvidenceText(item.surface);
          expect(normalizeEvidenceText(item.example)).toContain(normalizedSurface);
          expect(item.example).not.toMatch(
            /\bIn that exchange\b|\bEn ese intercambio\b|highlights? .+ as the detail to check|destaca .+ como el dato que debe comprobar|what should we record|qu[eé] debemos anotar|while reviewing how to|al revisar c[oó]mo|in the follow-up.{0,180}the brief response|en el seguimiento.{0,180}la respuesta breve/iu,
          );
          if (item.variants.length) {
            expect(item.notes).toContain('variant-status:accepted-alternative');
            for (const variant of item.variants) {
              expect(variant).not.toBe(item.surface);
              expect(variant.toLocaleLowerCase()).not.toBe(item.surface.toLocaleLowerCase());
            }
          } else {
            expect(item.notes).toContain('variant-status:standard-only');
          }
          expect(item.collocations.length).toBeGreaterThan(0);
          for (const collocation of item.collocations) {
            expect(collocation).not.toMatch(/\[[^\]]+\]/u);
            expect(collocation).not.toMatch(/wording was heard|forma se oyó/iu);
            expect(normalizeEvidenceText(collocation)).not.toBe(normalizedSurface);
            expect(normalizeEvidenceText(collocation)).not.toBe(
              normalizeEvidenceText(item.example),
            );
            const groundedForms = [item.surface, ...item.variants]
              .map(normalizeEvidenceText);
            expect(groundedForms.some((form) => (
              normalizeEvidenceText(collocation).includes(form)
            ))).toBe(true);
          }
        }
        for (const [assetIndex, asset] of courseChapter.readings.entries()) {
          expect(asset.text).toBe(expectedStaticReading(courseChapter, assetIndex));
          readingGenres.add(
            normalizeEvidenceText(asset.title.slice(courseChapter.title.length)),
          );
          expect(asset.comprehension.every((item) => (
            normalizeEvidenceText(item.prompt).includes(normalizeEvidenceText(asset.title))
          ))).toBe(true);
          expect(normalizeEvidenceText(asset.text)).toContain(
            normalizeEvidenceText(asset.comprehension[2].assessment.answer),
          );
        }
        for (const [assetIndex, asset] of courseChapter.listenings.entries()) {
          expect(asset.transcript).toBe(expectedStaticListening(courseChapter, assetIndex));
          listeningGenres.add(
            normalizeEvidenceText(asset.title.slice(courseChapter.title.length)),
          );
          expect(asset.transcript).not.toMatch(
            /our task is|nuestra tarea es|this exchange takes place|esta interacci[oó]n ocurre|verify the evidence|comprobar la evidencia/iu,
          );
          expect(asset.comprehension.every((item) => (
            normalizeEvidenceText(item.prompt).includes(normalizeEvidenceText(asset.title))
          ))).toBe(true);
          expect(normalizeEvidenceText(asset.transcript)).toContain(
            normalizeEvidenceText(asset.comprehension[2].assessment.answer),
          );
        }
        for (const asset of [...courseChapter.readings, ...courseChapter.listenings]) {
          expect(normalizeEvidenceText(asset.comprehension[0].assessment.answer)).not.toBe(
            normalizeEvidenceText(asset.comprehension[1].assessment.answer),
          );
          expect(
            asset.comprehension.flatMap((item) => item.options || []).join(' '),
          ).not.toMatch(
            /memorize a list|avoid all interaction|there is no difficulty|location closes|participants abandon|nobody understands|expression changes the subject|removes the need to listen|memorizar una lista|evitar toda interacción|no hay ninguna dificultad|lugar cierra|abandonan la tarea|nadie comprende|cambia de tema|elimina la necesidad de escuchar/iu,
          );
        }
        for (const lesson of courseChapter.lessons) {
          for (const exercise of lesson.exercises) {
            expect(exercise.hintSteps).toHaveLength(3);
            if (pack.level === 'A0') {
              // The A0 copy-the-model ladder keeps the exact model as hint 3.
              expect(exercise.hintSteps[2]).toContain(exercise.assessment.modelResponse);
            } else if (['A1', 'A2'].includes(pack.level)) {
              // Above A0 the model belongs to post-submission feedback, never
              // to the pre-answer hint ladder.
              expect(normalizeEvidenceText(exercise.hintSteps[2])).not.toContain(
                normalizeEvidenceText(exercise.assessment.modelResponse),
              );
            }
            if (['listen', 'dictation'].includes(exercise.type)) {
              const stimulus = normalizeEvidenceText([
                exercise.audioText,
                exercise.sourceText,
              ].filter(Boolean).join(' '));
              for (const hint of exercise.hintSteps.slice(0, 2)) {
                for (const quoted of quotedSpans(hint)) {
                  expect(
                    stimulus,
                    `${exercise.id}: quoted audio hint must be grounded`,
                  ).toContain(quoted);
                }
              }
            }
            if (pack.language === 'es' && exercise.type === 'dictation') {
              const targetCorpus = normalizeEvidenceText([
                exercise.audioText,
                exercise.sourceText,
                ...courseChapter.vocabulary.flatMap((item) => [
                  item.surface,
                  ...item.variants,
                ]),
              ].filter(Boolean).join(' '));
              for (const quoted of quotedSpans(exercise.prompt)) {
                expect(targetCorpus).toContain(quoted);
              }
            }
          }
        }
        if (['A0', 'A1'].includes(pack.level)) {
          expect(courseChapter.canDo.join(' ')).not.toMatch(
            /^I can\s+greet each other\b|^I can\s+introduce their\b|^Puedo\s+\p{L}+(?:ar|er|ir)se\b|^Puedo\b.*\bpresentar a sus\b/imu,
          );
        }
        expect(courseChapter.productionTask.assessment.modelResponse).not.toBe(
          courseChapter.masteryCheck.assessment.modelResponse,
        );
        expect([
          courseChapter.productionTask.speakingPrompt,
          courseChapter.productionTask.writingPrompt,
          courseChapter.productionTask.interactionPrompt,
        ].join(' ')).not.toMatch(
          /explain a .+ situation and incorporate|write an organized response about|interaction about|explica una situación de .+ e incorpora|escribe una respuesta organizada sobre|interacción sobre/iu,
        );
        if (pack.language === 'es') {
          const policy = courseChapter.registerPolicy;
          expect(policy.default).toBe(courseChapter.register);
          expect(policy.contrasts.length).toBeGreaterThan(0);
          expect(policy.rationale).toBeTruthy();
          if (['B2', 'C1', 'C2'].includes(pack.level)) {
            expect(policy.default).toBe('usted');
          }
          const allowedRegisters = new Set([policy.default, ...policy.contrasts]);
          for (const asset of [
            ...courseChapter.vocabulary,
            ...courseChapter.readings,
            ...courseChapter.listenings,
            ...courseChapter.lessons,
            courseChapter.productionTask,
            courseChapter.masteryCheck,
          ]) {
            expect(allowedRegisters.has(asset.register), asset.id).toBe(true);
          }
          expect(normalizeEvidenceText(courseChapter.cultureInstruction)).toContain(
            normalizeEvidenceText(policy.default),
          );
          for (const contrast of policy.contrasts) {
            expect(normalizeEvidenceText(courseChapter.cultureInstruction)).toContain(
              normalizeEvidenceText(contrast),
            );
          }
        }
        expect(courseChapter.masteryCheck.threshold).toBeGreaterThanOrEqual(0.8);
        const mastery = courseChapter.lessons.find((lesson) => lesson.kind === 'mastery');
        expect([...new Set(mastery.exercises.map((exercise) => exercise.skill))]).toEqual(
          expect.arrayContaining(['listening', 'reading', 'grammar', 'speaking', 'writing']),
        );
        const soundDiscrimination = courseChapter.lessons
          .find((lesson) => lesson.kind === 'discover')
          .exercises.find((exercise) => exercise.evidenceRole === 'sound_discrimination');
        const vocabularyAudioRecognition = courseChapter.lessons
          .find((lesson) => lesson.kind === 'vocabulary_form')
          .exercises.find((exercise) => (
            exercise.type === 'listen' && exercise.evidenceRole === 'retrieval'
          ));
        for (const closedAudioTask of [soundDiscrimination, vocabularyAudioRecognition]) {
          const answer = normalizeEvidenceText(closedAudioTask.assessment.answer);
          const stimulus = normalizeEvidenceText([
            closedAudioTask.audioText,
            closedAudioTask.sourceText,
          ].filter(Boolean).join(' '));
          expect(
            stimulus,
            `${pack.id}:${courseChapter.topicId}:${closedAudioTask.id}:grounded audio target`,
          ).toContain(answer);
          expect(closedAudioTask.options.map(normalizeEvidenceText)).toContain(answer);
        }
        const nonMasteryStimuli = new Set(
          [
            ...courseChapter.readings.map((item) => item.text),
            ...courseChapter.listenings.flatMap((item) => [item.transcript, item.audioText]),
            ...courseChapter.lessons
              .filter((lesson) => lesson.kind !== 'mastery')
              .flatMap((lesson) => lesson.exercises)
              .flatMap((exercise) => [
                exercise.prompt,
                exercise.sourceText,
                exercise.blankText,
                exercise.audioText,
              ]),
          ].map(normalizeEvidenceText).filter(Boolean),
        );
        for (const skill of ['listening', 'reading', 'speaking', 'writing']) {
          const skillExercise = mastery.exercises.find((item) => item.skill === skill);
          if (!skillExercise) continue;
          const stimuli = [
            skillExercise.sourceText,
            skillExercise.blankText,
            skillExercise.audioText,
          ].map(normalizeEvidenceText).filter(Boolean);
          expect(
            stimuli.every((stimulus) => !nonMasteryStimuli.has(stimulus)),
            `${skillExercise.id}: mastery production evidence must be unseen`,
          ).toBe(true);
        }
        const originalComplication = normalizeEvidenceText(courseChapter.scenario[3]);
        const masteryEvidence = normalizeEvidenceText(mastery.exercises.flatMap((exercise) => [
          exercise.prompt,
          exercise.sourceText,
          exercise.blankText,
          exercise.audioText,
        ]).filter(Boolean).join(' '));
        expect(masteryEvidence).not.toContain(originalComplication);
        for (const skill of ['listening', 'reading']) {
          const exercise = mastery.exercises.find((item) => item.skill === skill);
          const answer = normalizeEvidenceText(exercise.assessment.answer);
          const stimulus = normalizeEvidenceText(exercise.audioText || exercise.sourceText);
          expect(stimulus).toContain(answer);
        }
        if (pack.level === 'A0') {
          const speakerLabels = pack.language === 'es'
            ? ['Persona A:', 'Persona B:']
            : ['Speaker A:', 'Speaker B:'];
          for (const listening of courseChapter.listenings) {
            expect(listening.transcript).toContain(speakerLabels[0]);
            expect(listening.transcript).toContain(speakerLabels[1]);
          }
        }
      }
      if (pack.level !== 'A0') {
        expect(readingGenres.size).toBeGreaterThanOrEqual(4);
        expect(listeningGenres.size).toBeGreaterThanOrEqual(4);
      }
    }
    expect(pronunciationInstructions.en.size).toBe(42);
    expect(pronunciationInstructions.es.size).toBe(42);
    expect(cultureInstructions.en.size).toBe(42);
    expect(cultureInstructions.es.size).toBe(42);
    const comprehensionPrompts = catalog.filter((pack) => pack.level !== 'A0').flatMap((pack) => pack.chapters)
      .flatMap((courseChapter) => [
        ...courseChapter.readings,
        ...courseChapter.listenings,
      ])
      .flatMap((asset) => asset.comprehension)
      .map((item) => normalizeEvidenceText(item.prompt));
    expect(comprehensionPrompts).toHaveLength(1920);
    expect(new Set(comprehensionPrompts).size).toBe(1920);
    const productionAndMasteryText = catalog.filter((pack) => pack.level !== 'A0').flatMap((pack) => pack.chapters)
      .flatMap((courseChapter) => [
        courseChapter.productionTask.speakingPrompt,
        courseChapter.productionTask.writingPrompt,
        courseChapter.productionTask.interactionPrompt,
        courseChapter.productionTask.assessment.modelResponse,
        courseChapter.masteryCheck.assessment.modelResponse,
      ])
      .map(normalizeEvidenceText);
    expect(productionAndMasteryText).toHaveLength(360);
    expect(new Set(productionAndMasteryText).size).toBe(360);

    const broken = structuredClone(catalog);
    const brokenChapter = broken.find(
      (pack) => pack.language === 'en' && pack.level === 'A1',
    ).chapters[0];
    const neighboringChapter = broken.find(
      (pack) => pack.language === 'en' && pack.level === 'A1',
    ).chapters[1];
    brokenChapter.readings[1].text = brokenChapter.readings[0].text;
    neighboringChapter.readings[0].text = brokenChapter.readings[0].text
      .replace(/\bThe\b/, 'This');
    brokenChapter.readings[0].text += (
      ' The expression “hello” helps learners memorize a retrieval cue.'
    );
    brokenChapter.readings[1].text = brokenChapter.readings[0].text;
    brokenChapter.vocabulary[1].meaning = brokenChapter.vocabulary[0].meaning;
    const choice = brokenChapter.lessons
      .flatMap((lesson) => lesson.exercises)
      .find((exercise) => exercise.responseType === 'single_choice');
    choice.options = [choice.options[0], choice.options[0], choice.options[1]];
    choice.hintSteps = [];
    const brokenModelHint = brokenChapter.lessons
      .flatMap((lesson) => lesson.exercises)
      .find((exercise) => exercise !== choice && exercise.hintSteps?.length === 3);
    brokenModelHint.hintSteps[2] = (
      `You could answer with the model: ${brokenModelHint.assessment.modelResponse}`
    );
    brokenChapter.masteryCheck.threshold = 0.79;
    brokenChapter.vocabulary[0].collocations = [];
    const masterySpeaking = brokenChapter.lessons
      .find((lesson) => lesson.kind === 'mastery')
      .exercises.find((exercise) => exercise.skill === 'speaking');
    masterySpeaking.sourceText = '';
    const brokenSoundDiscrimination = brokenChapter.lessons
      .find((lesson) => lesson.kind === 'discover')
      .exercises.find((exercise) => exercise.evidenceRole === 'sound_discrimination');
    brokenSoundDiscrimination.audioText = 'An unrelated recording without the keyed option.';
    brokenSoundDiscrimination.sourceText = '';
    brokenSoundDiscrimination.hintSteps[0] = 'Listen for “a cue absent from the recording.”';
    const brokenVocabularyAudio = brokenChapter.lessons
      .find((lesson) => lesson.kind === 'vocabulary_form')
      .exercises.find((exercise) => (
        exercise.type === 'listen' && exercise.evidenceRole === 'retrieval'
      ));
    brokenVocabularyAudio.audioText = 'A different expression is heard.';
    brokenVocabularyAudio.sourceText = '';
    const masteryReading = brokenChapter.lessons
      .find((lesson) => lesson.kind === 'mastery')
      .exercises.find((exercise) => exercise.skill === 'reading');
    masteryReading.sourceText = brokenChapter.readings[0].text;
    const brokenSpanishChapter = broken.find(
      (pack) => pack.language === 'es' && pack.level === 'A1',
    ).chapters[0];
    brokenSpanishChapter.lessons[0].exercises[0].assessment.rubric = (
      'La respuesta debe demostrar listening, retrieval y mastery.'
    );
    brokenSpanishChapter.lessons
      .find((lesson) => lesson.kind === 'mastery')
      .exercises.find((exercise) => exercise.skill === 'listening')
      .audioText = 'Mensaje nuevo. para una persona, la tarea cambia.';
    const lexicalDefect = brokenChapter.vocabulary[1];
    lexicalDefect.variants = [
      lexicalDefect.surface.charAt(0).toUpperCase() + lexicalDefect.surface.slice(1),
    ];
    lexicalDefect.notes = 'variant-status:accepted-alternative.';
    lexicalDefect.collocations = [lexicalDefect.surface];
    lexicalDefect.example = (
      `At the desk, one person asks, “What should we record?” `
      + `The other answers, “${lexicalDefect.surface}”.`
    );
    brokenChapter.vocabulary[6].surface = 'respond';
    brokenChapter.vocabulary[6].partOfSpeech = 'verb';
    brokenChapter.vocabulary[6].example = 'They need respond clearly before the host continues.';
    brokenChapter.vocabulary[6].collocations = ['respond clearly'];
    brokenChapter.vocabulary[7].example = (
      `They agree that the next action is to use ${brokenChapter.vocabulary[7].surface}.`
    );
    brokenChapter.vocabulary[8].collocations = ['want'];
    brokenChapter.vocabulary[9].example = (
      `They discuss the what behind ${brokenChapter.vocabulary[9].surface}.`
    );
    brokenChapter.listenings[0].transcript = (
      'Hello. I need to verify the task.\n'
      + 'Marta: Marta’s stance is presented as a fact instead of spoken in her own voice.\n'
      + brokenChapter.listenings[0].transcript
      + ' The decision also turns on a generic padding sentence.'
    );
    brokenChapter.listenings[0].transcript += (
      ' Host: This exchange takes place here. Speaker A: Our task is clear; '
      + 'we should verify the evidence.'
    );
    brokenChapter.vocabulary[2].variants = [];
    brokenChapter.vocabulary[2].notes = '';
    brokenChapter.vocabulary[3].collocations = [
      `${brokenChapter.vocabulary[3].surface} + [specific detail]`,
    ];
    brokenChapter.vocabulary[4].collocations = [brokenChapter.vocabulary[4].example];
    brokenChapter.vocabulary[5].collocations = [
      `What wording was heard? — ${brokenChapter.vocabulary[5].surface}.`,
    ];
    const brokenComprehension = brokenChapter.readings[0].comprehension;
    brokenComprehension[0].options[0] = 'Memorize a list without using it.';
    brokenComprehension[0].options[1] = (
      'In this text, the participants only record the fact and postpone the decision.'
    );
    brokenComprehension[1].assessment.answer = brokenComprehension[0].assessment.answer;
    brokenComprehension[0].prompt = 'What do the participants need?';
    brokenComprehension[2].assessment.answer = 'A detail absent from the authored source.';
    brokenChapter.canDo[0] = 'I can greet each other and exchange names.';
    brokenChapter.productionTask.speakingPrompt = (
      'Explain a greetings situation and incorporate two expressions.'
    );
    brokenChapter.masteryCheck.assessment.modelResponse = (
      brokenChapter.productionTask.assessment.modelResponse
    );
    neighboringChapter.pronunciationInstruction = brokenChapter.pronunciationInstruction;
    const brokenSpanishDictation = brokenSpanishChapter.lessons
      .find((lesson) => lesson.kind === 'listening')
      .exercises.find((exercise) => exercise.type === 'dictation');
    brokenSpanishDictation.prompt = (
      'Escucha y escribe la expresión relacionada con «correct spelling».'
    );
    const brokenSpanishPrediction = brokenSpanishChapter.lessons
      .find((lesson) => lesson.kind === 'reading')
      .exercises[0];
    brokenSpanishPrediction.prompt = (
      'Antes de leer, ¿qué situación y participantes es más probable encontrar?'
    );
    const brokenAdvancedSpanishChapter = broken.find(
      (pack) => pack.language === 'es' && pack.level === 'C2',
    ).chapters.find((item) => item.topicId === 'c2-dialect-variation');
    brokenAdvancedSpanishChapter.registerPolicy.default = 'tú';
    const brokenFormalLesson = brokenAdvancedSpanishChapter.lessons
      .find((lesson) => lesson.register === 'usted');
    brokenFormalLesson.exercises[0].prompt = 'Lee el texto e identifica la postura.';
    const brokenVoseoLesson = brokenAdvancedSpanishChapter.lessons
      .find((lesson) => lesson.kind === 'discover');
    brokenVoseoLesson.register = 'voseo';
    brokenVoseoLesson.title = 'Contraste de registro';
    brokenVoseoLesson.description = 'Analice el texto y responda con precisión.';
    for (const exercise of brokenVoseoLesson.exercises) {
      exercise.prompt = 'Analice el recurso y seleccione la evidencia pertinente.';
      exercise.hintSteps = [
        'Localice primero la señal principal.',
        'Considere después qué opción conserva el sentido.',
        exercise.hintSteps[2],
      ];
    }
    brokenAdvancedSpanishChapter.lessons
      .find((lesson) => lesson.kind === 'production')
      .exercises[0].prompt = 'Escribe un mensaje breve sobre el tema.';
    brokenAdvancedSpanishChapter.productionTask.speakingPrompt = (
      'Explique la situación y confirme el resultado.'
    );
    const brokenEnglishA1 = broken.find(
      (pack) => pack.language === 'en' && pack.level === 'A1',
    );
    for (const courseChapter of brokenEnglishA1.chapters) {
      for (const asset of courseChapter.readings) {
        asset.title = `${courseChapter.title}: same reading genre`;
      }
      for (const asset of courseChapter.listenings) {
        asset.title = `${courseChapter.title}: same listening genre`;
      }
    }

    const result = auditCourseCatalogV3(broken, {
      overlays,
      strictRelease: true,
      releaseTier: 'ai_beta',
      targetLanguages,
      overlayPairs,
      maxIssues: 2000,
    });
    const chapterLabel = `course-v3-en-a1:${brokenChapter.topicId}`;
    expect(result.ok).toBe(false);
    expect(result.issues).toEqual(expect.arrayContaining([
      `${chapterLabel}:duplicate_vocabulary_meaning`,
      `${chapterLabel}:duplicate_authored_text`,
      expect.stringContaining(':four_gram_overlap_gte_35_across_catalog'),
      expect.stringContaining(':duplicate_options'),
      expect.stringContaining(':missing_three_step_hints'),
      expect.stringContaining(':third_hint_leaks_model'),
      expect.stringContaining(':audio_hint_anchor_not_in_stimulus'),
      `${chapterLabel}:mastery_threshold_below_80_percent`,
      expect.stringContaining(':missing_collocations'),
      `${chapterLabel}:mastery_speaking_missing_production_evidence`,
      expect.stringContaining(':closed_audio_answer_not_in_stimulus'),
      `${chapterLabel}:mastery_recycled_stimulus`,
      `${chapterLabel}:mastery_reading_answer_not_in_stimulus`,
      `course-v3-es-a1:${brokenSpanishChapter.topicId}:spanish_rubric_contains_english_taxonomy`,
      `course-v3-es-a1:${brokenSpanishChapter.topicId}:mastery_audio_sentence_not_capitalized`,
      expect.stringContaining(':capitalization_only_variant'),
      expect.stringContaining(':collocation_repeats_headword'),
      expect.stringContaining(':formulaic_or_meta_example'),
      expect.stringContaining(':generic_lexical_example_carrier'),
      expect.stringContaining(':carrier_only_collocation'),
      expect.stringContaining(':bare_verb_missing_to'),
      `${chapterLabel}:malformed_determiner_or_article`,
      expect.stringContaining(':missing_variant_or_standard_only_status'),
      expect.stringContaining(':collocation_contains_placeholder'),
      expect.stringContaining(':collocation_repeats_full_example'),
      expect.stringContaining(':collocation_is_assessment_prompt'),
      expect.stringContaining(':generic_comprehension_distractor'),
      expect.stringContaining(':assessment_meta_distractor'),
      expect.stringContaining(':prediction_gist_share_answer'),
      `${chapterLabel}:${brokenChapter.listenings[0].id}:meta_instructional_listening_script`,
      `${chapterLabel}:${brokenChapter.listenings[0].id}:narrated_task_listening_scaffold`,
      `${chapterLabel}:${brokenChapter.listenings[0].id}:generic_or_malformed_listening_padding`,
      `${chapterLabel}:${brokenChapter.listenings[0].id}:third_person_self_narration`,
      expect.stringContaining(':static_authored_reading_mismatch'),
      expect.stringContaining(':static_authored_listening_mismatch'),
      expect.stringContaining(':meta_instructional_reading_scaffold'),
      expect.stringContaining(':comprehension_prompt_not_asset_specific'),
      expect.stringContaining(':detail_answer_not_in_authored_source'),
      `${chapterLabel}:malformed_learner_agency_can_do`,
      `${chapterLabel}:metalinguistic_production_template`,
      `${chapterLabel}:production_and_mastery_share_model`,
      'catalog:en:duplicate_pronunciation_instruction',
      expect.stringContaining(':quoted_retrieval_cue_not_in_target_language'),
      expect.stringContaining(':awkward_spanish_prediction_agreement'),
      expect.stringContaining(':advanced_spanish_default_must_be_usted'),
      expect.stringContaining(':chapter_register_differs_from_policy_default'),
      expect.stringContaining(':register_outside_chapter_policy'),
      expect.stringContaining(':usted_instruction_contains_tu_imperative'),
      expect.stringContaining(':voseo_tag_without_voseo_instruction'),
      expect.stringContaining(':advanced_production_uses_beginner_stem'),
      'course-v3-en-a1:insufficient_reading_genre_variety',
      'course-v3-en-a1:insufficient_listening_genre_variety',
    ]));
  });

  it('pins additive recycling and distinct CEFR activity distributions without changing core vocabulary IDs', () => {
    const expectedProductiveCounts = {
      A0: 18,
      A1: 25,
      A2: 32,
      B1: 41,
      B2: 42,
      C1: 48,
      C2: 51,
    };
    for (const language of ['en', 'es']) {
      for (const level of Object.keys(expectedProductiveCounts)) {
        const pack = baseCatalog.find((item) => item.language === language && item.level === level);
        for (const chapter of pack.chapters) {
          chapter.vocabulary.forEach((item, index) => {
            const ordinal = String(index + 1).padStart(2, '0');
            expect(item.id).toBe(`${language}-${chapter.topicId}-vocab-${ordinal}`);
            expect(item.conceptId).toBe(`${chapter.topicId}:${ordinal}`);
            expect(item.firstSeenIn).toBe(`${language}-${chapter.topicId}-vocabulary_form`);
            expect(item.definitionLanguage).toBe(language);
            expect(item.definition).toBe(item.meaning);
          });
          expect(new Set(chapter.vocabulary.map((item) => item.definitionType)))
            .toEqual(new Set(['authored_semantic_beta']));
          expect(new Set(chapter.vocabulary.map((item) => item.definitionFrame)))
            .toEqual(new Set(['authored_semantic_v1']));
          const recycling = chapter.lexicalRecycling;
          expect(recycling.actualRatio).toBeGreaterThanOrEqual(0.25);
          expect(recycling.actualRatio).toBeLessThanOrEqual(0.3);
          expect(recycling.items).toHaveLength(Math.ceil(chapter.vocabulary.length * 0.25));
          const exercises = chapter.lessons.flatMap((lesson) => lesson.exercises);
          const productiveCount = exercises.filter((exercise) => (
            ['productive', 'interactive', 'analytical'].includes(exercise.activityMode)
          )).length;
          expect(productiveCount).toBe(expectedProductiveCounts[level]);
          expect(new Set(exercises.map((exercise) => exercise.conceptId).filter(Boolean))).toEqual(
            new Set(recycling.items.map((item) => item.conceptId)),
          );
          if (level === 'A0') {
            expect(exercises.some((exercise) => exercise.responseType === 'long_text')).toBe(false);
          }
          if (['B1', 'B2', 'C1', 'C2'].includes(level)) {
            const everydayRatio = exercises.filter((exercise) => (
              ['everyday', 'social', 'community'].includes(exercise.scenarioDomain)
            )).length / exercises.length;
            expect(everydayRatio).toBeGreaterThanOrEqual(0.6);
          }
        }
      }
    }
  });

  it('rejects broken topology, modalities, vocabulary lifecycle, provenance, profiles, TTS, and assessment links', () => {
    const catalog = structuredClone(baseCatalog);
    const pack = catalog.find((item) => item.language === 'es' && item.level === 'A0');
    const chapter = pack.chapters[0];
    const chapterLabel = `${pack.id}:${chapter.topicId}`;

    chapter.lessons.pop();
    chapter.skillTargets = chapter.skillTargets.filter((skill) => skill !== 'writing');
    chapter.masteryCheck.requiredModalities = chapter.masteryCheck.requiredModalities
      .filter((modality) => modality !== 'speaking');
    chapter.productionTask.writingPromptKey = '';
    chapter.review.automatedChecks.push('cultural_claims_verified');

    const firstVocabulary = chapter.vocabulary[0];
    firstVocabulary.id = 'unstable-vocabulary-id';
    firstVocabulary.firstSeenIn = 'legacy-lesson';
    firstVocabulary.recycledIn = ['unknown-content-id'];
    while (chapter.vocabulary.length <= 32) {
      const index = chapter.vocabulary.length;
      const ordinal = String(index + 1).padStart(2, '0');
      chapter.vocabulary.push({
        ...structuredClone(chapter.vocabulary[1]),
        id: `${pack.language}-${chapter.topicId}-vocab-${ordinal}`,
        conceptId: `${chapter.topicId}:${ordinal}`,
        order: index + 1,
      });
    }

    pack.provenance.license = 'unknown-license';
    pack.defaultDialect = 'unsupported-dialect';

    const listening = chapter.listenings[0];
    listening.dialect = 'unsupported-dialect';
    listening.voicePolicy.language = 'en';
    listening.voicePolicy.dialect = 'unsupported-dialect';
    listening.ttsPolicy.continuityKey = 'wrong-continuity-key';
    listening.ttsPolicy.sentenceChunked = !listening.ttsPolicy.sentenceChunked;

    const comprehension = chapter.readings[0].comprehension[0];
    comprehension.assessmentRef = 'missing-private-assessment';

    const arabicPack = catalog.find((item) => item.language === 'ar' && item.level === 'A0');
    arabicPack.scripts[0].direction = 'ltr';

    const result = auditCourseCatalogV3(catalog, { overlays: baseOverlays, maxIssues: 2000 });

    expect(result.ok).toBe(false);
    expect(result.issues).toEqual(expect.arrayContaining([
      `${chapterLabel}:expected_six_lessons`,
      `${chapterLabel}:lesson_sequence_mismatch`,
      `${chapterLabel}:missing_modality_writing`,
      `${chapterLabel}:mastery_missing_modality_speaking`,
      `${chapterLabel}:missing_writing_task`,
      `${chapterLabel}:vocabulary_above_max_32`,
      `${chapterLabel}:unstable-vocabulary-id:unstable_vocabulary_id`,
      `${chapterLabel}:unstable-vocabulary-id:invalid_first_seen`,
      `${chapterLabel}:unstable-vocabulary-id:unknown_recycling_ref_unknown-content-id`,
      `${chapterLabel}:unstable-vocabulary-id:missing_reading_recycling`,
      `${chapterLabel}:unstable-vocabulary-id:missing_listening_recycling`,
      `${chapterLabel}:unstable-vocabulary-id:missing_review_recycling`,
      `${pack.id}:unsupported_license_unknown-license`,
      `${pack.id}:default_dialect_not_in_profile`,
      `${chapterLabel}:automated_check_cannot_verify_cultural_claims`,
      `${chapterLabel}:${listening.id}:dialect_not_in_profile`,
      `${chapterLabel}:${listening.id}:voice_language_mismatch`,
      `${chapterLabel}:${listening.id}:sentence_chunking_mismatch`,
      `${chapterLabel}:${listening.id}:invalid_tts_continuity_key`,
      `${pack.id}:${chapter.topicId}:${comprehension.id}:dangling_assessment_ref_missing-private-assessment`,
      `${arabicPack.id}:script_profile_mismatch`,
      `${arabicPack.id}:rtl_direction_mismatch`,
    ]));
  });

  it('blocks published target material without script, recycling, alignment, and human cultural evidence', () => {
    const catalog = structuredClone(baseCatalog);
    const packIndex = catalog.findIndex((item) => item.language === 'ja' && item.level === 'A0');
    const [pack] = catalog.splice(packIndex, 1);
    catalog.unshift(pack);
    const chapter = pack.chapters[0];
    chapter.review = publishedReview();
    chapter.vocabulary[0].recycledIn = chapter.vocabulary[0].recycledIn.filter(
      (contentId) => contentId !== chapter.productionTask.id,
    );

    for (const item of chapter.vocabulary) {
      item.surface = 'English placeholder';
      item.meaning = 'English meaning';
      item.example = 'I can use this English placeholder.';
      item.audioText = 'English placeholder';
    }
    for (const asset of chapter.readings) {
      asset.title = 'English reading';
      asset.text = 'I can read this English placeholder.';
    }
    for (const asset of chapter.listenings) {
      asset.title = 'English listening';
      asset.transcript = 'I can hear this English placeholder.';
      asset.audioText = asset.transcript;
      asset.durationSeconds = asset.durationTargetSeconds;
    }

    const result = auditCourseCatalogV3(catalog, {
      overlays: baseOverlays,
      strictRelease: true,
      maxIssues: 2000,
    });
    const chapterPrefix = `${pack.id}:${chapter.topicId}`;

    expect(result.ok).toBe(false);
    expect(result.issues).toEqual(expect.arrayContaining([
      `${chapterPrefix}:cultural_claims_require_human_reviewer`,
      expect.stringMatching(new RegExp(`^${chapterPrefix}:.*:target_script_mismatch$`)),
      expect.stringMatching(new RegExp(`^${chapterPrefix}:.*:probable_english_template_leak$`)),
      expect.stringMatching(new RegExp(`^${chapterPrefix}:.*:missing_production_recycling$`)),
      expect.stringMatching(new RegExp(`^${chapterPrefix}:.*:missing_verified_transcript_alignment$`)),
    ]));
  });

  it('checks native-target separation and native-script direction in published overlays', () => {
    const overlays = structuredClone(baseOverlays);
    const overlayIndex = overlays.findIndex((item) => (
      item.targetLanguage === 'en' && item.nativeLanguage === 'ar'
    ));
    const [overlay] = overlays.splice(overlayIndex, 1);
    overlays.unshift(overlay);
    overlay.review = publishedReview();
    const chapter = overlay.chapters[0];
    chapter.review = publishedReview();
    chapter.title = 'English title';
    chapter.instruction = 'English-only instruction';
    chapter.glossary = { term: 'English meaning' };
    chapter.questions = { question: 'English question' };
    chapter.explanations = { explanation: 'English explanation' };

    const result = auditCourseCatalogV3([], {
      overlays,
      strictRelease: true,
      maxIssues: 1000,
    });
    expect(result.issues).toContain(`${overlay.id}:${chapter.chapterId}:native_script_mismatch`);

    const separated = structuredClone(baseOverlays);
    separated[0].nativeLanguage = separated[0].targetLanguage;
    const separationResult = auditCourseCatalogV3([], {
      overlays: separated,
      maxIssues: 500,
    });
    expect(separationResult.issues).toContain(`${separated[0].id}:same_language_pair`);
  });
});
