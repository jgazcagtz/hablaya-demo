import { FieldValue } from 'firebase-admin/firestore';
import { db } from './firebase-admin.js';
import { trackSubdocPath } from './languageTracks.js';
import { createHash } from 'node:crypto';
import { clampTzOffset, localDayKey } from './timezone.js';

const MAX_RECENT = 24;
const MAX_ACTIVITY_PROFILES = 60;
const DAY_MS = 24 * 60 * 60 * 1000;

function cleanId(value, max = 100) {
  return String(value || '')
    .trim()
    .replace(/[^a-zA-Z0-9._:-]/g, '_')
    .slice(0, max);
}

function cleanText(value, max = 120) {
  return String(value || '').replace(/\s+/g, ' ').trim().slice(0, max);
}

function finiteScore(value) {
  const score = Number(value);
  if (!Number.isFinite(score)) return null;
  const normalized = score > 1 ? score / 100 : score;
  return Math.max(0, Math.min(1, normalized));
}

export function activitySummaryRef(uid, language) {
  return db().doc(trackSubdocPath(uid, language, 'activitySummary', 'current'));
}

async function resolveActivityTzOffset(uid, supplied) {
  if (supplied !== undefined && supplied !== null && supplied !== '') {
    return clampTzOffset(supplied, 0);
  }
  try {
    const profileSnap = await db().doc(`users/${uid}`).get();
    if (profileSnap.exists) return clampTzOffset(profileSnap.data()?.tzOffsetMinutes, 0);
  } catch {}
  return 0;
}

function activitySummaryEventRef(uid, language, activityId, eventId) {
  const markerId = createHash('sha256')
    .update(`${activityId}\u0000${eventId}`)
    .digest('hex');
  return db().doc(trackSubdocPath(uid, language, 'activitySummaryEvents', markerId));
}

export async function recordActivitySummary({
  uid,
  language,
  activityId,
  mode = '',
  skill = '',
  status = 'completed',
  score = null,
  weakItems = [],
  responseModality = '',
  topicId = '',
  lessonId = '',
  canDoId = '',
  courseRunId = '',
  source = '',
  questStep = '',
  eventId = '',
  nextDueAtMs = null,
  learningOutcomeCount = 0,
  learningOutcomeVersion = 0,
  nextActionEligible = false,
  tzOffsetMinutes,
} = {}) {
  const safeActivityId = cleanId(activityId, 80);
  const safeEventId = cleanId(eventId, 120);
  if (!uid || !language || !safeActivityId || !safeEventId) {
    return { ok: false, reason: 'invalid_activity_summary' };
  }
  const resolvedTzOffset = await resolveActivityTzOffset(uid, tzOffsetMinutes);
  const ref = activitySummaryRef(uid, language);
  const eventRef = activitySummaryEventRef(uid, language, safeActivityId, safeEventId);
  return db().runTransaction(async (tx) => {
    const eventSnap = await tx.get(eventRef);
    if (eventSnap.exists) return { ok: true, replay: true };
    const snap = await tx.get(ref);
    const current = snap.exists ? snap.data() || {} : {};
    const recentEventIds = Array.isArray(current.recentEventIds) ? current.recentEventIds : [];
    if (recentEventIds.includes(safeEventId)) return { ok: true, replay: true };

    const now = Date.now();
    const normalizedScore = finiteScore(score);
    const entryStatus = cleanId(status, 30) || 'completed';
    const hasExplicitDueAt = nextDueAtMs !== null && nextDueAtMs !== undefined && nextDueAtMs !== '';
    const dueAt = hasExplicitDueAt && Number.isFinite(Number(nextDueAtMs))
      ? Number(nextDueAtMs)
      : now + (normalizedScore != null && normalizedScore < 0.7 ? DAY_MS : 3 * DAY_MS);
    const activityDay = localDayKey(resolvedTzOffset, now);
    const entry = {
      eventId: safeEventId,
      activityId: safeActivityId,
      mode: cleanId(mode, 60),
      skill: cleanId(skill, 40),
      status: entryStatus,
      score: normalizedScore,
      weakItems: (Array.isArray(weakItems) ? weakItems : [])
        .map((item) => cleanText(item, 80))
        .filter(Boolean)
        .slice(0, 8),
      responseModality: cleanId(responseModality, 40),
      topicId: cleanId(topicId, 120),
      lessonId: cleanId(lessonId, 120),
      canDoId: cleanId(canDoId, 120),
      courseRunId: cleanId(courseRunId, 160),
      source: cleanId(source, 40),
      questStep: cleanId(questStep, 40),
      activityDay,
      learningOutcomeCount: Math.max(0, Math.min(100, Math.round(Number(learningOutcomeCount) || 0))),
      learningOutcomeVersion: Math.max(0, Math.min(10, Math.round(Number(learningOutcomeVersion) || 0))),
      nextActionEligible: nextActionEligible === true,
      recordedAtMs: now,
      ...(entryStatus === 'completed' ? {
        completedAtMs: now,
        nextDueAtMs: dueAt,
      } : entryStatus === 'started' ? {
        startedAtMs: now,
      } : entryStatus === 'abandoned' ? {
        abandonedAtMs: now,
      } : {}),
    };

    const existingProfiles = current.byActivity && typeof current.byActivity === 'object'
      ? current.byActivity
      : {};
    const profiles = Object.fromEntries(
      Object.entries(existingProfiles)
        .sort((a, b) => (
          Number(b[1]?.recordedAtMs || b[1]?.completedAtMs || 0)
          - Number(a[1]?.recordedAtMs || a[1]?.completedAtMs || 0)
        ))
        .slice(0, MAX_ACTIVITY_PROFILES - 1),
    );
    const priorProfile = profiles[safeActivityId] || {};
    profiles[safeActivityId] = {
      ...priorProfile,
      ...entry,
      completionCount: Number(priorProfile.completionCount || 0) + (entry.status === 'completed' ? 1 : 0),
      abandonmentCount: Number(priorProfile.abandonmentCount || 0) + (entry.status === 'abandoned' ? 1 : 0),
      startCount: Number(priorProfile.startCount || 0) + (entry.status === 'started' ? 1 : 0),
    };

    tx.set(ref, {
      version: 1,
      byActivity: profiles,
      recent: [entry, ...(Array.isArray(current.recent) ? current.recent : [])]
        .slice(0, MAX_RECENT),
      recentEventIds: [safeEventId, ...recentEventIds].slice(0, MAX_RECENT),
      updatedAt: FieldValue.serverTimestamp(),
    }, { merge: true });
    tx.set(eventRef, {
      eventId: safeEventId,
      activityId: safeActivityId,
      createdAt: FieldValue.serverTimestamp(),
    }, { merge: false });
    return { ok: true, replay: false, entry };
  });
}

export const __activitySummaryTest = {
  cleanId,
  finiteScore,
  resolveActivityTzOffset,
};
