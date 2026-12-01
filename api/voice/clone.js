import { requireUser, corsHeaders, jsonResponse, handleError } from '../../lib/auth-node.js';
import { readBody, AUDIO_BASE64_MAX_BODY_BYTES } from '../../lib/http.js';
import { consumeIPSafe } from '../../lib/ratelimit-ip.js';
import { consume, VOICE_CLONE_DAILY_LIMIT } from '../../lib/ratelimit.js';
import {
  createInstantVoiceClone,
  deleteVoiceClone,
  elevenLabsVoiceCloneEnabled,
} from '../../lib/elevenlabs.js';
import { db } from '../../lib/firebase-admin.js';
import { FieldValue } from 'firebase-admin/firestore';
import { logError, logWarn } from '../../lib/logger.js';

const DOC_ID = 'privateVoiceClone';
const MAX_AUDIO_BYTES = 25 * 1024 * 1024;

function voiceCloneRef(uid) {
  return db().doc(`users/${uid}/private/${DOC_ID}`);
}

function safeTimestamp(value) {
  if (!value) return null;
  if (typeof value.toDate === 'function') return value.toDate().toISOString();
  if (value instanceof Date) return value.toISOString();
  if (typeof value === 'string') return value;
  return null;
}

function publicStatus(data = null) {
  return {
    enabled: elevenLabsVoiceCloneEnabled(),
    mode: 'self_voice_private_practice',
    hasClone: !!data?.providerVoiceId,
    createdAt: safeTimestamp(data?.createdAt),
    updatedAt: safeTimestamp(data?.updatedAt),
    requiresVerification: data?.requiresVerification === true,
  };
}

function assertConsent(body) {
  const ok = body?.consentSelfVoice === true
    && body?.consentPrivatePractice === true
    && body?.consentDeleteable === true
    && body?.noThirdPartyVoice === true;
  if (!ok) {
    const err = new Error('voice_clone_consent_required');
    err.status = 400;
    throw err;
  }
}

function decodeAudio(body) {
  const mime = String(body?.mime || 'audio/webm').trim().toLowerCase();
  if (!mime.startsWith('audio/')) {
    const err = new Error('audio_required');
    err.status = 400;
    throw err;
  }
  const audioBase64 = String(body?.audioBase64 || '').trim();
  if (!audioBase64) {
    const err = new Error('audio_required');
    err.status = 400;
    throw err;
  }
  const audio = Buffer.from(audioBase64, 'base64');
  if (!audio.length || audio.length > MAX_AUDIO_BYTES) {
    const err = new Error('audio_invalid_or_too_large');
    err.status = audio.length > MAX_AUDIO_BYTES ? 413 : 400;
    throw err;
  }
  return {
    audio,
    mime,
    filename: mime.includes('mpeg') || mime.includes('mp3') ? 'sample.mp3'
      : mime.includes('wav') ? 'sample.wav'
        : 'sample.webm',
  };
}

async function loadStatus(uid) {
  const snap = await voiceCloneRef(uid).get();
  return snap.exists ? snap.data() || null : null;
}

async function handleGet(req, res, user) {
  const data = await loadStatus(user.uid);
  return jsonResponse(res, 200, publicStatus(data), {
    ...corsHeaders(req),
    'Cache-Control': 'no-store',
  });
}

