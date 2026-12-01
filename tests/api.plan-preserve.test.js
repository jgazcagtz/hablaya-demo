import { beforeEach, describe, expect, it, vi } from 'vitest';

import { invoke } from './helpers/http.js';

const mocks = vi.hoisted(() => ({
  planJSON: vi.fn(),
  docSets: [],
  savedPlan: null,
  writeTrack: vi.fn(async () => {}),
  logWarn: vi.fn(),
  profile: {
    activeTargetLanguage: 'pt',
    targetLanguage: 'pt',
    nativeLanguage: 'es',
    cefrLevel: 'B1',
    goals: ['work'],
    hoursPerWeek: 8,
    dialectChoice: 'brazil',
  },
  track: {
    targetLanguage: 'pt',
    nativeLanguage: 'es',
    cefrLevel: 'B1',
    cefrSource: 'placement',
    goals: ['travel', 'work'],
    hoursPerWeek: 9,
    dialectChoice: 'brazil',
    planStaleAt: 'old-stale-marker',
    placementEvidence: {
      receptiveBand: 'B1',
      productiveBand: 'A2',
      skillScores: { listening: 0.8 },
    },
  },
}));

vi.mock('firebase-admin/firestore', () => ({
  FieldValue: {
    serverTimestamp: () => 'server-time',
    delete: () => ({ __delete: true }),
  },
}));

vi.mock('../lib/auth-node.js', () => ({
  requireUser: vi.fn(async () => ({ uid: 'user-1' })),
  corsHeaders: vi.fn(() => ({})),
  jsonResponse: vi.fn((res, status, body) => {
    res.statusCode = status;
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.end(JSON.stringify(body));
  }),
  handleError: vi.fn((err, _req, res) => {
    res.statusCode = err?.status || 500;
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.end(JSON.stringify({ error: err?.message || 'internal_error' }));
  }),
}));

vi.mock('../lib/firebase-admin.js', () => ({
  db: vi.fn(() => ({
    doc: vi.fn((path) => ({
      set: vi.fn(async (data, options) => mocks.docSets.push({ path, data, options })),
      get: vi.fn(async () => (
        path === 'users/user-1/languageTracks/pt/plan/current' && mocks.savedPlan
          ? { exists: true, data: () => mocks.savedPlan }
          : { exists: false, data: () => ({}) }
      )),
    })),
  })),
}));

vi.mock('../lib/providers.js', () => ({
  planJSON: mocks.planJSON,
}));

vi.mock('../lib/userProfile.js', () => ({
  getProfile: vi.fn(async () => mocks.profile),
}));

vi.mock('../lib/languageTracks.js', () => ({
  ensureLanguageTrack: vi.fn(async () => ({
    targetLanguage: 'pt',
    nativeLanguage: 'es',
    level: 'B1',
    profile: mocks.profile,
    track: mocks.track,
  })),
  readTrack: vi.fn(async () => ({ exists: true, language: 'pt', data: mocks.track })),
  trackSubdocPath: vi.fn((uid, language, collection, docId) =>
    `users/${uid}/languageTracks/${language}/${collection}/${docId}`),
  writeTrack: mocks.writeTrack,
}));

vi.mock('../lib/languageGoals.js', () => ({
  expandGoalHints: vi.fn((_language, goals) => goals.map((goal) => `hint:${goal}`)),
  getGoalsFor: vi.fn(() => ({
    universal: [],
    exams: [],
    cultural: [],
    regional: [],
    dialectChoice: { options: ['brazil'] },
  })),
  GOALS_VERSION: 2,
  MAX_GOALS: 6,
}));

vi.mock('../lib/ratelimit-ip.js', () => ({
  consumeIPSafe: vi.fn(async () => {}),
}));

vi.mock('../lib/logger.js', () => ({
  logWarn: mocks.logWarn,
}));

const handler = (await import('../api/plan.js')).default;

beforeEach(() => {
  vi.clearAllMocks();
  mocks.docSets = [];
  mocks.savedPlan = null;
  mocks.planJSON.mockRejectedValue(new Error('provider_down'));
  mocks.writeTrack.mockResolvedValue(undefined);
});

