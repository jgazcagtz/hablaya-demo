// Lightweight client-side analytics: queues events, batches them to /api/track
// every 1.5s (and on page hide), and retries briefly while auth/network state
// settles. Delivery is bounded and idempotent, and analytics never blocks UX.
//
// NOTE: do NOT import from ./errors.js — that module routes ALL telemetry
// through trackEvent (here), which would create an infinite loop on failure.
// Failures here stay silent by design; the optional dev-only console.warn
// below is gated on window.__habla.debug.

import { currentUser, getIdToken, onAuthChanged } from '../auth.js';
import '../acquisition-context.js';
import {
  createAnalyticsDeliveryQueue,
  createAnalyticsEventId,
  createScopedAnalyticsMarkerKey,
  sanitizeAnalyticsMeta,
  shouldForwardToGa4,
} from '/lib/analytics-events.js';

const DELIVERY_QUEUE = createAnalyticsDeliveryQueue({
  maxSize: 100,
  maxAttempts: 6,
  maxAgeMs: 30_000,
});
const GA_ID = 'G-F084C7YSJJ';
const ENTRY_SOURCE_KEY = 'habla.entrySource';
const ACQUISITION_KEY = 'habla.acquisition.v1';
const ACQUISITION_TTL_MS = 30 * 60 * 1000;
const UTM_KEYS = ['utm_source', 'utm_medium', 'utm_campaign', 'utm_content', 'utm_term'];
const LS_FIRST_PRACTICE_START = 'habla.activation.firstPracticeStart';
const LS_FIRST_PRACTICE_COMPLETE = 'habla.activation.firstPracticeComplete';
const FIRST_PRACTICE_START_EVENTS = new Set([
  'chat_turn_start',
  'game_opened',
  'lesson_start',
  'mission_started',
  'practice_mixed_opened',
  'practice_scenario_open',
  'voice2_session_start',
]);
const FIRST_PRACTICE_COMPLETE_EVENTS = new Set([
  'chat_turn_complete',
  'game_completed',
  'lesson_complete',
  'mission_completed',
  'practice_mixed_completed',
  'voice2_session_completed',
]);

let flushTimer = null;
let flushing = false;
let gaLoaderScheduled = false;

function scheduleGaLoader() {
  if (typeof window === 'undefined' || isInternalTrafficHost() || analyticsNetworkDenied() || gaLoaderScheduled || document.getElementById('habla-gtag-js')) return;
  gaLoaderScheduled = true;
  const load = () => {
    if (document.getElementById('habla-gtag-js')) return;
    const script = document.createElement('script');
    script.id = 'habla-gtag-js';
    script.async = true;
    script.src = `https://www.googletagmanager.com/gtag/js?id=${GA_ID}`;
    document.head.appendChild(script);
  };
  let started = false;
  let fallbackTimer = null;
  const start = () => {
    if (started || analyticsNetworkDenied()) return;
    started = true;
    if (fallbackTimer) clearTimeout(fallbackTimer);
    load();
  };
  fallbackTimer = setTimeout(start, 1000);
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', start, { once: true });
  } else {
    queueMicrotask(start);
  }
}

function devWarn(label, err) {
  if (typeof window === 'undefined' || !window.__habla?.debug) return;
  console.warn(`[analytics] ${label}`, err);
}

// Loopback development traffic must never reach the production collector.
// Local runs wrote into the real analytics property (six `127.0.0.1` sessions
// in September 2026 alone) and skewed every downstream metric.
function isInternalTrafficHost() {
  if (typeof location === 'undefined') return false;
  const host = String(location.hostname || '').toLowerCase();
  return host === 'localhost' || host === '127.0.0.1' || host === '::1' || host === '[::1]'
    || host.endsWith('.localhost');
}

function scheduleFlush() {
  if (flushTimer || flushing) return;
  flushTimer = setTimeout(() => { flushTimer = null; flush().catch((err) => devWarn('scheduled_flush', err)); }, 1500);
}

function cleanValue(value, maxLength = 120) {
  return String(value || '').replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, maxLength);
}

