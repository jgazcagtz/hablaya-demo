// Node runtime — read the authenticated user's current cohort and rank.
//
//   GET /api/leagues   → { tier, cohortId, members[], me, nextRolloverAt, week }
//
// `members` is sorted by weeklyXp desc and limited to 40 (the cohort size + a
// little headroom for join-mid-week stragglers). The client renders the
// leaderboard, the league shield, and a live countdown to next rollover.

import { requireUser, corsHeaders, jsonResponse, handleError } from '../lib/auth-node.js';
import { getCurrentCohortFor, LEAGUES } from '../lib/leagues.js';

export default async function handler(req, res) {
  if (req.method === 'OPTIONS') {
    res.statusCode = 204;
    for (const [k, v] of Object.entries(corsHeaders(req))) res.setHeader(k, v);
    return res.end();
  }
  if (req.method !== 'GET') return jsonResponse(res, 405, { error: 'method_not_allowed' }, corsHeaders(req));

  try {
    const user = await requireUser(req);
    const cohort = await getCurrentCohortFor(user.uid);
    return jsonResponse(res, 200, {
      ...cohort,
      leagues: LEAGUES, // ladder metadata — useful for the shield SVG
    }, corsHeaders(req));
  } catch (err) {
    return handleError(err, req, res);
  }
}
