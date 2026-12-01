// Pronunciation scoring — verifies the pace factor docks fluency outliers.
//
// We can't easily exercise the full handler (ElevenLabs STT round-trip), so we
// import paceFactor directly and assert the score-shape invariants. The
// dashboard pronunciation review feature uses this number as the user-facing
// score, so a regression here would silently degrade learner feedback.

import { describe, it, expect } from 'vitest';
import { paceFactor } from '../api/pronunciation.js';
import { buildPronunciationFeedback } from '../lib/pronunciation-feedback.js';

describe('paceFactor', () => {
  it('returns 1.0 for natural conversational pace', () => {
    expect(paceFactor(2.0, 10)).toBe(1.0);
    expect(paceFactor(1.5, 10)).toBe(1.0);
    expect(paceFactor(2.5, 10)).toBe(1.0);
  });

  it('docks slow chanting (way below natural pace)', () => {
    // 0.5 wps = 1.0 wps below the band; should hit the 0.7 floor.
    expect(paceFactor(0.5, 10)).toBe(0.7);
    // 1.0 wps = 0.5 wps below; should be partial penalty (~0.85).
    const f = paceFactor(1.0, 10);
    expect(f).toBeGreaterThan(0.7);
    expect(f).toBeLessThan(1.0);
  });

  it('docks rushed delivery (way above natural pace)', () => {
    expect(paceFactor(4.0, 10)).toBe(0.7);
    const f = paceFactor(3.0, 10);
    expect(f).toBeGreaterThan(0.7);
    expect(f).toBeLessThan(1.0);
  });

  it('floors at 0.7 even for absurd paces', () => {
    expect(paceFactor(0.1, 10)).toBe(0.7);
    expect(paceFactor(10.0, 10)).toBe(0.7);
  });

  it('skips fluency penalty for very short utterances (noisy timings)', () => {
    expect(paceFactor(0.1, 1)).toBe(1.0);
    expect(paceFactor(8.0, 2)).toBe(1.0);
  });

  it('handles non-finite or zero pace gracefully', () => {
    expect(paceFactor(0, 10)).toBe(1.0);
    expect(paceFactor(NaN, 10)).toBe(1.0);
    expect(paceFactor(-1, 10)).toBe(1.0);
  });

  it('docks a slow learner enough that overall score drops noticeably', () => {
    // A 0.95 word-accuracy clip at 0.5 wps should drop from 0.95 to 0.665
    // (≥ 15 percentage-point drop, per the audit punch list spec).
    const accuracy = 0.95;
    const overall = accuracy * paceFactor(0.5, 10);
    expect(accuracy - overall).toBeGreaterThanOrEqual(0.15);
  });

  it('builds a weak-item focus cue from per-word scores', () => {
    const feedback = buildPronunciationFeedback({
      language: 'en',
      perWord: [
        { word: 'hello', score: 0.92 },
        { word: 'world', score: 0.42 },
      ],
      accuracyScore: 0.67,
      fluencyScore: 0.95,
    });

    expect(feedback).toMatchObject({
      feedbackVersion: 1,
      weakItems: ['world'],
      focusWord: 'world',
      focus: expect.objectContaining({
        type: expect.stringMatching(/sound|stress/),
        item: 'world',
      }),
    });
  });

  it('prioritizes tone feedback for tonal languages when pitch is weak', () => {
    const feedback = buildPronunciationFeedback({
      language: 'zh',
      perWord: [{ word: 'ma', score: 0.9 }],
      accuracyScore: 0.9,
      fluencyScore: 0.95,
      toneScore: 0.42,
    });

    expect(feedback).toMatchObject({
      toneScore: 0.42,
      focus: expect.objectContaining({
        type: 'tone',
        item: 'ma',
      }),
    });
  });
});
