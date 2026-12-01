import { describe, expect, it } from 'vitest';
import { newlyEligible } from '../lib/badges.js';

describe('arcade badge eligibility', () => {
  it('awards the first and tenth completion badges from authoritative game counters', () => {
    expect(newlyEligible({ gameCompletions: 1, earnedBadgeIds: [] }))
      .toContainEqual(expect.objectContaining({ id: 'arcade_first' }));
    expect(newlyEligible({ gameCompletions: 10, earnedBadgeIds: ['arcade_first'] }))
      .toContainEqual(expect.objectContaining({ id: 'arcade_10' }));
  });

  it('does not re-award an earned arcade completion badge', () => {
    expect(newlyEligible({ gameCompletions: 10, earnedBadgeIds: ['arcade_first', 'arcade_10'] }))
      .not.toContainEqual(expect.objectContaining({ id: 'arcade_10' }));
  });
});
