// Node runtime — list / search / fetch / delete user conversations.

import { requireUser, corsHeaders, jsonResponse, handleError } from '../lib/auth-node.js';
import { db } from '../lib/firebase-admin.js';
import { FieldValue } from 'firebase-admin/firestore';
import { engineAlias } from '../lib/providers.js';
import { consume, RateLimitError, CONVERSATIONS_DAILY_LIMIT } from '../lib/ratelimit.js';
import { consumeIPSafe, IPRateLimitError } from '../lib/ratelimit-ip.js';
import { readBody } from '../lib/http.js';
import { ensureLanguageTrack, trackCollectionPath, trackSubdocPath } from '../lib/languageTracks.js';
import { DEFAULT_LEVEL } from '../lib/levels.js';
import { publicPracticeRun } from '../lib/practice-runs.js';
import { canonicalTutorMessage } from '../lib/tutor-output.js';

function safeLimit(value, fallback = 50) {
  const n = Number(value || fallback);
  if (!Number.isFinite(n) || n <= 0) return fallback;
  return Math.min(200, Math.floor(n));
}

function conversationItem(doc) {
  const data = doc.data();
  if (data.hidden === true) return null;
  return {
    id: doc.id,
    title: data.title || '',
    language: data.language || '',
    mode: data.mode || '',
    updatedAt: data.updatedAt?.toMillis?.() || null,
    messageCount: data.messageCount || 0,
  };
}

async function listConversationItems(path, limit) {
  const snap = await db().collection(path).orderBy('updatedAt', 'desc').limit(limit).get();
  return snap.docs.map(conversationItem).filter(Boolean);
}

