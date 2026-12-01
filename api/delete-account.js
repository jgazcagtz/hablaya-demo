// Idempotent privacy deletion state machine. Provider-owned data and records
// outside users/{uid} are removed before the user tree and Auth identity.

import { FieldValue } from 'firebase-admin/firestore';
import { getStorage } from 'firebase-admin/storage';
import { requireUser, corsHeaders, jsonResponse, handleError } from '../lib/auth-node.js';
import { readBody as readJson, SMALL_MAX_BODY_BYTES } from '../lib/http.js';
import { db, adminAuth, getAdminApp } from '../lib/firebase-admin.js';
import { consume, RateLimitError } from '../lib/ratelimit.js';
import { deleteVoiceClone } from '../lib/elevenlabs.js';
import {
  beginNewsletterAccountDeletion,
  deleteNewsletterResendContact,
} from '../lib/newsletter.js';
import {
  listExternalRefs,
  privacyDeletionJobDoc,
  privacyDeletionJobId,
} from '../lib/external-refs.js';
import { inventoryContract } from '../lib/user-data-inventory.js';
import { logError, logWarn } from '../lib/logger.js';

const ACCOUNT_DELETE_DAILY_LIMIT = 3;
const REAUTH_WINDOW_SEC = 5 * 60;
const readBody = (req) => readJson(req, { maxBytes: SMALL_MAX_BODY_BYTES });

function uidHash(uid) {
  return privacyDeletionJobId(uid);
}

function deletionJobRef(uid) {
  return privacyDeletionJobDoc(uid);
}

async function updateJob(ref, stage, patch = {}) {
  await ref.set({
    stage,
    ...patch,
    inventoryVersion: inventoryContract().version,
    updatedAt: FieldValue.serverTimestamp(),
  }, { merge: true });
}

async function deletePrivateVoice(uid) {
  const ref = db().doc(`users/${uid}/private/privateVoiceClone`);
  const snap = await ref.get();
  const clone = snap.exists ? (snap.data() || {}) : null;
  if (!clone?.providerVoiceId) return { hadClone: false };
  try {
    await deleteVoiceClone({ voiceId: clone.providerVoiceId });
  } catch (error) {
    if (error?.status !== 404) throw error;
    logWarn('delete-account', 'voice_clone_already_missing', { uidHash: uidHash(uid) });
  }
  await ref.set({
    providerVoiceId: FieldValue.delete(),
    status: 'deleted',
    deletedAt: FieldValue.serverTimestamp(),
  }, { merge: true });
  return { hadClone: true };
}

async function deleteExternalData(uid) {
  const refs = await listExternalRefs(uid);
  const failures = [];
  for (const external of refs) {
    const path = String(external.path || '');
    if (!path) continue;
    try {
      const ref = db().doc(path);
      if (external.kind === 'support_event') {
        await ref.set({
          matchedUid: FieldValue.delete(),
          emailHash: FieldValue.delete(),
          anonymizedAt: FieldValue.serverTimestamp(),
        }, { merge: true });
      } else if (external.kind === 'league_member') {
        const cohortId = external.metadata?.cohortId;
        const week = external.metadata?.week;
        await ref.delete();
        if (cohortId && week) {
          await db().doc(`leagues/${week}/cohorts/${cohortId}`).set({
            memberCount: FieldValue.increment(-1),
            members: FieldValue.arrayRemove(uid),
            updatedAt: FieldValue.serverTimestamp(),
          }, { merge: true });
        }
      } else if (external.kind === 'league_cohort') {
        // Cohorts contain aggregate membership counts only. The member record
        // is deleted separately; retain the cohort for the remaining learners.
      } else if (external.kind === 'data_export_job') {
        const job = await ref.get();
        const objectPath = String(job.data()?.objectPath || '');
        if (objectPath) {
          const bucketName = process.env.FIREBASE_STORAGE_BUCKET || process.env.PUBLIC_FIREBASE_STORAGE_BUCKET;
          if (!bucketName) throw new Error('firebase_storage_bucket_missing');
          await getStorage(getAdminApp()).bucket(bucketName).file(objectPath).delete({ ignoreNotFound: true });
        }
        await ref.delete();
      } else if (external.kind === 'newsletter_resend_contact') {
        const contact = await ref.get();
        if (contact.exists && String(contact.data()?.uid || '') !== uid) {
          // The verified address/contact may have been safely transferred after
          // this user's successful deprojection. Never let a stale external
          // reference delete the new owner's provider contact or mapping.
          continue;
        }
        await deleteNewsletterResendContact({ contactId: contact.data()?.contactId });
        await ref.delete();
      } else if (external.kind === 'newsletter_contact_reservation') {
        const reservation = await ref.get();
        const reservationData = reservation.exists ? (reservation.data() || {}) : {};
        if (reservation.exists && String(reservationData.uid || '') !== uid) continue;
        await deleteNewsletterResendContact({
          contactId: reservationData.contactId,
          uid: reservationData.uid || uid,
          recipientHash: reservationData.recipientHash || '',
          // A provider create may have completed while its response was lost.
          // Reusing the same idempotency key materializes only an inert contact,
          // which can then be deterministically removed before the ref is lost.
          recoverInert: reservationData.state === 'creating',
        });
        await ref.delete();
      } else if (external.kind === 'newsletter_recipient_owner') {
        const owner = await ref.get();
        if (!owner.exists || String(owner.data()?.uid || '') === uid) await ref.delete();
      } else if (external.kind === 'email_suppression_tombstone') {
        // Keep the one-way, email-hash-only suppression fence. It contains no
        // uid or raw address and prevents an account deletion/re-registration
        // cycle from reviving mail after a bounce or complaint.
      } else {
        await ref.delete();
      }
    } catch (error) {
      failures.push({ kind: external.kind || 'unknown', path, error: error?.message || String(error) });
    }
  }
  if (failures.length) {
    const error = new Error('external_data_delete_failed');
    error.failures = failures;
    throw error;
  }
  return refs.length;
}

