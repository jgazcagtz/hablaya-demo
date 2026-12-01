import { beforeEach, describe, expect, it, vi } from 'vitest';

import { invoke } from './helpers/http.js';

const mocks = vi.hoisted(() => ({
  planJSON: vi.fn(),
  docSet: vi.fn(async () => {}),
  logWarn: vi.fn(),
}));

vi.mock('firebase-admin/firestore', () => ({
  FieldValue: {
    serverTimestamp: () => 'server-time',
    delete: () => ({ __delete: true }),
  },
}));

vi.mock('../lib/auth-node.js', () => ({
  requireUser: vi.fn(async () => ({ uid: 'user-1', email: 'u@example.com' })),
  corsHeaders: vi.fn(() => ({ 'Access-Control-Allow-Origin': 'https://hablaya.cloud' })),
  jsonResponse: vi.fn((res, status, body, headers = {}) => {
    res.statusCode = status;
    for (const [key, value] of Object.entries(headers)) res.setHeader(key, value);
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
    runTransaction: async (callback) => callback({
      get: (ref) => ref.get(),
      set: (ref, data, options) => ref.set(data, options),
    }),
    doc: (path) => ({
      get: vi.fn(async () => {
        if (path === 'users/user-1/plan/current') {
          return { exists: true, data: () => ({ units: [{ title: 'Saved unit' }] }) };
        }
        if (String(path).includes('/languageTracks/')) {
          return { exists: false, data: () => ({}) };
        }
        return { exists: true, data: () => ({ targetLanguage: 'ja', freeTargetLanguage: 'ja', nativeLanguage: 'es', cefrLevel: 'A2' }) };
      }),
      set: mocks.docSet,
    }),
  })),
}));

vi.mock('../lib/providers.js', () => ({
  planJSON: mocks.planJSON,
}));

vi.mock('../lib/prompts.js', () => ({
  PLAN_SCHEMA: { type: 'object' },
  planSystemPrompt: vi.fn(() => 'system prompt'),
}));

vi.mock('../lib/userProfile.js', () => ({
  getProfile: vi.fn(async () => ({})),
  resolveLanguagePrefs: vi.fn((_profile, prefs) => prefs),
}));

vi.mock('../lib/languageGoals.js', () => ({
  expandGoalHints: vi.fn(() => []),
  getGoalsFor: vi.fn(() => ({ universal: [], exams: [], cultural: [], regional: [] })),
  GOALS_VERSION: 1,
  MAX_GOALS: 6,
}));

vi.mock('../lib/ratelimit-ip.js', () => ({
  consumeIPSafe: vi.fn(async () => {}),
}));

vi.mock('../lib/logger.js', () => ({
  logWarn: mocks.logWarn,
}));

const planHandler = (await import('../api/plan.js')).default;

beforeEach(() => {
  vi.clearAllMocks();
});

describe('/api/plan deterministic catalog topology', () => {
  it('does not call a provider and returns a learner-safe Course V3 projection', async () => {
    mocks.planJSON.mockRejectedValue(new Error('provider stack trace and secret-ish payload'));

    const out = await invoke(planHandler, {
      method: 'POST',
      headers: {
        origin: 'https://hablaya.cloud',
        authorization: 'Bearer test',
      },
      body: {
        nativeLanguage: 'es',
        targetLanguage: 'ja',
        level: 'A2',
        goals: ['travel'],
        hoursPerWeek: 3,
      },
    });

    expect(out.statusCode).toBe(200);
    expect(out.json.source).toBe('course_catalog');
    expect(out.json).not.toHaveProperty('provider');
    expect(out.json).not.toHaveProperty('fallback');
    expect(out.json.plan.source).toBe('course_catalog');
    expect(out.json.plan).not.toHaveProperty('provider');
    expect(out.json.plan).not.toHaveProperty('model');
    expect(out.json.plan.catalogVersion).toBe(3);
    expect(out.json.plan.contentVersion).toBe('3.3.0');
    expect(out.json.plan.schemaVersion).toBe(4);
    expect(out.json.plan.curriculumVersion).toBe(2);
    expect(out.json.plan.curriculumGovernance.ok).toBe(true);
    expect(out.json.plan.review).toMatchObject({
      status: 'automated_pass',
      linguistReviewedBy: null,
      publishedBy: null,
    });
    expect(out.json.plan.releaseEligible).toBe(false);
    expect(out.json.plan.placementBridge.startTopicId).toMatch(/^a2-/);
    expect(out.json.plan.weeklySyllabus.tasks.map((task) => task.id)).toEqual([
      'lesson',
      'voice',
      'practice',
      'vocab',
      'games',
      'repair',
    ]);
    expect(out.json.plan.units).toHaveLength(6);
    expect(out.json.plan.units.flatMap((unit) => unit.lessons)).toHaveLength(36);
    expect(JSON.stringify(out.json)).not.toContain('provider stack trace');
    expect(mocks.logWarn).not.toHaveBeenCalled();
    expect(mocks.planJSON).not.toHaveBeenCalled();
  });
});
