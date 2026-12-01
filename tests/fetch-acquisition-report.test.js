import { describe, expect, it, vi } from 'vitest';
import { acquisitionReportUrl, fetchAcquisitionReport } from '../scripts/fetch-acquisition-report.mjs';

const SECRET = 'never-print-or-put-in-url-cron-secret';
const REPORT_SECRET = 'never-print-or-put-in-url-scoped-report-secret';
const REPORT = { daily: [], window: { startDate: '2026-09-04', endDate: '2026-09-04' }, total: 0 };

describe('remote aggregate acquisition report wrapper', () => {
  it('encodes only supported query flags on the fixed HTTPS origin', () => {
    const url = acquisitionReportUrl(['--days=7', '--tz', 'America/Mexico_City', '--as-of', '2026-09-05T12:00:00-06:00',
      '--qualified-since=2026-08-01T00:00:00Z', '--cohort-start', '2026-08-01T00:00:00Z', '--cohort-end=2026-08-08T00:00:00Z']);
    expect(url.origin).toBe('https://hablaya.cloud');
    expect(url.pathname).toBe('/api/admin/acquisition-report');
    expect(Object.fromEntries(url.searchParams)).toEqual({ days: '7', tz: 'America/Mexico_City',
      'as-of': '2026-09-05T18:00:00.000Z', 'qualified-since': '2026-08-01T00:00:00.000Z',
      'cohort-start': '2026-08-01T00:00:00.000Z', 'cohort-end': '2026-08-08T00:00:00.000Z' });
  });

  it.each([['--origin=https://untrusted.example'], ['--days=91'], ['--days=1', '--days=2'], ['--days'],
    ['--diagnose-config'], ['--json'], ['--cohort-start=2026-08-01T00:00:00Z']])('rejects invalid options before fetching: %j', async (argv) => {
    const fetchImpl = vi.fn();
    await expect(fetchAcquisitionReport({ argv, env: { CRON_SECRET: SECRET }, fetchImpl })).rejects.toThrow();
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('sends the existing secret only as an authorization header and refuses redirects', async () => {
    const fetchImpl = vi.fn().mockResolvedValue({ ok: true, json: async () => REPORT });
    const write = vi.fn();
    expect(await fetchAcquisitionReport({ argv: ['--days=1'], env: { CRON_SECRET: SECRET }, fetchImpl, write })).toEqual(REPORT);
    const [url, options] = fetchImpl.mock.calls[0];
    expect(url.href).not.toContain(SECRET);
    expect(options).toMatchObject({ method: 'GET', redirect: 'error', cache: 'no-store',
      headers: { Authorization: `Bearer ${SECRET}`, Accept: 'application/json' } });
    expect(options.signal).toBeInstanceOf(AbortSignal);
    expect(write).toHaveBeenCalledExactlyOnceWith(JSON.stringify(REPORT, null, 2));
    expect(JSON.stringify(write.mock.calls)).not.toContain(SECRET);
  });

  it.each([undefined, SECRET])('prefers the scoped token with or without a configured cron fallback', async cronSecret => {
    const fetchImpl = vi.fn().mockResolvedValue({ ok: true, json: async () => REPORT });
    const write = vi.fn();
    await fetchAcquisitionReport({ argv: ['--days=1'],
      env: { ACQUISITION_REPORT_SECRET: REPORT_SECRET, CRON_SECRET: cronSecret }, fetchImpl, write });
    const [url, options] = fetchImpl.mock.calls[0];
    expect(url.origin).toBe('https://hablaya.cloud');
    expect(url.pathname).toBe('/api/admin/acquisition-report');
    expect(options).toMatchObject({ method: 'GET', redirect: 'error', headers: { Authorization: `Bearer ${REPORT_SECRET}` } });
    expect(url.href).not.toContain(REPORT_SECRET);
    expect(JSON.stringify(write.mock.calls)).not.toMatch(/never-print-or-put-in-url/);
  });

  it('uses the cron compatibility fallback when the scoped variable is an empty redacted export', async () => {
    const fetchImpl = vi.fn().mockResolvedValue({ ok: true, json: async () => REPORT });
    await fetchAcquisitionReport({ argv: [], env: { ACQUISITION_REPORT_SECRET: '', CRON_SECRET: SECRET }, fetchImpl, write: vi.fn() });
    expect(fetchImpl.mock.calls[0][1].headers.Authorization).toBe(`Bearer ${SECRET}`);
  });

  it('fails safely for a malformed scoped token instead of silently using the broader credential', async () => {
    const fetchImpl = vi.fn();
    await expect(fetchAcquisitionReport({ argv: [],
      env: { ACQUISITION_REPORT_SECRET: 'line\nbreak', CRON_SECRET: SECRET }, fetchImpl }))
      .rejects.toThrow('Acquisition report authorization is unavailable.');
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it.each([undefined, '', ' ', 'line\nbreak'])('fails without a usable secret and never sends a request', async (secret) => {
    const fetchImpl = vi.fn();
    await expect(fetchAcquisitionReport({ argv: [], env: { CRON_SECRET: secret }, fetchImpl })).rejects.toThrow('Acquisition report authorization is unavailable.');
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('does not read or echo an error response body that contains private data', async () => {
    const json = vi.fn().mockResolvedValue({ error: `${SECRET} private@example.com` });
    const write = vi.fn();
    await expect(fetchAcquisitionReport({ argv: [], env: { CRON_SECRET: SECRET }, write,
      fetchImpl: vi.fn().mockResolvedValue({ ok: false, status: 401, json }) })).rejects.toThrow('Protected acquisition report request failed.');
    expect(json).not.toHaveBeenCalled();
    expect(write).not.toHaveBeenCalled();
  });

  it('sanitizes transport and malformed JSON errors instead of printing request credentials', async () => {
    const write = vi.fn();
    for (const fetchImpl of [vi.fn().mockRejectedValue(new Error(SECRET)),
      vi.fn().mockResolvedValue({ ok: true, json: async () => { throw new Error(SECRET); } }),
      vi.fn().mockResolvedValue({ ok: true, json: async () => ({ error: SECRET }) })]) {
      let failure;
      try { await fetchAcquisitionReport({ argv: [], env: { CRON_SECRET: SECRET }, fetchImpl, write }); } catch (error) { failure = error; }
      expect(failure).toBeInstanceOf(Error);
      expect(failure.message).not.toContain(SECRET);
      expect(write).not.toHaveBeenCalled();
    }
  });
});
