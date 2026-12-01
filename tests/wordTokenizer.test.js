import { describe, expect, it } from 'vitest';

import { segmentWords } from '../app/lib/wordTokenizer.js';
import { tokenizeText } from '../app/lib/wordTokenInteraction.js';

describe('multilingual word tokenization', () => {
  it('returns exact UTF-16 source offsets for CJK text', () => {
    const source = '私は学生です。你好！';
    const segments = segmentWords(source, { language: 'ja' });

    expect(segments.length).toBeGreaterThan(3);
    for (const segment of segments) {
      expect(source.slice(segment.start, segment.end)).toBe(segment.text);
    }
    expect(segments.map((segment) => segment.text).join('')).toContain('学生');
  });

  it('uses exact per-grapheme CJK offsets when Intl.Segmenter rejects the locale', () => {
    const source = '你好世界';
    const segments = segmentWords(source, { language: 'invalid_locale_@@' });

    expect(segments).toEqual([
      { text: '你', start: 0, end: 1 },
      { text: '好', start: 1, end: 2 },
      { text: '世', start: 2, end: 3 },
      { text: '界', start: 3, end: 4 },
    ]);
  });

  it('keeps Indic combining marks inside their word and writes token ranges', () => {
    const source = 'मैं हिन्दी सीखता हूँ';
    const segments = segmentWords(source, { language: 'hi' });
    const html = tokenizeText(source, { language: 'hi' });

    expect(segments.some((segment) => segment.text === 'हिन्दी')).toBe(true);
    expect(html).toContain('data-start=');
    expect(html).toContain('data-end=');
    expect(html).toContain('हिन्दी');
  });

  it('escapes surrounding markup without changing source offsets', () => {
    const html = tokenizeText('<b>你好 & hello</b>', { language: 'zh' });
    expect(html).toContain('&lt;');
    expect(html).toContain('&amp;');
    expect(html).not.toContain('<b>');
    expect(html).toContain('data-start="3"');
  });
});
