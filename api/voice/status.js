// Node runtime - non-secret ElevenLabs voice readiness report.
// Returns env var names and booleans, never actual voice IDs or API keys.

import { requireUser, corsHeaders, jsonResponse, handleError } from '../../lib/auth-node.js';
import { voiceReadiness } from '../../lib/elevenlabs.js';
import { voiceRolloutForUser } from '../../lib/voice-rollout.js';
import { experienceReleaseForUser } from '../../lib/experience-release.js';

export default async function handler(req, res) {
  if (req.method === 'OPTIONS') {
    res.statusCode = 204;
    for (const [k, v] of Object.entries(corsHeaders(req))) res.setHeader(k, v);
    return res.end();
  }
  if (req.method !== 'GET') return jsonResponse(res, 405, { error: 'method_not_allowed' }, corsHeaders(req));

  try {
    const user = await requireUser(req);
    const readiness = voiceReadiness();
    // The coordinated release keeps synthesis behind the quota-metered HTTP
    // proxy until direct provider sockets can enforce the same character cap.
    const meteredOnly = experienceReleaseForUser(user.uid);
    return jsonResponse(res, 200, {
      ...readiness,
      ...(meteredOnly ? {
        tts: { ...readiness.tts, transport: 'http_stream', websocket: { ...readiness.tts?.websocket, enabled: false } },
        media: { ...readiness.media, ttsWebsocket: false },
      } : {}),
      rollout: voiceRolloutForUser(user.uid),
    }, { ...corsHeaders(req), 'Cache-Control': 'no-store' });
  } catch (err) {
    return handleError(err, req, res);
  }
}
