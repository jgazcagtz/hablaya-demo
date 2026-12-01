import { corsHeaders, handleError, jsonResponse } from '../lib/auth-node.js';
import { isCronAuthorized } from '../lib/cronAuth.js';
import { dispatchDueLearningReminders } from '../lib/learning-reminders.js';
import { dispatchDueRetention } from '../lib/retention-email.js';
import { dispatchLeagueDigestPushes, pushDispatchEnabled } from '../lib/push-dispatch.js';
import { leagueOutcomesForWeek, weekKeyFor } from '../lib/leagues.js';

export default async function handler(req, res) {
  if (req.method !== 'GET' && req.method !== 'POST') return jsonResponse(res, 405, { error: 'method_not_allowed' }, corsHeaders(req));
  try {
    if (!isCronAuthorized(req, 'retention-dispatch')) return jsonResponse(res, 401, { error: 'unauthorized' }, corsHeaders(req));
    const retention = await dispatchDueRetention();
    let learningReminders;
    try {
      learningReminders = await dispatchDueLearningReminders();
    } catch (error) {
      console.error('[learning-reminder-dispatch]', error?.message || error);
      learningReminders = {
        enabled: false,
        attempted: 0,
        sent: 0,
        skipped: 0,
        failed: 1,
        error: 'learning_reminders_unavailable',
      };
    }
    // Weekly league-results digest rides the same hourly run. The week that
    // just closed matches leagues-rollover's target; the digest is idempotent
    // per week and stays a no-op unless PUSH_DISPATCH_ENABLED is set.
    let leagueDigest = { enabled: false, attempted: 0, sent: 0, done: false };
    if (pushDispatchEnabled()) {
      try {
        const closedWeek = weekKeyFor(new Date(Date.now() - 6 * 86400000));
        const { outcomes } = await leagueOutcomesForWeek(closedWeek);
        leagueDigest = await dispatchLeagueDigestPushes({ week: closedWeek, outcomes });
      } catch (error) {
        console.error('[league-digest-dispatch]', error?.message || error);
        leagueDigest = { enabled: true, attempted: 0, sent: 0, done: false, error: 'league_digest_unavailable' };
      }
    }
    // Preserve the legacy top-level challenge summary for existing monitors.
    return jsonResponse(res, 200, { ...retention, learningReminders, leagueDigest }, corsHeaders(req));
  } catch (error) {
    return handleError(error, req, res);
  }
}
