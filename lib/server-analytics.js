// Server-observed analytics events. Client events flow through /api/track;
// moments only the server can witness (streak breaks, freeze auto-burns)
// land in the same users/{uid}/events stream so one query reads both.
//
// Writes are best-effort: an analytics miss must never fail the progress
// award that observed it. Deterministic eventIds make retries idempotent the
// same way client event IDs do in /api/track.

import { FieldValue } from 'firebase-admin/firestore';
import { db } from './firebase-admin.js';
import { logWarn } from './logger.js';
import { isAllowedAnalyticsEvent, sanitizeAnalyticsMeta } from './analytics-events.js';

export function recordServerAnalyticsEvent(uid, type, meta = {}, eventId = '') {
  if (!uid || !isAllowedAnalyticsEvent(type) || !eventId) return Promise.resolve(false);
  const data = {
    type,
    meta: sanitizeAnalyticsMeta(meta),
    ts: FieldValue.serverTimestamp(),
  };
  return db().doc(`users/${uid}/events/${eventId}`).set(data)
    .then(() => true)
    .catch((error) => {
      logWarn('analytics', 'server_event_failed', { type, err: error?.message || error });
      return false;
    });
}
