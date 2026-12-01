// Bounded adapter for the small set of Web Awesome primitives HablaYa uses.
//
// Keep vendor imports and overlay lifecycle details in this module. Views own
// their content and business actions, but they should not reach into a Web
// Awesome shadow root or register vendor-specific document listeners.

import { bindNativeOverlay } from './nativeOverlay.js';
import { measureInteraction } from './vitals.js';

export function prepareUiPrimitives(names) {
  void loadUiPrimitives(names).catch(() => {});
}

const PRIMITIVES = Object.freeze({
  drawer: {
    tagName: 'wa-drawer',
    load: () => import('../../node_modules/@awesome.me/webawesome/dist/components/drawer/drawer.js'),
  },
  dialog: {
    tagName: 'wa-dialog',
    load: () => import('../../node_modules/@awesome.me/webawesome/dist/components/dialog/dialog.js'),
  },
  dropdown: {
    tagName: 'wa-dropdown',
    load: () => import('../../node_modules/@awesome.me/webawesome/dist/components/dropdown/dropdown.js'),
  },
});

const pendingLoads = new Map();
const pendingTranslations = new Map();
let pendingSourceTheme = null;

const TRANSLATIONS = Object.freeze({
  ar: () => import('../../node_modules/@awesome.me/webawesome/dist/translations/ar.js'),
  de: () => import('../../node_modules/@awesome.me/webawesome/dist/translations/de.js'),
  en: () => import('../../node_modules/@awesome.me/webawesome/dist/translations/en.js'),
  es: () => import('../../node_modules/@awesome.me/webawesome/dist/translations/es.js'),
  fr: () => import('../../node_modules/@awesome.me/webawesome/dist/translations/fr.js'),
  hi: () => import('../../node_modules/@awesome.me/webawesome/dist/translations/hi.js'),
  id: () => import('../../node_modules/@awesome.me/webawesome/dist/translations/id.js'),
  it: () => import('../../node_modules/@awesome.me/webawesome/dist/translations/it.js'),
  ja: () => import('../../node_modules/@awesome.me/webawesome/dist/translations/ja.js'),
  ko: () => import('./uiLocaleKo.js'),
  nl: () => import('../../node_modules/@awesome.me/webawesome/dist/translations/nl.js'),
  pl: () => import('../../node_modules/@awesome.me/webawesome/dist/translations/pl.js'),
  pt: () => import('../../node_modules/@awesome.me/webawesome/dist/translations/pt.js'),
  ru: () => import('../../node_modules/@awesome.me/webawesome/dist/translations/ru.js'),
  tr: () => import('../../node_modules/@awesome.me/webawesome/dist/translations/tr.js'),
  'zh-cn': () => import('../../node_modules/@awesome.me/webawesome/dist/translations/zh-cn.js'),
  'zh-tw': () => import('../../node_modules/@awesome.me/webawesome/dist/translations/zh-tw.js'),
});

function documentLanguage(doc = globalThis.document) {
  return String(doc?.documentElement?.getAttribute?.('lang') || doc?.documentElement?.lang || 'en')
    .trim()
    .toLowerCase()
    .replaceAll('_', '-');
}

function translationLocale(lang) {
  const normalized = String(lang || '').toLowerCase();
  if (normalized === 'zh' || normalized.startsWith('zh-cn') || normalized.startsWith('zh-hans')) return 'zh-cn';
  if (normalized.startsWith('zh-tw') || normalized.startsWith('zh-hant')) return 'zh-tw';
  const base = normalized.split('-')[0];
  return TRANSLATIONS[normalized] ? normalized : (TRANSLATIONS[base] ? base : 'en');
}

async function loadDocumentTranslation(doc = globalThis.document) {
  if (!doc?.documentElement || !globalThis.customElements) return null;
  const locale = translationLocale(documentLanguage(doc));
  let pending = pendingTranslations.get(locale);
  if (!pending) {
    pending = TRANSLATIONS[locale]().catch((error) => {
      pendingTranslations.delete(locale);
      throw error;
    });
    pendingTranslations.set(locale, pending);
  }
  await pending;
  return locale;
}

