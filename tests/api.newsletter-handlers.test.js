import { beforeEach, describe, expect, it, vi } from 'vitest';
import { invoke } from './helpers/http.js';

const mocks = vi.hoisted(() => ({
  requireUser: vi.fn(),
  status: vi.fn(),
  subscribe: vi.fn(),
  unsubscribe: vi.fn(),
  inspect: vi.fn(),
  confirm: vi.fn(),
  reconcile: vi.fn(),
  consumeIPSafe: vi.fn(),
  consume: vi.fn(),
}));

vi.mock('../lib/auth-node.js', () => ({
  requireUser: mocks.requireUser,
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

vi.mock('../lib/ratelimit-ip.js', () => ({ consumeIPSafe: mocks.consumeIPSafe }));
vi.mock('../lib/ratelimit.js', () => ({ consume: mocks.consume }));

vi.mock('../lib/newsletter.js', () => ({
  getNewsletterStatus: mocks.status,
  requestNewsletterSubscription: mocks.subscribe,
  unsubscribeNewsletter: mocks.unsubscribe,
  inspectNewsletterConfirmationToken: mocks.inspect,
  confirmNewsletterToken: mocks.confirm,
  reconcileNewsletterProjections: mocks.reconcile,
}));

const newsletterHandler = (await import('../api/newsletter.js')).default;
const confirmHandler = (await import('../api/newsletter/confirm.js')).default;
const reconcileHandler = (await import('../api/newsletter-reconcile.js')).default;

beforeEach(() => {
  vi.clearAllMocks();
  process.env.CRON_SECRET = 'cron-test-secret';
  mocks.requireUser.mockResolvedValue({ uid: 'user-1' });
  mocks.status.mockResolvedValue({ status: 'not_subscribed', emailVerified: true });
  mocks.subscribe.mockResolvedValue({ status: 'pending', emailVerified: true });
  mocks.unsubscribe.mockResolvedValue({ status: 'unsubscribed', emailVerified: true });
  mocks.inspect.mockResolvedValue({ status: 'pending' });
  mocks.confirm.mockResolvedValue({ status: 'subscribed', emailVerified: true });
  mocks.reconcile.mockResolvedValue({ configured: true, attempted: 0, completed: 0, failed: 0 });
  mocks.consumeIPSafe.mockResolvedValue({ allowed: true });
  mocks.consume.mockResolvedValue({ allowed: true });
});

describe('/api/newsletter', () => {
  it('returns the stable signed-in status contract', async () => {
    const out = await invoke(newsletterHandler, {
      method: 'GET',
      url: '/api/newsletter',
      headers: { authorization: 'Bearer test' },
    });
    expect(out.statusCode).toBe(200);
    expect(out.json).toEqual({ status: 'not_subscribed', emailVerified: true });
    expect(mocks.requireUser).toHaveBeenCalled();
  });

  it('rate-limits explicit subscribe but never spends that bucket on unsubscribe', async () => {
    const subscribe = await invoke(newsletterHandler, {
      method: 'POST',
      url: '/api/newsletter',
      headers: { authorization: 'Bearer test', 'x-forwarded-for': '203.0.113.7' },
      body: { action: 'subscribe', consentVersion: '2026-08-21', locale: 'es' },
    });
    expect(subscribe.statusCode).toBe(200);
    expect(mocks.consumeIPSafe).toHaveBeenCalledWith(expect.anything(), {
      bucket: 'newsletter_opt_in', limit: 10, windowSec: 86400,
    });
    expect(mocks.consume).toHaveBeenCalledWith({
      uid: 'user-1', bucket: 'newsletter_opt_in_daily', limit: 5, units: 1,
    });
    expect(mocks.subscribe).toHaveBeenCalledWith('user-1', expect.objectContaining({
      consentVersion: '2026-08-21', locale: 'es',
    }));

    mocks.consumeIPSafe.mockClear();
    mocks.consume.mockClear();
    const unsubscribe = await invoke(newsletterHandler, {
      method: 'POST', url: '/api/newsletter', body: { action: 'unsubscribe' },
    });
    expect(unsubscribe.statusCode).toBe(200);
    expect(mocks.consumeIPSafe).not.toHaveBeenCalled();
    expect(mocks.consume).not.toHaveBeenCalled();
    expect(mocks.unsubscribe).toHaveBeenCalledWith('user-1');
  });
});

describe('/api/newsletter/confirm', () => {
  it('renders a human confirmation without mutating state on GET', async () => {
    const out = await invoke(confirmHandler, {
      method: 'GET', url: '/api/newsletter/confirm?token=opaque-token',
    });
    expect(out.statusCode).toBe(200);
    expect(out.body).toContain('Confirm HablaYa Weekly?');
    expect(out.body).toContain('method="post"');
    expect(out.body).toContain('mailto:support@hablaya.cloud');
    expect(out.headers['Referrer-Policy']).toBe('no-referrer');
    expect(out.headers['Content-Security-Policy']).toContain("form-action 'self'");
    expect(mocks.inspect).toHaveBeenCalledWith('opaque-token');
    expect(mocks.confirm).not.toHaveBeenCalled();
  });

  it('subscribes only on the explicit POST', async () => {
    const out = await invoke(confirmHandler, {
      method: 'POST', url: '/api/newsletter/confirm?token=opaque-token',
    });
    expect(out.statusCode).toBe(200);
    expect(out.body).toContain('You are subscribed');
    expect(out.body).toContain('mailto:support@hablaya.cloud');
    expect(mocks.confirm).toHaveBeenCalledWith('opaque-token');
  });
});

describe('/api/newsletter-reconcile', () => {
  it('requires the exact Vercel Cron bearer secret', async () => {
    const denied = await invoke(reconcileHandler, {
      method: 'GET', url: '/api/newsletter-reconcile', headers: { authorization: 'Bearer wrong' },
    });
    expect(denied.statusCode).toBe(401);
    expect(mocks.reconcile).not.toHaveBeenCalled();

    const accepted = await invoke(reconcileHandler, {
      method: 'GET',
      url: '/api/newsletter-reconcile',
      headers: { authorization: 'Bearer cron-test-secret' },
    });
    expect(accepted.statusCode).toBe(200);
    expect(mocks.reconcile).toHaveBeenCalledTimes(1);
  });
});
