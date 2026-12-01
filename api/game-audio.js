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

function safeId(value, max = 120) {
  const id = String(value || '').trim();
  if (!id || id.length > max || !/^[a-zA-Z0-9._:-]+$/.test(id)) return '';
  return id;
}

async function recordServerAudioIssued({ uid, language, attemptId, itemId }) {
  const ref = activityAttemptRef(uid, language, attemptId);
  return db().runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    const attempt = assertOpenActivityAttempt(snap.exists ? snap.data() : null, {
      uid,
      language,
      type: 'game',
    });
    const item = (Array.isArray(attempt.items) ? attempt.items : [])
      .find((candidate) => String(candidate?.id || '') === itemId);
    if (!item || item.requiresAudio !== true) {
      throw Object.assign(new Error('game_audio_not_found'), { status: 404 });
    }
    const evidence = attempt.evidence && typeof attempt.evidence === 'object'
      ? { ...attempt.evidence }
      : {};
    const audioIssuedItems = evidence.audioIssuedItems && typeof evidence.audioIssuedItems === 'object'
      ? { ...evidence.audioIssuedItems }
      : {};
    if (audioIssuedItems[itemId]) {
      return { replay: true, issueCount: Object.keys(audioIssuedItems).length };
    }
    audioIssuedItems[itemId] = Date.now();
    const next = {
      ...evidence,
      audioIssuedItems,
      audioIssueCount: Object.keys(audioIssuedItems).length,
      lastAudioIssuedAtMs: Date.now(),
      evidenceAuthority: 'game_audio_route',
    };
    tx.set(ref, {
      evidence: next,
      updatedAt: FieldValue.serverTimestamp(),
    }, { merge: true });
    return { replay: false, issueCount: next.audioIssueCount };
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
    const itemId = safeId(body.itemId);
    if (!attemptId || !itemId) {
      return jsonResponse(res, 400, { error: 'invalid_game_audio_request' }, corsHeaders(req));
    }
    const resolved = await ensureLanguageTrack(user.uid, {
      targetLanguage: body.language || body.targetLanguage,
    }, { targetLanguage: 'en', nativeLanguage: 'es' }, { create: false, activate: false });
    const language = resolved.targetLanguage;
    const snap = await activityAttemptRef(user.uid, language, attemptId).get();
    const attempt = assertOpenActivityAttempt(snap.exists ? snap.data() : null, {
      uid: user.uid,
      language,
      type: 'game',
    });
    const item = (Array.isArray(attempt.items) ? attempt.items : [])
      .find((candidate) => String(candidate?.id || '') === itemId);
    if (!item || item.requiresAudio !== true) {
      return jsonResponse(res, 404, { error: 'game_audio_not_found' }, corsHeaders(req));
    }
    const text = String(item.audioText || item.sentence || item.answer || '').trim().slice(0, 240);
    if (!text) {
      return jsonResponse(res, 404, { error: 'game_audio_not_found' }, corsHeaders(req));
    }
    // Guarded dispatch: deterministic catalog audio is cache-first (a hit
    // costs zero provider credits, zero quota, zero account budget); a miss
    // charges the account day budget (typed 429 when exhausted) and the
    // per-user char bucket with the budget-derived cap.
    let guard;
    try {
      guard = await beginGuardedTts({
        uid: user.uid,
        route: 'game_audio',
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
      await recordServerAudioIssued({
        uid: user.uid,
        language,
        attemptId,
        itemId,
      });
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
    await recordServerAudioIssued({
      uid: user.uid,
      language,
      attemptId,
      itemId,
    });
    return res.end();
  } catch (error) {
    if (res.headersSent) {
      try { res.end(); } catch {}
      return;
    }
    return handleError(error, req, res);
  }
}

export const __gameAudioTest = { safeId, recordServerAudioIssued };
