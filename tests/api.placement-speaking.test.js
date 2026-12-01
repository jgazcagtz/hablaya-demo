import { beforeEach, describe, expect, it, vi } from 'vitest';

import { invoke } from './helpers/http.js';

const mocks = vi.hoisted(() => ({
  consumeIPSafe: vi.fn(async () => {}),
  sessionGet: vi.fn(),
  sessionSet: vi.fn(async () => {}),
  planJSON: vi.fn(),
  logWarn: vi.fn(),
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
    doc: vi.fn((path) => {
      if (String(path).includes('/placementSessions/')) {
        return { get: mocks.sessionGet, set: mocks.sessionSet };
      }
      return {
        get: vi.fn(async () => ({ exists: false, data: () => ({}) })),
        set: vi.fn(async () => {}),
      };
    }),
  })),
}));

vi.mock('../lib/ratelimit-ip.js', () => ({
  consumeIPSafe: mocks.consumeIPSafe,
  IPRateLimitError: class IPRateLimitError extends Error {},
}));

vi.mock('../lib/providers.js', () => ({
  planJSON: mocks.planJSON,
}));

vi.mock('../lib/logger.js', () => ({
  logWarn: mocks.logWarn,
}));

const speakingStartHandler = (await import('../api/placement/speaking/start.js')).default;
const speakingAnswerHandler = (await import('../api/placement/speaking/answer.js')).default;

const completedReceptiveSession = {
  uid: 'user-1',
  targetLanguage: 'en',
  nativeLanguage: 'es',
  total: 12,
  currentIndex: 12,
  band: 'B1',
  writingPromptBand: 'B1',
  done: false,
};

beforeEach(() => {
  vi.clearAllMocks();
  mocks.sessionGet.mockResolvedValue({
    exists: true,
    data: () => ({ ...completedReceptiveSession }),
  });
});

describe('/api/placement/speaking', () => {
  it('starts optional speaking after the receptive phase is complete', async () => {
    const out = await invoke(speakingStartHandler, {
      method: 'POST',
      headers: {
        origin: 'https://hablaya.cloud',
        authorization: 'Bearer test',
      },
      body: {
        sessionId: 's1',
        targetLanguage: 'en',
        nativeLanguage: 'es',
      },
    });

    expect(out.statusCode).toBe(200);
    expect(out.json).toMatchObject({
      optional: true,
      total: 2,
      prompt: { idx: 0 },
    });
    expect(out.json.prompt.text).toContain('Answer in English');
    expect(mocks.sessionSet).toHaveBeenCalledWith(expect.objectContaining({
      speaking: expect.objectContaining({
        currentIndex: 0,
        total: 2,
        samples: [],
        skipped: false,
      }),
      speakingSamples: [],
    }), { merge: true });
  });

  it('records a speaking skip without assigning a penalty band', async () => {
    mocks.sessionGet.mockResolvedValueOnce({
      exists: true,
      data: () => ({
        ...completedReceptiveSession,
        speaking: {
          currentIndex: 0,
          total: 2,
          targetBand: 'B1',
          prompts: ['Prompt 1', 'Prompt 2'],
          samples: [],
          skipped: false,
        },
      }),
    });

    const out = await invoke(speakingAnswerHandler, {
      method: 'POST',
      headers: {
        origin: 'https://hablaya.cloud',
        authorization: 'Bearer test',
      },
      body: {
        sessionId: 's1',
        targetLanguage: 'en',
        skipped: true,
      },
    });

    expect(out.statusCode).toBe(200);
    expect(out.json).toEqual({ done: true, skipped: true, speakingBand: null });
    expect(mocks.sessionSet).toHaveBeenCalledWith(expect.objectContaining({
      speaking: expect.objectContaining({
        skipped: true,
        completedAt: 'server-time',
      }),
      speakingSamples: [],
      speakingBand: null,
    }), { merge: true });
  });

  it('stores transcripts and rubric metadata when the final spoken turn is scored', async () => {
    mocks.sessionGet.mockResolvedValueOnce({
      exists: true,
      data: () => ({
        ...completedReceptiveSession,
        speaking: {
          currentIndex: 1,
          total: 2,
          targetBand: 'B1',
          prompts: ['Prompt 1', 'Prompt 2'],
          samples: [{ promptIndex: 0, prompt: 'Prompt 1', transcript: 'First answer.', createdAtMs: 1 }],
          skipped: false,
        },
      }),
    });
    mocks.planJSON.mockResolvedValue({
      provider: 'deepseek',
      model: 'rubric-model',
      plan: {
        rangeScore: 3,
        accuracyScore: 3,
        fluencyScore: 3,
        interactionScore: 3,
        suggestedBand: 'B2',
        reasoning: 'Clear connected speech.',
      },
    });

    const out = await invoke(speakingAnswerHandler, {
      method: 'POST',
      headers: {
        origin: 'https://hablaya.cloud',
        authorization: 'Bearer test',
      },
      body: {
        sessionId: 's1',
        targetLanguage: 'en',
        promptIndex: 1,
        transcript: 'Second answer with enough detail.',
      },
    });

    expect(out.statusCode).toBe(200);
    expect(out.json).toMatchObject({
      done: true,
      skipped: false,
      speakingBand: 'B2',
      rubric: { suggestedBand: 'B2' },
    });
    expect(mocks.planJSON).toHaveBeenCalledWith(expect.objectContaining({
      requested: 'glm',
      messages: expect.arrayContaining([
        expect.objectContaining({ content: expect.stringContaining('Second answer with enough detail.') }),
      ]),
    }));
    expect(mocks.sessionSet).toHaveBeenCalledWith(expect.objectContaining({
      speakingSamples: [
        expect.objectContaining({ transcript: 'First answer.' }),
        expect.objectContaining({ transcript: 'Second answer with enough detail.' }),
      ],
      speakingRubric: expect.objectContaining({ suggestedBand: 'B2' }),
      speakingBand: 'B2',
    }), { merge: true });
  });
});
