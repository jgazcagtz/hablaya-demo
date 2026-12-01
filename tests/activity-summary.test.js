import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  docs: new Map(),
  writes: [],
}));

vi.mock('firebase-admin/firestore', () => ({
  FieldValue: { serverTimestamp: () => 'server-time' },
}));

vi.mock('../lib/languageTracks.js', () => ({
  trackSubdocPath: (uid, language, collection, id) => (
    `users/${uid}/languageTracks/${language}/${collection}/${id}`
  ),
}));

vi.mock('../lib/firebase-admin.js', () => ({
  db: vi.fn(() => ({
    doc: vi.fn((path) => ({
      path,
      get: vi.fn(async () => ({
        exists: mocks.docs.has(path),
        data: () => mocks.docs.get(path),
      })),
    })),
    runTransaction: vi.fn(async (callback) => callback({
      get: vi.fn(async (ref) => ({
        exists: mocks.docs.has(ref.path),
        data: () => mocks.docs.get(ref.path),
      })),
      set: vi.fn((ref, patch, options = {}) => {
        mocks.writes.push({ path: ref.path, patch });
        mocks.docs.set(ref.path, options.merge
          ? { ...(mocks.docs.get(ref.path) || {}), ...patch }
          : patch);
      }),
    })),
  })),
}));

const { recordActivitySummary, activitySummaryRef, __activitySummaryTest } = await import('../lib/activity-summary.js');

beforeEach(() => {
  mocks.docs.clear();
  mocks.writes = [];
});

afterEach(() => {
  vi.useRealTimers();
});

function summary(language = 'en') {
  return mocks.docs.get(`users/user-1/languageTracks/${language}/activitySummary/current`);
}

describe('activity summary', () => {
  it('normalizes percentage scores without collapsing them to full mastery', () => {
    expect(__activitySummaryTest.finiteScore(82)).toBe(0.82);
    expect(__activitySummaryTest.finiteScore(0.82)).toBe(0.82);
  });

  it('stores a compact per-track outcome profile', async () => {
    const result = await recordActivitySummary({
      uid: 'user-1',
      language: 'pt',
      activityId: 'cafe',
      mode: 'roleplay',
      skill: 'speaking',
      score: 0.82,
      weakItems: ['article agreement'],
      responseModality: 'typed',
      topicId: 'a2-food-service',
      courseRunId: 'topic-quest:a2-food-service:a2-food-service-core',
      questStep: 'produce',
      eventId: 'cafe:pt:attempt-1:complete',
    });

    expect(result).toMatchObject({ ok: true, replay: false });
    expect(activitySummaryRef('user-1', 'pt').path)
      .toBe('users/user-1/languageTracks/pt/activitySummary/current');
    expect(summary('pt').byActivity.cafe).toMatchObject({
      completionCount: 1,
      score: 0.82,
      topicId: 'a2-food-service',
      courseRunId: 'topic-quest:a2-food-service:a2-food-service-core',
      questStep: 'produce',
    });
    expect(summary('pt').recent).toHaveLength(1);
  });

  it('uses the learner local day and does not coerce an omitted due date to epoch zero', async () => {
    vi.useFakeTimers();
    const nowMs = Date.UTC(2026, 7, 28, 1, 0, 0);
    vi.setSystemTime(nowMs);
    const result = await recordActivitySummary({
      uid: 'user-1',
      language: 'en',
      activityId: 'grammar-repair',
      eventId: 'grammar-repair:attempt-1',
      score: 0.6,
      weakItems: ['word order'],
      learningOutcomeCount: 2,
      learningOutcomeVersion: 1,
      nextActionEligible: true,
      tzOffsetMinutes: 360,
    });

    expect(result.entry).toMatchObject({
      activityDay: '2026-08-27',
      learningOutcomeCount: 2,
      learningOutcomeVersion: 1,
      nextActionEligible: true,
    });
    expect(result.entry.nextDueAtMs).toBe(nowMs + 86_400_000);
    expect(result.entry.nextDueAtMs).not.toBe(0);
  });

  it('falls back to the persisted learner timezone for callers without an offset', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(Date.UTC(2026, 7, 28, 1, 0, 0));
    mocks.docs.set('users/user-1', { tzOffsetMinutes: 360 });

    const result = await recordActivitySummary({
      uid: 'user-1', language: 'en', activityId: 'story', eventId: 'story:attempt-1',
    });

    expect(result.entry.activityDay).toBe('2026-08-27');
  });

  it('replays duplicate completion IDs without incrementing outcomes', async () => {
    const input = {
      uid: 'user-1',
      language: 'en',
      activityId: 'story',
      eventId: 'story:en:attempt-1:complete',
      score: 0.5,
    };
    await recordActivitySummary(input);
    const replay = await recordActivitySummary(input);

    expect(replay).toEqual({ ok: true, replay: true });
    expect(summary().byActivity.story.completionCount).toBe(1);
    expect(mocks.writes).toHaveLength(2);
  });

  it('keeps exactly-once protection after the compact recent window rolls over', async () => {
    const original = {
      uid: 'user-1',
      language: 'en',
      activityId: 'story',
      eventId: 'story:en:original:complete',
      score: 0.5,
    };
    await recordActivitySummary(original);
    for (let index = 0; index < 30; index += 1) {
      await recordActivitySummary({
        ...original,
        eventId: `story:en:later-${index}:complete`,
      });
    }
    expect(summary().recentEventIds).not.toContain(original.eventId);

    const replay = await recordActivitySummary(original);
    expect(replay).toEqual({ ok: true, replay: true });
    expect(summary().byActivity.story.completionCount).toBe(31);
  });

  it('tracks starts and abandonment without inflating completion counts', async () => {
    const base = {
      uid: 'user-1',
      language: 'en',
      activityId: 'topic-quest',
      mode: 'guided',
      courseRunId: 'topic-quest:a1-self-family:a1-self-family-core',
    };
    await recordActivitySummary({
      ...base,
      status: 'started',
      eventId: 'topic-quest:start:1',
    });
    await recordActivitySummary({
      ...base,
      status: 'abandoned',
      eventId: 'topic-quest:abandon:1',
    });

    expect(summary().byActivity['topic-quest']).toMatchObject({
      startCount: 1,
      abandonmentCount: 1,
      completionCount: 0,
      status: 'abandoned',
    });
    expect(summary().recent[0]).not.toHaveProperty('completedAtMs');
    expect(summary().recent[0]).not.toHaveProperty('nextDueAtMs');
    expect(summary().recent[0]).toHaveProperty('abandonedAtMs');
  });
});
