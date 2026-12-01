// App entry point — loads config, initializes Firebase, sets up router.
import { initAuth, onAuthChanged, currentUser, isAuthResolved } from './auth.js';
import { initI18n, t } from '/i18n/index.js';
import { onAuthBroken, clearAuthBroken } from './api.js';
import { getIdToken } from './auth.js';
import { uiState } from './lib/uiState.js';
import { configureExperience, courseV3RampAssigned } from './lib/experience.js';
let measureInputFeedback = () => {};
let _publicPracticeModule = null;
async function preparePublicPracticeIntent() {
  let hasIntent = new URLSearchParams(location.search).has('practice');
  if (!hasIntent && location.pathname === '/app.html' && location.hash.startsWith('#onboarding?')) {
    hasIntent = new URLSearchParams(location.hash.slice('#onboarding?'.length)).has('practice');
  }
  try { hasIntent ||= Boolean(sessionStorage.getItem('habla.publicPracticeIntent.v1')); } catch {}
  if (!hasIntent) return;
  _publicPracticeModule = await import('./lib/publicPracticeIntent.js');
  _publicPracticeModule.captureAndStripPublicPracticeIntent(location, history);
}

let _motionModule;
let _nativeModule;
let _supporterModule;
let _routerModule;
let _uiPrimitivesModule;
let _routerReady = false;
const loadMotion = () => (_motionModule ||= import('./lib/motion.js'));
const loadNative = () => (_nativeModule ||= import('./lib/native.js'));
const loadSupporter = () => (_supporterModule ||= import('./lib/supporter.js'));
const loadRouter = () => (_routerModule ||= import('./router.js'));
const loadUiPrimitivesAdapter = () => (_uiPrimitivesModule ||= import('./lib/uiPrimitives.js'));
const haptic = (...args) => loadNative().then((mod) => mod.haptic(...args)).catch(() => {});
const showToast = (...args) => import('./components/toast.js')
  .then((mod) => mod.showToast(...args))
  .catch(() => {});

function applyAccessibilityPrefs() {
  document.documentElement.dataset.motion = uiState.getMotionPreference();
  document.documentElement.dataset.celebrations = uiState.getCelebrationsOn() ? 'on' : 'off';
  document.documentElement.dataset.haptics = uiState.getHapticsOn() ? 'on' : 'off';
  document.documentElement.dataset.soundEffects = uiState.getSoundEffectsOn() ? 'on' : 'off';
}

applyAccessibilityPrefs();
window.addEventListener('habla:accessibility-change', applyAccessibilityPrefs);

function nonCritical(err, context = 'boot') {
  if (window.__habla?.debug) console.warn(`[${context}]`, err);
}

function installGlobalErrorGuards() {
  if (window.__habla?._bootErrorGuardsInstalled) return;
  window.__habla = window.__habla || {};
  window.__habla._bootErrorGuardsInstalled = true;
  window.addEventListener('unhandledrejection', (event) => nonCritical(event.reason, 'global.unhandledrejection'));
  window.addEventListener('error', (event) => {
    if (event.error) nonCritical(event.error, 'global.error');
  });
}

function getSidenavCollapsed() {
  try { return localStorage.getItem('habla.ui.sidenav.collapsed') === '1'; }
  catch { return false; }
}

function persistSidenavCollapsed(collapsed) {
  try { localStorage.setItem('habla.ui.sidenav.collapsed', collapsed ? '1' : '0'); }
  catch {}
}

async function ensureRouter() {
  const router = await loadRouter();
  if (!_routerReady) {
    router.initRouter(showView);
    _routerReady = true;
  }
  return router;
}

// Register the PWA service worker. Best-effort — failures are silent.
async function registerSW() {
  if (!('serviceWorker' in navigator)) return;
  if (location.protocol === 'file:') return; // no SW from file://
  try {
    const hadController = Boolean(navigator.serviceWorker.controller);
    const reg = await navigator.serviceWorker.register('/sw.js', { scope: '/' });
    let refreshing = false;
    const announceUpdate = () => {
      if (!hadController) return;
      if (refreshing) return;
      refreshing = true;
      window.__habla.swUpdateAvailable = true;
      window.__habla.refreshForUpdate = () => window.location.reload();
      window.dispatchEvent(new CustomEvent('habla:sw-update'));
      showToast(t('common.updateReady') || 'A new version is ready.', 'info', {
        duration: 0,
        actions: [{ label: t('common.updateNow') || 'Refresh', onClick: () => window.location.reload() }],
      });
    };
    navigator.serviceWorker.addEventListener('controllerchange', () => {
      announceUpdate();
    });
    if (reg.waiting) reg.waiting.postMessage({ type: 'skipWaiting' });
  } catch (e) {
    console.warn('[sw] register failed', e);
  }
}

const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => Array.from(r.querySelectorAll(s));

window.__habla = window.__habla || {};

function installRenderingProfile() {
  const connection = navigator.connection || navigator.mozConnection || navigator.webkitConnection;
  if (connection?.saveData) document.documentElement.dataset.saveData = 'true';
  if (window.matchMedia?.('(pointer: coarse)').matches) document.documentElement.dataset.pointer = 'coarse';
}

installRenderingProfile();

let _i18nInitPromise = null;
async function ensureAppI18n() {
  if (!_i18nInitPromise) {
    _i18nInitPromise = initI18n().catch((err) => {
      console.warn('[boot] i18n init failed', err);
    });
  }
  return _i18nInitPromise;
}

let _swScheduled = false;
function scheduleServiceWorkerRegistration() {
  if (_swScheduled) return;
  _swScheduled = true;
  const register = () => {
    const run = () => registerSW();
    if (typeof requestIdleCallback === 'function') requestIdleCallback(run, { timeout: 2500 });
    else setTimeout(run, 1200);
  };
  if (document.readyState === 'complete') register();
  else window.addEventListener('load', register, { once: true });
}

async function loadConfig() {
  // Server sets `Cache-Control: public, max-age=300, s-maxage=3600`; the
  // browser HTTP cache + service worker SWR serve repeat loads. The config
  // doc is small and rotates infrequently.
  const r = await fetch('/api/config');
  if (!r.ok) {
    const body = await r.json().catch(() => ({}));
    const err = new Error('config_unavailable');
    err.status = r.status;
    err.body = body;
    throw err;
  }
  return await r.json();
}

