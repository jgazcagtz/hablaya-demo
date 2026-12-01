// Streams private Practice or Course lesson listening prompts and records
// server-owned issuance. Natural playback completion is acknowledged through
// the authenticated drills evidence endpoint after the browser's `ended` event.

import { FieldValue } from 'firebase-admin/firestore';
import { requireUser, corsHeaders, jsonResponse, handleError } from '../lib/auth-node.js';
import { readBody } from '../lib/http.js';
import { db } from '../lib/firebase-admin.js';
import { ensureLanguageTrack } from '../lib/languageTracks.js';
import { activityAttemptRef, assertOpenActivityAttempt } from '../lib/activity-attempts.js';
import { streamTTS, MissingVoiceIdError } from '../lib/elevenlabs.js';
import { RateLimitError } from '../lib/ratelimit.js';
import { AccountBudgetError } from '../lib/account-budget.js';
import { beginGuardedTts, pipeGuardedTts, retryAfterSecondsUntilUtcMidnight, serveCachedTtsResponse } from '../lib/tts-billing.js';

export const PRACTICE_AUDIO_MAX_CHARS = 1200;

function safeId(value, max = 120) {
  const id = String(value || '').trim();
  if (!id || id.length > max || !/^[a-zA-Z0-9._:-]+$/.test(id)) return '';
  return id;
}

function practiceAudioItem(raw, { uid, language, itemId }) {
  const requestedType = raw?.type === 'lesson' ? 'lesson' : 'practice';
  const attempt = assertOpenActivityAttempt(raw, { uid, language, type: requestedType });
  const item = (Array.isArray(attempt.items) ? attempt.items : [])
    .find((candidate) => String(candidate?.id || '') === itemId);
  if (!item || (item.responseType !== 'listen' && item.audioRequired !== true)) {
    const error = new Error('practice_audio_not_found');
    error.status = 404;
    throw error;
  }
  return { attempt, item };
}

function evidencePatch(raw = {}, itemId) {
  const evidence = raw && typeof raw === 'object' && !Array.isArray(raw)
    ? { ...raw }
    : {};
  evidence.eventIds = evidence.eventIds && typeof evidence.eventIds === 'object'
    ? { ...evidence.eventIds }
    : {};
  evidence.audioItems = evidence.audioItems && typeof evidence.audioItems === 'object'
    ? { ...evidence.audioItems }
    : {};
  const now = Date.now();
  evidence.audioIssuedItems = evidence.audioIssuedItems && typeof evidence.audioIssuedItems === 'object'
    ? { ...evidence.audioIssuedItems }
    : {};
  evidence.eventIds[`audio_issued:${itemId}`] ||= now;
  evidence.audioIssuedItems[itemId] ||= now;
  return evidence;
}

async function recordEvidence(ref, { uid, language, itemId }) {
  await db().runTransaction(async (tx) => {
    const latest = await tx.get(ref);
    const { attempt } = practiceAudioItem(latest.exists ? latest.data() : null, {
      uid,
      language,
      itemId,
    });
    tx.set(ref, {
      evidence: evidencePatch(attempt.evidence, itemId),
      updatedAt: FieldValue.serverTimestamp(),
    }, { merge: true });
  });
}

export default async function handler(req, res) {
  if (req.method === 'OPTIONS') {
    res.statusCode = 204;
    for (const [key, value] of Object.entries(corsHeaders(req))) res.setHeader(key, value);
    return res.end();
  }
  if (req.method !== 'POST') {
    return jsonResponse(res, 405, { error: 'method_not_allowed' }, corsHeaders(req));
  }

  try {
    const user = await requireUser(req);
    const body = await readBody(req);
    const attemptId = safeId(body.attemptId);
    const itemId = safeId(body.itemId, 80);
    if (!attemptId || !itemId) {
      return jsonResponse(res, 400, { error: 'invalid_practice_audio_request' }, corsHeaders(req));
    }
    const resolved = await ensureLanguageTrack(user.uid, {
      targetLanguage: body.language || body.targetLanguage,
    }, { targetLanguage: 'en', nativeLanguage: 'es' }, { create: false, activate: false });
    const language = resolved.targetLanguage;
    const ref = activityAttemptRef(user.uid, language, attemptId);
    const snap = await ref.get();
    const { item } = practiceAudioItem(snap.exists ? snap.data() : null, {
      uid: user.uid,
      language,
      itemId,
    });
    const text = String(item.audioText || item.sentence || item.answer || '').trim();
    if (!text) {
      return jsonResponse(res, 404, { error: 'practice_audio_not_found' }, corsHeaders(req));
    }
    if (text.length > PRACTICE_AUDIO_MAX_CHARS) {
      return jsonResponse(res, 422, {
        error: 'practice_audio_text_too_long',
        maxChars: PRACTICE_AUDIO_MAX_CHARS,
      }, corsHeaders(req));
    }

    // Guarded dispatch: deterministic catalog audio is cache-first (a hit
    // costs zero provider credits, zero quota, zero account budget); a miss
    // charges the account day budget (typed 429 when exhausted) and the
    // per-user char bucket with the budget-derived cap.
    let guard;
    try {
      guard = await beginGuardedTts({
        uid: user.uid,
        route: 'practice_audio',
        text,
        language,
        latencyMode: 'low',
        catalog: true,
      });
    } catch (error) {
      if (error instanceof AccountBudgetError) {
        return jsonResponse(res, 429, {
          error: 'provider_budget_exceeded',
          provider: 'elevenlabs',
          scope: error.scope,
          limit: error.limit,
          used: error.used,
          retryAfterSeconds: retryAfterSecondsUntilUtcMidnight(),
        }, corsHeaders(req));
      }
      if (error instanceof RateLimitError) {
        return jsonResponse(res, 429, {
          error: 'tts_quota_exceeded',
          bucket: 'tts_chars_daily',
          limit: error.limit,
          used: error.used,
        }, corsHeaders(req));
      }
      throw error;
    }
    if (guard.hit) {
      await recordEvidence(ref, { uid: user.uid, language, itemId });
      return serveCachedTtsResponse(res, guard.hit, corsHeaders(req));
    }

    let result;
    try {
      result = await streamTTS({ text, language, latencyMode: 'low' });
    } catch (error) {
      if (error?.refundable) guard.refundAll();
      guard.synthFailed();
      if (error instanceof MissingVoiceIdError) {
        return jsonResponse(res, 503, {
          error: 'tts_voice_not_configured',
          language,
        }, corsHeaders(req));
      }
      throw error;
    }

    res.statusCode = 200;
    for (const [key, value] of Object.entries(corsHeaders(req))) res.setHeader(key, value);
    res.setHeader('Content-Type', 'audio/mpeg');
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Accel-Buffering', 'no');
    await pipeGuardedTts(res, result.body, guard);
    await recordEvidence(ref, { uid: user.uid, language, itemId });
    return res.end();
  } catch (error) {
    if (res.headersSent) {
      try { res.end(); } catch {}
      return;
    }
    return handleError(error, req, res);
  }
}

export const __practiceAudioTest = {
  safeId,
  practiceAudioItem,
  evidencePatch,
};
