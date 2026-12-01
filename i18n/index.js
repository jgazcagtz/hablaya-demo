// Lightweight i18n — loads JSON dictionary on demand, exposes t(key, vars),
// and re-translates DOM nodes that have data-i18n / data-i18n-attr.

// 16 languages today. Landing, blog, and dashboard-critical UI copy is covered
// across all supported languages; English remains only a defensive fallback for
// missing keys so the app never renders raw IDs.
const SUPPORTED = window.HablaLocale.SUPPORTED_LANGS;
const FALLBACK_LANG = 'en';
let _lang = window.HablaLocale.DEFAULT_LANG;
let _dict = {};
// English fallback dictionary. Loaded once when the active language isn't
// English so any keys missing from the active locale (common for the
// expansion locales: de/ja/zh/ko/ar) cascade to English instead of being
// dropped silently. The static HTML default is the third tier of fallback
// when even English doesn't have the key.
let _fallbackDict = null;
let _observer = null;

function deepGet(obj, path) {
  const parts = String(path).split('.');
  let current = obj;
  for (let index = 0; index < parts.length; index += 1) {
    if (current && Object.prototype.hasOwnProperty.call(current, parts[index])) {
      current = current[parts[index]];
      continue;
    }
    // Older locale files intentionally kept dotted leaf keys such as
    // "skill.speaking". Resolve the remaining path as a literal key so those
    // translations remain valid while newer dictionaries can use nesting.
    const remainder = parts.slice(index).join('.');
    return current && Object.prototype.hasOwnProperty.call(current, remainder)
      ? current[remainder]
      : undefined;
  }
  return current;
}

function pickLang() {
  return window.HablaLocale.resolveLanguage();
}

async function loadDict(lang) {
  // 'no-cache' = always revalidate via If-None-Match. The server sends ETags,
  // so when the file is unchanged we get a small 304 (no body). When a deploy
  // ships new strings, every visitor picks them up on their next page load
  // instead of waiting for browser cache eviction.
  const r = await fetch(`/i18n/${lang}.json`, { cache: 'no-cache' });
  if (!r.ok) throw new Error('i18n_load_failed');
  return await r.json();
}

export function t(key, vars = {}) {
  let v = deepGet(_dict, key);
  // Cascade: active dict → English fallback → undefined (caller's static
  // default). Without this, the expansion locales silently lose any key the
  // translator hasn't filled in yet because applyToDom() then leaves the HTML
  // default in place — which works for elements with hardcoded English copy
  // but not for runtime calls like t('foo') || 'literal'.
  if (typeof v !== 'string' && _fallbackDict) {
    v = deepGet(_fallbackDict, key);
  }
  if (typeof v !== 'string') return undefined;
  return v.replace(/\{(\w+)\}/g, (_, k) => (k in vars ? vars[k] : `{${k}}`));
}

export function getLang() { return _lang; }

// Lazily load the English fallback dictionary the first time we need it.
// Re-applies translations to the DOM once it lands so any element that
// rendered with a missing-key gap gets its English text filled in.
async function ensureFallbackDict() {
  if (_lang === FALLBACK_LANG || _fallbackDict) return;
  try {
    _fallbackDict = await loadDict(FALLBACK_LANG);
    applyToDom();
  } catch {
    // Network/parse failure is non-fatal — t() simply returns undefined for
    // missing keys and the static HTML default stays in place.
    _fallbackDict = null;
  }
}

export async function setLang(lang) {
  if (!SUPPORTED.includes(lang)) return;
  _lang = window.HablaLocale.setLanguage(lang);
  _dict = await loadDict(_lang);
  applyToDom();
  window.dispatchEvent(new CustomEvent('habla:language-change', { detail: { language: _lang } }));
  // Kick off (or reuse) the English fallback dictionary in the background.
  // No await — it shouldn't block the UI; t() falls through to undefined for
  // any key that hasn't loaded yet, and re-application happens once it does.
  ensureFallbackDict();
}

function applyToDom(root = document) {
  root.querySelectorAll('[data-i18n]').forEach((el) => {
    const v = t(el.dataset.i18n);
    // Skip when key is missing — leave the existing static text untouched
    // (otherwise we'd overwrite the page's HTML fallback with literal key names).
    if (typeof v === 'string') el.textContent = v;
  });
  root.querySelectorAll('[data-i18n-attr]').forEach((el) => {
    el.dataset.i18nAttr.split(';').forEach((spec) => {
      const [attr, key] = spec.split(':').map(s => s.trim());
      if (attr && key) {
        const v = t(key);
        if (typeof v === 'string') el.setAttribute(attr, v);
      }
    });
  });
  root.querySelectorAll('[data-i18n-aria]').forEach((el) => {
    const v = t(el.dataset.i18nAria);
    if (typeof v === 'string') el.setAttribute('aria-label', v);
  });
}

function startObserver() {
  if (_observer) return;
  _observer = new MutationObserver((muts) => {
    for (const m of muts) {
      m.addedNodes.forEach((n) => {
        if (n.nodeType !== 1) return;
        if (n.matches?.('[data-i18n], [data-i18n-attr], [data-i18n-aria]')
            || n.querySelector?.('[data-i18n], [data-i18n-attr], [data-i18n-aria]')) {
          applyToDom(n);
        }
      });
    }
  });
  _observer.observe(document.body, { childList: true, subtree: true });
}

export async function initI18n() {
  _lang = window.HablaLocale.init().lang || pickLang();
  try { _dict = await loadDict(_lang); } catch (e) { _dict = {}; }
  applyToDom();
  startObserver();
  ensureFallbackDict();
}

export const SUPPORTED_LANGS = SUPPORTED;