export default async function handler(req, res) {
  if (req.method === 'OPTIONS') {
    res.statusCode = 204;
    for (const [key, value] of Object.entries(corsHeaders(req))) res.setHeader(key, value);
    return res.end();
  }
  if (req.method !== 'POST') return jsonResponse(res, 405, { error: 'method_not_allowed' }, corsHeaders(req));

  try {
    const user = await requireUser(req);
    let body;
    try { body = await readBody(req); } catch { return jsonResponse(res, 400, { error: 'invalid_json' }, corsHeaders(req)); }
    if (body?.confirm !== 'DELETE') return jsonResponse(res, 400, { error: 'confirmation_required' }, corsHeaders(req));

    const authTime = Number(user.claims?.auth_time || 0);
    if (!authTime || Math.floor(Date.now() / 1000) - authTime > REAUTH_WINDOW_SEC) {
      return jsonResponse(res, 401, { error: 'reauth_required', windowSec: REAUTH_WINDOW_SEC }, corsHeaders(req));
    }
    try {
      await consume({ uid: user.uid, bucket: 'account_delete_daily', limit: ACCOUNT_DELETE_DAILY_LIMIT, units: 1 });
    } catch (error) {
      if (error instanceof RateLimitError) {
        return jsonResponse(res, 429, { error: 'account_delete_quota_exceeded', limit: error.limit, used: error.used }, corsHeaders(req));
      }
      throw error;
    }

    const jobRef = deletionJobRef(user.uid);
    const existing = await jobRef.get();
    if (existing.exists && existing.data()?.stage === 'complete') {
      return jsonResponse(res, 200, { deleted: true, replay: true, jobId: jobRef.id }, corsHeaders(req));
    }
    await beginNewsletterAccountDeletion(user.uid, {
      jobPatch: {
        stage: 'provider_cleanup',
        uid: user.uid,
        uidHash: uidHash(user.uid),
        inventoryVersion: inventoryContract().version,
        createdAt: existing.exists ? existing.data()?.createdAt : FieldValue.serverTimestamp(),
        lastError: FieldValue.delete(),
        updatedAt: FieldValue.serverTimestamp(),
      },
    });

    try {
      await deletePrivateVoice(user.uid);
    } catch (error) {
      logError('delete-account', 'voice_clone_delete_failed', { uidHash: uidHash(user.uid), error: error?.message || error });
      await updateJob(jobRef, 'provider_cleanup_failed', { lastError: 'voice_clone_delete_failed', retryable: true });
      return jsonResponse(res, 502, {
        error: 'voice_clone_delete_failed',
        retryable: true,
        deletionPending: true,
        jobId: jobRef.id,
      }, corsHeaders(req));
    }

    await updateJob(jobRef, 'external_cleanup');
    try {
      await deleteExternalData(user.uid);
    } catch (error) {
      logError('delete-account', 'external_cleanup_failed', { uidHash: uidHash(user.uid), failures: error.failures?.length || 0 });
      await updateJob(jobRef, 'external_cleanup_failed', { lastError: 'external_data_delete_failed', retryable: true });
      return jsonResponse(res, 500, {
        error: 'external_data_delete_failed',
        retryable: true,
        deletionPending: true,
        jobId: jobRef.id,
      }, corsHeaders(req));
    }

    await updateJob(jobRef, 'firestore_cleanup');
    try {
      await db().recursiveDelete(db().doc(`users/${user.uid}`));
    } catch (error) {
      await updateJob(jobRef, 'firestore_cleanup_failed', { lastError: 'firestore_delete_failed', retryable: true });
      return jsonResponse(res, 500, { error: 'firestore_delete_failed', retryable: true, deletionPending: true, jobId: jobRef.id }, corsHeaders(req));
    }

    await updateJob(jobRef, 'auth_cleanup', { firestoreDeleted: true });
    try {
      await adminAuth().deleteUser(user.uid);
    } catch (error) {
      if (error?.code !== 'auth/user-not-found') {
        await updateJob(jobRef, 'auth_cleanup_failed', { lastError: error?.code || 'auth_delete_failed', retryable: true });
        return jsonResponse(res, 500, {
          error: 'auth_delete_failed',
          retryable: true,
          firestoreDeleted: true,
          deletionPending: true,
          jobId: jobRef.id,
        }, corsHeaders(req));
      }
    }

    await updateJob(jobRef, 'complete', {
      uid: FieldValue.delete(),
      lastError: FieldValue.delete(),
      retryable: false,
      completedAt: FieldValue.serverTimestamp(),
    });
    return jsonResponse(res, 200, { deleted: true, replay: false, jobId: jobRef.id }, corsHeaders(req));
  } catch (error) {
    return handleError(error, req, res);
  }
}

export const __deleteAccountTest = { uidHash, deletePrivateVoice, deleteExternalData };
