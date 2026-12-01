import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const authMocks = vi.hoisted(() => ({
  state: {
    token: 'token',
    forceToken: 'fresh-token',
    user: { uid: 'user-1' },
    resolved: true,
  },
}));
const offlineMocks = vi.hoisted(() => ({
  isQueueableUrl: vi.fn(() => false),
  enqueue: vi.fn(),
}));

vi.mock('../app/auth.js', () => ({
  currentUser: vi.fn(() => authMocks.state.user),
  getIdToken: vi.fn(async () => authMocks.state.token),
  getIdTokenForceRefresh: vi.fn(async () => authMocks.state.forceToken),
  isAuthResolved: vi.fn(() => authMocks.state.resolved),
  waitForAuthReady: vi.fn(async () => authMocks.state.user),
}));

vi.mock('../app/lib/offlineQueue.js', () => ({
  isQueueableUrl: offlineMocks.isQueueableUrl,
  enqueue: offlineMocks.enqueue,
}));

const auth = await import('../app/auth.js');
const {
  api,
  apiBinary,
  clearAuthBroken,
  onAuthBroken,
  PLAN_GENERATION_TIMEOUT_MS,
} = await import('../app/api.js');

beforeEach(() => {
  authMocks.state.token = 'token';
  authMocks.state.forceToken = 'fresh-token';
  authMocks.state.user = { uid: 'user-1' };
  authMocks.state.resolved = true;
  vi.clearAllMocks();
  vi.stubGlobal('fetch', vi.fn(async () => new Response('audio', {
    status: 200,
    headers: { 'Content-Type': 'audio/mpeg' },
  })));
});

afterEach(() => {
  clearAuthBroken();
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('api', () => {
  it('uses the longer generation timeout for plan POSTs', async () => {
    vi.useFakeTimers();
    const timeoutSpy = vi.spyOn(globalThis, 'setTimeout');

    await api('/api/plan', { method: 'POST', body: { level: 'A1' } });

    expect(timeoutSpy).toHaveBeenCalledWith(expect.any(Function), PLAN_GENERATION_TIMEOUT_MS);
    expect(fetch).toHaveBeenCalledWith('/api/plan', expect.objectContaining({
      method: 'POST',
      body: JSON.stringify({ level: 'A1' }),
    }));
  });

  it('waits for Firebase auth restoration before protected fetches', async () => {
    await api('/api/me', { method: 'GET', timeoutMs: 0 });

    expect(auth.waitForAuthReady).toHaveBeenCalled();
    expect(auth.waitForAuthReady.mock.invocationCallOrder[0])
      .toBeLessThan(fetch.mock.invocationCallOrder[0]);
    expect(fetch).toHaveBeenCalledWith('/api/me', expect.objectContaining({
      headers: expect.objectContaining({ Authorization: 'Bearer token' }),
    }));
  });

  it('rejects protected calls locally when no Firebase user is restored', async () => {
    authMocks.state.user = null;
    authMocks.state.token = null;

    await expect(api('/api/me', { method: 'GET', timeoutMs: 0 }))
      .rejects.toMatchObject({
        code: 'auth_required',
        status: 401,
        body: { error: 'auth_required' },
      });

    expect(fetch).not.toHaveBeenCalled();
  });

  it('force-refreshes the ID token once before marking auth broken', async () => {
    const reasons = [];
    const off = onAuthBroken((reason) => reasons.push(reason));
    fetch
      .mockResolvedValueOnce(new Response(JSON.stringify({ error: 'invalid_token' }), {
        status: 401,
        headers: { 'Content-Type': 'application/json' },
      }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ ok: true }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      }));

    const out = await api('/api/me', { method: 'GET', timeoutMs: 0 });
    off();

    expect(out).toEqual({ ok: true });
    expect(auth.getIdTokenForceRefresh).toHaveBeenCalledTimes(1);
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(fetch.mock.calls[0][1].headers.Authorization).toBe('Bearer token');
    expect(fetch.mock.calls[1][1].headers.Authorization).toBe('Bearer fresh-token');
    expect(reasons).toEqual([]);
  });

  it('normalizes modern fetch timeout reasons into a typed timeout error', async () => {
    vi.useFakeTimers();
    fetch.mockImplementationOnce((url, { signal }) => new Promise((resolve, reject) => {
      signal.addEventListener('abort', () => reject(signal.reason), { once: true });
    }));

    const request = api('/api/me', { method: 'GET', timeoutMs: 25 });
    const assertion = expect(request).rejects.toMatchObject({
      code: 'timeout',
      status: 0,
    });
    await vi.advanceTimersByTimeAsync(25);
    await assertion;
  });

  it('types transport failures as unknown-outcome network errors', async () => {
    fetch.mockRejectedValueOnce(new TypeError('Failed to fetch'));

    await expect(api('/api/me', { method: 'GET', timeoutMs: 0 }))
      .rejects.toMatchObject({ code: 'network_error', status: 0 });
  });

  it('reports an offline write as queued only after IndexedDB accepts it', async () => {
    vi.stubGlobal('navigator', { onLine: false });
    offlineMocks.isQueueableUrl.mockReturnValueOnce(true);
    offlineMocks.enqueue.mockResolvedValueOnce(42);

    await expect(api('/api/vocab', {
      method: 'POST',
      body: { lemma: 'hola', language: 'es' },
    })).resolves.toEqual({
      queued: true,
      ok: false,
      persisted: false,
      syncStatus: 'pending',
      queueId: 42,
    });
    expect(offlineMocks.enqueue).toHaveBeenCalledWith(expect.objectContaining({
      ownerUid: 'user-1',
    }));
    expect(fetch).not.toHaveBeenCalled();
  });

  it('keeps an offline write visibly unsaved when IndexedDB rejects it', async () => {
    vi.stubGlobal('navigator', { onLine: false });
    offlineMocks.isQueueableUrl.mockReturnValueOnce(true);
    offlineMocks.enqueue.mockResolvedValueOnce(null);

    await expect(api('/api/vocab', {
      method: 'POST',
      body: { lemma: 'hola', language: 'es' },
    })).rejects.toMatchObject({
      code: 'offline_save_failed',
      status: 0,
      body: { error: 'offline_save_failed', queued: false },
    });
    expect(fetch).not.toHaveBeenCalled();
  });
});

describe('apiBinary', () => {
  it('trims TTS text before sending it to the server', async () => {
    await apiBinary('/api/tts', { text: '  hello  ', language: 'en' }, { timeoutMs: 0 });

    expect(fetch).toHaveBeenCalledWith('/api/tts', expect.objectContaining({
      method: 'POST',
      body: JSON.stringify({ text: 'hello', language: 'en' }),
    }));
  });

  it('rejects empty TTS text before making a network request', async () => {
    await expect(apiBinary('/api/tts', { text: '   ', language: 'en' }, { timeoutMs: 0 }))
      .rejects.toMatchObject({
        status: 400,
        code: 'tts_text_required',
        body: { error: 'text_required' },
      });

    expect(fetch).not.toHaveBeenCalled();
  });
});
