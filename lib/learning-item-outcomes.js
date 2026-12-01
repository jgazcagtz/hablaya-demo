// Canonical, privacy-safe learning evidence shared by games and practice.
//
// Raw prompts, learner responses, answer keys, transcripts, emails, display
// names, and client-provided rewards never enter this contract. A durable
// outcome marker makes the SRS rollup exactly-once for
// attemptId + itemId + outcomeVersion, even when a completion request repairs
// downstream persistence after a partial failure.

import { createHash } from 'node:crypto';
import { FieldValue } from 'firebase-admin/firestore';
import { db } from './firebase-admin.js';
import { trackSubdocPath } from './languageTracks.js';
import { nextSchedule } from './srs.js';

export const LEARNING_ITEM_OUTCOME_SCHEMA = 'LearningItemOutcomeV1';
export const LEARNING_ITEM_OUTCOME_VERSION = 1;

const MAX_OUTCOMES_PER_WRITE = 50;
const MAX_LEARNING_ITEM_STATES = 120;
const SKILLS = new Set([
  'speaking', 'listening', 'reading', 'writing', 'grammar', 'vocab', 'pronunciation', 'mixed',
]);
const MODALITIES = new Set([
  'choice', 'pair', 'recall', 'typed_recall', 'writing', 'listening', 'speaking',
  'pronunciation', 'mixed',
]);
const ERROR_TYPES = new Set([
  'none', 'retrieval_error', 'selection_error', 'production_error',
  'pronunciation_error', 'timing_error', 'incomplete', 'unknown',
]);
const REPAIR_RESULTS = new Set(['not_needed', 'pending', 'repaired', 'failed']);
const CEFR_LEVELS = new Set(['A0', 'A1', 'A2', 'B1', 'B2', 'C1', 'C2']);

function sha256(value) {
  return createHash('sha256').update(String(value || '')).digest('hex');
}

function cleanId(value, max = 160) {
  const raw = String(value || '').trim();
  if (!raw) return '';
  if (/^[A-Za-z0-9._:-]+$/.test(raw)) return raw.slice(0, max);
  return `hash_${sha256(raw).slice(0, Math.min(48, Math.max(12, max - 5)))}`;
}

function cleanEnum(value, allowed, fallback) {
  const normalized = String(value || '').trim().toLowerCase().replace(/[ -]+/g, '_');
  return allowed.has(normalized) ? normalized : fallback;
}

function clampInt(value, min, max, fallback = min) {
  const number = Number(value);
  if (!Number.isFinite(number)) return fallback;
  return Math.max(min, Math.min(max, Math.round(number)));
}

function canonicalDifficulty(value) {
  const raw = String(value || '').trim().toUpperCase();
  if (CEFR_LEVELS.has(raw)) return raw;
  const normalized = raw.toLowerCase();
  return ['easy', 'medium', 'hard', 'adaptive'].includes(normalized) ? normalized : 'adaptive';
}

// Lexical targets are useful for mistake recycling, but only bounded authored
// learning content is allowed. Conversation/voice/clip sources are excluded by
// the attempt adapter before reaching this sanitizer.
function safeLearningLabel(value) {
  const label = String(value || '').normalize('NFKC').replace(/\s+/g, ' ').trim();
  if (!label || label.length > 80 || label.split(' ').length > 12) return '';
  if (/https?:\/\/|www\.|[\w.+-]+@[\w.-]+\.[A-Za-z]{2,}/i.test(label)) return '';
  if ((label.match(/\d/g) || []).length >= 7) return '';
  return label;
}

export function learningItemOutcomeId(attemptId, itemId, outcomeVersion = LEARNING_ITEM_OUTCOME_VERSION) {
  return sha256(`${String(attemptId || '')}\u0000${String(itemId || '')}\u0000${Number(outcomeVersion) || 0}`);
}

function canonicalLearningItemId(raw = {}, language = '') {
  const identity = raw.canonicalItemId
    || raw.lemma
    || raw.word
    || raw.canonicalKey
    || raw.itemId
    || 'unknown-item';
  return `li_${sha256(`${language}\u0000${identity}`).slice(0, 32)}`;
}

function inferredErrorType(raw = {}) {
  if (raw.firstTryCorrect === true) return 'none';
  const modality = String(raw.modality || '').toLowerCase();
  if (modality === 'pronunciation') return 'pronunciation_error';
  if (['speaking', 'writing', 'typed_recall'].includes(modality)) return 'production_error';
  if (['choice', 'pair'].includes(modality)) return 'selection_error';
  return 'retrieval_error';
}

