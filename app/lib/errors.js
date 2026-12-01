// Centralized error reporting. Two flavors:
//
//   nonCritical(err, ctx)  — telemetry + dev-console only. For background work
//                            whose failure should NOT interrupt the user
//                            (analytics flush, animations, prefetches).
//   userFacing(err, ctx)   — telemetry + toast. For actions the user just
//                            initiated and is waiting on.
//
// Both swallow the original promise rejection so callers can `.catch(nonCritical)`
// inline without re-throwing. Both are sync to keep the call site clean.
//
// Enable verbose dev logging at runtime: `window.__habla.debug = true`.

import { showToast } from '../components/toast.js';

let _trackEvent = null;

// Lazy import keeps analytics out of the boot critical path AND breaks the
// circular dependency that would otherwise form (analytics → errors → analytics).
async function getTracker() {
  if (_trackEvent) return _trackEvent;
  try {
    const mod = await import('./analytics.js');
    _trackEvent = mod.trackEvent;
    return _trackEvent;
  } catch {
    return null;
  }
}

function categorize(err) {
  if (!err) return 'error_other';
  const msg = String(err.message || err.name || err);
  if (/voice|realtime|webrtc/i.test(msg)) return 'error_voice2';
  if (/chat|stream/i.test(msg)) return 'error_chat';
  if (/tts|speech.synthesis/i.test(msg)) return 'error_tts';
  if (/stt|transcription/i.test(msg)) return 'error_stt';
  return 'error_other';
}

function shapeMeta(err, ctx) {
  const status = err?.status ?? err?.code ?? '';
  return {
    ctx: String(ctx || 'unknown').slice(0, 80),
    name: String(err?.name || 'Error').slice(0, 40),
    msg: String(err?.message || err || '').slice(0, 200),
    status: status ? String(status).slice(0, 40) : '',
  };
}

function devLog(level, ctx, err) {
  if (typeof window === 'undefined') return;
  if (!window.__habla?.debug) return;
  const fn = level === 'warn' ? console.warn : console.error;
  fn(`[${ctx || 'err'}]`, err);
}

function isBenignViewTransitionAbort(err) {
  const name = String(err?.name || '');
  const msg = String(err?.message || err || '');
  return name === 'InvalidStateError'
    && /transition was aborted|invalid state/i.test(msg);
}

/**
 * Background failure: log to telemetry, surface in dev console only.
 * @param {unknown} err
 * @param {string} ctx Short label like 'boot.cacheClear' or 'analytics.flush'.
 */
export function nonCritical(err, ctx = 'unknown') {
  devLog('warn', ctx, err);
  getTracker().then((track) => {
    if (track) track(categorize(err), shapeMeta(err, ctx));
  });
}

// A fetch that fails before the server responds (DNS, offline, CORS preflight,
// connection reset) typically throws a TypeError without `.status`. Anything
// with an HTTP status code reached the server. Distinguishing the two lets us
// tell the user "you're offline" vs "server is unhappy" — different recovery.
function isNetworkFailure(err) {
  if (!err) return false;
  if (err.status) return false;
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return true;
  const name = String(err.name || '');
  if (name === 'TypeError' || name === 'AbortError') return true;
  return /network|fetch|failed to fetch|load failed/i.test(String(err.message || ''));
}

/**
 * User-initiated failure: telemetry + toast. Use for actions the user
 * just clicked and is waiting on.
 * @param {unknown} err
 * @param {string} ctx Short label like 'chat.send' or 'vocab.review'.
 * @param {string} [message] Override toast text. Defaults to a generic message.
 */
export function userFacing(err, ctx = 'unknown', message) {
  devLog('error', ctx, err);
  getTracker().then((track) => {
    if (track) track(categorize(err), shapeMeta(err, ctx));
  });
  let text = message;
  if (!text) {
    if (err?.status === 429) text = 'Too many requests. Try again in a moment.';
    else if (isNetworkFailure(err)) text = "Can't reach the server. Check your connection.";
    else if (err?.status >= 500) text = 'Server is having a moment. Try again shortly.';
    else text = 'Something went wrong. Please try again.';
  }
  try { showToast(text, 'error', { duration: 5000 }); } catch {}
}

/**
 * Wrap an async event-listener handler so its rejection becomes a userFacing
 * report instead of an unhandled rejection. Returns the wrapped function.
 * Usage:
 *   el.addEventListener('click', wrapAsync(async (e) => { ... }, 'view.action'));
 */
export function wrapAsync(fn, ctx = 'unknown', message) {
  return function wrapped(...args) {
    try {
      const out = fn.apply(this, args);
      if (out && typeof out.then === 'function') {
        return out.catch((err) => userFacing(err, ctx, message));
      }
      return out;
    } catch (err) {
      userFacing(err, ctx, message);
    }
  };
}

/**
 * Install global guards. Call once from boot. Routes any otherwise-unhandled
 * promise rejection or window error to nonCritical telemetry.
 */
export function installGlobalErrorGuards() {
  if (typeof window === 'undefined') return;
  if (window.__habla?._errorGuardsInstalled) return;
  window.__habla = window.__habla || {};
  window.__habla._errorGuardsInstalled = true;

  window.addEventListener('unhandledrejection', (e) => {
    if (isBenignViewTransitionAbort(e.reason)) {
      e.preventDefault();
      return;
    }
    nonCritical(e.reason, 'global.unhandledrejection');
  });
  window.addEventListener('error', (e) => {
    // Filter out resource-load errors (no .error payload) — they're already
    // handled by browser-level logging and would otherwise spam telemetry.
    if (!e.error) return;
    if (isBenignViewTransitionAbort(e.error)) {
      e.preventDefault();
      return;
    }
    nonCritical(e.error, 'global.error');
  });
}
