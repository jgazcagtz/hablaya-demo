// Leagues — verifies the weekly key + countdown anchor on the learner's
// local Sunday rather than UTC. The Tokyo / Sydney engagement loop is the
// motivating use case (see audit punch list P1-6).

import { describe, it, expect } from 'vitest';
import {
  weekKeyFor,
  nextRollover,
  computeCohortRollover,
  PROMOTE_TOP,
  DEMOTE_BOTTOM,
} from '../lib/leagues.js';

function fakeMember(uid, weeklyXp, tier = 'bronze') {
  return { uid, weeklyXp, tier };
}

// Helpers — JS uses inverted-sign offsets (east-of-UTC is negative).
const TOKYO   = -540;  // UTC+9
const SYDNEY  = -660;  // UTC+11
const NYC     = 300;   // UTC-5
const LA      = 480;   // UTC-8

describe('weekKeyFor', () => {
  it('matches UTC behaviour when no offset supplied (legacy callers)', () => {
    // Sunday 2026-05-03 at noon UTC. Roll back to Sunday 2026-05-03 = same day.
    const sun = new Date('2026-05-03T12:00:00Z');
    expect(weekKeyFor(sun)).toBe(weekKeyFor(sun, 0));
  });

  it('Tokyo learner Sunday-morning local already lives in the new week', () => {
    // Saturday 2026-05-09 at 18:00 UTC = Sunday 2026-05-10 at 03:00 JST.
    // UTC reading: still in week starting Sun 2026-05-03 (W18).
    // Tokyo reading: rolled into week starting Sun 2026-05-10 (W19).
    const utcInstant = new Date('2026-05-09T18:00:00Z');
    expect(weekKeyFor(utcInstant, 0)).toBe('2026-W18');
    expect(weekKeyFor(utcInstant, TOKYO)).toBe('2026-W19');
  });

  it('NYC learner Saturday late-night is still in the previous week vs UTC', () => {
    // Sunday 2026-05-03 at 03:00 UTC = Saturday 2026-05-02 at 22:00 NYC.
    // UTC reading: rolled into Sun 2026-05-03 anchor (W18).
    // NYC reading: still on Saturday — anchor is Sun 2026-04-26 (W17).
    const utcInstant = new Date('2026-05-03T03:00:00Z');
    expect(weekKeyFor(utcInstant, 0)).toBe('2026-W18');
    expect(weekKeyFor(utcInstant, NYC)).toBe('2026-W17');
  });

  it('returns a YYYY-Www string for any timezone', () => {
    const t = new Date('2026-05-03T12:00:00Z');
    for (const tz of [0, TOKYO, SYDNEY, NYC, LA]) {
      expect(weekKeyFor(t, tz)).toMatch(/^\d{4}-W\d{2}$/);
    }
  });
});

describe('nextRollover', () => {
  it('returns a future timestamp', () => {
    const now = new Date();
    expect(nextRollover(now)).toBeGreaterThan(now.getTime());
    expect(nextRollover(now, TOKYO)).toBeGreaterThan(now.getTime());
  });

  it('Tokyo countdown ends sooner than UTC countdown when both wait for local Sunday 23:59', () => {
    // Friday 2026-05-01 at 12:00 UTC. UTC's local Sunday 23:59 is 2026-05-03 23:59 UTC.
    // Tokyo's local Sunday 23:59 is 2026-05-03 23:59 JST = 2026-05-03 14:59 UTC.
    // Tokyo's countdown should end ~9 hours BEFORE UTC's.
    const t = new Date('2026-05-01T12:00:00Z');
    const utcRollover = nextRollover(t, 0);
    const tokyoRollover = nextRollover(t, TOKYO);
    // Both within the same calendar week, but Tokyo finishes first.
    expect(tokyoRollover).toBeLessThan(utcRollover);
    // Difference should be ~9 hours (the JST offset).
    const hoursEarlier = (utcRollover - tokyoRollover) / 3_600_000;
    expect(hoursEarlier).toBeGreaterThan(8);
    expect(hoursEarlier).toBeLessThan(10);
  });

  it('NYC countdown ends LATER than UTC countdown', () => {
    const t = new Date('2026-05-01T12:00:00Z');
    const utcRollover = nextRollover(t, 0);
    const nycRollover = nextRollover(t, NYC);
    expect(nycRollover).toBeGreaterThan(utcRollover);
  });

  it('skips today when local Sunday 23:59 has already passed', () => {
    // Sunday 2026-05-03 at 23:59:30 Tokyo local = Sunday 14:59:30 UTC.
    // The local Sunday 23:59:00 boundary already passed (30s ago in local time)
    // → countdown should jump to the FOLLOWING week.
    const t = new Date('2026-05-03T14:59:30Z');
    const ms = nextRollover(t, TOKYO);
    const days = (ms - t.getTime()) / 86400000;
    expect(days).toBeGreaterThan(6);
    expect(days).toBeLessThan(8);
  });
});

