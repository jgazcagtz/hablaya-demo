import { createGzip } from 'node:zlib';
import { once } from 'node:events';
import { FieldPath, FieldValue } from 'firebase-admin/firestore';
import { getStorage } from 'firebase-admin/storage';
import { db, getAdminApp } from '../lib/firebase-admin.js';
import { jsonResponse } from '../lib/auth-node.js';
import { activityAttemptExportProjection } from '../lib/activity-attempts.js';
import {
  CONVERSATION_COLLECTIONS,
  LANGUAGE_TRACK_COLLECTIONS,
  USER_ROOT_COLLECTIONS,
  inventoryContract,
} from '../lib/user-data-inventory.js';

const PAGE_SIZE = 250;
const URL_TTL_MS = 24 * 60 * 60 * 1000;

async function resolveStorageBucket() {
  const projectId = process.env.FIREBASE_ADMIN_PROJECT_ID || process.env.PUBLIC_FIREBASE_PROJECT_ID || '';
  const candidates = [...new Set([
    process.env.FIREBASE_STORAGE_BUCKET,
    process.env.PUBLIC_FIREBASE_STORAGE_BUCKET,
    projectId ? `${projectId}.appspot.com` : '',
    projectId ? `${projectId}.firebasestorage.app` : '',
  ].map((value) => String(value || '').trim()).filter(Boolean))];
  if (!candidates.length) throw new Error('firebase_storage_bucket_missing');
  for (const bucketName of candidates) {
    const bucket = getStorage(getAdminApp()).bucket(bucketName);
    try {
      const [exists] = await bucket.exists();
      if (exists) return bucket;
    } catch (error) {
      if (Number(error?.code || error?.statusCode || 0) !== 404) {
        console.warn('[data-export-worker] bucket probe failed', bucketName, error?.message || error);
      }
    }
  }
  throw new Error('firebase_storage_bucket_unavailable');
}

function cronAuthorized(req) {
  const expected = process.env.CRON_SECRET;
  const auth = req.headers?.authorization || req.headers?.Authorization || '';
  return Boolean(expected && auth === `Bearer ${expected}`);
}

function serialize(value) {
  if (value == null) return value;
  if (typeof value?.toDate === 'function') return value.toDate().toISOString();
  if (Array.isArray(value)) return value.map(serialize);
  if (typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, serialize(item)]));
  return value;
}

async function writeLine(gzip, row) {
  if (!gzip.write(`${JSON.stringify(row)}\n`)) await once(gzip, 'drain');
}

async function exportCollection(path, gzip, type = 'document') {
  let cursor = null;
  let count = 0;
  do {
    let query = db().collection(path).orderBy(FieldPath.documentId()).limit(PAGE_SIZE);
    if (cursor) query = query.startAfter(cursor);
    const snap = await query.get();
    for (const doc of snap.docs || []) {
      const documentPath = `${path}/${doc.id}`;
      const raw = doc.data() || {};
      const exportData = /\/activityAttempts\/[^/]+$/.test(documentPath)
        ? activityAttemptExportProjection(raw)
        : raw;
      await writeLine(gzip, { type, path: documentPath, data: serialize(exportData) });
      count += 1;
    }
    cursor = snap.docs?.at(-1) || null;
    if (!cursor || (snap.docs?.length || 0) < PAGE_SIZE) break;
  } while (cursor);
  return count;
}

