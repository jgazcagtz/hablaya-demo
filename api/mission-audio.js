// Streams the private listening clue for the current mission step. The route
// durably records server issuance before exposing the stream, then separately
// activates the receipt only after the downstream response finishes.

import { Readable, PassThrough } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { waitUntil } from '@vercel/functions';
import { FieldValue } from 'firebase-admin/firestore';
import { requireUser, corsHeaders, jsonResponse, handleError } from '../lib/auth-node.js';
import { readBody } from '../lib/http.js';
import { db } from '../lib/firebase-admin.js';
import { ensureLanguageTrack } from '../lib/languageTracks.js';
import { activityAttemptRef, assertOpenActivityAttempt } from '../lib/activity-attempts.js';
import { missionManifest, missionStep } from '../lib/mission-catalog.js';
import { issueMissionAudioReceipt } from '../lib/mission-audio-receipts.js';
import { streamTTS, MissingVoiceIdError } from '../lib/elevenlabs.js';
import { RateLimitError } from '../lib/ratelimit.js';
import { AccountBudgetError, recordElevenLabsRouteCounter } from '../lib/account-budget.js';
import { beginGuardedTts, retryAfterSecondsUntilUtcMidnight, serveCachedTtsResponse } from '../lib/tts-billing.js';
import { storeTtsCache } from '../lib/tts-cache.js';
import { logWarn } from '../lib/logger.js';

function safeId(value, max = 120) {
  const id = String(value || '').trim();
  if (!id || id.length > max || !/^[a-zA-Z0-9._:-]+$/.test(id)) return '';
  return id;
}

function missionAudioStep(attempt, { uid, language, stepId }) {
  const current = assertOpenActivityAttempt(attempt, {
    uid,
    language,
    type: 'scenario_mission',
  });
  if (current.metadata?.currentStepId !== stepId) {
    throw Object.assign(new Error('mission_step_conflict'), { status: 409 });
  }
  const step = missionStep(
    missionManifest(current.sourceId, language, current.metadata?.manifestVersion),
    stepId,
  );
  if (!step || step.type !== 'listen' || !String(step.audioText || '').trim()) {
    throw Object.assign(new Error('mission_audio_not_found'), { status: 404 });
  }
  return { attempt: current, step };
}

const MISSION_AUDIO_RECEIPT_HEADER = 'X-Mission-Audio-Receipt';
const MAX_ISSUED_RECEIPTS_PER_STEP = 4;

function issuedReceiptRows(raw = {}) {
  if (Array.isArray(raw?.receipts)) return raw.receipts;
  return [];
}

async function recordMissionAudioIssued({
  uid,
  language,
  attemptId,
  stepId,
  receiptDigest,
  issuedAtMs,
  expiresAtMs,
}) {
  const ref = activityAttemptRef(uid, language, attemptId);
  return db().runTransaction(async (tx) => {
    const snapshot = await tx.get(ref);
    const { attempt } = missionAudioStep(snapshot.exists ? snapshot.data() : null, {
      uid,
      language,
      stepId,
    });
    const evidence = attempt.evidence && typeof attempt.evidence === 'object'
      ? { ...attempt.evidence }
      : {};
    const audioIssuedItems = evidence.audioIssuedItems && typeof evidence.audioIssuedItems === 'object'
      ? { ...evidence.audioIssuedItems }
      : {};
    const prior = audioIssuedItems[stepId];
    const receipts = issuedReceiptRows(prior)
      .filter((row) => row?.receiptDigest && Number(row?.expiresAtMs || 0) > Date.now())
      .filter((row) => row.receiptDigest !== receiptDigest);
    receipts.push({ receiptDigest, issuedAtMs, expiresAtMs, status: 'issued' });
    const replay = issuedReceiptRows(prior)
      .some((row) => row?.receiptDigest === receiptDigest);
    audioIssuedItems[stepId] = {
      issuedAtMs,
      expiresAtMs,
      receiptDigest,
      status: 'issued',
      receipts: receipts.slice(-MAX_ISSUED_RECEIPTS_PER_STEP),
    };
    tx.set(ref, {
      evidence: { ...evidence, audioIssuedItems },
      updatedAt: FieldValue.serverTimestamp(),
    }, { merge: true });
    return { replay };
  });
}

