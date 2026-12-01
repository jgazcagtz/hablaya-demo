import { beforeEach, describe, expect, it, vi } from 'vitest';
import { invoke } from './helpers/http.js';

const mocks = vi.hoisted(() => ({
  consumeIPSafe: vi.fn(async () => ({ allowed: true })),
  getStatus: vi.fn(async () => ({ state: 'not_started' })),
  start: vi.fn(async () => ({ delivery: 'sent' })),
  stop: vi.fn(async () => ({ state: 'stopped' })),
}));

vi.mock('../lib/auth-node.js', () => ({
  requireUser: vi.fn(async () => ({ uid: 'user-1' })),
  corsHeaders: vi.fn(() => ({})),
  jsonResponse: vi.fn((res, status, body, headers = {}) => {
    res.statusCode = status;
    for (const [key, value] of Object.entries(headers)) res.setHeader(key, value);
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.end(JSON.stringify(body));
  }),
  handleError: vi.fn((error, req, res) => {
    res.statusCode = Number(error?.status || 500);
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.end(JSON.stringify({ error: error?.message || 'internal_error' }));
  }),
}));

vi.mock('../lib/ratelimit-ip.js', () => ({
  consumeIPSafe: mocks.consumeIPSafe,
}));

vi.mock('../lib/retention-email.js', () => ({
  getRetentionStatus: mocks.getStatus,
  startRetentionChallenge: mocks.start,
  stopRetentionChallenge: mocks.stop,
}));

const handler = (await import('../api/retention.js')).default;

beforeEach(() => {
  vi.clearAllMocks();
  mocks.consumeIPSafe.mockResolvedValue({ allowed: true });
  mocks.start.mockResolvedValue({ delivery: 'sent' });
  mocks.stop.mockResolvedValue({ state: 'stopped' });
});

describe('retention challenge endpoint abuse bounds', () => {
  it('applies a hashed-IP daily overlay before starting a challenge', async () => {
    const out = await invoke(handler, {
      method: 'POST',
      url: '/api/retention',
      headers: { authorization: 'Bearer test', 'x-forwarded-for': '203.0.113.8' },
      body: {
        action: 'start', consent: true, consentVersion: '2026-08-15',
        requestId: 'request_12345678', targetLanguage: 'es', timezone: 'UTC',
      },
    });

    expect(out.statusCode).toBe(200);
    expect(mocks.consumeIPSafe).toHaveBeenCalledWith(expect.anything(), {
      bucket: 'retention_start', limit: 20, windowSec: 86400,
    });
    expect(mocks.start).toHaveBeenCalledWith('user-1', expect.objectContaining({
      action: 'start', consent: true, consentVersion: '2026-08-15',
    }));
  });

  it('does not spend the start bucket for status or stop actions', async () => {
    await invoke(handler, { method: 'GET', url: '/api/retention' });
    await invoke(handler, {
      method: 'POST', url: '/api/retention', body: { action: 'stop' },
    });

    expect(mocks.consumeIPSafe).not.toHaveBeenCalled();
    expect(mocks.stop).toHaveBeenCalledWith('user-1');
  });

  it('fails before creating consent when the IP start cap is exhausted', async () => {
    mocks.consumeIPSafe.mockRejectedValueOnce(Object.assign(new Error('ip_rate_limit:retention_start'), { status: 429 }));

    const out = await invoke(handler, {
      method: 'POST', url: '/api/retention', body: {
        action: 'start', consent: true, consentVersion: '2026-08-15',
        requestId: 'request_12345678', targetLanguage: 'es', timezone: 'UTC',
      },
    });

    expect(out.statusCode).toBe(429);
    expect(out.json).toEqual({ error: 'ip_rate_limit:retention_start' });
    expect(mocks.start).not.toHaveBeenCalled();
  });
});