async function exportUser(jobId, job, bucket) {
  const objectPath = `privacy-exports/${jobId}.jsonl.gz`;
  const file = bucket.file(objectPath);
  const output = file.createWriteStream({
    resumable: false,
    contentType: 'application/x-ndjson',
    metadata: { contentEncoding: 'gzip', cacheControl: 'private, max-age=0, no-store' },
  });
  const gzip = createGzip({ level: 9 });
  gzip.pipe(output);
  const done = once(output, 'finish');
  const failed = once(output, 'error').then(([error]) => Promise.reject(error));

  let documents = 0;
  await writeLine(gzip, {
    type: 'manifest',
    version: 2,
    exportedAt: new Date().toISOString(),
    inventory: inventoryContract(),
    user: { uid: job.uid, email: job.email || null },
  });
  const root = await db().doc(`users/${job.uid}`).get();
  if (root.exists) {
    await writeLine(gzip, { type: 'user', path: `users/${job.uid}`, data: serialize(root.data() || {}) });
    documents += 1;
  }

  for (const collection of USER_ROOT_COLLECTIONS) {
    const path = `users/${job.uid}/${collection}`;
    documents += await exportCollection(path, gzip);
  }

  const legacyConversations = await db().collection(`users/${job.uid}/conversations`).get();
  for (const conversation of legacyConversations.docs || []) {
    for (const nested of CONVERSATION_COLLECTIONS) {
      documents += await exportCollection(`users/${job.uid}/conversations/${conversation.id}/${nested}`, gzip);
    }
  }
  const tracks = await db().collection(`users/${job.uid}/languageTracks`).get();
  for (const track of tracks.docs || []) {
    for (const collection of LANGUAGE_TRACK_COLLECTIONS) {
      const trackPath = `users/${job.uid}/languageTracks/${track.id}/${collection}`;
      documents += await exportCollection(trackPath, gzip);
      if (collection === 'conversations') {
        const conversations = await db().collection(trackPath).get();
        for (const conversation of conversations.docs || []) {
          for (const nested of CONVERSATION_COLLECTIONS) {
            documents += await exportCollection(`${trackPath}/${conversation.id}/${nested}`, gzip);
          }
        }
      }
    }
  }
  const external = await db().collection(`users/${job.uid}/externalRefs`).get();
  for (const refDoc of external.docs || []) {
    const externalPath = String(refDoc.data()?.path || '');
    if (!externalPath) continue;
    const snap = await db().doc(externalPath).get();
    if (snap.exists) {
      await writeLine(gzip, { type: 'external', path: externalPath, kind: refDoc.data()?.kind || null, data: serialize(snap.data() || {}) });
      documents += 1;
    }
  }

  gzip.end();
  await Promise.race([done, failed]);
  const expiresAtMs = Date.now() + URL_TTL_MS;
  const [downloadUrl] = await file.getSignedUrl({ action: 'read', expires: expiresAtMs });
  return { objectPath, downloadUrl, expiresAtMs, documents };
}

async function purgeExpired(bucket) {
  const snap = await db().collection('dataExportJobs').where('status', '==', 'ready').limit(100).get();
  let purged = 0;
  for (const doc of snap.docs || []) {
    const data = doc.data() || {};
    if (Number(data.expiresAtMs || 0) > Date.now()) continue;
    if (data.objectPath) await bucket.file(data.objectPath).delete({ ignoreNotFound: true });
    await doc.ref.set({
      status: 'expired',
      downloadUrl: FieldValue.delete(),
      email: FieldValue.delete(),
      purgedAt: FieldValue.serverTimestamp(),
    }, { merge: true });
    purged += 1;
  }
  return purged;
}

export default async function handler(req, res) {
  if (req.method !== 'GET' && req.method !== 'POST') return jsonResponse(res, 405, { error: 'method_not_allowed' });
  if (!cronAuthorized(req)) return jsonResponse(res, 401, { error: 'unauthorized' });
  const bucket = await resolveStorageBucket();
  const purged = await purgeExpired(bucket);
  const queued = await db().collection('dataExportJobs').where('status', '==', 'queued').limit(3).get();
  const results = [];
  for (const doc of queued.docs || []) {
    await doc.ref.set({ status: 'running', startedAt: FieldValue.serverTimestamp(), updatedAt: FieldValue.serverTimestamp() }, { merge: true });
    try {
      const artifact = await exportUser(doc.id, doc.data() || {}, bucket);
      await doc.ref.set({
        status: 'ready',
        ...artifact,
        completedAt: FieldValue.serverTimestamp(),
        updatedAt: FieldValue.serverTimestamp(),
      }, { merge: true });
      results.push({ jobId: doc.id, status: 'ready', documents: artifact.documents });
    } catch (error) {
      await doc.ref.set({ status: 'failed', error: error?.message || 'export_failed', updatedAt: FieldValue.serverTimestamp() }, { merge: true });
      results.push({ jobId: doc.id, status: 'failed' });
    }
  }
  return jsonResponse(res, 200, { ok: true, purged, processed: results });
}

export const __dataExportWorkerTest = {
  serialize,
  cronAuthorized,
  exportCollection,
  redactActivityAttemptForExport: activityAttemptExportProjection,
  resolveStorageBucket,
};
