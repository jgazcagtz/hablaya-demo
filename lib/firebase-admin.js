// Lazy-initialized Firebase Admin singleton (Node runtime only).
import { initializeApp, cert, getApps } from 'firebase-admin/app';
import { initializeFirestore } from 'firebase-admin/firestore';
import { getAuth } from 'firebase-admin/auth';
import { getMessaging } from 'firebase-admin/messaging';

let _app = null;
let _db = null;

export function getAdminApp() {
  if (_app) return _app;
  if (getApps().length) {
    _app = getApps()[0];
    return _app;
  }
  const { FIREBASE_ADMIN_PROJECT_ID, FIREBASE_ADMIN_CLIENT_EMAIL, FIREBASE_ADMIN_PRIVATE_KEY } = process.env;
  if (!FIREBASE_ADMIN_PROJECT_ID || !FIREBASE_ADMIN_CLIENT_EMAIL || !FIREBASE_ADMIN_PRIVATE_KEY) {
    throw new Error('Firebase Admin env vars missing');
  }
  _app = initializeApp({
    credential: cert({
      projectId: FIREBASE_ADMIN_PROJECT_ID,
      clientEmail: FIREBASE_ADMIN_CLIENT_EMAIL,
      privateKey: FIREBASE_ADMIN_PRIVATE_KEY.replace(/\\n/g, '\n'),
    }),
  });
  return _app;
}

export function db() {
  if (_db) return _db;
  _db = initializeFirestore(getAdminApp(), { preferRest: true });
  return _db;
}
export function adminAuth() { return getAuth(getAdminApp()); }
export function adminMessaging() { return getMessaging(getAdminApp()); }
