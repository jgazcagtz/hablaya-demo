import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  fallbackReads: 0,
}));

vi.mock('firebase-admin/firestore', () => ({
  FieldValue: {
    increment: (value) => ({ increment: value }),
    serverTimestamp: () => 'server-time',
  },
}));

vi.mock('../lib/external-refs.js', () => ({
  recordExternalRef: vi.fn(async () => {}),
}));

vi.mock('../lib/firebase-admin.js', () => ({
  db: vi.fn(() => ({
    doc: vi.fn((path) => ({
      path,
      get: vi.fn(async () => {
        if (path === 'users/user-1') {
          return { exists: true, data: () => ({ tzOffsetMinutes: 0 }) };
        }
        if (path.includes('/members/user-1')) {
          return { exists: true, data: () => ({ uid: 'user-1', cohortId: 'cohort-1' }) };
        }
        if (path.includes('/cohorts/cohort-1')) {
          return { exists: true, data: () => ({ tier: 'gold' }) };
        }
        return { exists: false, data: () => ({}) };
      }),
    })),
    collection: vi.fn((path) => ({
      where: vi.fn(() => {
        let ordered = false;
        const query = {
          __path: path,
          get __ordered() {
            return ordered;
          },
          orderBy: vi.fn(() => {
            ordered = true;
            return query;
          }),
          limit: vi.fn(() => query),
          get: vi.fn(async () => {
            if (ordered) throw Object.assign(new Error('index required'), { status: 400 });
            mocks.fallbackReads += 1;
            return {
              docs: [
                { data: () => ({ uid: 'low', weeklyXp: 10 }) },
                { data: () => ({ uid: 'user-1', weeklyXp: 80 }) },
                { data: () => ({ uid: 'high', weeklyXp: 120 }) },
              ],
            };
          }),
        };
        return query;
      }),
    })),
  })),
}));

const { bumpWeeklyXpInTransaction, getCurrentCohortFor } = await import('../lib/leagues.js');

beforeEach(() => {
  mocks.fallbackReads = 0;
});

describe('League index fallback', () => {
  it('returns a ranked cohort from the single-field fallback query', async () => {
    const result = await getCurrentCohortFor('user-1');

    expect(mocks.fallbackReads).toBe(1);
    expect(result).toMatchObject({
      tier: 'gold',
      cohortId: 'cohort-1',
      me: { uid: 'user-1', weeklyXp: 80, rank: 2 },
    });
    expect(result.members.map(({ uid, rank }) => ({ uid, rank }))).toEqual([
      { uid: 'high', rank: 1 },
      { uid: 'user-1', rank: 2 },
      { uid: 'low', rank: 3 },
    ]);
  });

  it('picks the least-full cohort through the transaction fallback query', async () => {
    const writes = [];
    const tx = {
      get: vi.fn(async (target) => {
        if (target?.__path?.includes('/cohorts')) {
          if (target.__ordered) {
            throw Object.assign(new Error('index required'), { status: 400 });
          }
          mocks.fallbackReads += 1;
          return {
            empty: false,
            docs: [
              { id: 'cohort-full', data: () => ({ memberCount: 30 }) },
              { id: 'cohort-open', data: () => ({ memberCount: 12 }) },
            ],
          };
        }
        if (target?.path?.includes('/members/new-user')) {
          return { exists: false, data: () => ({}) };
        }
        if (target?.path === 'users/new-user') {
          return { exists: true, data: () => ({ league: { tier: 'gold' } }) };
        }
        throw new Error(`unexpected read: ${target?.path || target?.__path || 'unknown'}`);
      }),
      set: vi.fn((ref, data, options) => writes.push({ path: ref.path, data, options })),
    };

    const result = await bumpWeeklyXpInTransaction(tx, 'new-user', 0, null, 'New learner', 0);

    expect(mocks.fallbackReads).toBe(1);
    expect(result).toMatchObject({
      uid: 'new-user',
      tier: 'gold',
      cohortId: 'cohort-open',
      weeklyXp: 0,
    });
    expect(writes).toEqual(expect.arrayContaining([
      expect.objectContaining({
        path: expect.stringContaining('/cohorts/cohort-open'),
      }),
      expect.objectContaining({
        path: expect.stringContaining('/members/new-user'),
      }),
    ]));
  });
});
