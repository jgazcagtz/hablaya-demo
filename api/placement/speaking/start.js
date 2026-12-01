// Node runtime - begin the optional placement speaking sample.

import { requireUser, corsHeaders, jsonResponse, handleError } from '../../../lib/auth-node.js';
import { db } from '../../../lib/firebase-admin.js';
import { FieldValue } from 'firebase-admin/firestore';
import { readBody } from '../../../lib/http.js';
import { consumeIPSafe, IPRateLimitError } from '../../../lib/ratelimit-ip.js';
import { placementSpeakingPromptsForBand } from '../../../lib/placementPrompts.js';
import { ensureLanguageTrack, trackSubdocPath } from '../../../lib/languageTracks.js';
import { DEFAULT_LEVEL } from '../../../lib/levels.js';
import { assertVoiceSessionActive, voicePlacementPrompt, VOICE_PLACEMENT_MODE } from '../../../lib/placementVoice.js';

async function resolveSessionRef(user, body) {
  const resolvedTrack = await ensureLanguageTrack(user.uid, {
    targetLanguage: body.targetLanguage || body.language,
  }, {
    level: DEFAULT_LEVEL, targetLanguage: 'en', nativeLanguage: 'es',
  }, { create: false, activate: false });
  const sessionId = String(body.sessionId || '').slice(0, 64);
  if (!sessionId) return { error: 'sessionId_required' };
  let ref = db().doc(trackSubdocPath(user.uid, resolvedTrack.targetLanguage, 'placementSessions', sessionId));
  let snap = await ref.get();
  if (!snap.exists) {
    const legacyRef = db().doc(`users/${user.uid}/placementSessions/${sessionId}`);
    const legacySnap = await legacyRef.get();
    if (legacySnap.exists) {
      ref = legacyRef;
      snap = legacySnap;
    }
  }
  return { ref, snap, sessionId };
}

function promptPayload(prompts, index = 0) {
  return {
    idx: index,
    text: prompts[index] || '',
  };
}

export default async function handler(req, res) {
  if (req.method === 'OPTIONS') {
    res.statusCode = 204;
    for (const [k, v] of Object.entries(corsHeaders(req))) res.setHeader(k, v);
    return res.end();
  }
  if (req.method !== 'POST') {
    return jsonResponse(res, 405, { error: 'method_not_allowed' }, corsHeaders(req));
  }

  try {
    const user = await requireUser(req);
    try {
      await consumeIPSafe(req, { bucket: 'placement_speaking_start', limit: 30, windowSec: 60 });
    } catch (e) {
      if (e instanceof IPRateLimitError) {
        return jsonResponse(res, 429, { error: 'ip_rate_limited', retryAfter: e.retryAfter },
          { ...corsHeaders(req), 'Retry-After': String(e.retryAfter) });
      }
      throw e;
    }
    const body = await readBody(req);
    const resolved = await resolveSessionRef(user, body);
    if (resolved.error) return jsonResponse(res, 400, { error: resolved.error }, corsHeaders(req));
    if (!resolved.snap.exists) return jsonResponse(res, 404, { error: 'session_not_found' }, corsHeaders(req));
    const session = resolved.snap.data();
    if (session.done) return jsonResponse(res, 410, { error: 'session_done' }, corsHeaders(req));
    if (session.mode === VOICE_PLACEMENT_MODE) {
      assertVoiceSessionActive(session);
      return jsonResponse(res, 200, { mode: VOICE_PLACEMENT_MODE, optional: false,
        done: session.currentIndex >= session.total, total: session.total, prompt: voicePlacementPrompt(session),
      }, corsHeaders(req));
    }
    if (session.currentIndex < session.total) {
      return jsonResponse(res, 400, { error: 'session_incomplete', need: session.total - session.currentIndex }, corsHeaders(req));
    }

    const band = session.writingPromptBand || session.finalReceptiveBand || session.band || 'B1';
    const prompts = placementSpeakingPromptsForBand({
      targetLanguage: session.targetLanguage,
      nativeLanguage: session.nativeLanguage,
      band,
    }).slice(0, 3);
    const speaking = {
      currentIndex: 0,
      total: prompts.length,
      targetBand: band,
      prompts,
      samples: [],
      skipped: false,
      startedAt: FieldValue.serverTimestamp(),
    };
    await resolved.ref.set({
      speaking,
      speakingSamples: [],
      updatedAt: FieldValue.serverTimestamp(),
    }, { merge: true });

    return jsonResponse(res, 200, {
      optional: true,
      total: prompts.length,
      prompt: promptPayload(prompts, 0),
    }, corsHeaders(req));
  } catch (err) {
    return handleError(err, req, res);
  }
}
