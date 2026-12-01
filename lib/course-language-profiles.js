import { ALLOWED_LANGS, LANGUAGES } from './languages.js';
import { HABLAYA_LEVELS } from './levels.js';

export const COURSE_LANGUAGE_PROFILE_VERSION = '3.0.0';

const STANDARD_PRONUNCIATION = Object.freeze({
  mode: 'segmental_and_fluency',
  canAwardMastery: true,
  excludedEvidence: [],
});

const PROFILES = {
  es: {
    nativeName: 'Español',
    scripts: [{ id: 'latin', direction: 'ltr', primary: true }],
    defaultDialect: 'neutral',
    dialects: ['neutral', 'mexico', 'spain', 'rioplatense'],
    registers: ['tú', 'usted', 'voseo'],
    transliterationPolicy: 'never',
    grammarPriorities: ['ser/estar', 'gender and agreement', 'past contrasts', 'object pronouns', 'subjunctive'],
    phonologyPriorities: ['five-vowel system', 'tap and trill', 'syllable stress', 'connected speech'],
    pragmatics: ['regional address forms', 'polite requests', 'turn-taking across varieties'],
  },
  en: {
    nativeName: 'English',
    scripts: [{ id: 'latin', direction: 'ltr', primary: true }],
    defaultDialect: 'us',
    dialects: ['us', 'uk', 'australian'],
    registers: ['casual', 'neutral', 'formal'],
    transliterationPolicy: 'never',
    grammarPriorities: ['articles', 'tense and aspect', 'modality', 'phrasal verbs', 'information structure'],
    phonologyPriorities: ['spelling-sound relations', 'word stress', 'sentence rhythm', 'connected speech'],
    pragmatics: ['softening requests', 'small talk', 'register across major varieties'],
  },
  pt: {
    nativeName: 'Português',
    scripts: [{ id: 'latin', direction: 'ltr', primary: true }],
    defaultDialect: 'brazil',
    dialects: ['brazil', 'portugal'],
    registers: ['casual', 'neutral', 'formal'],
    transliterationPolicy: 'never',
    grammarPriorities: ['gender and agreement', 'contractions', 'clitics', 'past contrasts', 'subjunctive'],
    phonologyPriorities: ['nasal vowels', 'open and closed vowels', 'rhythm', 'connected speech'],
    pragmatics: ['address forms', 'Brazilian and European usage', 'polite requests'],
  },
  fr: {
    nativeName: 'Français',
    scripts: [{ id: 'latin', direction: 'ltr', primary: true }],
    defaultDialect: 'france',
    dialects: ['france', 'quebec', 'african'],
    registers: ['tu', 'vous', 'formal'],
    transliterationPolicy: 'never',
    grammarPriorities: ['articles and gender', 'agreement', 'tense and aspect', 'pronoun order', 'mood'],
    phonologyPriorities: ['vowel contrasts', 'liaison', 'elision', 'phrase-final stress'],
    pragmatics: ['tu/vous choice', 'regional comprehension', 'polite disagreement'],
  },
  it: {
    nativeName: 'Italiano',
    scripts: [{ id: 'latin', direction: 'ltr', primary: true }],
    defaultDialect: 'standard',
    dialects: ['standard'],
    registers: ['tu', 'Lei', 'formal'],
    transliterationPolicy: 'never',
    grammarPriorities: ['gender and agreement', 'clitics', 'past contrasts', 'prepositions', 'subjunctive'],
    phonologyPriorities: ['gemination', 'open and closed vowels', 'word stress', 'intonation'],
    pragmatics: ['tu/Lei choice', 'polite service encounters', 'regional awareness'],
  },
  de: {
    nativeName: 'Deutsch',
    scripts: [{ id: 'latin', direction: 'ltr', primary: true }],
    defaultDialect: 'germany',
    dialects: ['germany', 'austria', 'switzerland'],
    registers: ['du', 'Sie', 'formal'],
    transliterationPolicy: 'never',
    grammarPriorities: ['gender and cases', 'V2 word order', 'verb-final clauses', 'separable verbs', 'modal particles'],
    phonologyPriorities: ['vowel length', 'ich/ach sounds', 'final devoicing', 'sentence stress'],
    pragmatics: ['du/Sie choice', 'regional standard forms', 'directness and softening'],
  },
  ja: {
    nativeName: '日本語',
    scripts: [
      { id: 'hiragana', direction: 'ltr', primary: true },
      { id: 'katakana', direction: 'ltr', primary: false },
      { id: 'kanji', direction: 'ltr', primary: false },
    ],
    defaultDialect: 'standard',
    dialects: ['standard'],
    registers: ['casual', 'polite', 'keigo'],
    transliterationPolicy: 'A0_support_then_fade',
    grammarPriorities: ['particles', 'counters', 'verb and adjective forms', 'clause linking', 'honorific language'],
    phonologyPriorities: ['mora timing', 'long vowels', 'geminate consonants', 'careful pitch-accent awareness'],
    pragmatics: ['speech levels', 'ellipsis', 'inside/outside-group language'],
  },
  zh: {
    nativeName: '中文',
    scripts: [
      { id: 'simplified', direction: 'ltr', primary: true },
      { id: 'traditional', direction: 'ltr', primary: false },
      { id: 'pinyin', direction: 'ltr', primary: false },
    ],
    defaultDialect: 'mandarin_simplified',
    dialects: ['mandarin_simplified', 'mandarin_traditional'],
    registers: ['casual', 'neutral', 'formal'],
    transliterationPolicy: 'pinyin_A0_A1_then_optional',
    grammarPriorities: ['basic word order', 'classifiers', 'aspect particles', 'complements', 'topic-comment structure'],
    phonologyPriorities: ['initials and finals', 'four tones and neutral tone', 'tone sandhi', 'prosodic phrasing'],
    pragmatics: ['address terms', 'polite mitigation', 'simplified/traditional literacy'],
    pronunciationScoring: {
      mode: 'segmental_only',
      canAwardMastery: false,
      excludedEvidence: ['tone contour', 'tone sandhi accuracy'],
      disclosureKey: 'course.pronunciation.tones_not_scored',
    },
  },
  ko: {
    nativeName: '한국어',
    scripts: [{ id: 'hangul', direction: 'ltr', primary: true }],
    defaultDialect: 'standard',
    dialects: ['standard'],
    registers: ['casual', 'polite', 'formal'],
    transliterationPolicy: 'A0_support_then_remove',
    grammarPriorities: ['particles', 'verb endings', 'speech levels', 'clause linking', 'honorifics'],
    phonologyPriorities: ['Hangul-sound mapping', 'batchim', 'sound changes', 'rhythm'],
    pragmatics: ['age and status', 'speech-level choice', 'honorific reference'],
  },
  ar: {
    nativeName: 'العربية',
    scripts: [{ id: 'arabic', direction: 'rtl', primary: true }],
    defaultDialect: 'msa',
    dialects: ['msa', 'gulf', 'levantine', 'egyptian', 'maghrebi'],
    registers: ['colloquial', 'neutral', 'formal'],
    transliterationPolicy: 'A0_optional_then_fade',
    grammarPriorities: ['gender and number', 'root-pattern morphology', 'construct phrases', 'verb forms', 'case awareness'],
    phonologyPriorities: ['emphatic consonants', 'pharyngeals', 'vowel length', 'word stress'],
    pragmatics: ['diglossia', 'dialect/MSA boundaries', 'formulaic politeness'],
  },
  hi: {
    nativeName: 'हिन्दी',
    scripts: [{ id: 'devanagari', direction: 'ltr', primary: true }],
    defaultDialect: 'standard',
    dialects: ['standard'],
    registers: ['casual', 'polite', 'honorific'],
    transliterationPolicy: 'A0_support_then_fade',
    grammarPriorities: ['gender and agreement', 'postpositions', 'aspect', 'perfective alignment', 'complex predicates'],
    phonologyPriorities: ['aspiration', 'retroflex/dental contrast', 'vowel length', 'Devanagari-sound mapping'],
    pragmatics: ['तू/तुम/आप choice', 'honorific agreement', 'formal and colloquial vocabulary'],
  },
  nl: {
    nativeName: 'Nederlands',
    scripts: [{ id: 'latin', direction: 'ltr', primary: true }],
    defaultDialect: 'netherlands',
    dialects: ['netherlands', 'flemish'],
    registers: ['casual', 'neutral', 'formal'],
    transliterationPolicy: 'never',
    grammarPriorities: ['de/het nouns', 'verb-second order', 'separable verbs', 'subordinate clauses', 'modal particles'],
    phonologyPriorities: ['vowel length', 'diphthongs', 'g/ch variants', 'word stress'],
    pragmatics: ['je/u choice', 'Netherlands/Flemish usage', 'conversational directness'],
  },
  pl: {
    nativeName: 'Polski',
    scripts: [{ id: 'latin', direction: 'ltr', primary: true }],
    defaultDialect: 'standard',
    dialects: ['standard'],
    registers: ['informal', 'polite', 'formal'],
    transliterationPolicy: 'never',
    grammarPriorities: ['gender', 'cases', 'verbal aspect', 'numerals', 'flexible word order'],
    phonologyPriorities: ['consonant clusters', 'sibilant series', 'penultimate stress', 'voicing assimilation'],
    pragmatics: ['Pan/Pani forms', 'aspect in requests', 'formal address'],
  },
  tr: {
    nativeName: 'Türkçe',
    scripts: [{ id: 'latin', direction: 'ltr', primary: true }],
    defaultDialect: 'standard',
    dialects: ['standard'],
    registers: ['casual', 'polite', 'formal'],
    transliterationPolicy: 'never',
    grammarPriorities: ['vowel harmony', 'agglutination', 'cases', 'non-finite clauses', 'evidentiality'],
    phonologyPriorities: ['vowel harmony', 'soft g', 'consonant alternations', 'word stress'],
    pragmatics: ['sen/siz choice', 'evidential stance', 'polite requests'],
  },
  id: {
    nativeName: 'Bahasa Indonesia',
    scripts: [{ id: 'latin', direction: 'ltr', primary: true }],
    defaultDialect: 'standard',
    dialects: ['standard', 'colloquial'],
    registers: ['colloquial', 'neutral', 'formal'],
    transliterationPolicy: 'never',
    grammarPriorities: ['word order', 'affixation', 'reduplication', 'voice', 'relative clauses'],
    phonologyPriorities: ['spelling-sound mapping', 'schwa', 'word stress', 'natural reductions'],
    pragmatics: ['formal/colloquial alternation', 'address terms', 'inclusive politeness'],
  },
  ru: {
    nativeName: 'Русский',
    scripts: [{ id: 'cyrillic', direction: 'ltr', primary: true }],
    defaultDialect: 'standard',
    dialects: ['standard'],
    registers: ['casual', 'polite', 'formal'],
    transliterationPolicy: 'A0_support_then_remove',
    grammarPriorities: ['gender and cases', 'verbal aspect', 'verbs of motion', 'participles', 'information structure'],
    phonologyPriorities: ['Cyrillic-sound mapping', 'lexical stress', 'vowel reduction', 'palatalization'],
    pragmatics: ['ты/вы choice', 'name and patronymic', 'aspect in politeness'],
  },
};

