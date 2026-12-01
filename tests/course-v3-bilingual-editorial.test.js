import { describe, expect, it } from 'vitest';

import {
  EN_ES_AUTHENTIC_DETAILS,
  EN_ES_TOPIC_LEXIS,
} from '../content/course-v3/en-es-authentic-details.js';
import { TOPIC_SCENARIOS } from '../content/course-v3/en-es-scenarios.js';
import { EN_ES_LEXICAL_EXAMPLES_FOUNDATION } from '../content/course-v3/en-es-lexical-examples-foundation.js';
import { EN_ES_LEXICAL_EXAMPLES_INTERMEDIATE } from '../content/course-v3/en-es-lexical-examples-intermediate.js';
import { EN_ES_LEXICAL_EXAMPLES_ADVANCED } from '../content/course-v3/en-es-lexical-examples-advanced.js';
import { HABLAYA_LEVELS } from '../lib/levels.js';
import { topicsForLevel } from '../lib/curriculum.js';
import {
  buildCoursePackV3,
  privateAssessmentBundleV3,
  publicCoursePackV3,
} from '../lib/course-v3.js';

function normalizedCorpus() {
  return JSON.stringify({
    scenarios: TOPIC_SCENARIOS,
    details: EN_ES_AUTHENTIC_DETAILS,
    lexis: EN_ES_TOPIC_LEXIS,
  }).normalize('NFKC').toLocaleLowerCase('es');
}

const STATIC_LEXICAL_EXAMPLES = Object.freeze({
  ...EN_ES_LEXICAL_EXAMPLES_FOUNDATION,
  ...EN_ES_LEXICAL_EXAMPLES_INTERMEDIATE,
  ...EN_ES_LEXICAL_EXAMPLES_ADVANCED,
});

const OLD_GENERIC_LEXICAL_CARRIER = /next practical step|beside the agreed action|information already confirmed|person responsible for it|becomes important when|at the moment it is needed|siguiente paso práctico|junto a la acción acordada|información ya confirmada|y en la persona responsable|cobra importancia|en el momento adecuado/iu;