async function recordMissionAudioDelivered({
  uid,
  language,
  attemptId,
  stepId,
  receiptDigest,
  deliveredAtMs = Date.now(),
}) {
  const ref = activityAttemptRef(uid, language, attemptId);
  return db().runTransaction(async (tx) => {
    const snapshot = await tx.get(ref);
    const { attempt } = missionAudioStep(snapshot.exists ? snapshot.data() : null, {
      uid,
      language,
      stepId,
    });
    const evidence = attempt.evidence && typeof attempt.evidence === 'object'
      ? { ...attempt.evidence }
      : {};
    const issued = evidence.audioIssuedItems?.[stepId];
    const issuedReceipt = issuedReceiptRows(issued)
      .find((row) => row?.receiptDigest === receiptDigest);
    if (
      !issuedReceipt
      || issuedReceipt.status !== 'issued'
      || Number(issuedReceipt.expiresAtMs || 0) <= deliveredAtMs
    ) {
      throw Object.assign(new Error('mission_audio_receipt_not_issued'), { status: 409 });
    }

    const audioDeliveredItems = evidence.audioDeliveredItems
      && typeof evidence.audioDeliveredItems === 'object'
      ? { ...evidence.audioDeliveredItems }
      : {};
    const prior = audioDeliveredItems[stepId];
    const receipts = issuedReceiptRows(prior)
      .filter((row) => row?.receiptDigest && Number(row?.expiresAtMs || 0) > deliveredAtMs)
      .filter((row) => row.receiptDigest !== receiptDigest);
    const replay = issuedReceiptRows(prior)
      .some((row) => row?.receiptDigest === receiptDigest);
    const deliveredReceipt = {
      receiptDigest,
      issuedAtMs: Number(issuedReceipt.issuedAtMs || 0),
      deliveredAtMs,
      expiresAtMs: Number(issuedReceipt.expiresAtMs || 0),
      status: 'delivered',
    };
    receipts.push(deliveredReceipt);
    audioDeliveredItems[stepId] = {
      ...deliveredReceipt,
      receipts: receipts.slice(-MAX_ISSUED_RECEIPTS_PER_STEP),
    };
    tx.set(ref, {
      evidence: { ...evidence, audioDeliveredItems },
      updatedAt: FieldValue.serverTimestamp(),
    }, { merge: true });
    return { replay };
  });
}

function hasAuthoritativeResponseLifecycle(res) {
  return Boolean(
    res
    && typeof res.once === 'function'
    && typeof res.destroy === 'function'
    && ('writableFinished' in res || 'writableEnded' in res),
  );
}

async function streamMissionAudioResponse(node, res) {
  if (hasAuthoritativeResponseLifecycle(res)) {
    // pipeline resolves only after the writable response emits `finish` and
    // rejects on premature `close`, destination error, or source error.
    await pipeline(node, res);
    if (res.writableFinished !== true) {
      throw Object.assign(new Error('mission_audio_delivery_incomplete'), { status: 502 });
    }
    return;
  }

  // Small unit-test response doubles do not implement the Node writable
  // lifecycle. Their synchronous end() is the only available completion
  // boundary; production ServerResponse objects always use the branch above.
  for await (const chunk of node) res.write(chunk);
  res.end();
}

