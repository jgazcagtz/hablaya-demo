import { requireUser, corsHeaders, jsonResponse, handleError } from '../../lib/auth-node.js';
import { readBody, SMALL_MAX_BODY_BYTES } from '../../lib/http.js';
import { consumeIPSafe } from '../../lib/ratelimit-ip.js';
import { consume } from '../../lib/ratelimit.js';

const MAX_PROMPT_CHARS = 600;
const ALLOWED_PURPOSES = new Set(['story_scene', 'roleplay_backdrop', 'vocabulary_image', 'tutor_clip']);

export default async function handler(req, res) {
  if (req.method === 'OPTIONS') {
    res.statusCode = 204;
    for (const [key, value] of Object.entries(corsHeaders(req))) res.setHeader(key, value);
    return res.end();
  }
  if (req.method !== 'POST') return jsonResponse(res, 405, { error: 'method_not_allowed' }, corsHeaders(req));

  try {
    const user = await requireUser(req);
    await consumeIPSafe(req, { bucket: 'media_visual', limit: 8, windowSec: 60 });
    await consume({ uid: user.uid, bucket: 'media_visual', limit: 12 });
    const body = await readBody(req, { maxBytes: SMALL_MAX_BODY_BYTES });
    const purpose = String(body?.purpose || '').trim().toLowerCase();
    const prompt = String(body?.prompt || '').trim().replace(/\s+/g, ' ').slice(0, MAX_PROMPT_CHARS);
    const hasBinaryInput = Object.keys(body || {}).some((key) => /(?:file|audio|video|image|base64|blob)/i.test(key));

    if (hasBinaryInput) return jsonResponse(res, 400, { error: 'visual_text_only' }, corsHeaders(req));
    if (!ALLOWED_PURPOSES.has(purpose)) return jsonResponse(res, 400, { error: 'visual_purpose_invalid' }, corsHeaders(req));
    if (prompt.length < 4) return jsonResponse(res, 400, { error: 'prompt_required' }, corsHeaders(req));

    res.setHeader('X-Media-Provider', 'none');
    res.setHeader('X-Media-Model', 'none');
    res.setHeader('X-Media-Cache', 'fallback');
    res.setHeader('X-Media-Fallback', 'static');
    return jsonResponse(res, 503, {
      error: 'visual_generation_unavailable',
      fallback: 'static',
      purpose,
    }, corsHeaders(req));
  } catch (err) {
    return handleError(err, req, res);
  }
}
