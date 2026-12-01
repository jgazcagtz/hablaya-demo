import { FieldValue } from 'firebase-admin/firestore';
import { adminAuth, db } from './firebase-admin.js';
import { isFirestoreAlreadyExistsError } from './firestore-errors.js';

export const ACQUISITION_AVAILABILITY_EVENT = 'acquisition_context_availability_v1';
const SIGNUP_WINDOW_MS = 30 * 60 * 1000;

export async function recordAcquisitionAvailability(uid, input, { firestore = db(), auth = adminAuth(), now = Date.now() } = {}) {
  if (!uid || !input || typeof input !== 'object' || Array.isArray(input)
    || Object.keys(input).some(key => !['version', 'availability'].includes(key))
    || input.version !== 1 || !['available', 'unavailable'].includes(input.availability)) return false;
  const ref = firestore.doc(`users/${uid}/events/${ACQUISITION_AVAILABILITY_EVENT}`);
  if ((await ref.get()).exists) return true;
  const account = await auth.getUser(uid);
  const createdAt = Date.parse(account.metadata?.creationTime || '');
  if (!Number.isFinite(createdAt) || createdAt > now || now - createdAt >= SIGNUP_WINDOW_MS) return false;
  try {
    await ref.create({ type: ACQUISITION_AVAILABILITY_EVENT, version: 1, availability: input.availability, ts: FieldValue.serverTimestamp() });
  } catch (error) {
    if (!isFirestoreAlreadyExistsError(error)) throw error;
  }
  return true;
}
