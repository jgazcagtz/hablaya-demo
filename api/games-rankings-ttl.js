// Node runtime — TTL rollover for weekly arcade ranking buckets.
//
// Weekly gameRankings buckets and their per-run processedRuns markers are
// only readable for the week they name; without this job they accumulate
// forever. Triggered daily by Vercel Cron and guarded by the same
// CRON_SECRET Bearer check as the other maintenance routes. Deletions are
// bounded per invocation so one overrun day can never blow the budget; the
// job converges because every run removes up to ROWS_PER_RUN stale rows.

import { corsHeaders, jsonResponse, handleError } from '../lib/auth-node.js';
import { db } from '../lib/firebase-admin.js';
import { isCronAuthorized } from '../lib/cronAuth.js';
import { weekKeyForDate } from '../lib/game-arcade.js';

const ROWS_PER_RUN = 400;
const MARKERS_PER_BUCKET = 400;
// Keep the live week plus the four before it; 'YYYY-Www' keys compare
// lexicographically, so a plain string compare is the TTL test.
const KEEP_PAST_WEEKS = 4;
const WEEK_MS = 7 * 86400000;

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
    if (!isCronAuthorized(req, 'games-rankings-ttl')) {
      return jsonResponse(res, 401, { error: 'unauthorized' }, corsHeaders(req));
    }

    const cutoffWeek = weekKeyForDate(new Date(Date.now() - KEEP_PAST_WEEKS * WEEK_MS));
    const rowsSnap = await db().collectionGroup('rows').limit(ROWS_PER_RUN).get();
    const staleRows = (rowsSnap.docs || [])
      .filter((doc) => {
        const week = String(doc.data()?.week || '');
        // Rows without a week projection predate the projection and carry no
        // rank for any live week; treat them as stale.
        return !week || week < cutoffWeek;
      });

    const buckets = new Map();
    for (const doc of staleRows) {
      // rows/{uid} → rows collection → {bucket} ancestor doc.
      const bucketId = doc.ref.parent.parent?.()?.id || '';
      if (!bucketId) continue;
      if (!buckets.has(bucketId)) buckets.set(bucketId, []);
      buckets.get(bucketId).push(doc.ref);
    }

    let deletedRows = 0;
    let deletedMarkers = 0;
    for (const [bucketId, rowRefs] of buckets.entries()) {
      const markerSnap = await db()
        .collection(`gameRankings/${bucketId}/processedRuns`)
        .limit(MARKERS_PER_BUCKET)
        .get()
        .catch(() => null);
      const batch = db().batch();
      for (const ref of rowRefs) batch.delete(ref);
      deletedRows += rowRefs.length;
      for (const marker of markerSnap?.docs || []) {
        batch.delete(marker.ref);
        deletedMarkers += 1;
      }
      await batch.commit().catch(() => {});
    }

    return jsonResponse(res, 200, {
      ok: true,
      cutoffWeek,
      scannedRows: rowsSnap.size,
      deletedRows,
      deletedMarkers,
      bucketsTouched: buckets.size,
      more: rowsSnap.size >= ROWS_PER_RUN,
    }, corsHeaders(req));
  } catch (err) {
    return handleError(err, req, res);
  }
}
