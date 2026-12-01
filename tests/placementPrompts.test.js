import { describe, expect, it } from 'vitest';

import { aggregateFinalBand } from '../lib/placementPrompts.js';

const items = [
  { band: 'B2', skill: 'reading' },
  { band: 'B2', skill: 'listening' },
  { band: 'B1', skill: 'grammar' },
];
const answers = [
  { band: 'B2', correct: true },
  { band: 'B2', correct: true },
  { band: 'B1', correct: false },
];

describe('placement final band aggregation', () => {
  it('floors receptive placement at A0 when no answered band is demonstrated', () => {
    expect(aggregateFinalBand({
      items: [
        { band: 'A0', skill: 'reading' },
        { band: 'A1', skill: 'listening' },
        { band: 'A1', skill: 'grammar' },
      ],
      answers: [
        { band: 'A0', correct: false },
        { band: 'A1', correct: false },
        { band: 'A1', correct: false },
      ],
    })).toMatchObject({
      receptiveBand: 'A0',
      finalBand: 'A0',
    });
  });

  it('keeps the existing 70/30 weighting when only writing is scored', () => {
    expect(aggregateFinalBand({ items, answers, productiveBand: 'A1' })).toMatchObject({
      receptiveBand: 'B2',
      productiveBand: 'A1',
      speakingBand: null,
      finalBand: 'B1',
    });
  });

  it('uses 75/25 weighting when only speaking is scored', () => {
    expect(aggregateFinalBand({ items, answers, speakingBand: 'A1' })).toMatchObject({
      receptiveBand: 'B2',
      productiveBand: null,
      speakingBand: 'A1',
      finalBand: 'B1',
    });
  });

  it('uses 60/25/15 weighting when writing and speaking are both scored', () => {
    expect(aggregateFinalBand({
      items,
      answers,
      productiveBand: 'A1',
      speakingBand: 'C2',
    })).toMatchObject({
      receptiveBand: 'B2',
      productiveBand: 'A1',
      speakingBand: 'C2',
      finalBand: 'B2',
    });
  });
});
