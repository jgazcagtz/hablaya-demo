// Node runtime - deterministic learner prompts for Talk text/voice.

import { requireUser, corsHeaders, jsonResponse, handleError } from '../lib/auth-node.js';
import { ensureLanguageTrack } from '../lib/languageTracks.js';
import { DEFAULT_LEVEL } from '../lib/levels.js';
import { HABLAYA_LEVELS } from '../lib/levels.js';
import { buildPromptSetForTrack, publicPromptCard } from '../lib/prompt-service.js';

const VALID_LEVELS = new Set(HABLAYA_LEVELS);

function clampLimit(value) {
  const n = Number(value);
  if (!Number.isFinite(n)) return 8;
  return Math.max(1, Math.min(12, Math.round(n)));
}

export default async function handler(req, res) {
  if (req.method === 'OPTIONS') {
    res.statusCode = 204;
    for (const [k, v] of Object.entries(corsHeaders(req))) res.setHeader(k, v);
    return res.end();
  }
  if (req.method !== 'GET') return jsonResponse(res, 405, { error: 'method_not_allowed' }, corsHeaders(req));

  try {
    const user = await requireUser(req);
    const url = new URL(req.url, 'http://x');
    const limit = clampLimit(url.searchParams.get('limit'));
    const requestedLanguage = url.searchParams.get('language') || url.searchParams.get('targetLanguage') || undefined;
    const requestedLevel = url.searchParams.get('level') || undefined;
    const resolved = await ensureLanguageTrack(user.uid, { targetLanguage: requestedLanguage }, {
      level: DEFAULT_LEVEL, targetLanguage: 'en', nativeLanguage: 'es',
    }, { create: false, activate: false, entitlementSource: 'prompts' });
    const language = resolved.targetLanguage;
    const effectiveLevel = VALID_LEVELS.has(requestedLevel) ? requestedLevel : resolved.level;
    const promptSet = await buildPromptSetForTrack({ uid: user.uid, resolved, effectiveLevel });
    const prompts = promptSet.prompts.slice(0, limit).map(publicPromptCard);

    return jsonResponse(res, 200, {
      track: {
        targetLanguage: language,
        nativeLanguage: resolved.nativeLanguage,
        level: effectiveLevel,
        trackLevel: resolved.level,
      },
      courseState: promptSet.courseState,
      nextLesson: promptSet.nextLesson,
      prompts,
    }, corsHeaders(req));
  } catch (err) {
    return handleError(err, req, res);
  }
}
