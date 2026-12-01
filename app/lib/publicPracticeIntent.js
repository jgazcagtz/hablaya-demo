import { getPublicPracticeIntent } from '../../lib/public-practice-registry.js';

export const PUBLIC_PRACTICE_STORAGE_KEY = 'habla.publicPracticeIntent.v1';
export const PUBLIC_PRACTICE_TTL_MS = 24 * 60 * 60 * 1000;
const storage = () => { try { return globalThis.sessionStorage; } catch { return null; } };
const write = (value, store) => { try { store?.setItem(PUBLIC_PRACTICE_STORAGE_KEY, JSON.stringify(value)); } catch {} return value; };

function onboardingHashParams(url) {
  if (url.pathname !== '/app.html') return null;
  const hash = url.hash.slice(1);
  const queryAt = hash.indexOf('?');
  if (queryAt < 0 || hash.slice(0, queryAt) !== 'onboarding') return null;
  return new URLSearchParams(hash.slice(queryAt + 1));
}

export function clearPublicPracticeIntent({ store = storage() } = {}) {
  try { store?.removeItem(PUBLIC_PRACTICE_STORAGE_KEY); } catch {}
}

export function getPendingPublicPracticeIntent({ now = Date.now(), store = storage(), includeLaunched = false } = {}) {
  try {
    const value = JSON.parse(store?.getItem(PUBLIC_PRACTICE_STORAGE_KEY) || 'null');
    const definition = getPublicPracticeIntent(value?.id);
    if (!definition || value.version !== 1 || !Number.isFinite(value?.capturedAt) || value.capturedAt > now
      || !/^[a-zA-Z0-9._:-]{8,100}$/.test(value.launchKey || '')
      || typeof value.ownerUid !== 'string' || value.ownerUid.length > 128
      || (value.runId && !/^practice-[a-zA-Z0-9._:-]{1,110}$/.test(value.runId))
      || value.targetLanguage !== definition.targetLanguage) {
      clearPublicPracticeIntent({ store }); return null;
    }
    // Keep the expired timestamp as a tombstone so reloading the same URL
    // cannot turn an expired intent into another 24-hour intent.
    if (now - value.capturedAt >= PUBLIC_PRACTICE_TTL_MS) return null;
    if (value.runId && !includeLaunched) return null;
    return { ...value, definition };
  } catch { clearPublicPracticeIntent({ store }); return null; }
}

export function capturePublicPracticeIntent(url, { now = Date.now(), store = storage(), origin = globalThis.location?.origin || 'https://hablaya.cloud' } = {}) {
  let parsed;
  try { parsed = new URL(url, origin); } catch { return null; }
  if (parsed.origin !== origin || !['/', '/index.html', '/app.html'].includes(parsed.pathname)) return null;
  const hashParams = onboardingHashParams(parsed);
  const queryId = parsed.searchParams.get('practice');
  const hashId = hashParams?.get('practice');
  if (queryId && hashId && queryId !== hashId) return null;
  const params = parsed.searchParams.has('practice') ? parsed.searchParams : hashParams;
  const definition = getPublicPracticeIntent(params?.get('practice'));
  if (!definition || [parsed.searchParams, hashParams].some(candidate => candidate?.has('target')
    && candidate.get('target') !== definition.targetLanguage)) return null;
  try {
    const previous = JSON.parse(store?.getItem(PUBLIC_PRACTICE_STORAGE_KEY) || 'null');
    if (previous?.id === definition.id && Number.isFinite(previous.capturedAt)
      && now - previous.capturedAt >= PUBLIC_PRACTICE_TTL_MS) return null;
  } catch {}
  const existing = getPendingPublicPracticeIntent({ now, store, includeLaunched: true });
  if (existing?.id === definition.id) return existing;
  const locale = params?.get('lang') || parsed.searchParams.get('lang') || hashParams?.get('lang') || '';
  return write({ id: definition.id, version: 1, capturedAt: now,
    targetLanguage: definition.targetLanguage, displayLocale: /^[a-z]{2}$/.test(locale) ? locale : '',
    launchKey: globalThis.crypto?.randomUUID?.() || `${now}-${Math.random().toString(36).slice(2)}`,
    runId: '', ownerUid: '',
  }, store);
}

export function bindPublicPracticeOwner(uid, options = {}) {
  const pending = getPendingPublicPracticeIntent({ ...options, includeLaunched: true });
  if (!pending || !uid) return pending;
  if (pending.ownerUid && pending.ownerUid !== uid) { clearPublicPracticeIntent(options); return null; }
  const { definition, ...value } = pending;
  const owned = write({ ...value, ownerUid: uid }, options.store || storage());
  // Persist only the portable record, but preserve the hydrated return contract
  // consumed by the real onboarding/Today component.
  return { ...owned, definition };
}

export function markPublicPracticeLaunched(runId, { uid, ...options } = {}) {
  const pending = bindPublicPracticeOwner(uid, options);
  if (!pending || typeof runId !== 'string' || !/^practice-[a-zA-Z0-9._:-]{1,110}$/.test(runId)) return null;
  const { definition, ...value } = pending;
  return write({ ...value, runId }, options.store || storage());
}

export function captureAndStripPublicPracticeIntent(location, history, options = {}) {
  const pending = capturePublicPracticeIntent(location.href, options);
  const clean = new URL(location.href);
  let changed = false;
  if (clean.searchParams.has('practice')) {
    clean.searchParams.delete('practice');
    changed = true;
  }
  const hashParams = onboardingHashParams(clean);
  if (hashParams?.has('practice')) {
    hashParams.delete('practice');
    clean.hash = `onboarding${hashParams.size ? `?${hashParams}` : ''}`;
    changed = true;
  }
  if (changed) history.replaceState(history.state, '', `${clean.pathname}${clean.search}${clean.hash}`);
  return pending;
}
