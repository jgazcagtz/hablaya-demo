// Cost-guarded TTS orchestration shared by /api/tts and the catalog audio
// routes (vocab / practice / game / mission / mastery).
//
// One entry point, beginGuardedTts(), owns the full billing decision:
//   1. Deterministic cache first (lib/tts-cache.js). A hit serves stored
//      audio and consumes ZERO ElevenLabs credits, zero user quota and zero
//      account budget.
//   2. On a miss, charge the ACCOUNT day budget (rejecting with a typed
//      AccountBudgetError before any provider dispatch when exhausted), then
//      the per-user tts_chars_daily bucket with the budget-derived cap
//      (refund the account charge if the user rejects).
//   3. pipeGuardedTts() streams the provider body while tee-collecting it:
//      a completed stream stores the cache entry; a client disconnect
//      mid-stream (the synthesize-ahead barge-in path) cancels the upstream
//      synthesis and refunds the user's chars — the audio was never heard.
//
// Failure philosophy mirrors the repo's existing refund rules: provider-side
// failures (fetch/upstream errors) refund user AND account (never billed);
// user-side aborts refund the USER only (ElevenLabs bills the request chars
// regardless); misconfiguration (missing voice id) refunds nothing.

import { Readable } from 'node:stream';
import { consume, RateLimitError } from './ratelimit.js';
import {
  AccountBudgetError,
  consumeElevenLabsChars,
  recordElevenLabsRouteCounter,
  refundElevenLabsChars,
  resolveElevenLabsDailyCharBudget,
  resolveTtsCharsDailyLimit,
  ttsAccountChargeUnits,
} from './account-budget.js';
import {
  TTS_CACHE_GENERIC_MAX_CHARS,
  claimTtsCacheFill,
  readTtsCache,
  releaseTtsCacheFill,
  storeTtsCache,
  ttsCacheEnabled,
  ttsCacheKey,
  waitForTtsCache,
} from './tts-cache.js';
import { resolveTtsRequestMeta } from './elevenlabs.js';
import { logWarn } from './logger.js';

// Catalog routes speak finite, deterministic content — anything up to this
// many chars is worth caching.
export const TTS_CATALOG_CACHE_MAX_CHARS = 600;

/** Honest Retry-After hint for day-scoped budget 429s (next UTC midnight). */
export function retryAfterSecondsUntilUtcMidnight(now = new Date()) {
  const next = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1, 0, 0, 0, 0);
  return Math.max(60, Math.floor((next - now.getTime()) / 1000));
}

function cacheEligibility({ text, catalog = false, wantTimestamps = false, previousText = '' }) {
  if (!ttsCacheEnabled()) return { eligible: false, reason: 'disabled' };
  const chars = String(text || '').length;
  if (wantTimestamps) return { eligible: false, reason: 'timestamps' };
  if (catalog) return chars > 0 && chars <= TTS_CATALOG_CACHE_MAX_CHARS
    ? { eligible: true }
    : { eligible: false, reason: 'catalog_too_long' };
  // Generic /api/tts: only short, standalone, repeatable phrases (UI popover
  // pronunciations, game/cafe replays). Conversational synthesis sends
  // previousText for prosody continuity — those are one-shot by nature.
  if (String(previousText || '').trim()) return { eligible: false, reason: 'conversational' };
  return chars > 0 && chars <= TTS_CACHE_GENERIC_MAX_CHARS
    ? { eligible: true }
    : { eligible: false, reason: 'generic_too_long' };
}

function resolveCacheKey({ text, language, voiceId, personaId, modelId, latencyMode, speechSpeed }) {
  // A missing voice env must not break billing — streamTTS will throw the
  // typed MissingVoiceIdError later, exactly as before caching existed.
  try {
    const meta = resolveTtsRequestMeta({ text, language, voiceId, personaId, modelId, latencyMode });
    return {
      key: ttsCacheKey({ text, voiceId: meta.voiceId, model: meta.model, speechSpeed, language }),
    };
  } catch {
    return { key: null };
  }
}

