import { createHash } from 'node:crypto';
import { FieldValue } from 'firebase-admin/firestore';
import { db } from './firebase-admin.js';

function refId(path) {
  return createHash('sha256').update(String(path)).digest('hex').slice(0, 40);
}

export function privacyDeletionJobId(uid) {
  return createHash('sha256').update(String(uid)).digest('hex').slice(0, 24);
}

export function privacyDeletionJobDoc(uid) {
  return db().doc(`privacyDeletionJobs/${privacyDeletionJobId(uid)}`);
}

function externalRefData({ path, kind, metadata = null } = {}) {
  if (!path || !kind) return null;
  return {
    path: String(path),
    kind: String(kind),
    ...(metadata && typeof metadata === 'object' ? { metadata } : {}),
    updatedAt: FieldValue.serverTimestamp(),
  };
}

export function externalRefDoc(uid, path) {
  return db().doc(`users/${uid}/externalRefs/${refId(path)}`);
}

export function recordExternalRefInTransaction(tx, uid, input = {}) {
  const data = externalRefData(input);
  if (!uid || !data) return false;
  tx.set(externalRefDoc(uid, data.path), data, { merge: true });
  return true;
}

export async function recordExternalRef(uid, { path, kind, metadata = null } = {}) {
  const data = externalRefData({ path, kind, metadata });
  if (!uid || !data) return;
  await externalRefDoc(uid, data.path).set(data, { merge: true });
}

export async function listExternalRefs(uid) {
  const snap = await db().collection(`users/${uid}/externalRefs`).get();
  return (snap.docs || []).map((doc) => ({ id: doc.id, ...(doc.data() || {}) }));
}

export const __externalRefsTest = { refId, externalRefData };
