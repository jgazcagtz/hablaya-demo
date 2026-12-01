// Node runtime - legacy illustration cache endpoint.
//
// HablaYa no longer generates images through third-party image APIs. This
// route is kept only so older cached story art can still render if a legacy
// client asks for the exact same prompt tuple. Cache misses return a clear
// disabled response.

import { requireUser, corsHeaders, jsonResponse, handleError } from '../lib/auth-node.js';
import { db } from '../lib/firebase-admin.js';
import { FieldValue } from 'firebase-admin/firestore';
import { sanitizeInline, looksLikeInjection, logInjectionBlock } from '../lib/prompts.js';
import { createHash } from 'node:crypto';
import { readBody } from '../lib/http.js';
import { consumeIPSafe } from '../lib/ratelimit-ip.js';

const ALLOWED_STYLES = new Set(['vivid', 'natural']);
const ALLOWED_SIZES = new Set(['1024x1024', '1792x1024', '1024x1792']);
const MAX_PROMPT_LEN = 600;

function cacheKey({ prompt, style, size }) {
  return createHash('sha256').update(`${prompt}|${style}|${size}`).digest('hex').slice(0, 32);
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
    await requireUser(req);
    await consumeIPSafe(req, { bucket: 'illustrate', limit: 30, windowSec: 60 });

    const body = await readBody(req);
    let { prompt, style = 'vivid', size = '1024x1024' } = body;
    if (typeof prompt === 'string' && looksLikeInjection(prompt)) {
      logInjectionBlock('illustrate', prompt);
      return jsonResponse(res, 400, { error: 'invalid_prompt' }, corsHeaders(req));
    }
    prompt = sanitizeInline(prompt, MAX_PROMPT_LEN);
    if (!prompt) return jsonResponse(res, 400, { error: 'prompt_required' }, corsHeaders(req));
    if (!ALLOWED_STYLES.has(style)) style = 'vivid';
    if (!ALLOWED_SIZES.has(size)) size = '1024x1024';

    const cacheRef = db().doc(`illustrations/${cacheKey({ prompt, style, size })}`);
    const cached = await cacheRef.get();
    if (cached.exists) {
      cacheRef.set(
        { hits: FieldValue.increment(1), lastUsedAt: FieldValue.serverTimestamp() },
        { merge: true },
      ).catch(() => {});
      return jsonResponse(res, 200, {
        url: cached.data().url,
        source: 'cache',
        prompt: cached.data().prompt,
      }, corsHeaders(req));
    }

    return jsonResponse(res, 410, {
      error: 'illustration_generation_disabled',
      message: 'Story image generation is disabled because no image provider is approved.',
    }, corsHeaders(req));
  } catch (err) {
    return handleError(err, req, res);
  }
}
