import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { invoke, makeReq } from './helpers/http.js';

const CRON_ENDPOINTS = [
  { path: '../api/persist-reconcile.js', url: '/api/persist-reconcile' },
  { path: '../api/leagues-rollover.js', url: '/api/leagues-rollover' },
  { path: '../api/placement/cleanup.js', url: '/api/placement/cleanup' },
  { path: '../api/retention-dispatch.js', url: '/api/retention-dispatch' },
];

const ENV_KEYS = ['VERCEL_ENV', 'ALLOWED_ORIGINS', 'CRON_SECRET'];
let savedEnv;

beforeEach(() => {
  savedEnv = Object.fromEntries(ENV_KEYS.map((key) => [key, process.env[key]]));
  process.env.VERCEL_ENV = 'production';
  process.env.ALLOWED_ORIGINS = 'https://hablaya.cloud';
  delete process.env.CRON_SECRET;
  vi.spyOn(console, 'warn').mockImplementation(() => {});
});

afterEach(() => {
  for (const [key, value] of Object.entries(savedEnv)) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  vi.restoreAllMocks();
  vi.resetModules();
});

describe('Vercel cron auth', () => {
  it('imports production cron modules without CRON_SECRET', async () => {
    for (const endpoint of CRON_ENDPOINTS) {
      vi.resetModules();
      const mod = await import(endpoint.path);
      expect(typeof mod.default).toBe('function');
    }
  });

  it('returns 401 when CRON_SECRET is missing before touching cron work', async () => {
    for (const endpoint of CRON_ENDPOINTS) {
      vi.resetModules();
      const handler = (await import(endpoint.path)).default;

      const out = await invoke(handler, {
        method: 'GET',
        url: endpoint.url,
        headers: { origin: 'https://hablaya.cloud' },
      });

      expect(out.statusCode).toBe(401);
      expect(out.json).toEqual({ error: 'unauthorized' });
    }
  });

  it('returns 401 for a mismatched bearer secret', async () => {
    process.env.CRON_SECRET = 'expected-secret';

    for (const endpoint of CRON_ENDPOINTS) {
      vi.resetModules();
      const handler = (await import(endpoint.path)).default;

      const out = await invoke(handler, {
        method: 'GET',
        url: endpoint.url,
        headers: {
          origin: 'https://hablaya.cloud',
          authorization: 'Bearer wrong-secret',
        },
      });

      expect(out.statusCode).toBe(401);
      expect(out.json).toEqual({ error: 'unauthorized' });
    }
  });

  it('accepts matching bearer secrets in the shared helper', async () => {
    process.env.CRON_SECRET = 'expected-secret';
    vi.resetModules();
    const { isCronAuthorized } = await import('../lib/cronAuth.js');

    expect(isCronAuthorized(makeReq({
      headers: { authorization: 'Bearer expected-secret' },
    }), 'cron-test')).toBe(true);
  });
});
