// Pure word segmentation with exact UTF-16 offsets. DOM tokenization and its
// keyboard navigation live in wordTokenInteraction.js (chat-only) so the Talk
// voice JS budget graph carries only this half.

const FALLBACK_WORD_RE = /(?:\p{Script=Han}|\p{Script=Hiragana}|\p{Script=Katakana}|\p{Script=Thai}|[\p{L}\p{M}\p{N}]+(?:['’-][\p{L}\p{M}\p{N}]+)*)/gu;

function normalizeLocale(language) {
  const value = String(language || '').trim();
  return value || undefined;
}

/**
 * Return word-like segments with exact UTF-16 offsets into the source text.
 * Intl.Segmenter gives natural CJK/Thai boundaries. The Unicode fallback
 * deliberately emits individual CJK/Thai graphemes so an unspaced sentence
 * still receives tappable/highlightable tokens in older browsers.
 */
export function segmentWords(text, { language } = {}) {
  const source = String(text || '');
  if (!source) return [];

  if (typeof Intl !== 'undefined' && typeof Intl.Segmenter === 'function') {
    try {
      const segmenter = new Intl.Segmenter(normalizeLocale(language), { granularity: 'word' });
      return Array.from(segmenter.segment(source))
        .filter((part) => part.isWordLike)
        .map((part) => ({
          text: part.segment,
          start: part.index,
          end: part.index + part.segment.length,
        }));
    } catch {
      // Invalid/unsupported locale: use the deterministic fallback below.
    }
  }

  const segments = [];
  FALLBACK_WORD_RE.lastIndex = 0;
  let match;
  while ((match = FALLBACK_WORD_RE.exec(source))) {
    segments.push({ text: match[0], start: match.index, end: match.index + match[0].length });
  }
  return segments;
}

