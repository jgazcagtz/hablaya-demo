// Web Speech API wrapper: continuous recognition with interim results.
// Kept separate from app/lib/speech.js so the Talk voice JS budget graph
// (which only needs the VAD) does not carry the recognizer.

export function speechRecognitionSupported() {
  return !!(window.SpeechRecognition || window.webkitSpeechRecognition);
}

// BCP-47 locale mapping for SpeechRecognition.lang. Web Speech needs a
// region-tagged code (e.g. 'es-ES', not 'es') or it will silently fall back
// to en-US on most browsers. Includes every language exposed in the UI
// language picker so a learner of Japanese / Arabic etc. doesn't get
// transcribed as English. Tier defaults: ES Spain, PT Brazil, EN US,
// AR Saudi (most-installed voice on iOS), ZH Mainland.
const LANG_MAP = {
  es: 'es-ES',
  en: 'en-US',
  pt: 'pt-BR',
  fr: 'fr-FR',
  it: 'it-IT',
  de: 'de-DE',
  ja: 'ja-JP',
  zh: 'zh-CN',
  ko: 'ko-KR',
  ar: 'ar-SA',
};

// Public so other modules (composer, TTS) share the same mapping.
export function bcp47For(lang) {
  return LANG_MAP[lang] || lang;
}

export function createRecognizer(lang = 'en') {
  const Ctor = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (!Ctor) return null;
  const rec = new Ctor();
  rec.lang = LANG_MAP[lang] || lang;
  rec.continuous = true;
  rec.interimResults = true;
  rec.maxAlternatives = 1;
  return rec;
}
