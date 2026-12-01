import { corsHeaders, handleError, jsonResponse, requireUser } from '../lib/auth-node.js';
import { readBody, SMALL_MAX_BODY_BYTES } from '../lib/http.js';
import {
  claimLearningReminderPrompt,
  dismissLearningReminderPrompt,
  getLearningReminderStatus,
  neverAskLearningReminder,
  startLearningReminders,
  stopLearningReminders,
  updateLearningReminders,
} from '../lib/learning-reminders.js';
import { consumeIPSafe } from '../lib/ratelimit-ip.js';

export default async function handler(req, res) {
  if (req.method === 'OPTIONS') {
    res.statusCode = 204;
    for (const [key, value] of Object.entries(corsHeaders(req))) res.setHeader(key, value);
    return res.end();
  }
  try {
    const user = await requireUser(req);
    if (req.method === 'GET') {
      return jsonResponse(res, 200, await getLearningReminderStatus(user.uid), corsHeaders(req));
    }
    if (req.method !== 'POST') {
      return jsonResponse(res, 405, { error: 'method_not_allowed' }, corsHeaders(req));
    }
    const body = await readBody(req, { maxBytes: SMALL_MAX_BODY_BYTES });
    switch (body.action) {
      case 'status':
        return jsonResponse(res, 200, await getLearningReminderStatus(user.uid), corsHeaders(req));
      case 'claim_prompt': {
        await consumeIPSafe(req, { bucket: 'learning_reminder_prompt', limit: 40, windowSec: 86400 });
        const result = await claimLearningReminderPrompt(user.uid, body);
        return jsonResponse(res, 200, result, corsHeaders(req));
      }
      case 'dismiss_prompt':
        return jsonResponse(res, 200, await dismissLearningReminderPrompt(user.uid, body), corsHeaders(req));
      case 'never_ask':
        return jsonResponse(res, 200, await neverAskLearningReminder(user.uid), corsHeaders(req));
      case 'start': {
        await consumeIPSafe(req, { bucket: 'learning_reminder_start', limit: 10, windowSec: 86400 });
        const result = await startLearningReminders(user.uid, body);
        return jsonResponse(res, 200, result, corsHeaders(req));
      }
      case 'update':
        return jsonResponse(res, 200, await updateLearningReminders(user.uid, body), corsHeaders(req));
      case 'stop':
        return jsonResponse(res, 200, await stopLearningReminders(user.uid), corsHeaders(req));
      default:
        return jsonResponse(res, 400, { error: 'invalid_action' }, corsHeaders(req));
    }
  } catch (error) {
    return handleError(error, req, res);
  }
}