async function handlePost(req, res, user) {
  if (!elevenLabsVoiceCloneEnabled()) {
    return jsonResponse(res, 503, { error: 'voice_clone_disabled' }, corsHeaders(req));
  }
  await consumeIPSafe(req, { bucket: 'voice_clone', limit: 3, windowSec: 3600 });

  const body = await readBody(req, { maxBytes: AUDIO_BASE64_MAX_BODY_BYTES });
  assertConsent(body);
  const existing = await loadStatus(user.uid);
  if (existing?.providerVoiceId) {
    return jsonResponse(res, 409, { error: 'voice_clone_exists', ...publicStatus(existing) }, corsHeaders(req));
  }
  const { audio, mime, filename } = decodeAudio(body);
  const removeBackgroundNoise = body?.removeBackgroundNoise !== false;
  const description = 'Private self-voice clone for HablaYa learner practice. Not for sharing, impersonation, or public use.';
  await consume({ uid: user.uid, bucket: 'voice_clone', limit: VOICE_CLONE_DAILY_LIMIT });

  let created;
  try {
    created = await createInstantVoiceClone({
      audio,
      mime,
      filename,
      name: 'HablaYa private practice voice',
      description,
      removeBackgroundNoise,
    });
  } catch (e) {
    if (e?.code === 'missing_elevenlabs_key') {
      return jsonResponse(res, 503, { error: 'voice_clone_unavailable' }, corsHeaders(req));
    }
    logError('voice-clone', 'elevenlabs_create_failed', {
      status: e?.status || null,
      code: e?.code || null,
      err: e?.message || e,
    });
    return jsonResponse(res, 502, { error: 'elevenlabs_voice_clone_failed', retryable: true }, corsHeaders(req));
  }

  const providerVoiceId = String(created?.voice_id || '').trim();
  if (!providerVoiceId) {
    logError('voice-clone', 'missing_provider_voice_id', { keys: Object.keys(created || {}) });
    return jsonResponse(res, 502, { error: 'elevenlabs_voice_clone_failed', retryable: true }, corsHeaders(req));
  }

  const stored = {
    provider: 'elevenlabs',
    providerVoiceId,
    status: 'ready',
    requiresVerification: created?.requires_verification === true,
    createdAt: FieldValue.serverTimestamp(),
    updatedAt: FieldValue.serverTimestamp(),
    consent: {
      selfVoice: true,
      privatePractice: true,
      deleteable: true,
      noThirdPartyVoice: true,
      acceptedAt: FieldValue.serverTimestamp(),
    },
  };
  await voiceCloneRef(user.uid).set(stored, { merge: true });

  return jsonResponse(res, 201, {
    ok: true,
    enabled: true,
    mode: 'self_voice_private_practice',
    hasClone: true,
    requiresVerification: stored.requiresVerification,
  }, {
    ...corsHeaders(req),
    'Cache-Control': 'no-store',
  });
}

async function handleDelete(req, res, user) {
  const ref = voiceCloneRef(user.uid);
  const snap = await ref.get();
  const data = snap.exists ? snap.data() || null : null;
  if (data?.providerVoiceId) {
    try {
      await deleteVoiceClone({ voiceId: data.providerVoiceId });
    } catch (e) {
      if (e?.status === 404) {
        logWarn('voice-clone', 'provider_voice_already_missing', { uid: user.uid });
      } else {
        logError('voice-clone', 'elevenlabs_delete_failed', {
          status: e?.status || null,
          code: e?.code || null,
          err: e?.message || e,
        });
        return jsonResponse(res, 502, { error: 'elevenlabs_voice_delete_failed', retryable: true }, corsHeaders(req));
      }
    }
  }
  await ref.set({
    providerVoiceId: FieldValue.delete(),
    status: 'deleted',
    deletedAt: FieldValue.serverTimestamp(),
    updatedAt: FieldValue.serverTimestamp(),
  }, { merge: true });
  return jsonResponse(res, 200, {
    ok: true,
    enabled: elevenLabsVoiceCloneEnabled(),
    mode: 'self_voice_private_practice',
    hasClone: false,
  }, {
    ...corsHeaders(req),
    'Cache-Control': 'no-store',
  });
}

export default async function handler(req, res) {
  if (req.method === 'OPTIONS') {
    res.statusCode = 204;
    for (const [k, v] of Object.entries(corsHeaders(req))) res.setHeader(k, v);
    return res.end();
  }
  if (!['GET', 'POST', 'DELETE'].includes(req.method)) {
    return jsonResponse(res, 405, { error: 'method_not_allowed' }, corsHeaders(req));
  }

  try {
    const user = await requireUser(req);
    if (req.method === 'GET') return await handleGet(req, res, user);
    if (req.method === 'POST') return await handlePost(req, res, user);
    return await handleDelete(req, res, user);
  } catch (err) {
    return handleError(err, req, res);
  }
}
