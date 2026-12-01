import { describe, expect, it } from 'vitest';

import { budgetedTimeout, createDeadline } from '../lib/deadline.js';

describe('createDeadline', () => {
  it('reports remaining budget against an injected clock', () => {
    let now = 1_000;
    const deadline = createDeadline(30_000, () => now);

    expect(deadline.remainingMs()).toBe(30_000);
    now += 25_000;
    expect(deadline.elapsedMs()).toBe(25_000);
    expect(deadline.remainingMs()).toBe(5_000);
    expect(deadline.hasAtLeast(6_000)).toBe(false);
    expect(deadline.hasAtLeast(4_000)).toBe(true);
  });

  it('never reports negative remaining time', () => {
    let now = 0;
    const deadline = createDeadline(1_000, () => now);

    now += 9_999;
    expect(deadline.remainingMs()).toBe(0);
    expect(deadline.hasAtLeast(1)).toBe(false);
  });

  it('treats a missing or invalid budget as zero', () => {
    const deadline = createDeadline(undefined, () => 0);
    expect(deadline.remainingMs()).toBe(0);
  });
});

describe('budgetedTimeout', () => {
  it('caps the wait at the remaining budget', () => {
    let now = 0;
    const deadline = createDeadline(10_000, () => now);
    now += 8_000;

    expect(budgetedTimeout(deadline, 20_000)).toBe(2_000);
  });

  it('never exceeds the caller ceiling', () => {
    let now = 0;
    const deadline = createDeadline(60_000, () => now);

    expect(budgetedTimeout(deadline, 6_000)).toBe(6_000);
  });

  it('subtracts the reserve before clamping', () => {
    let now = 0;
    const deadline = createDeadline(10_000, () => now);
    now += 5_000;

    expect(budgetedTimeout(deadline, 20_000, { reserveMs: 3_000 })).toBe(2_000);
  });

  it('honours the floor when the budget is exhausted', () => {
    const deadline = createDeadline(1_000, () => 0);

    expect(budgetedTimeout(deadline, 20_000, { floorMs: 3_000 })).toBe(3_000);
  });
});
