// Start a unique Voice session after microphone connection succeeds.

import { requireUser, corsHeaders, jsonResponse, handleError } from '../../lib/auth-node.js';
import { readBody } from '../../lib/http.js';
import { db } from '../../lib/firebase-admin.js';
import { FieldValue } from 'firebase-admin/firestore';
import { ensureLanguageTrack, trackSubdocPath } from '../../lib/languageTracks.js';
import { validLevelOrNull } from '../../lib/levels.js';
import { resolveActivityCourseContext } from '../../lib/course-context.js';

function safeId(value, max = 160) {
  const id = String(value || '').trim();
  if (!id || id.length > max || !/^[a-zA-Z0-9._:-]+$/.test(id)) return '';
  return id;
}

function uncreditedVoiceContext() {
  return {
    topicId: null,
    lessonId: null,
    canDoId: null,
    courseRunId: '',
    source: 'voice',
    questStep: '',
    creditAuthorized: false,
    curriculum: null,
  };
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
    const voiceSessionId = safeId(body.voiceSessionId);
    if (!voiceSessionId) {
      return jsonResponse(res, 400, { error: 'voice_session_id_required' }, corsHeaders(req));
    }
    const resolved = await ensureLanguageTrack(user.uid, {
      targetLanguage: body.language || 'en',
    }, { targetLanguage: 'en' }, { create: true, activate: false });
    const language = resolved.targetLanguage;
    const conversationId = safeId(body.conversationId);
    const practiceRunId = safeId(body.practiceRunId, 120);
    const promptId = safeId(body.promptId, 120);
    const sessionRef = db().doc(trackSubdocPath(user.uid, language, 'voiceSessions', voiceSessionId));
    const existingSession = await sessionRef.get();
    const existing = existingSession.exists ? (existingSession.data() || {}) : {};
    const storedContext = existing.courseContext?.creditAuthorized === true
      ? existing.courseContext
      : uncreditedVoiceContext();
    const courseContext = existingSession.exists
      ? storedContext
      : await resolveActivityCourseContext({
          uid: user.uid,
          language,
          trackLevel: resolved.level,
          profile: resolved.profile,
          input: body,
          expectedQuestStep: 'produce',
          fallbackSource: 'voice',
        });
    const startedAtMs = Number(existing.startedAtMs || 0) || Date.now();
    const status = existing.status || 'live';
    await sessionRef.set({
      voiceSessionId,
      language,
      level: validLevelOrNull(body.level) || resolved.level,
      status,
      startedAtMs,
      connectedAtMs: Number(existing.connectedAtMs || 0) || startedAtMs,
      ...(conversationId ? { conversationId } : {}),
      ...(practiceRunId ? { practiceRunId } : {}),
      ...(promptId ? { promptId } : {}),
      ...courseContext,
      courseContext,
      ...(!existingSession.exists ? {
        startedAt: FieldValue.serverTimestamp(),
        qualified: false,
        turnCount: 0,
        activeMinutes: 0,
        startXp: 0,
        turnXp: 0,
        endXp: 0,
        totalXp: 0,
        correctionLedger: [],
      } : {}),
      updatedAt: FieldValue.serverTimestamp(),
    }, { merge: true });
    return jsonResponse(res, 200, {
      ok: true,
      voiceSessionId,
      startedAtMs,
      status,
      replay: existingSession.exists,
      xpDelta: 0,
    }, corsHeaders(req));
  } catch (error) {
    return handleError(error, req, res);
  }
}

export const __voiceSessionStartTest = { safeId, uncreditedVoiceContext };