function hasBundledAppTheme(doc) {
  return [...(doc?.querySelectorAll?.('link[rel="stylesheet"]') || [])].some((link) => {
    if (link.dataset?.hablayaWebawesomeTheme === 'bundled') return true;
    try {
      return /\/assets\/app-[a-f0-9]{8,}\.css$/i.test(new URL(link.href, doc.baseURI).pathname);
    } catch {
      return false;
    }
  });
}

function ensureSourceTheme(doc = globalThis.document) {
  if (!doc?.head || hasBundledAppTheme(doc)) return Promise.resolve();
  if (pendingSourceTheme) return pendingSourceTheme;

  let link = doc.querySelector?.('link[data-hablaya-webawesome-theme="source"]');
  if (!link) {
    link = doc.createElement('link');
    link.rel = 'stylesheet';
    link.href = '/node_modules/@awesome.me/webawesome/dist/styles/themes/default.css';
    link.dataset.hablayaWebawesomeTheme = 'source';
    doc.head.appendChild(link);
  }
  if (link.sheet) return Promise.resolve();

  pendingSourceTheme = new Promise((resolve, reject) => {
    link.addEventListener('load', resolve, { once: true });
    link.addEventListener('error', () => {
      pendingSourceTheme = null;
      reject(new Error('Web Awesome source theme failed to load.'));
    }, { once: true });
  });
  return pendingSourceTheme;
}

function normalizePrimitiveName(name) {
  return String(name || '').trim().toLowerCase().replace(/^wa-/, '');
}

/**
 * Loads only the requested custom elements and waits for their definitions.
 * Global Web Awesome CSS is intentionally owned by the app build, not JS.
 *
 * @param {Array<'drawer'|'dialog'|'dropdown'|`wa-${string}`>} names
 * @returns {Promise<Record<string, CustomElementConstructor | null>>}
 */
export async function loadUiPrimitives(names = []) {
  const registry = globalThis.customElements;
  if (!registry) {
    throw new Error('UI primitives require a browser CustomElementRegistry.');
  }

  const requested = [...new Set((Array.isArray(names) ? names : [names])
    .map(normalizePrimitiveName)
    .filter(Boolean))];

  for (const name of requested) {
    if (!PRIMITIVES[name]) throw new RangeError(`Unknown UI primitive: ${name}`);
  }

  const supportLoads = [ensureSourceTheme(), loadDocumentTranslation()];
  await Promise.all([...requested.map(async (name) => {
    const primitive = PRIMITIVES[name];
    if (registry.get(primitive.tagName)) return;

    let pending = pendingLoads.get(name);
    if (!pending) {
      pending = primitive.load()
        .then(async () => {
          await registry.whenDefined(primitive.tagName);
        })
        .catch((error) => {
          pendingLoads.delete(name);
          throw error;
        });
      pendingLoads.set(name, pending);
    }
    await pending;
  }), ...supportLoads]);

  return Object.fromEntries(requested.map((name) => [name, registry.get(PRIMITIVES[name].tagName) || null]));
}

function resolveElements(value, scope = globalThis.document) {
  const resolved = typeof value === 'function' ? value() : value;
  if (!resolved) return [];
  if (typeof resolved === 'string') return [...(scope?.querySelectorAll?.(resolved) || [])];
  if (typeof resolved.focus === 'function' || typeof resolved.setAttribute === 'function') return [resolved];
  if (typeof resolved[Symbol.iterator] === 'function') return [...resolved].filter(Boolean);
  return [];
}

function resolveInitialFocus(value, element) {
  const resolved = typeof value === 'function' ? value(element) : value;
  if (typeof resolved === 'string') return element.querySelector?.(resolved) || null;
  return resolved && typeof resolved.focus === 'function' ? resolved : null;
}

function setExpanded(elements, expanded) {
  for (const item of elements) item?.setAttribute?.('aria-expanded', String(expanded));
}

function focusElement(element) {
  if (!element || typeof element.focus !== 'function' || element.isConnected === false) return;
  try {
    element.focus({ preventScroll: true });
  } catch {
    element.focus();
  }
}

