import { beforeEach, describe, expect, it, vi } from 'vitest';

import { invoke } from './helpers/http.js';

const mocks = vi.hoisted(() => ({
  planJSON: vi.fn(),
  consume: vi.fn(async () => {}),
  collectionGet: vi.fn(async () => ({ docs: [] })),
  itemGet: vi.fn(),
  sessionGet: vi.fn(),
  sessionSet: vi.fn(async () => {}),
  batchSet: vi.fn(),
  batchCommit: vi.fn(async () => {}),
  logWarn: vi.fn(),
  recordCorrectness: vi.fn(async () => {}),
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
  handleError: vi.fn((_err, _req, res) => {
    res.statusCode = 500;
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.end(JSON.stringify({ error: 'internal_error' }));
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
    doc: vi.fn((path) => {
      if (String(path).includes('/placementSessions/')) {
        return { get: mocks.sessionGet, set: mocks.sessionSet };
      }
      if (String(path).startsWith('placementItems/')) {
        return { get: mocks.itemGet };
      }
      return {
        get: vi.fn(async () => ({ exists: false, data: () => ({}) })),
        set: vi.fn(async () => {}),
      };
    }),
  })),
}));

vi.mock('../lib/providers.js', () => ({
  planJSON: mocks.planJSON,
}));

vi.mock('../lib/ratelimit.js', () => ({
  consume: mocks.consume,
  RateLimitError: class RateLimitError extends Error {},
}));

vi.mock('../lib/logger.js', () => ({
  logWarn: mocks.logWarn,
}));

vi.mock('../lib/correctness.js', () => ({
  recordCorrectness: mocks.recordCorrectness,
}));

const answerHandler = (await import('../api/placement/answer.js')).default;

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

const sessionData = {
  uid: 'user-1',
  targetLanguage: 'en',
  nativeLanguage: 'es',
  total: 12,
  currentIndex: 0,
  band: 'B1',
  items: [{ id: 'item-1', band: 'B1', skill: 'reading' }],
  answers: [],
  skillScores: {
    reading: [0, 0],
    grammar: [0, 0],
    vocab: [0, 0],
    listening: [0, 0],
  },
  done: false,
};

beforeEach(() => {
  vi.clearAllMocks();
  mocks.collectionGet.mockResolvedValue({ docs: [] });
  mocks.sessionGet.mockResolvedValue({
    exists: true,
    data: () => ({ ...sessionData, items: [...sessionData.items], answers: [] }),
  });
  mocks.itemGet.mockResolvedValue({
    exists: true,
    id: 'item-1',
    data: () => validItem(),
  });
});

describe('/api/placement/answer exhausted item supply', () => {
  it('returns the writing prompt instead of a 502 when generation yields no items', async () => {
    mocks.planJSON.mockResolvedValue({
      provider: 'glm',
      model: 'test-model',
      plan: { language: 'en', band: 'B2', items: [] },
    });

    const out = await invoke(answerHandler, {
      method: 'POST',
      headers: {
        origin: 'https://hablaya.cloud',
        authorization: 'Bearer test',
      },
      body: {
        sessionId: 's1',
        itemIndex: 0,
        selectedIndex: 1,
      },
    });

    expect(out.statusCode).toBe(200);
    expect(out.json).toMatchObject({
      done: true,
      requiresWritingSample: true,
      exhaustedItems: true,
      skillScores: {
        reading: [1, 1],
        grammar: [0, 0],
        vocab: [0, 0],
        listening: [0, 0],
      },
    });
    expect(out.json.writingPrompt?.promptInTarget).toContain('English');
    expect(mocks.sessionSet).toHaveBeenCalledWith(expect.objectContaining({
      currentIndex: 1,
      total: 1,
      exhaustedItems: true,
      exhaustedItemsReason: 'generated_empty',
      writingPromptBand: 'B1',
    }), { merge: true });
    expect(mocks.logWarn).toHaveBeenCalledWith('placement.answer', 'finish_early_no_next_item', expect.objectContaining({
      uid: 'user-1',
      sessionId: 's1',
      reason: 'generated_empty',
      answeredCount: 1,
    }));
  });

  it('records explicit skips as incorrect without requiring selectedIndex', async () => {
    const items = Array.from({ length: 12 }, (_, idx) => ({
      id: `item-${idx}`,
      band: 'B1',
      skill: 'reading',
    }));
    mocks.sessionGet.mockResolvedValueOnce({
      exists: true,
      data: () => ({
        ...sessionData,
        currentIndex: 11,
        items,
        answers: [],
      }),
    });
    mocks.itemGet.mockResolvedValueOnce({
      exists: true,
      id: 'item-11',
      data: () => validItem({ correctIndex: 3 }),
    });

    const out = await invoke(answerHandler, {
      method: 'POST',
      headers: {
        origin: 'https://hablaya.cloud',
        authorization: 'Bearer test',
      },
      body: {
        sessionId: 's1',
        itemIndex: 11,
        skipped: true,
      },
    });

    expect(out.statusCode).toBe(200);
    expect(out.json).toMatchObject({
      done: true,
      requiresWritingSample: true,
      skillScores: {
        reading: [0, 1],
        grammar: [0, 0],
        vocab: [0, 0],
        listening: [0, 0],
      },
    });
    expect(mocks.recordCorrectness).toHaveBeenCalledWith('user-1', { source: 'placement', correct: false, language: 'en' });
    expect(mocks.sessionSet).toHaveBeenCalledWith(expect.objectContaining({
      answers: [expect.objectContaining({
        selectedIndex: null,
        skipped: true,
        correct: false,
        correctIndex: 3,
      })],
    }), { merge: true });
  });

  it('selects the next planned skill when valid cached items are available', async () => {
    mocks.collectionGet.mockResolvedValueOnce({
      docs: [
        itemDoc('grammar-1', validItem({ skill: 'grammar', prompt: 'Choose the correct verb.' })),
        itemDoc('listening-1', validItem({
          skill: 'listening',
          prompt: 'What did the speaker say?',
          transcript: 'I will meet you at the station.',
        })),
      ],
    });

    const out = await invoke(answerHandler, {
      method: 'POST',
      headers: {
        origin: 'https://hablaya.cloud',
        authorization: 'Bearer test',
      },
      body: {
        sessionId: 's1',
        itemIndex: 0,
        selectedIndex: 0,
      },
    });

    expect(out.statusCode).toBe(200);
    expect(out.json.item).toMatchObject({
      idx: 1,
      skill: 'listening',
      transcript: 'I will meet you at the station.',
    });
    expect(mocks.planJSON).not.toHaveBeenCalled();
    expect(mocks.sessionSet).toHaveBeenCalledWith(expect.objectContaining({
      currentIndex: 1,
      items: [
        expect.objectContaining({ id: 'item-1', skill: 'reading' }),
        expect.objectContaining({ id: 'listening-1', skill: 'listening' }),
      ],
    }), { merge: true });
  });
});
