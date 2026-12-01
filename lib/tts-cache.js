// Deterministic TTS audio cache (Firestore-backed).
//
// The catalog audio routes (vocab / practice / game / mission / mastery)
// re-synthesized the same finite, deterministic text on every click of every
// user — same text + voice + model + speed + language always yields the same
// audio, yet every hit re-billed ElevenLabs characters. This module keys the
// audio by exactly those dimensions and serves repeats from Firestore so a
// cache hit costs zero provider credits and zero user quota.
//
// Storage: collection `ttsCache`, doc `v1_<sha256(key parts)>`, audio kept
// as a Firestore Buffer (Blob) under the 1 MiB doc ceiling — we cap stored
// audio at TTS_CACHE_MAX_BYTES (default 768 KiB) and simply skip caching
// anything larger. Lazy TTL via expiresAt; no deletes, no backfills.
//
// Anti-stampede: a fill lease (state pending + leaseUntil) lets concurrent
// misses for the same key wait briefly for the first filler instead of all
// synthesizing at once. If the lease expires (filler died), the next caller
// takes it over.

import { createHash } from 'node:crypto';
import { db } from './firebase-admin.js';
import { FieldValue } from 'firebase-admin/firestore';
import { logWarn } from './logger.js';

export const TTS_CACHE_COLLECTION = 'ttsCache';
export const TTS_CACHE_KEY_VERSION = 'v1';
export const TTS_CACHE_TTL_DEFAULT_DAYS = 30;
export const TTS_CACHE_LEASE_MS = 10_000;
export const TTS_CACHE_MAX_BYTES_DEFAULT = 768 * 1024;
export const TTS_CACHE_GENERIC_MAX_CHARS = 220;

export function ttsCacheEnabled() {
  const raw = String(process.env.ELEVENLABS_TTS_CACHE_ENABLED || '').trim();
  if (/^(0|false|no|off)$/i.test(raw)) return false;
  return true;
}

export function ttsCacheTtlMs() {
  const days = Number(process.env.ELEVENLABS_TTS_CACHE_TTL_DAYS);
  const safe = Number.isFinite(days) && days > 0 ? Math.min(days, 365) : TTS_CACHE_TTL_DEFAULT_DAYS;
  return safe * 24 * 60 * 60 * 1000;
}

export function ttsCacheMaxBytes() {
  const n = Number(process.env.ELEVENLABS_TTS_CACHE_MAX_BYTES);
  return Number.isFinite(n) && n > 0 ? Math.min(Math.floor(n), 900 * 1024) : TTS_CACHE_MAX_BYTES_DEFAULT;
}

function normalizeCacheText(text) {
  return String(text || '').replace(/\s+/g, ' ').trim().toLowerCase();
}

/**
 * Stable cache key over the deterministic synthesis dimensions. previousText
 * is deliberately excluded: it only shapes prosody continuity, and content
 * determinism is what makes the cache correct.
 */
export function ttsCacheKey({ text, voiceId, model, speechSpeed = 1, language = 'en' }) {
  return createHash('sha256')
    .update(JSON.stringify([
      TTS_CACHE_KEY_VERSION,
      normalizeCacheText(text),
      String(voiceId || ''),
      String(model || ''),
      String(speechSpeed ?? 1),
      String(language || 'en'),
    ]))
    .digest('hex');
}

export function ttsCacheDocId(key) {
  return `${TTS_CACHE_KEY_VERSION}_${key}`;
}

export function ttsCacheDocPath(key) {
  return `${TTS_CACHE_COLLECTION}/${ttsCacheDocId(key)}`;
}

/**
 * Read a ready, unexpired entry. Returns { audio, contentType, chars, bytes,
 * route, createdAt } or null. Never throws.
 */
