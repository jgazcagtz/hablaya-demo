import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { postSignin } from '../app/lib/postSignin.js';
import { recordAcquisitionAvailability } from '../lib/acquisition-availability.js';
import { isAllowedAnalyticsEvent } from '../lib/analytics-events.js';

const source = readFileSync('app/acquisition-context.js', 'utf8');
const landing = readFileSync('script.js', 'utf8');
const TTL = 30 * 60 * 1000;
const NOW = Date.parse('2026-09-05T23:00:00Z');
function browser({ values = new Map(), now = NOW, privacy = {}, blocked = false } = {}) {
  const window = { navigator: privacy, location: new URL('https://hablaya.cloud/'), sessionStorage: {
    getItem(key) { if (blocked) throw new Error('storage_denied'); return values.get(key) ?? null; },
    setItem(key, value) { if (blocked) throw new Error('storage_denied'); values.set(key, value); },
    removeItem(key) { values.delete(key); },
  } };
  class Clock extends Date { constructor(...args) { super(...(args.length ? args : [now])); } static now() { return now; } }
  vm.runInNewContext(source, { window, URL, URLSearchParams, Date: Clock });
  return { window, api: window.HablaAcquisition, values };
}
function context(b, overrides = {}) {
  b.values.set('habla.acquisition.v1', JSON.stringify({ started_at: NOW - 1000, expires_at: NOW + TTL - 1000,
    landing_path: '/learn/ko/', referrer_host: 'google.com', ...overrides }));
}
afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers(); });

describe('independent signup availability snapshot', () => {
  it.each(['email', 'google'])('captures the new %s snapshot before sign_up dispatch', method => {
    const block = method === 'email'
      ? landing.slice(landing.indexOf('const userCredential = await auth.createUserWithEmailAndPassword'), landing.indexOf('trackSignupSyncResult(\'email\''))
      : landing.slice(landing.indexOf('const result = await auth.signInWithPopup'), landing.indexOf('if (isNewUser) trackSignupSyncResult'));
    expect(block.indexOf('captureSignupAvailability(')).toBeGreaterThan(0);
    expect(block.indexOf('captureSignupAvailability(')).toBeLessThan(block.indexOf("trackEvent('sign_up'"));
    if (method === 'google') expect(block).toContain('if (isNewUser) window.HablaAcquisition?.captureSignupAvailability');
  });
  it('retains a metadata-free snapshot independently of sign_up acknowledgment', () => {
    const b = browser(); context(b);
    expect(b.api.captureSignupAvailability('account-a')).toEqual({ version: 1, availability: 'available' });
    const event = b.api.signupEvent({ source: 'google' }, 'account-a');
    b.api.acknowledgeSignup(event.id, 'account-a');
    expect(b.api.pendingSignupAvailability('account-a')).toEqual({ version: 1, availability: 'available' });
    const raw = b.values.get('habla.acquisition.signupAvailability.v1');
    expect(raw).not.toMatch(/learn|google|account-a|referrer/);
    b.api.acknowledgeSignupAvailability('other-account');
    expect(b.api.pendingSignupAvailability('account-a')).not.toBeNull();
    b.api.acknowledgeSignupAvailability('account-a');
    expect(b.api.pendingSignupAvailability('account-a')).toBeNull();
  });
  it('accepts a live sliding session without extending the fixed availability retry marker', () => {
    const b = browser();
    context(b, { started_at: NOW - 9 * 60 * 1000, expires_at: NOW + TTL });
    expect(b.api.captureSignupAvailability('a')).toEqual({ version: 1, availability: 'available' });
    const snapshot = JSON.parse(b.values.get('habla.acquisition.signupAvailability.v1'));
    expect(snapshot.created_at).toBe(NOW);
    expect(snapshot.expires_at).toBe(NOW + TTL);
    expect(browser({ values: b.values, now: NOW + TTL }).api.pendingSignupAvailability('a')).toBeNull();
  });
  it.each([{}, { started_at: NOW + 1 }, { expires_at: NOW }, { expires_at: NOW + TTL * 2 }])('records observed absence/invalid freshness as unavailable %j', overrides => {
    const b = browser();
    if (Object.keys(overrides).length) context(b, overrides);
    expect(b.api.captureSignupAvailability('a')).toEqual({ version: 1, availability: 'unavailable' });
  });
  it.each([{ privacy: { doNotTrack: '1' } }, { privacy: { globalPrivacyControl: true } }, { blocked: true }])('omits disallowed observations %j', options => {
    const b = browser(options); context(b);
    expect(b.api.captureSignupAvailability('a')).toBeNull();
    expect(b.values.has('habla.acquisition.signupAvailability.v1')).toBe(false);
  });
  it('does not extend the snapshot TTL and clears it on account change', () => {
    const b = browser(); context(b); b.api.captureSignupAvailability('a');
    const expiry = JSON.parse(b.values.get('habla.acquisition.signupAvailability.v1')).expires_at;
    browser({ values: b.values, now: NOW + 1000 }).api.captureSignupAvailability('a');
    expect(JSON.parse(b.values.get('habla.acquisition.signupAvailability.v1')).expires_at).toBe(expiry);
    expect(browser({ values: b.values, now: NOW + TTL }).api.pendingSignupAvailability('a')).toBeNull();
    const c = browser(); context(c); c.api.captureSignupAvailability('a');
    expect(c.api.pendingSignupAvailability('b')).toBeNull();
    expect(c.api.pendingSignupAvailability('a')).toBeNull();
  });
  it('rechecks privacy before a post-signin retry and never sends raw context', async () => {
    vi.useFakeTimers();
    const b = browser(); context(b); b.api.captureSignupAvailability('a'); vi.stubGlobal('window', b.window);
    const requests = [];
    vi.stubGlobal('fetch', vi.fn(async (_url, options) => {
      requests.push(JSON.parse(options.body));
      if (requests.length === 1) { b.window.navigator.globalPrivacyControl = true; return { status: 503, ok: false, json: async () => ({}) }; }
      return { status: 200, ok: true, json: async () => ({}) };
    }));
    const pending = postSignin(async () => 'test-token', {}, { signupOwner: 'a' });
    await vi.runAllTimersAsync();
    expect((await pending).ok).toBe(true);
    expect(requests).toEqual([{ acquisitionContextAvailabilityV1: { version: 1, availability: 'available' } }, {}]);
  });
  it('only clears availability on its own server acknowledgment, not generic profile success', async () => {
    const b = browser(); context(b); b.api.captureSignupAvailability('a'); vi.stubGlobal('window', b.window);
    let ack = false;
    vi.stubGlobal('fetch', vi.fn(async () => ({ status: 200, ok: true, json: async () => ({ acquisitionContextAvailabilityAcknowledged: ack }) })));
    await postSignin(async () => 'test-token', {}, { signupOwner: 'a' });
    expect(b.api.pendingSignupAvailability('a')).not.toBeNull();
    ack = true;
    await postSignin(async () => 'test-token', {}, { signupOwner: 'a' });
    expect(b.api.pendingSignupAvailability('a')).toBeNull();
  });
});

