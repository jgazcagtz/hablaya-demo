import { beforeEach, describe, expect, it, vi } from 'vitest';

import { invoke } from './helpers/http.js';

const mocks = vi.hoisted(() => ({
  planJSON: vi.fn(),
  consume: vi.fn(async () => {}),
  consumeIPSafe: vi.fn(async () => {}),
  collectionGet: vi.fn(async () => ({ docs: [] })),
  batchSet: vi.fn(),
  batchCommit: vi.fn(async () => {}),
  sessionSet: vi.fn(async () => {}),
  logError: vi.fn(),
  logWarn: vi.fn(),
  profile: {},
}));

vi.mock('firebase-admin/firestore', () => ({
  FieldValue: { serverTimestamp: () => 'server-time' },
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
    res.statusCode = err.status || 500;
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.end(JSON.stringify({ error: err.status ? err.message : 'internal_error' }));
  }),
}));

vi.mock('../lib/firebase-admin.js', () => ({
  db: vi.fn(() => ({
    collection: vi.fn(() => ({
      orderBy: vi.fn(() => ({
        limit: vi.fn(() => ({ get: mocks.collectionGet })),
      })),
      doc: vi.fn(() => ({ id: 'generated-item-1' })),
    })),
    batch: vi.fn(() => ({
      set: mocks.batchSet,
      commit: mocks.batchCommit,
    })),
    runTransaction: vi.fn(async callback => callback({ get: ref => ref.get(), set: (ref, value, options) => ref.set(value, options) })),
    doc: vi.fn((path) => ({
      get: vi.fn(async () => ({ exists: path === 'users/user-1', data: () => path === 'users/user-1' ? mocks.profile : {} })),
      set: mocks.sessionSet,
    })),
  })),
}));

vi.mock('../lib/providers.js', () => ({
  planJSON: mocks.planJSON,
}));

vi.mock('../lib/ratelimit.js', () => ({
  consume: mocks.consume,
  RateLimitError: class RateLimitError extends Error {},
}));

vi.mock('../lib/ratelimit-ip.js', () => ({
  consumeIPSafe: mocks.consumeIPSafe,
  IPRateLimitError: class IPRateLimitError extends Error {},
}));

vi.mock('../lib/logger.js', () => ({
  logError: mocks.logError,
  logWarn: mocks.logWarn,
}));

const startHandler = (await import('../api/placement/start.js')).default;

function itemDoc(id, data) {
  return { id, data: () => data };
}

function validItem(overrides = {}) {
  const skill = overrides.skill || 'reading';
  return {
    skill: 'reading',
    passage: skill === 'reading'
      ? 'Mary has three apples. Her friend gives her two more apples.'
      : null,
    prompt: 'Choose the best answer.',
    transcript: null,
    options: ['A', 'B', 'C', 'D'],
    correctIndex: 1,
    band: 'B1',
    ...overrides,
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.collectionGet.mockResolvedValue({ docs: [] });
  mocks.profile = {};
});