export default async function handler(req, res) {
  if (req.method === 'OPTIONS') {
    res.statusCode = 204;
    for (const [key, value] of Object.entries(corsHeaders(req))) res.setHeader(key, value);
    res.setHeader('Access-Control-Expose-Headers', MISSION_AUDIO_RECEIPT_HEADER);
    return res.end();
  }
  if (req.method !== 'POST') {
    return jsonResponse(res, 405, { error: 'method_not_allowed' }, corsHeaders(req));
  }

  try {
    const user = await requireUser(req);
    const body = await readBody(req);
    const attemptId = safeId(body.attemptId);
    const stepId = safeId(body.stepId, 80);
    if (!attemptId || !stepId) {
      return jsonResponse(res, 400, { error: 'invalid_mission_audio_request' }, corsHeaders(req));
    }
    const resolved = await ensureLanguageTrack(user.uid, {
      targetLanguage: body.language || body.targetLanguage,
    }, { targetLanguage: 'en', nativeLanguage: 'es' }, { create: false, activate: false });
    const language = resolved.targetLanguage;
    const ref = activityAttemptRef(user.uid, language, attemptId);
    const snapshot = await ref.get();
    const { step } = missionAudioStep(snapshot.exists ? snapshot.data() : null, {
      uid: user.uid,
      language,
      stepId,
    });
    const text = String(step.audioText).trim().slice(0, 240);
    const receipt = issueMissionAudioReceipt({
      uid: user.uid,
      language,
      attemptId,
      stepId,
    });

    // Persist the signed authorization before exposing its header — and
    // before any billing: if issuance cannot be persisted durably there is
    // nothing to charge for. Issuance alone is intentionally not redeemable:
    // the separate delivered ledger is written only after the downstream
    // response reaches `finish`.
    await recordMissionAudioIssued({
      uid: user.uid,
      language,
      attemptId,
      stepId,
      receiptDigest: receipt.receiptDigest,
      issuedAtMs: receipt.issuedAtMs,
      expiresAtMs: receipt.expiresAtMs,
    });

    // Guarded dispatch: deterministic catalog audio is cache-first (a hit
    // costs zero provider credits, zero quota, zero account budget); a miss
    // charges the account day budget (typed 429 when exhausted) and the
    // per-user char bucket with the budget-derived cap.
    let guard;
    try {
      guard = await beginGuardedTts({
        uid: user.uid,
        route: 'mission_audio',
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
      // Cached replays carry the same signed-receipt lifecycle; the audio is
      // delivered synchronously as one buffer, so the delivered ledger is
      // written right after the response ends.
      serveCachedTtsResponse(res, guard.hit, corsHeaders(req), {
        'Access-Control-Expose-Headers': MISSION_AUDIO_RECEIPT_HEADER,
        [MISSION_AUDIO_RECEIPT_HEADER]: receipt.receipt,
      });
      const deliveredFromCache = recordMissionAudioDelivered({
        uid: user.uid,
        language,
        attemptId,
        stepId,
        receiptDigest: receipt.receiptDigest,
      }).catch(() => {});
      waitUntil(deliveredFromCache);
      return;
    }

    let result;
    try {
      result = await streamTTS({ text, language, latencyMode: 'low' });
    } catch (error) {
      if (error?.refundable) guard.refundAll();
      guard.synthFailed();
      if (error instanceof MissingVoiceIdError) {
        return jsonResponse(res, 503, { error: 'tts_voice_not_configured', language }, corsHeaders(req));
      }
      throw error;
    }

    res.statusCode = 200;
    for (const [key, value] of Object.entries(corsHeaders(req))) res.setHeader(key, value);
    res.setHeader('Access-Control-Expose-Headers', MISSION_AUDIO_RECEIPT_HEADER);
    res.setHeader(MISSION_AUDIO_RECEIPT_HEADER, receipt.receipt);
    res.setHeader('Content-Type', 'audio/mpeg');
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Accel-Buffering', 'no');
    // Tee the provider stream so the authoritative delivery lifecycle stays
    // intact while the audio is also collected for the deterministic cache.
    const source = Readable.fromWeb(result.body);
    const branch = new PassThrough();
    const chunks = [];
    source.on('data', (chunk) => { chunks.push(Buffer.from(chunk)); });
    source.on('error', (err) => branch.destroy(err));
    source.pipe(branch);
    try {
      await streamMissionAudioResponse(branch, res);
    } catch (error) {
      // Premature close / destination error — the learner did not hear the
      // clue, so refund their chars (the account charge stands: the provider
      // billed the request).
      guard.refundUserOnly();
      logWarn('mission-audio', 'client_abort_refund', { chars: guard.chars });
      throw error;
    }
    if (guard.key && chunks.length) {
      storeTtsCache(guard.key, { audio: Buffer.concat(chunks), route: 'mission_audio', chars: guard.chars })
        .then((stored) => { if (stored) recordElevenLabsRouteCounter('mission_audio', 'cacheStores', 1).catch(() => {}); })
        .catch(() => {});
    }
    const deliveryPersistence = recordMissionAudioDelivered({
      uid: user.uid,
      language,
      attemptId,
      stepId,
      receiptDigest: receipt.receiptDigest,
    });
    // Keep post-response persistence alive in the Vercel runtime. Awaiting it
    // also keeps tests and non-Vercel runtimes deterministic.
    waitUntil(deliveryPersistence);
    await deliveryPersistence;
    return;
  } catch (error) {
    if (res.headersSent || res.destroyed) {
      if (!res.destroyed && !res.writableEnded) {
        try { res.end(); } catch {}
      }
      return;
    }
    return handleError(error, req, res);
  }
}

export const __missionAudioTest = {
  safeId,
  missionAudioStep,
  issuedReceiptRows,
  recordMissionAudioIssued,
  recordMissionAudioDelivered,
  hasAuthoritativeResponseLifecycle,
  streamMissionAudioResponse,
};
