import { requireUser, corsHeaders, jsonResponse, handleError } from '../../lib/auth-node.js';
import {
  readBody as _readBody,
  BodyTooLargeError,
  AUDIO_MAX_BODY_BYTES,
  AUDIO_BASE64_MAX_BODY_BYTES,
} from '../../lib/http.js';
import { consumeIPSafe } from '../../lib/ratelimit-ip.js';
import { elevenLabsVideoTranscriptionEnabled, transcribeMedia } from '../../lib/elevenlabs.js';
import { logError } from '../../lib/logger.js';
import { pickAllowed } from '../../lib/languages.js';
import { getProfile } from '../../lib/userProfile.js';
import { assertTargetLanguageAccess } from '../../lib/entitlements.js';
import { db } from '../../lib/firebase-admin.js';
import { FieldValue } from 'firebase-admin/firestore';
import { activityAttemptRef, assertOpenActivityAttempt } from '../../lib/activity-attempts.js';

const readBody = (req) => _readBody(req, { maxBytes: AUDIO_BASE64_MAX_BODY_BYTES });

function decodeFile(fileBase64) {
  const raw = String(fileBase64 || '').replace(/^data:[^,]+,/i, '').trim();
  if (!raw) return null;
  return Buffer.from(raw, 'base64');
}

function cleanRequestId(value = '') {
  return String(value || '').trim().replace(/[^a-zA-Z0-9._:-]/g, '-').slice(0, 120);
}

function transcriptPhrases(text = '', limit = 6) {
  const transcript = String(text || '').replace(/\s+/g, ' ').trim().slice(0, 4000);
  if (!transcript) return [];
  const sentences = transcript
    .split(/(?<=[.!?。！？])\s+/u)
    .map((part) => part.trim())
    .filter(Boolean);
  const candidates = sentences.flatMap((sentence) => {
    const words = sentence.split(/\s+/u).filter(Boolean);
    if (words.length <= 9) return [sentence];
    const chunks = [];
    for (let index = 0; index < words.length; index += 7) {
      chunks.push(words.slice(index, index + 7).join(' '));
    }
    return chunks;
  });
  return [...new Set(candidates.map((phrase) => phrase.slice(0, 240)).filter((phrase) => phrase.length >= 3))]
    .slice(0, Math.max(1, limit));
}

function safeBoundTranscription(record = {}, replay = false) {
  return {
    ok: true,
    replay,
    transcriptionId: record.requestId,
    phrases: Array.isArray(record.phrases) ? record.phrases.slice(0, 6) : [],
    language: record.language,
  };
}

