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
}));

const { __docs } = await import('../lib/firebase-admin.js');
const {
  claimTtsCacheFill,
  readTtsCache,
  releaseTtsCacheFill,
  storeTtsCache,
  ttsCacheDocId,
  ttsCacheDocPath,
  ttsCacheKey,
  waitForTtsCache,
} = await import('../lib/tts-cache.js');
const { logWarn } = await import('../lib/logger.js');

const NOW = Date.parse('2026-11-17T10:00:00.000Z');

let savedEnv;

beforeEach(() => {
  savedEnv = { ...process.env };
  __docs.clear();
  vi.clearAllMocks();
});

afterEach(() => {
  process.env = savedEnv;
});

describe('ttsCacheKey', () => {
  it('is stable for the deterministic dimensions', () => {
    const a = ttsCacheKey({ text: 'Hello there.', voiceId: 'v1', model: 'eleven_flash_v2_5', speechSpeed: 1, language: 'en' });
    const b = ttsCacheKey({ text: 'hello  there.', voiceId: 'v1', model: 'eleven_flash_v2_5', speechSpeed: 1, language: 'en' });
    expect(a).toBe(b);
  });

  it('changes with voice, model, speed, or language', () => {
    const base = ttsCacheKey({ text: 'Hola.', voiceId: 'v1', model: 'm1', speechSpeed: 1, language: 'es' });
    expect(ttsCacheKey({ text: 'Hola.', voiceId: 'v2', model: 'm1', speechSpeed: 1, language: 'es' })).not.toBe(base);
    expect(ttsCacheKey({ text: 'Hola.', voiceId: 'v1', model: 'm2', speechSpeed: 1, language: 'es' })).not.toBe(base);
    expect(ttsCacheKey({ text: 'Hola.', voiceId: 'v1', model: 'm1', speechSpeed: 1.2, language: 'es' })).not.toBe(base);
    expect(ttsCacheKey({ text: 'Hola.', voiceId: 'v1', model: 'm1', speechSpeed: 1, language: 'en' })).not.toBe(base);
  });

  it('versions the doc id', () => {
    expect(ttsCacheDocId('abc')).toBe('v1_abc');
    expect(ttsCacheDocPath('abc')).toBe('ttsCache/v1_abc');
  });
});

describe('storeTtsCache + readTtsCache', () => {
  it('round-trips audio and metadata', async () => {
    const key = ttsCacheKey({ text: ' Buen día. ', voiceId: 'v1', model: 'm1' });
    const stored = await storeTtsCache(key, {
      audio: Buffer.from('fake-mp3-bytes'),
      contentType: 'audio/mpeg',
      route: 'vocab_audio',
      chars: 9,
      now: NOW,
    });
    expect(stored).toBe(true);
    const entry = await readTtsCache(key, { now: NOW + 1000 });
    expect(entry).toMatchObject({ contentType: 'audio/mpeg', chars: 9, route: 'vocab_audio', bytes: 14 });
    expect(entry.audio.toString()).toBe('fake-mp3-bytes');
  });

  it('serves nothing after the TTL expires (lazy expiry)', async () => {
    const key = ttsCacheKey({ text: 'x', voiceId: 'v1', model: 'm1' });
    await storeTtsCache(key, { audio: Buffer.from('abc'), route: 'tts', chars: 1, now: NOW });
    const fresh = await readTtsCache(key, { now: NOW + 29 * 24 * 3600 * 1000 });
    const stale = await readTtsCache(key, { now: NOW + 31 * 24 * 3600 * 1000 });
    expect(fresh).not.toBeNull();
    expect(stale).toBeNull();
  });

  it('skips storing over the byte cap instead of blowing the 1MiB doc limit', async () => {
    process.env.ELEVENLABS_TTS_CACHE_MAX_BYTES = '10';
    const key = ttsCacheKey({ text: 'big one', voiceId: 'v1', model: 'm1' });
    const stored = await storeTtsCache(key, { audio: Buffer.alloc(64, 1), route: 'tts', chars: 7, now: NOW });
    expect(stored).toBe(false);
    expect(__docs.has(ttsCacheDocPath(key))).toBe(false);
  });

  it('is a full pass-through when disabled by env', async () => {
    process.env.ELEVENLABS_TTS_CACHE_ENABLED = 'false';
    const key = ttsCacheKey({ text: 'off', voiceId: 'v1', model: 'm1' });
    expect(await readTtsCache(key, { now: NOW })).toBeNull();
    expect(await claimTtsCacheFill(key, { now: NOW })).toBe('fill');
    expect(await storeTtsCache(key, { audio: Buffer.from('a'), now: NOW })).toBe(false);
    expect(__docs.size).toBe(0);
  });
});