function inferredRepairResult(raw = {}) {
  if (raw.firstTryCorrect === true) return 'not_needed';
  return raw.correct === true ? 'repaired' : 'failed';
}

/**
 * Normalize untrusted activity evidence into the LearningItemOutcomeV1
 * allowlist. Scheduling fields are deliberately omitted here and are assigned
 * from server-owned prior state inside persistLearningItemOutcomes().
 */
export function normalizeLearningItemOutcome(raw = {}, {
  attemptId = raw.attemptId,
  language = raw.language,
  nowMs = Date.now(),
} = {}) {
  const safeAttemptId = cleanId(attemptId, 120);
  const safeItemId = cleanId(raw.itemId, 120);
  if (!safeAttemptId || !safeItemId) return null;
  const firstTryCorrect = raw.firstTryCorrect === true;
  const correct = raw.correct === true;
  const attempts = clampInt(raw.attempts, 1, 50, 1);
  const modality = cleanEnum(raw.modality, MODALITIES, 'recall');
  const errorType = cleanEnum(raw.errorType, ERROR_TYPES, inferredErrorType({ ...raw, modality }));
  const repairResult = cleanEnum(raw.repairResult, REPAIR_RESULTS, inferredRepairResult(raw));
  const recordedAtMs = Number.isFinite(Number(nowMs)) ? Number(nowMs) : Date.now();
  return {
    schema: LEARNING_ITEM_OUTCOME_SCHEMA,
    outcomeVersion: LEARNING_ITEM_OUTCOME_VERSION,
    outcomeId: learningItemOutcomeId(safeAttemptId, safeItemId),
    attemptId: safeAttemptId,
    itemId: safeItemId,
    canonicalItemId: canonicalLearningItemId(raw, cleanId(language, 8)),
    language: cleanId(language, 8),
    activityId: cleanId(raw.activityId, 80),
    mode: cleanId(raw.mode, 60),
    skill: cleanEnum(raw.skill, SKILLS, 'mixed'),
    topicId: cleanId(raw.topicId, 120),
    lessonId: cleanId(raw.lessonId, 120),
    canDoId: cleanId(raw.canDoId, 120),
    courseRunId: cleanId(raw.courseRunId, 160),
    modality,
    difficulty: canonicalDifficulty(raw.difficulty),
    firstTryCorrect,
    attempts,
    correct,
    errorType,
    repairResult,
    scaffoldLevel: clampInt(raw.scaffoldLevel, 0, 5, 0),
    weakItem: safeLearningLabel(raw.weakItem),
    recordedAtMs,
  };
}

function responseRowsFromAttempt(attempt = {}) {
  const history = Array.isArray(attempt.responseHistory) ? attempt.responseHistory : [];
  if (history.length) return history;
  return Object.entries(attempt.answers && typeof attempt.answers === 'object' ? attempt.answers : {})
    .map(([itemId, answer]) => ({ itemId, ...(answer || {}) }));
}

function responseModality(item = {}, fallback = 'recall') {
  const responseType = String(item.responseType || '').toLowerCase();
  if (responseType === 'listen' || responseType === 'listen_choice') return 'listening';
  if (responseType === 'pronunciation' || responseType === 'shadow') return 'pronunciation';
  if (responseType === 'typed' || responseType === 'typed_recall' || responseType === 'sentence') return 'writing';
  if (responseType === 'pair') return 'pair';
  if (responseType === 'choice') return 'choice';
  return fallback;
}

/**
 * Build outcome drafts exclusively from the server-owned private attempt and
 * its stored grading evidence. Client completion summaries are never inputs.
 */
