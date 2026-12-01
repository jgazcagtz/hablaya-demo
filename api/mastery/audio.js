// Node runtime - streams private mastery listening prompts without exposing
// answer text to the browser.

import { FieldValue } from 'firebase-admin/firestore';
import { requireUser, corsHeaders, jsonResponse, handleError } from '../../lib/auth-node.js';
import { readBody } from '../../lib/http.js';
import { db } from '../../lib/firebase-admin.js';
import { ensureLanguageTrack, trackSubdocPath } from '../../lib/languageTracks.js';
import { streamTTS, MissingVoiceIdError } from '../../lib/elevenlabs.js';
import { RateLimitError } from '../../lib/ratelimit.js';
import { AccountBudgetError } from '../../lib/account-budget.js';
import { beginGuardedTts, pipeGuardedTts, retryAfterSecondsUntilUtcMidnight, serveCachedTtsResponse } from '../../lib/tts-billing.js';

function safeId(value, max = 120) {
  const id = String(value || '').trim();
  if (!id || id.length > max || !/^[a-zA-Z0-9._:-]+$/.test(id)) return '';
  return id;
}

function expiresAtMs(value) {
  return value?.toMillis?.() ?? value?.getTime?.() ?? Number(value || 0);
}

function assertMasteryAudioAttempt(raw, { uid, language, itemId }) {
  if (!raw
    || raw.uid !== uid
    || raw.language !== language
    || raw.status !== 'open'
    || expiresAtMs(raw.expiresAt) <= Date.now()) {
    const error = new Error('invalid_mastery_attempt');
    error.status = 409;
    throw error;
  }
  const item = (Array.isArray(raw.items) ? raw.items : [])
    .find((candidate) => String(candidate?.id || '') === itemId);
  if (!item || item.responseType !== 'listen_choice') {
    const error = new Error('mastery_audio_not_found');
    error.status = 404;
    throw error;
  }
  return item;
}

function masteryAudioEvidence(raw = {}, itemId, { completed = false } = {}) {
  const evidence = raw && typeof raw === 'object' && !Array.isArray(raw) ? { ...raw } : {};
  evidence.audioIssuedItems = evidence.audioIssuedItems && typeof evidence.audioIssuedItems === 'object'
    ? { ...evidence.audioIssuedItems }
    : {};
  evidence.audioItems = evidence.audioItems && typeof evidence.audioItems === 'object'
    ? { ...evidence.audioItems }
    : {};
  if (completed) {
    if (!evidence.audioIssuedItems[itemId]) {
      const error = new Error('mastery_audio_stream_required');
      error.status = 409;
      throw error;
    }
    evidence.audioItems[itemId] ||= Date.now();
  } else {
    evidence.audioIssuedItems[itemId] ||= Date.now();
  }
  return evidence;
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
      return jsonResponse(res, 400, { error: 'invalid_mastery_audio_request' }, corsHeaders(req));
    }
    const resolved = await ensureLanguageTrack(user.uid, {
      targetLanguage: body.language || body.targetLanguage,
    }, { targetLanguage: 'en', nativeLanguage: 'es' }, { create: false, activate: false });
    const language = resolved.targetLanguage;
    const ref = db().doc(trackSubdocPath(user.uid, language, 'masteryAttempts', attemptId));
    const snap = await ref.get();
    const item = assertMasteryAudioAttempt(snap.exists ? (snap.data() || {}) : null, {
      uid: user.uid,
      language,
      itemId,
    });
    if (body.action === 'complete_playback') {
      await db().runTransaction(async (tx) => {
        const latest = await tx.get(ref);
        const current = latest.exists ? (latest.data() || {}) : null;
        assertMasteryAudioAttempt(current, { uid: user.uid, language, itemId });
        tx.set(ref, {
          evidence: masteryAudioEvidence(current.evidence, itemId, { completed: true }),
          updatedAt: FieldValue.serverTimestamp(),
        }, { merge: true });
      });
      return jsonResponse(res, 200, { ok: true, saved: true }, corsHeaders(req));
    }
    if (body.action) {
      return jsonResponse(res, 400, { error: 'invalid_mastery_audio_action' }, corsHeaders(req));
    }
    const text = String(item.audioText || item.sentence || item.answer || '').trim().slice(0, 240);
    if (!text) {
      return jsonResponse(res, 404, { error: 'mastery_audio_not_found' }, corsHeaders(req));
    }

    // Guarded dispatch: deterministic catalog audio is cache-first (a hit
    // costs zero provider credits, zero quota, zero account budget); a miss
    // charges the account day budget (typed 429 when exhausted) and the
    // per-user char bucket with the budget-derived cap.
    let guard;
    try {
      guard = await beginGuardedTts({
        uid: user.uid,
        route: 'mastery_audio',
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
      await db().runTransaction(async (tx) => {
        const latest = await tx.get(ref);
        const current = latest.exists ? (latest.data() || {}) : null;
        assertMasteryAudioAttempt(current, { uid: user.uid, language, itemId });
        tx.set(ref, {
          evidence: masteryAudioEvidence(current.evidence, itemId),
          updatedAt: FieldValue.serverTimestamp(),
        }, { merge: true });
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
    await db().runTransaction(async (tx) => {
      const latest = await tx.get(ref);
      const current = latest.exists ? (latest.data() || {}) : null;
      assertMasteryAudioAttempt(current, { uid: user.uid, language, itemId });
      tx.set(ref, {
        evidence: masteryAudioEvidence(current.evidence, itemId),
        updatedAt: FieldValue.serverTimestamp(),
      }, { merge: true });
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

export const __masteryAudioTest = {
  safeId,
  assertMasteryAudioAttempt,
  masteryAudioEvidence,
};
