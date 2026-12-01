(function (root) {
  'use strict';

  var DEFAULT_LANG = 'es';
  var STORAGE_KEY = 'habla.lang';
  var LEGACY_STORAGE_KEY = 'selectedLanguage';
  var SUPPORTED = ['es', 'en', 'pt', 'fr', 'it', 'de', 'ja', 'zh', 'ko', 'ar', 'hi', 'nl', 'pl', 'tr', 'id', 'ru'];
  var RTL = ['ar'];

  function has(list, value) {
    return list.indexOf(value) !== -1;
  }

  function normalizeRaw(value) {
    if (value == null) return '';
    var tag = String(value).trim().toLowerCase().replace(/_/g, '-');
    if (!tag) return '';
    if (has(SUPPORTED, tag)) return tag;
    var primary = tag.split('-')[0];
    return has(SUPPORTED, primary) ? primary : '';
  }

  function normalize(value, fallback) {
    var code = normalizeRaw(value);
    if (code) return code;
    code = normalizeRaw(fallback);
    return code || DEFAULT_LANG;
  }

  function safeStorage(explicitStorage) {
    if (explicitStorage) return explicitStorage;
    try { return root.localStorage || null; } catch (_) { return null; }
  }

  function readStorage(storage, key) {
    try { return storage ? storage.getItem(key) : null; } catch (_) { return null; }
  }

  function writeStorage(storage, key, value) {
    try {
      if (storage) storage.setItem(key, value);
    } catch (_) {}
  }

  function persist(lang, explicitStorage) {
    var code = normalize(lang);
    var storage = safeStorage(explicitStorage);
    writeStorage(storage, STORAGE_KEY, code);
    writeStorage(storage, LEGACY_STORAGE_KEY, code);
    return code;
  }

  function langFromSearch(search) {
    try {
      var value = new URLSearchParams(search || '').get('lang');
      return normalizeRaw(value);
    } catch (_) {
      return '';
    }
  }

  function langFromHash(hash) {
    try {
      var text = String(hash || '');
      var queryAt = text.indexOf('?');
      if (queryAt === -1) return '';
      return langFromSearch(text.slice(queryAt + 1));
    } catch (_) {
      return '';
    }
  }

  function hasDisplayHash(locationLike) {
    var loc = locationLike || root.location || {};
    if (loc.pathname !== '/app.html') return true;
    var route = String(loc.hash || '').replace(/^#/, '').split('?')[0];
    // Practice routes use hash `lang` for the learning target, not UI copy.
    return route === 'onboarding' || route === 'today';
  }

  function langFromLocation(locationLike) {
    var loc = locationLike || root.location || {};
    return langFromSearch(loc.search) || (hasDisplayHash(loc) ? langFromHash(loc.hash) : '');
  }

  function syncSelectedLanguage(lang, options) {
    var opts = options || {};
    var loc = opts.location || root.location || {};
    var history = opts.history || root.history;
    if (!history || typeof history.replaceState !== 'function') return;
    try {
      var search = new URLSearchParams(loc.search || '');
      var hash = String(loc.hash || '');
      var queryAt = hash.indexOf('?');
      var hashParams = new URLSearchParams(queryAt === -1 ? '' : hash.slice(queryAt + 1));
      var changed = false;
      // A selector is an explicit choice. Keep any navigation override aligned
      // so later resolver calls and reloads cannot restore the previous URL lang.
      if (search.has('lang')) { search.set('lang', lang); changed = true; }
      if (hashParams.has('lang')) {
        if (hasDisplayHash(loc)) hashParams.set('lang', lang);
        else search.set('lang', lang);
        changed = true;
      }
      if (!changed) return;
      var nextSearch = search.toString();
      var nextHash = queryAt === -1 ? hash : hash.slice(0, queryAt) + '?' + hashParams.toString();
      history.replaceState(history.state, '', (loc.pathname || '/') + (nextSearch ? '?' + nextSearch : '') + nextHash);
    } catch (_) {}
  }

  function preserveAppNavigationLanguage(options) {
    var opts = options || {};
    var loc = opts.location || root.location || {};
    var history = opts.history || root.history;
    if (loc.pathname !== '/app.html' || !hasDisplayHash(loc) || !history || typeof history.replaceState !== 'function') return;
    try {
      var hash = String(loc.hash || '');
      var queryAt = hash.indexOf('?');
      if (queryAt === -1) return;
      var hashParams = new URLSearchParams(hash.slice(queryAt + 1));
      var hashLang = normalizeRaw(hashParams.get('lang'));
      if (!hashLang) return;
      var search = new URLSearchParams(loc.search || '');
      // The SPA replaces hash routes during onboarding and practice. Keep the
      // incoming reading locale in URL search, separate from saved preferences.
      if (!langFromSearch(loc.search)) search.set('lang', hashLang);
      hashParams.delete('lang');
      var nextHashQuery = hashParams.toString();
      history.replaceState(history.state, '', loc.pathname + '?' + search.toString()
        + hash.slice(0, queryAt) + (nextHashQuery ? '?' + nextHashQuery : ''));
    } catch (_) {}
  }

  function langFromStorage(storage) {
    var canonical = normalizeRaw(readStorage(storage, STORAGE_KEY));
    if (canonical) return { lang: canonical, source: 'storage' };
    var legacy = normalizeRaw(readStorage(storage, LEGACY_STORAGE_KEY));
    if (legacy) return { lang: legacy, source: 'legacy-storage' };
    return null;
  }

  function langFromNavigator(navigatorLike) {
    var nav = navigatorLike || root.navigator || {};
    var candidates = [];
    if (nav.languages && typeof nav.languages.length === 'number') {
      for (var i = 0; i < nav.languages.length; i += 1) {
        candidates.push(nav.languages[i]);
      }
    }
    if (nav.language) candidates.push(nav.language);
    for (var j = 0; j < candidates.length; j += 1) {
      var code = normalizeRaw(candidates[j]);
      if (code) return code;
    }
    return '';
  }

  function langFromDocument(documentLike) {
    var doc = documentLike || root.document;
    var html = doc && doc.documentElement;
    if (!html) return '';
    return normalizeRaw(html.getAttribute('data-lang')) || normalizeRaw(html.getAttribute('lang'));
  }

  function isRtl(lang) {
    return has(RTL, normalize(lang));
  }

  function applyToDocument(lang, documentLike) {
    var code = normalize(lang);
    var doc = documentLike || root.document;
    var html = doc && doc.documentElement;
    if (!html) return code;
    html.setAttribute('lang', code);
    html.setAttribute('data-lang', code);
    html.setAttribute('dir', isRtl(code) ? 'rtl' : 'ltr');
    return code;
  }

  function resolve(options) {
    var opts = options || {};
    var storage = safeStorage(opts.storage);
    var urlLang = langFromLocation(opts.location);
    if (urlLang) {
      // Reading a localized link is a navigation override, not a request to
      // replace this device's saved display preference (including first visits).
      return { lang: urlLang, source: 'url' };
    }

    var stored = langFromStorage(storage);
    if (stored) {
      if (stored.source === 'legacy-storage' && opts.persist !== false) persist(stored.lang, storage);
      return stored;
    }

    var navLang = langFromNavigator(opts.navigator);
    if (navLang) return { lang: navLang, source: 'navigator' };

    var docLang = langFromDocument(opts.document);
    if (docLang) return { lang: docLang, source: 'document' };

    return { lang: DEFAULT_LANG, source: 'default' };
  }

  function resolveLanguage(options) {
    return resolve(options).lang;
  }

  function init(options) {
    preserveAppNavigationLanguage(options);
    var result = resolve(options);
    applyToDocument(result.lang, options && options.document);
    return result;
  }

  function setLanguage(lang, options) {
    var opts = options || {};
    var code = normalize(lang);
    if (opts.persist !== false) persist(code, opts.storage);
    syncSelectedLanguage(code, opts);
    applyToDocument(code, opts.document);
    return code;
  }

  root.HablaLocale = {
    DEFAULT_LANG: DEFAULT_LANG,
    STORAGE_KEY: STORAGE_KEY,
    LEGACY_STORAGE_KEY: LEGACY_STORAGE_KEY,
    SUPPORTED_LANGS: SUPPORTED.slice(),
    RTL_LANGS: RTL.slice(),
    normalize: normalize,
    isSupported: function (lang) { return !!normalizeRaw(lang); },
    isRtl: isRtl,
    resolve: resolve,
    resolveLanguage: resolveLanguage,
    persist: persist,
    applyToDocument: applyToDocument,
    init: init,
    setLanguage: setLanguage,
  };
}(window));
