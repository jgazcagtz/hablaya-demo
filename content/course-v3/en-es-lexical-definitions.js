import {
  EN_ES_LEXICAL_DEFINITIONS_FOUNDATION,
} from './en-es-lexical-definitions-foundation.js';
import {
  EN_ES_LEXICAL_DEFINITIONS_INTERMEDIATE,
} from './en-es-lexical-definitions-intermediate.js';
import {
  EN_ES_LEXICAL_DEFINITIONS_ADVANCED,
} from './en-es-lexical-definitions-advanced.js';

const GENERIC_DEFINITION_RE = /(?:person, place, object, or concept|contextual idea|action performed in the example|persona, el lugar, el objeto o el concepto|idea contextual|acción realizada en el ejemplo)/iu;

export const EN_ES_LEXICAL_DEFINITIONS = Object.freeze({
  ...EN_ES_LEXICAL_DEFINITIONS_FOUNDATION,
  ...EN_ES_LEXICAL_DEFINITIONS_INTERMEDIATE,
  ...EN_ES_LEXICAL_DEFINITIONS_ADVANCED,
});

export function lexicalDefinitionFor(conceptId, language) {
  const normalizedConceptId = String(conceptId || '').trim();
  const normalizedLanguage = String(language || '').trim().toLowerCase();
  const record = EN_ES_LEXICAL_DEFINITIONS[normalizedConceptId];
  const definition = String(record?.[normalizedLanguage] || '').trim();
  if (!definition) {
    throw new TypeError(`Missing ${normalizedLanguage || 'unknown'} lexical definition for ${normalizedConceptId || '(empty)'}`);
  }
  return definition;
}

export function validateLexicalDefinitionInventory({
  inventory = EN_ES_LEXICAL_DEFINITIONS,
  expectedConcepts = 960,
} = {}) {
  const issues = [];
  const entries = Object.entries(inventory || {});
  if (entries.length !== expectedConcepts) {
    issues.push(`definition_count:${entries.length}:expected_${expectedConcepts}`);
  }
  const seen = { en: new Map(), es: new Map() };
  for (const [conceptId, record] of entries) {
    if (!/^[a-z0-9-]+:\d{2}$/u.test(conceptId)) issues.push(`${conceptId}:invalid_concept_id`);
    const fields = Object.keys(record || {}).sort();
    if (fields.join(',') !== 'en,es') issues.push(`${conceptId}:invalid_definition_fields`);
    for (const language of ['en', 'es']) {
      const definition = String(record?.[language] || '').trim();
      const label = `${conceptId}:${language}`;
      if (definition.length < 18 || definition.length > 240) issues.push(`${label}:invalid_length`);
      if (!/[.!?…]$/u.test(definition)) issues.push(`${label}:missing_terminal_punctuation`);
      if (GENERIC_DEFINITION_RE.test(definition)) issues.push(`${label}:generic_definition`);
      const normalized = definition.normalize('NFKC').toLocaleLowerCase();
      const previous = seen[language].get(normalized);
      if (previous && previous !== conceptId) issues.push(`${label}:duplicate_of:${previous}`);
      else if (normalized) seen[language].set(normalized, conceptId);
    }
  }
  return { ok: issues.length === 0, count: entries.length, issues };
}

const inventoryValidation = validateLexicalDefinitionInventory();
if (!inventoryValidation.ok) {
  throw new TypeError(`Invalid EN/ES lexical definition inventory: ${inventoryValidation.issues.slice(0, 20).join(', ')}`);
}
