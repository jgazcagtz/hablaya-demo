import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { describe, expect, it } from 'vitest';

const HEAD_SEO_SOURCE = readFileSync('app/head-seo.js', 'utf8');
const ACQUISITION_HELPER_SOURCE = readFileSync('app/acquisition-context.js', 'utf8');
const LANDING_HEAD_SOURCE = readFileSync('app/head-landing.js', 'utf8');
const LANDING_SOURCE = readFileSync('script.js', 'utf8');
const APP_ANALYTICS_SOURCE = readFileSync('app/lib/analytics.js', 'utf8');
const LANDING_ANALYTICS_SOURCE = LANDING_SOURCE.slice(
  LANDING_SOURCE.indexOf('// Lightweight, dependency-free analytics for the landing page.'),
  LANDING_SOURCE.indexOf('// Translate element based on language'),
);
const ATTRIBUTION_TTL_MS = 30 * 60 * 1000;

class MemoryStorage {
  constructor(initial = {}) {
    this.values = new Map(Object.entries(initial));
  }

  getItem(key) {
    return this.values.has(key) ? this.values.get(key) : null;
  }

  setItem(key, value) {
    this.values.set(key, String(value));
  }

  removeItem(key) {
    this.values.delete(key);
  }
}

function runSeoHead({
  href,
  referrer = '',
  lang = 'en',
  sessionStorage = new MemoryStorage(),
  localStorage = new MemoryStorage(),
  now = Date.now(),
  globalPrivacyControl = false,
  doNotTrack = '0',
} = {}) {
  const listeners = new Map();
  const gaCalls = [];
  const timers = new Map();
  const appendedScripts = [];
  let timerId = 0;
  const location = new URL(href);
  const documentElement = {
    attributes: new Map([['lang', lang], ['data-theme', 'light']]),
    getAttribute(name) { return this.attributes.get(name) || null; },
    setAttribute(name, value) { this.attributes.set(name, String(value)); },
  };
  const document = {
    referrer,
    readyState: 'loading',
    documentElement,
    head: { appendChild(script) { appendedScripts.push(script); } },
    createElement: () => ({}),
    getElementById: (id) => appendedScripts.find((script) => script.id === id) || null,
    querySelector: () => null,
    querySelectorAll: () => [],
    addEventListener(type, callback) {
      if (!listeners.has(type)) listeners.set(type, []);
      listeners.get(type).push(callback);
    },
  };
  const window = {
    dataLayer: [],
    document,
    location,
    localStorage,
    sessionStorage,
    navigator: { globalPrivacyControl, doNotTrack },
    matchMedia: () => ({ matches: false }),
    gtag: (...args) => gaCalls.push(args),
    setTimeout(callback, delay) {
      const id = ++timerId;
      timers.set(id, { callback, delay });
      return id;
    },
    clearTimeout(id) { timers.delete(id); },
  };
  class MockDate extends Date {
    constructor(...args) { super(...(args.length ? args : [now])); }
    static now() { return now; }
  }
  vm.runInNewContext(ACQUISITION_HELPER_SOURCE + '\n' + HEAD_SEO_SOURCE, {
    window,
    document,
    localStorage,
    sessionStorage,
    URL,
    URLSearchParams,
    Date: MockDate,
    JSON,
    Object,
    String,
    Number,
    RegExp,
  });

  for (const callback of listeners.get('DOMContentLoaded') || []) callback();

  return {
    gaCalls,
    appendedScripts,
    localStorage,
    sessionStorage,
    runTimers() {
      for (const { callback } of [...timers.values()]) callback();
      timers.clear();
    },
    click(hrefValue, surface = '') {
      const link = {
        getAttribute(name) {
          if (name === 'href') return hrefValue;
          if (name === 'data-analytics-surface') return surface || null;
          return null;
        },
      };
      const event = { target: { closest: () => link } };
      for (const callback of listeners.get('click') || []) callback(event);
    },
  };
}

