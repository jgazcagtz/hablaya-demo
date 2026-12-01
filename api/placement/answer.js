// Node runtime — submit an answer and get the next placement item.
//
//   POST /api/placement/answer
//     body: { sessionId, itemIndex, selectedIndex }
//     returns:
//       { item: <next>, idx: n }                       — more items remain
//       { done: true, requiresWritingSample: true,
//         writingPrompt: { promptInTarget, ... } }     — receptive done
//
// The server compares answers against the cached item's correctIndex (the
// client never sees it). After every 3 items we recompute the band via the
// 2-up/1-down ladder and pick the next item from cache for the new band.

import { requireUser, corsHeaders, jsonResponse, handleError } from '../../lib/auth-node.js';
import { logWarn } from '../../lib/logger.js';
import { db } from '../../lib/firebase-admin.js';
import { FieldValue } from 'firebase-admin/firestore';
import { consume, RateLimitError } from '../../lib/ratelimit.js';
import { planJSON } from '../../lib/providers.js';
import {
  placementBatchPrompt,
  PLACEMENT_BATCH_SCHEMA,
  PLACEMENT_BANDS,
  nextBand,
  placementWritingPromptForBand,
} from '../../lib/placementPrompts.js';
import {
  expectedPlacementSkill,
  filterValidPlacementItems,
  normalizePlacementItem,
  pickUnusedPlacementItem,
  publicPlacementItem,
  PLACEMENT_TOTAL_ITEMS,
} from '../../lib/placementItems.js';

const TOTAL_ITEMS = PLACEMENT_TOTAL_ITEMS;
const WINDOW_SIZE = 3;
const ANSWER_DAILY_LIMIT = 200; // 12 * up to ~16 retries — abuse guard only
const ITEM_BATCH_SIZE = 10;
const PLACEMENT_GENERATE_DAILY = 5;

import { readBody } from '../../lib/http.js';
import { recordCorrectness } from '../../lib/correctness.js';
import { ensureLanguageTrack, trackSubdocPath } from '../../lib/languageTracks.js';
import { DEFAULT_LEVEL } from '../../lib/levels.js';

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
    logWarn('placement.answer', 'invalid_cached_items_filtered', {
      language,
      band,
      invalidCount: invalid.length,
      samples: invalid.slice(0, 5),
    });
  }
  return valid;
}

async function fetchItemById(language, band, id) {
  const ref = db().doc(`placementItems/${tupleId(language, band)}/items/${id}`);
  const snap = await ref.get();
  if (!snap.exists) return null;
  const item = { id: snap.id, ...snap.data() };
  const normalized = normalizePlacementItem(item, { language, band, requireCorrectIndex: true });
  if (!normalized.ok) {
    logWarn('placement.answer', 'invalid_current_item', {
      language,
      band,
      id,
      errors: normalized.errors,
    });
    return null;
  }
  return { ...item, ...normalized.item };
}

// Try multiple bands to find a fallback item when the targeted one is missing
// from Firestore. Prevents 500s when a cached item document is gone.
async function findFallbackItem(language, preferredBand, usedIds, preferredSkill) {
  const bandsToTry = [preferredBand, ...PLACEMENT_BANDS.filter((b) => b !== preferredBand)];
  for (const band of bandsToTry) {
    const cache = await fetchCachedItems(language, band);
    const picked = pickUnusedPlacementItem(cache, usedIds, preferredSkill);
    if (picked.item) return { item: picked.item, band };
  }
  return null;
}

async function generateAndCache({ targetLanguage, band, nativeLanguage }) {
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
  const items = result.plan.items || [];
  const id = tupleId(targetLanguage, band);
  const batch = db().batch();
  let validCount = 0;
  for (const item of items) {
    const normalized = normalizePlacementItem(item, { language: targetLanguage, band, requireCorrectIndex: true });
    if (!normalized.ok) {
      logWarn('placement.answer', 'generated_item_rejected', {
        targetLanguage,
        band,
        skill: item?.skill || null,
        errors: normalized.errors,
      });
      continue;
    }
    const ref = db().collection(`placementItems/${id}/items`).doc();
    batch.set(ref, {
      ...normalized.item,
      language: targetLanguage, band,
      provider: result.provider, model: result.model,
      generatedAt: FieldValue.serverTimestamp(),
    });
    validCount += 1;
  }
  if (validCount) await batch.commit();
  return validCount;
}

