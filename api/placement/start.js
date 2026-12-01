// Node runtime — start an adaptive CEFR placement session.
//
//   POST /api/placement/start
//     body: { targetLanguage, nativeLanguage }
//     returns: { sessionId, item: { idx, skill, prompt, options[], transcript? }, total: 12 }
//
// Flow:
//   1. requireUser → IP throttle → daily start cap (30/day)
//   2. Resolve initial band: B1 (mid-ladder)
//   3. Warm cache for (targetLanguage, B1) if cold — capped per user/day
//   4. Pick a random unused item from cache, store the session at
//      users/{uid}/placementSessions/{sid} with 12 placeholder slots
//   5. Return the first item (correctIndex stripped)

import { requireUser, corsHeaders, jsonResponse, handleError } from '../../lib/auth-node.js';
import { db } from '../../lib/firebase-admin.js';
import { FieldValue } from 'firebase-admin/firestore';
import { consume, RateLimitError } from '../../lib/ratelimit.js';
import { consumeIPSafe, IPRateLimitError } from '../../lib/ratelimit-ip.js';
import { planJSON } from '../../lib/providers.js';
import { logError, logWarn } from '../../lib/logger.js';
import {
  placementBatchPrompt,
  PLACEMENT_BATCH_SCHEMA,
} from '../../lib/placementPrompts.js';
import {
  expectedPlacementSkill,
  filterValidPlacementItems,
  normalizePlacementItem,
  pickUnusedPlacementItem,
  publicPlacementItem,
  PLACEMENT_SKILL_PLAN,
  PLACEMENT_TOTAL_ITEMS,
} from '../../lib/placementItems.js';
import { ALLOWED_LANGS } from '../../lib/languages.js';
import { ensureLanguageTrack, setActiveLanguageTrack, trackSubdocPath } from '../../lib/languageTracks.js';
import { DEFAULT_LEVEL } from '../../lib/levels.js';
import { assertPlacementRetakeAccess } from '../../lib/entitlements.js';
import { createVoicePlacement, voicePlacementPrompt, VOICE_PLACEMENT_MODE } from '../../lib/placementVoice.js';

const TOTAL_ITEMS = PLACEMENT_TOTAL_ITEMS;
const INITIAL_BAND = 'B1';
const PLACEMENT_START_DAILY = 30;
const PLACEMENT_GENERATE_DAILY = 5;
const ITEM_BATCH_SIZE = 10;
const SESSION_TTL_HOURS = 24;

import { readBody } from '../../lib/http.js';

function tupleId(language, band) {
  return `${language}_${band}`;
}

async function fetchCachedItems(language, band, max = 30) {
  const id = tupleId(language, band);
  const snap = await db().collection(`placementItems/${id}/items`)
    .orderBy('generatedAt', 'desc').limit(max).get();
  const raw = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
  const { valid, invalid } = filterValidPlacementItems(raw, { language, band });
  if (invalid.length) {
    logWarn('placement.start', 'invalid_cached_items_filtered', {
      language,
      band,
      invalidCount: invalid.length,
      samples: invalid.slice(0, 5),
    });
  }
  return valid;
}

async function generateItemBatch({ targetLanguage, band, nativeLanguage }) {
  const sys = placementBatchPrompt({ targetLanguage, band, count: ITEM_BATCH_SIZE, nativeLanguage });
  const userMsg = `Generate the ${ITEM_BATCH_SIZE} placement items now. Language=${targetLanguage}, band=${band}.`;
  const result = await planJSON({
    schema: PLACEMENT_BATCH_SCHEMA,
    requested: 'glm',
    messages: [
      { role: 'system', content: sys },
      { role: 'user', content: userMsg },
    ],
    temperature: 0.6,
    maxTokens: 3000,
  });
  return { items: result.plan.items || [], provider: result.provider, model: result.model };
}

