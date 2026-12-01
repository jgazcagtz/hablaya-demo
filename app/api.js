// fetch wrapper that injects the Firebase ID token.
import {
  currentUser,
  getIdToken,
  getIdTokenForceRefresh,
  isAuthResolved,
  waitForAuthReady,
} from './auth.js';
import { isQueueableUrl, enqueue } from './lib/offlineQueue.js';

const DEFAULT_API_TIMEOUT_MS = 20_000;
const AUTH_READY_TIMEOUT_MS = 5000;
export const PLAN_GENERATION_TIMEOUT_MS = 60_000;

class LocalAuthError extends Error {
  constructor(code, status = 401) {
    super(code);
    this.code = code;
    this.status = status;
    this.body = { error: code };
    this.detail = JSON.stringify(this.body);
  }
}

const PUBLIC_API_ENDPOINTS = new Set(['/api/config', '/api/health', '/api/whoami']);

function requiresAuth(url, opts = {}) {
  if (opts.auth === false) return false;
  if (opts.auth === true) return true;
  const path = pathFromUrl(url);
  return path.startsWith('/api/') && !PUBLIC_API_ENDPOINTS.has(path);
}

async function requireAuthToken(forceRefresh = false) {
  await waitForAuthReady({ timeoutMs: AUTH_READY_TIMEOUT_MS });
  if (!isAuthResolved()) throw new LocalAuthError('auth_not_ready', 0);
  if (!currentUser()) throw new LocalAuthError('auth_required');
  const token = forceRefresh ? await getIdTokenForceRefresh() : await getIdToken();
  if (!token) throw new LocalAuthError('auth_required');
  return token;
}

async function authHeaders(extra = {}, { requireAuth = true, forceRefresh = false } = {}) {
  const h = { ...extra };
  if (!requireAuth) return h;
  const token = await requireAuthToken(forceRefresh);
  if (token) h.Authorization = `Bearer ${token}`;
  return h;
}

function isRefreshableAuthFailure(status, parsed) {
  return status === 401 && ['missing_token', 'invalid_token'].includes(parsed?.error);
}

async function readErrorBody(res) {
  const ct = res.headers.get('content-type') || '';
  let detail = '';
  let parsed = null;
  try {
    if (ct.includes('json')) {
      parsed = await res.json();
      detail = JSON.stringify(parsed);
    } else {
      detail = await res.text();
    }
  } catch {}
  return { detail, parsed };
}

function httpError(status, detail, parsed) {
  const err = new Error(`http_${status}`);
  err.status = status;
  err.detail = detail;
  err.body = parsed;
  return err;
}

function stripInternalOptions(opts = {}) {
  const out = { ...opts };
  delete out.auth;
  delete out.offlineQueue;
  delete out.timeoutMs;
  delete out.silent;
  delete out.quietErrors;
  delete out.suppressErrorLog;
  return out;
}

// `getTimezoneOffset()` returns minutes BEHIND UTC: LA = +480, Tokyo = -540.
// Server uses the same convention (see lib/timezone.js), so we forward the
// raw value untransformed.
export function tzOffsetMinutes() {
  try { return new Date().getTimezoneOffset(); } catch { return 0; }
}

// Endpoints whose streak / day-bucket math depends on the user's local-day.
// We inject `tzOffsetMinutes` automatically so individual call sites don't
// have to remember.
const TZ_AWARE_ENDPOINTS = new Set(['/api/progress', '/api/chat', '/api/games', '/api/pronunciation']);

function pathFromUrl(url) {
  try { return new URL(url, 'http://localhost').pathname; }
  catch { return String(url || '').split('?')[0]; }
}

const PROFILE_MUTATIONS = new Set(['/api/me', '/api/placement/complete', '/api/plan', '/api/support/claim', '/api/post-signin']);
function notifyProfileMutation(url, method, ownerUid) {
  if (['GET', 'HEAD'].includes(String(method || 'GET').toUpperCase())) return;
  if (!PROFILE_MUTATIONS.has(pathFromUrl(url)) || currentUser()?.uid !== ownerUid) return;
  if (typeof window !== 'undefined' && typeof CustomEvent === 'function') {
    window.dispatchEvent(new CustomEvent('habla:profile-invalidated'));
  }
}