/**
 * Resolve billing + cache state for one TTS dispatch. Returns either
 * { hit: <cache entry> } (serve it, nothing was charged) or
 * { hit: null, key, chars, route, refundAll(), refundUserOnly(), synthFailed() }.
 * Throws RateLimitError (user cap) or AccountBudgetError (account budget) —
 * both map to typed 429s in the routes.
 */
export async function beginGuardedTts({
  uid,
  route,
  text,
  language = 'en',
  voiceId,
  personaId,
  modelId,
  latencyMode = 'normal',
  speechSpeed = 1,
  catalog = false,
  wantTimestamps = false,
  previousText = '',
}) {
  const eligibility = cacheEligibility({ text, catalog, wantTimestamps, previousText });
  if (eligibility.eligible) {
    const { key } = resolveCacheKey({ text, language, voiceId, personaId, modelId, latencyMode, speechSpeed });
    if (key) {
      const claim = await claimTtsCacheFill(key);
      if (claim === 'hit') {
        const entry = await readTtsCache(key);
        if (entry) {
          recordElevenLabsRouteCounter(route, 'cacheHits', 1).catch(() => {});
          return { hit: entry };
        }
      } else if (claim === 'wait') {
        const entry = await waitForTtsCache(key);
        if (entry) {
          recordElevenLabsRouteCounter(route, 'cacheHits', 1).catch(() => {});
          return { hit: entry };
        }
        // The concurrent filler died or was too slow — take over the fill.
        const takeover = await claimTtsCacheFill(key);
        if (takeover === 'hit') {
          const entry = await readTtsCache(key);
          if (entry) {
            recordElevenLabsRouteCounter(route, 'cacheHits', 1).catch(() => {});
            return { hit: entry };
          }
        }
      }
      // Cache miss — this caller synthesizes and fills under its lease.
      return chargeGuardedTts({ uid, route, text, key, language, voiceId, personaId, modelId, latencyMode });
    }
  }
  return chargeGuardedTts({ uid, route, text, key: null, language, voiceId, personaId, modelId, latencyMode });
}

async function chargeGuardedTts({ uid, route, text, key, language, voiceId, personaId, modelId, latencyMode }) {
  const chars = String(text || '').length;
  const { budget } = await resolveElevenLabsDailyCharBudget();
  const limit = await resolveTtsCharsDailyLimit();
  // The account budget is denominated in provider CREDITS (the plan's
  // character_limit / character_count are credits), while the per-user bucket
  // stays in raw characters for per-user fairness. The models resolved here
  // (flash/turbo) bill 0.5 credits per character, so charging full text
  // length would starve the account to half the plan's real capacity. Any
  // resolution failure falls back to 1:1 — conservative.
  let credits = chars;
  try {
    const meta = resolveTtsRequestMeta({ text, language, voiceId, personaId, modelId, latencyMode });
    credits = ttsAccountChargeUnits({ chars, model: meta.model });
  } catch { /* missing voice env → streamTTS throws the typed error later */ }
  try {
    await consumeElevenLabsChars({ route, chars: credits, budget });
  } catch (e) {
    if (e instanceof AccountBudgetError) throw e;
    // Firestore trouble on the account counter must not mute TTS (fail-open,
    // same philosophy as the budget resolver) — but it must be visible.
    logWarn('tts-billing', 'account_charge_failed', { route, chars: credits, err: e?.message || String(e) });
  }
  try {
    await consume({ uid, bucket: 'tts_chars_daily', limit, units: chars });
  } catch (e) {
    if (e instanceof RateLimitError) {
      // The user is out of personal quota — release the account charge we
      // just took, nothing will be dispatched on their behalf.
      refundElevenLabsChars({ route, chars: credits }).catch(() => {});
      throw e;
    }
    throw e;
  }

  let refundedUser = false;
  let refundedAccount = false;
  return {
    hit: null,
    key,
    chars,
    credits,
    route,
    // Provider failed before billing → give both back.
    refundAll() {
      if (refundedUser) return;
      refundedUser = true;
      if (!refundedAccount) {
        refundedAccount = true;
        refundElevenLabsChars({ route, chars: credits }).catch(() => {});
      }
      consume({ uid, bucket: 'tts_chars_daily', limit, units: -chars })
        .catch((err) => logWarn('tts-billing', 'user_refund_failed', { route, err: err?.message || String(err) }));
    },
    // Client aborted mid-stream (audio never heard) → user fairness only;
    // ElevenLabs already billed the request characters.
    refundUserOnly() {
      if (refundedUser) return;
      refundedUser = true;
      consume({ uid, bucket: 'tts_chars_daily', limit, units: -chars })
        .catch((err) => logWarn('tts-billing', 'user_refund_failed', { route, err: err?.message || String(err) }));
    },
    // Synthesis failed while holding a fill lease — free it for the next caller.
    synthFailed() {
      if (key) releaseTtsCacheFill(key).catch(() => {});
    },
  };
}

