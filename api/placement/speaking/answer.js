// Node runtime - save and score optional placement speaking samples.

import { requireUser, corsHeaders, jsonResponse, handleError } from '../../../lib/auth-node.js';
import { db } from '../../../lib/firebase-admin.js';
import { FieldValue } from 'firebase-admin/firestore';
import { readBody } from '../../../lib/http.js';
import { consumeIPSafe, IPRateLimitError } from '../../../lib/ratelimit-ip.js';
import { planJSON } from '../../../lib/providers.js';
import { logWarn } from '../../../lib/logger.js';
import {
  placementSpeakingRubricPrompt,
  PLACEMENT_SPEAKING_RUBRIC_SCHEMA,
} from '../../../lib/placementPrompts.js';
import { ensureLanguageTrack, trackSubdocPath } from '../../../lib/languageTracks.js';
import { DEFAULT_LEVEL } from '../../../lib/levels.js';
import { answerVoicePlacement, VOICE_PLACEMENT_MODE, VOICE_PLACEMENT_BODY_BYTES } from '../../../lib/placementVoice.js';

const MAX_TRANSCRIPT_CHARS = 1200;

function cleanTranscript(value) {
  return String(value || '').replace(/\s+/g, ' ').trim().slice(0, MAX_TRANSCRIPT_CHARS);
}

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

async function gradeSpeakingSample({ session, samples }) {
  const sys = placementSpeakingRubricPrompt({
    targetLanguage: session.targetLanguage,
    nativeLanguage: session.nativeLanguage,
    band: session.speaking?.targetBand || session.writingPromptBand || session.band || 'B1',
    samples,
  });
  const result = await planJSON({
    schema: PLACEMENT_SPEAKING_RUBRIC_SCHEMA,
    requested: 'glm',
    messages: [
      { role: 'system', content: sys },
      { role: 'user', content: 'Score the speaking samples now and return ONLY the JSON.' },
    ],
    temperature: 0.2,
    maxTokens: 700,
  });
  return { rubric: result.plan, provider: result.provider, model: result.model };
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
      await consumeIPSafe(req, { bucket: 'placement_speaking_answer', limit: 60, windowSec: 60 });
    } catch (e) {
      if (e instanceof IPRateLimitError) {
        return jsonResponse(res, 429, { error: 'ip_rate_limited', retryAfter: e.retryAfter },
          { ...corsHeaders(req), 'Retry-After': String(e.retryAfter) });
      }
      throw e;
    }
    const body = await readBody(req, { maxBytes: VOICE_PLACEMENT_BODY_BYTES });
    const resolved = await resolveSessionRef(user, body);
    if (resolved.error) return jsonResponse(res, 400, { error: resolved.error }, corsHeaders(req));
    if (!resolved.snap.exists) return jsonResponse(res, 404, { error: 'session_not_found' }, corsHeaders(req));
    const session = resolved.snap.data();
    if (session.done) return jsonResponse(res, 410, { error: 'session_done' }, corsHeaders(req));
    if (session.mode === VOICE_PLACEMENT_MODE) {
      const result = await answerVoicePlacement({ ref: resolved.ref, body });
      return jsonResponse(res, 200, result, corsHeaders(req));
    }
    const speaking = session.speaking || {};
    const prompts = Array.isArray(speaking.prompts) ? speaking.prompts : [];
    if (!prompts.length) return jsonResponse(res, 400, { error: 'speaking_not_started' }, corsHeaders(req));

    const skipped = body.skipped === true;
    if (skipped) {
      const samples = Array.isArray(speaking.samples) ? speaking.samples : [];
      await resolved.ref.set({
        speaking: { ...speaking, skipped: true, completedAt: FieldValue.serverTimestamp() },
        speakingSamples: samples,
        speakingBand: null,
        updatedAt: FieldValue.serverTimestamp(),
      }, { merge: true });
      return jsonResponse(res, 200, { done: true, skipped: true, speakingBand: null }, corsHeaders(req));
    }

    const promptIndex = Number.isInteger(body.promptIndex) ? body.promptIndex : -1;
    if (promptIndex !== speaking.currentIndex || promptIndex < 0 || promptIndex >= prompts.length) {
      return jsonResponse(res, 409, { error: 'index_mismatch', expected: speaking.currentIndex || 0 }, corsHeaders(req));
    }
    const transcript = cleanTranscript(body.transcript);
    if (!transcript) return jsonResponse(res, 400, { error: 'transcript_required' }, corsHeaders(req));

    const samples = [
      ...(Array.isArray(speaking.samples) ? speaking.samples : []),
      {
        promptIndex,
        prompt: prompts[promptIndex],
        transcript,
        createdAtMs: Date.now(),
      },
    ];
    const nextIndex = promptIndex + 1;
    if (nextIndex < prompts.length) {
      const nextSpeaking = {
        ...speaking,
        samples,
        currentIndex: nextIndex,
        updatedAt: FieldValue.serverTimestamp(),
      };
      await resolved.ref.set({
        speaking: nextSpeaking,
        speakingSamples: samples,
        updatedAt: FieldValue.serverTimestamp(),
      }, { merge: true });
      return jsonResponse(res, 200, {
        done: false,
        total: prompts.length,
        prompt: promptPayload(prompts, nextIndex),
      }, corsHeaders(req));
    }

    let rubric = null;
    let speakingBand = null;
    let provider = null;
    let model = null;
    try {
      const graded = await gradeSpeakingSample({ session, samples });
      rubric = graded.rubric;
      speakingBand = rubric?.suggestedBand || null;
      provider = graded.provider;
      model = graded.model;
    } catch (e) {
      logWarn('placement.speaking', 'rubric_failed', {
        uid: user.uid,
        sessionId: resolved.sessionId,
        err: e?.message || e,
      });
    }

    await resolved.ref.set({
      speaking: {
        ...speaking,
        samples,
        currentIndex: nextIndex,
        completedAt: FieldValue.serverTimestamp(),
        suggestedBand: speakingBand,
        rubric,
        provider,
        model,
      },
      speakingSamples: samples,
      speakingRubric: rubric,
      speakingBand,
      updatedAt: FieldValue.serverTimestamp(),
    }, { merge: true });

    return jsonResponse(res, 200, {
      done: true,
      skipped: false,
      speakingBand,
      rubric,
    }, corsHeaders(req));
  } catch (err) {
    return handleError(err, req, res);
  }
}
