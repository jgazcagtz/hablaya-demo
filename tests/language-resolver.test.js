import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const SOURCE = readFileSync('app/language-resolver.js', 'utf8');

function createHarness({
  pathname = '/',
  search = '',
  hash = '',
  storage = {},
  languages = [],
  language = '',
  docLang = 'es',
  dataLang = 'es',
  storageDenied = false,
  historyDenied = false,
} = {}) {
  const store = { ...storage };
  const attrs = {
    lang: docLang,
    'data-lang': dataLang,
    dir: 'ltr',
  };
  const document = {
    documentElement: {
      getAttribute(name) { return attrs[name] || null; },
      setAttribute(name, value) { attrs[name] = String(value); },
    },
  };
  const location = { pathname, search, hash };
  const historyCalls = [];
  const window = {
    location,
    history: {
      state: { preserved: true },
      replaceState(state, title, next) {
        if (historyDenied) throw new Error('history unavailable');
        const url = new URL(next, 'https://hablaya.cloud');
        historyCalls.push({ state, title, next });
        Object.assign(location, { pathname: url.pathname, search: url.search, hash: url.hash });
      },
    },
    navigator: { languages, language },
    document,
    localStorage: {
      getItem(key) {
        if (storageDenied) throw new Error('storage unavailable');
        return Object.prototype.hasOwnProperty.call(store, key) ? store[key] : null;
      },
      setItem(key, value) {
        if (storageDenied) throw new Error('storage unavailable');
        store[key] = String(value);
      },
    },
  };
  const context = { window, URLSearchParams };
  vm.runInNewContext(SOURCE, context);
  return { locale: window.HablaLocale, store, attrs, location, historyCalls };
}

