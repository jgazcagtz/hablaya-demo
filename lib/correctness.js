// Correctness signal — rolling record of graded learner outputs.
//
// Recalibration (lib/recalibrate.js) used to promote on engagement alone
// (XP days + days-at-level), which let a user who grinds vocab without
// understanding climb the CEFR ladder. This module is the closed-loop
// fix: every time a lesson, story choice, café turn, or placement item is
// graded, the result is appended to a per-user rolling buffer, and the
// derived rate gates promotion (≥75% over the last 30 items) and surfaces
// demotion suggestions (<50% over the last 30 items).
//
// Storage: users/{uid}/correctness/summary holds a single document with a
// bounded `recent` array. We use a transaction so concurrent grader
// writes (e.g. a quiz finishing at the same time as a placement item)
// don't drop events.

import { db } from './firebase-admin.js';
import { FieldValue } from 'firebase-admin/firestore';
import { isAllowedLang, pickAllowed } from './languages.js';
import { trackSubdocPath } from './languageTracks.js';

// Rolling buffer size. We score over the last 30 items (MIN_FOR_DECISION
// in lib/recalibrate.js) and surface 7-day rates for telemetry, so a 50-
// item buffer comfortably covers both windows even for a 5-session-per-day
// power user.
const RECENT_LIMIT = 50;

function weakCountsFor(events, limit = 5) {
  const weakCounts = new Map();
  for (const event of events) {
    const items = Array.isArray(event?.weakItems) ? event.weakItems : [];
    for (const item of items) {
      const key = String(item || '').trim().toLowerCase();
      if (!key) continue;
      weakCounts.set(key, (weakCounts.get(key) || 0) + 1);
    }
  }
  return Array.from(weakCounts.entries())
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .slice(0, limit)
    .map(([item, count]) => ({ item, count }));
}

function averageScore(events, field = 'score') {
  const scores = events
    .map((event) => Number(event?.[field]))
    .filter(Number.isFinite);
  if (!scores.length) return null;
  return scores.reduce((sum, value) => sum + value, 0) / scores.length;
}

export const CORRECTNESS_SOURCES = new Set([
  'lesson',
  'story',
  'cafe',
  'placement',
  'pronunciation',
  'mastery',
]);

// Pure helper — derives the rate windows from a `recent[]` array. Exported
// so lib/recalibrate.js and tests can compute summaries without a Firestore
// round-trip.
export function summarizeCorrectness(recent) {
  const arr = Array.isArray(recent) ? recent : [];
  const last30 = arr.slice(-30);
  const total30 = last30.length;
  const correct30 = last30.filter((e) => e && e.correct).length;
  const sevenDaysAgo = Date.now() - 7 * 86400000;
  const last7d = arr.filter((e) => e && Number(e.ts) >= sevenDaysAgo);
  const total7d = last7d.length;
  const correct7d = last7d.filter((e) => e.correct).length;
  const weakEvents = arr.slice(-20).filter((event) => event && !event.correct);
  const pronunciationEvents = arr.slice(-30).filter((event) =>
    event && (event.source === 'pronunciation' || event.skill === 'pronunciation'));
  const toneEvents = pronunciationEvents.filter((event) =>
    event?.focusType === 'tone' || Number.isFinite(Number(event?.toneScore)));
  const focusTypeCounts = new Map();
  for (const event of pronunciationEvents) {
    const focusType = String(event?.focusType || '').trim().toLowerCase();
    if (!focusType) continue;
    focusTypeCounts.set(focusType, (focusTypeCounts.get(focusType) || 0) + 1);
  }
  const pronunciationAverage = averageScore(pronunciationEvents);
  const toneAverage = averageScore(toneEvents, 'toneScore');
  return {
    total30,
    correct30,
    rate30: total30 > 0 ? correct30 / total30 : null,
    total7d,
    correct7d,
    rate7d: total7d > 0 ? correct7d / total7d : null,
    weakItems: weakCountsFor(weakEvents),
    pronunciation: {
      total: pronunciationEvents.length,
      averageScore: pronunciationAverage == null ? null : Number(pronunciationAverage.toFixed(2)),
      weakItems: weakCountsFor(pronunciationEvents),
      focusTypes: Array.from(focusTypeCounts.entries())
        .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
        .slice(0, 5)
        .map(([type, count]) => ({ type, count })),
    },
    tone: {
      total: toneEvents.length,
      averageScore: toneAverage == null ? null : Number(toneAverage.toFixed(2)),
      weakItems: weakCountsFor(toneEvents),
    },
  };
}