export default async function handler(req, res) {
  if (req.method === 'OPTIONS') {
    res.statusCode = 204;
    for (const [k, v] of Object.entries(corsHeaders(req))) res.setHeader(k, v);
    return res.end();
  }
  if (req.method !== 'POST') return jsonResponse(res, 405, { error: 'method_not_allowed' }, corsHeaders(req));

  try {
    const user = await requireUser(req);
    await consumeIPSafe(req, { bucket: 'media_transcribe', limit: 20, windowSec: 60 });
    const declared = parseInt(req.headers['content-length'] || '0', 10);
    if (Number.isFinite(declared) && declared > AUDIO_BASE64_MAX_BODY_BYTES) {
      return jsonResponse(res, 413, { error: 'media_too_large', max: AUDIO_MAX_BODY_BYTES }, corsHeaders(req));
    }
    let body;
    try {
      body = await readBody(req);
    } catch (e) {
      if (e instanceof BodyTooLargeError) {
        return jsonResponse(res, 413, { error: 'media_too_large', max: AUDIO_MAX_BODY_BYTES }, corsHeaders(req));
      }
      throw e;
    }

    const mime = String(body?.mime || 'audio/webm').slice(0, 120);
    if (/^video\//i.test(mime) && !elevenLabsVideoTranscriptionEnabled()) {
      return jsonResponse(res, 503, { error: 'video_transcription_disabled' }, corsHeaders(req));
    }
    const file = decodeFile(body?.fileBase64 || body?.audioBase64);
    const language = pickAllowed(String(body?.language || '').slice(0, 5), 'en');
    const profile = await getProfile(user.uid);
    await assertTargetLanguageAccess({ uid: user.uid, profile, requestedLanguage: language, allowLock: false, source: 'media_transcribe' });
    const timestamps = body?.timestamps !== false;
    if (!file?.length) {
      return jsonResponse(res, 400, { error: 'file_required' }, corsHeaders(req));
    }
    if (file.length > AUDIO_MAX_BODY_BYTES) {
      return jsonResponse(res, 413, { error: 'media_too_large', max: AUDIO_MAX_BODY_BYTES }, corsHeaders(req));
    }

    const practiceAttemptId = cleanRequestId(body?.practiceAttemptId || body?.attemptId || '');
    const requestId = cleanRequestId(body?.requestId || '');
    let linkedPractice = null;
    if (practiceAttemptId) {
      if (!/^[a-zA-Z0-9._:-]{8,120}$/.test(requestId)) {
        return jsonResponse(res, 400, { error: 'media_request_id_required' }, corsHeaders(req));
      }
      const ref = activityAttemptRef(user.uid, language, practiceAttemptId);
      const snap = await ref.get();
      const attempt = assertOpenActivityAttempt(snap.exists ? snap.data() : null, {
        uid: user.uid,
        language,
        type: 'practice',
      });
      const activityId = String(attempt.metadata?.contract?.activityId || attempt.metadata?.activityId || '');
      if (activityId !== 'clip-coach') {
        return jsonResponse(res, 400, { error: 'invalid_clip_practice_attempt' }, corsHeaders(req));
      }
      const prior = attempt.mediaTranscriptions?.[requestId];
      if (prior) {
        return jsonResponse(res, 200, safeBoundTranscription(prior, true), {
          ...corsHeaders(req),
          'X-Media-Provider': 'elevenlabs',
          'X-Media-Model': process.env.ELEVENLABS_STT_MODEL || 'scribe_v2',
          'X-Media-Cache': 'attempt',
          'X-Media-Fallback': 'none',
        });
      }
      linkedPractice = { ref, attempt };
    }

    let data;
    try {
      data = await transcribeMedia({
        file,
        mime,
        filename: /^video\//i.test(mime) ? 'clip.mp4' : 'clip.webm',
        language,
        timestamps,
        webhook: body?.webhook === true,
      });
    } catch (e) {
      if (e?.code === 'missing_elevenlabs_key') {
        return jsonResponse(res, 503, { error: 'stt_unavailable' }, corsHeaders(req));
      }
      logError('media-transcribe', 'elevenlabs_failed', {
        language,
        status: e?.status || null,
        code: e?.code || null,
        err: e?.message || e,
      });
      return jsonResponse(res, 502, { error: 'elevenlabs_media_transcribe_failed', retryable: true }, corsHeaders(req));
    }

    const responseLanguage = data?.language_code || data?.language || language;
    if (linkedPractice) {
      const record = {
        requestId,
        text: String(data?.text || '').replace(/\s+/g, ' ').trim().slice(0, 4000),
        phrases: transcriptPhrases(data?.text || ''),
        language: responseLanguage,
        mime,
        recordedAtMs: Date.now(),
      };
      const stored = await db().runTransaction(async (tx) => {
        const snap = await tx.get(linkedPractice.ref);
        const attempt = assertOpenActivityAttempt(snap.exists ? snap.data() : null, {
          uid: user.uid,
          language,
          type: 'practice',
        });
        const activityId = String(attempt.metadata?.contract?.activityId || attempt.metadata?.activityId || '');
        if (activityId !== 'clip-coach') {
          throw Object.assign(new Error('invalid_clip_practice_attempt'), { status: 400 });
        }
        const prior = attempt.mediaTranscriptions?.[requestId];
        if (prior) return { record: prior, replay: true };
        const recent = Object.entries(
          attempt.mediaTranscriptions && typeof attempt.mediaTranscriptions === 'object'
            ? attempt.mediaTranscriptions
            : {},
        ).slice(-5);
        const mediaTranscriptions = Object.fromEntries([...recent, [requestId, record]]);
        tx.set(linkedPractice.ref, {
          mediaTranscriptions,
          updatedAt: FieldValue.serverTimestamp(),
        }, { merge: true });
        return { record, replay: false };
      });
      return jsonResponse(res, 200, safeBoundTranscription(stored.record, stored.replay), {
        ...corsHeaders(req),
        'X-Media-Provider': 'elevenlabs',
        'X-Media-Model': process.env.ELEVENLABS_STT_MODEL || 'scribe_v2',
        'X-Media-Cache': stored.replay ? 'attempt' : 'none',
        'X-Media-Fallback': 'none',
      });
    }

    return jsonResponse(res, 200, {
      ok: true,
      language: responseLanguage,
      transcriptAvailable: Boolean(String(data?.text || '').trim()),
      // Expose only short, bounded practice candidates. The full transcript
      // and timestamp rows remain server-side.
      phrases: transcriptPhrases(data?.text || ''),
      wordCount: Array.isArray(data?.words)
        ? data.words.filter((word) => !word?.type || word.type === 'word').length
        : String(data?.text || '').trim().split(/\s+/).filter(Boolean).length,
    }, {
      ...corsHeaders(req),
      'X-Media-Provider': 'elevenlabs',
      'X-Media-Model': process.env.ELEVENLABS_STT_MODEL || 'scribe_v2',
      'X-Media-Cache': 'none',
      'X-Media-Fallback': 'none',
    });
  } catch (err) {
    return handleError(err, req, res);
  }
}
