// Route-level cost-guard evidence for /api/tts: the whole billing stack
// (route → tts-billing → account-budget + tts-cache + ratelimit) runs real;
// only Firestore (in-memory), auth and the ElevenLabs wire are mocked.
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

vi.mock('../lib/auth-node.js', () => ({
  requireUser: vi.fn(async () => ({ uid: 'user-1' })),
  corsHeaders: vi.fn(() => ({})),
  jsonResponse: vi.fn((res, status, body) => {
    res.statusCode = status;
    res.setHeader('Content-Type', 'application/json');
    res.end(JSON.stringify(body));
  }),
  handleError: vi.fn((error, _req, res) => {
    res.statusCode = error?.status || 500;
    res.setHeader('Content-Type', 'application/json');
    res.end(JSON.stringify({ error: error?.message || 'internal_error' }));
  }),
}));

vi.mock('../lib/userProfile.js', () => ({ getProfile: vi.fn(async () => ({})) }));
vi.mock('../lib/entitlements.js', () => ({ assertTargetLanguageAccess: vi.fn(async () => {}) }));
vi.mock('../lib/ratelimit-ip.js', () => ({ consumeIPSafe: vi.fn(async () => ({})) }));

const streamTTS = vi.fn();
const streamTTSWithTimestamps = vi.fn();

vi.mock('../lib/elevenlabs.js', () => ({
  // Deterministic identity so the cache key is computable in the test.
  resolveTtsRequestMeta: vi.fn(() => ({ voiceId: 'voice-1', model: 'eleven_flash_v2_5', kind: 'language', usingFallback: false })),
  streamTTS: (...args) => streamTTS(...args),
  streamTTSWithTimestamps: (...args) => streamTTSWithTimestamps(...args),
  MissingVoiceIdError: class MissingVoiceIdError extends Error {},
}));

const { __docs } = await import('../lib/firebase-admin.js');
const { resetElevenLabsBudgetMemoForTests, accountBudgetDayKey } = await import('../lib/account-budget.js');
const { ttsCacheKey, readTtsCache, storeTtsCache } = await import('../lib/tts-cache.js');
const handler = (await import('../api/tts.js')).default;
const { makeReq, makeRes } = await import('./helpers/http.js');

function webStreamFromChunks(chunks, { neverClose = false } = {}) {
  return new ReadableStream({
    start(controller) {
      for (const chunk of chunks) controller.enqueue(typeof chunk === 'string' ? new TextEncoder().encode(chunk) : chunk);
      if (!neverClose) controller.close();
    },
    cancel() { /* recorded by the caller via this hook */ },
  });
}

function keyFor(text) {
  return ttsCacheKey({ text, voiceId: 'voice-1', model: 'eleven_flash_v2_5', speechSpeed: 1, language: 'en' });
}

let savedEnv;

beforeEach(() => {
  savedEnv = { ...process.env };
  __docs.clear();
  vi.clearAllMocks();
  resetElevenLabsBudgetMemoForTests();
  delete process.env.ELEVENLABS_DAILY_CHAR_BUDGET;
  delete process.env.ELEVENLABS_TTS_USER_DAILY_CHAR_CAP;
  delete process.env.ELEVENLABS_TTS_CACHE_ENABLED;
  streamTTS.mockReset();
  streamTTSWithTimestamps.mockReset();
});

afterEach(() => {
  process.env = savedEnv;
});