export function learningOutcomesFromActivityAttempt({
  attempt = {},
  activityId = '',
  skill = '',
  modality = 'recall',
  topicId = '',
  lessonId = '',
  canDoId = '',
  courseRunId = '',
} = {}) {
  const items = new Map((Array.isArray(attempt.items) ? attempt.items : [])
    .map((item) => [String(item?.id || ''), item]));
  const grouped = new Map();
  for (const row of responseRowsFromAttempt(attempt)) {
    const itemId = String(row?.itemId || '');
    if (!itemId || !items.has(itemId)) continue;
    const rows = grouped.get(itemId) || [];
    rows.push(row);
    grouped.set(itemId, rows);
  }
  const courseContext = attempt.metadata?.courseContext || {};
  const contract = attempt.metadata?.contract || {};
  return [...grouped.entries()].map(([itemId, rows]) => {
    const item = items.get(itemId) || {};
    const firstTryCorrect = rows[0]?.correct === true;
    const correct = rows[rows.length - 1]?.correct === true || rows.some((row) => row?.correct === true);
    const source = String(item.source || attempt.metadata?.challengeSource || '').toLowerCase();
    const privateSource = ['conversation', 'chat', 'voice'].includes(source)
      || String(contract.activityId || '') === 'clip-coach';
    const weakItem = privateSource ? '' : (item.lemma || item.word || item.answer || '');
    return {
      attemptId: attempt.attemptId,
      itemId,
      canonicalItemId: item.canonicalItemId,
      canonicalKey: privateSource ? itemId : (item.lemma || item.word || item.answer || itemId),
      lemma: item.lemma,
      word: item.word,
      activityId: activityId || contract.activityId || attempt.mode,
      mode: attempt.mode,
      skill: item.skill || skill || contract.skill,
      topicId: item.topicId || topicId || attempt.curriculum?.topicId || courseContext.topicId,
      lessonId: lessonId || attempt.curriculum?.lessonId || courseContext.lessonId,
      canDoId: canDoId || courseContext.canDoId,
      courseRunId: courseRunId || courseContext.courseRunId,
      modality: responseModality(item, modality),
      difficulty: item.difficulty || attempt.metadata?.level || attempt.curriculum?.level,
      firstTryCorrect,
      attempts: rows.length,
      correct,
      errorType: firstTryCorrect ? 'none' : undefined,
      repairResult: firstTryCorrect ? 'not_needed' : (correct ? 'repaired' : 'failed'),
      scaffoldLevel: Math.max(0, ...rows.map((row) => clampInt(row?.scaffoldLevel, 0, 5, 0))),
      weakItem,
    };
  });
}

function gradeForOutcome(outcome = {}) {
  if (outcome.correct !== true) return 1;
  if (outcome.firstTryCorrect !== true || Number(outcome.scaffoldLevel || 0) > 0) return 3;
  return 5;
}

function learningItemState(outcome, schedule, previous = {}) {
  return {
    canonicalItemId: outcome.canonicalItemId,
    language: outcome.language,
    skill: outcome.skill,
    topicId: outcome.topicId,
    lessonId: outcome.lessonId,
    canDoId: outcome.canDoId,
    courseRunId: outcome.courseRunId,
    modality: outcome.modality,
    difficulty: outcome.difficulty,
    weakItem: outcome.weakItem,
    firstTryCorrect: outcome.firstTryCorrect,
    lastCorrect: outcome.correct,
    lastErrorType: outcome.errorType,
    lastRepairResult: outcome.repairResult,
    lastScaffoldLevel: outcome.scaffoldLevel,
    attemptCount: Number(previous.attemptCount || 0) + outcome.attempts,
    outcomeCount: Number(previous.outcomeCount || 0) + 1,
    lastOutcomeId: outcome.outcomeId,
    lastOutcomeAtMs: outcome.recordedAtMs,
    ...schedule,
    nextDueAt: schedule.nextDueAtMs,
  };
}

function boundedLearningItems(items = {}, preferredIds = []) {
  const preferred = new Set(preferredIds);
  return Object.fromEntries(Object.entries(items)
    .sort(([leftId, left], [rightId, right]) => {
      const preferredDelta = Number(preferred.has(rightId)) - Number(preferred.has(leftId));
      if (preferredDelta) return preferredDelta;
      return Number(right?.lastOutcomeAtMs || 0) - Number(left?.lastOutcomeAtMs || 0);
    })
    .slice(0, MAX_LEARNING_ITEM_STATES));
}

function learningSummary(outcomes = [], nowMs = Date.now()) {
  const weakItems = [...new Set(outcomes
    .filter((outcome) => outcome.firstTryCorrect !== true || outcome.correct !== true)
    .map((outcome) => outcome.weakItem)
    .filter(Boolean))].slice(0, 12);
  const dueValues = outcomes.map((outcome) => Number(outcome.nextDueAt)).filter(Number.isFinite);
  const nextDueAt = dueValues.length ? Math.min(...dueValues) : null;
  return {
    outcomeVersion: LEARNING_ITEM_OUTCOME_VERSION,
    persistedCount: outcomes.length,
    weakItems,
    nextDueAt,
    nextActionEligible: weakItems.length > 0 || (Number.isFinite(nextDueAt) && nextDueAt <= nowMs),
  };
}