function normalizedLexical(value) {
  return String(value || '').normalize('NFC').toLocaleLowerCase();
}
describe('Course V3 bilingual editorial contract', () => {
  it('preserves one five-part scenario and six authored details per locale and topic', () => {
    expect(Object.keys(TOPIC_SCENARIOS)).toEqual(Object.keys(EN_ES_AUTHENTIC_DETAILS));
    expect(Object.keys(EN_ES_TOPIC_LEXIS)).toEqual(Object.keys(EN_ES_AUTHENTIC_DETAILS));

    for (const topicId of Object.keys(TOPIC_SCENARIOS)) {
      expect(TOPIC_SCENARIOS[topicId].en, `${topicId} English scenario`).toHaveLength(5);
      expect(TOPIC_SCENARIOS[topicId].es, `${topicId} Spanish scenario`).toHaveLength(5);
      expect(EN_ES_AUTHENTIC_DETAILS[topicId].en, `${topicId} English details`).toHaveLength(6);
      expect(EN_ES_AUTHENTIC_DETAILS[topicId].es, `${topicId} Spanish details`).toHaveLength(6);
      expect(EN_ES_TOPIC_LEXIS[topicId], `${topicId} bilingual lexis`).toHaveLength(10);
    }
  });

  it('keeps corrected Spanish calques and agreement defects out of learner-visible data', () => {
    const corpus = normalizedCorpus();
    const forbiddenPhrases = [
      'llevar una reunión',
      'alargó algunos repartos',
      'una escalada de un proyecto',
      'una derivación formal de un proyecto',
      'resistencia sobre un asunto',
      'más controlado',
      'confianza de entrega',
      'registro neutral',
      'mover la fecha',
      'presionar el presupuesto',
      'zona de descenso accesible',
      'de serena seguridad',
    ];

    for (const phrase of forbiddenPhrases) {
      expect(corpus, `forbidden learner-visible phrase: ${phrase}`).not.toContain(phrase);
    }
  });

  it('keeps beginner actors explicit at the point where they repair a misunderstanding', () => {
    expect(EN_ES_AUTHENTIC_DETAILS['a0-greetings'].en[5]).toMatch(/^Amir uses\b/);
    expect(EN_ES_AUTHENTIC_DETAILS['a0-numbers-time'].en[1]).toContain('hears “thirty”');
    expect(EN_ES_AUTHENTIC_DETAILS['a1-simple-plans'].en[1]).toContain('their planned walk');
  });

  it('keeps grammar agreement and register-aware culture guidance correct in every chapter', () => {
    const checkedChapters = { en: 0, es: 0 };

    for (const language of ['en', 'es']) {
      for (const level of HABLAYA_LEVELS) {
        const pack = buildCoursePackV3({ language, level });
        for (const chapter of pack.chapters) {
          const context = `${language}:${level}:${chapter.topicId}`;

          if (level === 'A0') {
            expect(chapter.grammarInstruction, `${context}:supported-phrase`)
              .toContain(chapter.lessons[0].scaffold.currentPhrase.target);
            expect(chapter.lessons.every((lesson) => lesson.scaffold.phraseSet.length <= 5)).toBe(true);
          } else if (language === 'en') {
            expect(chapter.grammarInstruction, `${context}:grammar-agreement`)
              .toContain(' organize ');
            expect(chapter.grammarInstruction, `${context}:retired-grammar-agreement`)
              .not.toContain(' organizes ');
            expect(chapter.cultureInstruction, `${context}:communicative-goal`)
              .toContain('to support this communicative goal:');
            expect(chapter.cultureInstruction, `${context}:retired-purpose-construction`)
              .not.toContain('to the purpose of');
          } else {
            expect(chapter.grammarInstruction, `${context}:grammar-agreement`)
              .toContain(' organizan ');
            expect(chapter.grammarInstruction, `${context}:retired-grammar-agreement`)
              .not.toContain(' organiza ');

            const contrastImperative = chapter.register === 'usted'
              ? 'Contraste'
              : chapter.register === 'voseo'
                ? 'Contrastá'
                : 'Contrasta';
            expect(chapter.cultureInstruction, `${context}:register-imperative`)
              .toContain(contrastImperative);
          }

          checkedChapters[language] += 1;
        }
      }
    }

    expect(checkedChapters).toEqual({ en: 42, es: 42 });
  });

  it('materializes every static lexical row byte-for-byte with stable topic ordinals', () => {
    const activeTopics = HABLAYA_LEVELS.flatMap((level) => topicsForLevel(level));
    expect(Object.keys(STATIC_LEXICAL_EXAMPLES).sort()).toEqual(
      activeTopics.map((topic) => topic.topicId).sort(),
    );

    let localeEntryCount = 0;
    for (const language of ['en', 'es']) {
      for (const level of HABLAYA_LEVELS) {
        const pack = buildCoursePackV3({ language, level });
        for (const chapter of pack.chapters) {
          const rows = STATIC_LEXICAL_EXAMPLES[chapter.topicId];
          expect(rows, `${language}:${level}:${chapter.topicId}`).toHaveLength(chapter.vocabulary.length);
          chapter.vocabulary.forEach((item, index) => {
            const expected = rows[index][language];
            expect(item.surface, `${item.id}:surface`).toBe(expected.surface);
            expect(item.example, `${item.id}:example`).toBe(expected.example);
            expect(item.collocations, `${item.id}:collocations`).toEqual(expected.collocations);
            expect(item.collocations).toHaveLength(2);
            localeEntryCount += 1;
          });
        }
      }
    }
    expect(localeEntryCount).toBe(1920);

    const enErrands = buildCoursePackV3({ language: 'en', level: 'A2' })
      .chapters.find((chapter) => chapter.topicId === 'a2-errands-services');
    const esErrands = buildCoursePackV3({ language: 'es', level: 'A2' })
      .chapters.find((chapter) => chapter.topicId === 'a2-errands-services');
    expect(enErrands.vocabulary.slice(0, 4).map((item) => item.surface))
      .toEqual(['address', 'sender', 'package', 'postal code']);
    expect(esErrands.vocabulary.slice(0, 4).map((item) => item.surface))
      .toEqual(['dirección', 'remitente', 'paquete', 'código postal']);
  });

  it('keeps static examples and collocations grounded, unique, and free of retired carriers', () => {
    for (const [topicId, rows] of Object.entries(STATIC_LEXICAL_EXAMPLES)) {
      for (const language of ['en', 'es']) {
        const seenExamples = new Set();
        rows.forEach((row, index) => {
          const usage = row[language];
          const surface = normalizedLexical(usage.surface);
          const example = normalizedLexical(usage.example);
          expect(example, `${topicId}:${language}:${index + 1}:example-grounding`).toContain(surface);
          expect(OLD_GENERIC_LEXICAL_CARRIER.test(usage.example), `${topicId}:${language}:${index + 1}:carrier`).toBe(false);
          expect(seenExamples.has(example), `${topicId}:${language}:${index + 1}:duplicate-example`).toBe(false);
          seenExamples.add(example);
          expect(usage.collocations).toHaveLength(2);
          usage.collocations.forEach((collocation) => {
            expect(normalizedLexical(collocation), `${topicId}:${language}:${index + 1}:collocation-grounding`)
              .toContain(surface);
            expect(OLD_GENERIC_LEXICAL_CARRIER.test(collocation), `${topicId}:${language}:${index + 1}:collocation-carrier`)
              .toBe(false);
          });
        });
      }
    }
  });

  it('keeps mapped model responses private while preserving all 1920 authored vocabulary assessments', () => {
    let checked = 0;
    for (const language of ['en', 'es']) {
      for (const level of HABLAYA_LEVELS) {
        const pack = buildCoursePackV3({ language, level });
        const bundle = privateAssessmentBundleV3(pack);
        const publicPack = publicCoursePackV3(pack);
        expect(JSON.stringify(publicPack)).not.toMatch(/"assessment"\s*:/u);
        for (const chapter of pack.chapters) {
          for (const item of chapter.vocabulary) {
            expect(bundle.items[item.id]?.modelResponse, `${item.id}:private-model`).toBe(item.example);
            checked += 1;
          }
        }
      }
    }
    expect(checked).toBe(1920);
  });
});
