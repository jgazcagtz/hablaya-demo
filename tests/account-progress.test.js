import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  docs: new Map(),
  writes: [],
}));

function snap(path) {
  if (!mocks.docs.has(path)) return { exists: false, data: () => ({}) };
  return { exists: true, data: () => mocks.docs.get(path) };
}

function write(path, data, options = {}) {
  mocks.writes.push({ path, data, options });
  mocks.docs.set(path, options.merge
    ? { ...(mocks.docs.get(path) || {}), ...data }
    : { ...data });
}

vi.mock('firebase-admin/firestore', () => ({
  FieldValue: {
    serverTimestamp: () => 'server-time',
  },
}));

vi.mock('../lib/firebase-admin.js', () => ({
  db: vi.fn(() => ({
    doc: vi.fn((path) => ({
      path,
      get: vi.fn(async () => snap(path)),
      set: vi.fn(async (data, options) => write(path, data, options)),
    })),
    runTransaction: vi.fn(async (fn) => {
      const pending = [];
      const result = await fn({
        get: vi.fn(async (ref) => snap(ref.path)),
        set: vi.fn((ref, data, options) => pending.push({ path: ref.path, data, options })),
      });
      pending.forEach(({ path, data, options }) => write(path, data, options));
      return result;
    }),
  })),
}));

const {
  ensureAccountProgressSummary,
  overlayAccountProgress,
  seedAccountProgress,
} = await import('../lib/account-progress.js');

beforeEach(() => {
  mocks.docs.clear();
  mocks.writes = [];
});

describe('account progress authority', () => {
  it('migrates the best legacy account values without copying track learning state', () => {
    const account = seedAccountProgress({
      targetLanguage: 'en',
      xp: 900,
      streak: 5,
      dailyXp: 25,
      dailyGoalXp: 80,
      lastActiveDay: '2026-07-22',
      skills: { reading: 99 },
    }, {
      targetLanguage: 'pt',
      xp: 700,
      streak: 2,
      dailyXp: 10,
      lastActiveDay: '2026-07-23',
      skills: { speaking: 40 },
    }, { language: 'pt' });

    expect(account).toMatchObject({
      accountProgressVersion: 1,
      accountScope: 'account',
      xp: 900,
      streak: 2,
      dailyXp: 10,
      dailyGoalXp: 80,
      lastActiveDay: '2026-07-23',
      migratedFromLanguage: 'pt',
    });
    expect(account).not.toHaveProperty('skills');
    expect(account).not.toHaveProperty('targetLanguage');
  });

  it('keeps a versioned root summary authoritative over stale track mirrors', () => {
    const account = seedAccountProgress({
      accountProgressVersion: 1,
      xp: 120,
      streak: 3,
      dailyXp: 14,
      dailyGoalXp: 60,
      lastActiveDay: '2026-07-23',
    }, {
      xp: 999,
      streak: 99,
      dailyXp: 999,
      dailyGoalXp: 500,
    }, { language: 'de' });

    expect(account).toMatchObject({
      xp: 120,
      streak: 3,
      dailyXp: 14,
      dailyGoalXp: 60,
    });
  });

  it('overlays only account fields while retaining language-track evidence', () => {
    const summary = overlayAccountProgress({
      xp: 15,
      streak: 1,
      cefrLevel: 'A2',
      skills: { speaking: 7 },
      wordsLearned: 12,
    }, {
      accountProgressVersion: 1,
      xp: 450,
      streak: 8,
      dailyXp: 35,
      dailyGoalXp: 75,
      lastActiveDay: '2026-07-23',
    });

    expect(summary).toMatchObject({
      xp: 450,
      lifetimeXp: 450,
      streak: 8,
      dailyXp: 35,
      dailyGoalXp: 75,
      cefrLevel: 'A2',
      skills: { speaking: 7 },
      wordsLearned: 12,
    });
  });

  it('lazily establishes the authority once and makes later migrations idempotent', async () => {
    const first = await ensureAccountProgressSummary({
      uid: 'user-1',
      language: 'pt',
      trackSummary: { xp: 75, streak: 4, dailyXp: 20, dailyGoalXp: 60 },
    });
    const second = await ensureAccountProgressSummary({
      uid: 'user-1',
      language: 'en',
      trackSummary: { xp: 999, streak: 20, dailyXp: 500, dailyGoalXp: 500 },
    });

    expect(first).toMatchObject({
      accountProgressVersion: 1,
      xp: 75,
      streak: 4,
      migratedFromLanguage: 'pt',
    });
    expect(second).toMatchObject({
      accountProgressVersion: 1,
      xp: 75,
      streak: 4,
      dailyGoalXp: 60,
      migratedFromLanguage: 'pt',
    });
    expect(mocks.writes.filter((write) => write.path === 'users/user-1/progress/summary')).toHaveLength(1);
  });
});