function runLandingInitialization({
  href = 'https://hablaya.cloud/',
  globalPrivacyControl = false,
  doNotTrack = '0',
  now = Date.now(),
} = {}) {
  const listeners = new Map();
  const timers = new Map();
  const gaCalls = [];
  let timerId = 0;
  const sessionStorage = new MemoryStorage({
    'habla.acquisition.v1': JSON.stringify({
      landing_path: '/',
      content_type: 'landing',
      content_slug: 'home',
      content_locale: 'en',
      source: '(direct)',
      medium: '(none)',
      started_at: now,
      expires_at: now + ATTRIBUTION_TTL_MS,
      ga_entry_sent: true,
      first_party_entry_sent: false,
    }),
  });
  const localStorage = new MemoryStorage();
  const location = new URL(href);
  const documentElement = {
    setAttribute() {},
    getAttribute(name) { return name === 'lang' ? 'en' : null; },
  };
  const document = {
    referrer: '',
    readyState: 'loading',
    documentElement,
    head: { appendChild() {} },
    getElementById: () => null,
    addEventListener(type, callback) {
      if (!listeners.has(type)) listeners.set(type, []);
      listeners.get(type).push(callback);
    },
  };
  const window = {
    dataLayer: [],
    document,
    location,
    localStorage,
    sessionStorage,
    navigator: { globalPrivacyControl, doNotTrack },
    matchMedia: () => ({ matches: false }),
    gtag: (...args) => gaCalls.push(args),
    setTimeout(callback, delay) {
      const id = ++timerId;
      timers.set(id, { callback, delay });
      return id;
    },
    clearTimeout(id) { timers.delete(id); },
    addEventListener() {},
  };
  class MockDate extends Date {
    constructor(...args) { super(...(args.length ? args : [now])); }
    static now() { return now; }
  }
  const context = vm.createContext({
    window,
    document,
    location,
    localStorage,
    sessionStorage,
    navigator: window.navigator,
    URL,
    URLSearchParams,
    Date: MockDate,
    JSON,
    Object,
    String,
    Number,
    RegExp,
    Set,
    Promise,
    queueMicrotask: (callback) => callback(),
    firebase: undefined,
  });
  vm.runInContext(ACQUISITION_HELPER_SOURCE, context);
  vm.runInContext(LANDING_HEAD_SOURCE, context);
  vm.runInContext(`
    const LANDING_GA_ID = 'G-F084C7YSJJ';
    let _landingGaPromise = null;
    let _landingGaWarmupScheduled = false;
    const _pendingLandingGaEvents = [];
    let __deferredLoads = 0;
    function loadDeferredScript() { __deferredLoads += 1; return Promise.resolve(true); }
    function dbgWarn() {}
    function getCurrentLang() { return 'en'; }
    ${LANDING_ANALYTICS_SOURCE}
  `, context);

  vm.runInContext('scheduleLandingAnalyticsWarmup(); scheduleLandingAnalyticsWarmup();', context);
  for (const callback of listeners.get('DOMContentLoaded') || []) callback();
  for (const { callback } of [...timers.values()]) callback();

  return {
    context,
    gaCalls,
    sessionStorage,
    deferredLoads: vm.runInContext('__deferredLoads', context),
    writeEntrySource(surface = 'landing_test') {
      vm.runInContext(`writeEntrySource(${JSON.stringify(surface)})`, context);
      return JSON.parse(sessionStorage.getItem('habla.entrySource'));
    },
    signupMeta(type, meta = {}) {
      return vm.runInContext(`fallbackSanitizeAnalyticsMeta(withLandingSignupAcquisition(${JSON.stringify(type)}, ${JSON.stringify(meta)}))`, context);
    },
  };
}