describe('POST /api/plan partial preference semantics', () => {
  it('preserves omitted track preferences and clears stale state only after persistence', async () => {
    const out = await invoke(handler, {
      method: 'POST',
      url: '/api/plan',
      headers: { authorization: 'Bearer test' },
      body: {
        targetLanguage: 'pt',
        nativeLanguage: 'es',
        level: 'B1',
      },
    });

    expect(out.statusCode).toBe(200);
    expect(out.json.plan).toMatchObject({
      targetLanguage: 'pt',
      level: 'B1',
      goals: ['travel', 'work'],
      hoursPerWeek: 9,
      dialectChoice: 'brazil',
      preferencesSnapshot: {
        goals: ['travel', 'work'],
        hoursPerWeek: 9,
        dialectChoice: 'brazil',
      },
    });
    expect(out.json.plan.placementBridge.reasons.join(' ')).toContain('listening:80%');
    expect(JSON.stringify(out.json.plan)).not.toContain('"answer":');
    expect(JSON.stringify(out.json.plan)).not.toContain('"assessment":');
    expect(JSON.stringify(out.json.plan)).not.toContain('"rubricKey":');
    expect(out.json.plan.placementSnapshot).toMatchObject({
      source: 'placement',
      receptiveBand: 'B1',
      productiveBand: 'A2',
      skillScores: { listening: 0.8 },
    });
    expect(mocks.docSets[0].data.units[0].lessons[0].exercises[0]).toHaveProperty('answer');
    expect(mocks.docSets.map((entry) => entry.path)).toEqual([
      'users/user-1/languageTracks/pt/plan/current',
      'users/user-1/plan/current',
    ]);
    expect(mocks.writeTrack).toHaveBeenLastCalledWith('user-1', 'pt', {
      planStaleAt: { __delete: true },
    }, { activate: true });
  });

  it('treats an empty goals array as a partial-update omission by default', async () => {
    const out = await invoke(handler, {
      method: 'POST',
      url: '/api/plan',
      headers: { authorization: 'Bearer test' },
      body: {
        targetLanguage: 'pt',
        goals: [],
      },
    });

    expect(out.statusCode).toBe(200);
    expect(out.json.plan.goals).toEqual(['travel', 'work']);
    expect(out.json.plan.preferencesSnapshot.goals).toEqual(['travel', 'work']);
  });

  it('clears goals only with the explicit replaceGoals flag', async () => {
    const out = await invoke(handler, {
      method: 'POST',
      url: '/api/plan',
      headers: { authorization: 'Bearer test' },
      body: {
        targetLanguage: 'pt',
        goals: [],
        replaceGoals: true,
      },
    });

    expect(out.statusCode).toBe(200);
    expect(out.json.plan.goals).toEqual([]);
    expect(out.json.plan.preferencesSnapshot.goals).toEqual([]);
  });

  it('does not acknowledge a plan when preference persistence fails', async () => {
    mocks.writeTrack.mockRejectedValueOnce(new Error('track_write_failed'));

    const out = await invoke(handler, {
      method: 'POST',
      url: '/api/plan',
      headers: { authorization: 'Bearer test' },
      body: { targetLanguage: 'pt' },
    });

    expect(out.statusCode).toBe(500);
    expect(out.json).toEqual({ error: 'track_write_failed' });
    expect(mocks.docSets).toHaveLength(0);
  });

  it('returns failure instead of success when stale-marker reconciliation is pending', async () => {
    mocks.writeTrack
      .mockResolvedValueOnce(undefined)
      .mockRejectedValueOnce(new Error('stale_marker_clear_failed'));

    const out = await invoke(handler, {
      method: 'POST',
      url: '/api/plan',
      headers: { authorization: 'Bearer test' },
      body: { targetLanguage: 'pt' },
    });

    expect(out.statusCode).toBe(500);
    expect(out.json).toEqual({ error: 'stale_marker_clear_failed' });
    expect(mocks.docSets.map((entry) => entry.path)).toEqual([
      'users/user-1/languageTracks/pt/plan/current',
      'users/user-1/plan/current',
    ]);
  });
});

describe('GET /api/plan Course V3 projection', () => {
  it('projects a stored legacy plan without losing learner preferences or placement metadata', async () => {
    mocks.savedPlan = {
      targetLanguage: 'pt',
      nativeLanguage: 'es',
      level: 'B1',
      goals: ['travel', 'work'],
      hoursPerWeek: 9,
      preferencesSnapshot: {
        goals: ['travel', 'work'],
        hoursPerWeek: 9,
        dialectChoice: 'brazil',
      },
      placementBridge: {
        level: 'B1',
        startTopicId: 'b1-social-conversations',
        reasons: ['placement evidence'],
      },
      units: Array.from({ length: 6 }, (_, unitIndex) => ({
        title: `Legacy unit ${unitIndex + 1}`,
        lessons: Array.from({ length: 4 }, (_, lessonIndex) => ({
          id: `legacy-${unitIndex + 1}-${lessonIndex + 1}`,
          exercises: [{ answer: 'private answer' }],
        })),
      })),
    };

    const out = await invoke(handler, {
      method: 'GET',
      url: '/api/plan?language=pt',
      headers: { authorization: 'Bearer test' },
    });

    expect(out.statusCode).toBe(200);
    expect(out.json.plan).toMatchObject({
      targetLanguage: 'pt',
      nativeLanguage: 'es',
      level: 'B1',
      catalogVersion: 3,
      contentVersion: '3.3.0',
      goals: ['travel', 'work'],
      hoursPerWeek: 9,
      placementBridge: {
        startTopicId: 'b1-social-conversations',
      },
      review: { status: 'automated_pass' },
      releaseEligible: false,
    });
    expect(out.json.plan.units).toHaveLength(6);
    expect(out.json.plan.units.every((unit) => unit.lessons.length === 6)).toBe(true);
    expect(JSON.stringify(out.json.plan)).not.toContain('private answer');
    expect(JSON.stringify(out.json.plan)).not.toContain('"assessment":');
    expect(out.json.plan.units[0].lessons[0].legacyLessonId).toBe('legacy-1-1');
  });
});