describe('language resolver', () => {
  it('normalizes supported BCP-47 tags', () => {
    const { locale } = createHarness();

    expect(locale.normalize('pt-BR')).toBe('pt');
    expect(locale.normalize('zh-Hant-TW')).toBe('zh');
    expect(locale.normalize('EN_us')).toBe('en');
    expect(locale.normalize('xx', 'fr-FR')).toBe('fr');
  });

  it('uses URL search language for this navigation without replacing the saved preference', () => {
    const { locale, store, attrs, location } = createHarness({
      search: '?stay=1&lang=fr',
      storage: { 'habla.lang': 'es', selectedLanguage: 'es' },
      languages: ['de-DE'],
    });

    const result = locale.init();

    expect(result).toEqual({ lang: 'fr', source: 'url' });
    expect(store['habla.lang']).toBe('es');
    expect(store.selectedLanguage).toBe('es');
    expect(attrs.lang).toBe('fr');
    expect(attrs['data-lang']).toBe('fr');
    expect(attrs.dir).toBe('ltr');
    location.search = '';
    expect(locale.resolve()).toEqual({ lang: 'es', source: 'storage' });
  });

  it('uses hash query language for dashboard routes', () => {
    const { locale, store } = createHarness({
      hash: '#today?lang=pt',
      storage: { 'habla.lang': 'en' },
    });

    expect(locale.resolve()).toEqual({ lang: 'pt', source: 'url' });
    expect(store['habla.lang']).toBe('en');
    expect(store.selectedLanguage).toBeUndefined();
  });

  it('does not turn a first-visit URL language into a durable preference', () => {
    const { locale, store, location } = createHarness({ search: '?lang=de', languages: ['en-US'] });
    expect(locale.init()).toEqual({ lang: 'de', source: 'url' });
    expect(store).toEqual({});
    location.search = '';
    expect(locale.resolve()).toEqual({ lang: 'en', source: 'navigator' });
  });

  it('keeps explicit selectors selected with search and hash language overrides, including reload', () => {
    const { locale, store, attrs, location, historyCalls } = createHarness({
      pathname: '/app.html',
      search: '?lang=de&target=ko&utm_source=google&practice=ko-restaurant-v1',
      hash: '#onboarding?lang=fr&target=ko&practice=ko-restaurant-v1',
      storage: { 'habla.lang': 'es', selectedLanguage: 'es' },
    });
    locale.init();
    locale.setLanguage('en');
    expect(locale.resolveLanguage()).toBe('en');
    expect(attrs.lang).toBe('en');
    expect(store).toEqual({ 'habla.lang': 'en', selectedLanguage: 'en' });
    expect(location.search).toBe('?lang=en&target=ko&utm_source=google&practice=ko-restaurant-v1');
    expect(location.hash).toBe('#onboarding?target=ko&practice=ko-restaurant-v1');
    expect(historyCalls).toHaveLength(2);
    expect(historyCalls.at(-1)).toEqual({ state: { preserved: true }, title: '', next: location.pathname + location.search + location.hash });
    const reloaded = createHarness({ ...location, storage: store });
    expect(reloaded.locale.init().lang).toBe('en');
  });

  it('persists an explicit selection without adding language parameters to a bare route', () => {
    const { locale, store, historyCalls } = createHarness({ pathname: '/app.html', hash: '#today' });
    locale.setLanguage('fr');
    expect(locale.resolve()).toEqual({ lang: 'fr', source: 'storage' });
    expect(store).toEqual({ 'habla.lang': 'fr', selectedLanguage: 'fr' });
    expect(historyCalls).toEqual([]);
  });

  it('never treats target language as a display-language selection', () => {
    const { locale, store } = createHarness({
      search: '?entry=onboarding&target=de', hash: '#onboarding?target=ko',
      storage: { 'habla.lang': 'es' },
    });
    expect(locale.init()).toEqual({ lang: 'es', source: 'storage' });
    expect(store).toEqual({ 'habla.lang': 'es' });
  });

  it('carries a legacy onboarding display locale through later SPA routes without persisting it', () => {
    const { locale, store, location } = createHarness({
      pathname: '/app.html', search: '?utm_source=google',
      hash: '#onboarding?target=ko&lang=fr&practice=ko-restaurant-v1',
      storage: { 'habla.lang': 'es', selectedLanguage: 'es' },
    });
    expect(locale.init()).toEqual({ lang: 'fr', source: 'url' });
    expect(location.search).toBe('?utm_source=google&lang=fr');
    expect(location.hash).toBe('#onboarding?target=ko&practice=ko-restaurant-v1');
    location.hash = '#talk?mode=text&promptId=public-ko-restaurant-v1';
    const reloaded = createHarness({ ...location, storage: store });
    expect(reloaded.locale.init()).toEqual({ lang: 'fr', source: 'url' });
    expect(store).toEqual({ 'habla.lang': 'es', selectedLanguage: 'es' });
  });

  it.each(['talk', 'chat', 'voice2'])('preserves %s hash learning target when choosing a display language', route => {
    const hash = `#${route}?lang=en&nativeLanguage=es&practice=example`;
    const { locale, store, location } = createHarness({
      pathname: '/app.html', hash,
      storage: { 'habla.lang': 'es', selectedLanguage: 'es' },
    });
    expect(locale.init()).toEqual({ lang: 'es', source: 'storage' });
    expect(location.hash).toBe(hash);
    locale.setLanguage('fr');
    expect(location.search).toBe('?lang=fr');
    expect(location.hash).toBe(hash);
    expect(locale.resolve()).toEqual({ lang: 'fr', source: 'url' });
    const reloaded = createHarness({ ...location, storage: store });
    expect(reloaded.locale.init().lang).toBe('fr');
    expect(reloaded.location.hash).toBe(hash);
  });

  it('ignores invalid URL languages and keeps existing legacy preference migration', () => {
    const { locale, store } = createHarness({ search: '?lang=not-a-language', storage: { selectedLanguage: 'en' } });
    expect(locale.init()).toEqual({ lang: 'en', source: 'legacy-storage' });
    expect(store).toEqual({ 'habla.lang': 'en', selectedLanguage: 'en' });
  });

  it('does not throw when storage or history are unavailable', () => {
    const { locale, attrs, store } = createHarness({ search: '?lang=de', storageDenied: true, historyDenied: true });
    expect(locale.init()).toEqual({ lang: 'de', source: 'url' });
    expect(() => locale.setLanguage('en')).not.toThrow();
    expect(attrs.lang).toBe('en');
    expect(store).toEqual({});
  });

  it('migrates legacy selectedLanguage when canonical storage is missing', () => {
    const { locale, store } = createHarness({
      storage: { selectedLanguage: 'tr' },
      languages: ['fr-FR'],
    });

    expect(locale.resolve()).toEqual({ lang: 'tr', source: 'legacy-storage' });
    expect(store['habla.lang']).toBe('tr');
    expect(store.selectedLanguage).toBe('tr');
  });

  it('uses full navigator.languages without persisting browser-derived choices', () => {
    const { locale, store } = createHarness({
      languages: ['xx-YY', 'de-DE', 'fr-FR'],
      language: 'en-US',
    });

    expect(locale.resolve()).toEqual({ lang: 'de', source: 'navigator' });
    expect(store['habla.lang']).toBeUndefined();
    expect(store.selectedLanguage).toBeUndefined();
  });

  it('falls back to navigator.language, document language, then Spanish', () => {
    expect(createHarness({ language: 'id-ID' }).locale.resolve()).toEqual({ lang: 'id', source: 'navigator' });
    expect(createHarness({ docLang: 'ru', dataLang: '' }).locale.resolve()).toEqual({ lang: 'ru', source: 'document' });
    expect(createHarness({ docLang: 'xx', dataLang: '' }).locale.resolve()).toEqual({ lang: 'es', source: 'default' });
  });

  it('applies Arabic RTL metadata', () => {
    const { locale, attrs } = createHarness();

    locale.setLanguage('ar');

    expect(attrs.lang).toBe('ar');
    expect(attrs['data-lang']).toBe('ar');
    expect(attrs.dir).toBe('rtl');
  });
});

