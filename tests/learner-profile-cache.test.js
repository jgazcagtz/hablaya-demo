import { describe, expect, it, vi } from 'vitest';
import { createLearnerProfileCache } from '../app/lib/learnerProfileCache.js';

const deferred = () => { let resolve; let reject; const promise = new Promise((a, b) => { resolve = a; reject = b; }); return { promise, resolve, reject }; };

describe('learner profile session cache', () => {
  it('deduplicates simultaneous reads, expires after 30 seconds and isolates tracks', async () => {
    let now = 0;
    const load = vi.fn(async () => ({ activeTargetLanguage: 'es' }));
    const cache = createLearnerProfileCache({ owner: () => 'alice', now: () => now, load });
    await Promise.all([cache.get(), cache.get()]);
    expect(load).toHaveBeenCalledTimes(1);
    now = 29_999;
    await cache.get();
    expect(load).toHaveBeenCalledTimes(1);
    now = 30_000;
    await cache.get();
    await cache.get({ track: 'fr' });
    expect(load).toHaveBeenCalledTimes(3);
  });

  it('never returns an earlier account response after sign-out or account change', async () => {
    let uid = 'alice';
    const first = deferred();
    const load = vi.fn().mockReturnValueOnce(first.promise).mockResolvedValue({ owner: 'bob' });
    const cache = createLearnerProfileCache({ owner: () => uid, load });
    const alice = cache.get();
    await Promise.resolve();
    uid = 'bob';
    expect(await cache.get()).toEqual({ owner: 'bob' });
    first.resolve({ owner: 'alice' });
    expect(await alice).toBeNull();
    expect(cache.peek()).toEqual({ owner: 'bob' });
    uid = '';
    expect(cache.peek()).toBeNull();
    expect(await cache.get()).toBeNull();
  });

  it('rejects stale responses after a profile mutation and retries failed reads', async () => {
    const first = deferred();
    const load = vi.fn().mockReturnValueOnce(first.promise).mockRejectedValueOnce(new Error('offline')).mockResolvedValue({ level: 'B1' });
    const cache = createLearnerProfileCache({ owner: () => 'alice', load });
    const stale = cache.get();
    await Promise.resolve();
    cache.invalidate();
    first.resolve({ level: 'A1' });
    expect(await stale).toBeNull();
    await expect(cache.get()).rejects.toThrow('offline');
    expect(await cache.get()).toEqual({ level: 'B1' });
    await cache.get({ force: true });
    expect(load).toHaveBeenCalledTimes(4);
  });
});
