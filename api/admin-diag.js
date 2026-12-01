// Admin-only diagnostic endpoint — confirms whether a user's data is
// actually being persisted server-side. Useful when triaging user reports
// of "my progress isn't saving" — gives counts of every subcollection so
// the operator can compare against what the dashboard renders.
//
// Auth (two-factor — either succeeds):
//   1. Authorization: Bearer <token> belongs to an email in HABLAYA_ADMIN_EMAILS
//      and, when HABLAYA_ADMIN_REQUIRE_CLAIM=1, has the admin custom claim, OR
//   2. Header X-Admin-Diag-Token matches process.env.ADMIN_DIAG_TOKEN.
//
// Production guard: in VERCEL_ENV=production, returns 404 (not 403) on
// failed auth so the route is invisible to scanners.
//
// No PII in the response — emails are redacted, names are first-letter only.
//
// Usage:
//   curl -H "Authorization: Bearer <token>" \
//     "https://hablaya.cloud/api/admin-diag?uid=<user-uid>"

import crypto from 'node:crypto';
import { corsHeaders, jsonResponse } from '../lib/auth-node.js';
import { consumeIPSafe, IPRateLimitError } from '../lib/ratelimit-ip.js';
import { adminAccessDeniedReason, assertAdminUid } from '../lib/admin.js';

// Constant-time string compare. Length mismatch returns false without
// short-circuiting per-byte; secrets are fixed-length so length leakage is
// not load-bearing here, but the per-byte compare must be timing-safe.
function timingSafeEqualStr(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string') return false;
  const aBuf = Buffer.from(a, 'utf8');
  const bBuf = Buffer.from(b, 'utf8');
  if (aBuf.length !== bBuf.length) return false;
  return crypto.timingSafeEqual(aBuf, bBuf);
}

function readBearer(req) {
  const h = req.headers?.authorization || req.headers?.Authorization || '';
  const m = /^Bearer\s+(.+)$/.exec(h);
  return m ? m[1] : '';
}

function isProduction() {
  return process.env.VERCEL_ENV === 'production';
}

function redactEmail(e) {
  if (!e || typeof e !== 'string') return null;
  const at = e.indexOf('@');
  if (at < 1) return '***';
  return `${e[0]}***${e.slice(at)}`;
}

function toIso(v) {
  if (!v) return null;
  if (typeof v === 'string') return v;
  if (typeof v === 'number') return new Date(v).toISOString();
  if (typeof v.toDate === 'function') {
    try { return v.toDate().toISOString(); } catch { return null; }
  }
  if (typeof v.toMillis === 'function') {
    try { return new Date(v.toMillis()).toISOString(); } catch { return null; }
  }
  return null;
}

function toMillis(v) {
  if (!v) return 0;
  if (typeof v === 'number') return v;
  if (typeof v === 'string') {
    const t = Date.parse(v);
    return Number.isFinite(t) ? t : 0;
  }
  if (typeof v.toMillis === 'function') {
    try { return v.toMillis(); } catch { return 0; }
  }
  if (typeof v.toDate === 'function') {
    try { return v.toDate().getTime(); } catch { return 0; }
  }
  return 0;
}

async function countCollection(db, path) {
  try {
    const snap = await db.collection(path).count().get();
    return snap.data().count;
  } catch (err) {
    return { error: err?.message || String(err) };
  }
}

function numericCount(value) {
  return Number.isFinite(value) ? value : 0;
}

async function listLanguageTracks(db, uid) {
  try {
    const snap = await db.collection(`users/${uid}/languageTracks`).get();
    return (snap.docs || []).map((doc) => ({ id: doc.id, data: doc.data?.() || {} }));
  } catch {
    return [];
  }
}

async function latestConversationFrom(db, path, source = {}) {
  try {
    const snap = await db.collection(path)
      .orderBy('updatedAt', 'desc').limit(1).get();
    if (snap.empty || !snap.docs?.length) return null;
    const d = snap.docs[0].data() || {};
    return {
      id: snap.docs[0].id,
      language: d.language || source.language || null,
      mode: d.mode || null,
      messageCount: d.messageCount || 0,
      updatedAt: toIso(d.updatedAt),
      updatedAtMs: toMillis(d.updatedAt),
      source: source.source || 'legacy',
    };
  } catch (err) {
    return { error: err?.message || String(err), source: source.source || 'legacy' };
  }
}

async function isAuthorized(req) {
  // Path 1: matching admin token header (operator/CI).
  const tokenHeader = req.headers?.['x-admin-diag-token'] || req.headers?.['X-Admin-Diag-Token'];
  const expected = process.env.ADMIN_DIAG_TOKEN;
  if (tokenHeader && expected && timingSafeEqualStr(String(tokenHeader), String(expected))) {
    return { ok: true, via: 'token' };
  }
  // Path 2: bearer token from an admin-allowlisted email.
  const bearer = readBearer(req);
  if (!bearer) return { ok: false };
  try {
    const { adminAuth } = await import('../lib/firebase-admin.js');
    const decoded = await adminAuth().verifyIdToken(bearer);
    const email = (decoded?.email || '').toLowerCase();
    if (!email) return { ok: false };
    if (!adminAccessDeniedReason(email, decoded || {})) return { ok: true, via: 'email', email };
  } catch {
    return { ok: false };
  }
  return { ok: false };
}

