// Node runtime — diagnostic endpoint for production auth issues.
//
// Public response (no Authorization header):
//   { server: 'ok', serverTime }
//
// Admin response (Authorization: Bearer <token> belongs to an email listed in
// HABLAYA_ADMIN_EMAILS, plus the admin claim when HABLAYA_ADMIN_REQUIRE_CLAIM=1):
//   Full diagnostic — env-var presence, project IDs, admin SDK init state,
//   token verification details. Useful for debugging auth-401 storms.
//
// Non-admin authed response: 403.
//
// Why gate this: the previous public response leaked admin/public project IDs,
// which is enough for an attacker to confirm Firebase project naming or to
// sniff multi-tenant misconfigs. The diagnostic value is for operators only.

import { corsHeaders, isFirebaseCredentialError, jsonResponse } from '../lib/auth-node.js';
import { adminAccessDeniedReason } from '../lib/admin.js';

function readBearer(req) {
  const h = req.headers?.authorization || req.headers?.Authorization || '';
  const m = /^Bearer\s+(.+)$/.exec(h);
  return m ? m[1] : '';
}

export default async function handler(req, res) {
  if (req.method === 'OPTIONS') {
    res.statusCode = 204;
    for (const [k, v] of Object.entries(corsHeaders(req))) res.setHeader(k, v);
    return res.end();
  }
  if (req.method !== 'GET') return jsonResponse(res, 405, { error: 'method_not_allowed' }, corsHeaders(req));

  const token = readBearer(req);

  // No token → minimal liveness response. Nothing about Firebase config leaks.
  if (!token) {
    return jsonResponse(res, 200, {
      server: 'ok',
      serverTime: new Date().toISOString(),
    }, corsHeaders(req));
  }

  // Token provided → verify it and check admin allowlist.
  let decoded = null;
  let verifyError = null;
  try {
    const { adminAuth } = await import('../lib/firebase-admin.js');
    decoded = await adminAuth().verifyIdToken(token);
  } catch (e) {
    verifyError = {
      code: e?.code || e?.errorInfo?.code || 'unknown',
      message: (e?.message || '').slice(0, 240),
    };
  }

  const email = (decoded?.email || '').toLowerCase();
  const deniedReason = adminAccessDeniedReason(email, decoded || {});

  if (deniedReason) {
    // Non-admin: don't reveal whether token verification succeeded or not.
    return jsonResponse(res, 403, { error: 'forbidden', reason: deniedReason }, corsHeaders(req));
  }

  // Admin → full diagnostic.
  const out = {
    server: 'ok',
    serverTime: new Date().toISOString(),
    env: {
      adminProjectIdSet:   !!process.env.FIREBASE_ADMIN_PROJECT_ID,
      adminClientEmailSet: !!process.env.FIREBASE_ADMIN_CLIENT_EMAIL,
      adminPrivateKeySet:  !!process.env.FIREBASE_ADMIN_PRIVATE_KEY,
      publicProjectIdSet:  !!process.env.PUBLIC_FIREBASE_PROJECT_ID,
      adminProjectId:  process.env.FIREBASE_ADMIN_PROJECT_ID  || null,
      publicProjectId: process.env.PUBLIC_FIREBASE_PROJECT_ID || null,
      projectsMatch: (process.env.FIREBASE_ADMIN_PROJECT_ID || '') === (process.env.PUBLIC_FIREBASE_PROJECT_ID || ''),
      allowedOriginsSet: !!process.env.ALLOWED_ORIGINS,
    },
    adminInit: { ok: false, error: null },
    firestore: { ok: false, error: null },
    token: {
      provided: true,
      verified: !verifyError,
      uid: decoded?.uid || null,
      email: decoded?.email || null,
      audience: decoded?.aud || null,
      issuer: decoded?.iss || null,
      expSec: decoded?.exp || null,
      audienceMatchesAdmin: !!decoded?.aud && decoded.aud === process.env.FIREBASE_ADMIN_PROJECT_ID,
      errorCode: verifyError?.code || null,
      errorMessage: verifyError?.message || null,
    },
  };

  try {
    const { adminAuth } = await import('../lib/firebase-admin.js');
    adminAuth();
    out.adminInit.ok = true;
  } catch (e) {
    out.adminInit.ok = false;
    out.adminInit.error = e?.message || String(e);
  }

  try {
    const { db } = await import('../lib/firebase-admin.js');
    await db().collection('__diag').limit(1).get();
    out.firestore.ok = true;
  } catch (e) {
    out.firestore.ok = false;
    out.firestore.error = isFirebaseCredentialError(e)
      ? 'firebase_admin_credentials_rejected'
      : (e?.message || String(e)).slice(0, 240);
  }

  return jsonResponse(res, 200, out, corsHeaders(req));
}