describe('/api/placement/start provider failures', () => {
  it('starts the first voice placement without consuming the MCQ generator', async () => {
    mocks.planJSON.mockResolvedValue({ plan: { prompts: Array.from({ length: 4 }, (_, i) => ({ text: `Oral task ${i}`, help: `Tarea oral ${i}` })) } });
    const out = await invoke(startHandler, { method: 'POST', body: { targetLanguage: 'en', nativeLanguage: 'es', mode: 'voice_v2' } });
    expect(out.statusCode).toBe(200);
    expect(out.json).toMatchObject({ mode: 'voice_v2', total: 4, prompt: { idx: 0, text: 'Oral task 0' } });
    expect(mocks.collectionGet).not.toHaveBeenCalled();
  });

  it('blocks a completed non-donor retake before generation or writes', async () => {
    mocks.profile = { freeTargetLanguage: 'en', targetLanguage: 'en', placementCompletedAt: 'server-time' };
    const out = await invoke(startHandler, { method: 'POST', body: { targetLanguage: 'en', nativeLanguage: 'es', mode: 'voice_v2' } });
    expect(out.statusCode).toBe(403);
    expect(out.json.error).toBe('placement_retake_unlock_required');
    expect(mocks.planJSON).not.toHaveBeenCalled();
    expect(mocks.sessionSet).not.toHaveBeenCalled();
  });

  it('returns a retryable placement error instead of a generic 500', async () => {
    mocks.planJSON.mockRejectedValue(new Error('provider stack trace and secret-ish payload'));

    const out = await invoke(startHandler, {
      method: 'POST',
      headers: {
        origin: 'https://hablaya.cloud',
        authorization: 'Bearer test',
      },
      body: {
        targetLanguage: 'en',
        nativeLanguage: 'es',
      },
    });

    expect(out.statusCode).toBe(502);
    expect(out.json).toEqual({
      error: 'placement_unavailable',
      retryable: true,
    });
    expect(JSON.stringify(out.json)).not.toContain('provider stack trace');
    expect(mocks.logError).toHaveBeenCalledWith('placement.start', 'generation_failed', expect.objectContaining({
      uid: 'user-1',
      targetLanguage: 'en',
      nativeLanguage: 'es',
      band: 'B1',
    }));
  });

  it('filters invalid cached items before serving the first public question', async () => {
    mocks.collectionGet.mockResolvedValueOnce({
      docs: [
        itemDoc('bad-blank-reading', validItem({ prompt: '   ' })),
        itemDoc('good-reading', validItem({ prompt: 'Read this sentence.' })),
      ],
    });

    const out = await invoke(startHandler, {
      method: 'POST',
      headers: {
        origin: 'https://hablaya.cloud',
        authorization: 'Bearer test',
      },
      body: {
        targetLanguage: 'en',
        nativeLanguage: 'es',
      },
    });

    expect(out.statusCode).toBe(200);
    expect(out.json.item).toMatchObject({
      idx: 0,
      skill: 'reading',
      passage: 'Mary has three apples. Her friend gives her two more apples.',
      prompt: 'Read this sentence.',
      options: ['A', 'B', 'C', 'D'],
    });
    expect(out.json.item.correctIndex).toBeUndefined();
    expect(mocks.planJSON).not.toHaveBeenCalled();
    expect(mocks.logWarn).toHaveBeenCalledWith('placement.start', 'invalid_cached_items_filtered', expect.objectContaining({
      language: 'en',
      band: 'B1',
      invalidCount: 1,
    }));
  });

  it('generates a preferred-skill item when warm cache does not match the skill plan', async () => {
    mocks.collectionGet
      .mockResolvedValueOnce({
        docs: [itemDoc('grammar-1', validItem({ skill: 'grammar', prompt: 'Choose the correct verb.' }))],
      })
      .mockResolvedValueOnce({
        docs: [itemDoc('reading-1', validItem({ skill: 'reading', prompt: 'Read this short text.' }))],
      });
    mocks.planJSON.mockResolvedValue({
      provider: 'glm',
      model: 'test-model',
      plan: {
        language: 'en',
        band: 'B1',
        items: [validItem({ skill: 'reading', prompt: 'Read this short text.' })],
      },
    });

    const out = await invoke(startHandler, {
      method: 'POST',
      headers: {
        origin: 'https://hablaya.cloud',
        authorization: 'Bearer test',
      },
      body: {
        targetLanguage: 'en',
        nativeLanguage: 'es',
      },
    });

    expect(out.statusCode).toBe(200);
    expect(out.json.item.skill).toBe('reading');
    expect(out.json.item.prompt).toBe('Read this short text.');
    expect(mocks.planJSON).toHaveBeenCalledTimes(1);
    expect(mocks.sessionSet).toHaveBeenLastCalledWith(expect.objectContaining({
      total: 12,
      skillPlan: [
        'reading', 'listening', 'grammar', 'vocab',
        'reading', 'listening', 'grammar', 'vocab',
        'reading', 'listening', 'grammar', 'vocab',
      ],
      items: [expect.objectContaining({ id: 'reading-1', skill: 'reading' })],
    }));
  });
});
