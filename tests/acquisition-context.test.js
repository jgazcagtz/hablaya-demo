import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { describe, expect, it } from 'vitest';

const source = readFileSync('app/acquisition-context.js', 'utf8');
const TTL = 30 * 60 * 1000;
function browser({ values = new Map(), now = Date.now(), denied = false } = {}) {
  const storage = {
    getItem: key => values.get(key) ?? null,
    setItem: (key, value) => values.set(key, String(value)),
    removeItem: key => values.delete(key),
  };
  const window = { sessionStorage: storage, navigator: { globalPrivacyControl: denied }, location: new URL('https://hablaya.cloud/') };
  class Clock extends Date {
    constructor(...args) { super(...(args.length ? args : [now])); }
    static now() { return now; }
  }
  vm.runInNewContext(source, { window, URL, URLSearchParams, Date: Clock });
  return { api: window.HablaAcquisition, window, values, now };
}

describe('shared acquisition context', () => {
  it.each([
    ['chatgpt.com', 'referral', 'chatgpt', 'ai_referral'],
    ['perplexity.ai', 'ai-assistant', 'perplexity', 'ai_referral'],
    ['doubao.com', 'referral', 'doubao', 'ai_referral'],
    ['google.com.mx', 'organic', 'google', 'organic_search'],
    ['mx.search.yahoo.com', 'organic', 'yahoo', 'organic_search'],
    ['android-app://com.google.android.googlequicksearchbox', 'organic', 'google', 'organic_search'],
    ['chatgpt.com', 'cpc', 'chatgpt', 'campaign'],
    ['google.com', 'paid_search', 'google', 'campaign'],
    ['google.com.attacker.example', 'referral', 'google.com.attacker.example', 'referral'],
    ['openai', 'referral', 'openai', 'referral'],
    ['', '', '', 'unknown'],
  ])('classifies %s / %s without broad substring inference', (source, medium, expectedSource, channel) => {
    expect(browser().api.classifyAcquisitionSource(source, medium)).toMatchObject({ source: expectedSource, channel, classification_version: 'acquisition-v2' });
  });

  it('distinguishes observed direct entry from absent historical attribution', () => {
    const { api } = browser();
    expect(api.channelFromContext({})).toMatchObject({ source: '(direct)', medium: '(none)', channel: 'direct' });
    expect(api.classifyAcquisitionSource('', '')).toMatchObject({ channel: 'unknown' });
  });

  it('parses canonical and legacy CTA intent while keeping UI locale independent', () => {
    const { api } = browser();
    expect(api.parseEntry('/?entry=onboarding&target=ko&lang=en&practice=ko-first-intro#signup')).toEqual({ target: 'ko', lang: 'en', practice: 'ko-first-intro' });
    expect(api.parseEntry('/app.html#onboarding?target=fr&lang=es')).toEqual({ target: 'fr', lang: 'es', practice: '' });
    expect(api.parseEntry('https://other.example/?entry=onboarding&target=ko#signup')).toBeNull();
    expect(api.parseEntry('/?entry=other&target=ko#signup')).toBeNull();
    expect(api.parseEntry('/?entry=onboarding&target=zz&lang=zz&practice=private%40example.com#signup')).toEqual({ target: '', lang: '', practice: '' });
  });

  it('recovers the same signup event after navigation and clears only its matching acknowledgement', () => {
    const first = browser();
    const event = first.api.signupEvent({ source: 'google', medium: 'organic' }, 'firebase-account-a');
    const second = browser({ values: first.values, now: first.now + 1000 });
    expect(second.api.pendingSignup('firebase-account-a')).toEqual(event);
    expect(second.api.signupEvent({ source: '(direct)' }, 'firebase-account-a')).toEqual(event);
    second.api.acknowledgeSignup('wrong-id', 'firebase-account-a');
    expect(second.api.pendingSignup('firebase-account-a')).toEqual(event);
    second.api.acknowledgeSignup(event.id, 'wrong-account');
    expect(second.api.pendingSignup('firebase-account-a')).toEqual(event);
    second.api.acknowledgeSignup(event.id, 'firebase-account-a');
    expect(second.api.pendingSignup('firebase-account-a')).toBeNull();
    expect(JSON.stringify([...first.values])).not.toContain('firebase-account-a');
  });

  it('expires retained signup at 30 minutes without extending its lifetime on retries', () => {
    const first = browser();
    first.api.signupEvent({ source: 'google' }, 'a');
    const retry = browser({ values: first.values, now: first.now + TTL - 1 });
    retry.api.signupEvent({}, 'a');
    const expired = browser({ values: first.values, now: first.now + TTL });
    expect(expired.api.pendingSignup('a')).toBeNull();
  });

  it('drops attribution when the active account changes', () => {
    const { api } = browser();
    const event = api.signupEvent({ source: 'google' }, 'a');
    expect(api.matchesSignupOwner(event, 'b')).toBe(false);
    expect(api.pendingSignup('b')).toBeNull();
    expect(api.pendingSignup('a')).toBeNull();
  });

  it('stores no pending attribution or AI marker under GPC or DNT, and clears existing data on denial', () => {
    const run = browser();
    run.api.signupEvent({}, 'a');
    run.api.recordAiOutbound('chatgpt');
    run.window.navigator.globalPrivacyControl = true;
    expect(run.api.pendingSignup('a')).toBeNull();
    expect(run.api.aiAssistance('chatgpt.com')).toEqual({});
    expect(run.values.size).toBe(0);
    run.window.navigator.globalPrivacyControl = false;
    run.window.navigator.doNotTrack = '1';
    expect(run.api.signupEvent({}, 'a')).toBeNull();
    run.api.recordAiOutbound('chatgpt');
    expect(run.values.size).toBe(0);
  });

  it('identifies only the known provider return within 30 minutes', () => {
    const run = browser();
    expect(run.api.aiAssistance('chatgpt.com')).toEqual({});
    run.api.recordAiOutbound('chatgpt');
    expect(run.api.aiAssistance('chatgpt.com')).toEqual({ ai_assistance: 'known_return', ai_provider: 'chatgpt' });
    expect(run.api.aiAssistance('perplexity.ai')).toEqual({});
    expect(browser({ values: run.values, now: run.now + TTL }).api.aiAssistance('chatgpt.com')).toEqual({});
    expect(JSON.stringify([...run.values])).not.toMatch(/prompt|fingerprint|uid/);
  });
});
