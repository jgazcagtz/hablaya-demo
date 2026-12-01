// Single source of truth for languages HablaYa supports.
//
// Adding a language used to require editing 7 separate files (each api/* that
// validated `language`/`nativeLanguage`, plus app/components/langPicker.js).
// Now: add an entry here, ship voice IDs in env, translate i18n/<code>.json,
// done.
//
// Tier conventions:
//   tier 1 — fully supported (UI translation + ElevenLabs voice + tested prompts)
//   tier 2 — voice + prompts ready, i18n in progress
//   tier 3 — experimental: AI-only voice (no ElevenLabs), text-first
//
// `sttCode` is the speech-to-text language hint; usually the same as `code`
// but some languages (e.g. zh = Mandarin) need an explicit map.
//
// `rtl` flips the layout direction for Arabic / Hebrew / Persian.
//
// `tonal` flags Mandarin / Vietnamese / Thai / Cantonese — the pronunciation
// scorer (api/pronunciation.js) currently uses Levenshtein-on-transcripts and
// does not measure pitch. Use this flag in the UI to surface a "tone scoring
// is beta" badge on practice screens until the pitch-extraction pipeline ships.
//
// `features` declares what works for that language so the UI can gate cleanly:
//   lessons        — has plan generation tested and producing useful output
//   voice          — ElevenLabs TTS voice ID is configured
//   pronunciation  — STT segmentation works well + scoring is meaningful
//   tonalScoring   — pitch-aware scoring (none today; placeholder for the future)

