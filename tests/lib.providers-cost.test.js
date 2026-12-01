// Cost-guard evidence for the DeepSeek provider chain: real usage telemetry
// (streamed and non-streamed), the pre-dispatch budget gate, and the
// no-failover rule for spent budgets. lib/providers.js + lib/account-budget.js
// run real; only Firestore (in-memory) and the provider wire (fetch) are mocked.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('firebase-admin/firestore', () => ({
  FieldValue: {
    increment: (n) => ({ __increment: n }),
    serverTimestamp: () => ({ __serverTimestamp: true }),
  },
}));

vi.mock('../lib/firebase-admin.js', () => {
  const docs = new Map();
  const mergeInto = (target, patch) => {
    for (const [key, value] of Object.entries(patch)) {
      if (value && typeof value === 'object' && !Array.isArray(value) && !Buffer.isBuffer(value)
        && value.__increment === undefined && value.__serverTimestamp === undefined
        && target[key] && typeof target[key] === 'object' && !Array.isArray(target[key])) {
        mergeInto(target[key], value);
      } else if (value && typeof value === 'object' && value.__increment !== undefined) {
        target[key] = Number(target[key] || 0) + value.__increment;
      } else {
        target[key] = value;
      }
    }
  };
  const makeRef = (path) => ({
    path,
    get: async () => ({ exists: docs.has(path), data: () => docs.get(path) }),
    set: async (data, options = {}) => {
      if (!options.merge) { docs.set(path, data); return; }
      const existing = docs.get(path) || {};
      mergeInto(existing, data);
      docs.set(path, existing);
    },
  });
  return {
    db: vi.fn(() => ({
      doc: (path) => makeRef(path),
      runTransaction: async (fn) => fn({
        get: async (ref) => makeRef(ref.path).get(),
        set: async (ref, data, options) => makeRef(ref.path).set(data, options),
      }),
    })),
    __docs: docs,
  };
});

vi.mock('../lib/logger.js', () => ({
  logWarn: vi.fn(),
  logError: vi.fn(),
  logInfo: vi.fn(),
}));

const { __docs } = await import('../lib/firebase-admin.js');
const { AccountBudgetError, accountBudgetDayKey, resetElevenLabsBudgetMemoForTests } = await import('../lib/account-budget.js');
const { chatStream, chatText, planJSON } = await import('../lib/providers.js');

function sseBody(frames) {
  const encoder = new TextEncoder();
  return new ReadableStream({
    start(controller) {
      for (const frame of frames) controller.enqueue(encoder.encode(frame));
      controller.close();
    },
  });
}

function jsonCompletion(body, { status = 200 } = {}) {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
}

async function drain(stream) {
  const reader = stream.getReader();
  const chunks = [];
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
  }
  return chunks;
}

let savedEnv;
let fetchMock;

beforeEach(() => {
  savedEnv = { ...process.env };
  __docs.clear();
  resetElevenLabsBudgetMemoForTests();
  vi.clearAllMocks();
  process.env.GLM_API_KEY = 'glm-test-key';
  process.env.DEEPSEEK_API_KEY = 'deepseek-test-key';
  delete process.env.DEEPSEEK_DAILY_USD_BUDGET;
  delete process.env.DEEPSEEK_INPUT_USD_PER_MTOK;
  delete process.env.DEEPSEEK_OUTPUT_USD_PER_MTOK;
  delete process.env.DEEPSEEK_CACHE_READ_USD_PER_MTOK;
  fetchMock = vi.fn(async () => jsonCompletion({
    choices: [{ message: { content: 'ok' } }],
    usage: { prompt_tokens: 12, completion_tokens: 34 },
  }));
  vi.stubGlobal('fetch', fetchMock);
});

afterEach(() => {
  vi.unstubAllGlobals();
  process.env = savedEnv;
});

function enforceableBudget() {
  process.env.DEEPSEEK_DAILY_USD_BUDGET = '5';
  process.env.DEEPSEEK_INPUT_USD_PER_MTOK = '0.27';
  process.env.DEEPSEEK_OUTPUT_USD_PER_MTOK = '1.10';
}