function dispatchOverlayEvent(element, type, detail) {
  if (typeof element?.dispatchEvent !== 'function') return;
  let event;
  if (typeof globalThis.CustomEvent === 'function') {
    event = new CustomEvent(type, { bubbles: true, composed: true, detail });
  } else {
    event = new Event(type, { bubbles: true });
    Object.defineProperty(event, 'detail', { configurable: true, value: detail });
  }
  element.dispatchEvent(event);
}

function syncLocale(element) {
  const doc = element?.ownerDocument || globalThis.document;
  const documentElement = doc?.documentElement;
  if (!documentElement) return;
  const documentLang = documentElement.getAttribute?.('lang') || documentElement.lang || 'en';
  const lang = translationLocale(documentLang);
  const dir = documentElement.getAttribute?.('dir') || documentElement.dir || 'ltr';
  element.setAttribute?.('lang', lang);
  element.setAttribute?.('dir', dir === 'rtl' ? 'rtl' : 'ltr');
  loadDocumentTranslation(doc).catch(() => {});
}

/**
 * Owns controlled open state, focus, locale, and teardown for a wa-* overlay.
 *
 * `trigger` and `initialFocus` may be elements, selectors, or resolver
 * functions. `canClose` is optional and can prevent a destructive dismissal.
 *
 * @param {{
 *   element: HTMLElement,
 *   trigger?: HTMLElement|string|Iterable<HTMLElement>|(() => HTMLElement|Iterable<HTMLElement>|null),
 *   initialFocus?: HTMLElement|string|((element: HTMLElement) => HTMLElement|null),
 *   onClose?: (detail: { reason: string, source: Element|null }) => void,
 *   canClose?: (detail: { reason: string, source: Element|null }) => boolean,
 * }} options
 */
