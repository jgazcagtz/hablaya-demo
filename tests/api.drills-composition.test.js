import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { invoke } from './helpers/http.js';

const mocks = vi.hoisted(() => ({
  requireUser: vi.fn(async () => ({ uid: 'user-1', email: 'u@example.com' })),
  planJSON: vi.fn(),
  consume: vi.fn(async () => {}),
  consumeIPSafe: vi.fn(async () => {}),
  collectionGet: vi.fn(async () => ({ docs: [] })),
  docGet: vi.fn(async () => ({ exists: false, data: () => ({}) })),
  docSet: vi.fn(async () => {}),
  attemptCreate: vi.fn(async () => ({ attemptId: 'attempt-1', items: [] })),
  logWarn: vi.fn(),
  logError: vi.fn(),
  activitySummary: null,
}));

vi.mock('firebase-admin/firestore', () => ({
  FieldValue: { serverTimestamp: () => 'server-time' },
}));

vi.mock('../lib/auth-node.js', () => ({
  requireUser: mocks.requireUser,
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
    res.end(JSON.stringify({ error: err?.message || 'internal_error', stack: err?.stack }));
  }),
}));

vi.mock('../lib/providers.js', () => ({ planJSON: mocks.planJSON }));

vi.mock('../lib/logger.js', () => ({
  logWarn: mocks.logWarn,
  logError: mocks.logError,
}));

vi.mock('../lib/ratelimit.js', () => ({
  consume: mocks.consume,
  RateLimitError: class RateLimitError extends Error {},
  DRILLS_DAILY_LIMIT: 40,
}));

vi.mock('../lib/ratelimit-ip.js', () => ({
  consumeIPSafe: mocks.consumeIPSafe,
  IPRateLimitError: class IPRateLimitError extends Error {},
}));

vi.mock('../lib/firebase-admin.js', () => ({
  db: vi.fn(() => ({
    collection: vi.fn(() => ({
      doc: vi.fn(() => ({ id: 'cache-1', set: mocks.docSet })),
    })),
    doc: vi.fn((path) => ({
      path,
      get: path.includes('activitySummary')
        ? vi.fn(async () => ({
            exists: !!mocks.activitySummary,
            data: () => mocks.activitySummary || {},
          }))
        // Forward the path so a test can branch on it (e.g. the drill cache).
        : vi.fn(async () => mocks.docGet(path)),
      set: mocks.docSet,
    })),
    // createPracticeAttempt / createMasteryAttempt persist through a
    // transaction; without this stub every route that reaches attempt
    // creation answers 500 in tests.
    runTransaction: vi.fn(async (fn) => fn({
      get: vi.fn(async () => ({ exists: false, data: () => ({}) })),
      set: vi.fn(async () => {}),
    })),
  })),
}));

vi.mock('../lib/course-context.js', () => ({
  resolveActivityCourseContext: vi.fn(async () => ({ creditAuthorized: false, curriculum: null })),
}));

vi.mock('../lib/progress-events.js', () => ({
  awardProgressEvent: vi.fn(async () => ({ summary: {}, awardedBadges: [] })),
  resolveTzOffset: vi.fn(async () => 0),
}));

vi.mock('../lib/languageTracks.js', () => ({
  ensureLanguageTrack: vi.fn(async (_uid, input = {}) => ({
    targetLanguage: input.targetLanguage || 'es',
    nativeLanguage: input.nativeLanguage || 'en',
    level: input.level || 'A2',
    profile: { displayName: 'Learner' },
  })),
  trackSubdocPath: vi.fn((uid, language, collection, docId) =>
    `users/${uid}/languageTracks/${language}/${collection}/${docId}`),
  trackCollectionPath: vi.fn((uid, language, collection) =>
    `users/${uid}/languageTracks/${language}/${collection}`),
}));

const handler = (await import('../api/drills.js')).default;

function drillItem({ responseType, index = 0 }) {
  const item = {
    prompt: `Pregunta ${index + 1}`,
    answer: 'Bien',
    responseType,
    topicId: 't1',
    skill: 'vocab',
    evidenceRole: 'practice',
  };
  if (responseType === 'choice') {
    item.options = ['Bien', 'Mal', 'Tal vez'];
    item.sentence = 'Un intercambio corto.';
  }
  if (responseType === 'listen') {
    item.audioText = `Bien ${index}`;
    item.sentence = 'Escucha y elige.';
    item.options = ['Bien', 'Mal', 'Tal vez'];
  }
  if (responseType === 'pronunciation') {
    item.sentence = 'Repite la frase.';
  }
  if (responseType === 'save') {
    item.sentence = 'Guarda esta frase.';
  }
  return item;
}

