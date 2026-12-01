// Node runtime — gamification surface (badges list + streak freeze).

import { requireUser, corsHeaders, jsonResponse, handleError } from '../lib/auth-node.js';
import { db } from '../lib/firebase-admin.js';
import { FieldValue } from 'firebase-admin/firestore';
import { BADGES } from '../lib/badges.js';
import { readBody as _readJson, SMALL_MAX_BODY_BYTES } from '../lib/http.js';
import { ensureLanguageTrack, trackCollectionPath, trackSubdocPath } from '../lib/languageTracks.js';
import { DEFAULT_LEVEL } from '../lib/levels.js';
import {
  accountProgressFields,
  accountProgressPath,
  seedAccountProgress,
} from '../lib/account-progress.js';

const readBody = (req) => _readJson(req, { maxBytes: SMALL_MAX_BODY_BYTES });

export default async function handler(req, res) {
  if (req.method === 'OPTIONS') {
    res.statusCode = 204;
    for (const [k, v] of Object.entries(corsHeaders(req))) res.setHeader(k, v);
    return res.end();
  }

  try {
    const user = await requireUser(req);
    const url = new URL(req.url, 'http://x');
    const path = url.pathname;
    const requestedLanguage = url.searchParams.get('language') || url.searchParams.get('targetLanguage') || undefined;

    // GET /api/gamification?action=badges
    if (req.method === 'GET') {
      const resolvedTrack = await ensureLanguageTrack(user.uid, { targetLanguage: requestedLanguage }, {
        level: DEFAULT_LEVEL, targetLanguage: 'en', nativeLanguage: 'es',
      }, { create: false, activate: false });
      const language = resolvedTrack.targetLanguage;
      const action = url.searchParams.get('action') || 'badges';
      if (action === 'badges') {
        const [accountSnap, trackSnap] = await Promise.all([
          db().collection(`users/${user.uid}/badges`).get(),
          db().collection(trackCollectionPath(user.uid, language, 'badges')).get(),
        ]);
        const badgeDocs = new Map();
        for (const doc of trackSnap.docs || []) badgeDocs.set(doc.id, doc);
        for (const doc of accountSnap.docs || []) badgeDocs.set(doc.id, doc);
        const earned = new Set(badgeDocs.keys());
        const earnedAt = {};
        badgeDocs.forEach((d, id) => { earnedAt[id] = d.data().awardedAt?.toMillis?.() || null; });
        const items = BADGES.map((b) => ({
          ...b,
          earned: earned.has(b.id),
          awardedAt: earnedAt[b.id] || null,
        }));
        return jsonResponse(res, 200, { items }, corsHeaders(req));
      }
      return jsonResponse(res, 400, { error: 'invalid_action' }, corsHeaders(req));
    }

    if (req.method === 'POST') {
      const body = await readBody(req);
      const action = body.action || url.searchParams.get('action');
      const resolvedTrack = await ensureLanguageTrack(user.uid, {
        targetLanguage: body.language || body.targetLanguage || requestedLanguage,
      }, {
        level: DEFAULT_LEVEL, targetLanguage: 'en', nativeLanguage: 'es',
      }, { create: true, activate: false });
      const language = resolvedTrack.targetLanguage;

      if (action === 'streak_freeze') {
        // Burn one freeze. Max 2 available (server gates). The client passes
        // a UUID `requestId` so retries from a flaky network don't double-spend
        // — the transaction returns the prior result on replay instead of
        // decrementing twice.
        const requestId = typeof body.requestId === 'string'
          ? body.requestId.slice(0, 80)
          : null;
        const accountRef = db().doc(accountProgressPath(user.uid));
        const trackRef = db().doc(trackSubdocPath(user.uid, language, 'progress', 'summary'));
        const result = await db().runTransaction(async (tx) => {
          const accountSnap = await tx.get(accountRef);
          const trackSnap = await tx.get(trackRef);
          const cur = seedAccountProgress(
            accountSnap.exists ? (accountSnap.data() || {}) : {},
            trackSnap.exists ? (trackSnap.data() || {}) : {},
            { language },
          );
          if (requestId && cur.lastFreezeRequestId === requestId) {
            return {
              ok: true,
              remaining: cur.streakFreezesAvailable ?? 0,
              replay: true,
            };
          }
          const avail = cur.streakFreezesAvailable ?? 2;
          if (avail <= 0) return { ok: false, reason: 'no_freezes' };
          const patch = {
            streakFreezesAvailable: avail - 1,
            streakFreezesUsed: (cur.streakFreezesUsed || 0) + 1,
            lastStreakFreezeAt: FieldValue.serverTimestamp(),
          };
          if (requestId) patch.lastFreezeRequestId = requestId;
          const next = {
            ...cur,
            ...patch,
          };
          tx.set(accountRef, {
            ...accountProgressFields(next),
            updatedAt: FieldValue.serverTimestamp(),
          }, { merge: true });
          tx.set(trackRef, patch, { merge: true });
          return { ok: true, remaining: avail - 1 };
        });
        const status = result.ok ? 200 : 409;
        return jsonResponse(res, status, result, corsHeaders(req));
      }

      if (action === 'set_daily_goal') {
        const goal = Math.max(10, Math.min(500, Math.round(body.dailyGoalXp || 50)));
        const accountRef = db().doc(accountProgressPath(user.uid));
        const trackRef = db().doc(trackSubdocPath(user.uid, language, 'progress', 'summary'));
        await db().runTransaction(async (tx) => {
          const accountSnap = await tx.get(accountRef);
          const trackSnap = await tx.get(trackRef);
          const current = seedAccountProgress(
            accountSnap.exists ? (accountSnap.data() || {}) : {},
            trackSnap.exists ? (trackSnap.data() || {}) : {},
            { language },
          );
          tx.set(accountRef, {
            ...accountProgressFields({ ...current, dailyGoalXp: goal }),
            updatedAt: FieldValue.serverTimestamp(),
          }, { merge: true });
          tx.set(trackRef, { dailyGoalXp: goal }, { merge: true });
        });
        return jsonResponse(res, 200, { ok: true, dailyGoalXp: goal }, corsHeaders(req));
      }

      return jsonResponse(res, 400, { error: 'invalid_action' }, corsHeaders(req));
    }

    return jsonResponse(res, 405, { error: 'method_not_allowed' }, corsHeaders(req));
  } catch (err) {
    return handleError(err, req, res);
  }
}