function safeCampaignValue(value) {
  if (!['string', 'number'].includes(typeof value)) return '';
  const candidate = String(value).trim();
  if (!candidate || candidate.length > 64) return '';
  if (/[\u0000-\u001f\u007f@/?#&=\\:{}<>\[\]|"';,%]/.test(candidate)) return '';
  if (!/^[A-Za-z0-9]+(?:[ ._-][A-Za-z0-9]+)*$/.test(candidate)) return '';
  if (/^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(candidate)) return '';
  if (/^\d{12,}$/.test(candidate) || /^[0-9a-f]{20,}$/i.test(candidate)) return '';
  if (/^(?:sk|pk|api|token|secret|auth|session)[_-][A-Za-z0-9_-]{8,}$/i.test(candidate)) return '';
  if (/^[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}$/.test(candidate)) return '';
  const suspicious = candidate.split(/[ ._-]/).some((chunk) => (
    chunk.length >= 20
    && /[A-Za-z]/.test(chunk)
    && /\d/.test(chunk)
    && (/[a-z]/.test(chunk) && /[A-Z]/.test(chunk) || new Set(chunk.toLowerCase()).size >= 14)
  ));
  return suspicious ? '' : candidate;
}

function analyticsNetworkDenied() {
  const nav = typeof window !== 'undefined' ? window.navigator || {} : {};
  const denied = nav.globalPrivacyControl === true || nav.doNotTrack === '1';
  if (denied) { window.HablaAcquisition?.clearPendingSignup(); window.HablaAcquisition?.clearAiOutbound(); }
  return denied;
}

function deviceCategory() {
  if (typeof window === 'undefined') return 'desktop';
  const nav = window.navigator || {};
  const ua = String(nav.userAgent || '').toLowerCase();
  const width = Math.max(Number(window.innerWidth) || 0, Number(window.screen?.width) || 0);
  if (/ipad|tablet/.test(ua) || (/android/.test(ua) && !/mobile/.test(ua))) return 'tablet';
  if (nav.userAgentData?.mobile === true) return 'mobile';
  if (/iphone|ipod|mobile/.test(ua)) return 'mobile';
  if (width > 0 && width < 768) return 'mobile';
  if (width > 0 && width < 1024) return 'tablet';
  return 'desktop';
}

function safeLanguage(value) {
  const normalized = cleanValue(value, 20).replace(/_/g, '-').toLowerCase();
  return /^[a-z]{2,3}(?:-[a-z0-9]{2,8})?$/.test(normalized) ? normalized : '';
}

function onboardingTarget(url) {
  return window.HablaAcquisition?.parseEntry(url, window.location.href)?.target || '';
}

function contentMeta(path, documentLanguage = '') {
  const parts = String(path || '/').split('/').filter(Boolean);
  const lang = safeLanguage(documentLanguage);
  if (parts[0] === 'blog') {
    const blogLang = safeLanguage(parts[1]);
    return {
      content_type: parts[2] ? 'blog_article' : (blogLang ? 'blog_hub' : 'blog_index'),
      content_slug: cleanValue(parts[2] || '', 100),
      content_locale: blogLang || lang,
      target_language: blogLang,
    };
  }
  if (parts[0] === 'learn') {
    const learnLang = safeLanguage(parts[1]);
    return { content_type: 'learn_hub', content_slug: '', content_locale: lang, target_language: learnLang };
  }
  if (parts[0] === 'app.html') {
    return { content_type: 'app', content_slug: '', content_locale: lang, target_language: '' };
  }
  return {
    content_type: parts.length ? 'public_page' : 'landing',
    content_slug: cleanValue(parts[0] || 'home', 100),
    content_locale: lang,
    target_language: '',
  };
}

function safePath(value, fallback = '/') {
  try {
    return cleanValue(new URL(String(value || fallback), window.location.origin).pathname || fallback, 160) || fallback;
  } catch {
    return fallback;
  }
}

function safeRoute(value) {
  let candidate = String(value || '');
  try { candidate = new URL(candidate, window.location.origin).hash || candidate; } catch {}
  const route = candidate.replace(/^#/, '').split('?')[0].trim().toLowerCase();
  return /^[a-z][a-z0-9_-]{0,39}$/.test(route) ? route : '';
}

function normalizeEntrySource(parsed = {}) {
  const normalized = {
    entry_source: cleanValue(parsed.entry_source || parsed.surface, 40),
    surface: cleanValue(parsed.surface || parsed.entry_source, 40),
    source_path: safePath(parsed.source_path || parsed.landing_path || '/'),
    source_route: safeRoute(parsed.source_route || parsed.source_path),
    lang: safeLanguage(parsed.lang),
    landing_path: safePath(parsed.landing_path || parsed.source_path || '/'),
    content_type: cleanValue(parsed.content_type, 40),
    content_slug: cleanValue(parsed.content_slug, 100),
    content_locale: safeLanguage(parsed.content_locale),
    target_language: safeLanguage(parsed.target_language || parsed.targetLanguage),
    referrer_host: /^[a-z0-9.-]{1,100}$/i.test(String(parsed.referrer_host || '')) ? String(parsed.referrer_host).toLowerCase() : '',
    device_category: ['mobile', 'tablet', 'desktop'].includes(parsed.device_category)
      ? parsed.device_category
      : deviceCategory(),
    ts: Number(parsed.ts || 0),
  };
  for (const key of UTM_KEYS) {
    const value = safeCampaignValue(parsed[key]);
    if (value) normalized[key] = value;
  }
  return normalized;
}

function safeReferrerHost() {
  try {
    return cleanValue(new URL(document.referrer || '').hostname.replace(/^www\./, '').toLowerCase(), 100);
  } catch {
    return '';
  }
}

function acquisitionChannel(context = {}) {
  return window.HablaAcquisition?.channelFromContext(context) || { source: '(not set)', medium: '(not set)' };
}

function acquisitionEventMeta(context = {}) {
  const meta = {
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
  for (const key of UTM_KEYS) {
    if (context[key]) meta[key] = context[key];
  }
  return meta;
}

function readStoredJson(storage, key) {
  try {
    const parsed = JSON.parse(storage?.getItem(key) || 'null');
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

function browserStorage(name) {
  if (typeof window === 'undefined') return null;
  try { return window[name] || null; } catch { return null; }
}

function readLegacyEntrySource(now = Date.now()) {
  if (typeof window === 'undefined') return null;
  const sessionStore = browserStorage('sessionStorage');
  const sessionEntry = readStoredJson(sessionStore, ENTRY_SOURCE_KEY);
  if (sessionEntry && now - Number(sessionEntry.ts || 0) <= ACQUISITION_TTL_MS) {
    const normalized = normalizeEntrySource(sessionEntry);
    try { sessionStore?.setItem(ENTRY_SOURCE_KEY, JSON.stringify(normalized)); } catch {}
    return normalized;
  }
  if (sessionEntry) {
    try { sessionStore?.removeItem(ENTRY_SOURCE_KEY); } catch {}
  }

  // One-way migration for visitors who clicked a public CTA before the
  // session-scoped attribution contract shipped. Never refresh localStorage.
  const localStore = browserStorage('localStorage');
  const legacyEntry = readStoredJson(localStore, ENTRY_SOURCE_KEY);
  try { localStore?.removeItem(ENTRY_SOURCE_KEY); } catch {}
  if (!legacyEntry || now - Number(legacyEntry.ts || 0) > ACQUISITION_TTL_MS) return null;
  const normalized = normalizeEntrySource(legacyEntry);
  try { sessionStore?.setItem(ENTRY_SOURCE_KEY, JSON.stringify(normalized)); } catch {}
  return normalized;
}

function writeAcquisitionContext(context) {
  try { browserStorage('sessionStorage')?.setItem(ACQUISITION_KEY, JSON.stringify(context)); } catch {}
}

function normalizeAcquisitionDeliveryFlags(context) {
  if (!context || typeof context !== 'object') return context;
  if (context.entry_sent === true && typeof context.ga_entry_sent !== 'boolean') context.ga_entry_sent = true;
  delete context.entry_sent;
  context.ga_entry_sent = context.ga_entry_sent === true;
  context.first_party_entry_sent = context.first_party_entry_sent === true;
  return context;
}

function ensureAcquisitionContext() {
  if (typeof window === 'undefined') return null;
  const now = Date.now();
  const sessionStore = browserStorage('sessionStorage');
  let context = readStoredJson(sessionStore, ACQUISITION_KEY);
  if (context && Number(context.expires_at || 0) <= now) {
    try { sessionStore?.removeItem(ACQUISITION_KEY); } catch {}
    context = null;
  }

  const legacy = readLegacyEntrySource(now);
  let currentUrl;
  try { currentUrl = new URL(window.location.href); } catch { currentUrl = new URL('/app.html', window.location.origin); }
  const currentTarget = onboardingTarget(currentUrl);
  if (context) {
    normalizeAcquisitionDeliveryFlags(context);
    for (const key of UTM_KEYS) {
      const value = safeCampaignValue(context[key]);
      if (value) context[key] = value;
      else delete context[key];
    }
    if (currentTarget) context.target_language = currentTarget;
    else if (!context.target_language) context.target_language = safeLanguage(legacy?.target_language || legacy?.targetLanguage);
    const channel = acquisitionChannel(context);
    if (!context.original_source) context.original_source = context.source || '';
    if (!context.original_medium) context.original_medium = context.medium || '';
    Object.assign(context, channel, window.HablaAcquisition?.aiAssistance(safeReferrerHost()));
    if (!['mobile', 'tablet', 'desktop'].includes(context.device_category)) context.device_category = deviceCategory();
    context.expires_at = now + ACQUISITION_TTL_MS;
    writeAcquisitionContext(context);
    return context;
  }

  const landingPath = safePath(legacy?.landing_path || legacy?.source_path || currentUrl.pathname);
  const page = contentMeta(landingPath, legacy?.content_locale || legacy?.lang || document.documentElement?.lang);
  context = {
    landing_path: landingPath,
    content_type: cleanValue(legacy?.content_type, 40) || page.content_type,
    content_slug: cleanValue(legacy?.content_slug, 100) || page.content_slug,
    content_locale: safeLanguage(legacy?.content_locale || legacy?.lang) || page.content_locale,
    target_language: currentTarget || safeLanguage(legacy?.target_language || legacy?.targetLanguage) || page.target_language,
    referrer_host: cleanValue(legacy?.referrer_host, 100) || safeReferrerHost(),
    device_category: ['mobile', 'tablet', 'desktop'].includes(legacy?.device_category)
      ? legacy.device_category
      : deviceCategory(),
    started_at: now,
    expires_at: now + ACQUISITION_TTL_MS,
    ga_entry_sent: false,
    first_party_entry_sent: false,
  };
  for (const key of UTM_KEYS) {
    const value = safeCampaignValue(legacy?.[key] || currentUrl.searchParams.get(key));
    if (value) context[key] = value;
  }
  const channel = acquisitionChannel(context);
  context.original_source = context.utm_source || context.referrer_host || '(direct)';
  context.original_medium = context.utm_medium || channel.medium;
  Object.assign(context, channel, window.HablaAcquisition?.aiAssistance(context.referrer_host));
  writeAcquisitionContext(context);
  return context;
}

function entrySourceMeta() {
  if (typeof window === 'undefined') return {};
  try {
    const parsed = readLegacyEntrySource() || {};
    const acquisition = acquisitionEventMeta(ensureAcquisitionContext() || {});
    return sanitizeAnalyticsMeta({
      ...acquisition,
      entry_source: parsed.entry_source || parsed.surface || '',
      source_path: parsed.source_path || '',
      source_route: parsed.source_route || '',
      lang: parsed.lang || '',
      surface: parsed.surface || '',
    });
  } catch {
    return {};
  }
}

function withEntrySource(type, meta) {
  if (!shouldForwardToGa4(type) && !String(type).startsWith('onboarding_') && !String(type).startsWith('first_practice_')) {
    return meta;
  }
  return { ...entrySourceMeta(), ...meta };
}

function maybeEmitAcquisitionEntry() {
  const context = ensureAcquisitionContext();
  if (!context || context.first_party_entry_sent) return;
  const sendToGa4 = !context.ga_entry_sent && !analyticsNetworkDenied();
  context.first_party_entry_sent = true;
  if (sendToGa4) context.ga_entry_sent = true;
  writeAcquisitionContext(context);
  enqueueEvent('acquisition_entry', acquisitionEventMeta(context), { skipGa4: !sendToGa4 });
}

function maybeEmitLearningReminderCtaOpen() {
  if (typeof window === 'undefined') return;
  try {
    const url = new URL(window.location.href);
    const reason = url.searchParams.get('lr_reason');
    if (!['due_review', 'resumable_mission', 'weekly_plan'].includes(reason)) return;
    url.searchParams.delete('lr_reason');
    window.history.replaceState(window.history.state, '', `${url.pathname}${url.search}${url.hash}`);
    enqueueEvent('learning_reminder_cta_opened', {
      reason,
      surface: 'email',
      route: String(url.hash || '#today').slice(1).split('?')[0] || 'today',
      result: 'opened',
    });
  } catch {}
}

function sendGa4(type, meta) {
  if (analyticsNetworkDenied()) return;
  if (typeof window === 'undefined' || typeof window.gtag !== 'function') return;
  if (!shouldForwardToGa4(type)) return;
  try {
    window.gtag('event', type, sanitizeAnalyticsMeta(meta, { forGa4: true }));
  } catch (err) {
    devWarn('ga4_failed', err);
  }
}

function markOnce(key) {
  if (typeof window === 'undefined') return true;
  const scopedKey = createScopedAnalyticsMarkerKey(key, currentUser()?.uid);
  // If auth or storage is unavailable, let the server's atomic create remain
  // authoritative instead of silently losing an activation milestone.
  if (!scopedKey) return true;
  try {
    if (window.localStorage?.getItem(scopedKey) === '1') return false;
    window.localStorage?.setItem(scopedKey, '1');
    return true;
  } catch {
    return true;
  }
}

function eventSurface(type, meta) {
  if (meta?.surface) return meta.surface;
  if (type.startsWith('voice2_')) return 'voice';
  if (type.startsWith('chat_')) return 'chat';
  if (type.startsWith('practice_')) return 'practice';
  if (type.startsWith('game_')) return 'games';
  if (type.startsWith('lesson_')) return 'lesson';
  return type.split('_')[0] || 'app';
}

function enqueueEvent(type, meta = {}, { skipGa4 = false } = {}) {
  const safeMeta = withEntrySource(type, sanitizeAnalyticsMeta(meta));
  if (!skipGa4) sendGa4(type, safeMeta);
  DELIVERY_QUEUE.enqueue({
    id: createAnalyticsEventId(),
    type,
    meta: safeMeta,
    ts: new Date().toISOString(),
  });
  scheduleFlush();
  if (type === 'first_practice_complete' && typeof window !== 'undefined') {
    queueMicrotask(() => window.dispatchEvent(new CustomEvent('habla:first-practice-complete', {
      detail: safeMeta,
    })));
  }
  return safeMeta;
}

function maybeTrackFirstPractice(type, meta) {
  // Explicit milestones are gated before enqueueEvent in trackEvent. Keeping
  // the gate there prevents the original event from leaking through first.
  if (type === 'first_practice_start' || type === 'first_practice_complete') return;
  if (FIRST_PRACTICE_START_EVENTS.has(type) && markOnce(LS_FIRST_PRACTICE_START)) {
    enqueueEvent('first_practice_start', {
      ...meta,
      surface: eventSurface(type, meta),
      result: 'started',
    });
  }
  if (FIRST_PRACTICE_COMPLETE_EVENTS.has(type) && markOnce(LS_FIRST_PRACTICE_COMPLETE)) {
    enqueueEvent('first_practice_complete', {
      ...meta,
      surface: eventSurface(type, meta),
      result: 'completed',
    });
  }
}

async function flush() {
  if (analyticsNetworkDenied() || flushing || !DELIVERY_QUEUE.size) return;
  flushing = true;
  // Drain up to 50 events per call (server hard cap).
  const batch = DELIVERY_QUEUE.take(50);
  try {
    const owner = currentUser()?.uid;
    const token = await getIdToken();
    if (!token) {
      DELIVERY_QUEUE.retry(batch);
      return;
    }
    if (analyticsNetworkDenied() || currentUser()?.uid !== owner) throw new Error('auth_changed');
    const eligible = batch.filter(event => event.type !== 'sign_up' || !event.accountScope || window.HablaAcquisition?.matchesSignupOwner(event, owner));
    if (!eligible.length) { DELIVERY_QUEUE.acknowledge(batch); return; }
    const response = await fetch('/api/track', {
      method: 'POST',
      keepalive: true, // best-effort delivery during page unload
      headers: {
        'Content-Type': 'application/json',
        'Authorization': 'Bearer ' + token,
      },
      body: JSON.stringify({
        events: eligible.map(({ attempts: _attempts, queuedAt: _queuedAt, accountScope: _scope, ...event }) => event),
      }),
    });
    if (!response.ok) throw new Error(`track_http_${response.status}`);
    DELIVERY_QUEUE.acknowledge(batch);
    for (const event of eligible) if (event.type === 'sign_up') window.HablaAcquisition?.acknowledgeSignup(event.id, owner);
  } catch (err) {
    DELIVERY_QUEUE.retry(batch);
    devWarn('flush_failed', err);
  } finally {
    flushing = false;
    if (DELIVERY_QUEUE.size) scheduleFlush();
  }
}

// Voice/mobile triage needs to know where a failure happened. Decorate voice
// and voice-error events with coarse device classes; explicit meta wins.
const VOICE_DEVICE_EVENT_RE = /^(voice2_|error_tts|error_voice)/;

function voiceDeviceMeta() {
  if (typeof navigator === 'undefined') return {};
  const ua = String(navigator.userAgent || '');
  const iPad = navigator.platform === 'MacIntel' && (navigator.maxTouchPoints || 0) > 1;
  const isIos = /iPhone|iPad|iPod/.test(ua) || iPad;
  const meta = {
    os: isIos ? 'ios' : /Android/.test(ua) ? 'android' : /Windows/.test(ua) ? 'windows' : /Mac/.test(ua) ? 'macos' : /Linux/.test(ua) ? 'linux' : 'other',
    browser: /Edg\//.test(ua) ? 'edge' : /OPR\//.test(ua) ? 'opera' : /SamsungBrowser/.test(ua) ? 'samsung' : /Chrome\//.test(ua) ? 'chrome' : /Firefox\//.test(ua) ? 'firefox' : /Safari\//.test(ua) ? 'safari' : 'other',
    engine: /Chrome|Edg|OPR|SamsungBrowser/.test(ua) ? 'blink' : /Firefox/.test(ua) ? 'gecko' : /Safari/.test(ua) ? 'webkit' : 'other',
  };
  // Triage pairs every voice failure with the exact deployed build; the iOS
  // release separates e.g. iOS 17 play()-promise quirks from iOS 18 ones.
  const buildId = typeof document !== 'undefined' && document.documentElement?.dataset?.buildId;
  if (buildId) meta.build = String(buildId).slice(0, 32);
  if (isIos) {
    const version = (ua.match(/OS (\d+[_\d]+)/) || [])[1];
    if (version) meta.iosVersion = version.replace(/_/g, '.');
  }
  return meta;
}

function withVoiceDeviceMeta(type, meta) {
  return VOICE_DEVICE_EVENT_RE.test(type) ? { ...voiceDeviceMeta(), ...meta } : meta;
}

/**
 * Track a single event.
 * @param {string} type One of the ALLOWED_TYPES on the server.
 * @param {object} [meta] Small primitive map (will be string-coerced).
 */
export function trackEvent(type, meta = {}) {
  if (isInternalTrafficHost()) return;
  if (analyticsNetworkDenied()) return;
  if (typeof type !== 'string' || !type) return;
  if (type === 'first_practice_start' && !markOnce(LS_FIRST_PRACTICE_START)) return;
  if (type === 'first_practice_complete' && !markOnce(LS_FIRST_PRACTICE_COMPLETE)) return;
  const safeMeta = enqueueEvent(type, withVoiceDeviceMeta(type, meta));
  maybeTrackFirstPractice(type, safeMeta);
}

// Best-effort flush on page hide (keepalive lets fetch survive unload).
if (typeof window !== 'undefined') {
  let availabilitySync = false;
  const restoreSignup = () => {
    if (analyticsNetworkDenied()) return;
    const event = window.HablaAcquisition?.pendingSignup(currentUser()?.uid);
    if (event && DELIVERY_QUEUE.enqueue({ ...event, meta: sanitizeAnalyticsMeta(event.meta) })) scheduleFlush();
    const owner = currentUser()?.uid;
    if (!availabilitySync && owner && window.HablaAcquisition?.pendingSignupAvailability(owner)) {
      availabilitySync = true;
      import('./postSignin.js').then(({ postSignin }) => postSignin(
        () => currentUser()?.uid === owner ? getIdToken() : null, {}, { signupOwner: owner },
      )).catch(err => devWarn('availability_sync', err)).finally(() => { availabilitySync = false; });
    }
  };
  onAuthChanged((user) => {
    if (user) restoreSignup();
    else window.HablaAcquisition?.clearPendingSignup();
  });
  window.addEventListener('online', restoreSignup);
  window.addEventListener('pageshow', restoreSignup);
  scheduleGaLoader();
  maybeEmitAcquisitionEntry();
  maybeEmitLearningReminderCtaOpen();
  window.addEventListener('pagehide', () => { flush().catch((err) => devWarn('pagehide_flush', err)); });
  window.addEventListener('beforeunload', () => { flush().catch((err) => devWarn('beforeunload_flush', err)); });
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') flush().catch((err) => devWarn('visibility_flush', err));
  });
}
