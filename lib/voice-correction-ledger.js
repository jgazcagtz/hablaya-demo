import { normalizeSpeechText } from './text-normalize.js';

const MAX_LEDGER_ROWS = 6;
const MAX_RECURRENCE = 9;
const MAX_UPGRADED_PHRASE_CHARS = 180;

export const VOICE_ERROR_FAMILIES = Object.freeze([
  'none',
  'grammar',
  'agreement',
  'tense',
  'word_order',
  'vocabulary',
  'lexical_precision',
  'pronunciation',
  'register',
  'pragmatics',
  'meaning',
  'fluency',
  'other',
]);

export const VOICE_FEEDBACK_TYPES = Object.freeze([
  'none',
  'supportive_recast',
  'short_contrast',
  'uptake_prompt',
  'delayed_feedback',
  'outcome_interrupt',
]);

export const VOICE_UPTAKE_VALUES = Object.freeze([
  'not_observed',
  'attempted',
  'repaired',
  'repeated',
]);

const ERROR_FAMILY_SET = new Set(VOICE_ERROR_FAMILIES);
const FEEDBACK_TYPE_SET = new Set(VOICE_FEEDBACK_TYPES);
const UPTAKE_SET = new Set(VOICE_UPTAKE_VALUES);

function boundedEnum(value, allowed, fallback) {
  const normalized = String(value || '').trim().toLowerCase().replace(/[\s-]+/g, '_');
  return allowed.has(normalized) ? normalized : fallback;
}

function boundedRecurrence(value) {
  const recurrence = Math.trunc(Number(value) || 0);
  return Math.max(1, Math.min(MAX_RECURRENCE, recurrence));
}

function boundedPhrase(value) {
  return normalizeSpeechText(String(value || ''), { trim: true })
    .replace(/[\u0000-\u001F\u007F]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, MAX_UPGRADED_PHRASE_CHARS);
}

/**
 * The server-owned Voice ledger deliberately has a tiny, closed schema. Raw
 * learner/tutor text, timestamps, audio identifiers, and arbitrary metadata
 * are discarded at this boundary.
 */
export function normalizeVoiceCorrectionLedger(value) {
  if (!Array.isArray(value)) return [];
  const byFamily = new Map();

  for (const candidate of value) {
    if (!candidate || typeof candidate !== 'object' || Array.isArray(candidate)) continue;
    const errorFamily = boundedEnum(candidate.errorFamily, ERROR_FAMILY_SET, 'none');
    if (errorFamily === 'none' || byFamily.has(errorFamily)) continue;
    byFamily.set(errorFamily, {
      errorFamily,
      recurrenceCount: boundedRecurrence(candidate.recurrenceCount),
      lastFeedbackType: boundedEnum(candidate.lastFeedbackType, FEEDBACK_TYPE_SET, 'none'),
      uptake: boundedEnum(candidate.uptake, UPTAKE_SET, 'not_observed'),
    });
    if (byFamily.size >= MAX_LEDGER_ROWS) break;
  }

  return [...byFamily.values()];
}

/**
 * Sanitize the model's private structured feedback before it reaches either
 * Firestore or the browser. The upgraded phrase is ephemeral and is never
 * copied into the persisted ledger.
 */
export function sanitizeVoiceFeedback(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  return {
    errorFamily: boundedEnum(value.errorFamily, ERROR_FAMILY_SET, 'none'),
    feedbackType: boundedEnum(value.feedbackType, FEEDBACK_TYPE_SET, 'none'),
    uptake: boundedEnum(value.uptake, UPTAKE_SET, 'not_observed'),
    upgradedPhrase: boundedPhrase(value.upgradedPhrase),
  };
}

export function applyVoiceCorrectionFeedback(ledger, feedback) {
  const safeLedger = normalizeVoiceCorrectionLedger(ledger);
  const safeFeedback = sanitizeVoiceFeedback(feedback);
  if (!safeFeedback || safeFeedback.errorFamily === 'none') return safeLedger;

  const next = safeLedger.map((row) => ({ ...row }));
  const existing = next.find((row) => row.errorFamily === safeFeedback.errorFamily);
  if (existing) {
    existing.recurrenceCount = Math.min(MAX_RECURRENCE, existing.recurrenceCount + 1);
    existing.lastFeedbackType = safeFeedback.feedbackType;
    existing.uptake = safeFeedback.uptake;
    return next;
  }

  next.push({
    errorFamily: safeFeedback.errorFamily,
    recurrenceCount: 1,
    lastFeedbackType: safeFeedback.feedbackType,
    uptake: safeFeedback.uptake,
  });
  return next.slice(-MAX_LEDGER_ROWS);
}

function ledgerContext(ledger) {
  const rows = normalizeVoiceCorrectionLedger(ledger);
  if (!rows.length) return 'No recurring error family is recorded yet.';
  return `Ephemeral recurrence context: ${rows.map((row) => (
    `${row.errorFamily}=${row.recurrenceCount},feedback=${row.lastFeedbackType},uptake=${row.uptake}`
  )).join('; ')}.`;
}

/**
 * Returns a server-generated prompt fragment. It contains only bounded enums
 * and counts from this session; no raw learner content is retained or echoed.
 */
export function voiceCorrectionPolicy(level, ledger = []) {
  const normalizedLevel = String(level || '').trim().toUpperCase();
  let cohortPolicy;
  if (['A0', 'A1', 'A2'].includes(normalizedLevel)) {
    cohortPolicy = [
      'Give at most one high-value correction in this turn.',
      'Usually use one supportive recast and keep momentum.',
      'Become explicit only after recurrence or a meaning breakdown.',
    ].join(' ');
  } else if (['B1', 'B2'].includes(normalizedLevel)) {
    cohortPolicy = [
      'Give at most one primary recast or short contrast in this turn.',
      'Offer at most one brief uptake opportunity when the issue changes meaning or recurs.',
    ].join(' ');
  } else {
    cohortPolicy = [
      'Delay most correction until the task ends.',
      'Interrupt only when an issue changes the communicative outcome, pragmatics, register, or recurring lexical precision.',
    ].join(' ');
  }

  return [
    'Server-owned correction policy:',
    cohortPolicy,
    ledgerContext(ledger),
    'After the spoken reply, append exactly one private one-line JSON control in this form:',
    '^^^voice-feedback: {"errorFamily":"none","feedbackType":"none","uptake":"not_observed","upgradedPhrase":""}',
    `Use only these errorFamily values: ${VOICE_ERROR_FAMILIES.join(', ')}.`,
    `Use only these feedbackType values: ${VOICE_FEEDBACK_TYPES.join(', ')}.`,
    `Use only these uptake values: ${VOICE_UPTAKE_VALUES.join(', ')}.`,
    'upgradedPhrase may contain one concise, improved target-language phrase grounded in the task; it is not spoken and must be empty when no trustworthy upgrade is available.',
    'Never place learner text, an explanation, a transcript, audio data, or any other fields in the private control.',
  ].join('\n');
}