describe('claimTtsCacheFill (anti-stampede lease)', () => {
  it('grants the first claimant a fill lease and makes concurrent ones wait', async () => {
    const key = ttsCacheKey({ text: 'lease', voiceId: 'v1', model: 'm1' });
    expect(await claimTtsCacheFill(key, { now: NOW })).toBe('fill');
    expect(__docs.get(ttsCacheDocPath(key))).toMatchObject({ state: 'pending' });
    expect(await claimTtsCacheFill(key, { now: NOW + 1000 })).toBe('wait');
  });

  it('hands the lease to a new filler once the previous lease expired', async () => {
    const key = ttsCacheKey({ text: 'lease2', voiceId: 'v1', model: 'm1' });
    await claimTtsCacheFill(key, { now: NOW });
    expect(await claimTtsCacheFill(key, { now: NOW + 11_000 })).toBe('fill');
  });

  it('reports hit when a ready entry exists', async () => {
    const key = ttsCacheKey({ text: 'lease3', voiceId: 'v1', model: 'm1' });
    await storeTtsCache(key, { audio: Buffer.from('ready'), now: NOW });
    expect(await claimTtsCacheFill(key, { now: NOW + 1000 })).toBe('hit');
  });

  it('releaseTtsCacheFill frees the lease after a synthesis failure', async () => {
    const key = ttsCacheKey({ text: 'lease4', voiceId: 'v1', model: 'm1' });
    await claimTtsCacheFill(key, { now: NOW });
    await releaseTtsCacheFill(key);
    expect(await claimTtsCacheFill(key, { now: NOW + 1000 })).toBe('fill');
  });
});

describe('waitForTtsCache', () => {
  it('returns the entry once the concurrent filler stores it', async () => {
    const key = ttsCacheKey({ text: 'wait', voiceId: 'v1', model: 'm1' });
    setTimeout(() => {
      void storeTtsCache(key, { audio: Buffer.from('late'), now: Date.now() });
    }, 30);
    const entry = await waitForTtsCache(key, { attempts: 10, delayMs: 20 });
    expect(entry).not.toBeNull();
    expect(entry.audio.toString()).toBe('late');
  });

  it('gives up after the attempt budget', async () => {
    const key = ttsCacheKey({ text: 'nobody', voiceId: 'v1', model: 'm1' });
    const entry = await waitForTtsCache(key, { attempts: 2, delayMs: 5 });
    expect(entry).toBeNull();
  });
});

describe('failure tolerance', () => {
  it('read/store/claim degrade to pass-through on Firestore errors without throwing', async () => {
    const { db } = await import('../lib/firebase-admin.js');
    db.mockImplementationOnce(() => { throw new Error('firestore down'); });
    const key = ttsCacheKey({ text: 'boom', voiceId: 'v1', model: 'm1' });
    await expect(readTtsCache(key)).resolves.toBeNull();
    db.mockImplementationOnce(() => { throw new Error('firestore down'); });
    await expect(claimTtsCacheFill(key)).resolves.toBe('fill');
    expect(logWarn).toHaveBeenCalledWith('tts-cache', 'claim_failed', expect.any(Object));
  });
});
