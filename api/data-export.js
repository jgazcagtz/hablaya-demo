// Asynchronous user-data export job API. The cron worker writes a paginated,
// gzip-compressed JSONL artifact to Firebase Storage.

import { createHash } from 'node:crypto';
import { FieldValue } from 'firebase-admin/firestore';
import { requireUser, corsHeaders, jsonResponse, handleError } from '../lib/auth-node.js';
import { readBody as readJson, SMALL_MAX_BODY_BYTES } from '../lib/http.js';
import { db } from '../lib/firebase-admin.js';
import { consume, RateLimitError } from '../lib/ratelimit.js';
import { inventoryContract } from '../lib/user-data-inventory.js';
import { recordExternalRef } from '../lib/external-refs.js';

const ACTIVE = new Set(['queued', 'running']);
const readBody = (req) => readJson(req, { maxBytes: SMALL_MAX_BODY_BYTES });

function dayKey() { return new Date().toISOString().slice(0, 10); }
function exportJobId(uid, day = dayKey()) {
  return createHash('sha256').update(`${uid}:${day}:data-export-v2`).digest('hex').slice(0, 32);
}
function publicJob(id, data = {}) {
  const expiryMs = data.expiresAt?.toMillis?.() || Number(data.expiresAtMs || 0);
  const expired = data.status === 'ready' && expiryMs > 0 && expiryMs <= Date.now();
  return {
    jobId: id,
    status: expired ? 'expired' : (data.status || 'queued'),
    createdAt: data.createdAt?.toMillis?.() || null,
    completedAt: data.completedAt?.toMillis?.() || null,
    expiresAt: expiryMs || null,
    downloadUrl: expired ? null : (data.downloadUrl || null),
    error: data.status === 'failed' ? (data.error || 'export_failed') : null,
    retryable: data.status === 'failed',
  };
}

export default async function handler(req, res) {
  if (req.method === 'OPTIONS') {
    res.statusCode = 204;
    for (const [key, value] of Object.entries(corsHeaders(req))) res.setHeader(key, value);
    return res.end();
  }
  if (!['GET', 'POST'].includes(req.method)) return jsonResponse(res, 405, { error: 'method_not_allowed' }, corsHeaders(req));

  try {
    const user = await requireUser(req);
    const url = new URL(req.url, 'http://local');
    if (req.method === 'GET') {
      const jobId = String(url.searchParams.get('jobId') || '').trim();
      if (!/^[a-f0-9]{32}$/.test(jobId)) return jsonResponse(res, 400, { error: 'job_id_required' }, corsHeaders(req));
      const snap = await db().doc(`dataExportJobs/${jobId}`).get();
      if (!snap.exists || snap.data()?.uid !== user.uid) return jsonResponse(res, 404, { error: 'export_job_not_found' }, corsHeaders(req));
      return jsonResponse(res, 200, publicJob(jobId, snap.data()), corsHeaders(req));
    }

    await readBody(req).catch(() => ({}));
    const activeSnap = await db().collection('dataExportJobs').where('uid', '==', user.uid).limit(20).get();
    const active = (activeSnap.docs || []).find((doc) => ACTIVE.has(doc.data()?.status));
    if (active) return jsonResponse(res, 202, publicJob(active.id, active.data()), corsHeaders(req));

    const id = exportJobId(user.uid);
    const ref = db().doc(`dataExportJobs/${id}`);
    const existing = await ref.get();
    if (existing.exists) {
      const data = existing.data() || {};
      if (data.status === 'failed' || data.status === 'expired') {
        await ref.set({
          status: 'queued',
          error: FieldValue.delete(),
          downloadUrl: FieldValue.delete(),
          objectPath: FieldValue.delete(),
          expiresAtMs: FieldValue.delete(),
          completedAt: FieldValue.delete(),
          retryCount: FieldValue.increment(1),
          updatedAt: FieldValue.serverTimestamp(),
        }, { merge: true });
        return jsonResponse(res, 202, publicJob(id, { ...data, status: 'queued', error: null }), corsHeaders(req));
      }
      return jsonResponse(res, ACTIVE.has(data.status) ? 202 : 200, publicJob(id, data), corsHeaders(req));
    }
    try {
      await consume({ uid: user.uid, bucket: 'data_export_daily', limit: 1, units: 1 });
    } catch (error) {
      if (error instanceof RateLimitError) {
        return jsonResponse(res, 429, { error: 'data_export_daily_limit', limit: 1 }, corsHeaders(req));
      }
      throw error;
    }

    await ref.create({
      uid: user.uid,
      email: user.email || null,
      status: 'queued',
      inventoryVersion: inventoryContract().version,
      createdAt: FieldValue.serverTimestamp(),
      updatedAt: FieldValue.serverTimestamp(),
    });
    await recordExternalRef(user.uid, { path: `dataExportJobs/${id}`, kind: 'data_export_job' });
    return jsonResponse(res, 202, publicJob(id, { status: 'queued' }), corsHeaders(req));
  } catch (error) {
    return handleError(error, req, res);
  }
}

export const __dataExportTest = { exportJobId, publicJob };
