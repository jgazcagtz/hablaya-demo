import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ auth: { listUsers: vi.fn() }, firestore: { doc: vi.fn(), getAll: vi.fn() },
  adminAuth: vi.fn(), db: vi.fn() }));
vi.mock('../lib/firebase-admin.js', () => ({ adminAuth: mocks.adminAuth, db: mocks.db }));
import handler from '../api/admin/acquisition-report.js';
import { isCronAuthorized } from '../lib/cronAuth.js';

const NOW = new Date('2026-09-05T18:00:00Z');
const SECRET = 'private-cron-secret-for-report-tests';
const REPORT_SECRET = 'private-scoped-secret-for-report-tests';
async function invoke({ method = 'GET', query = '', authorization = `Bearer ${SECRET}`, userAgent = '' } = {}) {
  const headers = {};
  const res = { statusCode: 0, setHeader: (name, value) => { headers[name.toLowerCase()] = value; },
    end: (body) => { res.body = body; } };
  await handler({ method, url: `/api/admin/acquisition-report${query ? `?${query}` : ''}`,
    headers: {
      authorization,
      origin: 'https://untrusted.example',
      ...(userAgent ? { 'user-agent': userAgent } : {}),
    } }, res);
  return { status: res.statusCode, headers, body: res.body, json: JSON.parse(res.body) };
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
  vi.stubEnv('CRON_SECRET', SECRET);
  vi.stubEnv('ACQUISITION_REPORT_SECRET', '');
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  vi.clearAllMocks();
  mocks.auth.listUsers.mockResolvedValue({ users: [] });
  mocks.firestore.doc.mockImplementation((path) => ({ path }));
  mocks.firestore.getAll.mockImplementation(async (...refs) => refs.map(() => ({ exists: false })));
  mocks.adminAuth.mockReturnValue(mocks.auth);
  mocks.db.mockReturnValue(mocks.firestore);
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllEnvs(); vi.restoreAllMocks(); });

