// Unit tests for the pure helpers in lib/ratelimit.js.
//
// HablaYa! is fully free; the only logic worth testing here is the daily/weekly
// bucket key derivation that drives `consume()`. The tier-based helpers
// (effectivelyPaid, chatLimitFor, planSummaryFor, etc.) were removed when
// paid plans were retired.

import { describe, it, expect } from 'vitest';
import {
  CHAT_DAILY_LIMIT,
  TTS_CHARS_DAILY_LIMIT,
  ILLUSTRATE_DAILY_LIMIT,
  CAFE_TURNS_DAILY_LIMIT,
  RateLimitError,
} from '../lib/ratelimit.js';

describe('daily limit constants', () => {
  it('exports generous abuse-guard caps that are never user-facing', () => {
    expect(CHAT_DAILY_LIMIT).toBeGreaterThanOrEqual(500);
    expect(TTS_CHARS_DAILY_LIMIT).toBeGreaterThanOrEqual(50000);
    expect(ILLUSTRATE_DAILY_LIMIT).toBeGreaterThanOrEqual(10);
    expect(CAFE_TURNS_DAILY_LIMIT).toBeGreaterThanOrEqual(100);
  });
});

describe('RateLimitError', () => {
  it('carries bucket / limit / used metadata and a 429 status', () => {
    const err = new RateLimitError('chat_daily', 1000, 1000);
    expect(err.status).toBe(429);
    expect(err.bucket).toBe('chat_daily');
    expect(err.limit).toBe(1000);
    expect(err.used).toBe(1000);
  });
});