/** Serve a cache hit. Zero provider credits, zero quota, zero budget. */
export function serveCachedTtsResponse(res, entry, cors = {}, extraHeaders = {}) {
  res.statusCode = 200;
  for (const [k, v] of Object.entries(cors)) res.setHeader(k, v);
  for (const [k, v] of Object.entries(extraHeaders)) res.setHeader(k, v);
  res.setHeader('Content-Type', entry.contentType || 'audio/mpeg');
  res.setHeader('Content-Length', String(entry.bytes));
  res.setHeader('Cache-Control', 'private, max-age=600');
  res.setHeader('X-TTS-Cache', 'hit');
  res.end(entry.audio);
}

/**
 * Forward a provider body to the response while owning abort + refund + cache
 * fill. On `res` 'close' before the stream ends (barge-in disconnect) the
 * upstream synthesis is cancelled and the user's chars refunded; on natural
 * completion the collected audio is stored in the deterministic cache.
 */
export async function pipeGuardedTts(res, webStream, guard) {
  const node = Readable.fromWeb(webStream);
  const collect = !!(guard && guard.key);
  const chunks = collect ? [] : null;
  let settled = false;
  let clientGone = false;
  let forwarded = false;

  let settlePromise;
  const streamed = new Promise((resolve, reject) => {
    settlePromise = (err) => {
      if (settled) return;
      settled = true;
      if (err) reject(err);
      else resolve();
    };
  });

  const onClientGone = () => {
    if (clientGone || settled) return;
    clientGone = true;
    try { node.destroy(); } catch { /* already gone */ }
    try { Promise.resolve(webStream?.cancel?.('client_disconnected')).catch(() => {}); } catch {}
    if (guard) {
      guard.refundUserOnly();
      logWarn('tts-billing', 'client_abort_refund', { route: guard.route, chars: guard.chars });
    }
    // The disconnect is an expected outcome, not a stream error.
    settlePromise();
  };
  if (typeof res.on === 'function') res.on('close', onClientGone);

  let status = 'completed';
  try {
    node.on('data', (chunk) => {
      forwarded = true;
      if (chunks) chunks.push(Buffer.from(chunk));
      res.write(chunk);
    });
    node.once('end', () => settlePromise());
    node.once('close', () => settlePromise());
    node.once('error', (err) => {
      // Errors after a client disconnect are the expected abort outcome.
      if (clientGone || res.writableEnded || res.destroyed) settlePromise();
      else settlePromise(err);
    });
    await streamed;
    status = clientGone ? 'aborted' : 'completed';
  } finally {
    if (typeof res.removeListener === 'function') res.removeListener('close', onClientGone);
  }

  if (guard && guard.key && chunks && chunks.length && forwarded && !clientGone) {
    storeTtsCache(guard.key, {
      audio: Buffer.concat(chunks),
      contentType: 'audio/mpeg',
      route: guard.route,
      chars: guard.chars,
    })
      .then((stored) => { if (stored) recordElevenLabsRouteCounter(guard.route, 'cacheStores', 1).catch(() => {}); })
      .catch(() => {});
  }
  return status;
}