describe('protected acquisition report', () => {
  it.each(['POST', 'OPTIONS', 'HEAD', 'DELETE'])('rejects %s before authorization or Admin initialization', async (method) => {
    const out = await invoke({ method });
    expect(out.status).toBe(405);
    expect(out.headers.allow).toBe('GET');
    expect(out.headers['cache-control']).toContain('no-store');
    expect(out.headers['access-control-allow-origin']).toBeUndefined();
    expect(mocks.adminAuth).not.toHaveBeenCalled();
  });

  it.each(['', 'Bearer wrong-secret', 'Basic private-cron-secret-for-report-tests', `Bearer ${SECRET}x`])(
    'rejects an absent or invalid bearer token without querying users', async (authorization) => {
      const out = await invoke({ authorization });
      expect(out.status).toBe(401);
      expect(out.json).toEqual({ error: 'unauthorized' });
      expect(out.headers['cache-control']).toContain('no-store');
      expect(out.headers['access-control-allow-origin']).toBeUndefined();
      expect(out.body).not.toContain(SECRET);
      expect(mocks.adminAuth).not.toHaveBeenCalled();
      expect(mocks.db).not.toHaveBeenCalled();
    });

  it('records non-secret caller context when an unauthenticated caller is rejected', async () => {
    const out = await invoke({ authorization: '', userAgent: 'ZentixOpsCron/1.0' });

    expect(out.status).toBe(401);
    const payloads = console.warn.mock.calls
      .map(([line]) => { try { return JSON.parse(String(line)); } catch { return null; } })
      .filter(Boolean);
    const rejected = payloads.find((p) => p.code === 'cron_unauthorized');

    expect(rejected).toMatchObject({
      scope: 'acquisition-report',
      hasBearer: false,
      ua: 'ZentixOpsCron/1.0',
    });
    expect(rejected.path).toContain('/api/admin/acquisition-report');
    expect(JSON.stringify(rejected)).not.toContain(SECRET);
  });

  it('fails closed when the configured secret is absent', async () => {
    vi.stubEnv('CRON_SECRET', '');
    expect((await invoke()).status).toBe(401);
    expect(mocks.adminAuth).not.toHaveBeenCalled();
  });

  it('accepts the scoped report token without a cron secret and performs only aggregate reads', async () => {
    vi.stubEnv('CRON_SECRET', '');
    vi.stubEnv('ACQUISITION_REPORT_SECRET', REPORT_SECRET);
    const out = await invoke({ authorization: `Bearer ${REPORT_SECRET}`, query: 'days=1&tz=UTC' });
    expect(out.status).toBe(200);
    expect(out.json).toMatchObject({ authRegistrations: 0, daily: expect.any(Array) });
    expect(out.headers['cache-control']).toContain('no-store');
    expect(out.headers['access-control-allow-origin']).toBeUndefined();
    expect(Object.keys(mocks.firestore).sort()).toEqual(['doc', 'getAll']);
    expect(mocks.auth.listUsers).toHaveBeenCalledOnce();
    expect(console.warn).not.toHaveBeenCalled();
    expect(out.body).not.toContain(REPORT_SECRET);
  });

  it('retains cron compatibility while the distinct scoped credential authorizes no cron helper', async () => {
    vi.stubEnv('ACQUISITION_REPORT_SECRET', REPORT_SECRET);
    expect((await invoke({ authorization: `Bearer ${REPORT_SECRET}` })).status).toBe(200);
    expect((await invoke()).status).toBe(200);
    expect(isCronAuthorized({ headers: { authorization: `Bearer ${REPORT_SECRET}` } }, 'scope-test')).toBe(false);
    expect(JSON.stringify(console.warn.mock.calls)).not.toContain(REPORT_SECRET);
  });

  it.each(['', 'Bearer wrong-scoped-secret', `Bearer ${REPORT_SECRET.slice(0, -1)}x`, `Basic ${REPORT_SECRET}`])(
    'rejects an absent, invalid or malformed scoped token without initializing Admin', async authorization => {
      vi.stubEnv('CRON_SECRET', '');
      vi.stubEnv('ACQUISITION_REPORT_SECRET', REPORT_SECRET);
      const out = await invoke({ authorization });
      expect(out.status).toBe(401);
      expect(out.json).toEqual({ error: 'unauthorized' });
      expect(mocks.adminAuth).not.toHaveBeenCalled();
      expect(mocks.db).not.toHaveBeenCalled();
      expect(out.body).not.toContain(REPORT_SECRET);
      expect(JSON.stringify(console.warn.mock.calls)).not.toContain(REPORT_SECRET);
    });

  it('does not accept the scoped token in a query or permit a write method', async () => {
    vi.stubEnv('CRON_SECRET', '');
    vi.stubEnv('ACQUISITION_REPORT_SECRET', REPORT_SECRET);
    expect((await invoke({ authorization: '', query: `token=${REPORT_SECRET}` })).status).toBe(401);
    expect((await invoke({ method: 'POST', authorization: `Bearer ${REPORT_SECRET}` })).status).toBe(405);
    expect(mocks.adminAuth).not.toHaveBeenCalled();
    expect(mocks.db).not.toHaveBeenCalled();
  });

  it('keeps scoped-token provider failures generic and out of private logs', async () => {
    vi.stubEnv('CRON_SECRET', '');
    vi.stubEnv('ACQUISITION_REPORT_SECRET', REPORT_SECRET);
    mocks.auth.listUsers.mockRejectedValueOnce(new Error(`${REPORT_SECRET} private@example.com`));
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    const out = await invoke({ authorization: `Bearer ${REPORT_SECRET}` });
    expect(out.status).toBe(503);
    expect(out.json).toEqual({ error: 'acquisition_report_unavailable' });
    expect(log).not.toHaveBeenCalled();
    expect(console.warn).not.toHaveBeenCalled();
  });

  it.each([
    'days=0', 'days=91', 'days=1.5', 'days=', 'days=1&days=2', 'tz=private-user%40example.com',
    'json=true', 'diagnose-config=true', 'secret=private-value', 'as-of=invalid-private-value',
    'as-of=2026-09-05T18%3A00%3A00.001Z', 'qualified-since=2026-09-06T00%3A00%3A00Z',
    'cohort-start=2026-08-01T00%3A00%3A00Z',
    'cohort-start=2026-08-02T00%3A00%3A00Z&cohort-end=2026-08-01T00%3A00%3A00Z',
    'cohort-start=2026-01-01T00%3A00%3A00Z&cohort-end=2026-08-01T00%3A00%3A00Z',
    'cohort-start=2026-09-04T00%3A00%3A00Z&cohort-end=2026-09-06T00%3A00%3A00Z',
  ])('rejects invalid or unbounded query before any Admin call: %s', async (query) => {
    const out = await invoke({ query });
    expect(out.status).toBe(400);
    expect(out.json).toEqual({ error: 'invalid_report_query' });
    expect(out.body).not.toContain('private');
    expect(mocks.adminAuth).not.toHaveBeenCalled();
    expect(mocks.db).not.toHaveBeenCalled();
  });

  it('returns real report aggregates without Auth identity, transcript or private metadata', async () => {
    mocks.auth.listUsers.mockResolvedValue({ users: [{ uid: 'never-return-this-uid', email: 'private@example.com',
      displayName: 'Private Learner', customClaims: { secret: 'private-claim' },
      metadata: { creationTime: '2026-09-04T12:00:00Z' } }] });
    mocks.firestore.getAll.mockImplementation(async (...refs) => refs.map((ref) => ({
      exists: ref.path.endsWith('acquisition_sign_up_v1'), createTime: new Date('2026-09-04T12:01:00Z'),
      data: () => ({ transcript: 'private-transcript', meta: { email: 'private-meta@example.com',
        source: 'google', medium: 'organic', content_locale: 'fr', landing_path: '/learn/fr/?private=discarded' } }),
    })));
    const out = await invoke({ query: 'days=1&tz=UTC&as-of=2026-09-05T18%3A00%3A00Z' });
    expect(out.status).toBe(200);
    expect(out.json).toMatchObject({ asOf: NOW.toISOString(), authRegistrations: 1, attributedRegistrations: 1,
      window: { startDate: '2026-09-04', endDate: '2026-09-04' } });
    expect(out.json.segments[0]).toMatchObject({ landingPath: '/learn/fr/', source: 'google', contentLocale: 'fr' });
    expect(out.body).not.toMatch(/never-return|private@example|Private Learner|private-claim|private-transcript|private-meta|discarded/);
    expect(out.headers['cache-control']).toContain('no-store');
    expect(out.headers['cdn-cache-control']).toBe('no-store');
    expect(out.headers['access-control-allow-origin']).toBeUndefined();
    expect(mocks.auth.listUsers).toHaveBeenCalledWith(1000, undefined);
    expect(Object.keys(mocks.firestore).sort()).toEqual(['doc', 'getAll']);
  });

  it('accepts the exact 90-day limit and a bounded fixed cohort at server asOf', async () => {
    const params = new URLSearchParams({ days: '90', tz: 'UTC', 'as-of': NOW.toISOString(),
      'qualified-since': '2026-08-01T00:00:00Z', 'cohort-start': '2026-08-01T00:00:00Z',
      'cohort-end': '2026-08-08T00:00:00Z' });
    const out = await invoke({ query: params.toString() });
    expect(out.status).toBe(200);
    expect(out.json.days).toBe(90);
    expect(out.json.asOf).toBe(NOW.toISOString());
    expect(out.json.qualifiedAcquisition.measurementStartAt).toBe('2026-08-01T00:00:00.000Z');
  });

  it.each(['credentials', 'auth-read', 'firestore-read'])('does not expose private %s failures in the response', async (failure) => {
    const error = new Error(`private@example.com users/secret-uid ${SECRET} -----BEGIN PRIVATE KEY-----`);
    if (failure === 'credentials') mocks.adminAuth.mockImplementationOnce(() => { throw error; });
    if (failure === 'auth-read') mocks.auth.listUsers.mockRejectedValueOnce(error);
    if (failure === 'firestore-read') {
      mocks.auth.listUsers.mockResolvedValueOnce({ users: [{ uid: 'secret-uid', metadata: { creationTime: '2026-09-04T12:00:00Z' } }] });
      mocks.firestore.getAll.mockRejectedValueOnce(error);
    }
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    const out = await invoke({ query: 'days=1&tz=UTC' });
    expect(out.status).toBe(503);
    expect(out.json).toEqual({ error: 'acquisition_report_unavailable' });
    expect(out.body).not.toMatch(/private|secret-uid|BEGIN/);
    expect(log).not.toHaveBeenCalled();
    expect(out.headers['cache-control']).toContain('no-store');
  });

  it('has a bounded 300-second deployment budget and no duplicate scheduled cron', () => {
    const config = JSON.parse(readFileSync(new URL('../vercel.json', import.meta.url), 'utf8'));
    expect(Object.keys(config.functions).length).toBeLessThanOrEqual(50);
    expect(config.functions['api/admin/{acquisition-report,external-refs-backfill}.js'].maxDuration).toBe(300);
    expect(config.crons.some((cron) => cron.path === '/api/admin/acquisition-report')).toBe(false);
  });
});