// Append one graded outcome. Best-effort — failures are logged but never
// thrown to the caller (graders run in fire-and-forget mode after the
// learner-facing response has already been sent).
function correctnessDocPath(uid, language) {
  return language && isAllowedLang(language)
    ? trackSubdocPath(uid, pickAllowed(language, 'en'), 'correctness', 'summary')
    : `users/${uid}/correctness/summary`;
}

function safeWeakItems(value) {
  if (!Array.isArray(value)) return [];
  return Array.from(new Set(value
    .map((item) => String(item || '').trim().slice(0, 80))
    .filter(Boolean)))
    .slice(0, 8);
}

export async function recordCorrectness(uid, {
  source,
  correct,
  ts = Date.now(),
  language,
  score,
  skill,
  weakItems,
  lessonId,
  context,
  focusType,
  toneScore,
} = {}) {
  if (!uid) return;
  if (!CORRECTNESS_SOURCES.has(source)) return;
  const safeLanguage = language && isAllowedLang(language) ? pickAllowed(language, 'en') : null;
  const event = {
    ts: Number(ts) || Date.now(),
    correct: !!correct,
    source,
    ...(safeLanguage ? { language: safeLanguage } : {}),
  };
  const numericScore = Number(score);
  if (Number.isFinite(numericScore)) event.score = Math.max(0, Math.min(1, numericScore));
  if (skill) event.skill = String(skill).slice(0, 40);
  if (focusType) event.focusType = String(focusType).trim().toLowerCase().slice(0, 40);
  if (lessonId) event.lessonId = String(lessonId).slice(0, 120);
  if (context) event.context = String(context).slice(0, 120);
  const numericToneScore = Number(toneScore);
  if (Number.isFinite(numericToneScore)) event.toneScore = Math.max(0, Math.min(1, numericToneScore));
  const safeWeak = safeWeakItems(weakItems);
  if (safeWeak.length) event.weakItems = safeWeak;
  const ref = db().doc(correctnessDocPath(uid, safeLanguage));
  try {
    await db().runTransaction(async (tx) => {
      const snap = await tx.get(ref);
      const cur = snap.exists ? (snap.data() || {}) : {};
      const recent = Array.isArray(cur.recent) ? cur.recent.slice() : [];
      recent.push(event);
      if (recent.length > RECENT_LIMIT) recent.splice(0, recent.length - RECENT_LIMIT);
      tx.set(ref, {
        recent,
        lastUpdatedAt: FieldValue.serverTimestamp(),
      }, { merge: true });
    });
  } catch (e) {
    console.warn('[correctness] record_failed', uid, source, safeLanguage || 'legacy', e?.message || e);
  }
}

export async function getCorrectnessSummary(uid, { language } = {}) {
  const empty = summarizeCorrectness([]);
  if (!uid) return empty;
  try {
    const safeLanguage = language && isAllowedLang(language) ? pickAllowed(language, 'en') : null;
    const snap = await db().doc(correctnessDocPath(uid, safeLanguage)).get();
    if (!snap.exists) return empty;
    return summarizeCorrectness(snap.data()?.recent || []);
  } catch (e) {
    console.warn('[correctness] read_failed', uid, language || 'legacy', e?.message || e);
    return empty;
  }
}
