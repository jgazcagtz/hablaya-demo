// Minimal hash router — lazy-loads view modules on demand.
//
// Route shells paint immediately; asynchronous hydration never freezes navigation.

import { renderRouterError } from './components/errorBoundary.js';
import { showToast } from './components/toast.js';
import { setViewScope, clearViewScope } from './state/conversation.js';
import { t } from '/i18n/index.js';
import { loadAssetManifest } from './lib/assetManifest.js';
import { measureInteraction } from './lib/vitals.js';

const VIEW_LOADERS = {
  // Seven top-level destinations plus the non-navigation lesson player.
  today:      () => import('./views/today.js'),
  learn:      () => import('./views/learn.js'),
  talk:       () => import('./views/talk.js'),
  practice:   () => import('./views/practice.js'),
  games:      () => import('./views/games.js'),
  vocab:      () => import('./views/vocab.js'),
  you:        () => import('./views/you.js'),
  lesson:     () => import('./views/lesson.js'),
  // Onboarding is a flow, not a tab — kept as a top-level route.
  onboarding: () => import('./views/onboarding.js'),
  // Legacy view modules retained so existing direct mounts (e.g. `talk.js`
  // delegating to `chat.js`) keep working. Old hash routes are mapped to
  // their new equivalents in REDIRECTS below — these entries exist so
  // someone hitting `#chat` directly still resolves to a real loader after
  // the redirect rewrites the hash.
  home:       () => import('./views/home.js'),
  chat:       () => import('./views/chat.js'),
  voice2:     () => import('./views/voice2.js'),
  story:      () => import('./views/story.js'),
  cafe:       () => import('./views/cafe.js'),
  leagues:    () => import('./views/leagues.js'),
  karaoke:    () => import('./views/karaoke.js'),
  mirror:     () => import('./views/mirror.js'),
  plan:       () => import('./views/plan.js'),
  progress:   () => import('./views/progress.js'),
  settings:   () => import('./views/settings.js'),
};

// Legacy → new route redirects. Triggered before render so the hash itself
// is rewritten and bookmarks/shares end up on the canonical URL. Map values
// are functions so dynamic params (scenario, mode) survive the rewrite.
const REDIRECTS = {
  home:     () => ({ name: 'today',    params: {} }),
  plan:     (p) => courseV3Enabled() ? ({ name: 'learn', params: { ...p, tab: p.tab || 'course' } }) : ({ name: 'plan', params: p }),
  learn:    (p) => courseV3Enabled() ? ({ name: 'learn', params: p }) : ({ name: 'plan', params: p }),
  chat:     (p) => {
    const { mode, chatMode, ...rest } = p;
    return {
      name: 'talk',
      params: {
        ...rest,
        mode: 'text',
        ...(chatMode || mode ? { chatMode: chatMode || mode } : {}),
      },
    };
  },
  voice2:   (p) => ({ name: 'talk',    params: { ...p, mode: 'voice' } }),
  voice:    (p) => ({ name: 'talk',    params: { ...p, mode: 'voice' } }),
  story:    (p) => ({ name: 'practice', params: { ...p, scenario: 'story' } }),
  cafe:     (p) => ({ name: 'practice', params: { ...p, scenario: 'cafe' } }),
  karaoke:  (p) => ({ name: 'practice', params: { ...p, scenario: 'karaoke' } }),
  mirror:   (p) => ({ name: 'practice', params: { ...p, scenario: 'mirror' } }),
  games:    (p) => ({ name: 'practice', params: { ...p, section: p.section || 'quick-games' } }),
  progress: () => ({ name: 'you',      params: { tab: 'progress' } }),
  leagues:  () => ({ name: 'you',      params: { tab: 'leagues' } }),
  settings: () => ({ name: 'you',      params: { tab: 'settings' } }),
};

const COURSE_V3_GATED_ROUTES = new Set(['lesson']);

function courseV3Enabled() {
  return window.__habla?.courseV3Enabled === true;
}

const _cache = {};
let _show;
let _currentView = null;
let _currentMod = null;
let _renderSeq = 0;
let _assetManifestPromise = null;
const _loadedRouteCss = new Map();
let _routeCssErrorToast = null;

function setActiveViewState(name) {
  const main = document.querySelector('.app-main');
  if (!main) return;
  main.dataset.activeView = name;
  // Talk owns a second, mode-specific state while it is mounted. Clearing it
  // for every non-Talk destination prevents a hidden text/voice subtree from
  // influencing the next route after a persistent-SPA transition.
  if (name !== 'talk') delete main.dataset.talkMode;
}

function usesProductionSplitCss() {
  return Array.from(document.querySelectorAll('link[rel="stylesheet"]')).some((link) => {
    try {
      return /\/assets\/app-[^/]+\.css$/.test(new URL(link.href, location.href).pathname);
    } catch {
      return false;
    }
  });
}

