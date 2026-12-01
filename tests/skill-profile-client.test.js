import { describe, expect, it } from 'vitest';

import {
  learnerSkillView,
  normalizeProgressSummary,
} from '../app/lib/skillProfile.js';

describe('client skill-profile contract', () => {
  it('unwraps the /api/progress envelope once for Today consumers', () => {
    const summary = { xp: 320, streak: 9, level: 4 };
    expect(normalizeProgressSummary({ summary, recent: [] })).toBe(summary);
    expect(normalizeProgressSummary(summary)).toBe(summary);
  });

  it('prefers evidence-backed mastery01 over legacy exposure', () => {
    expect(learnerSkillView({
      skills: { speaking: 95 },
      skillProfile: {
        hasMasteryEvidence: true,
        mastery01: { speaking: 0.62 },
        exposurePct: { speaking: 95 },
        evidenceCounts: { speaking: 2 },
      },
    }, ['speaking'])).toEqual({
      metric: 'mastery',
      hasSignal: true,
      values: { speaking: 0.62 },
    });
  });

  it('normalizes legacy 0-100 skills only as exposure', () => {
    expect(learnerSkillView({ skills: { speaking: 5, listening: 100 } }, [
      'speaking',
      'listening',
    ])).toEqual({
      metric: 'exposure',
      hasSignal: true,
      values: { speaking: 0.05, listening: 1 },
    });
  });
});
