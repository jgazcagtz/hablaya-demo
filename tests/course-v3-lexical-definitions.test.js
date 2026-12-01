import { describe, expect, it } from 'vitest';

import {
  EN_ES_LEXICAL_DEFINITIONS,
  lexicalDefinitionFor,
  validateLexicalDefinitionInventory,
} from '../content/course-v3/en-es-lexical-definitions.js';
import {
  buildCourseCatalogV3,
  buildLocaleOverlaysV3,
  publicCoursePackV3,
} from '../lib/course-v3.js';

function normalized(value) {
  return String(value || '').normalize('NFKC').toLocaleLowerCase().trim();
}

describe('Course V3.3 semantic lexical definitions', () => {
  it('provides one unique English and Spanish sense definition for every stable concept', () => {
    const validation = validateLexicalDefinitionInventory();
    expect(validation, validation.issues.join('\n')).toMatchObject({ ok: true, count: 960, issues: [] });
    expect(Object.keys(EN_ES_LEXICAL_DEFINITIONS)).toHaveLength(960);
    expect(new Set(Object.values(EN_ES_LEXICAL_DEFINITIONS).map((row) => normalized(row.en))).size)
      .toBe(960);
    expect(new Set(Object.values(EN_ES_LEXICAL_DEFINITIONS).map((row) => normalized(row.es))).size)
      .toBe(960);
  });

  it('hydrates all 1,920 EN/ES vocabulary rows without leaking learner-language data', () => {
    const catalog = buildCourseCatalogV3().filter((pack) => ['en', 'es'].includes(pack.language));
    const vocabulary = catalog.flatMap((pack) => pack.chapters.flatMap((chapter) => chapter.vocabulary));
    expect(vocabulary).toHaveLength(1_920);
    for (const item of vocabulary) {
      expect(item.definition).toBe(lexicalDefinitionFor(item.conceptId, item.definitionLanguage));
      expect(item.definition).toBe(item.meaning);
      expect(item.definitionType).toBe('authored_semantic_beta');
      expect(item.definitionFrame).toBe('authored_semantic_v1');
      expect(normalized(item.definition)).not.toBe(normalized(item.surface));
      expect(normalized(item.definition)).not.toBe(normalized(item.example));
      expect((item.collocations || []).map(normalized)).not.toContain(normalized(item.definition));
    }
    const publicJson = JSON.stringify(catalog.map((pack) => publicCoursePackV3(pack)));
    expect(publicJson).not.toMatch(/nativeGloss|definitionPair|oppositeDefinition|"gloss"/);
  });

  it('keeps reciprocal learner-language glosses in overlays only', () => {
    const catalog = buildCourseCatalogV3().filter((pack) => ['en', 'es'].includes(pack.language));
    const overlays = buildLocaleOverlaysV3().filter((overlay) => (
      (overlay.targetLanguage === 'en' && overlay.nativeLanguage === 'es')
      || (overlay.targetLanguage === 'es' && overlay.nativeLanguage === 'en')
    ));
    expect(overlays).toHaveLength(2);
    for (const overlay of overlays) {
      const targetPacks = catalog.filter((pack) => pack.language === overlay.targetLanguage);
      const nativePacks = catalog.filter((pack) => pack.language === overlay.nativeLanguage);
      const nativeByConcept = new Map(nativePacks.flatMap((pack) => pack.chapters)
        .flatMap((chapter) => chapter.vocabulary)
        .map((item) => [item.conceptId, item.surface]));
      for (const chapter of targetPacks.flatMap((pack) => pack.chapters)) {
        const overlayChapter = overlay.chapters.find((item) => item.chapterId === chapter.topicId);
        for (const item of chapter.vocabulary) {
          expect(overlayChapter.glossary[item.surface]).toBe(nativeByConcept.get(item.conceptId));
        }
      }
    }
  });

  it('rejects missing, generic, duplicate, and cross-language inventory shapes', () => {
    const base = structuredClone(EN_ES_LEXICAL_DEFINITIONS);
    const ids = Object.keys(base);
    delete base[ids[0]];
    base[ids[1]].en = 'The person, place, object, or concept named in an example.';
    base[ids[3]].es = base[ids[2]].es;
    base[ids[4]].gloss = 'must stay in an overlay';
    const validation = validateLexicalDefinitionInventory({ inventory: base });
    expect(validation.ok).toBe(false);
    expect(validation.issues).toEqual(expect.arrayContaining([
      'definition_count:959:expected_960',
      `${ids[1]}:en:generic_definition`,
      `${ids[3]}:es:duplicate_of:${ids[2]}`,
      `${ids[4]}:invalid_definition_fields`,
    ]));
  });
});
