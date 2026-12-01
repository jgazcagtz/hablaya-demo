// Node runtime — append-only analytics event sink.
// Client batches events and POSTs { events: [{type, meta, ts}, ...] }.
// Hard cap 50 events / minute / user via the existing rate-limit machinery.

import { requireUser, corsHeaders, jsonResponse, handleError } from '../lib/auth-node.js';
import { db } from '../lib/firebase-admin.js';
import { FieldValue } from 'firebase-admin/firestore';
import { isFirestoreAlreadyExistsError } from '../lib/firestore-errors.js';
import { consume, RateLimitError } from '../lib/ratelimit.js';
import {
  isAllowedAnalyticsEvent,
  sanitizeAnalyticsEventId,
  sanitizeAnalyticsMeta,
} from '../lib/analytics-events.js';

import { readBody as _readJson, SMALL_MAX_BODY_BYTES } from '../lib/http.js';

const readBody = (req) => _readJson(req, { maxBytes: SMALL_MAX_BODY_BYTES });

const ACQUISITION_MILESTONE_VERSION = 'v1';
const ACQUISITION_MILESTONE_TYPES = new Set([
  'sign_up',
  'first_practice_start',
  'first_practice_complete',
]);

function acquisitionMilestoneEventId(type) {
  return `acquisition_${type}_${ACQUISITION_MILESTONE_VERSION}`;
}

async function createAcquisitionMilestone(ref, data) {
  try {
    await ref.create(data);
    return 1;
  } catch (err) {
    if (isFirestoreAlreadyExistsError(err)) return 0;
    throw err;
  }
}

export default async function handler(req, res) {
  if (req.method === 'OPTIONS') {
    res.statusCode = 204;
    for (const [k, v] of Object.entries(corsHeaders(req))) res.setHeader(k, v);
    return res.end();
  }
  if (req.method !== 'POST') return jsonResponse(res, 405, { error: 'method_not_allowed' }, corsHeaders(req));

  try {
    const user = await requireUser(req);
    const body = await readBody(req);
    const events = Array.isArray(body.events) ? body.events : [];

    if (!events.length) return jsonResponse(res, 200, { ok: true, written: 0 }, corsHeaders(req));
    if (events.length > 50) return jsonResponse(res, 413, { error: 'too_many_events' }, corsHeaders(req));

    // Per-user, per-day cap (very generous; hard ceiling is real spam protection).
    try {
      await consume({ uid: user.uid, bucket: 'analytics_daily', limit: 1000, units: events.length });
    } catch (e) {
      if (e instanceof RateLimitError) return jsonResponse(res, 429, { error: 'rate_limited' }, corsHeaders(req));
      throw e;
    }

    const batch = db().batch();
    const eventsCol = db().collection(`users/${user.uid}/events`);
    const seenClientEventIds = new Set();
    const seenAcquisitionMilestoneTypes = new Set();
    const acquisitionMilestoneCreates = [];
    let batchedWrites = 0;
    for (const e of events) {
      if (!e || typeof e.type !== 'string' || !isAllowedAnalyticsEvent(e.type)) continue;
      const safeMeta = sanitizeAnalyticsMeta(e.meta);
      const data = {
        type: e.type,
        meta: safeMeta,
        ts: FieldValue.serverTimestamp(),
      };

      if (ACQUISITION_MILESTONE_TYPES.has(e.type)) {
        if (seenAcquisitionMilestoneTypes.has(e.type)) continue;
        seenAcquisitionMilestoneTypes.add(e.type);
        acquisitionMilestoneCreates.push({
          ref: eventsCol.doc(acquisitionMilestoneEventId(e.type)),
          data,
        });
        continue;
      }

      const clientEventId = sanitizeAnalyticsEventId(e.id);
      if (clientEventId && seenClientEventIds.has(clientEventId)) continue;
      if (clientEventId) seenClientEventIds.add(clientEventId);
      // A validated client ID makes network retries idempotent. Legacy clients
      // without an ID keep the append-only auto-ID behavior.
      const docRef = clientEventId ? eventsCol.doc(clientEventId) : eventsCol.doc();
      batch.set(docRef, data);
      batchedWrites++;
    }

    // Registration and first-practice milestones use Firestore's atomic create
    // precondition. A retry cannot overwrite the original timestamp or attribution, while
    // an ALREADY_EXISTS result does not prevent unrelated batched events from
    // being committed. Any other create error remains a real request failure.
    const operations = [];
    if (batchedWrites) {
      operations.push(Promise.resolve()
        .then(() => batch.commit())
        .then(() => batchedWrites));
    }
    for (const { ref, data } of acquisitionMilestoneCreates) {
      operations.push(Promise.resolve()
        .then(() => createAcquisitionMilestone(ref, data)));
    }
    const results = await Promise.allSettled(operations);
    const failed = results.find((result) => result.status === 'rejected');
    // Persistence failures may contain a full private Firestore resource path
    // in REST error bodies. Keep the client queue retryable without exposing it.
    if (failed) return jsonResponse(res, 503, { error: 'analytics_unavailable' }, corsHeaders(req));
    const written = results.reduce(
      (sum, result) => sum + (result.status === 'fulfilled' ? result.value : 0),
      0,
    );
    return jsonResponse(res, 200, { ok: true, written }, corsHeaders(req));
  } catch (err) {
    return handleError(err, req, res);
  }
}
