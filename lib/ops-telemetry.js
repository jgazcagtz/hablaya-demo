import { createHash, randomUUID } from 'node:crypto';
import { FieldValue } from 'firebase-admin/firestore';
import { db } from './firebase-admin.js';

function actorHash(uid) {
  return uid ? createHash('sha256').update(String(uid)).digest('hex').slice(0, 20) : null;
}

export async function recordOpsEvent(category, { uid = null, code = null, route = null, metadata = null } = {}) {
  const safeCategory = String(category || '').replace(/[^a-z0-9_:-]/gi, '_').slice(0, 64);
  if (!safeCategory) return;
  await db().doc(`opsEvents/${Date.now()}-${randomUUID().slice(0, 12)}`).set({
    category: safeCategory,
    actorHash: actorHash(uid),
    code: code ? String(code).slice(0, 100) : null,
    route: route ? String(route).slice(0, 120) : null,
    metadata: metadata && typeof metadata === 'object' ? metadata : null,
    createdAt: FieldValue.serverTimestamp(),
  });
}