export function bindOverlay({ element, trigger = null, initialFocus = null, onClose = null, canClose = null } = {}) {
  if (!element || typeof element.addEventListener !== 'function') {
    throw new TypeError('bindOverlay requires an overlay element.');
  }
  if (element.localName?.startsWith('wa-') && !globalThis.customElements?.get(element.localName)) {
    const options = { element, trigger, initialFocus, onClose, canClose };
    return bindNativeOverlay(options, () => bindOverlay(options));
  }

  let destroyed = false;
  let activeTrigger = null;
  let pendingReason = 'dismiss';
  let pendingSource = null;
  let shouldRestoreFocus = true;
  let autofocusTarget = null;
  let autofocusWasPresent = false;
  let openState = Boolean(element.open || element.hasAttribute?.('open'));

  const getTriggers = () => resolveElements(trigger, element.ownerDocument || globalThis.document);

  function setState(open) {
    openState = Boolean(open);
    element.dataset.overlayState = openState ? 'open' : 'closed';
    setExpanded(getTriggers(), openState);
    if (activeTrigger && !getTriggers().includes(activeTrigger)) {
      activeTrigger.setAttribute?.('aria-expanded', String(openState));
    }
  }

  function clearAutofocus() {
    if (autofocusTarget && !autofocusWasPresent) autofocusTarget.removeAttribute?.('autofocus');
    autofocusTarget = null;
    autofocusWasPresent = false;
  }

  function prepareInitialFocus() {
    clearAutofocus();
    autofocusTarget = resolveInitialFocus(initialFocus, element);
    if (!autofocusTarget) return;
    autofocusWasPresent = Boolean(autofocusTarget.hasAttribute?.('autofocus'));
    if (!autofocusWasPresent) autofocusTarget.setAttribute?.('autofocus', '');
  }

  function sourceFrom(event) {
    const source = event?.detail?.source;
    return source && typeof source === 'object' ? source : null;
  }

  function onShow() {
    if (destroyed) return;
    if (!activeTrigger) {
      activeTrigger = getTriggers().find((item) => item === element.ownerDocument?.activeElement)
        || getTriggers()[0]
        || null;
    }
    setState(true);
    dispatchOverlayEvent(element, 'hablaya:overlay-open', { trigger: activeTrigger });
  }

  function onAfterShow() {
    if (destroyed) return;
    focusElement(autofocusTarget || resolveInitialFocus(initialFocus, element));
  }

  function onHide(event) {
    if (destroyed) return;
    pendingSource = sourceFrom(event);
    const detail = { reason: pendingReason, source: pendingSource };
    if (typeof canClose === 'function' && canClose(detail) === false) {
      event.preventDefault?.();
      setState(true);
      return;
    }
    setState(false);
  }

  function onAfterHide(event) {
    if (destroyed) return;
    const detail = { reason: pendingReason, source: sourceFrom(event) || pendingSource };
    const returnTarget = activeTrigger;
    const preserveTarget = !shouldRestoreFocus
      ? element.ownerDocument?.activeElement
      : null;
    activeTrigger = null;
    clearAutofocus();
    if (shouldRestoreFocus) focusElement(returnTarget);
    else if (
      preserveTarget
      && preserveTarget !== element.ownerDocument?.body
      && !element.contains?.(preserveTarget)
    ) {
      // Drawer/dialog restore their original trigger in a zero-delay vendor
      // callback. Queue after that callback so opening a second overlay does
      // not lose its initial focus to the first overlay's trigger.
      const schedule = element.ownerDocument?.defaultView?.setTimeout?.bind(element.ownerDocument.defaultView)
        || globalThis.setTimeout;
      schedule?.(() => focusElement(preserveTarget), 0);
    }
    shouldRestoreFocus = true;
    pendingReason = 'dismiss';
    pendingSource = null;
    onClose?.(detail);
    dispatchOverlayEvent(element, 'hablaya:overlay-close', detail);
  }

  element.addEventListener('wa-show', onShow);
  element.addEventListener('wa-after-show', onAfterShow);
  element.addEventListener('wa-hide', onHide);
  element.addEventListener('wa-after-hide', onAfterHide);

  syncLocale(element);
  setState(openState);

  const docRoot = element.ownerDocument?.documentElement;
  const LocaleObserver = element.ownerDocument?.defaultView?.MutationObserver || globalThis.MutationObserver;
  const localeObserver = docRoot && typeof LocaleObserver === 'function'
    ? new LocaleObserver(() => syncLocale(element))
    : null;
  localeObserver?.observe(docRoot, { attributes: true, attributeFilter: ['lang', 'dir'] });

  const controller = {
    get isOpen() {
      return openState;
    },
    open(triggerOverride = null) {
      if (destroyed) return;
      const finish = measureInteraction('overlay_open');
      syncLocale(element);
      const candidates = resolveElements(triggerOverride, element.ownerDocument || globalThis.document);
      activeTrigger = candidates[0]
        || getTriggers().find((item) => item === element.ownerDocument?.activeElement)
        || getTriggers()[0]
        || null;
      pendingReason = 'dismiss';
      pendingSource = null;
      shouldRestoreFocus = true;
      prepareInitialFocus();
      setState(true);
      element.open = true;
      finish();
    },
    close({ reason = 'programmatic', restoreFocus = true } = {}) {
      if (destroyed) return;
      pendingReason = reason;
      shouldRestoreFocus = restoreFocus;
      setState(false);
      element.open = false;
    },
    toggle(triggerOverride = null) {
      if (openState) controller.close({ reason: 'toggle' });
      else controller.open(triggerOverride);
    },
    cleanup({ restoreFocus = false } = {}) {
      if (destroyed) return;
      destroyed = true;
      localeObserver?.disconnect();
      element.removeEventListener('wa-show', onShow);
      element.removeEventListener('wa-after-show', onAfterShow);
      element.removeEventListener('wa-hide', onHide);
      element.removeEventListener('wa-after-hide', onAfterHide);
      setExpanded(getTriggers(), false);
      element.dataset.overlayState = 'closed';
      clearAutofocus();
      if (restoreFocus) focusElement(activeTrigger);
      activeTrigger = null;
      element.open = false;
    },
  };

  return controller;
}
