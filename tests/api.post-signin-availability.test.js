import { beforeEach, describe, expect, it, vi } from 'vitest';
import { invoke } from './helpers/http.js';

const mocks = vi.hoisted(() => ({ rows: new Map(), receiptFailure: false, unauthorized: false, getUser: vi.fn() }));
vi.mock('firebase-admin/firestore', () => ({ FieldValue: { serverTimestamp: () => 'server-time' } }));
vi.mock('../lib/firebase-admin.js', () => ({
  adminAuth: () => ({ getUser: mocks.getUser }),
  db: () => ({ doc: path => ({
    get: async () => ({ exists: mocks.rows.has(path), data: () => mocks.rows.get(path) }),
    set: async value => mocks.rows.set(path, { ...mocks.rows.get(path), ...value }),
    create: async value => {
      if (mocks.receiptFailure) throw new Error('availability_write_failed');
      if (mocks.rows.has(path)) throw Object.assign(new Error('exists'), { code: 6 });
      mocks.rows.set(path, value);
    },
  }) }),
}));
vi.mock('../lib/auth-node.js', () => ({
  requireUser: async () => {
    if (mocks.unauthorized) throw Object.assign(new Error('unauthorized'), { status: 401 });
    return { uid: 'authenticated-user', email: 'fixture@example.test', claims: {} };
  },
  corsHeaders: () => ({}),
  jsonResponse: (res, status, body) => { res.statusCode = status; res.end(JSON.stringify(body)); },
  handleError: (error, _req, res) => { res.statusCode = error.status || 500; res.end(JSON.stringify({ error: 'request_failed' })); },
}));
vi.mock('../lib/ratelimit-ip.js', () => ({ consumeIPSafe: async () => {}, IPRateLimitError: class extends Error {} }));
vi.mock('../lib/logger.js', () => ({ logWarn: vi.fn() }));
vi.mock('../lib/support.js', () => ({ applyPendingSupportForUser: async () => null, sanitizeSupporterStatus: () => null }));
vi.mock('../lib/languageTracks.js', () => ({ ensureLanguageTrack: vi.fn(), mirrorActiveTrack: vi.fn(), readTrack: vi.fn() }));
import handler from '../api/post-signin.js';

const path = 'users/authenticated-user/events/acquisition_context_availability_v1';
const observation = { version: 1, availability: 'available' };
beforeEach(() => {
  vi.clearAllMocks(); mocks.rows.clear(); mocks.receiptFailure = false; mocks.unauthorized = false;
  mocks.getUser.mockResolvedValue({ metadata: { creationTime: new Date(Date.now() - 1000).toISOString() } });
});

describe('existing post-signin availability channel', () => {
  it('creates and acknowledges the independent receipt without waiting for sign_up analytics', async () => {
    const first = await invoke(handler, { method: 'POST', body: { acquisitionContextAvailabilityV1: observation } });
    expect(first.statusCode).toBe(200);
    expect(first.json.acquisitionContextAvailabilityAcknowledged).toBe(true);
    expect(mocks.rows.get(path)).toEqual({ type: 'acquisition_context_availability_v1', version: 1, availability: 'available', ts: 'server-time' });
    expect(mocks.rows.has('users/authenticated-user/events/acquisition_sign_up_v1')).toBe(false);
    const receipt = mocks.rows.get(path);
    const retry = await invoke(handler, { method: 'POST', body: { acquisitionContextAvailabilityV1: { version: 1, availability: 'unavailable' } } });
    expect(retry.json.acquisitionContextAvailabilityAcknowledged).toBe(true);
    expect(mocks.rows.get(path)).toBe(receipt);
  });
  it('keeps an omitted observation unobserved, with no new Auth metadata read', async () => {
    const out = await invoke(handler, { method: 'POST', body: {} });
    expect(out.statusCode).toBe(200);
    expect(out.json).not.toHaveProperty('acquisitionContextAvailabilityAcknowledged');
    expect(mocks.rows.has(path)).toBe(false);
    expect(mocks.getUser).not.toHaveBeenCalled();
  });
  it('does not prevent profile creation when optional receipt persistence fails', async () => {
    mocks.receiptFailure = true;
    const out = await invoke(handler, { method: 'POST', body: { acquisitionContextAvailabilityV1: observation } });
    expect(out.statusCode).toBe(200);
    expect(out.json.acquisitionContextAvailabilityAcknowledged).toBe(false);
    expect(mocks.rows.has('users/authenticated-user')).toBe(true);
    expect(mocks.rows.has(path)).toBe(false);
  });
  it('does not create a receipt for expanded metadata or a returning account', async () => {
    const expanded = await invoke(handler, { method: 'POST', body: { acquisitionContextAvailabilityV1: { ...observation, rawContext: 'private' } } });
    expect(expanded.json.acquisitionContextAvailabilityAcknowledged).toBe(false);
    mocks.getUser.mockResolvedValue({ metadata: { creationTime: new Date(Date.now() - 86400000).toISOString() } });
    const old = await invoke(handler, { method: 'POST', body: { acquisitionContextAvailabilityV1: observation } });
    expect(old.json.acquisitionContextAvailabilityAcknowledged).toBe(false);
    expect(mocks.rows.has(path)).toBe(false);
  });
  it('does not accept an unauthenticated receipt or a body-selected owner', async () => {
    mocks.unauthorized = true;
    const denied = await invoke(handler, { method: 'POST', body: { acquisitionContextAvailabilityV1: observation } });
    expect(denied.statusCode).toBe(401);
    expect(mocks.rows.size).toBe(0);
    mocks.unauthorized = false;
    await invoke(handler, { method: 'POST', body: { uid: 'other-user', acquisitionContextAvailabilityV1: observation } });
    expect(mocks.rows.has(path)).toBe(true);
    expect([...mocks.rows.keys()].some(key => key.includes('other-user'))).toBe(false);
  });
});
