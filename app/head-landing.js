(function () {
  window.dataLayer = window.dataLayer || [];
  window.gtag = window.gtag || function gtag() { window.dataLayer.push(arguments); };
  window.gtag('js', new Date());
  window.gtag('config', 'G-F084C7YSJJ');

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
    function syncChrome(resolvedTheme) {
      document.querySelectorAll('meta[name="theme-color"]').forEach(function (meta, index) {
        meta.setAttribute('content', resolvedTheme === 'dark' ? '#0e1714' : '#f3f1e7');
        meta.setAttribute('media', index === 0 ? 'all' : 'not all');
      });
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
      syncChrome(resolvedTheme);
      var detail = { preference: normalized, resolvedTheme: resolvedTheme };
      if (opts.emit) window.dispatchEvent(new CustomEvent('habla:theme-change', { detail: detail }));
      return detail;
    }
    function cycle() {
      var current = readPreference();
      return current === 'system' ? 'light' : (current === 'light' ? 'dark' : 'system');
    }
    var controller = { readPreference: readPreference, resolve: resolve, apply: apply, cycle: cycle };
    if (media) {
      var onSystemChange = function () {
        if (readPreference() === 'system') apply('system', { persistPreference: false, emit: true });
      };
      if (media.addEventListener) media.addEventListener('change', onSystemChange);
      else if (media.addListener) media.addListener(onSystemChange);
    }
    window.HablaTheme = controller;
    return controller;
  }

  try {
    var themeController = installThemeController();
    themeController.apply(themeController.readPreference(), { emit: false });
    document.addEventListener('DOMContentLoaded', function () {
      themeController.apply(themeController.readPreference(), { persistPreference: false, emit: false });
    }, { once: true });
  } catch (_) {}
  try {
    if (window.HablaLocale) window.HablaLocale.init();
  } catch (_) {}
}());