// Retry-aware config-failure banner. Reuses the existing api-down-banner DOM
// (app.html:94) so we don't ship a second alert pattern. Shown when /api/config
// fails — without this the SPA was stuck on the loader spinner with no
// affordance to recover.
function showConfigFailureBanner(err) {
  const banner = document.getElementById('api-down-banner');
  const text = banner?.querySelector('.api-down-text');
  const retryBtn = banner?.querySelector('[data-action="api-down-retry"]');
  if (banner) banner.hidden = false;
  if (text) {
    const missing = Array.isArray(err?.body?.missing) ? err.body.missing.length : 0;
    if (err?.body?.error === 'config_misconfigured' && missing) {
      text.textContent = t('errors.configMissing', { n: missing })
        || `Local config is missing ${missing} public Firebase value${missing === 1 ? '' : 's'}. Add them to .env.local, then retry.`;
    } else if (err?.body?.error === 'config_misconfigured') {
      text.textContent = t('errors.configUnavailable')
        || 'Sign-in is temporarily unavailable while server configuration is being fixed.';
    } else {
      const code = err?.status ? ` (${err.status})` : '';
      text.textContent = t('errors.configLoadFailed', { code })
        || `Couldn't load app config${code}. Check your connection and retry.`;
    }
    text.removeAttribute('data-i18n');
  }
  // Hide the loader so the banner isn't fighting a spinner for attention.
  document.querySelectorAll('[data-view="loader"]').forEach((el) => { el.hidden = true; });
  if (retryBtn) {
    retryBtn.disabled = false;
    retryBtn.removeAttribute('aria-busy');
    retryBtn.textContent = t('errors.retry') || 'Retry';
  }
}

function showView(name) {
  $$('.view').forEach((v) => { v.hidden = v.dataset.view !== name; });
  if (name === 'loader' || name === 'signin') {
    const main = document.querySelector('.app-main');
    if (main) {
      main.dataset.activeView = name;
      delete main.dataset.talkMode;
    }
  }
}