export function learningItemOutcomeRef(uid, language, outcomeId) {
  return db().doc(trackSubdocPath(uid, language, 'learningItemOutcomes', cleanId(outcomeId, 80)));
}

function activitySummaryRef(uid, language) {
  return db().doc(trackSubdocPath(uid, language, 'activitySummary', 'current'));
}

/**
 * Persist a bounded batch atomically. Existing outcome IDs are returned from
 * their markers and never advance the item schedule a second time.
 */
export async function persistLearningItemOutcomes({
  uid,
  language,
  attemptId,
  outcomes = [],
  nowMs = Date.now(),
} = {}) {
  if (!uid || !language || !attemptId) {
    return { ok: false, reason: 'invalid_learning_item_outcomes' };
  }
  const candidates = (Array.isArray(outcomes) ? outcomes : [])
    .slice(0, MAX_OUTCOMES_PER_WRITE)
    .map((outcome) => normalizeLearningItemOutcome(outcome, { attemptId, language, nowMs }))
    .filter(Boolean);
  const normalized = [...new Map(candidates.map((outcome) => [outcome.outcomeId, outcome])).values()];
  if (!normalized.length) {
    return { ok: true, replay: true, ...learningSummary([], nowMs) };
  }
  const refs = normalized.map((outcome) => learningItemOutcomeRef(uid, language, outcome.outcomeId));
  const summaryRef = activitySummaryRef(uid, language);
  return db().runTransaction(async (tx) => {
    const markerSnaps = [];
    for (const ref of refs) markerSnaps.push(await tx.get(ref));
    const summarySnap = await tx.get(summaryRef);
    const currentSummary = summarySnap.exists ? summarySnap.data() || {} : {};
    const itemStates = currentSummary.learningItems && typeof currentSummary.learningItems === 'object'
      ? { ...currentSummary.learningItems }
      : {};
    const persisted = [];
    const writtenItemIds = [];
    let newCount = 0;
    for (const [index, outcome] of normalized.entries()) {
      const existingSnap = markerSnaps[index];
      if (existingSnap.exists) {
        const existing = existingSnap.data() || {};
        persisted.push(existing);
        continue;
      }
      const previous = itemStates[outcome.canonicalItemId] || {};
      const schedule = nextSchedule(previous, gradeForOutcome(outcome), { nowMs });
      const scheduled = {
        ...outcome,
        srsLevel: schedule.srsLevel,
        ef: schedule.ef,
        interval: schedule.interval,
        reps: schedule.reps,
        lapses: schedule.lapses,
        nextDueAt: schedule.nextDueAtMs,
      };
      itemStates[outcome.canonicalItemId] = learningItemState(scheduled, schedule, previous);
      writtenItemIds.push(outcome.canonicalItemId);
      persisted.push(scheduled);
      newCount += 1;
      tx.set(refs[index], {
        ...scheduled,
        createdAt: FieldValue.serverTimestamp(),
      }, { merge: false });
    }
    if (newCount > 0) {
      const bounded = boundedLearningItems(itemStates, writtenItemIds);
      const nextDueValues = Object.values(bounded)
        .map((item) => Number(item?.nextDueAt))
        .filter(Number.isFinite);
      tx.set(summaryRef, {
        version: Math.max(1, Number(currentSummary.version) || 1),
        learningOutcomeVersion: LEARNING_ITEM_OUTCOME_VERSION,
        learningItems: bounded,
        learningOutcomeCount: Number(currentSummary.learningOutcomeCount || 0) + newCount,
        nextLearningItemDueAtMs: nextDueValues.length ? Math.min(...nextDueValues) : null,
        learningOutcomesUpdatedAt: FieldValue.serverTimestamp(),
      }, { merge: true });
    }
    return {
      ok: true,
      replay: newCount === 0,
      newCount,
      ...learningSummary(persisted, nowMs),
      outcomes: persisted,
    };
  });
}

export const __learningItemOutcomeTest = {
  canonicalDifficulty,
  gradeForOutcome,
  safeLearningLabel,
  boundedLearningItems,
  learningSummary,
};
