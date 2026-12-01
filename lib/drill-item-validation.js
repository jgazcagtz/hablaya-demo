// Shared, dependency-free text rules for generated drill options. Both the
// Node API and the browser use these helpers so checkpoint evidence cannot be
// accepted by one runtime and rejected by the other.

const COMPACT_SCRIPT_RE = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/u;
const WORD_FALLBACK_RE = /[\p{L}\p{N}\p{M}]+/gu;

function safeLocale(language = 'en') {
  const locale = String(language || 'en').trim().toLowerCase();
  return /^[a-z]{2,3}(?:-[a-z0-9]{2,8})*$/.test(locale) ? locale : 'en';
}

export function normalizeDrillText(value, language = 'en') {
  const source = String(value || '').normalize('NFKC').replace(/[\u200B-\u200D\uFEFF]/g, '');
  try {
    return source.toLocaleLowerCase(safeLocale(language)).replace(/\s+/g, ' ').trim();
  } catch {
    return source.toLowerCase().replace(/\s+/g, ' ').trim();
  }
}

export function sameDrillText(left, right, language = 'en') {
  const normalizedLeft = normalizeDrillText(left, language);
  return Boolean(normalizedLeft && normalizedLeft === normalizeDrillText(right, language));
}

export function drillWordTokens(value, language = 'en') {
  const normalized = normalizeDrillText(value, language);
  if (!normalized) return [];
  try {
    const segmenter = new Intl.Segmenter(safeLocale(language), { granularity: 'word' });
    return [...segmenter.segment(normalized)]
      .filter((part) => part.isWordLike)
      .map((part) => part.segment);
  } catch {
    return normalized.match(WORD_FALLBACK_RE) || [];
  }
}

function containsSequence(haystack = [], needle = []) {
  if (!needle.length || needle.length > haystack.length) return false;
  for (let start = 0; start <= haystack.length - needle.length; start += 1) {
    if (needle.every((token, offset) => haystack[start + offset] === token)) return true;
  }
  return false;
}

export function promptRevealsDrillAnswer(prompt, answer, language = 'en') {
  const normalizedPrompt = normalizeDrillText(prompt, language);
  const normalizedAnswer = normalizeDrillText(answer, language);
  if (!normalizedPrompt || !normalizedAnswer) return false;
  // CJK scripts do not consistently expose whitespace or word boundaries, so
  // exact character-sequence matching is the reliable reveal test there.
  if (COMPACT_SCRIPT_RE.test(normalizedAnswer)) return normalizedPrompt.includes(normalizedAnswer);
  const answerTokens = drillWordTokens(normalizedAnswer, language);
  const promptTokens = drillWordTokens(normalizedPrompt, language);
  if (!answerTokens.length) return normalizedPrompt.includes(normalizedAnswer);
  return containsSequence(promptTokens, answerTokens);
}

export function uniqueDrillOptions(options = [], language = 'en', limit = 4) {
  const seen = new Set();
  const out = [];
  for (const option of Array.isArray(options) ? options : []) {
    const clean = String(option || '').trim();
    const key = normalizeDrillText(clean, language);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    out.push(clean);
    if (out.length >= limit) break;
  }
  return out;
}