describe('POST /api/tts cost guards', () => {
  it('serves a cache hit with zero provider calls, zero user quota, zero account charge', async () => {
    const text = 'Cached phrase for the guard test.';
    await storeTtsCache(keyFor(text), {
      audio: Buffer.from('cached-mp3'),
      route: 'tts',
      chars: text.length,
    });
    streamTTS.mockImplementation(async () => { throw new Error('must not synthesize on a hit'); });

    const { invoke } = await import('./helpers/http.js');
    const result = await invoke(handler, { method: 'POST', body: { text, language: 'en' } });
    expect(result.statusCode).toBe(200);
    expect(result.headers['X-TTS-Cache']).toBe('hit');
    expect(result.body).toContain('cached-mp3');
    expect(streamTTS).not.toHaveBeenCalled();
    expect(__docs.has('users/user-1/limits/tts_chars_daily')).toBe(false);
    const day = __docs.get(`accountBudgets/${accountBudgetDayKey()}`);
    expect(day?.el?.chars).toBeUndefined(); // only the cacheHits counter may exist
  });

  it('charges account + user on a miss, stores the audio, and the repeat request is a free hit', async () => {
    const text = 'Fresh phrase charged exactly once.';
    streamTTS.mockImplementation(async () => ({
      body: webStreamFromChunks(['fresh-', 'mp3']),
      voiceId: 'voice-1',
      usingFallback: false,
      kind: 'language',
      model: 'eleven_flash_v2_5',
    }));

    const { invoke } = await import('./helpers/http.js');
    const first = await invoke(handler, { method: 'POST', body: { text, language: 'en' } });
    expect(first.statusCode).toBe(200);
    expect(first.body).toContain('fresh-mp3');
    expect(streamTTS).toHaveBeenCalledTimes(1);

    // storeTtsCache is fire-and-forget — let the microtask queue drain.
    await new Promise((resolve) => setTimeout(resolve, 50));
    const entry = await readTtsCache(keyFor(text));
    expect(entry).not.toBeNull();

    const userDoc = __docs.get('users/user-1/limits/tts_chars_daily');
    expect(userDoc.count).toBe(text.length);
    const day = __docs.get(`accountBudgets/${accountBudgetDayKey()}`);
    // The account day counter is denominated in provider CREDITS: flash
    // (the mocked model) bills 0.5 per character → ceil(chars/2).
    const credits = Math.ceil(text.length / 2);
    expect(day.el.chars.used).toBe(credits);
    expect(day.el.byRoute.tts).toMatchObject({ chars: credits, requests: 1 });

    const second = await invoke(handler, { method: 'POST', body: { text, language: 'en' } });
    expect(second.statusCode).toBe(200);
    expect(second.headers['X-TTS-Cache']).toBe('hit');
    expect(streamTTS).toHaveBeenCalledTimes(1); // no second synthesis
    expect(__docs.get('users/user-1/limits/tts_chars_daily').count).toBe(text.length); // unchanged
  });

  it('rejects with a typed 429 before dispatch when the account char budget is exhausted', async () => {
    process.env.ELEVENLABS_DAILY_CHAR_BUDGET = '100';
    __docs.set(`accountBudgets/${accountBudgetDayKey()}`, {
      el: { chars: { used: 100 }, byRoute: {}, alerted: {} },
    });
    streamTTS.mockImplementation(async () => { throw new Error('must not synthesize'); });

    const { invoke } = await import('./helpers/http.js');
    const result = await invoke(handler, { method: 'POST', body: { text: 'One hundred chars of budget gone already.', language: 'en' } });
    expect(result.statusCode).toBe(429);
    expect(result.json).toMatchObject({ error: 'provider_budget_exceeded', provider: 'elevenlabs', scope: 'account' });
    expect(result.json.retryAfterSeconds).toBeGreaterThanOrEqual(60);
    expect(streamTTS).not.toHaveBeenCalled();
    expect(__docs.get(`accountBudgets/${accountBudgetDayKey()}`).el.chars.used).toBe(100);
  });

  it('releases the account charge when the per-user cap rejects the request', async () => {
    process.env.ELEVENLABS_TTS_USER_DAILY_CHAR_CAP = '5';
    streamTTS.mockImplementation(async () => { throw new Error('must not synthesize'); });

    const { invoke } = await import('./helpers/http.js');
    const result = await invoke(handler, { method: 'POST', body: { text: 'This phrase is far over five characters.', language: 'en' } });
    expect(result.statusCode).toBe(429);
    expect(result.json).toMatchObject({ error: 'tts_quota_exceeded', bucket: 'tts_chars_daily' });
    expect(streamTTS).not.toHaveBeenCalled();
    const day = __docs.get(`accountBudgets/${accountBudgetDayKey()}`);
    expect(day?.el?.chars?.used ?? 0).toBe(0); // account charge refunded
  });

  it('refunds only the user bucket when the client disconnects mid-stream (barge-in)', async () => {
    const text = 'Barge in while this sentence synthesizes.';
    let cancelled = false;
    streamTTS.mockImplementation(async () => ({
      body: new ReadableStream({
        start(controller) { controller.enqueue(new TextEncoder().encode('partial-audio')); /* stays open */ },
        cancel() { cancelled = true; },
      }),
      voiceId: 'voice-1',
      usingFallback: false,
      kind: 'language',
      model: 'eleven_flash_v2_5',
    }));

    const req = makeReq({ method: 'POST', body: { text, language: 'en' } });
    const res = makeRes();
    const handlerPromise = Promise.resolve().then(() => handler(req, res));
    await vi.waitFor(() => expect(res._state.body.length).toBeGreaterThan(0));
    res.emitClose(); // the learner barged in — connection gone mid-stream
    await handlerPromise;
    const result = await res.done;

    expect(result.statusCode).toBe(200); // headers were already sent
    expect(cancelled).toBe(true); // upstream synthesis cancelled
    const userDoc = __docs.get('users/user-1/limits/tts_chars_daily');
    expect(userDoc.count).toBe(0); // unheard audio → user chars refunded
    const day = __docs.get(`accountBudgets/${accountBudgetDayKey()}`);
    expect(day.el.chars.used).toBe(Math.ceil(text.length / 2)); // provider billed the credits — account stays honest
    // And the partial audio must NOT enter the cache.
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(await readTtsCache(keyFor(text))).toBeNull();
  });

  it('refunds user AND account when the provider fails before billing', async () => {
    const text = 'Provider outage mid-synthesis scenario.';
    const refundable = new Error('elevenlabs_fetch_failed:x');
    refundable.refundable = true;
    streamTTS.mockRejectedValueOnce(refundable);

    const { invoke } = await import('./helpers/http.js');
    const result = await invoke(handler, { method: 'POST', body: { text, language: 'en' } });
    expect(result.statusCode).toBe(500); // rethrown to handleError, as before
    await new Promise((resolve) => setTimeout(resolve, 50));
    const userDoc = __docs.get('users/user-1/limits/tts_chars_daily');
    expect(userDoc.count).toBe(0);
    const day = __docs.get(`accountBudgets/${accountBudgetDayKey()}`);
    expect(day.el.chars.used).toBe(0);
  });
});
