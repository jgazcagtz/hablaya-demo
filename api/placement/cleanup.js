// Node runtime — placement-session TTL cleanup cron.
//
// Triggered by Vercel Cron (vercel.json schedule). Same auth pattern as
// /api/leagues-rollover: CRON_SECRET as a Bearer token, constant-time
// compared, returns 401 on mismatch.
//
// What it deletes: docs in `users/{uid}/placementSessions/{sid}` whose
// `expiresAt` (set to "now + 24h" by api/placement/start.js) is more than 7
// days in the past. The 7-day cushion lets us reconstruct an abandoned
// session if a learner reports "I started the test and then...", but
// guarantees we don't grow that subcollection unbounded.
//
// We use a Firestore collection-group query so a single ordered scan finds
// stale sessions across every user. Pagination caps the work per run at
// MAX_DELETES_PER_RUN, which fits inside Vercel's 60-second cron budget
// even for large user bases. If more than MAX_DELETES_PER_RUN are eligible
// the next run will pick up where this one left off (we delete oldest-first
// by expiresAt, so progress is monotonic).
//
// The query needs a collection-group index on `placementSessions.expiresAt`;
// it is declared in firestore.indexes.json. Without it Firestore answers
// FAILED_PRECONDITION, which handleError maps to a 400 — so every failure here
// is logged with its code/details to make a missing index obvious from the logs
// instead of silent.

import { corsHeaders, jsonResponse, handleError } from '../../lib/auth-node.js';
import { isCronAuthorized } from '../../lib/cronAuth.js';
import { db } from '../../lib/firebase-admin.js';
import { logError } from '../../lib/logger.js';

const STALE_AFTER_DAYS = 7;
const MAX_DELETES_PER_RUN = 5000;
const BATCH_SIZE = 400; // Firestore batch limit is 500; leave headroom.

// Extracted from the handler so it can be exercised without the HTTP envelope.
export async function runPlacementCleanup({
  database = db(),
  now = Date.now(),
  maxDeletes = MAX_DELETES_PER_RUN,
} = {}) {
  const cutoff = new Date(now - STALE_AFTER_DAYS * 86400000);

  let totalDeleted = 0;
  let batchCount = 0;

  // Loop until we either run out of stale docs OR hit the per-run cap.
  // eslint-disable-next-line no-constant-condition
  while (true) {
    if (totalDeleted >= maxDeletes) break;
    const limit = Math.min(BATCH_SIZE, maxDeletes - totalDeleted);
    const snap = await database.collectionGroup('placementSessions')
      .where('expiresAt', '<', cutoff)
      .orderBy('expiresAt', 'asc')
      .limit(limit)
      .get();
    if (snap.empty) break;
    const batch = database.batch();
    snap.docs.forEach((d) => batch.delete(d.ref));
    await batch.commit();
    totalDeleted += snap.docs.length;
    batchCount += 1;
    if (snap.docs.length < limit) break; // drained the queue
  }

  return {
    deleted: totalDeleted,
    batches: batchCount,
    cutoff: cutoff.toISOString(),
    cappedAt: totalDeleted >= maxDeletes ? maxDeletes : null,
  };
}

export default async function handler(req, res) {
  if (req.method === 'OPTIONS') {
    res.statusCode = 204;
    for (const [k, v] of Object.entries(corsHeaders(req))) res.setHeader(k, v);
    return res.end();
  }
  if (req.method !== 'POST' && req.method !== 'GET') {
    return jsonResponse(res, 405, { error: 'method_not_allowed' }, corsHeaders(req));
  }

  try {
    if (!isCronAuthorized(req, 'placement-cleanup')) {
      return jsonResponse(res, 401, { error: 'unauthorized' }, corsHeaders(req));
    }

    const result = await runPlacementCleanup();
    return jsonResponse(res, 200, result, corsHeaders(req));
  } catch (err) {
    // A missing composite index (FAILED_PRECONDITION) used to leave nothing but
    // a bare 400 in the runtime logs.
    logError('placement-cleanup', 'run_failed', {
      code: err?.code ?? null,
      status: err?.status ?? null,
      details: typeof err?.details === 'string' ? err.details.slice(0, 300) : null,
      err: err?.message || String(err),
    });
    return handleError(err, req, res);
  }
}
