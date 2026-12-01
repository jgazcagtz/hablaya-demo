import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  docs: new Map(),
  writes: [],
}));

function snapshot(path) {
  return mocks.docs.has(path)
    ? { exists: true, data: () => mocks.docs.get(path) }
    : { exists: false, data: () => ({}) };
}

function write(path, value, options = {}) {
  mocks.writes.push({ path, value, options });
  mocks.docs.set(path, options.merge
    ? { ...(mocks.docs.get(path) || {}), ...value }
    : value);
}

vi.mock('firebase-admin/firestore', () => ({
  FieldValue: { serverTimestamp: () => 'server-time' },
}));

vi.mock('../lib/languageTracks.js', () => ({
  trackSubdocPath: (uid, language, collection, id) =>
    `users/${uid}/languageTracks/${language}/${collection}/${id}`,
}));

vi.mock('../lib/firebase-admin.js', () => ({
  db: vi.fn(() => ({
    doc: vi.fn((path) => ({ path })),
    runTransaction: vi.fn(async (callback) => callback({
      get: vi.fn(async (ref) => snapshot(ref.path)),
      set: vi.fn((ref, value, options) => write(ref.path, value, options)),
    })),
  })),
}));

const {
  LEARNING_ITEM_OUTCOME_SCHEMA,
  LEARNING_ITEM_OUTCOME_VERSION,
  learningItemOutcomeId,
  learningOutcomesFromActivityAttempt,
  normalizeLearningItemOutcome,
  persistLearningItemOutcomes,
} = await import('../lib/learning-item-outcomes.js');

const DAY_MS = 86_400_000;
const SUMMARY_PATH = 'users/user-1/languageTracks/en/activitySummary/current';

beforeEach(() => {
  mocks.docs.clear();
  mocks.writes = [];
});

describe('LearningItemOutcomeV1 normalization', () => {
  it('keeps canonical learning dimensions and drops private or reward-bearing fields', () => {
    const normalized = normalizeLearningItemOutcome({
      itemId: 'item-1',
      word: 'station',
      activityId: 'game:dictation-dash',
      mode: 'dictation-dash',
      skill: 'writing',
      topicId: 'a2-travel',
      lessonId: 'travel-core',
      courseRunId: 'topic-quest:a2-travel:travel-core',
      modality: 'typed_recall',
      difficulty: 'A2',
      firstTryCorrect: false,
      attempts: 2,
      correct: true,
      repairResult: 'repaired',
      scaffoldLevel: 1,
      weakItem: 'private@example.com',
      response: 'a raw learner response',
      answer: 'the private answer key',
      transcript: 'raw voice transcript',
      prompt: 'private prompt',
      xp: 999_999,
    }, { attemptId: 'attempt-1', language: 'en', nowMs: 1_000 });

    expect(normalized).toMatchObject({
      schema: LEARNING_ITEM_OUTCOME_SCHEMA,
      outcomeVersion: LEARNING_ITEM_OUTCOME_VERSION,
      attemptId: 'attempt-1',
      itemId: 'item-1',
      skill: 'writing',
      topicId: 'a2-travel',
      modality: 'typed_recall',
      difficulty: 'A2',
      firstTryCorrect: false,
      attempts: 2,
      correct: true,
      repairResult: 'repaired',
      scaffoldLevel: 1,
      weakItem: '',
      recordedAtMs: 1_000,
    });
    expect(normalized.outcomeId).toBe(learningItemOutcomeId('attempt-1', 'item-1', 1));
    expect(normalized.canonicalItemId).toMatch(/^li_[a-f0-9]{32}$/);
    for (const forbidden of ['response', 'answer', 'transcript', 'prompt', 'xp', 'email']) {
      expect(normalized).not.toHaveProperty(forbidden);
    }
  });

  it('derives first-try and repair evidence from server-stored response history', () => {
    const outcomes = learningOutcomesFromActivityAttempt({
      attempt: {
        attemptId: 'attempt-game-1',
        mode: 'memory',
        items: [{ id: 'pair-1', word: 'station', difficulty: 'A2', responseType: 'pair' }],
        responseHistory: [
          { itemId: 'pair-1', correct: false, response: 'wrong' },
          { itemId: 'pair-1', correct: true, response: 'pair-1' },
        ],
      },
      activityId: 'game:memory',
      skill: 'vocab',
    });

    expect(outcomes).toEqual([expect.objectContaining({
      itemId: 'pair-1',
      firstTryCorrect: false,
      attempts: 2,
      correct: true,
      repairResult: 'repaired',
      weakItem: 'station',
      modality: 'pair',
    })]);
    expect(outcomes[0]).not.toHaveProperty('response');
  });

  it('does not recycle text derived from conversation or uploaded clip sources', () => {
    const [conversation] = learningOutcomesFromActivityAttempt({
      attempt: {
        attemptId: 'attempt-chat-1',
        mode: 'chat-quest',
        metadata: { challengeSource: 'conversation' },
        items: [{ id: 'chat-1', word: 'My name is Private Person', source: 'conversation' }],
        answers: { 'chat-1': { correct: false } },
      },
    });
    expect(conversation.weakItem).toBe('');
  });
});