describe('public acquisition attribution', () => {
  it('stores only path, content, referrer host, and allowlisted campaign fields', () => {
    const run = runSeoHead({
      href: 'https://hablaya.cloud/learn/fr/?utm_source=private%40example.com&utm_medium=ai_referral&utm_campaign=agent-find&utm_content=token_AbCdEf1234567890ZyXw&utm_term=550e8400-e29b-41d4-a716-446655440000&email=private%40example.com&secret=nope',
      referrer: 'https://chatgpt.com/c/private-conversation?token=nope',
      lang: 'fr',
    });

    const stored = JSON.parse(run.sessionStorage.getItem('habla.acquisition.v1'));
    expect(stored).toMatchObject({
      landing_path: '/learn/fr/',
      content_type: 'learn_hub',
      content_locale: 'fr',
      target_language: 'fr',
      referrer_host: 'chatgpt.com',
      source: 'chatgpt',
      medium: 'ai_referral',
      utm_medium: 'ai_referral',
      utm_campaign: 'agent-find',
      ga_entry_sent: true,
      first_party_entry_sent: false,
    });
    expect(JSON.stringify(stored)).not.toContain('private@example.com');
    expect(JSON.stringify(stored)).not.toContain('secret');
    expect(JSON.stringify(stored)).not.toContain('token');
    expect(stored).not.toHaveProperty('utm_source');
    expect(stored).not.toHaveProperty('utm_content');
    expect(stored).not.toHaveProperty('utm_term');
    expect(JSON.stringify(stored)).not.toContain('?');

    const entries = run.gaCalls.filter(([command, type]) => command === 'event' && type === 'acquisition_entry');
    expect(entries).toHaveLength(1);
    expect(entries[0][2]).toMatchObject({ landing_path: '/learn/fr/', referrer_host: 'chatgpt.com' });
    expect(JSON.stringify(entries[0][2])).not.toMatch(/private@example\.com|token_|550e8400/i);
  });

  it('reuses a live 30-minute context and replaces an expired one', () => {
    const now = Date.now();
    const liveStorage = new MemoryStorage({
      'habla.acquisition.v1': JSON.stringify({
        landing_path: '/blog/es/original-entry/',
        content_type: 'blog_article',
        content_slug: 'original-entry',
        content_locale: 'es',
        referrer_host: 'google.com',
        source: 'google',
        medium: 'organic',
        started_at: now - ATTRIBUTION_TTL_MS + 1000,
        expires_at: now + 1000,
        entry_sent: true,
      }),
    });
    const live = runSeoHead({ href: 'https://hablaya.cloud/learn/fr/', lang: 'fr', now, sessionStorage: liveStorage });
    const reused = JSON.parse(live.sessionStorage.getItem('habla.acquisition.v1'));
    expect(reused.landing_path).toBe('/blog/es/original-entry/');
    expect(reused.content_slug).toBe('original-entry');
    expect(reused.expires_at).toBe(now + ATTRIBUTION_TTL_MS);

    const expiredStorage = new MemoryStorage({
      'habla.acquisition.v1': JSON.stringify({
        landing_path: '/blog/es/stale-entry/',
        content_type: 'blog_article',
        content_slug: 'stale-entry',
        content_locale: 'es',
        referrer_host: 'google.com',
        source: 'google',
        medium: 'organic',
        started_at: now - ATTRIBUTION_TTL_MS - 1,
        expires_at: now - 1,
        entry_sent: true,
      }),
    });
    const expired = runSeoHead({ href: 'https://hablaya.cloud/learn/fr/?debug=discard-me', lang: 'fr', now, sessionStorage: expiredStorage });
    const replaced = JSON.parse(expired.sessionStorage.getItem('habla.acquisition.v1'));
    expect(replaced).toMatchObject({ landing_path: '/learn/fr/', content_type: 'learn_hub', target_language: 'fr' });
    expect(replaced.content_slug).not.toBe('stale-entry');
    expect(JSON.stringify(replaced)).not.toContain('discard-me');
  });

  it('recognizes onboarding targets that include a hash query and propagates attribution', () => {
    const run = runSeoHead({
      href: 'https://hablaya.cloud/blog/en/pwa-language-learning-app/?utm_medium=referral',
      referrer: 'https://www.perplexity.ai/search/example',
      lang: 'en',
    });

    run.click('/app.html#onboarding?target=de&email=ignored%40example.com&token=SuperSecret123', 'article_bottom');

    const cta = run.gaCalls.find(([command, type]) => command === 'event' && type === 'blog_cta_click');
    expect(cta?.[2]).toMatchObject({
      landing_path: '/blog/en/pwa-language-learning-app/',
      content_type: 'blog_article',
      content_slug: 'pwa-language-learning-app',
      content_locale: 'en',
      target_language: 'de',
      referrer_host: 'perplexity.ai',
      source: 'perplexity',
      medium: 'referral',
      utm_medium: 'referral',
      surface: 'article_bottom',
    });

    const handoff = JSON.parse(run.sessionStorage.getItem('habla.entrySource'));
    expect(handoff.target_language).toBe('de');
    expect(JSON.stringify(handoff)).not.toContain('ignored@example.com');
    expect(JSON.stringify(cta?.[2])).not.toMatch(/ignored@example\.com|SuperSecret123|token/i);
    expect(run.localStorage.getItem('habla.entrySource')).toBeNull();
  });

  it('classifies a localized blog collection CTA as blog_hub', () => {
    const run = runSeoHead({ href: 'https://hablaya.cloud/blog/en/', lang: 'en' });
    run.click('/app.html#onboarding?target=fr', 'blog_hub_footer');
    const cta = run.gaCalls.find(([command, type]) => command === 'event' && type === 'blog_cta_click');
    expect(cta?.[2]).toMatchObject({
      entry_source: 'blog_hub',
      content_type: 'blog_hub',
      content_locale: 'en',
      target_language: 'fr',
    });
    expect(JSON.parse(run.sessionStorage.getItem('habla.entrySource')).entry_source).toBe('blog_hub');
  });

  it('tracks the actual generated Learn CTA and ignores lookalike external links', () => {
    const html = readFileSync('learn/fr/index.html', 'utf8');
    const href = html.match(/href="([^"]*entry=onboarding[^"]*)"/)?.[1]?.replaceAll('&amp;', '&');
    expect(href).toBeTruthy();
    const run = runSeoHead({ href: 'https://hablaya.cloud/learn/fr/', lang: 'fr' });
    run.click(href, 'learn_header');
    const cta = run.gaCalls.filter(([command, type]) => command === 'event' && type === 'learn_hub_cta_click');
    expect(cta).toHaveLength(1);
    expect(cta[0][2]).toMatchObject({ target_language: 'fr', content_type: 'learn_hub', surface: 'learn_header' });
    run.click('https://other.example/?entry=onboarding&target=fr#signup', 'external');
    expect(run.gaCalls.filter(([, type]) => type === 'learn_hub_cta_click')).toHaveLength(1);
  });

  it('suppresses CTA analytics and session handoff when privacy signals deny analytics', () => {
    const run = runSeoHead({ href: 'https://hablaya.cloud/learn/fr/', globalPrivacyControl: true });
    run.click('/?entry=onboarding&target=fr&lang=en#signup', 'learn_header');
    expect(run.gaCalls.filter(([, type]) => type === 'learn_hub_cta_click')).toHaveLength(0);
    expect(run.sessionStorage.getItem('habla.entrySource')).toBeNull();
  });

  it.each([
    ['https://www.google.com/search?q=practice', 'google', 'organic'],
    ['https://gemini.google.com/app/example', 'gemini', 'ai_referral'],
    ['https://language-teacher.example/resources', 'language-teacher.example', 'referral'],
    ['', '(direct)', '(none)'],
  ])('normalizes host-only attribution for %s', (referrer, source, medium) => {
    const run = runSeoHead({ href: 'https://hablaya.cloud/blog/en/', referrer, lang: 'en' });
    const stored = JSON.parse(run.sessionStorage.getItem('habla.acquisition.v1'));
    expect(stored).toMatchObject({ source, medium });
  });

  it('queues one homepage GA config and strips the hash query from CTA handoff', () => {
    const landing = runLandingInitialization({
      href: 'https://hablaya.cloud/#onboarding?target=fr&token=SuperSecret123&email=private%40example.com',
    });
    const configs = landing.gaCalls.filter(([command]) => command === 'config');
    expect(configs).toEqual([['config', 'G-F084C7YSJJ']]);
    expect(landing.deferredLoads).toBe(1);

    const handoff = landing.writeEntrySource();
    expect(handoff).toMatchObject({ source_path: '/', source_route: 'onboarding' });
    expect(JSON.stringify(handoff)).not.toMatch(/target=|token|private@example\.com|\?/i);
  });

  it('merges only safe session attribution into the registration lifecycle', () => {
    const now = Date.now();
    const landing = runLandingInitialization({ now });
    landing.sessionStorage.setItem('habla.acquisition.v1', JSON.stringify({
      landing_path: '/blog/en/best-free-ai-language-tutor/',
      content_slug: 'best-free-ai-language-tutor',
      content_locale: 'en',
      target_language: 'fr',
      source: 'google',
      medium: 'organic',
      utm_campaign: 'seo recovery',
      utm_term: 'free ai tutor',
      utm_content: 'private@example.com',
      started_at: now,
      expires_at: now + ATTRIBUTION_TTL_MS,
      ga_entry_sent: true,
      first_party_entry_sent: false,
    }));
    landing.sessionStorage.setItem('habla.entrySource', JSON.stringify({
      surface: 'article_mid_answer',
      ts: now,
      email: 'private@example.com',
    }));

    const expected = {
      landing_path: '/blog/en/best-free-ai-language-tutor/',
      content_slug: 'best-free-ai-language-tutor',
      content_locale: 'en',
      target_language: 'fr',
      surface: 'article_mid_answer',
      source: 'google',
      medium: 'organic',
      utm_campaign: 'seo recovery',
      utm_term: 'free ai tutor',
    };
    for (const type of ['signup_start', 'sign_up']) {
      const meta = landing.signupMeta(type, { flow: 'signup', method: 'email' });
      expect(meta).toMatchObject({ ...expected, flow: 'signup', method: 'email' });
      expect(JSON.stringify(meta)).not.toMatch(/private@example\.com|utm_content/i);
    }
    const sync = landing.signupMeta('signup_sync_result', { method: 'email', status: 'success' });
    expect(sync).toMatchObject({ ...expected, method: 'email', status: 'success' });
    expect(landing.signupMeta('signin_google', { method: 'google' })).not.toHaveProperty('landing_path');
  });

  it('keeps SEO GA delivery separate from authenticated first-party delivery', () => {
    const run = runSeoHead({ href: 'https://hablaya.cloud/blog/en/best-free-ai-language-tutor/', lang: 'en' });
    const stored = JSON.parse(run.sessionStorage.getItem('habla.acquisition.v1'));
    expect(stored).toMatchObject({ ga_entry_sent: true, first_party_entry_sent: false });
    expect(stored).not.toHaveProperty('entry_sent');
    expect(APP_ANALYTICS_SOURCE).toContain('if (!context || context.first_party_entry_sent) return;');
    expect(APP_ANALYTICS_SOURCE).toContain('{ skipGa4: !sendToGa4 }');
    expect(APP_ANALYTICS_SOURCE).toContain('if (!skipGa4) sendGa4(type, safeMeta);');
  });

  it('does not start analytics network loading under GPC or Do Not Track', () => {
    expect(runLandingInitialization({ globalPrivacyControl: true }).deferredLoads).toBe(0);
    expect(runLandingInitialization({ doNotTrack: '1' }).deferredLoads).toBe(0);
    expect(runSeoHead({ href: 'https://hablaya.cloud/blog/en/', globalPrivacyControl: true }).appendedScripts).toHaveLength(0);
    expect(runSeoHead({ href: 'https://hablaya.cloud/blog/en/', doNotTrack: '1' }).appendedScripts).toHaveLength(0);
    expect(runSeoHead({ href: 'https://hablaya.cloud/blog/en/' }).appendedScripts).toHaveLength(1);
  });
});