describe('server-owned availability receipt', () => {
  function dependencies({ createdAt = NOW - 1000, stored = null, race = false, failed = false } = {}) {
    const state = { stored, writes: [] };
    const auth = { getUser: vi.fn(async () => ({ metadata: { creationTime: new Date(createdAt).toISOString() } })) };
    const firestore = { doc: vi.fn(path => ({ get: async () => ({ exists: !!state.stored }), create: async value => {
      if (failed) throw new Error('write_failed');
      if (race) throw Object.assign(new Error('exists'), { code: 6 });
      state.stored = value; state.writes.push({ path, value });
    } })) };
    return { state, auth, firestore, now: NOW };
  }
  it('writes only the agreed schema with a server timestamp and never rewrites it', async () => {
    const deps = dependencies();
    expect(await recordAcquisitionAvailability('a', { version: 1, availability: 'available' }, deps)).toBe(true);
    expect(deps.state.writes[0].path).toBe('users/a/events/acquisition_context_availability_v1');
    expect(Object.keys(deps.state.stored).sort()).toEqual(['availability', 'ts', 'type', 'version']);
    expect(deps.state.stored.ts.constructor.name).toBe('ServerTimestampTransform');
    expect(await recordAcquisitionAvailability('a', { version: 1, availability: 'unavailable' }, deps)).toBe(true);
    expect(deps.state.writes).toHaveLength(1);
    expect(deps.state.stored.availability).toBe('available');
  });
  it.each([NOW - TTL, NOW - TTL * 10, NOW + 1])('rejects a non-new or future Auth creation time %d', async createdAt => {
    const deps = dependencies({ createdAt });
    expect(await recordAcquisitionAvailability('a', { version: 1, availability: 'available' }, deps)).toBe(false);
    expect(deps.state.writes).toHaveLength(0);
  });
  it.each([null, {}, { version: 2, availability: 'available' }, { version: 1, availability: 'denied' },
    { version: 1, availability: 'available', context: '/learn/fr/' }])('rejects invalid or expanded input %j', async input => {
    const deps = dependencies();
    expect(await recordAcquisitionAvailability('a', input, deps)).toBe(false);
    expect(deps.auth.getUser).not.toHaveBeenCalled();
    expect(deps.state.writes).toHaveLength(0);
  });
  it('acknowledges an idempotent creation race but exposes genuine write failure to the bootstrap handler', async () => {
    expect(await recordAcquisitionAvailability('a', { version: 1, availability: 'available' }, dependencies({ race: true }))).toBe(true);
    await expect(recordAcquisitionAvailability('a', { version: 1, availability: 'available' }, dependencies({ failed: true }))).rejects.toThrow('write_failed');
  });
  it('cannot be submitted through the ordinary client analytics taxonomy', () => {
    expect(isAllowedAnalyticsEvent('acquisition_context_availability_v1')).toBe(false);
  });
});