function defaultTimeoutMs(url, method = 'GET') {
  if (String(method || 'GET').toUpperCase() === 'POST' && pathFromUrl(url) === '/api/plan') {
    return PLAN_GENERATION_TIMEOUT_MS;
  }
  return DEFAULT_API_TIMEOUT_MS;
}

function ttsTextRequiredError() {
  const err = new Error('tts_text_required');
  err.status = 400;
  err.code = 'tts_text_required';
  err.body = { error: 'text_required' };
  err.detail = JSON.stringify(err.body);
  return err;
}

function normalizeBinaryBody(url, body) {
  if (pathFromUrl(url) !== '/api/tts') return body;
  const isFormData = typeof FormData !== 'undefined' && body instanceof FormData;
  const isBlob = typeof Blob !== 'undefined' && body instanceof Blob;
  if (!body || typeof body !== 'object' || isFormData || isBlob) return body;
  const text = String(body.text ?? '').trim();
  if (!text) throw ttsTextRequiredError();
  return text === body.text ? body : { ...body, text };
}

function injectTzIntoBody(url, opts) {
  if (!opts || opts.method && opts.method !== 'POST') return opts;
  const path = url.split('?')[0];
  if (!TZ_AWARE_ENDPOINTS.has(path)) return opts;
  const body = opts.body;
  if (!body || typeof body !== 'object' || body instanceof FormData || body instanceof Blob) return opts;
  if (body.tzOffsetMinutes !== undefined) return opts;
  return { ...opts, body: { ...body, tzOffsetMinutes: tzOffsetMinutes() } };
}

function injectTzIntoUrl(url, opts) {
  if (opts && opts.method && opts.method !== 'GET') return url;
  const path = url.split('?')[0];
  if (!TZ_AWARE_ENDPOINTS.has(path)) return url;
  if (url.includes('tz=')) return url;
  return url + (url.includes('?') ? '&' : '?') + 'tz=' + encodeURIComponent(tzOffsetMinutes());
}

// Module-scoped flag — set to true once any request returns 401 so
// long-lived views can stop hammering the server. boot.js clears it after
// a successful re-auth.
let _authBroken = false;
const _authListeners = new Set();
export function isAuthBroken() { return _authBroken; }
export function onAuthBroken(fn) { _authListeners.add(fn); return () => _authListeners.delete(fn); }
function flagAuthBroken(reason) {
  if (_authBroken) return;
  _authBroken = true;
  for (const fn of _authListeners) { try { fn(reason); } catch {} }
}
export function clearAuthBroken() { _authBroken = false; }

