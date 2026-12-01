import { LANGUAGES, pickAllowed } from './languages.js';

const CJK_LANGS = new Set(['zh', 'ja', 'ko']);
const LATIN_STRESS_LANGS = new Set(['es', 'en', 'pt', 'fr', 'it', 'de', 'nl', 'pl', 'tr', 'id', 'ru']);

function clamp01(value, fallback = null) {
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(0, Math.min(1, n));
}

function normalizeItem(value) {
  if (value && typeof value === 'object') {
    return String(value.word || value.item || value.text || '').trim();
  }
  return String(value || '').trim();
}

function uniqueItems(items) {
  const seen = new Set();
  const out = [];
  for (const item of items) {
    const text = normalizeItem(item).slice(0, 80);
    const key = text.toLowerCase();
    if (!text || seen.has(key)) continue;
    seen.add(key);
    out.push(text);
    if (out.length >= 8) break;
  }
  return out;
}

function weakestPerWord(perWord = []) {
  return (Array.isArray(perWord) ? perWord : [])
    .map((item) => ({
      word: normalizeItem(item),
      score: clamp01(item?.score, 0),
    }))
    .filter((item) => item.word)
    .sort((a, b) => a.score - b.score || a.word.localeCompare(b.word));
}

function paceHint(pace) {
  const n = Number(pace);
  if (!Number.isFinite(n) || n <= 0) return 'Keep the phrase connected and repeat it once at a natural pace.';
  if (n < 1.2) return 'Connect the words more smoothly; the sounds are too separated right now.';
  if (n > 3.0) return 'Slow down slightly so each syllable has a clean landing.';
  return 'Keep the rhythm steady and repeat the phrase once without extra pauses.';
}

function hasLatinVowel(item) {
  return /[aeiouy]/i.test(String(item || '').normalize('NFD').replace(/[\u0300-\u036f]/g, ''));
}

function languageFocusType(language, info, item) {
  if (info?.tonal) return 'tone';
  if (CJK_LANGS.has(language)) return 'rhythm';
  if (info?.rtl || language === 'ar' || language === 'hi') return 'sound';
  if (LATIN_STRESS_LANGS.has(language) && hasLatinVowel(item)) return 'stress';
  return 'sound';
}

function hintFor({ type, language, item, pace }) {
  const info = LANGUAGES[language] || {};
  if (type === 'tone') {
    return `Match the pitch contour on "${item || 'the phrase'}"; listen for the rise, fall, or level tone before repeating.`;
  }
  if (type === 'rhythm') {
    if (language === 'ja') return `Keep each mora even around "${item || 'the phrase'}"; avoid stretching one syllable too much.`;
    if (language === 'ko') return `Keep the syllable blocks crisp around "${item || 'the phrase'}" and avoid adding extra vowels.`;
    return `Keep the word boundary clear around "${item || 'the phrase'}"; repeat it in one smooth chunk.`;
  }
  if (type === 'stress') {
    return `Put the strongest beat on "${item || 'the focus word'}" and keep the unstressed syllables lighter.`;
  }
  if (type === 'fluency') return paceHint(pace);
  if (info?.rtl || language === 'ar') {
    return `Focus on the consonant shape in "${item || 'the phrase'}"; keep the vowel short and the sound clean.`;
  }
  return `Repeat "${item || 'the phrase'}" slowly once, then again at normal speed.`;
}

export function buildPronunciationFeedback({
  language = 'en',
  perWord = [],
  weakItems = [],
  accuracyScore,
  fluencyScore,
  fluency,
  pace,
  toneScore,
} = {}) {
  const lang = pickAllowed(String(language || '').slice(0, 5), 'en');
  const info = LANGUAGES[lang] || {};
  const rankedWords = weakestPerWord(perWord);
  const weakFromScores = rankedWords
    .filter((item) => item.score < 0.75)
    .map((item) => item.word);
  const mergedWeak = uniqueItems([...weakFromScores, ...weakItems]);
  const focusWord = mergedWeak[0] || rankedWords[0]?.word || '';
  const focusWordScore = rankedWords.find((item) => item.word.toLowerCase() === focusWord.toLowerCase())?.score;
  const accuracy = clamp01(accuracyScore, focusWordScore ?? 0);
  const fluencyValue = clamp01(fluencyScore ?? fluency, null);
  const tone = clamp01(toneScore, null);

  let type = focusWord ? languageFocusType(lang, info, focusWord) : 'sound';
  let score = focusWordScore ?? accuracy ?? 0;
  let item = focusWord || 'phrase';

  if (info.tonal && tone != null && tone < 0.78) {
    type = 'tone';
    score = tone;
    item = focusWord || 'tone contour';
  } else if (fluencyValue != null && fluencyValue < 0.82) {
    type = 'fluency';
    score = fluencyValue;
    item = Number(pace) > 0 ? 'pace' : (focusWord || 'rhythm');
  } else if (!focusWord && info.tonal && tone != null) {
    type = 'tone';
    score = tone;
    item = 'tone contour';
  }

  return {
    feedbackVersion: 1,
    weakItems: mergedWeak,
    focusWord,
    focus: {
      type,
      item,
      hint: hintFor({ type, language: lang, item, pace }),
      score: Number(clamp01(score, 0).toFixed(2)),
    },
    ...(tone != null ? { toneScore: Number(tone.toFixed(2)) } : {}),
  };
}