export default async function handler(req, res) {
  if (req.method === 'OPTIONS') {
    res.statusCode = 204;
    for (const [k, v] of Object.entries(corsHeaders(req))) res.setHeader(k, v);
    return res.end();
  }

  try {
    try {
      await consumeIPSafe(req, { bucket: 'conversations', limit: 120, windowSec: 60 });
    } catch (e) {
      if (e instanceof IPRateLimitError) {
        return jsonResponse(res, 429, {
          error: 'ip_rate_limited',
          retryAfter: e.retryAfter,
        }, { ...corsHeaders(req), 'Retry-After': String(e.retryAfter) });
      }
      throw e;
    }

    const user = await requireUser(req);
    const url = new URL(req.url, 'http://x');
    // /api/conversations[?cid=ABC&action=messages]
    const cid = url.searchParams.get('cid');
    const action = url.searchParams.get('action');
    const limit = safeLimit(url.searchParams.get('limit'));
    const query = (url.searchParams.get('query') || '').toLowerCase().trim();
    const requestedLanguage = url.searchParams.get('language') || url.searchParams.get('targetLanguage') || undefined;
    const resolvedTrack = await ensureLanguageTrack(user.uid, { targetLanguage: requestedLanguage }, {
      level: DEFAULT_LEVEL, targetLanguage: 'en', nativeLanguage: 'es',
    }, { create: false, activate: false });
    const language = resolvedTrack.targetLanguage;

    if (req.method === 'GET') {
      // GET /api/conversations?cid=...&action=messages → load messages for that conv
      if (cid && action === 'messages') {
        let conversationSnap = await db().doc(trackSubdocPath(user.uid, language, 'conversations', cid)).get();
        let msgSnap = await db().collection(`${trackSubdocPath(user.uid, language, 'conversations', cid)}/messages`)
          .orderBy('ts', 'asc').limit(500).get();
        if (!msgSnap.docs?.length) {
          conversationSnap = await db().doc(`users/${user.uid}/conversations/${cid}`).get();
          msgSnap = await db().collection(`users/${user.uid}/conversations/${cid}/messages`)
            .orderBy('ts', 'asc').limit(500).get();
        }
        const conversationData = conversationSnap.exists ? conversationSnap.data() || {} : {};
        // Convert stored provider/model to opaque engine alias on the way
        // out. Existing rows have raw provider names from before the rename;
        // strip those and emit only the alias to keep client surfaces clean.
        // Legacy assistant rows are canonicalized in memory only; this route
        // never rewrites historical Firestore documents.
        const messages = msgSnap.docs.map((d) => {
          const { provider, model, ...rest } = d.data();
          const canonical = rest.role === 'assistant'
            ? canonicalTutorMessage(rest, {
                surface: rest.source === 'voice' || rest.voiceSessionId ? 'speech' : 'chat',
                language: conversationData.nativeLanguage || resolvedTrack.nativeLanguage || '',
              })
            : null;
          return {
            id: d.id,
            ...rest,
            ...(canonical ? canonical : {}),
            engine: engineAlias(provider) || rest.engine || null,
            ts: rest.ts?.toMillis?.() || null,
          };
        }).filter((message) => message.role !== 'assistant' || message.playbackConfirmed !== false)
          .sort((a, b) => {
          const aOrder = Number(a.sortAtMs || a.ts || 0);
          const bOrder = Number(b.sortAtMs || b.ts || 0);
          if (aOrder !== bOrder) return aOrder - bOrder;
          if (a.turnId && a.turnId === b.turnId) return a.role === 'user' ? -1 : 1;
          return String(a.id || '').localeCompare(String(b.id || ''));
          });
        const practiceRunId = String(conversationData.practiceRunId || '').trim();
        let practiceRun = null;
        if (practiceRunId) {
          const practiceRunSnap = await db().doc(trackSubdocPath(user.uid, language, 'practiceRuns', practiceRunId)).get();
          if (practiceRunSnap.exists) {
            practiceRun = publicPracticeRun({ ...practiceRunSnap.data(), practiceRunId });
          }
        }
        return jsonResponse(res, 200, {
          cid,
          messages,
          conversation: {
            id: cid,
            language: conversationData.language || language,
            nativeLanguage: conversationData.nativeLanguage || resolvedTrack.nativeLanguage || '',
            level: conversationData.level || resolvedTrack.cefrLevel || DEFAULT_LEVEL,
            mode: conversationData.mode || 'conversation',
            promptId: conversationData.promptId || '',
            practiceRunId,
          },
          practiceRun,
        }, corsHeaders(req));
      }

      // GET /api/conversations[?query=...] → list
      let items = await listConversationItems(trackCollectionPath(user.uid, language, 'conversations'), limit);
      if (!items.length) {
        const legacyItems = await listConversationItems(`users/${user.uid}/conversations`, limit);
        items = requestedLanguage
          ? legacyItems.filter((i) => !i.language || i.language === language)
          : legacyItems;
      }
      if (query) items = items.filter((i) => (i.title || '').toLowerCase().includes(query));
      return jsonResponse(res, 200, { items, total: items.length }, corsHeaders(req));
    }

    // Per-user daily counter — covers write paths (POST title/save-phrase, DELETE).
    // Read paths stay IP-only since they don't write to Firestore.
    if (req.method === 'POST' || (req.method === 'DELETE' && cid)) {
      try {
        await consume({
          uid: user.uid,
          bucket: 'conversations_daily',
          limit: CONVERSATIONS_DAILY_LIMIT,
          units: 1,
        });
      } catch (e) {
        if (e instanceof RateLimitError) {
          return jsonResponse(res, 429, {
            error: 'conversations_quota_exceeded',
            bucket: 'conversations_daily',
            limit: e.limit,
            used: e.used,
          }, corsHeaders(req));
        }
        throw e;
      }
    }

    if (req.method === 'POST') {
      // POST /api/conversations?cid=...&action=title  body: { title }
      const body = await readBody(req);
      if (cid && action === 'title') {
        const title = String(body.title || '').slice(0, 120);
        await db().doc(trackSubdocPath(user.uid, language, 'conversations', cid)).set({
          title, titleAuto: false, updatedAt: FieldValue.serverTimestamp(),
        }, { merge: true });
        return jsonResponse(res, 200, { ok: true }, corsHeaders(req));
      }
      // POST /api/conversations?cid=...&action=save-phrase  body: { messageId, snippet }
      if (cid && action === 'save-phrase') {
        const { messageId = '', snippet = '' } = body;
        if (!snippet) return jsonResponse(res, 400, { error: 'missing_snippet' }, corsHeaders(req));
        await db().collection(`${trackSubdocPath(user.uid, language, 'conversations', cid)}/savedPhrases`).add({
          messageId, snippet: String(snippet).slice(0, 500),
          savedAt: FieldValue.serverTimestamp(),
        });
        return jsonResponse(res, 200, { ok: true }, corsHeaders(req));
      }
      return jsonResponse(res, 400, { error: 'invalid_action' }, corsHeaders(req));
    }

    if (req.method === 'DELETE' && cid) {
      // Soft-delete by setting hidden flag (preserves data for analytics).
      await db().doc(trackSubdocPath(user.uid, language, 'conversations', cid)).set({
        hidden: true, hiddenAt: FieldValue.serverTimestamp(),
      }, { merge: true });
      return jsonResponse(res, 200, { ok: true }, corsHeaders(req));
    }

    return jsonResponse(res, 405, { error: 'method_not_allowed' }, corsHeaders(req));
  } catch (err) {
    return handleError(err, req, res);
  }
}
