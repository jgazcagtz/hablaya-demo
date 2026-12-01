// Node runtime - creates a client-safe ElevenLabs Realtime Scribe token.
// The browser uses the returned single-use token for the WebSocket handshake;
// the server-only ELEVENLABS_API_KEY never leaves this route.

import { requireUser, corsHeaders, jsonResponse, handleError } from '../../lib/auth-node.js';
import { consumeIPSafe } from '../../lib/ratelimit-ip.js';
import { createRealtimeScribeToken } from '../../lib/elevenlabs.js';
import { voiceRolloutForUser } from '../../lib/voice-rollout.js';
import { logError } from '../../lib/logger.js';

export default async function handler(req, res) {
  if (req.method === 'OPTIONS') {
    res.statusCode = 204;
    for (const [k, v] of Object.entries(corsHeaders(req))) res.setHeader(k, v);
    return res.end();
  }
  if (req.method !== 'POST') return jsonResponse(res, 405, { error: 'method_not_allowed' }, corsHeaders(req));

  try {
    const user = await requireUser(req);
    await consumeIPSafe(req, { bucket: 'voice_realtime_token', limit: 30, windowSec: 60 });
    const token = await createRealtimeScribeToken();
    // scribe_v3_live + commit_strategy=turn_prediction ride the existing model
    // pipe, gated server-side by the STT V3 rollout (default 0%) so the client
    // can never self-select a model.
    const sttV3 = voiceRolloutForUser(user.uid).sttV3;
    return jsonResponse(res, 200, {
      ...token,
      model: sttV3 ? 'scribe_v3_live' : (token.model || 'scribe_v2_realtime'),
      commitStrategy: sttV3 ? 'turn_prediction' : 'vad',
    }, { ...corsHeaders(req), 'Cache-Control': 'no-store' });
  } catch (err) {
    if (err?.code === 'missing_elevenlabs_key') {
      return jsonResponse(res, 503, { error: 'stt_unavailable' }, corsHeaders(req));
    }
    if (err?.code === 'upstream_error' || err?.code === 'fetch_failed') {
      logError('voice', 'realtime_token_failed', {
        status: err?.status || null,
        code: err?.code || null,
        err: err?.message || err,
      });
      return jsonResponse(res, 502, { error: 'realtime_stt_token_failed', retryable: true }, corsHeaders(req));
    }
    return handleError(err, req, res);
  }
}
