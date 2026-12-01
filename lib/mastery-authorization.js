import { resolveActivityCourseContext } from './course-context.js';

function denied(reason = 'mastery_checkpoint_locked') {
  return {
    authorized: false,
    error: reason,
    creditAuthorized: false,
    curriculum: null,
  };
}

/**
 * Topic mastery checks are course progression events, not exploratory drills.
 * Keep ordinary Practice open, but issue a mastery attempt only when the
 * server-owned course state confirms the exact plan lesson and either:
 *   - every required learning mission is complete, or
 *   - this is a repair retry after an evidence-backed failed checkpoint.
 */
export async function authorizeTopicMasteryContext({
  uid,
  language,
  trackLevel,
  profile = null,
  input = {},
} = {}) {
  const context = await resolveActivityCourseContext({
    uid,
    language,
    trackLevel,
    profile,
    input,
    fallbackSource: 'mastery-check',
  });
  if (context?.creditAuthorized !== true) {
    return denied(context?.authorizationReason || 'mastery_checkpoint_locked');
  }
  const ready = context.masteryReady === true;
  const repairRetry = context.masteryAttempted === true
    && context.masteryPassed !== true;
  if (!ready && !repairRetry) return denied('mastery_checkpoint_locked');
  return {
    ...context,
    authorized: true,
    error: null,
  };
}