function signedOutLandingUrl() {
  const rawHash = String(location.hash || '').replace(/^#/, '');
  const [route, rawQuery = ''] = rawHash.split('?');
  const pending = _publicPracticeModule?.getPendingPublicPracticeIntent();
  const hashParams = new URLSearchParams(rawQuery);
  const hashDisplayLocale = ['onboarding', 'today'].includes(route) ? hashParams.get('lang') : '';
  const displayLocale = new URLSearchParams(location.search).get('lang') || hashDisplayLocale || pending?.displayLocale;
  const displaySearch = /^[a-z]{2}$/.test(displayLocale || '') ? '?lang=' + encodeURIComponent(displayLocale) : '';
  if (route !== 'onboarding' && !pending) return '/index.html' + displaySearch + '#signin';
  const requestedTarget = String(hashParams.get('target') || '').toLowerCase();
  const supported = new Set(window.__habla?.config?.accessPolicy?.supportedLanguages || []);
  const query = new URLSearchParams({ entry: 'onboarding' });
  if (supported.has(requestedTarget)) query.set('target', requestedTarget);
  if (pending) { query.set('practice', pending.id); query.set('target', pending.targetLanguage); }
  if (/^[a-z]{2}$/.test(displayLocale || '')) query.set('lang', displayLocale);
  return `/index.html?${query.toString()}#signup`;
}

function redirectSignedOutToLanding() {
  location.replace(signedOutLandingUrl());
}

function courseV3PairId(pair = {}) {
  return `${String(pair.targetLanguage || '').trim().toLowerCase()}:${String(pair.nativeLanguage || '').trim().toLowerCase()}`;
}

function sameCourseV3Selection(config = {}, manifest = {}) {
  const configuredLanguages = [...new Set(config.targetLanguages || [])].sort();
  const manifestLanguages = [...new Set(manifest.targetLanguages || [])].sort();
  const configuredPairs = [...new Set((config.overlayPairs || []).map(courseV3PairId))].sort();
  const manifestPairs = [...new Set((manifest.overlayPairs || []).map(courseV3PairId))].sort();
  const sameTier = config.mode !== 'release'
    || String(config.releaseTier || 'published') === String(manifest.releaseTier || 'published');
  return JSON.stringify(configuredLanguages) === JSON.stringify(manifestLanguages)
    && JSON.stringify(configuredPairs) === JSON.stringify(manifestPairs)
    && sameTier;
}

async function verifiedCourseV3Availability(cfg = {}) {
  const policy = cfg?.courseV3;
  const candidate = policy?.enabled === true || policy?.configured === true;
  if (!candidate) return false;
  try {
    const response = await fetch('/course-v3/manifest.json', { cache: 'no-store' });
    if (!response.ok) return false;
    const manifest = await response.json();
    if (manifest?.enabled !== true || manifest?.mode !== policy.mode) return false;
    if (!sameCourseV3Selection(policy, manifest)) return false;
    return policy.mode === 'preview'
      || (policy.mode === 'release' && manifest.releaseReady === true);
  } catch {
    return false;
  }
}

async function applyCourseV3Availability(cfg = {}) {
  // Fail closed: config only identifies a candidate release. The build-emitted
  // manifest must independently confirm the same scoped, strict-audited slice.
  let enabled = await verifiedCourseV3Availability(cfg);
  // Staged ramp: HABLAYA_COURSE_RELEASE_ROLLOUT_PERCENT < 100 exposes V3 to a
  // deterministic uid share; 100/unset is the full release (owner decision).
  const rolloutPercent = Number(cfg?.courseV3?.rolloutPercent);
  const rampActive = enabled && Number.isFinite(rolloutPercent) && rolloutPercent < 100;
  if (rampActive) {
    enabled = courseV3RampAssigned(currentUser()?.uid, rolloutPercent);
    // Auth may not be resolved yet — re-evaluate on the first auth callback.
    window.__habla.c3RampPending = !enabled && !currentUser();
    import('./lib/bootMetrics.js').then((m) => m.trackCourseRampExposure(enabled, rolloutPercent)).catch(() => {});
  }
  const mode = enabled ? 'enabled' : 'disabled';
  document.body.dataset.courseV3 = mode;
  window.__habla = window.__habla || {};
  window.__habla.courseV3Enabled = enabled;

  $$('[data-course-v3-nav]').forEach((element) => {
    const courseLink = element.matches?.('a') ? element : element.querySelector('a[data-view="learn"], a[data-view="plan"]');
    if (courseLink && ['learn', 'plan'].includes(courseLink.dataset.view)) {
      element.hidden = false;
      courseLink.href = enabled ? '#learn' : '#plan';
      courseLink.dataset.view = enabled ? 'learn' : 'plan';
      return;
    }
    const visible = element.dataset.courseV3Nav === mode;
    element.hidden = !visible;
    if (!visible && element instanceof HTMLDetailsElement) element.open = false;
  });
}

let _userMenuOverlay = null;
let _userMenuAbort = null;
let _userMenuLoadPromise = null;
let _userMenuGeneration = 0;
let _userMenuImplementation = 'none';

function paintUserChip(user) {
  const chip = $('[data-component="user-chip"]');
  const menu = $('[data-component="user-menu"]');
  if (!chip) return;
  if (!user) {
    chip.hidden = true;
    if (menu) menu.hidden = true;
    cleanupUserMenu();
    return;
  }
  $('[data-bind="initial"]', chip).textContent = (user.displayName || user.email || '?')[0].toUpperCase();
  $('[data-bind="name"]', chip).textContent = user.displayName || user.email?.split('@')[0] || 'You';
  if (menu) menu.hidden = false;
  chip.hidden = false;
  installNativeUserMenu();
  // Optional primitive registration must never delay auth routing. The
  // synchronous controller above remains usable if this upgrade is slow or
  // fails, and is replaced in place when Web Awesome becomes available.
  void ensureUserMenu().catch((err) => nonCritical(err, 'boot.userMenu'));
}

function paintSupporterStatus(supporter = { active: false }) {
  const active = !!supporter?.active;
  $$('[data-supporter-badge], [data-supporter-chip]').forEach((el) => { el.hidden = !active; });
  $$('[data-supporter-hidden]').forEach((el) => {
    el.hidden = active;
    if (el.localName === 'wa-dropdown-item') {
      el.toggleAttribute('disabled', active);
      if (customElements.get('wa-dropdown-item')) el.disabled = active;
    }
  });
  _userMenuOverlay?.refresh?.();
  document.body.classList.toggle('has-supporter-status', active);
}

function resolveThemePreference() {
  if (window.HablaTheme) {
    const preference = window.HablaTheme.readPreference();
    return { preference, resolvedTheme: window.HablaTheme.resolve(preference) };
  }
  const storedPreference = localStorage.getItem('habla.themePreference');
  const stored = storedPreference || localStorage.getItem('habla.theme') || localStorage.getItem('theme');
  if (stored === 'dark' || stored === 'light') return { preference: stored, resolvedTheme: stored };
  const systemDark = !!window.matchMedia?.('(prefers-color-scheme: dark)').matches;
  return { preference: 'system', resolvedTheme: systemDark ? 'dark' : 'light' };
}

function syncThemeChrome({ preference, resolvedTheme }) {
  const iconClass = resolvedTheme === 'dark' ? 'fa-solid fa-sun' : 'fa-solid fa-moon';
  const label = t('a11y.changeTheme') || 'Change theme';
  $$('[data-action="theme-toggle"]').forEach((toggle) => {
    toggle.setAttribute('aria-label', label);
    toggle.setAttribute('title', label);
    toggle.setAttribute('data-theme-preference', preference);
    toggle.querySelectorAll('i').forEach((icon) => { icon.className = iconClass; });
  });
  const preferenceKey = preference === 'system'
    ? 'settings.themeSystem'
    : (preference === 'dark' ? 'settings.themeDark' : 'settings.themeLight');
  const preferenceFallback = preference === 'system' ? 'System' : (preference === 'dark' ? 'Dark' : 'Light');
  $$('[data-theme-state]').forEach((item) => {
    item.textContent = t(preferenceKey) || preferenceFallback;
  });
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.setAttribute('content', resolvedTheme === 'dark' ? '#121c1b' : '#f8f7f2');
}

function applyThemeFromStorage() {
  let state = resolveThemePreference();
  if (window.HablaTheme) {
    state = window.HablaTheme.apply(state.preference, { persistPreference: false, emit: false });
  } else {
    document.documentElement.dataset.themePreference = state.preference;
    document.documentElement.dataset.theme = state.resolvedTheme;
  }
  // AMOLED true-black opt-in. Only meaningful in dark mode; we still set
  // the attribute either way so the user's choice survives a theme flip.
  const oled = localStorage.getItem('habla.oled') === '1';
  if (oled) document.documentElement.dataset.oled = '1';
  else delete document.documentElement.dataset.oled;
  syncThemeChrome(state);
}

window.addEventListener('habla:theme-change', () => applyThemeFromStorage());

let fullscreenFallbackActive = false;

function syncSidenavToggle(collapsed = getSidenavCollapsed()) {
  const btn = document.querySelector('[data-action="sidenav-toggle"]');
  if (!btn) return;
  const label = collapsed
    ? (t('a11y.expandSidebar') || 'Expand sidebar')
    : (t('a11y.collapseSidebar') || 'Collapse sidebar');
  btn.setAttribute('aria-label', label);
  btn.setAttribute('title', label);
  btn.setAttribute('aria-pressed', String(collapsed));
  const icon = btn.querySelector('i');
  if (icon) icon.className = collapsed ? 'fa-solid fa-angles-right' : 'fa-solid fa-angles-left';
}

function applySidenavState() {
  const sidenav = document.querySelector('.app-sidenav');
  const collapsed = getSidenavCollapsed();
  if (sidenav) sidenav.classList.toggle('collapsed', collapsed);
  document.body.classList.toggle('has-collapsed-sidenav', collapsed);
  syncSidenavToggle(collapsed);
}

function setSidenavCollapsed(collapsed) {
  persistSidenavCollapsed(!!collapsed);
  applySidenavState();
}

function fullscreenElement() {
  return document.fullscreenElement
    || document.webkitFullscreenElement
    || document.msFullscreenElement
    || null;
}

function requestFullscreenFor(el) {
  const fn = el?.requestFullscreen || el?.webkitRequestFullscreen || el?.msRequestFullscreen;
  if (!fn) return Promise.reject(new Error('fullscreen_unavailable'));
  return Promise.resolve(fn.call(el));
}

function exitFullscreen() {
  const fn = document.exitFullscreen || document.webkitExitFullscreen || document.msExitFullscreen;
  if (!fn) return Promise.resolve();
  return Promise.resolve(fn.call(document));
}

function syncFullscreenChrome(forceActive = null) {
  const active = forceActive == null
    ? !!fullscreenElement() || fullscreenFallbackActive
    : !!forceActive;
  document.body.classList.toggle('app-focus-mode', active);
  document.querySelectorAll('[data-action="fullscreen-toggle"], [data-act="fullscreen-toggle"]').forEach((btn) => {
    const label = active
      ? (t('a11y.exitFullscreen') || 'Exit fullscreen')
      : (t('a11y.enterFullscreen') || 'Enter fullscreen');
    btn.setAttribute('aria-label', label);
    btn.setAttribute('title', label);
    btn.setAttribute('aria-pressed', String(active));
    const icon = btn.querySelector('i');
    if (icon) icon.className = active ? 'fa-solid fa-compress' : 'fa-solid fa-expand';
  });
}

async function toggleFullscreen() {
  const active = !!fullscreenElement() || fullscreenFallbackActive;
  if (active) {
    fullscreenFallbackActive = false;
    document.body.classList.remove('app-focus-mode');
    if (fullscreenElement()) {
      try { await exitFullscreen(); } catch (err) { nonCritical(err, 'fullscreen.exit'); }
    }
    syncFullscreenChrome(false);
    return;
  }

  try {
    await requestFullscreenFor(document.documentElement);
    fullscreenFallbackActive = false;
  } catch (err) {
    nonCritical(err, 'fullscreen.enter');
    fullscreenFallbackActive = true;
    document.body.classList.add('app-focus-mode');
  }
  syncFullscreenChrome();
}

function nativeUserMenuItems(dropdown) {
  return [...(dropdown?.querySelectorAll?.('wa-dropdown-item[data-action]') || [])]
    .filter((item) => !item.hidden && !item.hasAttribute('disabled') && item.getAttribute('aria-disabled') !== 'true');
}

function bindNativeUserMenu(dropdown, trigger) {
  const abort = new AbortController();
  const { signal } = abort;
  const menuContent = [...dropdown.children].filter((child) => child !== trigger);
  const originalDisplay = new Map(menuContent.map((child) => [child, child.style.display]));
  const originalControls = trigger.getAttribute('aria-controls');
  const nativePanel = document.createElement('div');
  nativePanel.id = 'user-menu-native-panel';
  nativePanel.className = 'user-menu-native-panel';
  nativePanel.dataset.uiFallbackPanel = 'user-menu';
  nativePanel.hidden = true;
  nativePanel.setAttribute('role', 'menu');
  menuContent.forEach((child) => nativePanel.appendChild(child));
  dropdown.appendChild(nativePanel);
  trigger.setAttribute('aria-controls', nativePanel.id);
  let open = false;
  let destroyed = false;

  const focusItem = (item) => {
    if (!item) return;
    nativeUserMenuItems(dropdown).forEach((candidate) => { candidate.tabIndex = candidate === item ? 0 : -1; });
    requestAnimationFrame(() => item.focus?.({ preventScroll: true }));
  };
  const syncContent = () => {
    nativePanel.hidden = !open;
    nativePanel.style.display = open ? '' : 'none';
    for (const child of menuContent) {
      const display = originalDisplay.get(child) || '';
      if (open && !child.hidden) {
        if (display) child.style.display = display;
        else child.style.removeProperty('display');
      } else {
        child.style.display = 'none';
      }
    }
  };
  const emit = (type, detail) => dropdown.dispatchEvent(new CustomEvent(type, {
    bubbles: true,
    composed: true,
    detail,
  }));
  const setOpen = (next, {
    focusFirst = false,
    focusLast = false,
    restoreFocus = false,
    reason = 'dismiss',
  } = {}) => {
    if (destroyed) return;
    const changed = open !== Boolean(next);
    open = Boolean(next);
    dropdown.dataset.overlayState = open ? 'open' : 'closed';
    dropdown.classList.toggle('is-fallback-open', open);
    trigger.setAttribute('aria-expanded', String(open));
    syncContent();
    if (open && (focusFirst || focusLast)) {
      const items = nativeUserMenuItems(dropdown);
      focusItem(focusLast ? items.at(-1) : items[0]);
    } else if (!open && restoreFocus) {
      requestAnimationFrame(() => trigger.focus?.({ preventScroll: true }));
    }
    if (changed) emit(open ? 'hablaya:overlay-open' : 'hablaya:overlay-close', {
      reason,
      trigger,
      implementation: 'native',
    });
  };

  dropdown.dataset.uiImplementation = 'native';
  menuContent.forEach((item) => {
    if (item.localName !== 'wa-dropdown-item') return;
    item.setAttribute('role', item.getAttribute('type') === 'checkbox' ? 'menuitemcheckbox' : 'menuitem');
    item.tabIndex = -1;
  });
  setOpen(false);

  trigger.addEventListener('click', () => {
    setOpen(!open, { focusFirst: !open, reason: 'trigger' });
  }, { signal });
  trigger.addEventListener('keydown', (event) => {
    if (!['ArrowDown', 'ArrowUp'].includes(event.key)) return;
    event.preventDefault();
    setOpen(true, {
      focusFirst: event.key === 'ArrowDown',
      focusLast: event.key === 'ArrowUp',
      reason: 'keyboard',
    });
  }, { signal });
  dropdown.addEventListener('keydown', (event) => {
    if (event.target === trigger || trigger.contains(event.target)) return;
    const items = nativeUserMenuItems(dropdown);
    const index = items.indexOf(document.activeElement);
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      setOpen(false, { restoreFocus: true, reason: 'escape' });
      return;
    }
    if (event.key === 'Tab') {
      setOpen(false, { reason: 'tab' });
      return;
    }
    if (index >= 0 && ['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) {
      event.preventDefault();
      let next = index;
      if (event.key === 'Home') next = 0;
      else if (event.key === 'End') next = items.length - 1;
      else if (event.key === 'ArrowDown') next = (index + 1) % items.length;
      else next = (index - 1 + items.length) % items.length;
      focusItem(items[next]);
      return;
    }
    if (index >= 0 && ['Enter', ' '].includes(event.key)) {
      event.preventDefault();
      items[index].click();
    }
  }, { signal });
  document.addEventListener('pointerdown', (event) => {
    if (open && !dropdown.contains(event.target)) setOpen(false, { restoreFocus: true, reason: 'outside' });
  }, { signal });
  dropdown.addEventListener('focusout', () => {
    setTimeout(() => {
      if (open && !dropdown.contains(document.activeElement)) setOpen(false, { reason: 'focusout' });
    }, 0);
  }, { signal });

  return {
    get isOpen() { return open; },
    open() { setOpen(true, { focusFirst: true, reason: 'programmatic' }); },
    close({ reason = 'programmatic', restoreFocus = true } = {}) {
      setOpen(false, { reason, restoreFocus });
    },
    toggle() { setOpen(!open, { focusFirst: !open, reason: 'toggle' }); },
    refresh() { syncContent(); },
    cleanup({ restoreFocus = false } = {}) {
      if (destroyed) return;
      setOpen(false, { restoreFocus, reason: 'cleanup' });
      destroyed = true;
      abort.abort();
      for (const [child, display] of originalDisplay) {
        if (display) child.style.display = display;
        else child.style.removeProperty('display');
        dropdown.appendChild(child);
      }
      nativePanel.remove();
      if (originalControls == null) trigger.removeAttribute('aria-controls');
      else trigger.setAttribute('aria-controls', originalControls);
      dropdown.classList.remove('is-fallback-open');
      if (dropdown.dataset.uiImplementation === 'native') delete dropdown.dataset.uiImplementation;
    },
  };
}

function installNativeUserMenu() {
  if (_userMenuOverlay || customElements.get('wa-dropdown')) return _userMenuOverlay;
  const dropdown = document.querySelector('[data-component="user-menu"]');
  const trigger = dropdown?.querySelector('[slot="trigger"]');
  if (!dropdown || !trigger) return null;
  _userMenuImplementation = 'native';
  _userMenuOverlay = bindNativeUserMenu(dropdown, trigger);
  return _userMenuOverlay;
}

function cleanupUserMenu({ restoreFocus = false } = {}) {
  _userMenuGeneration += 1;
  _userMenuAbort?.abort();
  _userMenuAbort = null;
  _userMenuOverlay?.cleanup({ restoreFocus });
  _userMenuOverlay = null;
  _userMenuLoadPromise = null;
  _userMenuImplementation = 'none';
  const dropdown = document.querySelector('[data-component="user-menu"]');
  if (dropdown) {
    dropdown.removeAttribute('open');
    delete dropdown.dataset.uiImplementation;
    if (customElements.get('wa-dropdown')) dropdown.open = false;
  }
}

async function ensureUserMenu() {
  if (_userMenuImplementation === 'webawesome' && _userMenuOverlay) return _userMenuOverlay;
  if (_userMenuLoadPromise) return _userMenuLoadPromise;
  const generation = _userMenuGeneration;
  _userMenuLoadPromise = (async () => {
    const { bindOverlay, loadUiPrimitives } = await loadUiPrimitivesAdapter();
    if (generation !== _userMenuGeneration) return null;
    const dropdown = document.querySelector('[data-component="user-menu"]');
    const trigger = dropdown?.querySelector('[slot="trigger"]');
    if (!dropdown || !trigger) throw new Error('Authenticated user menu markup is unavailable.');

    // Registration can finish before the optional source theme/locale load.
    // Bind as soon as the custom element exists, while the support promise
    // continues without blocking authenticated startup.
    const supportLoad = loadUiPrimitives(['dropdown']);
    supportLoad.catch(() => {});
    await Promise.race([
      customElements.whenDefined('wa-dropdown'),
      supportLoad,
    ]);
    if (generation !== _userMenuGeneration) return null;

    _userMenuAbort?.abort();
    _userMenuAbort = new AbortController();
    const { signal } = _userMenuAbort;
    const wasFallbackOpen = _userMenuImplementation === 'native' && Boolean(_userMenuOverlay?.isOpen);
    if (_userMenuImplementation === 'native') {
      _userMenuOverlay?.cleanup();
      _userMenuOverlay = null;
    }
    _userMenuImplementation = 'webawesome';
    dropdown.dataset.uiImplementation = 'webawesome';
    _userMenuOverlay = bindOverlay({
      element: dropdown,
      trigger,
    });
    if (wasFallbackOpen) _userMenuOverlay.open(trigger);

    dropdown.addEventListener('wa-select', (event) => {
      const item = event.detail?.item;
      if (item?.matches?.('[data-action]')) performGlobalAction(item, event);
    }, { signal });

    // Web Awesome owns menu navigation after opening. This scoped bridge adds
    // the conventional ArrowDown/ArrowUp opening behavior on the trigger.
    trigger.addEventListener('keydown', (event) => {
      if (dropdown.open || !['ArrowDown', 'ArrowUp'].includes(event.key)) return;
      event.preventDefault();
      if (event.key === 'ArrowUp') {
        dropdown.addEventListener('wa-after-show', () => {
          const items = [...dropdown.querySelectorAll('wa-dropdown-item')]
            .filter((item) => !item.hidden && !item.disabled);
          const last = items.at(-1);
          items.forEach((item) => { item.active = item === last; });
          last?.focus();
        }, { once: true, signal });
      }
      _userMenuOverlay?.open(trigger);
    }, { signal });

    window.addEventListener('beforeunload', () => cleanupUserMenu(), { once: true, signal });
    syncThemeChrome(resolveThemePreference());
    void supportLoad.catch((error) => nonCritical(error, 'boot.userMenu.support'));
    return _userMenuOverlay;
  })().catch((error) => {
    if (generation === _userMenuGeneration) {
      _userMenuLoadPromise = null;
      _uiPrimitivesModule = null;
      installNativeUserMenu();
      customElements.whenDefined('wa-dropdown').then(() => {
        if (generation !== _userMenuGeneration || _userMenuImplementation === 'webawesome' || !currentUser()) return;
        void ensureUserMenu().catch((err) => nonCritical(err, 'boot.userMenu.recover'));
      });
    }
    throw error;
  });
  return _userMenuLoadPromise;
}

function setUserMenuOpen(open, { restoreFocus = true, reason = 'action' } = {}) {
  if (open) {
    const trigger = document.querySelector('[data-action="open-user-menu"]');
    const overlay = _userMenuOverlay || installNativeUserMenu();
    if (overlay) overlay.open(trigger);
    else {
      const dropdown = document.querySelector('[data-component="user-menu"]');
      if (dropdown && customElements.get('wa-dropdown')) dropdown.open = true;
    }
    void ensureUserMenu().catch((err) => nonCritical(err, 'boot.userMenu.open'));
    return;
  }
  _userMenuOverlay?.close({ reason, restoreFocus });
}

function installMicroInteractions() {
  if (installMicroInteractions.installed) return;
  installMicroInteractions.installed = true;

  const prefersReducedMotion = () => {
    try { return window.matchMedia?.('(prefers-reduced-motion: reduce)').matches; }
    catch { return false; }
  };
  const hasFinePointer = () => {
    try { return window.matchMedia?.('(pointer: fine)').matches; }
    catch { return false; }
  };

  document.addEventListener('pointerdown', (e) => {
    if (e.target.closest?.('button, summary, [role=button], a[href]')) measureInputFeedback();
    if (prefersReducedMotion()) return;
    if (e.button && e.button !== 0) return;
    const target = e.target.closest?.('.ui-ripple');
    if (!target || target.matches?.(':disabled, [aria-disabled="true"]')) return;

    const rect = target.getBoundingClientRect();
    target.style.setProperty('--rx', `${Math.max(0, e.clientX - rect.left)}px`);
    target.style.setProperty('--ry', `${Math.max(0, e.clientY - rect.top)}px`);
    target.dataset.ripple = '0';
    requestAnimationFrame(() => { target.dataset.ripple = '1'; });
    clearTimeout(target.__hablaRippleTimer);
    target.__hablaRippleTimer = setTimeout(() => {
      if (target.dataset.ripple === '1') delete target.dataset.ripple;
    }, 620);
  }, { passive: true });

  let tiltFrame = 0;
  let tiltEvent = null;
  document.addEventListener('pointermove', (e) => {
    if (prefersReducedMotion() || !hasFinePointer() || e.pointerType === 'touch') return;
    const target = e.target.closest?.('.ui-tilt');
    if (!target) return;
    tiltEvent = { target, x: e.clientX, y: e.clientY };
    if (tiltFrame) return;
    tiltFrame = requestAnimationFrame(() => {
      tiltFrame = 0;
      const ev = tiltEvent;
      tiltEvent = null;
      if (!ev?.target?.isConnected) return;
      const rect = ev.target.getBoundingClientRect();
      const relX = ((ev.x - rect.left) / Math.max(1, rect.width)) - 0.5;
      const relY = ((ev.y - rect.top) / Math.max(1, rect.height)) - 0.5;
      ev.target.style.setProperty('--tilt-x', `${(-relY * 5).toFixed(2)}deg`);
      ev.target.style.setProperty('--tilt-y', `${(relX * 5).toFixed(2)}deg`);
    });
  }, { passive: true });

  document.addEventListener('pointerout', (e) => {
    const target = e.target.closest?.('.ui-tilt');
    if (!target || target.contains(e.relatedTarget)) return;
    target.style.removeProperty('--tilt-x');
    target.style.removeProperty('--tilt-y');
  }, { passive: true });
}

function installViewMotion() {
  if (installViewMotion.installed) return;
  installViewMotion.installed = true;

  const prefersReducedMotion = () => {
    try { return window.matchMedia?.('(prefers-reduced-motion: reduce)').matches; }
    catch { return false; }
  };
  if (prefersReducedMotion()) return;

  const MOTION_ITEMS = [
    '.home-greeting',
    '.home-next',
    '.home-loop-v2 > *',
    '.home-card',
    '.home-skills',
    '.home-tree',
    '.chat-scene-strip',
    '.chat-welcome',
    '.conv-list',
    '.conv-item',
    '.bubble',
    '.composer',
    '.practice-hero',
    '.practice-card',
    '.games-hero',
    '.games-mode-card',
    '.games-stage',
    '.vocab-header',
    '.vocab-empty',
    '.srs-card',
    '.you-tabs',
    '.you-pane > *',
    '.settings-shell .card',
    '.voice2-preflight-card',
  ].join(',');

  const excluded = '.message-stream, .caption-stream, .bubble-content, [aria-live], [data-streaming]';
  const pending = new Set();
  const mark = (scope) => {
    if (prefersReducedMotion() || !scope?.isConnected || scope.closest?.(excluded)) return;
    const nodes = scope.matches?.(MOTION_ITEMS) ? [scope] : [];
    nodes.push(...(scope.querySelectorAll?.(MOTION_ITEMS) || []));
    nodes.forEach((el) => {
      if (el.dataset.motionReady || el.closest(excluded)) return;
      el.dataset.motionReady = '1';
      el.style.setProperty('--motion-delay', '0ms');
      el.classList.add('motion-rise');
    });
  };
  let queued = false;
  const schedule = () => {
    if (queued) return;
    queued = true;
    requestAnimationFrame(() => {
      queued = false;
      pending.forEach(mark);
      pending.clear();
    });
  };
  const host = document.querySelector('.app-main') || document.body;
  pending.add(host);
  schedule();
  const observer = new MutationObserver((mutations) => {
    for (const mutation of mutations) {
      if (mutation.target.closest?.(excluded)) continue;
      for (const node of mutation.addedNodes) {
        if (node.nodeType === 1 && !node.closest?.(excluded)) pending.add(node);
      }
    }
    if (pending.size) schedule();
  });
  observer.observe(host, { childList: true, subtree: true });
  window.addEventListener('beforeunload', () => observer.disconnect(), { once: true });
}

function performGlobalAction(target, event) {
  const action = target?.dataset?.action;
  if (!action) return;
  if (action === 'theme-toggle') {
    const current = document.documentElement.dataset.themePreference || 'system';
    const next = window.HablaTheme?.cycle?.()
      || (current === 'system' ? 'light' : (current === 'light' ? 'dark' : 'system'));
    const applyTheme = () => {
      if (window.HablaTheme) window.HablaTheme.apply(next, { emit: true });
      else {
        localStorage.setItem('habla.themePreference', next);
        applyThemeFromStorage();
        window.dispatchEvent(new CustomEvent('habla:theme-change', {
          detail: { preference: next, resolvedTheme: document.documentElement.dataset.theme },
        }));
      }
    };
    loadMotion().then(({ themeCrossfade }) => themeCrossfade(applyTheme, event)).catch(applyTheme);
    if (target.closest('.user-menu-dropdown')) setUserMenuOpen(false, { reason: 'theme-change' });
  } else if (action === 'open-settings') {
    // 2026 IA — settings live as a tab inside the unified #you route.
    loadRouter().then(({ navigate }) => navigate('you', { tab: 'settings' }))
      .catch((err) => nonCritical(err, 'router.settings'));
    setUserMenuOpen(false, { reason: 'settings' });
  } else if (action === 'support-hablaya') {
    setUserMenuOpen(false, { reason: 'support' });
    loadSupporter().then(({ openSupportPage }) => openSupportPage('user_menu'))
      .catch((err) => nonCritical(err, 'support.open'));
  } else if (action === 'sidenav-toggle') {
    setSidenavCollapsed(!getSidenavCollapsed());
  } else if (action === 'fullscreen-toggle') {
    toggleFullscreen().catch((err) => nonCritical(err, 'fullscreen.toggle'));
  } else if (action === 'signout') {
    // Avatar-menu sign-out — uses the shared signOutFlow so the avatar and
    // Settings entry points are guaranteed to behave identically.
    setUserMenuOpen(false, { reason: 'signout' });
    import('./lib/signOutFlow.js').then(({ signOutFlow }) => signOutFlow()).catch((err) => {
      console.error('[signout] flow failed', err);
      showToast(t('errors.signOutFailed') || 'Sign out failed. Try again.', 'error');
    });
  }
}

function bindGlobalActions() {
  document.addEventListener('click', (e) => {
    const closer = e.target.closest('[data-bs-close]');
    if (!closer) return;
    const sheet = closer.closest('[popover]');
    if (sheet?.hidePopover) {
      setTimeout(() => { try { sheet.hidePopover(); } catch {} }, 0);
    }
  });

  document.addEventListener('click', (e) => {
    // `target` is the clicked element — using `t` would shadow the imported
    // i18n helper and crash any handler that calls `t('…')` inside this scope
    // (notably the sign-out failure toast).
    const target = e.target.closest('[data-action]');
    if (!target) return;
    // Once upgraded, `wa-select` is the single action path for dropdown
    // items. Before registration (or after a load failure), the native
    // fallback deliberately keeps composed clicks as its action path.
    const userMenu = target.closest('[data-component="user-menu"]');
    if (target.localName === 'wa-dropdown-item' && userMenu?.dataset.uiImplementation === 'webawesome') return;
    performGlobalAction(target, e);
  });

  window.addEventListener('habla:fullscreen-toggle', () => {
    toggleFullscreen().catch((err) => nonCritical(err, 'fullscreen.toggleEvent'));
  });
  ['fullscreenchange', 'webkitfullscreenchange', 'MSFullscreenChange'].forEach((eventName) => {
    document.addEventListener(eventName, () => syncFullscreenChrome());
  });
  syncFullscreenChrome();

}

function bindNavActiveState() {
  const apply = () => {
    const cur = (location.hash || '#today').slice(1).split('?')[0];
    document.querySelectorAll('[data-view]').forEach((el) => {
      if (el.tagName !== 'A') return;
      const isActive = el.dataset.view === cur;
      el.classList.toggle('active', isActive);
      // Screen readers announce the active route via aria-current="page";
      // visual `active` class alone left them blind to where they were.
      if (isActive) el.setAttribute('aria-current', 'page');
      else el.removeAttribute('aria-current');
    });
  };
  window.addEventListener('hashchange', apply);
  apply();
}

let _authBrokenShown = false;
let _retryInFlight = false;
let _planCheckRecoveryPending = false;
let _planCheckInFlight = false;
function showApiDownBanner() {
  const el = document.getElementById('api-down-banner');
  if (!el) return;
  el.hidden = false;
}
function hideApiDownBanner() {
  const el = document.getElementById('api-down-banner');
  if (!el) return;
  el.hidden = true;
}

function showPlanCheckRecovery(error) {
  _planCheckRecoveryPending = true;
  const banner = document.getElementById('api-down-banner');
  const text = banner?.querySelector('.api-down-text');
  if (banner) {
    banner.dataset.recovery = 'plan-check';
    banner.hidden = false;
  }
  if (text) {
    const offline = typeof navigator !== 'undefined' && navigator.onLine === false;
    text.textContent = offline
      ? (t('common.offline') || 'You are offline. Reconnect, then retry loading your learning plan.')
      : (t('errors.apiDownText') || 'We could not verify your learning plan. Your dashboard is still available; retry when the connection returns.');
    text.removeAttribute('data-i18n');
  }
  console.warn('[boot] plan check unavailable', {
    status: error?.status || 0,
    code: error?.code || error?.body?.error || error?.message || 'unknown',
  });
}

function clearPlanCheckRecovery() {
  _planCheckRecoveryPending = false;
  const banner = document.getElementById('api-down-banner');
  if (!banner || banner.dataset.recovery !== 'plan-check') return;
  delete banner.dataset.recovery;
  banner.hidden = true;
  const text = banner.querySelector('.api-down-text');
  if (text) {
    text.textContent = t('errors.apiDownText') || "We're having trouble reaching the server. Working on it.";
    text.dataset.i18n = 'errors.apiDownText';
  }
}

// The landing "start session" CTA stashes `habla.pendingSession` before
// bouncing through sign-in; nothing read it, so the intent was lost.
function consumePendingSessionIntent() {
  try {
    const raw = localStorage.getItem('habla.pendingSession');
    if (!raw) return false;
    localStorage.removeItem('habla.pendingSession');
    const intent = JSON.parse(raw);
    // Fresh intents only (15 min); never hijack an explicit #talk route.
    if (Number(intent?.ts) <= Date.now() - 9e5 || !intent.langCode) return false;
    if ((location.hash || '').slice(1).split('?')[0] === 'talk') return false;
    location.hash = `#talk?mode=text&lang=${encodeURIComponent(intent.langCode.slice(0, 8))}`;
    return true;
  } catch {
    return false;
  }
}

function renderCurrentAuthenticatedRoute() {
  if (consumePendingSessionIntent()) return;
  if (location.hash === '' || location.hash === '#') location.hash = '#today';
  else window.dispatchEvent(new HashChangeEvent('hashchange'));
}

async function checkPlanAndRoute() {
  const ownerUid = currentUser()?.uid;
  if (!ownerUid || _planCheckInFlight?.ownerUid === ownerUid) return false;
  const request = { ownerUid };
  _planCheckInFlight = request;
  try {
    const { api } = await import('./api.js');
    const planResp = await api('/api/plan', { method: 'GET' });
    // Guard against logout-mid-fetch before updating either the route or the
    // authenticated recovery surface.
    if (currentUser()?.uid !== ownerUid) return false;
    if (!planResp || !Object.prototype.hasOwnProperty.call(planResp, 'plan')) {
      const error = new Error('plan_response_invalid');
      error.code = 'plan_response_invalid';
      throw error;
    }

    clearPlanCheckRecovery();
    // Only an explicit successful `{ plan: null }` response establishes that
    // this account needs onboarding. Transport/auth/server failures take the
    // recovery path below and never masquerade as a first-run account.
    const needsOnboarding = planResp.plan === null;
    const currentRoute = (location.hash || '#').slice(1).split('?')[0] || '';
    if (needsOnboarding && currentRoute !== 'onboarding') {
      // A stashed session intent can never skip onboarding — drop it.
      try { localStorage.removeItem('habla.pendingSession'); } catch {}
      location.hash = '#onboarding';
    } else if (needsOnboarding) {
      window.dispatchEvent(new HashChangeEvent('hashchange'));
    } else {
      renderCurrentAuthenticatedRoute();
    }
    return true;
  } catch (error) {
    if (currentUser()?.uid !== ownerUid) return false;
    showPlanCheckRecovery(error);
    renderCurrentAuthenticatedRoute();
    return false;
  } finally {
    if (_planCheckInFlight === request) _planCheckInFlight = false;
  }
}

async function retryApi() {
  if (_retryInFlight) return;
  const btn = document.querySelector('[data-action="api-down-retry"]');
  _retryInFlight = true;
  if (btn) {
    if (!btn.dataset.origLabel) btn.dataset.origLabel = btn.textContent;
    btn.disabled = true;
    btn.setAttribute('aria-busy', 'true');
    btn.textContent = t('errors.retrying') || 'Retrying...';
  }
  try {
    if (_planCheckRecoveryPending) {
      const recovered = await checkPlanAndRoute();
      if (!recovered) throw new Error('plan_check_unavailable');
      _authBrokenShown = false;
      showToast(t('common.backOnline') || 'Connection restored.', 'success', { duration: 3000 });
      return;
    }
    const res = await fetch('/api/health', { cache: 'no-store' });
    if (!res.ok) throw new Error(`health ${res.status}`);
    hideApiDownBanner();
    _authBrokenShown = false;
    showToast('Connection restored.', 'success', { duration: 3000 });
  } catch {
    showToast('Still offline — try again in a moment.', 'error', { duration: 4000 });
  } finally {
    _retryInFlight = false;
    if (btn) {
      btn.disabled = false;
      btn.removeAttribute('aria-busy');
      btn.textContent = btn.dataset.origLabel || t('errors.retry') || 'Retry';
    }
  }
}
function announceAuthBroken(reason) {
  if (reason === 'auth_misconfigured') {
    showApiDownBanner();
    if (_authBrokenShown) return;
    _authBrokenShown = true;
    return;
  }
  if (_authBrokenShown) return;
  _authBrokenShown = true;
  const known = {
    missing_token: 'Your session expired. Sign in again to continue.',
    invalid_token: 'Your session is no longer valid. Sign in again to continue.',
  };
  const msg = known[reason] || 'Your session is no longer valid. Sign in again to continue.';
  showToast(msg, 'error', { duration: 7000 });
  setTimeout(() => {
    try {
      if ('caches' in window) {
        caches.keys()
          .then((keys) => keys.forEach((k) => caches.delete(k)))
          .catch((err) => nonCritical(err, 'boot.cacheClear'));
      }
    } catch (err) { nonCritical(err, 'boot.cacheClear.sync'); }
    location.href = '/index.html#signin';
  }, 2400);
}
onAuthBroken(announceAuthBroken);
document.addEventListener('click', (e) => {
  const btn = e.target.closest('[data-action="api-down-retry"]');
  if (!btn) return;
  // Before Firebase/auth has resolved, this same button is owned by the
  // config bootstrap retry below. Once auth is live, it becomes the general
  // API health retry. Keeping ownership split prevents two retry flows from
  // fighting over the button label and disabled state.
  if (!isAuthResolved()) return;
  retryApi();
});

// Re-entrant boot continuation. The non-idempotent setup runs once in
// bootApp(); this function just owns the steps we want to be able to retry
// after a transient config failure (load config → init i18n + auth + router).
let _bootContinuationInFlight = false;
async function bootContinuation() {
  if (_bootContinuationInFlight) return;
  _bootContinuationInFlight = true;
  try {
    const i18nReady = ensureAppI18n();
    let cfg;
    try { cfg = await loadConfig(); }
    catch (e) {
      const log = e.body?.error === 'config_misconfigured' ? console.warn : console.error;
      log('[boot] config load failed', {
        status: e.status || 0,
        error: e.body?.error || e.message || 'unknown',
        missingPublicKeys: Array.isArray(e.body?.missing) ? e.body.missing.length : undefined,
      });
      await i18nReady;
      showConfigFailureBanner(e);
      return;
    }

    // Config loaded — clear any leftover banner from a prior failed attempt.
    window.__habla = window.__habla || {};
    window.__habla.config = cfg;
    import('./lib/retentionChallenge.js').then(({ initRetentionChallenge }) => initRetentionChallenge())
      .catch((err) => nonCritical(err, 'boot.retentionChallenge'));
    // Course availability stays fail-closed while auth and locale load in parallel.
    const courseReady = applyCourseV3Availability(cfg);
    await Promise.all([i18nReady, courseReady, initAuth(cfg.firebase)]);
    const banner = document.getElementById('api-down-banner');
    if (banner) banner.hidden = true;
    showView('loader');

    return cfg;
  } finally {
    _bootContinuationInFlight = false;
  }
}

async function bootApp() {
  // Capture and clean the handoff before auth can redirect or the router runs.
  // Ordinary signed-out visits do not fetch the exercise registry.
  await preparePublicPracticeIntent();
  installGlobalErrorGuards();
  import('./lib/installPrompt.js').then(({ initInstallPrompt }) => initInstallPrompt())
    .catch((err) => nonCritical(err, 'boot.installPrompt'));
  if (window.__habla?.debug) {
    import('./lib/dataFreshness.js').then(({ installFreshnessShortcut }) => installFreshnessShortcut())
      .catch((err) => nonCritical(err, 'boot.freshnessShortcut'));
  }
  showView('loader');
  applyThemeFromStorage();
  applySidenavState();
  installMicroInteractions();
  installViewMotion();
  bindGlobalActions();
  bindNavActiveState();
  window.addEventListener('habla:supporter-change', (e) => paintSupporterStatus(e.detail?.supporter));
  window.__habla.haptic = haptic;

  // Wire the retry button to re-attempt config + auth init. Idempotent: if
  // bootContinuation succeeds on retry, wireAuthRouting() restores the rest
  // of the listener chain (signin defer + onAuthChanged routing).
  document.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-action="api-down-retry"]');
    if (!btn || _bootContinuationInFlight) return;
    // Only intercept when we're still in pre-init mode (no auth resolved yet).
    if (isAuthResolved()) return;
    btn.disabled = true;
    btn.setAttribute('aria-busy', 'true');
    btn.textContent = t('errors.retrying') || 'Retrying...';
    bootContinuation()
      .then((cfg) => { if (cfg) wireAuthRouting(); })
      .catch((err) => {
        console.error('[boot] retry failed', err);
        showConfigFailureBanner(err);
      });
  }, { once: false });

  const cfg = await bootContinuation();
  if (!cfg) return; // config failed — banner is visible, retry handler armed

  import('./lib/bootMetrics.js').then((m) => m.trackAppOpen()).catch(() => {});
  wireAuthRouting();
  scheduleServiceWorkerRegistration();
}

