(function () {
  window.dataLayer = window.dataLayer || [];
  window.gtag = window.gtag || function gtag() { window.dataLayer.push(arguments); };
  window.gtag('js', new Date());
  window.gtag('config', 'G-F084C7YSJJ');

  var ACQUISITION_KEY = 'habla.acquisition.v1';
  var ENTRY_SOURCE_KEY = 'habla.entrySource';
  var ACQUISITION_TTL_MS = 30 * 60 * 1000;
  var UTM_KEYS = ['utm_source', 'utm_medium', 'utm_campaign', 'utm_content', 'utm_term'];
  var seoGaLoadScheduled = false;

  function cleanValue(value, maxLength) {
    return String(value || '').replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, maxLength || 120);
  }

  function safeCampaignValue(value) {
    if (typeof value !== 'string' && typeof value !== 'number') return '';
    var candidate = String(value).trim();
    if (!candidate || candidate.length > 64) return '';
    if (/[\u0000-\u001f\u007f@/?#&=\\:{}<>\[\]|"';,%]/.test(candidate)) return '';
    if (!/^[A-Za-z0-9]+(?:[ ._-][A-Za-z0-9]+)*$/.test(candidate)) return '';
    if (/^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(candidate)) return '';
    if (/^\d{12,}$/.test(candidate) || /^[0-9a-f]{20,}$/i.test(candidate)) return '';
    if (/^(?:sk|pk|api|token|secret|auth|session)[_-][A-Za-z0-9_-]{8,}$/i.test(candidate)) return '';
    if (/^[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}$/.test(candidate)) return '';
    var suspicious = candidate.split(/[ ._-]/).some(function (chunk) {
      return chunk.length >= 20 && /[A-Za-z]/.test(chunk) && /\d/.test(chunk)
        && ((/[a-z]/.test(chunk) && /[A-Z]/.test(chunk)) || new Set(chunk.toLowerCase()).size >= 14);
    });
    return suspicious ? '' : candidate;
  }

  function analyticsNetworkDenied() {
    var nav = window.navigator || {};
    var denied = nav.globalPrivacyControl === true || nav.doNotTrack === '1';
    if (denied) { window.HablaAcquisition?.clearPendingSignup(); window.HablaAcquisition?.clearAiOutbound(); }
    return denied;
  }

  function deviceCategory() {
    var nav = window.navigator || {};
    var ua = String(nav.userAgent || '').toLowerCase();
    var width = Math.max(Number(window.innerWidth) || 0, Number(window.screen && window.screen.width) || 0);
    if (/ipad|tablet/.test(ua) || (/android/.test(ua) && !/mobile/.test(ua))) return 'tablet';
    if (nav.userAgentData && nav.userAgentData.mobile === true) return 'mobile';
    if (/iphone|ipod|mobile/.test(ua)) return 'mobile';
    if (width > 0 && width < 768) return 'mobile';
    if (width > 0 && width < 1024) return 'tablet';
    return 'desktop';
  }

  function scheduleSeoGaLoader() {
    if (seoGaLoadScheduled || analyticsNetworkDenied()) return;
    seoGaLoadScheduled = true;
    var started = false;
    var timer = null;
    var start = function () {
      if (started || analyticsNetworkDenied()) return;
      started = true;
      if (timer) window.clearTimeout(timer);
      if (document.getElementById('habla-gtag-js')) return;
      var script = document.createElement('script');
      script.id = 'habla-gtag-js';
      script.async = true;
      script.src = 'https://www.googletagmanager.com/gtag/js?id=G-F084C7YSJJ';
      document.head.appendChild(script);
    };
    timer = window.setTimeout(start, 1000);
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start, { once: true });
    else Promise.resolve().then(start);
  }

  function safeLanguage(value) {
    var normalized = cleanValue(value, 20).replace(/_/g, '-').toLowerCase();
    return /^[a-z]{2,3}(?:-[a-z0-9]{2,8})?$/.test(normalized) ? normalized : '';
  }

  function onboardingTarget(url) {
    return window.HablaAcquisition?.parseEntry(url, window.location.href)?.target || '';
  }

  function contentMeta(path, documentLanguage) {
    var parts = String(path || '/').split('/').filter(Boolean);
    var lang = safeLanguage(documentLanguage);
    if (parts[0] === 'blog') {
      var blogLang = safeLanguage(parts[1]);
      return {
        content_type: parts[2] ? 'blog_article' : (blogLang ? 'blog_hub' : 'blog_index'),
        content_slug: cleanValue(parts[2] || '', 100),
        content_locale: blogLang || lang,
        target_language: blogLang,
      };
    }
    if (parts[0] === 'learn') {
      var learnLang = safeLanguage(parts[1]);
      return {
        content_type: 'learn_hub',
        content_slug: '',
        content_locale: lang,
        target_language: learnLang,
      };
    }
    return {
      content_type: parts.length ? 'public_page' : 'landing',
      content_slug: cleanValue(parts[0] || 'home', 100),
      content_locale: lang,
      target_language: '',
    };
  }

  function referrerHost() {
    try {
      return cleanValue(new URL(document.referrer || '').hostname.replace(/^www\./, '').toLowerCase(), 100);
    } catch (_) {
      return '';
    }
  }

  function acquisitionChannel(context) {
    return window.HablaAcquisition?.channelFromContext(context) || { source: '(not set)', medium: '(not set)' };
  }

  function acquisitionEventMeta(context) {
    var meta = {
      landing_path: context.landing_path || '/',
      content_type: context.content_type || '',
      content_slug: context.content_slug || '',
      content_locale: context.content_locale || '',
      target_language: context.target_language || '',
      referrer_host: context.referrer_host || '',
      source: context.source || '',
      medium: context.medium || '',
      device_category: context.device_category || deviceCategory(),
      classification_version: context.classification_version || '',
      original_source: context.original_source || '',
      original_medium: context.original_medium || '',
      ai_assistance: context.ai_assistance || '',
      ai_provider: context.ai_provider || '',
    };
    UTM_KEYS.forEach(function (key) {
      if (context[key]) meta[key] = context[key];
    });
    return meta;
  }

  function readAcquisitionContext(now) {
    try {
      var parsed = JSON.parse(window.sessionStorage.getItem(ACQUISITION_KEY) || 'null');
      if (!parsed || typeof parsed !== 'object' || Number(parsed.expires_at || 0) <= now) {
        window.sessionStorage.removeItem(ACQUISITION_KEY);
        return null;
      }
      if (parsed.entry_sent === true && typeof parsed.ga_entry_sent !== 'boolean') parsed.ga_entry_sent = true;
      delete parsed.entry_sent;
      parsed.ga_entry_sent = parsed.ga_entry_sent === true;
      parsed.first_party_entry_sent = parsed.first_party_entry_sent === true;
      return parsed;
    } catch (_) {
      return null;
    }
  }

  function writeAcquisitionContext(context) {
    try { window.sessionStorage.setItem(ACQUISITION_KEY, JSON.stringify(context)); } catch (_) {}
  }

  function captureAcquisitionContext() {
    var now = Date.now();
    var existing = readAcquisitionContext(now);
    if (existing) {
      UTM_KEYS.forEach(function (key) {
        var value = safeCampaignValue(existing[key]);
        if (value) existing[key] = value;
        else delete existing[key];
      });
      var existingChannel = acquisitionChannel(existing);
      if (!existing.original_source) existing.original_source = existing.source || '';
      if (!existing.original_medium) existing.original_medium = existing.medium || '';
      Object.assign(existing, existingChannel, window.HablaAcquisition?.aiAssistance(referrerHost()));
      if (!['mobile', 'tablet', 'desktop'].includes(existing.device_category)) existing.device_category = deviceCategory();
      existing.expires_at = now + ACQUISITION_TTL_MS;
      writeAcquisitionContext(existing);
      return existing;
    }

    var url;
    try { url = new URL(window.location.href); } catch (_) { url = new URL('/', window.location.origin); }
    var page = contentMeta(url.pathname, document.documentElement.getAttribute('lang'));
    var context = {
      landing_path: cleanValue(url.pathname || '/', 160) || '/',
      content_type: page.content_type,
      content_slug: page.content_slug,
      content_locale: page.content_locale,
      target_language: onboardingTarget(url) || page.target_language,
      referrer_host: referrerHost(),
      device_category: deviceCategory(),
      started_at: now,
      expires_at: now + ACQUISITION_TTL_MS,
      ga_entry_sent: false,
      first_party_entry_sent: false,
    };
    UTM_KEYS.forEach(function (key) {
      var value = safeCampaignValue(url.searchParams.get(key));
      if (value) context[key] = value;
    });
    var channel = acquisitionChannel(context);
    context.original_source = context.utm_source || context.referrer_host || '(direct)';
    context.original_medium = context.utm_medium || channel.medium;
    Object.assign(context, channel, window.HablaAcquisition?.aiAssistance(context.referrer_host));
    writeAcquisitionContext(context);
    return context;
  }

  function emitAcquisitionEntry() {
    var context = captureAcquisitionContext();
    if (!context || context.ga_entry_sent || analyticsNetworkDenied() || typeof window.gtag !== 'function') return;
    context.ga_entry_sent = true;
    writeAcquisitionContext(context);
    window.gtag('event', 'acquisition_entry', acquisitionEventMeta(context));
  }

  var themeIcons = {
    moon: '<svg class="blog-theme-svg" viewBox="0 0 28 28" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><path d="M21 15.5A7.5 7.5 0 0 1 12.5 7a7.3 7.3 0 0 0 1 14.5 7.4 7.4 0 0 0 7.5-6Z"/></svg>',
    sun: '<svg class="blog-theme-svg" viewBox="0 0 28 28" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><circle cx="14" cy="14" r="4.5"/><path d="M14 3v3M14 22v3M3 14h3M22 14h3M5.8 5.8l2.1 2.1M20.1 20.1l2.1 2.1M22.2 5.8l-2.1 2.1M7.9 20.1l-2.1 2.1"/></svg>',
  };

  function installThemeController() {
    if (window.HablaTheme) return window.HablaTheme;
    var media = window.matchMedia ? window.matchMedia('(prefers-color-scheme: dark)') : null;
    var valid = { system: true, light: true, dark: true };
    function normalize(preference) { return valid[preference] ? preference : 'system'; }
    function readPreference() {
      try {
        var saved = localStorage.getItem('habla.themePreference');
        if (valid[saved]) return saved;
        var legacy = localStorage.getItem('habla.theme') || localStorage.getItem('theme');
        return legacy === 'light' || legacy === 'dark' ? legacy : 'system';
      } catch (_) { return 'system'; }
    }
    function resolve(preference) {
      var normalized = normalize(preference);
      return normalized === 'system' ? (media && media.matches ? 'dark' : 'light') : normalized;
    }
    function apply(preference, options) {
      var opts = options || {};
      var normalized = normalize(preference);
      var resolvedTheme = resolve(normalized);
      document.documentElement.setAttribute('data-theme-preference', normalized);
      document.documentElement.setAttribute('data-theme', resolvedTheme);
      try {
        if (opts.persistPreference !== false) localStorage.setItem('habla.themePreference', normalized);
        localStorage.setItem('habla.theme', resolvedTheme);
        localStorage.setItem('theme', resolvedTheme);
      } catch (_) {}
      var detail = { preference: normalized, resolvedTheme: resolvedTheme };
      if (opts.emit) window.dispatchEvent(new CustomEvent('habla:theme-change', { detail: detail }));
      return detail;
    }
    function cycle() {
      var current = readPreference();
      return current === 'system' ? 'light' : (current === 'light' ? 'dark' : 'system');
    }
    window.HablaTheme = { readPreference: readPreference, resolve: resolve, apply: apply, cycle: cycle };
    return window.HablaTheme;
  }

  var themeController = installThemeController();

  function storedTheme() {
    return themeController.readPreference();
  }

  function syncTheme(preference, options) {
    var state = themeController.apply(preference, options);
    var theme = state.resolvedTheme;
    var meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute('content', theme === 'dark' ? '#0f172a' : '#f8fafc');
    document.querySelectorAll('[data-blog-theme-toggle], [data-public-theme-toggle]').forEach(function (button) {
      var label = button.getAttribute('aria-label') || 'Change theme';
      button.setAttribute('title', label);
      button.setAttribute('data-theme-preference', state.preference);
    });
    document.querySelectorAll('[data-blog-theme-icon], [data-public-theme-icon]').forEach(function (icon) {
      icon.innerHTML = theme === 'dark' ? themeIcons.sun : themeIcons.moon;
    });
    return state;
  }

  function bindPublicMenus() {
    document.querySelectorAll('[data-public-menu-toggle]').forEach(function (toggle) {
      var menuId = toggle.getAttribute('aria-controls');
      var menu = menuId ? document.getElementById(menuId) : null;
      if (!menu) return;

      var openLabel = toggle.getAttribute('data-open-label') || toggle.getAttribute('aria-label') || 'Open menu';
      var closeLabel = toggle.getAttribute('data-close-label') || 'Close menu';
      function isOpen() {
        return toggle.getAttribute('aria-expanded') === 'true';
      }
      function setOpen(open, restoreFocus) {
        toggle.setAttribute('aria-expanded', String(open));
        toggle.setAttribute('aria-label', open ? closeLabel : openLabel);
        toggle.setAttribute('title', open ? closeLabel : openLabel);
        menu.setAttribute('data-open', String(open));
        if (!open && restoreFocus && typeof toggle.focus === 'function') {
          try { toggle.focus({ preventScroll: true }); } catch (_) { toggle.focus(); }
        }
      }

      setOpen(false, false);
      toggle.addEventListener('click', function () {
        setOpen(!isOpen(), false);
      });
      menu.addEventListener('click', function (event) {
        var target = event.target && event.target.closest
          ? event.target.closest('a[href], [data-blog-theme-toggle], [data-public-theme-toggle]')
          : null;
        if (!target) return;
        setOpen(false, target.matches('[data-blog-theme-toggle], [data-public-theme-toggle]'));
      });
      document.addEventListener('keydown', function (event) {
        if (event.key !== 'Escape' || !isOpen()) return;
        event.preventDefault();
        setOpen(false, true);
      });
      document.addEventListener('pointerdown', function (event) {
        if (!isOpen() || menu.contains(event.target) || toggle.contains(event.target)) return;
        setOpen(false, false);
      });

      var mobileMenuMedia = window.matchMedia ? window.matchMedia('(max-width: 640px)') : null;
      if (mobileMenuMedia) {
        var closeAtDesktop = function (event) {
          if (!event.matches) setOpen(false, false);
        };
        if (mobileMenuMedia.addEventListener) mobileMenuMedia.addEventListener('change', closeAtDesktop);
        else if (mobileMenuMedia.addListener) mobileMenuMedia.addListener(closeAtDesktop);
      }
    });
  }

  function blogCtaMeta(link) {
    var path = window.location.pathname || '/';
    var isLearn = path.indexOf('/learn/') === 0;
    var isBlogHub = /^\/blog\/[a-z]{2,3}(?:-[a-z0-9]{2,8})?\/?$/i.test(path);
    var entrySource = isLearn ? 'learn_hub' : (path === '/blog/' ? 'blog_index' : (isBlogHub ? 'blog_hub' : 'blog_article'));
    var meta = Object.assign({}, acquisitionEventMeta(captureAcquisitionContext()), {
      entry_source: entrySource,
      surface: link && link.getAttribute('data-analytics-surface') || entrySource,
      source_path: path,
      lang: document.documentElement.getAttribute('lang') || 'es',
    });
    try { meta.target_language = onboardingTarget(new URL(link.getAttribute('href'), window.location.href)) || meta.target_language; } catch (_) {}
    return meta;
  }

  function persistEntrySource(meta) {
    try {
      var payload = {
        entry_source: meta.entry_source,
        surface: meta.surface,
        source_path: meta.source_path,
        lang: meta.lang,
        landing_path: meta.landing_path,
        content_type: meta.content_type,
        content_slug: meta.content_slug,
        content_locale: meta.content_locale,
        target_language: meta.target_language,
        referrer_host: meta.referrer_host,
        source: meta.source,
        medium: meta.medium,
        device_category: meta.device_category,
        ts: Date.now(),
      };
      UTM_KEYS.forEach(function (key) { if (meta[key]) payload[key] = meta[key]; });
      window.sessionStorage.setItem(ENTRY_SOURCE_KEY, JSON.stringify(payload));
      var context = captureAcquisitionContext();
      if (meta.target_language && context) {
        context.target_language = meta.target_language;
        context.expires_at = Date.now() + ACQUISITION_TTL_MS;
        writeAcquisitionContext(context);
      }
    } catch (_) {}
  }

  function trackBlogCta(link) {
    var url;
    try {
      url = new URL(link.getAttribute('href'), window.location.href);
    } catch (_) {
      return;
    }
    if (!window.HablaAcquisition?.parseEntry(url, window.location.href)) return;
    var meta = blogCtaMeta(link);
    if (analyticsNetworkDenied()) return;
    persistEntrySource(meta);
    if (typeof window.gtag === 'function') {
      window.gtag('event', meta.entry_source === 'learn_hub' ? 'learn_hub_cta_click' : 'blog_cta_click', meta);
    }
  }

  window.__hablaBlogSyncTheme = syncTheme;
  scheduleSeoGaLoader();
  emitAcquisitionEntry();
  syncTheme(storedTheme(), { emit: false });
  var systemThemeMedia = window.matchMedia ? window.matchMedia('(prefers-color-scheme: dark)') : null;
  if (systemThemeMedia) {
    var syncSystemTheme = function () {
      if (storedTheme() === 'system') syncTheme('system', { persistPreference: false, emit: true });
    };
    if (systemThemeMedia.addEventListener) systemThemeMedia.addEventListener('change', syncSystemTheme);
    else if (systemThemeMedia.addListener) systemThemeMedia.addListener(syncSystemTheme);
  }
  document.addEventListener('DOMContentLoaded', function () {
    syncTheme(storedTheme(), { persistPreference: false, emit: false });
    bindPublicMenus();
    document.addEventListener('click', function (event) {
      var target = event.target;
      var link = target && target.closest ? target.closest('a[href]') : null;
      if (link) trackBlogCta(link);
    }, true);
    document.querySelectorAll('[data-blog-theme-toggle], [data-public-theme-toggle]').forEach(function (button) {
      button.addEventListener('click', function () {
        syncTheme(themeController.cycle(), { emit: true });
      });
    });
  });
}());