// mistake_remix contract: ['choice', 'listen', 'choice', 'pronunciation']
function contractItems() {
  const pattern = ['choice', 'listen', 'choice', 'pronunciation'];
  return pattern.map((responseType, index) => drillItem({ responseType, index }));
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.activitySummary = null;
  mocks.collectionGet.mockResolvedValue({ empty: true, docs: [] });
  mocks.docGet.mockResolvedValue({ exists: false, data: () => ({}) });
  mocks.planJSON.mockResolvedValue({ provider: 'glm', model: 'm', plan: { items: contractItems() } });
  mocks.attemptCreate.mockResolvedValue({ attemptId: 'attempt-1', items: contractItems() });
});

afterEach(() => {
  vi.unstubAllEnvs();
});

describe('/api/drills composition validation', () => {
  it('serves a compliant generated set', async () => {
    const out = await invoke(handler, {
      method: 'POST',
      body: { kind: 'mixed_practice', mode: 'mistake_remix', language: 'es', count: 4 },
    });

    expect(out.statusCode).toBe(200);
    expect(out.json.cached).toBe(false);
    expect(mocks.planJSON).toHaveBeenCalledTimes(1);
  });

  it('retries once with an explicit response-order reminder when the first set is misordered', async () => {
    const shuffled = [contractItems()[1], contractItems()[0], contractItems()[2], contractItems()[3]];
    mocks.planJSON.mockReset();
    mocks.planJSON
      .mockResolvedValueOnce({ provider: 'glm', model: 'm', plan: { items: shuffled } })
      .mockResolvedValueOnce({ provider: 'glm', model: 'm', plan: { items: contractItems() } });

    const out = await invoke(handler, {
      method: 'POST',
      body: { kind: 'mixed_practice', mode: 'mistake_remix', language: 'es', count: 4 },
    });

    expect(out.statusCode).toBe(200);
    expect(mocks.planJSON).toHaveBeenCalledTimes(2);
    const [retryArgs] = mocks.planJSON.mock.calls[1];
    const systemMessage = retryArgs.messages[0].content;
    expect(systemMessage).toContain('choice, listen, choice, pronunciation');
    expect(mocks.logWarn).toHaveBeenCalledWith('drills', 'composition_retry', expect.objectContaining({
      mode: 'mistake_remix',
      attempt: 1,
    }));
  });

  it('still answers 502 retryable when the retry also violates the contract', async () => {
    // [pronunciation, choice, choice, listen] — violates the pattern in both calls.
    const shuffled = [contractItems()[3], contractItems()[0], contractItems()[2], contractItems()[1]];
    mocks.planJSON.mockReset();
    mocks.planJSON.mockResolvedValue({ provider: 'glm', model: 'm', plan: { items: shuffled } });

    const out = await invoke(handler, {
      method: 'POST',
      body: { kind: 'mixed_practice', mode: 'mistake_remix', language: 'es', count: 4 },
    });

    expect(out.statusCode).toBe(502);
    expect(out.json).toEqual({ error: 'drills_unavailable', retryable: true });
    expect(mocks.planJSON).toHaveBeenCalledTimes(2);
    expect(mocks.logWarn).toHaveBeenCalledWith('drills', 'empty_generation', expect.objectContaining({
      mode: 'mistake_remix',
      attempts: 2,
    }));
  });

  it('returns cached items without hitting the provider', async () => {
    const items = contractItems();
    mocks.docGet.mockImplementation(async (path) => ({
      exists: String(path || '').includes('drillGenerations'),
      data: () => ({ items, provider: 'glm' }),
    }));

    const out = await invoke(handler, {
      method: 'POST',
      body: { kind: 'mixed_practice', mode: 'mistake_remix', language: 'es', count: 4 },
    });

    expect(out.statusCode).toBe(200);
    expect(out.json.cached).toBe(true);
    expect(mocks.planJSON).not.toHaveBeenCalled();
  });
});
