// SM-2 spaced-repetition algorithm — pinning the published behaviour.
//
// SRS is one of the load-bearing pedagogical mechanics; a regression here
// would silently degrade memory retention for every learner. The algorithm
// is short but surprisingly easy to break (off-by-one on `reps`, wrong
// ease-factor floor, reset semantics on a wrong answer). These tests pin
// the spec described in lib/srs.js so a future "small refactor" can't
// silently change the schedule curve.

import { describe, it, expect } from 'vitest';
import { nextSchedule } from '../lib/srs.js';
import { nextSchedule as nextClientSchedule } from '../app/lib/srs.js';

const ONE_DAY_MS = 86400000;

describe('nextSchedule — first-time learning curve', () => {
  it('accepts a server-owned clock so retries can reproduce the same due date', () => {
    const nowMs = Date.UTC(2026, 7, 27, 12);
    expect(nextSchedule({}, 5, { nowMs }).nextDueAtMs).toBe(nowMs + ONE_DAY_MS);
  });

  it('a brand-new card answered correctly schedules at +1 day with reps=1', () => {
    const next = nextSchedule({}, 5);
    expect(next.reps).toBe(1);
    expect(next.interval).toBe(1);
    expect(next.lapses).toBe(0);
    expect(next.ef).toBeGreaterThanOrEqual(2.5);
    expect(next.nextDueAtMs).toBeGreaterThanOrEqual(Date.now() + ONE_DAY_MS - 1000);
  });

  it('a brand-new card answered wrong stays at interval=1 and bumps lapses', () => {
    const next = nextSchedule({}, 1);
    expect(next.reps).toBe(0);
    expect(next.interval).toBe(1);
    expect(next.lapses).toBe(1);
  });

  it('advances successful reviews through 1, 3, 7, and 21 days', () => {
    const card = { ef: 2.5, interval: 1, reps: 1, lapses: 0, srsLevel: 1 };
    const second = nextSchedule(card, 5);
    expect(second.interval).toBe(3);
    expect(second.reps).toBe(2);
    const third = nextSchedule(second, 5);
    expect(third.interval).toBe(7);
    expect(third.reps).toBe(3);
    const fourth = nextSchedule(third, 5);
    expect(fourth.interval).toBe(21);
    expect(fourth.reps).toBe(4);
  });

  it('uses the ease-factor multiplier only after the 21-day core cadence', () => {
    // SRS computes interval BEFORE updating ef, so the multiplier is the
    // INPUT card.ef, not the post-update value. Pinning this avoids a
    // future "small refactor" that reorders the assignments and silently
    // accelerates the schedule curve by ~5%.
    const card = { ef: 2.5, interval: 21, reps: 4, lapses: 0, srsLevel: 4 };
    const next = nextSchedule(card, 5);
    expect(next.interval).toBe(Math.round(21 * card.ef));
    expect(next.reps).toBe(5);
  });
});

describe('nextSchedule — failure resets the queue', () => {
  it('a wrong answer on a mature card resets reps + interval and bumps lapses', () => {
    const card = { ef: 2.5, interval: 30, reps: 6, lapses: 1, srsLevel: 6 };
    const next = nextSchedule(card, 0);
    expect(next.reps).toBe(0);
    expect(next.interval).toBe(1);
    expect(next.lapses).toBe(2);
    expect(next.srsLevel).toBe(5);
  });

  it('wrong answers floor srsLevel at 0', () => {
    const card = { ef: 2.5, interval: 1, reps: 0, lapses: 0, srsLevel: 0 };
    const next = nextSchedule(card, 0);
    expect(next.srsLevel).toBe(0);
  });
});

describe('nextSchedule — ease factor bounds', () => {
  it('repeated wrong answers floor ease-factor at 1.3', () => {
    let card = { ef: 2.5, interval: 0, reps: 0, lapses: 0, srsLevel: 0 };
    for (let i = 0; i < 30; i++) card = nextSchedule(card, 0);
    expect(card.ef).toBeGreaterThanOrEqual(1.3);
    // Should hit the floor exactly given enough wrong reviews.
    expect(card.ef).toBeLessThan(1.4);
  });

  it('grade=5 nudges ease-factor upward (mastery should make cards easier)', () => {
    const before = { ef: 2.0, interval: 6, reps: 2, lapses: 0, srsLevel: 2 };
    const after = nextSchedule(before, 5);
    expect(after.ef).toBeGreaterThan(before.ef);
  });
});

describe('nextSchedule — srsLevel cap', () => {
  it('caps srsLevel at 8 after enough successful reviews', () => {
    let card = { ef: 2.5, interval: 0, reps: 0, lapses: 0, srsLevel: 7 };
    card = nextSchedule(card, 5);
    expect(card.srsLevel).toBe(8);
    card = nextSchedule(card, 5);
    expect(card.srsLevel).toBe(8);
  });
});

describe('nextSchedule — client/server parity', () => {
  it('keeps the preview schedule identical to the persisted schedule', () => {
    const card = { ef: 2.2, interval: 7, reps: 3, lapses: 1, srsLevel: 3 };
    const server = nextSchedule(card, 4);
    const client = nextClientSchedule(card, 4);
    expect(client).toMatchObject({
      interval: server.interval,
      reps: server.reps,
      lapses: server.lapses,
      srsLevel: server.srsLevel,
      ef: server.ef,
    });
  });
});