export const LANGUAGES = {
  // ============================================================
  // FOUNDING 5 — original launch set, voice + pronunciation tested
  // ============================================================
  es: {
    code: 'es', english: 'Spanish',    name: 'Español',    icon: 'language-es',
    tier: 1, sttCode: 'es', rtl: false, tonal: false,
    voiceEnv: 'ELEVENLABS_VOICE_ID_ES',
    features: { lessons: true, voice: true, pronunciation: true, tonalScoring: false },
  },
  en: {
    code: 'en', english: 'English',    name: 'English',    icon: 'language-en',
    tier: 1, sttCode: 'en', rtl: false, tonal: false,
    voiceEnv: 'ELEVENLABS_VOICE_ID_EN',
    features: { lessons: true, voice: true, pronunciation: true, tonalScoring: false },
  },
  pt: {
    code: 'pt', english: 'Portuguese', name: 'Português',  icon: 'language-pt',
    tier: 1, sttCode: 'pt', rtl: false, tonal: false,
    voiceEnv: 'ELEVENLABS_VOICE_ID_PT',
    features: { lessons: true, voice: true, pronunciation: true, tonalScoring: false },
  },
  fr: {
    code: 'fr', english: 'French',     name: 'Français',   icon: 'language-fr',
    tier: 1, sttCode: 'fr', rtl: false, tonal: false,
    voiceEnv: 'ELEVENLABS_VOICE_ID_FR',
    features: { lessons: true, voice: true, pronunciation: true, tonalScoring: false },
  },
  it: {
    code: 'it', english: 'Italian',    name: 'Italiano',   icon: 'language-it',
    tier: 1, sttCode: 'it', rtl: false, tonal: false,
    voiceEnv: 'ELEVENLABS_VOICE_ID_IT',
    features: { lessons: true, voice: true, pronunciation: true, tonalScoring: false },
  },
  // ============================================================
  // EXPANSION 11 — backend ready, ElevenLabs voice IDs configurable.
  // Landing/dashboard-critical UI copy is localized; longer lesson copy can
  // still fall back to English until native-speaker parity lands.
  // ============================================================
  de: {
    code: 'de', english: 'German',     name: 'Deutsch',    icon: 'language-de',
    tier: 1, sttCode: 'de', rtl: false, tonal: false,
    voiceEnv: 'ELEVENLABS_VOICE_ID_DE',
    features: { lessons: true, voice: true, pronunciation: true, tonalScoring: false },
  },
  ja: {
    code: 'ja', english: 'Japanese',   name: '日本語',      icon: 'language-ja',
    // Scribe accepts 'ja'. Pitch-accent is a real pedagogical concern but is
    // not "tonal" in the Mandarin sense — leave tonal=false; pronunciation
    // grading via Levenshtein still gives useful segmental feedback.
    tier: 1, sttCode: 'ja', rtl: false, tonal: false,
    voiceEnv: 'ELEVENLABS_VOICE_ID_JA',
    features: { lessons: true, voice: true, pronunciation: true, tonalScoring: false },
  },
  zh: {
    code: 'zh', english: 'Mandarin',   name: '中文',        icon: 'language-zh',
    // Scribe accepts 'zh' (defaults to Mandarin). Tonal=true triggers a
    // "tone scoring is beta" UI note in karaoke/mirror because the current
    // pronunciation scorer (STT transcription + Levenshtein) measures
    // segmental accuracy only — pitch contour analysis is a planned upgrade.
    tier: 1, sttCode: 'zh', rtl: false, tonal: true,
    voiceEnv: 'ELEVENLABS_VOICE_ID_ZH',
    features: { lessons: true, voice: true, pronunciation: true, tonalScoring: false },
  },
  ko: {
    code: 'ko', english: 'Korean',     name: '한국어',      icon: 'language-ko',
    tier: 1, sttCode: 'ko', rtl: false, tonal: false,
    voiceEnv: 'ELEVENLABS_VOICE_ID_KO',
    features: { lessons: true, voice: true, pronunciation: true, tonalScoring: false },
  },
  ar: {
    code: 'ar', english: 'Arabic',     name: 'العربية',    icon: 'language-ar',
    // RTL flips the chat / story / vocab layouts via `dir="rtl"` on the body
    // when ar is the active source OR target language. Modern Standard Arabic
    // assumed; dialect tuning lives in the system prompt per learner choice.
    tier: 1, sttCode: 'ar', rtl: true,  tonal: false,
    voiceEnv: 'ELEVENLABS_VOICE_ID_AR',
    features: { lessons: true, voice: true, pronunciation: true, tonalScoring: false },
  },
  hi: {
    code: 'hi', english: 'Hindi',      name: 'हिन्दी',      icon: 'language-hi',
    tier: 1, sttCode: 'hi', rtl: false, tonal: false,
    voiceEnv: 'ELEVENLABS_VOICE_ID_HI',
    features: { lessons: true, voice: true, pronunciation: true, tonalScoring: false },
  },
  nl: {
    code: 'nl', english: 'Dutch',      name: 'Nederlands',  icon: 'language-nl',
    tier: 1, sttCode: 'nl', rtl: false, tonal: false,
    voiceEnv: 'ELEVENLABS_VOICE_ID_NL',
    features: { lessons: true, voice: true, pronunciation: true, tonalScoring: false },
  },
  pl: {
    code: 'pl', english: 'Polish',     name: 'Polski',      icon: 'language-pl',
    tier: 1, sttCode: 'pl', rtl: false, tonal: false,
    voiceEnv: 'ELEVENLABS_VOICE_ID_PL',
    features: { lessons: true, voice: true, pronunciation: true, tonalScoring: false },
  },
  tr: {
    code: 'tr', english: 'Turkish',    name: 'Türkçe',      icon: 'language-tr',
    tier: 1, sttCode: 'tr', rtl: false, tonal: false,
    voiceEnv: 'ELEVENLABS_VOICE_ID_TR',
    features: { lessons: true, voice: true, pronunciation: true, tonalScoring: false },
  },
  id: {
    code: 'id', english: 'Indonesian', name: 'Bahasa Indonesia', icon: 'language-id',
    tier: 1, sttCode: 'id', rtl: false, tonal: false,
    voiceEnv: 'ELEVENLABS_VOICE_ID_ID',
    features: { lessons: true, voice: true, pronunciation: true, tonalScoring: false },
  },
  ru: {
    code: 'ru', english: 'Russian',    name: 'Русский',     icon: 'language-ru',
    tier: 1, sttCode: 'ru', rtl: false, tonal: false,
    voiceEnv: 'ELEVENLABS_VOICE_ID_RU',
    features: { lessons: true, voice: true, pronunciation: true, tonalScoring: false },
  },
};

// Ordered list — useful for stable picker rendering and tests.
export const ALLOWED_LANGS = Object.keys(LANGUAGES);

// Picker-friendly array form (preserves insertion order).
export const LANG_LIST = ALLOWED_LANGS.map((code) => LANGUAGES[code]);

// Tier slices — the UI groups picker entries by tier ("Featured" / "More" /
// "Experimental") once we add tier-2 and tier-3 entries.
export const TIER1 = ALLOWED_LANGS.filter((c) => LANGUAGES[c].tier === 1);
export const TIER2 = ALLOWED_LANGS.filter((c) => LANGUAGES[c].tier === 2);
export const TIER3 = ALLOWED_LANGS.filter((c) => LANGUAGES[c].tier === 3);

export function isAllowedLang(code) {
  return typeof code === 'string' && Object.prototype.hasOwnProperty.call(LANGUAGES, code);
}

export function getLanguage(code) {
  return LANGUAGES[code] || null;
}

// Pick a fallback that is guaranteed to be supported. Use as:
//   const lang = pickAllowed(body.targetLanguage, 'en');
export function pickAllowed(code, fallback = 'en') {
  return isAllowedLang(code) ? code : fallback;
}
