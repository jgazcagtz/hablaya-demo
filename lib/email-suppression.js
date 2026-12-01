import { createHash } from 'node:crypto';

import { db } from './firebase-admin.js';

export function emailRecipientHash(email) {
  return createHash('sha256')
    .update(String(email || '').trim().toLowerCase(), 'utf8')
    .digest('hex');
}

/**
 * Global fail-closed preflight shared by every Resend-backed stream. Webhook
 * handling writes this tombstone for hard bounces, complaints and provider
 * suppressions; no sender should call Resend again for the same recipient.
 */
export async function isEmailRecipientSuppressed(email) {
  const normalized = String(email || '').trim().toLowerCase();
  if (!normalized) return true;
  const snapshot = await db().doc(`emailRecipientSuppressions/${emailRecipientHash(normalized)}`).get();
  return snapshot.exists;
}