async function cacheItems({ language, band, items, provider, model }) {
  const id = tupleId(language, band);
  const batch = db().batch();
  const ids = [];
  for (const item of items) {
    const normalized = normalizePlacementItem(item, { language, band, requireCorrectIndex: true });
    if (!normalized.ok) {
      logWarn('placement.start', 'generated_item_rejected', {
        language,
        band,
        skill: item?.skill || null,
        errors: normalized.errors,
      });
      continue;
    }
    const ref = db().collection(`placementItems/${id}/items`).doc();
    batch.set(ref, {
      ...normalized.item,
      language, band,
      provider, model,
      generatedAt: FieldValue.serverTimestamp(),
    });
    ids.push(ref.id);
  }
  if (ids.length) await batch.commit();
  return ids;
}

function publicItem(item, idx) {
  // Strip correctIndex + internal QA notes before sending to client.
  return publicPlacementItem(item, idx);
}

export default async function handler(req, res) {
  if (req.method === 'OPTIONS') {
    res.statusCode = 204;
    for (const [k, v] of Object.entries(corsHeaders(req))) res.setHeader(k, v);
    return res.end();
  }
  if (req.method !== 'POST') {
    return jsonResponse(res, 405, { error: 'method_not_allowed' }, corsHeaders(req));
  }

  try {
    const user = await requireUser(req);
    const body = await readBody(req);
    let targetLanguage = ALLOWED_LANGS.includes(body.targetLanguage) ? body.targetLanguage : 'en';
    let nativeLanguage = ALLOWED_LANGS.includes(body.nativeLanguage) ? body.nativeLanguage : 'es';
    const existing = await ensureLanguageTrack(user.uid, { targetLanguage, nativeLanguage }, {
      level: DEFAULT_LEVEL, targetLanguage, nativeLanguage,
    }, { create: false, activate: false });
    assertPlacementRetakeAccess({ profile: existing.profile, track: existing.track });
    const track = await setActiveLanguageTrack(user.uid, { targetLanguage, nativeLanguage }, {
      level: DEFAULT_LEVEL, targetLanguage, nativeLanguage,
    });
    targetLanguage = track.targetLanguage;
    nativeLanguage = track.nativeLanguage;

    // IP throttle (defense in depth).
    try {
      await consumeIPSafe(req, { bucket: 'placement_start', limit: 30, windowSec: 60 });
    } catch (e) {
      if (e instanceof IPRateLimitError) {
        return jsonResponse(res, 429, { error: 'ip_rate_limited', retryAfter: e.retryAfter },
          { ...corsHeaders(req), 'Retry-After': String(e.retryAfter) });
      }
      throw e;
    }

    // Per-user daily start cap.
    try {
      await consume({ uid: user.uid, bucket: 'placement_start_daily', limit: PLACEMENT_START_DAILY });
    } catch (e) {
      if (e instanceof RateLimitError) {
        return jsonResponse(res, 429, { error: 'rate_limited', bucket: 'placement_start_daily' }, corsHeaders(req));
      }
      throw e;
    }

    if (body.mode === VOICE_PLACEMENT_MODE) {
      const expiresAt = new Date(Date.now() + SESSION_TTL_HOURS * 3600 * 1000);
      const sessionId = Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
      let session;
      try {
        session = await createVoicePlacement({ uid: user.uid, targetLanguage, nativeLanguage, expiresAt });
      } catch (error) {
        logWarn('placement.start', 'voice_generation_failed', { uid: user.uid, code: error?.code || null });
        return jsonResponse(res, 502, { error: 'placement_unavailable', retryable: true }, corsHeaders(req));
      }
      await db().doc(trackSubdocPath(user.uid, targetLanguage, 'placementSessions', sessionId)).set(session);
      return jsonResponse(res, 200, { sessionId, mode: VOICE_PLACEMENT_MODE, total: session.total,
        prompt: voicePlacementPrompt(session), expiresAt: expiresAt.toISOString(), ttlHours: SESSION_TTL_HOURS,
      }, corsHeaders(req));
    }

    // Warm cache if needed. Capped at 2 generations/day/user so a user who
    // tries every (language, band) tuple can't drain the budget.
    let cache = await fetchCachedItems(targetLanguage, INITIAL_BAND);
    if (cache.length === 0) {
      try {
        await consume({ uid: user.uid, bucket: 'placement_generate_daily', limit: PLACEMENT_GENERATE_DAILY });
      } catch (e) {
        if (e instanceof RateLimitError) {
          return jsonResponse(res, 429, { error: 'rate_limited', bucket: 'placement_generate_daily' }, corsHeaders(req));
        }
        throw e;
      }
      try {
        const { items, provider, model } = await generateItemBatch({ targetLanguage, band: INITIAL_BAND, nativeLanguage });
        const cachedIds = await cacheItems({ language: targetLanguage, band: INITIAL_BAND, items, provider, model });
        if (cachedIds.length === 0) {
          logWarn('placement.start', 'no_valid_generated_items', {
            uid: user.uid,
            targetLanguage,
            nativeLanguage,
            band: INITIAL_BAND,
            provider,
            model,
            itemCount: Array.isArray(items) ? items.length : 0,
          });
          return jsonResponse(res, 502, { error: 'placement_unavailable', retryable: true }, corsHeaders(req));
        }
      } catch (e) {
        logError('placement.start', 'generation_failed', {
          uid: user.uid,
          targetLanguage,
          nativeLanguage,
          band: INITIAL_BAND,
          code: e?.code || null,
          err: e?.message || e,
        });
        return jsonResponse(res, 502, { error: 'placement_unavailable', retryable: true }, corsHeaders(req));
      }
      cache = await fetchCachedItems(targetLanguage, INITIAL_BAND);
    }

    if (cache.length === 0) {
      return jsonResponse(res, 502, { error: 'placement_unavailable', retryable: true }, corsHeaders(req));
    }

    const firstSkill = expectedPlacementSkill(0);
    let picked = pickUnusedPlacementItem(cache, [], firstSkill);
    if (!picked.item || !picked.matchedSkill) {
      try {
        await consume({ uid: user.uid, bucket: 'placement_generate_daily', limit: PLACEMENT_GENERATE_DAILY });
        const { items, provider, model } = await generateItemBatch({ targetLanguage, band: INITIAL_BAND, nativeLanguage });
        await cacheItems({ language: targetLanguage, band: INITIAL_BAND, items, provider, model });
        cache = await fetchCachedItems(targetLanguage, INITIAL_BAND);
        picked = pickUnusedPlacementItem(cache, [], firstSkill);
      } catch (e) {
        logWarn('placement.start', 'preferred_skill_generation_failed', {
          uid: user.uid,
          targetLanguage,
          nativeLanguage,
          band: INITIAL_BAND,
          skill: firstSkill,
          err: e?.message || e,
        });
      }
    }
    if (!picked.item) picked = pickUnusedPlacementItem(cache, [], null);
    const firstItem = picked.item;
    if (!firstItem) {
      return jsonResponse(res, 502, { error: 'placement_unavailable', retryable: true }, corsHeaders(req));
    }

    const sessionId = Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
    const expiresAt = new Date(Date.now() + SESSION_TTL_HOURS * 3600 * 1000);
    const sessionData = {
      uid: user.uid,
      targetLanguage,
      nativeLanguage,
      total: TOTAL_ITEMS,
      currentIndex: 0,
      band: INITIAL_BAND,
      skillPlan: PLACEMENT_SKILL_PLAN,
      // items[] is the running record of items shown — server side only,
      // never streamed back. Each entry has the chosen item id + band served.
      items: [{ id: firstItem.id, band: firstItem.band, skill: firstItem.skill }],
      // answers[] lines up with items[]; populated on each /answer call.
      answers: [],
      // skillScores: { reading: [correct, total], ... }
      skillScores: {
        reading: [0, 0], grammar: [0, 0], vocab: [0, 0], listening: [0, 0],
      },
      createdAt: FieldValue.serverTimestamp(),
      expiresAt,
      done: false,
    };
    const sessionRef = db().doc(trackSubdocPath(user.uid, targetLanguage, 'placementSessions', sessionId));
    await sessionRef.set(sessionData);

    return jsonResponse(res, 200, {
      sessionId,
      total: TOTAL_ITEMS,
      item: publicItem(firstItem, 0),
      // Expose the server-side TTL so the client can warn the user (or auto-
      // restart) if they leave the test idle long enough for it to expire.
      // Server enforces this regardless; this is a UX hint.
      expiresAt: expiresAt.toISOString(),
      ttlHours: SESSION_TTL_HOURS,
    }, corsHeaders(req));
  } catch (err) {
    return handleError(err, req, res);
  }
}
