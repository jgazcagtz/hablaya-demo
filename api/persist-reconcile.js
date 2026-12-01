// Node runtime — `pending_persists` DLQ reconciler.
//
// chat.js drops failed Firestore persists into a top-level `pending_persists`
// collection so a transient outage doesn't lose the user's turn. This cron
// drains the queue every 15 minutes (configured in vercel.json), capping
// processing at MAX_PER_RUN entries so a hot DLQ can't burn the whole 60 s
// function budget on a backlog.
//
// Auth: same shared-secret pattern as the leagues-rollover cron — the Vercel
// Cron platform sends a Bearer header bound to CRON_SECRET. We compare with
// `crypto.timingSafeEqual` to avoid leaking length/prefix info if the header
// were ever exposed (defense-in-depth; the header source is internal).

import { corsHeaders, jsonResponse, handleError } from '../lib/auth-node.js';
import { isCronAuthorized } from '../lib/cronAuth.js';
import { db } from '../lib/firebase-admin.js';
import { FieldValue } from 'firebase-admin/firestore';
import { withRetry } from '../lib/retry.js';
import { logError, logInfo, logWarn } from '../lib/logger.js';
import { isAllowedTrackLanguage, trackSubdocPath } from '../lib/languageTracks.js';
import { playbackMessagePatch, readPlaybackReceipt } from '../lib/voice-playback.js';
import { canonicalTutorMessage } from '../lib/tutor-output.js';
import { appendQualifiedPracticeOutbox, tryRecordQualifiedPractice, reconcileQualifiedPractice, QUALIFIED_PRACTICE_POLICY_VERSION } from '../lib/qualified-practice.js';

const MAX_PER_RUN = 50;
const MAX_ATTEMPTS = 5;
const REPLAY_TRANSFORM_FIELDS = new Set([
  'createdAt', 'updatedAt', 'replayedAt', 'messageCount', 'voiceTurnCount',
]);

function boundedReplayDelta(explicitValue, legacyValue, fallback, max) {
  const legacyCandidate = legacyValue && typeof legacyValue === 'object'
    ? legacyValue.increment
    : legacyValue;
  const candidate = explicitValue ?? legacyCandidate ?? fallback;
  const numeric = Number(candidate);
  if (!Number.isFinite(numeric)) return Math.max(0, Math.min(max, Number(fallback) || 0));
  return Math.max(0, Math.min(max, Math.round(numeric)));
}

function validReplayLanguage(code) {
  return typeof code === 'string' && isAllowedTrackLanguage(code) ? code : null;
}

function replayTarget({ uid, convId, language, convPatch }) {
  const resolvedLanguage = validReplayLanguage(language) || validReplayLanguage(convPatch?.language);
  if (resolvedLanguage) {
    return {
      ref: db().doc(trackSubdocPath(uid, resolvedLanguage, 'conversations', convId)),
      language: resolvedLanguage,
      legacyReplay: false,
    };
  }
  return {
    ref: db().doc(`users/${uid}/conversations/${convId}`),
    language: null,
    legacyReplay: true,
  };
}