function routeCssError(code, message, cause = null) {
  const error = new Error(message);
  error.code = code;
  if (cause) error.cause = cause;
  return error;
}

function isRouteCssError(error) {
  return typeof error?.code === 'string' && error.code.startsWith('route_css_');
}

function assetManifest() {
  if (!_assetManifestPromise) {
    const request = loadAssetManifest()
      .then((manifest) => {
        if (!manifest?.routeCss || typeof manifest.routeCss !== 'object') {
          throw routeCssError('route_css_manifest_invalid', 'Asset manifest is missing route styles');
        }
        return manifest;
      })
      .catch((error) => {
        if (_assetManifestPromise === request) _assetManifestPromise = null;
        throw isRouteCssError(error)
          ? error
          : routeCssError('route_css_manifest_failed', 'Could not load the asset manifest', error);
      });
    _assetManifestPromise = request;
  }
  return _assetManifestPromise;
}

async function ensureRouteCss(name) {
  // Source-mode development loads the complete legacy stylesheet and does
  // not emit an asset manifest. Only production split CSS needs route assets.
  if (!usesProductionSplitCss()) return;
  const manifest = await assetManifest();
  // The legacy plan shares lesson-card rules with the existing lesson asset;
  // its plan-specific shell stays in the app stylesheet.
  const href = manifest?.routeCss?.[name === 'plan' ? 'lesson' : name];
  if (!href) {
    throw routeCssError('route_css_missing', `No stylesheet is registered for the ${name} route`);
  }
  if (_loadedRouteCss.has(href)) return _loadedRouteCss.get(href);
  let link;
  const promise = new Promise((resolve, reject) => {
    link = document.createElement('link');
    link.rel = 'stylesheet';
    link.href = href;
    link.dataset.routeCss = name;
    link.addEventListener('load', resolve, { once: true });
    link.addEventListener('error', () => {
      link.remove();
      if (_loadedRouteCss.get(href) === promise) _loadedRouteCss.delete(href);
      reject(routeCssError('route_css_load_failed', `Could not load styles for the ${name} route`));
    }, { once: true });
  });
  _loadedRouteCss.set(href, promise);
  document.head.appendChild(link);
  await promise;
}

function clearRouteCssFailure() {
  _routeCssErrorToast?.remove();
  _routeCssErrorToast = null;
}

function showRouteCssFailure(name, error) {
  console.error('[router] route stylesheet failed', name, error);
  clearRouteCssFailure();
  _routeCssErrorToast = showToast(t('common.errorBody') || 'Something went wrong. Please try again.', 'error', {
    duration: 0,
    actions: [{
      label: t('common.retry') || 'Retry',
      onClick: () => {
        _routeCssErrorToast = null;
        render().catch((retryError) => console.error('[router] route style retry failed', retryError));
      },
    }],
  });
}

function announceRoute(name, root) {
  const routeLabel = t(`routes.${name === 'plan' ? 'learn' : name}`) || name;
  document.title = `${routeLabel} · HablaYa!`;
  const announcer = document.querySelector('[data-route-announcer]');
  if (announcer) announcer.textContent = t('routes.announced', { route: routeLabel }) || routeLabel;
  const heading = root.querySelector('h1');
  if (heading) {
    heading.setAttribute('tabindex', '-1');
    heading.focus({ preventScroll: true });
  }
}

function refreshRouteTitle() {
  if (!_currentView) return;
  const routeLabel = t(`routes.${_currentView === 'plan' ? 'learn' : _currentView}`) || _currentView;
  document.title = `${routeLabel} · HablaYa!`;
  const announcer = document.querySelector('[data-route-announcer]');
  if (announcer) announcer.textContent = t('routes.announced', { route: routeLabel }) || routeLabel;
}

function getViewName() {
  const h = (location.hash || '#today').slice(1);
  const name = h.split('?')[0];
  return VIEW_LOADERS[name] ? name : 'today';
}

function getRawViewName() {
  const h = (location.hash || '#today').slice(1);
  return h.split('?')[0] || 'today';
}

function getViewParams() {
  const h = (location.hash || '#today').slice(1);
  const q = h.split('?')[1] || '';
  return Object.fromEntries(new URLSearchParams(q));
}