function sourceFunction(path, name) {
  const source = readFileSync(path, 'utf8');
  const match = source.match(new RegExp(`^function ${name}\\([^]*?^}`, 'm'));
  if (!match) throw new Error(`Missing real function ${name}`);
  return match[0];
}

describe('locale auth navigation contract', () => {
  const authenticatedDestination = sourceFunction('script.js', 'authenticatedDestination');
  const signedOutLandingUrl = sourceFunction('app/boot.js', 'signedOutLandingUrl');
  const destination = (intent, language, pending = null) => vm.runInNewContext(authenticatedDestination + '\nauthenticatedDestination()', {
    safeAcquisitionIntent: () => intent,
    window: { HablaLocale: { resolveLanguage: () => language } },
    publicPracticeIntentApi: pending ? { getPendingPublicPracticeIntent: () => pending } : null,
    URLSearchParams,
  });
  const signedOut = (search, hash, pending = null) => vm.runInNewContext(signedOutLandingUrl + '\nsignedOutLandingUrl()', {
    location: { search, hash },
    _publicPracticeModule: pending ? { getPendingPublicPracticeIntent: () => pending } : null,
    window: { __habla: { config: { accessPolicy: { supportedLanguages: ['en', 'es', 'fr', 'ko'] } } } },
    URLSearchParams,
  });

  it('keeps reading locale in search and learning intent in the onboarding hash', () => {
    expect(destination({ target: 'ko', lang: 'fr', practice: 'ko-restaurant-v1' }, 'fr'))
      .toBe('/app.html?lang=fr#onboarding?target=ko&practice=ko-restaurant-v1');
    expect(destination({ target: 'ko', lang: 'ko' }, 'en', { id: 'ko-restaurant-v1' }))
      .toBe('/app.html?lang=en#onboarding?target=ko&practice=ko-restaurant-v1');
  });

  it('keeps a normal localized sign-in navigation in the selected display language', () => {
    expect(destination(null, 'fr')).toBe('/app.html?lang=fr#today');
  });

  it('preserves legacy onboarding reading locale in signed-out handoff without a practice marker', () => {
    expect(signedOut('', '#onboarding?target=ko&lang=fr'))
      .toBe('/index.html?entry=onboarding&target=ko&lang=fr#signup');
    expect(signedOut('?lang=en', '#onboarding?target=ko&lang=fr'))
      .toBe('/index.html?entry=onboarding&target=ko&lang=en#signup');
  });

  it('preserves display query for ordinary signin but does not infer it from a practice target', () => {
    expect(signedOut('?lang=fr', '#talk?lang=en&nativeLanguage=es')).toBe('/index.html?lang=fr#signin');
    expect(signedOut('', '#talk?lang=en&nativeLanguage=es')).toBe('/index.html#signin');
    expect(signedOut('', '#today?lang=nl')).toBe('/index.html?lang=nl#signin');
  });
});