export async function readTtsCache(key, { now = Date.now() } = {}) {
  if (!ttsCacheEnabled()) return null;
  try {
    const snap = await db().doc(ttsCacheDocPath(key)).get();
    if (!snap.exists) return null;
    const data = snap.data() || {};
    if (data.state !== 'ready') return null;
    const expiresAt = Number(data.expiresAt) || 0;
    if (expiresAt && expiresAt <= now) return null;
    const audio = Buffer.isBuffer(data.audio) ? data.audio : Buffer.from(data.audio || '');
    if (!audio.length) return null;
    return {
      audio,
      contentType: data.contentType || 'audio/mpeg',
      chars: Number(data.chars) || 0,
      bytes: audio.length,
      route: data.route || null,
      createdAt: data.createdAt || null,
    };
  } catch (e) {
    logWarn('tts-cache', 'read_failed', { err: e?.message || String(e) });
    return null;
  }
}

/**
 * Transactional fill lease. Returns 'hit' when a ready entry appeared, 'fill'
 * when this caller owns the synthesis lease, or 'wait' when another filler
 * holds a live lease. Never throws — on Firestore trouble we degrade to
 * 'fill' (uncached pass-through).
 */
export async function claimTtsCacheFill(key, { now = Date.now(), leaseMs = TTS_CACHE_LEASE_MS } = {}) {
  if (!ttsCacheEnabled()) return 'fill';
  try {
    const ref = db().doc(ttsCacheDocPath(key));
    return await db().runTransaction(async (tx) => {
      const snap = await tx.get(ref);
      const data = snap.exists ? (snap.data() || {}) : {};
      const expiresAt = Number(data.expiresAt) || 0;
      if (data.state === 'ready' && (!expiresAt || expiresAt > now)) return 'hit';
      const leaseUntil = Number(data.leaseUntil) || 0;
      if (data.state === 'pending' && leaseUntil > now) return 'wait';
      tx.set(ref, {
        state: 'pending',
        leaseUntil: now + leaseMs,
        leaseTakenAt: FieldValue.serverTimestamp(),
      }, { merge: true });
      return 'fill';
    });
  } catch (e) {
    logWarn('tts-cache', 'claim_failed', { err: e?.message || String(e) });
    return 'fill';
  }
}

/** Poll briefly for a concurrent filler to finish (anti-stampede wait). */
export async function waitForTtsCache(key, { attempts = 4, delayMs = 250, now = Date.now() } = {}) {
  for (let i = 0; i < attempts; i++) {
    await new Promise((resolve) => setTimeout(resolve, delayMs));
    const entry = await readTtsCache(key, { now: Date.now() });
    if (entry) return entry;
  }
  return null;
}

/**
 * Persist synthesized audio. Skips (returns false) when disabled, over the
 * byte cap, or on Firestore failure — a cache write must never break audio.
 */
export async function storeTtsCache(key, { audio, contentType = 'audio/mpeg', route, chars, now = Date.now() } = {}) {
  if (!ttsCacheEnabled()) return false;
  const buffer = Buffer.isBuffer(audio) ? audio : Buffer.from(audio || '');
  if (!buffer.length || buffer.length > ttsCacheMaxBytes()) return false;
  try {
    await db().doc(ttsCacheDocPath(key)).set({
      state: 'ready',
      audio: buffer,
      contentType: String(contentType).slice(0, 60),
      route: route ? String(route).slice(0, 40) : null,
      chars: Math.max(0, Math.floor(Number(chars) || 0)),
      bytes: buffer.length,
      createdAt: FieldValue.serverTimestamp(),
      storedAtMs: now,
      expiresAt: now + ttsCacheTtlMs(),
      leaseUntil: 0,
    }, { merge: true });
    return true;
  } catch (e) {
    logWarn('tts-cache', 'store_failed', { err: e?.message || String(e), bytes: buffer.length });
    return false;
  }
}

/** Release a fill lease when synthesis failed so the next caller can retry. */
export async function releaseTtsCacheFill(key) {
  try {
    await db().doc(ttsCacheDocPath(key)).set({ state: 'free', leaseUntil: 0 }, { merge: true });
  } catch {
    /* best effort — the lease expires on its own */
  }
}