// Returns true if the hash got rewritten — the caller should bail and let
// the hashchange event re-trigger render() against the new hash. Avoids a
// double-render and keeps the URL canonical for bookmarks/shares.
function maybeRedirect() {
  const rawName = getRawViewName();

  // The structured lesson player stays gated. Learn resolves to the working
  // legacy plan when V3 is disabled, so the course entry remains useful.
  if (COURSE_V3_GATED_ROUTES.has(rawName) && !courseV3Enabled()) {
    // Explain the bounce instead of silently landing the learner on Today.
    showToast(t('routes.lessonGatedNotice') || 'Structured lessons are not available yet. You can keep practicing from Talk and Play.', 'info');
    history.replaceState(null, '', '#today');
    window.dispatchEvent(new HashChangeEvent('hashchange'));
    return true;
  }

  const name = rawName;
  const map = REDIRECTS[name];
  if (map) {
    const next = map(getViewParams());
    const qs = Object.keys(next.params).length
      ? '?' + new URLSearchParams(next.params).toString()
      : '';
    const newHash = `#${next.name}${qs}`;
    if (location.hash === newHash) return false;
    // Use replaceState so the legacy hash doesn't pollute back-button history.
    history.replaceState(null, '', newHash);
    // Manually dispatch hashchange — replaceState doesn't fire one.
    window.dispatchEvent(new HashChangeEvent('hashchange'));
    return true;
  }

  if (!VIEW_LOADERS[rawName]) {
    history.replaceState(null, '', '#today');
    window.dispatchEvent(new HashChangeEvent('hashchange'));
    return true;
  }
  return false;
}

function loadRoute(name) {
  if (!_cache[name]) {
    const pending = VIEW_LOADERS[name]().catch((error) => {
      if (_cache[name] === pending) delete _cache[name];
      throw error;
    });
    _cache[name] = pending;
  }
  return _cache[name];
}

function releaseCurrentView() {
  const previous = _currentMod;
  _currentMod = null;
  if (typeof previous?.unmount === 'function') {
    try { previous.unmount(); } catch (error) { console.error(error); }
  }
  if (_currentView) clearViewScope(_currentView);
}

async function render() {
  const seq = ++_renderSeq;
  if (maybeRedirect()) return;
  const name = getViewName();
  const params = getViewParams();
  const root = document.querySelector(`.view[data-view="${name}"]`);
  if (!root) return;
  const finishShell = measureInteraction('route_shell', { route: name, mode: params.mode });
  const finishReady = measureInteraction('route_ready', { route: name, mode: params.mode });
  const routeChanged = _currentView !== name;
  // Release resources immediately, including a still-mounting previous route.
  // No network or async mount runs inside a View Transition snapshot callback.
  releaseCurrentView();
  _currentView = name;
  setViewScope(name);
  root.replaceChildren();
  const loading = document.createElement('div');
  loading.className = 'glass route-loading';
  loading.setAttribute('role', 'status');
  loading.textContent = t('common.loading') || 'Loading...';
  root.appendChild(loading);
  root.setAttribute('aria-busy', 'true');
  setActiveViewState(name);
  _show(name);
  finishShell();
  try {
    const [nextMod] = await Promise.all([loadRoute(name), ensureRouteCss(name)]);
    if (seq !== _renderSeq) return;
    clearRouteCssFailure();
    _currentMod = nextMod;
    if (typeof nextMod.mount === 'function') await nextMod.mount(root, params);
    if (seq !== _renderSeq || _currentMod !== nextMod) return;
    root.removeAttribute('aria-busy');
    if (routeChanged) announceRoute(name, root);
    finishReady();
  } catch (error) {
    if (seq !== _renderSeq) return;
    releaseCurrentView();
    root.removeAttribute('aria-busy');
    if (isRouteCssError(error)) showRouteCssFailure(name, error);
    renderRouterError(root, { error, viewName: name });
  }
}

const prefetched = new Set();
function prefetchIntent(event) {
  const connection = navigator.connection || navigator.mozConnection || navigator.webkitConnection;
  if (connection?.saveData || /^(slow-)?2g$/.test(connection?.effectiveType || '')) return;
  const anchor = event.target?.closest?.('a[href^="#"]');
  if (!anchor) return;
  const [raw, query = ''] = anchor.getAttribute('href').slice(1).split('?');
  let name = raw;
  let params = Object.fromEntries(new URLSearchParams(query));
  if (REDIRECTS[name]) ({ name, params } = REDIRECTS[name](params));
  if (!VIEW_LOADERS[name] || (COURSE_V3_GATED_ROUTES.has(name) && !courseV3Enabled())) return;
  const key = `${name}:${params.mode || ''}`;
  if (prefetched.has(key)) return;
  prefetched.add(key);
  Promise.all([loadRoute(name), ensureRouteCss(name)])
    .then(([mod]) => mod.prefetch?.(params))
    .catch(() => prefetched.delete(key));
}

export function initRouter(showFn) {
  _show = showFn;
  window.addEventListener('hashchange', render);
  window.addEventListener('habla:language-change', refreshRouteTitle);
  document.addEventListener('pointerover', prefetchIntent, { passive: true });
  document.addEventListener('focusin', prefetchIntent);
  document.addEventListener('touchstart', prefetchIntent, { passive: true });
  // Initial render is triggered by boot.js after auth resolves.
}

export function navigate(name, params = {}) {
  if (COURSE_V3_GATED_ROUTES.has(name) && !courseV3Enabled()) {
    name = 'today';
    params = {};
  }
  const qs = Object.keys(params).length ? '?' + new URLSearchParams(params).toString() : '';
  location.hash = `#${name}${qs}`;
}