function normalizeProfile(code, source) {
  const language = LANGUAGES[code];
  const pronunciationScoring = source.pronunciationScoring || STANDARD_PRONUNCIATION;
  return Object.freeze({
    schema: 'CourseLanguageProfileV3',
    version: COURSE_LANGUAGE_PROFILE_VERSION,
    code,
    englishName: language.english,
    nativeName: source.nativeName,
    rtl: Boolean(language.rtl),
    scripts: Object.freeze(source.scripts.map((script) => Object.freeze({ ...script }))),
    defaultDialect: source.defaultDialect,
    dialects: Object.freeze([...source.dialects]),
    registers: Object.freeze([...source.registers]),
    transliterationPolicy: source.transliterationPolicy,
    grammarPriorities: Object.freeze([...source.grammarPriorities]),
    phonologyPriorities: Object.freeze([...source.phonologyPriorities]),
    pragmatics: Object.freeze([...source.pragmatics]),
    pronunciationScoring: Object.freeze({
      ...pronunciationScoring,
      excludedEvidence: Object.freeze([...(pronunciationScoring.excludedEvidence || [])]),
    }),
  });
}

export const COURSE_LANGUAGE_PROFILES = Object.freeze(Object.fromEntries(
  ALLOWED_LANGS.map((code) => [code, normalizeProfile(code, PROFILES[code])]),
));