// Idempotency guard so retries don't double-bind the auth listener.
let _authRoutingWired = false;
function wireAuthRouting() {
  if (_authRoutingWired) return;
  _authRoutingWired = true;

  // Defer the signin-card render until auth has actually resolved (or 800ms
  // passes — Firebase normally fires within ~50-200ms). This prevents a
  // signed-in user from briefly seeing the "Sign in to continue" card during
  // session restoration on cold load.
  let signinDeferTimer = setTimeout(() => {
    signinDeferTimer = null;
    if (!isAuthResolved()) {
      // Firebase hasn't responded — assume signed-out and reveal the card.
      showView('signin');
    }
  }, 800);

  onAuthChanged(async (user) => {
    const experienceOn = configureExperience(window.__habla?.config?.experience, user?.uid || '');
    import('./lib/bootMetrics.js')
      .then((m) => m.trackExperienceExposure(experienceOn))
      .catch(() => {});
    if (signinDeferTimer) { clearTimeout(signinDeferTimer); signinDeferTimer = null; }
    paintUserChip(user);
    if (!user) {
      paintSupporterStatus({ active: false });
      // Real "no user" callback — safe to show the signin card.
      // Also clear any stale auth-broken flag from a previous session.
      try { clearAuthBroken(); } catch {}
      clearPlanCheckRecovery();
      redirectSignedOutToLanding();
      return;
    }

    // Successful auth — reset the broken flag in case a previous fetch hit 401.
    _publicPracticeModule?.bindPublicPracticeOwner(user.uid);
    try { clearAuthBroken(); } catch {}
    // A pending ramp decision (uid unknown at first pass) re-evaluates now.
    if (window.__habla?.c3RampPending) {
      window.__habla.c3RampPending = false;
      applyCourseV3Availability(window.__habla.config || {})
        .catch((err) => nonCritical(err, 'boot.courseV3Ramp'));
    }

    await ensureRouter();
    const deferAuthenticatedStartup = () => {
      import('./lib/offline.js').then(({ initOffline }) => initOffline())
        .catch((err) => nonCritical(err, 'boot.offline'));
      loadNative().then(({ initNative }) => initNative({ getIdToken, requestPush: false }))
        .catch((err) => nonCritical(err, 'boot.initNative'));
      import('./lib/bottombarAutoHide.js').then(({ installBottombarAutoHide }) => installBottombarAutoHide())
        .catch((err) => nonCritical(err, 'boot.bottombar'));
    };
    if (typeof requestIdleCallback === 'function') requestIdleCallback(deferAuthenticatedStartup, { timeout: 1800 });
    else setTimeout(deferAuthenticatedStartup, 900);

    loadSupporter().then(({
      handleDonationIntent,
      handleStripeDonationReturn,
      refreshSupporterStatus,
    }) => {
      refreshSupporterStatus()
        .then((supporter) => paintSupporterStatus(supporter))
        .catch((err) => nonCritical(err, 'boot.supporterStatus'));
      handleStripeDonationReturn().catch((err) => nonCritical(err, 'boot.stripeDonationReturn'));
      handleDonationIntent();
    }).catch((err) => nonCritical(err, 'boot.supporterModule'));

    // Web Vitals telemetry. Loaded lazily so it never competes with the
    // critical rendering path.
    import('./lib/vitals.js').then(({ startWebVitals, measureInteraction }) => {
      measureInputFeedback = () => measureInteraction('input_feedback')();
      import('./lib/analytics.js').then(({ trackEvent }) => {
        startWebVitals(trackEvent);
      }).catch((err) => nonCritical(err, 'boot.vitals.analytics'));
    }).catch((err) => nonCritical(err, 'boot.vitals.import'));

    // First-run routing is tri-state: only a successful explicit null plan
    // enters onboarding; ready plans continue; failures stay in-shell with a
    // retry path and make no assumptions about the learner's history.
    await checkPlanAndRoute();
  });
}

bootApp().catch((e) => {
  console.error('[boot] fatal', e);
  showToast('Algo salió mal. Recarga la página.', 'error');
});