function publicItem(item, idx) {
  return publicPlacementItem(item, idx);
}

async function finishEarlyWithWritingPrompt({
  sessionRef,
  session,
  sessionId,
  user,
  nextIndex,
  reachedBand,
  newAnswers,
  newSkillScores,
  reason,
}) {
  const writingPrompt = placementWritingPromptForBand({
    targetLanguage: session.targetLanguage,
    band: reachedBand,
    nativeLanguage: session.nativeLanguage,
  });

  logWarn('placement.answer', 'finish_early_no_next_item', {
    uid: user.uid,
    sessionId,
    reason,
    targetLanguage: session.targetLanguage,
    reachedBand,
    answeredCount: nextIndex,
    originalTotal: session.total || TOTAL_ITEMS,
  });

  await sessionRef.set({
    answers: newAnswers,
    skillScores: newSkillScores,
    currentIndex: nextIndex,
    total: nextIndex,
    finalReceptiveBand: reachedBand,
    writingPromptBand: reachedBand,
    exhaustedItems: true,
    exhaustedItemsReason: reason,
    updatedAt: FieldValue.serverTimestamp(),
  }, { merge: true });

  return {
    done: true,
    requiresWritingSample: true,
    writingPrompt,
    skillScores: newSkillScores,
    exhaustedItems: true,
  };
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
    const sessionId = String(body.sessionId || '').slice(0, 64);
    const itemIndex = Number.isInteger(body.itemIndex) ? body.itemIndex : -1;
    const selectedIndex = Number.isInteger(body.selectedIndex) ? body.selectedIndex : -1;
    let skipped = body.skipped === true;

    if (!sessionId) return jsonResponse(res, 400, { error: 'sessionId_required' }, corsHeaders(req));
    if (itemIndex < 0 || itemIndex >= TOTAL_ITEMS) {
      return jsonResponse(res, 400, { error: 'invalid_itemIndex' }, corsHeaders(req));
    }
    if (!skipped && (selectedIndex < 0 || selectedIndex > 3)) {
      return jsonResponse(res, 400, { error: 'invalid_selectedIndex' }, corsHeaders(req));
    }

    // Cheap abuse guard.
    try {
      await consume({ uid: user.uid, bucket: 'placement_answer_daily', limit: ANSWER_DAILY_LIMIT });
    } catch (e) {
      if (e instanceof RateLimitError) {
        return jsonResponse(res, 429, { error: 'rate_limited', bucket: 'placement_answer_daily' }, corsHeaders(req));
      }
      throw e;
    }

    const resolvedTrack = await ensureLanguageTrack(user.uid, {
      targetLanguage: body.targetLanguage || body.language,
    }, {
      level: DEFAULT_LEVEL, targetLanguage: 'en', nativeLanguage: 'es',
    }, { create: false, activate: false });
    let sessionRef = db().doc(trackSubdocPath(user.uid, resolvedTrack.targetLanguage, 'placementSessions', sessionId));
    let sessionSnap = await sessionRef.get();
    if (!sessionSnap.exists) {
      const legacyRef = db().doc(`users/${user.uid}/placementSessions/${sessionId}`);
      const legacySnap = await legacyRef.get();
      if (legacySnap.exists) {
        sessionRef = legacyRef;
        sessionSnap = legacySnap;
      }
    }
    if (!sessionSnap.exists) {
      return jsonResponse(res, 404, { error: 'session_not_found' }, corsHeaders(req));
    }
    const session = sessionSnap.data();
    if (session.mode === 'voice_v2') {
      return jsonResponse(res, 400, { error: 'voice_answer_required' }, corsHeaders(req));
    }
    if (session.done) {
      return jsonResponse(res, 410, { error: 'session_done' }, corsHeaders(req));
    }

    // Idempotency: caller's itemIndex must match the server's currentIndex.
    // Replays of the same answer return the same response without double-counting.
    if (itemIndex !== session.currentIndex) {
      return jsonResponse(res, 409, { error: 'index_mismatch', expected: session.currentIndex }, corsHeaders(req));
    }

    const currentItemRef = session.items[itemIndex];
    if (!currentItemRef?.id) {
      return jsonResponse(res, 500, { error: 'corrupt_session' }, corsHeaders(req));
    }

    let item = await fetchItemById(session.targetLanguage, currentItemRef.band, currentItemRef.id);
    if (!item) {
      // Item document missing from Firestore — try to find any usable item
      // at the same band that the user hasn't seen, so the session can
      // continue instead of dying with a 500.
      const fallback = await findFallbackItem(
        session.targetLanguage,
        currentItemRef.band,
        session.items.map((i) => i.id),
        currentItemRef.skill,
      );
      if (fallback) {
        logWarn('placement.answer', 'item_missing_fallback', {
          uid: user.uid,
          sessionId,
          missingId: currentItemRef.id,
          fallbackId: fallback.item.id,
          fallbackBand: fallback.band,
        });
        item = fallback.item;
        skipped = true;
        // Overwrite the session slot so subsequent fetches don't fail again.
        session.items[itemIndex] = { id: item.id, band: item.band, skill: item.skill };
      } else {
        return jsonResponse(res, 500, { error: 'item_missing_from_cache' }, corsHeaders(req));
      }
    }

    const correct = !skipped && item.correctIndex === selectedIndex;
    // Append to the rolling correctness buffer alongside the per-session
    // record. The session log lets us reconstruct exactly what the user did
    // in this placement; the rolling buffer feeds recalibration after the
    // test ends so day-to-day learning quality steers level changes too.
    recordCorrectness(user.uid, { source: 'placement', correct, language: session.targetLanguage })
      .catch((e) => logWarn('placement.answer', 'correctness_record_failed', { err: e?.message || e }));
    const newAnswers = [
      ...session.answers,
      { selectedIndex: skipped ? null : selectedIndex, skipped, correctIndex: item.correctIndex, correct, band: item.band, skill: item.skill },
    ];
    const newSkillScores = { ...session.skillScores };
    if (newSkillScores[item.skill]) {
      const [c, t] = newSkillScores[item.skill];
      newSkillScores[item.skill] = [c + (correct ? 1 : 0), t + 1];
    }

    const nextIndex = itemIndex + 1;

    // If we've finished all 12 receptive items, return done with the writing prompt.
    if (nextIndex >= TOTAL_ITEMS) {
      // Pick the writing prompt at the dominant band the user reached.
      // Use the band of their last answered item as the "final receptive band".
      const reachedBand = item.band;
      const writingPrompt = placementWritingPromptForBand({
        targetLanguage: session.targetLanguage,
        band: reachedBand,
        nativeLanguage: session.nativeLanguage,
      });
      await sessionRef.set({
        answers: newAnswers,
        skillScores: newSkillScores,
        currentIndex: nextIndex,
        finalReceptiveBand: reachedBand,
        writingPromptBand: reachedBand,
        updatedAt: FieldValue.serverTimestamp(),
      }, { merge: true });
      return jsonResponse(res, 200, {
        done: true,
        requiresWritingSample: true,
        writingPrompt,
        skillScores: newSkillScores,
      }, corsHeaders(req));
    }

    // Compute the band for the next item. We re-evaluate after every WINDOW_SIZE
    // items: look at the last WINDOW_SIZE answers and apply the ladder.
    let nextItemBand = session.band;
    if (nextIndex % WINDOW_SIZE === 0) {
      const window = newAnswers.slice(-WINDOW_SIZE);
      const correctInWindow = window.filter((a) => a.correct).length;
      nextItemBand = nextBand(session.band, correctInWindow, WINDOW_SIZE);
    }

    // Fetch the next item from cache for the new band; warm if cold.
    let cache = await fetchCachedItems(session.targetLanguage, nextItemBand);
    if (cache.length === 0) {
      let generated = false;
      try {
        await consume({ uid: user.uid, bucket: 'placement_generate_daily', limit: PLACEMENT_GENERATE_DAILY });
        await generateAndCache({
          targetLanguage: session.targetLanguage,
          band: nextItemBand,
          nativeLanguage: session.nativeLanguage,
        });
        cache = await fetchCachedItems(session.targetLanguage, nextItemBand);
        generated = true;
      } catch (e) {
        if (e instanceof RateLimitError) {
          // Rate-limited for generation — fall back to previous band's cache.
        } else {
          logWarn('placement.answer', 'generate_failed', {
            uid: user.uid,
            sessionId,
            band: nextItemBand,
            err: e?.message || e,
          });
        }
      }
      if (cache.length === 0) {
        // Still no items: try the previous band before giving up.
        try {
          cache = await fetchCachedItems(session.targetLanguage, session.band);
        } catch {}
        if (cache.length > 0) {
          nextItemBand = session.band;
        } else if (generated) {
          // We generated but still got nothing — upstream returned no valid items.
          const payload = await finishEarlyWithWritingPrompt({
            sessionRef,
            session,
            sessionId,
            user,
            nextIndex,
            reachedBand: item.band,
            newAnswers,
            newSkillScores,
            reason: 'generated_empty',
          });
          return jsonResponse(res, 200, payload, corsHeaders(req));
        }
      }
    }

    const usedIds = session.items.map((i) => i.id);
    const preferredSkill = Array.isArray(session.skillPlan)
      ? (session.skillPlan[nextIndex] || expectedPlacementSkill(nextIndex))
      : expectedPlacementSkill(nextIndex);
    let picked = pickUnusedPlacementItem(cache, usedIds, preferredSkill);
    if (!picked.item || !picked.matchedSkill) {
      try {
        await consume({ uid: user.uid, bucket: 'placement_generate_daily', limit: PLACEMENT_GENERATE_DAILY });
        await generateAndCache({
          targetLanguage: session.targetLanguage,
          band: nextItemBand,
          nativeLanguage: session.nativeLanguage,
        });
        cache = await fetchCachedItems(session.targetLanguage, nextItemBand);
        picked = pickUnusedPlacementItem(cache, usedIds, preferredSkill);
      } catch (e) {
        if (!(e instanceof RateLimitError)) {
          logWarn('placement.answer', 'preferred_skill_generation_failed', {
            uid: user.uid,
            sessionId,
            band: nextItemBand,
            skill: preferredSkill,
            err: e?.message || e,
          });
        }
      }
    }
    let nextItem = picked.item;
    if (!nextItem) {
      // Cache exhausted at this band — try a neighboring band to keep going.
      const neighborBands = ['B1', 'A2', 'B2', 'A1', 'A0', 'C1', 'C2'].filter((b) => b !== nextItemBand);
      for (const b of neighborBands) {
        const altCache = await fetchCachedItems(session.targetLanguage, b);
        const altPicked = pickUnusedPlacementItem(altCache, usedIds, preferredSkill);
        nextItem = altPicked.item;
        if (nextItem) { nextItemBand = b; break; }
      }
    }
    if (!nextItem) {
      const payload = await finishEarlyWithWritingPrompt({
        sessionRef,
        session,
        sessionId,
        user,
        nextIndex,
        reachedBand: item.band,
        newAnswers,
        newSkillScores,
        reason: 'cache_exhausted',
      });
      return jsonResponse(res, 200, payload, corsHeaders(req));
    }

    await sessionRef.set({
      answers: newAnswers,
      skillScores: newSkillScores,
      currentIndex: nextIndex,
      band: nextItemBand,
      items: [...session.items, { id: nextItem.id, band: nextItem.band, skill: nextItem.skill }],
      updatedAt: FieldValue.serverTimestamp(),
    }, { merge: true });

    return jsonResponse(res, 200, {
      item: publicItem(nextItem, nextIndex),
    }, corsHeaders(req));
  } catch (err) {
    return handleError(err, req, res);
  }
}
