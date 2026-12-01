import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { isolateAudio, transcribeAudio } from '../lib/elevenlabs.js';

// A fetch that never resolves on its own: it only rejects when the caller's
// AbortSignal fires, which is exactly how the real fetch behaves on abort.
function hangingFetch() {
  return vi.fn((_url, init = {}) => new Promise((_resolve, reject) => {
    const signal = init.signal;
    if (!signal) return;
    if (signal.aborted) {
      reject(signal.reason);
      return;
    }
    signal.addEventListener('abort', () => reject(signal.reason), { once: true });
  }));
}

const originalFetch = globalThis.fetch;

describe('elevenlabs per-call timeout caps', () => {
  beforeEach(() => {
    process.env.ELEVENLABS_API_KEY = 'test-key';
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
    delete process.env.ELEVENLABS_API_KEY;
  });

  it('aborts STT at the caller-supplied cap instead of the 20s default', async () => {
    globalThis.fetch = hangingFetch();
    const startedAt = Date.now();

    await expect(transcribeAudio({ audio: Buffer.from('x'), timeoutMs: 250 }))
      .rejects.toThrow(/timeout/);

    expect(Date.now() - startedAt).toBeLessThan(2_000);
  });

  it('aborts audio isolation at the caller-supplied cap', async () => {
    globalThis.fetch = hangingFetch();
    const startedAt = Date.now();

    await expect(isolateAudio({ audio: Buffer.from('x'), timeoutMs: 250 }))
      .rejects.toThrow(/timeout/);

    expect(Date.now() - startedAt).toBeLessThan(2_000);
  });

  it('falls back to the configured ceiling when no cap is supplied', async () => {
    globalThis.fetch = hangingFetch();
    let settled = false;
    const pending = transcribeAudio({ audio: Buffer.from('x') })
      .catch(() => { settled = true; });

    await new Promise((resolve) => setTimeout(resolve, 600));
    expect(settled).toBe(false);

    // Let the pending call finish so the test file has no dangling timers.
    await Promise.race([pending, new Promise((resolve) => setTimeout(resolve, 50))]);
  });

  it('ignores a cap above the configured ceiling', async () => {
    const fetchMock = hangingFetch();
    globalThis.fetch = fetchMock;

    await expect(transcribeAudio({ audio: Buffer.from('x'), timeoutMs: 600_000 }))
      .rejects.toThrow(/timeout/);

    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});