describe('computeCohortRollover — promote/hold/demote math', () => {
  it('top PROMOTE_TOP members move up one tier', () => {
    const members = Array.from({ length: 30 }, (_, i) =>
      fakeMember(`u${i}`, 1000 - i * 10, 'silver'));
    const result = computeCohortRollover(members);
    for (let i = 0; i < PROMOTE_TOP; i++) {
      expect(result[i].toTier).toBe('gold');
      expect(result[i].fromTier).toBe('silver');
      expect(result[i].rank).toBe(i + 1);
    }
  });

  it('bottom DEMOTE_BOTTOM members move down one tier', () => {
    const members = Array.from({ length: 30 }, (_, i) =>
      fakeMember(`u${i}`, 1000 - i * 10, 'silver'));
    const result = computeCohortRollover(members);
    for (let i = result.length - DEMOTE_BOTTOM; i < result.length; i++) {
      expect(result[i].toTier).toBe('bronze');
    }
  });

  it('middle members hold their tier', () => {
    const members = Array.from({ length: 30 }, (_, i) =>
      fakeMember(`u${i}`, 1000 - i * 10, 'gold'));
    const result = computeCohortRollover(members);
    for (let i = PROMOTE_TOP; i < result.length - DEMOTE_BOTTOM; i++) {
      expect(result[i].toTier).toBe('gold');
    }
  });

  it('top of the highest league cannot promote past the cap', () => {
    const members = Array.from({ length: 10 }, (_, i) =>
      fakeMember(`u${i}`, 1000 - i, 'diamond'));
    const result = computeCohortRollover(members);
    for (const r of result.slice(0, PROMOTE_TOP)) {
      expect(r.toTier).toBe('diamond'); // already at the top
    }
  });

  it('bottom of the lowest league cannot demote past the floor', () => {
    const members = Array.from({ length: 30 }, (_, i) =>
      fakeMember(`u${i}`, 1000 - i, 'bronze'));
    const result = computeCohortRollover(members);
    for (const r of result.slice(-DEMOTE_BOTTOM)) {
      expect(r.toTier).toBe('bronze'); // already at the floor
    }
  });

  it('sorts by weeklyXp descending — highest XP wins rank 1', () => {
    const members = [
      fakeMember('alice', 50, 'bronze'),
      fakeMember('bob',  500, 'bronze'),
      fakeMember('carl', 250, 'bronze'),
    ];
    const result = computeCohortRollover(members);
    expect(result[0].uid).toBe('bob');
    expect(result[1].uid).toBe('carl');
    expect(result[2].uid).toBe('alice');
  });

  it('handles missing tier as "bronze" default', () => {
    const result = computeCohortRollover([{ uid: 'x', weeklyXp: 1000 }]);
    expect(result[0].fromTier).toBe('bronze');
  });
});