// Replays a single DLQ entry. Returns a small status tag so the handler can
// aggregate per-run counts. Never throws — failures are converted to
// 'failed_retryable' (kept in queue with bumped attempts) or 'failed_permanent'
// (moved out of the live queue so it doesn't get retried forever).
async function reconcileOne(docSnap) {
  const data = docSnap.data() || {};
  const { uid, convId, convPatch, user, assistant } = data;
  if (!uid || !convId) {
    // Malformed entry (legacy / corrupted). Purge so the queue doesn't stick.
    logWarn('persist-reconcile', 'malformed_entry_purged', { id: docSnap.id });
    try { await docSnap.ref.delete(); } catch { /* best-effort */ }
    return 'purged';
  }

  const target = replayTarget({
    uid,
    convId,
    language: data.language,
    convPatch,
  });
  const convRef = target.ref;
  const ts = FieldValue.serverTimestamp();
  const replaySource = assistant?.source === 'voice' || data.source === 'voice' ? 'voice' : 'chat';
  const canonicalAssistant = assistant && typeof assistant === 'object'
    ? canonicalTutorMessage(assistant, {
        surface: replaySource === 'voice' ? 'speech' : 'chat',
        language: data.nativeLanguage || convPatch?.nativeLanguage || '',
      })
    : null;
  const canonicalHeardContent = assistant?.heardContent
    ? canonicalTutorMessage({ content: assistant.heardContent }, {
        surface: 'speech',
        language: data.nativeLanguage || convPatch?.nativeLanguage || '',
      }).content
    : '';
  const safeAssistant = canonicalAssistant ? {
    content: canonicalAssistant.content,
    generatedContent: canonicalAssistant.content,
    heardContent: canonicalHeardContent,
    presentationVersion: canonicalAssistant.presentationVersion,
    completionStatus: canonicalAssistant.completionStatus,
    correction: canonicalAssistant.correction,
    suggestions: canonicalAssistant.suggestions,
    provider: assistant?.provider || null,
    model: assistant?.model || null,
    playbackConfirmed: Boolean(assistant?.playbackConfirmed),
    playbackState: assistant?.playbackState || (replaySource === 'voice' ? 'pending' : 'complete'),
    voiceSessionId: assistant?.voiceSessionId || null,
    source: replaySource,
  } : null;
  const safeTurnId = typeof data.turnId === 'string' && /^[a-zA-Z0-9._:-]{1,120}$/.test(data.turnId)
    ? data.turnId
    : '';
  const turnStartedAtMs = Number(data.turnStartedAtMs) || Date.now();
  // Old queued transcripts are not backfilled into a newly defined metric.
  const qualificationInput = target.language && safeTurnId && replaySource === 'chat'
    && data.qualificationPolicyVersion === QUALIFIED_PRACTICE_POLICY_VERSION
    && typeof user?.content === 'string' && user.content.trim()
    && user.turnStatus === 'complete' && safeAssistant?.content?.trim()
    && safeAssistant.completionStatus === 'complete'
    ? { uid, language: target.language, evidence: { kind: 'chat_exchange', conversationId: convId, turnId: safeTurnId } }
    : null;
  const qualificationMarker = qualificationInput
    ? { qualificationPolicyVersion: QUALIFIED_PRACTICE_POLICY_VERSION } : {};
  let qualificationEligible = Boolean(qualificationInput);
  const safeConvPatch = Object.fromEntries(Object.entries(convPatch || {}).filter(([key]) => (
    !REPLAY_TRANSFORM_FIELDS.has(key)
  )));
  const fallbackMessageDelta = Number(Boolean(user?.content)) + Number(Boolean(safeAssistant?.content));
  const messageCountDelta = boundedReplayDelta(
    data.messageCountDelta,
    convPatch?.messageCount,
    fallbackMessageDelta,
    2,
  );
  const voiceTurnCountDelta = boundedReplayDelta(
    data.voiceTurnCountDelta,
    convPatch?.voiceTurnCount,
    replaySource === 'voice' && safeAssistant?.content ? 1 : 0,
    1,
  );
  try {
    if (target.legacyReplay) {
      logWarn('persist-reconcile', 'legacy_replay_target', {
        id: docSnap.id, uid, convId, legacyReplay: true,
      });
    }
    if (safeTurnId) {
      const turnRef = convRef.collection('turns').doc(safeTurnId);
      await withRetry(() => db().runTransaction(async (tx) => {
        const [convSnap, turnSnap] = await Promise.all([
          tx.get(convRef),
          tx.get(turnRef),
        ]);
        const existingStatus = turnSnap.exists ? String(turnSnap.data()?.status || '') : '';
        const existingTurn = Boolean(turnSnap.exists);
        const incompleteUserOnlyTurn = ['stopped', 'failed'].includes(existingStatus);
        qualificationEligible = Boolean(qualificationInput) && (!existingTurn || incompleteUserOnlyTurn
          || turnSnap.data()?.qualificationPolicyVersion === QUALIFIED_PRACTICE_POLICY_VERSION);
        const replayPatch = { ...safeConvPatch };
        if (!existingTurn && messageCountDelta) {
          replayPatch.messageCount = FieldValue.increment(messageCountDelta);
        }
        if (!existingTurn && replaySource === 'voice' && voiceTurnCountDelta) {
          replayPatch.voiceTurnCount = FieldValue.increment(voiceTurnCountDelta);
        }
        if (incompleteUserOnlyTurn) replayPatch.messageCount = FieldValue.increment(1);
        if (!convSnap.exists) replayPatch.createdAt = ts;
        tx.set(convRef, {
          ...replayPatch,
          updatedAt: ts,
          replayedAt: ts,
        }, { merge: true });
        if (!existingTurn || existingStatus !== 'complete') {
          tx.set(turnRef, {
            turnId: safeTurnId,
            source: replaySource,
            status: 'complete',
            ...qualificationMarker,
            completedAt: ts,
            ...(!existingTurn ? { createdAt: ts } : {}),
          }, { merge: true });
        }
      }), { tries: 2, base: 200, label: 'reconcile.turnClaim' });
    } else {
      await withRetry(() => db().runTransaction(async (tx) => {
        const convSnap = await tx.get(convRef);
        tx.set(convRef, {
          ...safeConvPatch,
          ...(!convSnap.exists && messageCountDelta
            ? { messageCount: FieldValue.increment(messageCountDelta) }
            : {}),
          ...(!convSnap.exists && replaySource === 'voice' && voiceTurnCountDelta
            ? { voiceTurnCount: FieldValue.increment(voiceTurnCountDelta) }
            : {}),
          ...(!convSnap.exists ? { createdAt: ts } : {}),
          updatedAt: ts,
          replayedAt: ts,
        }, { merge: true });
      }), { tries: 2, base: 200, label: 'reconcile.convSet' });
    }
    const batch = db().batch();
    const playbackReceipt = replaySource === 'voice' && target.language && safeTurnId && safeAssistant?.voiceSessionId
      ? await readPlaybackReceipt({
          uid,
          language: target.language,
          voiceSessionId: safeAssistant.voiceSessionId,
          turnId: safeTurnId,
        })
      : null;
    if (user?.content) {
      const userRef = safeTurnId
        ? convRef.collection('messages').doc(`${safeTurnId}:user`)
        : convRef.collection('messages').doc();
      batch.set(userRef, {
        role: 'user', content: user.content, ts, replayed: true,
        turnStatus: ['stopped', 'failed'].includes(user.turnStatus) ? user.turnStatus : 'complete',
        source: user.source === 'voice' ? 'voice' : 'chat',
        ...(qualificationEligible ? qualificationMarker : {}),
        ...(safeTurnId ? { turnId: safeTurnId, sortAtMs: turnStartedAtMs } : {}),
      }, { merge: Boolean(safeTurnId) });
    }
    if (safeAssistant?.content) {
      const assistantRef = safeTurnId
        ? convRef.collection('messages').doc(`${safeTurnId}:assistant`)
        : convRef.collection('messages').doc();
      batch.set(assistantRef, {
        role: 'assistant',
        content: safeAssistant.content,
        ts,
        provider: assistant.provider || null,
        model: assistant.model || null,
        replayed: true,
        source: replaySource,
        presentationVersion: safeAssistant.presentationVersion,
        completionStatus: safeAssistant.completionStatus,
        ...(qualificationEligible ? qualificationMarker : {}),
        ...(safeAssistant.correction ? { correction: safeAssistant.correction } : {}),
        ...(safeAssistant.suggestions.length ? { suggestions: safeAssistant.suggestions } : {}),
        ...(safeTurnId ? { turnId: safeTurnId, sortAtMs: turnStartedAtMs + 1 } : {}),
        ...(replaySource === 'voice' ? {
          ...(playbackReceipt
            ? playbackMessagePatch(playbackReceipt, safeAssistant.content)
            : {
                generatedContent: safeAssistant.content,
                heardContent: safeAssistant.heardContent,
                playbackState: safeAssistant.playbackState,
                playbackConfirmed: safeAssistant.playbackConfirmed,
              }),
          voiceSessionId: safeAssistant.voiceSessionId,
        } : {}),
      }, { merge: Boolean(safeTurnId) });
    }
    if (qualificationEligible) appendQualifiedPracticeOutbox(batch, qualificationInput);
    await withRetry(
      () => batch.commit(),
      { tries: 2, base: 200, label: 'reconcile.batchCommit' },
    );
    if (qualificationEligible) await tryRecordQualifiedPractice(qualificationInput);
    await docSnap.ref.delete();
    return 'replayed';
  } catch (err) {
    const attempts = (Number(data.attempts) || 0) + 1;
    if (attempts >= MAX_ATTEMPTS) {
      // Move out of the live queue into a dedicated failures collection so
      // we keep the audit trail without re-trying every run forever.
      logError('persist-reconcile', 'permanent_failure', {
        id: docSnap.id, uid, convId, attempts,
      });
      try {
        await db().collection('persist_failures').doc(docSnap.id).set({
          uid, convId,
          language: target.language,
          nativeLanguage: data.nativeLanguage || convPatch?.nativeLanguage || null,
          legacyReplay: target.legacyReplay,
          convPatch: convPatch || null,
          user: user || null,
          assistant: safeAssistant,
          attempts,
          lastErr: String(err?.message || err).slice(0, 500),
          queuedAt: data.queuedAt || null,
          failedAt: ts,
        });
        await docSnap.ref.delete();
      } catch (moveErr) {
        // Couldn't move it — at least bump the in-place attempts so we know.
        logError('persist-reconcile', 'permanent_move_failed', {
          id: docSnap.id, err: String(moveErr?.message || moveErr),
        });
        try {
        await docSnap.ref.set({
          attempts,
          assistant: safeAssistant,
          lastErr: String(err?.message || err).slice(0, 500),
          permanentlyFailedInPlace: true,
          legacyReplay: target.legacyReplay,
        }, { merge: true });
        } catch { /* accept */ }
      }
      return 'failed_permanent';
    }
    // Retryable — bump attempts and leave for the next run.
    try {
      await docSnap.ref.set({
        attempts,
        assistant: safeAssistant,
        lastErr: String(err?.message || err).slice(0, 500),
        lastAttemptAt: ts,
        legacyReplay: target.legacyReplay,
      }, { merge: true });
    } catch { /* accept */ }
    return 'failed_retryable';
  }
}

