// Unit tests for the cps estimator inside captionWordHighlighter.
// We don't exercise the DOM-mutating side of the highlighter here — it
// runs inside a custom-element shadow tree and isn't worth standing up
// JSDOM for. The estimator is the part that drives correctness, and it's
// pure.

import { describe, it, expect, vi } from 'vitest';
import { createCaptionWordHighlighter, estimateCharsPerMs } from '../app/components/captionWordHighlighter.js';

function fakeToken(text, start, end) {
  const classes = new Set();
  return {
    textContent: text,
    dataset: { start: String(start), end: String(end) },
    classList: {
      add(name) { classes.add(name); },
      remove(name) { classes.delete(name); },
      contains(name) { return classes.has(name); },
    },
  };
}

describe('estimateCharsPerMs', () => {
  it('returns the fallback rate for empty timeline', () => {
    const rate = estimateCharsPerMs([]);
    expect(rate).toBeGreaterThan(0);
  });

  it('returns the fallback rate for a 1-entry timeline', () => {
    const rate = estimateCharsPerMs([{ chars: 12, t: 1000 }]);
    expect(rate).toBeGreaterThan(0);
  });

  it('estimates a steady linear delivery accurately', () => {
    // 1 char per 10 ms → 0.1 chars/ms. Three deltas, no jitter.
    const tl = [
      { chars: 0,  t: 0 },
      { chars: 10, t: 100 },
      { chars: 20, t: 200 },
    ];
    expect(estimateCharsPerMs(tl)).toBeCloseTo(0.1, 5);
  });

  it('clamps to the recent window (slow-then-fast)', () => {
    // Slow first, then a burst inside the recent-window slice.
    // The recent window is 800 ms — entries older than `last.t - 800`
    // get excluded. Last entry is at t=1500 → cutoff is 700.
    // First three entries (t=0, 200, 400) sit before cutoff; only the
    // t=900, 1500 entries are inside the window.
    const tl = [
      { chars: 0,  t: 0 },
      { chars: 5,  t: 200 },
      { chars: 10, t: 400 },
      { chars: 30, t: 900 },
      { chars: 60, t: 1500 },
    ];
    const rate = estimateCharsPerMs(tl);
    // Window slice: 60-30 chars over 1500-900 = 600 ms → 0.05 chars/ms.
    // (If it averaged across the whole timeline you'd see ~0.04.)
    expect(rate).toBeGreaterThan(0.04);
    expect(rate).toBeLessThan(0.07);
  });

  it('returns the fallback when timeline has no forward progress', () => {
    // Two entries at the same chars count → dc=0; estimator must not
    // divide by zero or return a negative.
    const tl = [
      { chars: 12, t: 1000 },
      { chars: 12, t: 2000 },
    ];
    const rate = estimateCharsPerMs(tl);
    expect(rate).toBeGreaterThan(0);
  });

  it('returns the fallback when timeline goes backward in time', () => {
    const tl = [
      { chars: 0,  t: 1000 },
      { chars: 10, t: 500 },
    ];
    const rate = estimateCharsPerMs(tl);
    expect(rate).toBeGreaterThan(0);
  });
});

describe('caption token cursor ranges', () => {
  it('keeps the bound media cursor frozen through pauses and long clock stalls', () => {
    let tick;
    vi.stubGlobal('requestAnimationFrame', (callback) => { tick = callback; return 1; });
    vi.stubGlobal('cancelAnimationFrame', () => {});
    const tokens = [fakeToken('hello', 0, 5), fakeToken('world', 6, 11)];
    const audio = { currentTime: 0, paused: false };
    const highlighter = createCaptionWordHighlighter({ querySelectorAll: () => tokens });
    try {
      highlighter.setText('hello world');
      highlighter.setAudioElement(audio);
      highlighter.start(performance.now() - 20_000);
      tick();
      const before = highlighter.getCursor().char;
      for (let i = 0; i < 10; i += 1) tick();
      expect(highlighter.getCursor().char).toBe(before);
      audio.currentTime = 0.2; tick();
      const advanced = highlighter.getCursor().char;
      expect(advanced).toBeGreaterThan(before);
      audio.paused = true;
      for (let i = 0; i < 10; i += 1) tick();
      expect(highlighter.getCursor().char).toBe(advanced);
    } finally { highlighter.stop(); vi.unstubAllGlobals(); }
  });
  it('uses exact tokenizer offsets across punctuation and unspaced CJK', () => {
    const tokens = [
      fakeToken('你好', 0, 2),
      fakeToken('世界', 3, 5),
      fakeToken('again', 7, 12),
    ];
    const highlighter = createCaptionWordHighlighter({
      querySelectorAll() { return tokens; },
    });

    highlighter._highlightUpToChar(3);

    expect(tokens[0].classList.contains('word-token--spoken')).toBe(true);
    expect(tokens[1].classList.contains('word-token--current')).toBe(true);
    expect(tokens[2].classList.contains('word-token--current')).toBe(false);
  });
});
