// Authenticated server-owned practice-run lifecycle.

import { requireUser, corsHeaders, jsonResponse, handleError } from '../lib/auth-node.js';
import { readBody } from '../lib/http.js';
import { ensureLanguageTrack } from '../lib/languageTracks.js';
import { HABLAYA_LEVELS, DEFAULT_LEVEL } from '../lib/levels.js';
import { getPublicPracticeIntent } from '../lib/public-practice-registry.js';
import {
  abandonPracticeRun,
  publicPracticeRun,
  readPublicPracticeRun,
  startPracticeRun,
} from '../lib/practice-runs.js';

const VALID_LEVELS = new Set(HABLAYA_LEVELS);
const RESTORE_QUERY = new Set(['practiceRunId', 'publicPracticeId', 'language', 'surface']);

async function restoreExisting(req, res) {
  const headers = { ...corsHeaders(req), 'Cache-Control': 'private, no-store' };
  const user = await requireUser(req);
  const params = new URL(req.url, 'https://hablaya.cloud').searchParams;
  const query = Object.fromEntries(params);
  if (params.size !== RESTORE_QUERY.size || [...params].some(([key, value]) =>
    !RESTORE_QUERY.has(key) || params.getAll(key).length !== 1 || !value || value.length > 120)
    || !/^practice-[A-Za-z0-9._:-]{1,110}$/.test(query.practiceRunId || '')
    || !['text', 'voice'].includes(query.surface)) {
    return jsonResponse(res, 400, { error: 'invalid_public_practice' }, headers);
  }
  const intent = getPublicPracticeIntent(query.publicPracticeId);
  if (!intent || query.language !== intent.targetLanguage) {
    return jsonResponse(res, 400, { error: 'invalid_public_practice' }, headers);
  }
  const resolved = await ensureLanguageTrack(user.uid, { targetLanguage: query.language },
    { targetLanguage: query.language, level: DEFAULT_LEVEL }, { create: false, activate: false });
  const result = await readPublicPracticeRun({ uid: user.uid, resolved, practiceRunId: query.practiceRunId,
    publicPracticeId: query.publicPracticeId, surface: query.surface });
  return jsonResponse(res, 200, result, headers);
}

export default async function handler(req, res) {
  if (req.method === 'OPTIONS') {
    res.statusCode = 204;
    for (const [key, value] of Object.entries(corsHeaders(req))) res.setHeader(key, value);
    return res.end();
  }
  if (req.method === 'GET') {
    res.setHeader('Cache-Control', 'private, no-store');
    try { return await restoreExisting(req, res); } catch (error) { return handleError(error, req, res); }
  }
  if (req.method !== 'POST') {
    return jsonResponse(res, 405, { error: 'method_not_allowed' }, corsHeaders(req));
  }
  try {
    const user = await requireUser(req);
    const body = await readBody(req);
    const action = String(body.action || 'start');
    if (!['start', 'abandon'].includes(action)) {
      return jsonResponse(res, 400, { error: 'invalid_practice_run_action' }, corsHeaders(req));
    }
    const resolved = await ensureLanguageTrack(user.uid, {
      targetLanguage: body.language || 'en',
    }, { targetLanguage: 'en', level: DEFAULT_LEVEL }, { create: false, activate: false });
    const publicPracticeId = String(body.publicPracticeId || '');
    const publicPromptId = String(body.promptId || '').startsWith('public-') ? String(body.promptId).slice(7) : '';
    if (publicPracticeId || publicPromptId) {
      const intent = getPublicPracticeIntent(publicPracticeId || publicPromptId);
      if (!intent) return jsonResponse(res, 400, { error: 'invalid_public_practice' }, corsHeaders(req));
      const activeTarget = resolved.profile?.activeTargetLanguage || resolved.profile?.targetLanguage || resolved.targetLanguage;
      if (activeTarget !== intent.targetLanguage || resolved.targetLanguage !== intent.targetLanguage) {
        return jsonResponse(res, 409, { error: 'practice_target_conflict', targetLanguage: activeTarget }, corsHeaders(req));
      }
    }
    const effectiveLevel = !publicPracticeId && !publicPromptId && VALID_LEVELS.has(body.level) ? body.level : resolved.level;
    if (action === 'abandon') {
      const run = await abandonPracticeRun({
        uid: user.uid,
        language: resolved.targetLanguage,
        practiceRunId: body.practiceRunId,
        reason: body.reason,
      });
      return jsonResponse(res, 200, { ok: true, run }, corsHeaders(req));
    }
    const run = await startPracticeRun({
      uid: user.uid,
      resolved,
      effectiveLevel,
      promptId: String(body.promptId || '').slice(0, 120),
      topicId: String(body.topicId || '').slice(0, 120),
      lessonId: String(body.lessonId || '').slice(0, 120),
      canDoId: String(body.canDoId || '').slice(0, 120),
      courseRunId: String(body.courseRunId || '').slice(0, 160),
      source: String(body.source || '').slice(0, 40),
      questStep: String(body.questStep || '').slice(0, 40),
      surface: body.surface,
      publicPracticeId,
      launchKey: String(body.launchKey || ''),
    });
    return jsonResponse(res, 200, { ok: true, run: publicPracticeRun(run) }, corsHeaders(req));
  } catch (error) {
    return handleError(error, req, res);
  }
}
