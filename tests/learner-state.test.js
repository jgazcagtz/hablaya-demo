import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  docs: new Map(),
  writes: [],
}));

vi.mock('firebase-admin/firestore', () => ({
  FieldValue: { serverTimestamp: () => 'server-time' },
}));

function snap(path) {
  return mocks.docs.has(path)
    ? { exists: true, data: () => mocks.docs.get(path) }
    : { exists: false, data: () => ({}) };
}

vi.mock('../lib/firebase-admin.js', () => ({
  db: vi.fn(() => ({
    doc: vi.fn((path) => ({ path, get: vi.fn(async () => snap(path)) })),
    runTransaction: vi.fn(async (fn) => fn({
      get: vi.fn(async (ref) => snap(ref.path)),
      set: vi.fn((ref, value) => {
        mocks.writes.push(ref.path);
        mocks.docs.set(ref.path, value);
      }),
    })),
  })),
}));

vi.mock('../lib/languageTracks.js', () => ({
  trackSubdocPath: vi.fn((uid, language, collection, docId) =>
    `users/${uid}/languageTracks/${language}/${collection}/${docId}`),
}));

const {
  legacyStateMatchesTrack,
  readPlanForTrack,
  readProgressSummaryForTrack,
} = await import('../lib/learner-state.js');

beforeEach(() => {
  mocks.docs.clear();
  mocks.writes = [];
});

describe('track-safe learner state readers', () => {
  it('rejects a legacy plan whose target language differs from the requested track', async () => {
    mocks.docs.set('users/user-1/plan/current', {
      targetLanguage: 'en',
      level: 'A2',
      units: [],
    });

    const out = await readPlanForTrack({
      uid: 'user-1',
      language: 'pt',
      profile: { activeTargetLanguage: 'pt' },
    });

    expect(out).toEqual({ plan: null, source: 'legacy_mismatch' });
  });

  it('accepts a matching legacy plan and rejects a mismatched track document', async () => {
    mocks.docs.set('users/user-1/plan/current', {
      targetLanguage: 'pt',
      level: 'A2',
      units: [],
    });
    const legacy = await readPlanForTrack({
      uid: 'user-1',
      language: 'pt',
      profile: { activeTargetLanguage: 'pt' },
    });
    expect(legacy.source).toBe('legacy_migrated');
    expect(legacy.plan.targetLanguage).toBe('pt');
    expect(mocks.docs.get('users/user-1/languageTracks/pt/plan/current')).toMatchObject({
      targetLanguage: 'pt',
      stateMigrationVersion: 1,
      stateMigrationSource: 'legacy',
    });

    const repeated = await readPlanForTrack({
      uid: 'user-1',
      language: 'pt',
      profile: { activeTargetLanguage: 'pt' },
    });
    expect(repeated.source).toBe('track');
    expect(mocks.writes).toHaveLength(1);

    mocks.docs.set('users/user-1/languageTracks/pt/plan/current', {
      targetLanguage: 'en',
      level: 'A2',
      units: [],
    });
    const mismatch = await readPlanForTrack({
      uid: 'user-1',
      language: 'pt',
      profile: { activeTargetLanguage: 'pt' },
    });
    expect(mismatch).toEqual({ plan: null, source: 'track_mismatch' });
  });

  it('uses unscoped legacy state only for an implicit old-account request', async () => {
    const state = { xp: 75 };
    expect(legacyStateMatchesTrack(state, {
      language: 'en',
      profile: {},
      allowUnscopedLegacy: false,
    })).toBe(false);
    expect(legacyStateMatchesTrack(state, {
      language: 'pt',
      profile: { activeTargetLanguage: 'pt' },
      allowUnscopedLegacy: false,
    })).toBe(false);
    expect(legacyStateMatchesTrack(state, {
      language: 'en',
      profile: {},
      allowUnscopedLegacy: true,
    })).toBe(true);

    mocks.docs.set('users/user-1/progress/summary', state);
    const out = await readProgressSummaryForTrack({
      uid: 'user-1',
      language: 'en',
      profile: {},
      allowUnscopedLegacy: true,
    });
    expect(out.source).toBe('legacy_migrated');
    expect(out.summary).toMatchObject({
      xp: 75,
      targetLanguage: 'en',
      stateMigrationVersion: 1,
    });
  });

  it('never copies the new account-wide progress authority into a language track', async () => {
    mocks.docs.set('users/user-1/progress/summary', {
      accountProgressVersion: 1,
      xp: 900,
      streak: 8,
    });
    const out = await readProgressSummaryForTrack({
      uid: 'user-1',
      language: 'fr',
      profile: { activeTargetLanguage: 'fr' },
      allowUnscopedLegacy: true,
    });
    expect(out).toEqual({ summary: null, source: 'account_only' });
    expect(mocks.docs.has('users/user-1/languageTracks/fr/progress/summary')).toBe(false);
  });
});