export async function api(url, opts = {}) {
  const ownerUid = currentUser()?.uid;
  const requireAuth = requiresAuth(url, opts);
  const quietErrors = opts.silent === true || opts.quietErrors === true || opts.suppressErrorLog === true;
  if (requireAuth) {
    await waitForAuthReady({ timeoutMs: AUTH_READY_TIMEOUT_MS });
    if (!isAuthResolved()) throw new LocalAuthError('auth_not_ready', 0);
    if (!currentUser()) throw new LocalAuthError('auth_required');
  }

  // Offline guard for whitelisted POSTs (vocab/gamification/track). When the
  // browser is offline we stash the request in IndexedDB and return an
  // optimistic { queued: true } payload. lib/offline.js drains the queue on
  // the next 'online' event. Endpoints not in the allowlist still error out
  // normally so streaming/interactive flows can surface the failure to the user.
  if (typeof navigator !== 'undefined' && navigator.onLine === false
      && opts.offlineQueue !== false
      && isQueueableUrl(url, opts.method, opts.body)) {
    // We enqueue the *unprocessed* body (object form) so the replay path can
    // re-inject auth + tz fresh. JSON.stringify happens at replay time.
    const queueId = await enqueue({
      url,
      method: opts.method || 'POST',
      body: opts.body,
      ownerUid: String(currentUser()?.uid || '').trim(),
    });
    if (queueId === null || queueId === undefined) {
      const err = new Error('offline_save_failed');
      err.code = 'offline_save_failed';
      err.status = 0;
      err.body = { error: 'offline_save_failed', queued: false };
      err.detail = JSON.stringify(err.body);
      throw err;
    }
    return {
      queued: true,
      ok: false,
      persisted: false,
      syncStatus: 'pending',
      queueId,
    };
  }

  // Hard timeout to prevent the UI from hanging forever when the network or
  // an upstream provider stalls. Long-running endpoints get endpoint-aware
  // defaults; callers can still override via opts.timeoutMs;
  // pass 0 to disable. If the caller already supplied a signal we chain onto
  // it so AbortController.abort still works for them.
  const timeoutMs = opts.timeoutMs ?? defaultTimeoutMs(url, opts.method);
  const controller = new AbortController();
  const timer = timeoutMs > 0 ? setTimeout(() => controller.abort('timeout'), timeoutMs) : null;
  if (opts.signal) {
    if (opts.signal.aborted) controller.abort(opts.signal.reason);
    else opts.signal.addEventListener('abort', () => controller.abort(opts.signal.reason), { once: true });
  }

  const headers = await authHeaders(opts.headers || {}, { requireAuth });
  const requestOpts = stripInternalOptions(injectTzIntoBody(url, opts));
  url = injectTzIntoUrl(url, requestOpts);
  if (requestOpts.body && typeof requestOpts.body === 'object' && !(requestOpts.body instanceof FormData) && !(requestOpts.body instanceof Blob)) {
    headers['Content-Type'] = 'application/json';
    requestOpts.body = JSON.stringify(requestOpts.body);
  }
  let res;
  try {
    res = await fetch(url, { ...requestOpts, headers, signal: controller.signal });
  } catch (e) {
    if (timer) clearTimeout(timer);
    // Translate AbortError caused by our timeout into a clearly typed error
    // so call sites can show "request timed out" instead of a generic abort.
    if (controller.signal.aborted && controller.signal.reason === 'timeout') {
      const err = new Error('timeout');
      err.status = 0; err.code = 'timeout';
      throw err;
    }
    if (!controller.signal.aborted) {
      const err = new Error('network_error');
      err.status = 0; err.code = 'network_error';
      throw err;
    }
    throw e;
  }
  if (!res.ok) {
    // Capture the full structured body for diagnostics. On 4xx we log the
    // parsed JSON so devtools shows the server's `error` code (e.g.
    // `missing_token` vs `invalid_token` vs `auth_misconfigured`).
    let { detail, parsed } = await readErrorBody(res);
    if (requireAuth && isRefreshableAuthFailure(res.status, parsed)) {
      try {
        const token = await requireAuthToken(true);
        const retryHeaders = { ...headers, Authorization: `Bearer ${token}` };
        res = await fetch(url, { ...requestOpts, headers: retryHeaders, signal: controller.signal });
        if (res.ok) {
          if (timer) clearTimeout(timer);
          notifyProfileMutation(url, opts.method, ownerUid);
          const retryCt = res.headers.get('content-type') || '';
          if (retryCt.includes('json')) return res.json();
          return res;
        }
        ({ detail, parsed } = await readErrorBody(res));
      } catch (e) {
        if (timer) clearTimeout(timer);
        if (e instanceof LocalAuthError) {
          flagAuthBroken(e.code || 'auth_required');
        }
        throw e;
      }
    }
    if (timer) clearTimeout(timer);
    if (res.status >= 400 && res.status < 500) {
      if (!quietErrors) console.warn(`[api] ${res.status} ${url}`, parsed || detail);
      if (res.status === 401) flagAuthBroken(parsed?.error || 'unknown');
    } else if (res.status >= 500) {
      if (!quietErrors) console.warn(`[api] ${res.status} ${url}`, parsed?.error || 'server_error');
    }
    if (res.status === 503 && parsed?.error === 'auth_misconfigured') {
      flagAuthBroken('auth_misconfigured');
    }
    throw httpError(res.status, detail, parsed);
  }
  if (timer) clearTimeout(timer);
  notifyProfileMutation(url, opts.method, ownerUid);
  const ct = res.headers.get('content-type') || '';
  if (ct.includes('json')) return res.json();
  return res;
}