describe('LearningItemOutcomeV1 persistence', () => {
  it('advances the item schedule exactly once for duplicate completion delivery', async () => {
    const nowMs = Date.UTC(2026, 7, 27, 12);
    const draft = {
      itemId: 'item-1',
      word: 'station',
      activityId: 'practice:mistake-remix',
      mode: 'mistake_remix',
      skill: 'vocab',
      modality: 'choice',
      difficulty: 'A2',
      firstTryCorrect: false,
      attempts: 1,
      correct: false,
      weakItem: 'station',
    };
    const first = await persistLearningItemOutcomes({
      uid: 'user-1', language: 'en', attemptId: 'attempt-1', outcomes: [draft, draft], nowMs,
    });
    const replay = await persistLearningItemOutcomes({
      uid: 'user-1', language: 'en', attemptId: 'attempt-1', outcomes: [draft], nowMs: nowMs + 5_000,
    });

    expect(first).toMatchObject({
      ok: true,
      replay: false,
      newCount: 1,
      persistedCount: 1,
      weakItems: ['station'],
      nextDueAt: nowMs + DAY_MS,
      nextActionEligible: true,
    });
    expect(replay).toMatchObject({ ok: true, replay: true, newCount: 0, persistedCount: 1 });
    const summary = mocks.docs.get(SUMMARY_PATH);
    expect(summary.learningOutcomeCount).toBe(1);
    const [state] = Object.values(summary.learningItems);
    expect(state).toMatchObject({ reps: 0, lapses: 1, interval: 1, outcomeCount: 1 });
    expect(state.nextDueAt).toBe(nowMs + DAY_MS);

    const markerPath = [...mocks.docs.keys()].find((path) => path.includes('/learningItemOutcomes/'));
    const marker = mocks.docs.get(markerPath);
    expect(marker).toMatchObject({ schema: LEARNING_ITEM_OUTCOME_SCHEMA, weakItem: 'station' });
    for (const forbidden of ['response', 'answer', 'prompt', 'transcript', 'xp']) {
      expect(marker).not.toHaveProperty(forbidden);
    }
  });

  it('uses a new attempt as new evidence while retaining one canonical item state', async () => {
    const nowMs = Date.UTC(2026, 7, 27, 12);
    const base = {
      itemId: 'item-1', word: 'station', activityId: 'game:sprint', mode: 'sprint',
      skill: 'vocab', modality: 'choice', difficulty: 'A2', weakItem: 'station',
    };
    await persistLearningItemOutcomes({
      uid: 'user-1', language: 'en', attemptId: 'attempt-1', nowMs,
      outcomes: [{ ...base, firstTryCorrect: false, correct: false }],
    });
    const second = await persistLearningItemOutcomes({
      uid: 'user-1', language: 'en', attemptId: 'attempt-2', nowMs: nowMs + DAY_MS,
      outcomes: [{ ...base, firstTryCorrect: true, correct: true }],
    });

    expect(second).toMatchObject({ ok: true, replay: false, newCount: 1 });
    const summary = mocks.docs.get(SUMMARY_PATH);
    expect(summary.learningOutcomeCount).toBe(2);
    expect(Object.keys(summary.learningItems)).toHaveLength(1);
    const [state] = Object.values(summary.learningItems);
    expect(state).toMatchObject({ reps: 1, lapses: 1, outcomeCount: 2, lastCorrect: true });
  });
});