export function courseLanguageProfile(code) {
  return COURSE_LANGUAGE_PROFILES[String(code || '').trim().toLowerCase()] || null;
}

export function courseLanguageFocus(code, level) {
  const profile = courseLanguageProfile(code);
  const normalizedLevel = String(level || '').trim().toUpperCase();
  const levelIndex = HABLAYA_LEVELS.indexOf(normalizedLevel);
  if (!profile || levelIndex < 0) return null;
  const selectFocus = (items, offset = 0) => {
    const values = Array.isArray(items) ? items : [];
    if (!values.length) return [];
    const primaryIndex = Math.min(values.length - 1, Math.floor((levelIndex + offset) * values.length / HABLAYA_LEVELS.length));
    const priorIndex = Math.max(0, primaryIndex - 1);
    return [...new Set([values[priorIndex], values[primaryIndex]])];
  };
  return {
    language: profile.code,
    level: normalizedLevel,
    scripts: profile.scripts.map((script) => script.id),
    transliterationPolicy: profile.transliterationPolicy,
    grammar: selectFocus(profile.grammarPriorities),
    phonology: selectFocus(profile.phonologyPriorities, 1),
    pragmatics: selectFocus(profile.pragmatics, 2),
    registers: [...profile.registers],
    dialects: [...profile.dialects],
    pronunciationScoring: { ...profile.pronunciationScoring },
  };
}

export function validateCourseLanguageProfiles() {
  const issues = [];
  const codes = Object.keys(COURSE_LANGUAGE_PROFILES);
  for (const code of ALLOWED_LANGS) {
    const profile = COURSE_LANGUAGE_PROFILES[code];
    if (!profile) {
      issues.push(`${code}:missing_profile`);
      continue;
    }
    if (!profile.scripts.length) issues.push(`${code}:missing_script_policy`);
    if (!profile.dialects.includes(profile.defaultDialect)) issues.push(`${code}:invalid_default_dialect`);
    if (!profile.grammarPriorities.length) issues.push(`${code}:missing_grammar_priorities`);
    if (!profile.phonologyPriorities.length) issues.push(`${code}:missing_phonology_priorities`);
    if (!profile.registers.length) issues.push(`${code}:missing_register_policy`);
    if (profile.rtl !== profile.scripts.some((script) => script.direction === 'rtl')) {
      issues.push(`${code}:direction_mismatch`);
    }
  }
  for (const code of codes) {
    if (!ALLOWED_LANGS.includes(code)) issues.push(`${code}:unsupported_profile`);
  }
  return { ok: issues.length === 0, issues };
}
