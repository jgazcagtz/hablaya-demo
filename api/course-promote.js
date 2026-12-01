import {
  corsHeaders,
  handleError,
  jsonResponse,
  requireUser,
} from '../lib/auth-node.js';
import { readBody } from '../lib/http.js';
import { ensureLanguageTrack } from '../lib/languageTracks.js';
import { DEFAULT_LEVEL, validLevelOrNull } from '../lib/levels.js';
import { promoteCompletedLevel } from '../lib/level-promotion.js';
import { consumeIPSafe } from '../lib/ratelimit-ip.js';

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
    await consumeIPSafe(req, { bucket: 'course_promote', limit: 15, windowSec: 60 });
    const body = await readBody(req);
    const fromLevel = validLevelOrNull(body.fromLevel || body.level);
    if (!fromLevel) {
      return jsonResponse(res, 400, { error: 'invalid_level_promotion' }, corsHeaders(req));
    }
    const track = await ensureLanguageTrack(user.uid, {
      targetLanguage: body.language || body.targetLanguage,
    }, {
      level: DEFAULT_LEVEL,
      targetLanguage: 'en',
      nativeLanguage: 'es',
    }, { create: false, activate: false });
    const promotion = await promoteCompletedLevel({
      uid: user.uid,
      language: track.targetLanguage,
      fromLevel,
    });
    return jsonResponse(res, 200, { promotion }, corsHeaders(req));
  } catch (error) {
    return handleError(error, req, res);
  }
}