export async function apiStream(url, body, opts = {}) {
  const requireAuth = requiresAuth(url, opts);
  const headers = await authHeaders(
    { 'Content-Type': 'application/json', 'Accept': 'text/event-stream' },
    { requireAuth },
  );
  // Streaming chat is one of the TZ-aware endpoints — inject tzOffsetMinutes
  // so the server can roll the streak over at the user's local midnight.
  if (TZ_AWARE_ENDPOINTS.has(url.split('?')[0]) && body && typeof body === 'object' && body.tzOffsetMinutes === undefined) {
    body = { ...body, tzOffsetMinutes: tzOffsetMinutes() };
  }
  const requestBody = JSON.stringify(body);
  const requestOpts = stripInternalOptions(opts);

  // Hard timeout for the entire streaming operation (connect + body read).
  // Prevents indefinite hangs when the server or AI provider stalls — without
  // this the chat composer stays locked in "sending" mode forever and the
  // user has to reload the page to recover. Pass opts.timeoutMs to override
  // (default 120 s); pass 0 to disable.
  const timeoutMs = opts.timeoutMs ?? 120_000;
  const controller = new AbortController();
  const timer = timeoutMs > 0 ? setTimeout(() => controller.abort('stream_timeout'), timeoutMs) : null;
  // Chain the caller's signal so the stop-generation button and view
  // unmount still propagate to the fetch and body reader.
  if (opts.signal) {
    if (opts.signal.aborted) controller.abort(opts.signal.reason);
    else opts.signal.addEventListener('abort', () => controller.abort(opts.signal.reason), { once: true });
  }

  let res;
  try {
    res = await fetch(url, {
      ...requestOpts,
      method: 'POST',
      headers,
      body: requestBody,
      signal: controller.signal,
    });
  } catch (e) {
    if (timer) clearTimeout(timer);
    if (controller.signal.aborted && controller.signal.reason === 'stream_timeout') {
      const err = new Error('stream_timeout');
      err.status = 0; err.code = 'stream_timeout';
      throw err;
    }
    if (!controller.signal.aborted) {
      const err = new Error('network_error');
      err.status = 0; err.code = 'network_error';
      throw err;
    }
    throw e;
  }
  if (timer) clearTimeout(timer);

  if (!res.ok) {
    let { detail, parsed } = await readErrorBody(res);
    if (requireAuth && isRefreshableAuthFailure(res.status, parsed)) {
      const token = await requireAuthToken(true);
      const retryHeaders = { ...headers, Authorization: `Bearer ${token}` };
      res = await fetch(url, {
        ...requestOpts,
        method: 'POST',
        headers: retryHeaders,
        body: requestBody,
        signal: controller.signal,
      });
      if (res.ok) return res;
      ({ detail, parsed } = await readErrorBody(res));
    }
    if (res.status === 401) flagAuthBroken(parsed?.error || 'unknown');
    throw httpError(res.status, detail, parsed);
  }
  return res;
}

export async function apiBinary(url, body, opts = {}) {
  body = normalizeBinaryBody(url, body);
  const requireAuth = requiresAuth(url, opts);
  const headers = await authHeaders({ 'Content-Type': 'application/json' }, { requireAuth });
  const timeoutMs = opts.timeoutMs ?? 30_000;
  const controller = new AbortController();
  const timer = timeoutMs > 0 ? setTimeout(() => controller.abort('binary_timeout'), timeoutMs) : null;
  if (opts.signal) {
    if (opts.signal.aborted) controller.abort(opts.signal.reason);
    else opts.signal.addEventListener('abort', () => controller.abort(opts.signal.reason), { once: true });
  }
  const requestBody = JSON.stringify(body);
  const requestOpts = stripInternalOptions(opts);
  let res;
  try {
    res = await fetch(url, {
      ...requestOpts,
      method: 'POST',
      headers,
      body: requestBody,
      signal: controller.signal,
    });
  } catch (e) {
    if (timer) clearTimeout(timer);
    if (e?.name === 'AbortError' && controller.signal.reason === 'binary_timeout') {
      const err = new Error('binary_timeout');
      err.status = 0;
      err.code = 'binary_timeout';
      throw err;
    }
    throw e;
  }
  if (timer) clearTimeout(timer);
  if (!res.ok) {
    let { detail, parsed } = await readErrorBody(res);
    if (requireAuth && isRefreshableAuthFailure(res.status, parsed)) {
      const token = await requireAuthToken(true);
      const retryHeaders = { ...headers, Authorization: `Bearer ${token}` };
      res = await fetch(url, {
        ...requestOpts,
        method: 'POST',
        headers: retryHeaders,
        body: requestBody,
        signal: controller.signal,
      });
      if (res.ok) return res;
      ({ detail, parsed } = await readErrorBody(res));
    }
    if (res.status === 401) flagAuthBroken(parsed?.error || 'unknown');
    throw httpError(res.status, detail, parsed);
  }
  return res;
}
