// Recalibration — verifies the correctness gate prevents engagement-only
// promotions and the new gentle demotion pathway is wired correctly.
//
// We test the pure decision functions (shouldSuggestPromotion,
// shouldSuggestDemotion) rather than the side-effecting maybeSuggestPromotion;
// that keeps the tests Firestore-free and makes the rules explicit in code.

import { describe, it, expect } from 'vitest';
import {
  shouldSuggestPromotion,
  shouldSuggestDemotion,
} from '../lib/recalibrate.js';
import { summarizeCorrectness } from '../lib/correctness.js';

const days = (n) => Date.now() - n * 86400000;

const baseProfile = {
  cefrLevel: 'A2',
  cefrSource: 'self',
  cefrAssessedAt: days(30),
  createdAt: days(60),
};

const goodSummary = { dailyGoalsMet: 20 };

function correctness({ total = 0, rate = 0 } = {}) {
  // Synthesize a recent[] array of `total` events with `rate` correctness.
  const recent = [];
  const correctCount = Math.round(total * rate);
  for (let i = 0; i < total; i++) {
    recent.push({ ts: Date.now() - i * 1000, correct: i < correctCount, source: 'lesson' });
  }
  return summarizeCorrectness(recent);
}

describe('shouldSuggestPromotion — correctness gate', () => {
  it('summarizes recurring weak items from recent incorrect events', () => {
    const summary = summarizeCorrectness([
      { correct: false, weakItems: ['articles', 'gender'] },
      { correct: true, weakItems: ['articles'] },
      { correct: false, weakItems: ['articles'] },
    ]);

    expect(summary.weakItems).toEqual([
      { item: 'articles', count: 2 },
      { item: 'gender', count: 1 },
    ]);
    expect(summary.total30).toBe(3);
    expect(summary.correct30).toBe(1);
  });

  it('summarizes pronunciation and tone evidence separately', () => {
    const summary = summarizeCorrectness([
      { correct: false, source: 'pronunciation', skill: 'pronunciation', score: 0.6, toneScore: 0.5, focusType: 'tone', weakItems: ['ma'] },
      { correct: true, source: 'pronunciation', skill: 'pronunciation', score: 0.9, focusType: 'sound', weakItems: ['shi'] },
      { correct: false, source: 'lesson', weakItems: ['articles'] },
    ]);

    expect(summary.pronunciation).toMatchObject({
      total: 2,
      averageScore: 0.75,
      weakItems: [{ item: 'ma', count: 1 }, { item: 'shi', count: 1 }],
      focusTypes: [{ type: 'sound', count: 1 }, { type: 'tone', count: 1 }],
    });
    expect(summary.tone).toMatchObject({
      total: 1,
      averageScore: 0.5,
      weakItems: [{ item: 'ma', count: 1 }],
    });
  });

  it('blocks promotion when correctness data exists but rate < 75%', () => {
    const c = correctness({ total: 30, rate: 0.6 });
    const got = shouldSuggestPromotion({ profile: baseProfile, summary: goodSummary, correctness: c });
    expect(got).toBeNull();
  });

  it('blocks promotion when fewer than 30 graded items', () => {
    const c = correctness({ total: 20, rate: 1.0 });
    const got = shouldSuggestPromotion({ profile: baseProfile, summary: goodSummary, correctness: c });
    expect(got).toBeNull();
  });

  it('promotes when correctness ≥ 75% over ≥ 30 items + engagement gates met', () => {
    const c = correctness({ total: 30, rate: 0.8 });
    const got = shouldSuggestPromotion({ profile: baseProfile, summary: goodSummary, correctness: c });
    expect(got).toBe('B1');
  });

  it('falls back to engagement-only path when no correctness data exists', () => {
    // Legacy users with zero graded items still get the old engagement-based
    // promotion suggestion so we don't regress them on launch day.
    const c = summarizeCorrectness([]);
    const got = shouldSuggestPromotion({ profile: baseProfile, summary: goodSummary, correctness: c });
    expect(got).toBe('B1');
  });

  it('blocks promotion when daily goals met < 14 (engagement floor)', () => {
    const c = correctness({ total: 30, rate: 1.0 });
    const got = shouldSuggestPromotion({ profile: baseProfile, summary: { dailyGoalsMet: 5 }, correctness: c });
    expect(got).toBeNull();
  });

  it('blocks promotion at C2 (no next band)', () => {
    const c = correctness({ total: 30, rate: 1.0 });
    const got = shouldSuggestPromotion({
      profile: { ...baseProfile, cefrLevel: 'C2' },
      summary: goodSummary,
      correctness: c,
    });
    expect(got).toBeNull();
  });
});

describe('shouldSuggestDemotion', () => {
  it('suggests demotion when correctness < 50% over ≥ 30 items', () => {
    const c = correctness({ total: 30, rate: 0.4 });
    const got = shouldSuggestDemotion({ profile: baseProfile, correctness: c });
    expect(got).toBe('A1');
  });

  it('does not demote when correctness is between 50% and 75%', () => {
    const c = correctness({ total: 30, rate: 0.6 });
    const got = shouldSuggestDemotion({ profile: baseProfile, correctness: c });
    expect(got).toBeNull();
  });

  it('does not demote without ≥ 30 graded items', () => {
    const c = correctness({ total: 10, rate: 0.0 });
    const got = shouldSuggestDemotion({ profile: baseProfile, correctness: c });
    expect(got).toBeNull();
  });

  it('can softly suggest A0 from A1 after strong graded evidence', () => {
    const c = correctness({ total: 30, rate: 0.0 });
    const got = shouldSuggestDemotion({
      profile: { ...baseProfile, cefrLevel: 'A1' },
      correctness: c,
    });
    expect(got).toBe('A0');
  });

  it('does not re-suggest the same demotion target', () => {
    const c = correctness({ total: 30, rate: 0.4 });
    const got = shouldSuggestDemotion({
      profile: { ...baseProfile, cefrLevelDemotionSuggestion: 'A1' },
      correctness: c,
    });
    expect(got).toBeNull();
  });

  it('does not demote within MIN_DAYS_AT_LEVEL of a placement test', () => {
    const c = correctness({ total: 30, rate: 0.0 });
    const got = shouldSuggestDemotion({
      profile: { ...baseProfile, cefrSource: 'placement', cefrAssessedAt: days(7) },
      correctness: c,
    });
    expect(got).toBeNull();
  });
});

describe('punch-list scenario — engagement+wrong answers must NOT promote', () => {
  it('seeded with 14 days goal-met + 30 wrong answers → no promotion suggestion', () => {
    const c = correctness({ total: 30, rate: 0.0 });
    const profile = { ...baseProfile, cefrAssessedAt: days(22) };
    const got = shouldSuggestPromotion({ profile, summary: goodSummary, correctness: c });
    expect(got).toBeNull();
  });

  it('flipping to correct answers (30 right) → promotion suggestion appears', () => {
    const c = correctness({ total: 30, rate: 1.0 });
    const profile = { ...baseProfile, cefrAssessedAt: days(22) };
    const got = shouldSuggestPromotion({ profile, summary: goodSummary, correctness: c });
    expect(got).toBe('B1');
  });
});