export default async function handler(req, res) {
  if (req.method === 'OPTIONS') {
    res.statusCode = 204;
    for (const [k, v] of Object.entries(corsHeaders(req))) res.setHeader(k, v);
    return res.end();
  }
  if (req.method !== 'POST' && req.method !== 'GET') {
    return jsonResponse(res, 405, { error: 'method_not_allowed' }, corsHeaders(req));
  }

  try {
    if (!isCronAuthorized(req, 'persist-reconcile')) {
      return jsonResponse(res, 401, { error: 'unauthorized' }, corsHeaders(req));
    }

    // Process oldest entries first so an outage's backlog drains in order.
    // The query relies on the `queuedAt` field set by chat.js; entries
    // missing it (legacy nested DLQ writes) are filtered out by the orderBy.
    const snap = await db()
      .collection('pending_persists')
      .orderBy('queuedAt', 'asc')
      .limit(MAX_PER_RUN)
      .get();

    const counts = { replayed: 0, failed_retryable: 0, failed_permanent: 0, purged: 0 };
    for (const doc of snap.docs) {
      const tag = await reconcileOne(doc);
      counts[tag] = (counts[tag] || 0) + 1;
    }
    const qualifiedPractice = await reconcileQualifiedPractice({ limit: MAX_PER_RUN });

    logInfo('persist-reconcile', 'run_complete', {
      processed: snap.size,
      ...counts,
    });

    return jsonResponse(res, 200, {
      ok: true,
      processed: snap.size,
      ...counts,
      qualifiedPractice,
    }, corsHeaders(req));
  } catch (err) {
    logError('persist-reconcile', 'handler_failed', {
      err: String(err?.message || err),
    });
    return handleError(err, req, res);
  }
}
