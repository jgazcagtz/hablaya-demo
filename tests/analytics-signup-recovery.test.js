import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { describe, expect, it } from 'vitest';
import * as registry from '../lib/analytics-events.js';

const helper = readFileSync('app/acquisition-context.js', 'utf8');
const analytics = readFileSync('app/lib/analytics.js', 'utf8')
  .replace(/^import ['"][^'"]+['"];\r?\n/gm, '')
  .replace(/^import [\s\S]*? from ['"][^'"]+['"];\r?\n/gm, '')
  .replace('export function trackEvent', 'function trackEvent');

function app({ storage = new Map(), fetchOk = true, denied = false, pending = true, changeOwnerDuringToken = false } = {}) {
  const store = { getItem: key => storage.get(key) ?? null, setItem: (key, value) => storage.set(key, String(value)), removeItem: key => storage.delete(key) };
  const requests = [], ga = [], dispatched = [];
  let user = { uid: 'account-a' }, authListener;
  const document = { referrer: '', readyState: 'loading', documentElement: { lang: 'en' }, getElementById: () => null, addEventListener() {}, createElement: () => ({}), head: { appendChild() {} } };
  const window = { sessionStorage: store, localStorage: store, navigator: { globalPrivacyControl: denied }, location: new URL('https://hablaya.cloud/app.html#today'), document, addEventListener() {}, dispatchEvent: event => dispatched.push(event), gtag: (...args) => ga.push(args) };
  const context = vm.createContext({ ...registry, window, document, sessionStorage: store, localStorage: store, URL, URLSearchParams, console,
    currentUser: () => user, getIdToken: async () => { if (changeOwnerDuringToken) user = { uid: 'account-b' }; return 'fixture-token'; },
    onAuthChanged: callback => { authListener = callback; }, setTimeout: () => 1, clearTimeout() {}, queueMicrotask,
    CustomEvent: class { constructor(type, options) { this.type = type; this.detail = options.detail; } },
    fetch: async (_url, options) => { requests.push(JSON.parse(options.body)); return { ok: fetchOk, status: fetchOk ? 200 : 503 }; },
  });
  vm.runInContext(helper, context);
  if (pending && !storage.has('habla.acquisition.pendingSignup.v1')) window.HablaAcquisition.signupEvent({ source: 'google', medium: 'organic', target_language: 'fr' }, user.uid);
  vm.runInContext(analytics, context);
  authListener(user);
  return { storage, requests, ga, dispatched, api: window.HablaAcquisition,
    track: (type, meta = {}) => context.trackEvent(type, meta),
    flush: () => vm.runInContext('flush()', context) };
}

describe('voice activation completion', () => {
  it('does not complete practice when an empty or interrupted session closes', async () => {
    const run = app({ pending: false });
    run.track('voice2_session_end', { turns: 0, reason: 'user' });
    run.track('voice2_session_end', { turns: 1, reason: 'error' });
    await run.flush();
    expect(run.requests.flatMap(request => request.events).filter(event => event.type === 'first_practice_complete')).toHaveLength(0);
    expect(run.dispatched).toHaveLength(0);
  });

  it('emits completion once after a server-confirmed session, including after an empty session', async () => {
    const run = app({ pending: false });
    run.track('voice2_session_end', { turns: 0 });
    run.track('voice2_session_completed', { turns: 2, language: 'ja', minutes: 1 });
    run.track('voice2_session_completed', { turns: 3, language: 'ja', minutes: 2 });
    await run.flush();
    const completed = run.requests.flatMap(request => request.events).filter(event => event.type === 'first_practice_complete');
    expect(completed).toHaveLength(1);
    expect(completed[0].meta).toMatchObject({ surface: 'voice', turns: '2', language: 'ja', result: 'completed' });
    expect(run.ga.filter(([, type]) => type === 'voice2_session_completed')).toHaveLength(2);
    expect(run.dispatched).toHaveLength(1);
    expect(run.dispatched[0].type).toBe('habla:first-practice-complete');
  });
});

describe('acknowledged signup handoff into app analytics', () => {
  it('retains a failed signup delivery across a reload and retries the same event without another GA conversion', async () => {
    const failed = app({ fetchOk: false });
    const event = failed.api.pendingSignup('account-a');
    await failed.flush();
    expect(failed.api.pendingSignup('account-a')?.id).toBe(event.id);
    expect(failed.requests.flatMap(request => request.events).find(item => item.type === 'sign_up')).toMatchObject({ id: event.id, meta: { source: 'google', target_language: 'fr' } });
    const retry = app({ storage: failed.storage });
    await retry.flush();
    expect(retry.requests.flatMap(request => request.events).find(item => item.type === 'sign_up')?.id).toBe(event.id);
    expect(retry.api.pendingSignup('account-a')).toBeNull();
    expect([...failed.ga, ...retry.ga].filter(([, type]) => type === 'sign_up')).toHaveLength(0);
    expect(JSON.stringify(retry.requests)).not.toMatch(/accountScope|account-a|fixture-token/);
  });

  it('does not send a retained signup with a token obtained during an account switch', async () => {
    const run = app({ changeOwnerDuringToken: true });
    await run.flush();
    expect(run.requests).toHaveLength(0);
    expect(run.api.pendingSignup('account-b')).toBeNull();
  });

  it('does not recover or deliver attribution when analytics is denied', async () => {
    const prior = app({ fetchOk: false });
    const denied = app({ storage: prior.storage, denied: true, pending: false });
    await denied.flush();
    expect(denied.requests).toHaveLength(0);
    expect(denied.api.pendingSignup('account-a')).toBeNull();
  });
});