export default async function handler(req, res) {
  if (req.method === 'OPTIONS') {
    res.statusCode = 204;
    for (const [k, v] of Object.entries(corsHeaders(req))) res.setHeader(k, v);
    return res.end();
  }
  if (req.method !== 'GET') {
    return jsonResponse(res, 405, { error: 'method_not_allowed' }, corsHeaders(req));
  }

  // IP throttle — runs before auth so brute-force token guesses are bounded.
  // 10/min per IP is generous for legitimate ops use of a diagnostic endpoint.
  try {
    await consumeIPSafe(req, { bucket: 'admin_diag', limit: 10, windowSec: 60 });
  } catch (e) {
    if (e instanceof IPRateLimitError) {
      // Mirror the 404-in-prod hiding policy below: 429 reveals the route
      // exists, so in production we collapse to 404.
      if (isProduction()) {
        return jsonResponse(res, 404, { error: 'not_found' }, corsHeaders(req));
      }
      return jsonResponse(res, 429, {
        error: 'ip_rate_limited',
        retryAfter: e.retryAfter,
      }, { ...corsHeaders(req), 'Retry-After': String(e.retryAfter) });
    }
    throw e;
  }

  const auth = await isAuthorized(req);
  if (!auth.ok) {
    // Hide the route in production from unauthenticated scanners.
    if (isProduction()) return jsonResponse(res, 404, { error: 'not_found' }, corsHeaders(req));
    return jsonResponse(res, 403, { error: 'forbidden' }, corsHeaders(req));
  }

  let uid;
  try {
    uid = assertAdminUid(req.query?.uid);
  } catch (err) {
    return jsonResponse(res, err.status || 400, { error: err.message || 'uid_required' }, corsHeaders(req));
  }

  let db;
  try {
    const fb = await import('../lib/firebase-admin.js');
    db = fb.db();
  } catch (err) {
    return jsonResponse(res, 500, { error: 'admin_init_failed', detail: err?.message }, corsHeaders(req));
  }

  // Profile (top-level user doc).
  let profile = null;
  try {
    const snap = await db.collection('users').doc(uid).get();
    if (snap.exists) {
      const d = snap.data() || {};
      profile = {
        exists: true,
        emailRedacted: redactEmail(d.email),
        nameInitial: typeof d.displayName === 'string' && d.displayName.length ? d.displayName[0] : null,
        cefrLevel: d.cefrLevel || null,
        nativeLanguage: d.nativeLanguage || null,
        targetLanguage: d.targetLanguage || null,
        createdAt: d.createdAt?.toDate?.()?.toISOString?.() || null,
        lastLogin: d.lastLogin?.toDate?.()?.toISOString?.() || null,
      };
    } else {
      profile = { exists: false };
    }
  } catch (err) {
    profile = { error: err?.message || String(err) };
  }

  // Subcollection counts in parallel.
  const tracks = await listLanguageTracks(db, uid);
  const subcols = ['vocab', 'conversations', 'lessonProgress', 'badges', 'events', 'dailyXp'];
  const counts = {};
  const countBreakdown = {};
  await Promise.all(subcols.map(async (sub) => {
    const legacy = await countCollection(db, `users/${uid}/${sub}`);
    const byTrack = {};
    await Promise.all(tracks.map(async (track) => {
      byTrack[track.id] = await countCollection(db, `users/${uid}/languageTracks/${track.id}/${sub}`);
    }));
    const total = numericCount(legacy)
      + Object.values(byTrack).reduce((sum, value) => sum + numericCount(value), 0);
    counts[sub] = total;
    countBreakdown[sub] = { legacy, tracks: byTrack, total };
  }));

  // Latest conversation + latest event (no message bodies — just metadata).
  const conversationCandidates = await Promise.all([
    latestConversationFrom(db, `users/${uid}/conversations`, { source: 'legacy' }),
    ...tracks.map((track) => latestConversationFrom(
      db,
      `users/${uid}/languageTracks/${track.id}/conversations`,
      { source: 'languageTrack', language: track.id },
    )),
  ]);
  const latestConversation = conversationCandidates
    .filter((item) => item && !item.error)
    .sort((a, b) => b.updatedAtMs - a.updatedAtMs)[0] || conversationCandidates.find((item) => item?.error) || null;
  if (latestConversation && 'updatedAtMs' in latestConversation) delete latestConversation.updatedAtMs;

  let latestEvent = null;
  try {
    const snap = await db.collection(`users/${uid}/events`)
      .orderBy('ts', 'desc').limit(1).get();
    if (!snap.empty) {
      const d = snap.docs[0].data() || {};
      latestEvent = {
        type: d.type || null,
        ts: d.ts?.toDate?.()?.toISOString?.() || null,
      };
    }
  } catch (err) {
    latestEvent = { error: err?.message || String(err) };
  }

  return jsonResponse(res, 200, {
    uid,
    via: auth.via,
    profile,
    counts,
    countBreakdown,
    tracks: tracks.map((track) => ({
      targetLanguage: track.id,
      nativeLanguage: track.data?.nativeLanguage || null,
      cefrLevel: track.data?.cefrLevel || null,
    })),
    latestConversation,
    latestEvent,
    serverTime: new Date().toISOString(),
  }, corsHeaders(req));
}
