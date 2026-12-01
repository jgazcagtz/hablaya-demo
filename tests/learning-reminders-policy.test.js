import { describe, expect, it } from 'vitest';

import {
  __learningReminderTest,
  cadencePolicy,
  nextCadenceSendAt,
  nextLocalSendAt,
  selectLearningReminderCandidate,
  zonedDateParts,
} from '../lib/learning-reminders.js';

describe('Smart Learning Reminder policy', () => {
  it('enforces the locked smart, weekly, and daily frequency ceilings', () => {
    expect(cadencePolicy('smart')).toMatchObject({ minGapMs: 48 * 60 * 60 * 1000, maxInWindow: 2 });
    expect(cadencePolicy('weekly')).toMatchObject({ minGapMs: 7 * 24 * 60 * 60 * 1000, maxInWindow: 1 });
    expect(cadencePolicy('daily')).toMatchObject({ minGapMs: 24 * 60 * 60 * 1000, maxInWindow: 1 });
  });

  it('schedules only at the preferred local hour inside 08:00-20:00', () => {
    const now = new Date('2026-08-27T10:00:00.000Z');
    const next = nextLocalSendAt({
      now,
      timezone: 'America/Mexico_City',
      preferredHour: 18,
    });
    expect(zonedDateParts(next, 'America/Mexico_City')).toMatchObject({
      year: 2026, month: 8, day: 27, hour: 18, minute: 0,
    });
    expect(() => nextLocalSendAt({ now, preferredHour: 7 })).toThrow('invalid_preferred_hour');
    expect(() => nextLocalSendAt({ now, preferredHour: 21 })).toThrow('invalid_preferred_hour');
  });

  it('keeps Smart cadence at least 48h apart and at most two sends per rolling seven days', () => {
    const now = new Date('2026-08-27T16:00:00.000Z');
    const recentSentAtMs = [
      new Date('2026-08-22T23:00:00.000Z').getTime(),
      new Date('2026-08-26T23:00:00.000Z').getTime(),
    ];
    const next = nextCadenceSendAt({
      now,
      timezone: 'America/Mexico_City',
      preferredHour: 18,
      frequency: 'smart',
      recentSentAtMs,
    });
    expect(next.getTime()).toBeGreaterThanOrEqual(new Date('2026-08-29T23:00:00.000Z').getTime());
    expect(zonedDateParts(next, 'America/Mexico_City').hour).toBe(18);
  });

  it('honors the selected local weekday for weekly reminders', () => {
    const next = nextCadenceSendAt({
      now: new Date('2026-08-27T12:00:00.000Z'), // Thursday
      timezone: 'America/Mexico_City',
      preferredHour: 18,
      preferredWeekday: 1, // Monday
      frequency: 'weekly',
    });
    const parts = zonedDateParts(next, 'America/Mexico_City');
    expect(parts).toMatchObject({ year: 2026, month: 8, day: 31, hour: 18 });
  });

  it('recognizes saved scenario missions after 24h but not their completed run', () => {
    const nowMs = new Date('2026-08-27T12:00:00.000Z').getTime();
    const saved = __learningReminderTest.topicQuestResume([{
      activityId: 'mission:market-rescue',
      source: 'play',
      status: 'saved',
      recordedAtMs: nowMs - 25 * 60 * 60 * 1000,
    }], nowMs);
    expect(saved).toMatchObject({ runId: 'mission:market-rescue', scenarioMission: true });
    expect(__learningReminderTest.topicQuestResume([{
      activityId: 'mission:market-rescue',
      source: 'play',
      status: 'completed',
      recordedAtMs: nowMs - 25 * 60 * 60 * 1000,
    }], nowMs)).toBeNull();
  });

  it('recognizes the durable active-mission pointer only after 24h and before expiry', () => {
    const nowMs = new Date('2026-08-27T12:00:00.000Z').getTime();
    expect(__learningReminderTest.activeMissionResume({
      attemptId: 'attempt-1',
      status: 'saved',
      updatedAtMs: nowMs - 25 * 60 * 60 * 1000,
      expiresAt: new Date(nowMs + 2 * 86400000),
    }, nowMs)).toMatchObject({ runId: 'attempt-1', scenarioMission: true });
    expect(__learningReminderTest.activeMissionResume({
      attemptId: 'attempt-1',
      status: 'saved',
      updatedAtMs: nowMs - 2 * 60 * 60 * 1000,
      expiresAt: new Date(nowMs + 2 * 86400000),
    }, nowMs)).toBeNull();
  });

  it('uses the locked priority order and emits no candidate for cold or completed accounts', () => {
    const now = new Date('2026-08-27T12:00:00.000Z');
    const all = {
      dueReviewCount: 3,
      resumableMission: { runId: 'quest-1', latestAtMs: now.getTime() - 2 * 86400000 },
      weeklyPlanReady: true,
    };
    expect(selectLearningReminderCandidate(all, now).reason).toBe('due_review');
    expect(selectLearningReminderCandidate({ ...all, dueReviewCount: 0 }, now).reason).toBe('resumable_mission');
    expect(selectLearningReminderCandidate({
      ...all, dueReviewCount: 0, resumableMission: null,
    }, now).reason).toBe('weekly_plan');
    expect(selectLearningReminderCandidate({
      dueReviewCount: 0, resumableMission: null, weeklyPlanReady: false,
    }, now)).toBeNull();
  });
});
