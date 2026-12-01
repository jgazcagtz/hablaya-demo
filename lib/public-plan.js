const PRIVATE_PLAN_KEYS = new Set([
  'answer',
  'answers',
  'answerkey',
  'correct',
  'correctanswer',
  'correctindex',
  'expectedanswer',
  'gradinginstructions',
  'gradingrubric',
  'iscorrect',
  'modelanswer',
  'private',
  'privatenotes',
  'rubric',
  'sampleanswer',
  'solution',
  'solutions',
  'teachernotes',
]);

function normalizedKey(key) {
  return String(key || '').replace(/[^a-z0-9]/gi, '').toLowerCase();
}

function isPrivateKey(key) {
  const raw = String(key || '');
  const normalized = normalizedKey(raw);
  return raw.startsWith('_')
    || normalized.startsWith('private')
    || PRIVATE_PLAN_KEYS.has(normalized);
}

function learnerSafeValue(value) {
  if (Array.isArray(value)) return value.map(learnerSafeValue);
  if (!value || typeof value !== 'object') return value;
  const prototype = Object.getPrototypeOf(value);
  if (prototype !== Object.prototype && prototype !== null) return value;
  return Object.fromEntries(
    Object.entries(value)
      .filter(([key]) => !isPrivateKey(key))
      .map(([key, nested]) => [key, learnerSafeValue(nested)]),
  );
}

export function publicPlan(plan = null) {
  return plan && typeof plan === 'object' ? learnerSafeValue(plan) : null;
}

export const __publicPlanTest = {
  isPrivateKey,
};