describe('DeepSeek usage telemetry', () => {
  it('records real usage tokens + usd per route on non-streamed calls', async () => {
    enforceableBudget();
    await chatText({ task: 'caption_translation', messages: [{ role: 'user', content: 'hola' }] });
    await new Promise((resolve) => setTimeout(resolve, 30));
    const day = __docs.get(`accountBudgets/${accountBudgetDayKey()}`);
    expect(day.deepseek.byRoute.caption_translation).toMatchObject({
      requests: 1,
      promptTokens: 12,
      completionTokens: 34,
    });
    expect(day.deepseek.usd.used).toBeCloseTo((12 * 0.27 + 34 * 1.10) / 1e6, 8);
  });

  it('asks DeepSeek streams for usage (stream_options.include_usage) and records the final frame', async () => {
    enforceableBudget();
    fetchMock.mockResolvedValueOnce(new Response(sseBody([
      'data: {"choices":[{"delta":{"content":"hel"}}]}\n\n',
      'data: {"choices":[{"delta":{"content":"lo"}}]}\n\n',
      'data: {"choices":[],"usage":{"prompt_tokens":7,"completion_tokens":2,"prompt_cache_hit_tokens":5,"prompt_cache_miss_tokens":2}}\n\n',
      'data: [DONE]\n\n',
    ]), { status: 200, headers: { 'content-type': 'text/event-stream' } }));
    const result = await chatStream({ task: 'conversation', messages: [{ role: 'user', content: 'hi' }] });
    const chunks = await drain(result.stream);
    expect(chunks.length).toBeGreaterThan(0);
    await new Promise((resolve) => setTimeout(resolve, 30));

    const requestBody = JSON.parse(fetchMock.mock.calls[0][1].body);
    expect(requestBody.stream_options).toEqual({ include_usage: true });

    const day = __docs.get(`accountBudgets/${accountBudgetDayKey()}`);
    expect(day.deepseek.byRoute.conversation).toMatchObject({ requests: 1, promptTokens: 7, completionTokens: 2 });
    // 5 cache hits at 0.27 (no cache-read price configured → input price,
    // conservative) + 2 misses at 0.27 + 2 completions at 1.10, per 1M.
    expect(day.deepseek.usd.used).toBeCloseTo((7 * 0.27 + 2 * 1.10) / 1e6, 8);
  });

  it('never asks GLM streams for usage and records glm requests with zero usd', async () => {
    fetchMock.mockResolvedValueOnce(new Response(sseBody([
      'data: {"choices":[{"delta":{"content":"hola"}}]}\n\n',
      'data: [DONE]\n\n',
    ]), { status: 200, headers: { 'content-type': 'text/event-stream' } }));
    const result = await chatStream({ task: 'voice', messages: [{ role: 'user', content: 'hola' }] });
    await drain(result.stream);
    await new Promise((resolve) => setTimeout(resolve, 30));

    const [url, init] = fetchMock.mock.calls[0];
    expect(String(url)).toContain('api.z.ai');
    expect(JSON.parse(init.body).stream_options).toBeUndefined();
    const day = __docs.get(`accountBudgets/${accountBudgetDayKey()}`);
    expect(day.deepseek.byRoute.voice).toEqual({ requests: 1, promptTokens: 0, completionTokens: 0, usd: 0 });
    expect(day.deepseek.usd.used).toBe(0);
  });
});

describe('DeepSeek budget gate', () => {
  it('rejects BEFORE dispatch when the account budget is spent, without touching the provider', async () => {
    enforceableBudget();
    __docs.set(`accountBudgets/${accountBudgetDayKey()}`, { deepseek: { usd: { used: 5.0 } } });
    const err = await chatText({ task: 'conversation', messages: [{ role: 'user', content: 'hi' }] }).catch((e) => e);
    expect(err).toBeInstanceOf(AccountBudgetError);
    expect(err.status).toBe(429);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('rejects a user past their per-user USD share at account scope=user', async () => {
    enforceableBudget(); // budget 5 → per-user cap 0.5
    const todayKey = accountBudgetDayKey().slice(3);
    __docs.set('users/spender/limits/deepseek_usd_daily', { period: todayKey, count: 0.5 });
    const err = await chatText({
      task: 'conversation',
      messages: [{ role: 'user', content: 'hi' }],
      uid: 'spender',
    }).catch((e) => e);
    expect(err).toBeInstanceOf(AccountBudgetError);
    expect(err.scope).toBe('user');
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('does not fail over across the chain when the budget is spent (voice: glm down, deepseek spent)', async () => {
    enforceableBudget();
    __docs.set(`accountBudgets/${accountBudgetDayKey()}`, { deepseek: { usd: { used: 5.0 } } });
    // GLM (first rung for voice) fails on the wire.
    fetchMock.mockResolvedValueOnce(new Response('boom', { status: 500 }));
    const err = await chatStream({ task: 'voice', messages: [{ role: 'user', content: 'hi' }] }).catch((e) => e);
    expect(err).toBeInstanceOf(AccountBudgetError);
    // glm failed once, deepseek was never dispatched.
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('is telemetry-only (no gate) while prices/budget envs are unset', async () => {
    await chatText({ task: 'conversation', messages: [{ role: 'user', content: 'hi' }] });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    await new Promise((resolve) => setTimeout(resolve, 30));
    const day = __docs.get(`accountBudgets/${accountBudgetDayKey()}`);
    expect(day.deepseek.byRoute.conversation.requests).toBe(1); // still counted
  });
});

describe('planJSON telemetry', () => {
  it('records plan-route usage from the structured response', async () => {
    enforceableBudget();
    const schema = {
      type: 'object',
      additionalProperties: false,
      properties: { items: { type: 'array', minItems: 1, maxItems: 2, items: { type: 'string' } } },
      required: ['items'],
    };
    fetchMock.mockResolvedValueOnce(jsonCompletion({
      choices: [{ message: { content: '{"items":["a","b"]}' } }],
      usage: { prompt_tokens: 100, completion_tokens: 20 },
    }));
    await planJSON({ schema, messages: [{ role: 'user', content: 'make items' }] });
    await new Promise((resolve) => setTimeout(resolve, 30));
    const day = __docs.get(`accountBudgets/${accountBudgetDayKey()}`);
    expect(day.deepseek.byRoute.plan).toMatchObject({ requests: 1, promptTokens: 100, completionTokens: 20 });
  });
});
