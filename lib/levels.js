export const ABSOLUTE_BEGINNER_LEVEL = 'A0';
export const CEFR_LEVELS = ['A1', 'A2', 'B1', 'B2', 'C1', 'C2'];
export const HABLAYA_LEVELS = [ABSOLUTE_BEGINNER_LEVEL, ...CEFR_LEVELS];
export const DEFAULT_LEVEL = 'A2';
export const BEGINNER_LEVELS = [ABSOLUTE_BEGINNER_LEVEL, 'A1', 'A2'];
export const INTERMEDIATE_LEVELS = ['B1', 'B2'];
export const ADVANCED_LEVELS = ['C1', 'C2'];
export const FRIENDLY_LEVEL_GROUPS = {
  intro: [ABSOLUTE_BEGINNER_LEVEL],
  basic: ['A1', 'A2'],
  intermediate: INTERMEDIATE_LEVELS,
  advanced: ADVANCED_LEVELS,
};
export const FRIENDLY_LEVEL_NAMES = {
  intro: 'Intro',
  basic: 'Basic',
  intermediate: 'Intermediate',
  advanced: 'Advanced',
};
export const FRIENDLY_LEVEL_CEFR_RANGES = {
  intro: 'A0',
  basic: 'A1/A2',
  intermediate: 'B1/B2',
  advanced: 'C1/C2',
};

const LEVEL_SET = new Set(HABLAYA_LEVELS);
const CEFR_SET = new Set(CEFR_LEVELS);

export function isValidLevel(level) {
  return LEVEL_SET.has(String(level || '').trim().toUpperCase());
}

export function isOfficialCefrLevel(level) {
  return CEFR_SET.has(String(level || '').trim().toUpperCase());
}

export function normalizeLevel(level, fallback = DEFAULT_LEVEL) {
  const clean = String(level || '').trim().toUpperCase();
  if (LEVEL_SET.has(clean)) return clean;
  return LEVEL_SET.has(fallback) ? fallback : DEFAULT_LEVEL;
}

export function validLevelOrNull(level) {
  const clean = String(level || '').trim().toUpperCase();
  return LEVEL_SET.has(clean) ? clean : null;
}

export function levelIndex(level) {
  const idx = HABLAYA_LEVELS.indexOf(normalizeLevel(level));
  return idx < 0 ? HABLAYA_LEVELS.indexOf(DEFAULT_LEVEL) : idx;
}

export function levelFromIndex(index) {
  const i = Math.max(0, Math.min(HABLAYA_LEVELS.length - 1, Number(index) || 0));
  return HABLAYA_LEVELS[i] || DEFAULT_LEVEL;
}

export function nextLevel(level) {
  const idx = HABLAYA_LEVELS.indexOf(normalizeLevel(level));
  return idx >= 0 && idx < HABLAYA_LEVELS.length - 1 ? HABLAYA_LEVELS[idx + 1] : null;
}

export function previousLevel(level) {
  const idx = HABLAYA_LEVELS.indexOf(normalizeLevel(level));
  return idx > 0 ? HABLAYA_LEVELS[idx - 1] : null;
}

export function levelBand(level) {
  const normalized = normalizeLevel(level);
  if (BEGINNER_LEVELS.includes(normalized)) return 'beginner';
  if (INTERMEDIATE_LEVELS.includes(normalized)) return 'intermediate';
  return 'advanced';
}

export function isAbsoluteBeginner(level) {
  return normalizeLevel(level) === ABSOLUTE_BEGINNER_LEVEL;
}

export function friendlyLevelKey(level) {
  const normalized = normalizeLevel(level);
  if (normalized === ABSOLUTE_BEGINNER_LEVEL) return 'intro';
  if (FRIENDLY_LEVEL_GROUPS.basic.includes(normalized)) return 'basic';
  if (FRIENDLY_LEVEL_GROUPS.intermediate.includes(normalized)) return 'intermediate';
  return 'advanced';
}

export function friendlyLevelName(level) {
  return FRIENDLY_LEVEL_NAMES[friendlyLevelKey(level)] || FRIENDLY_LEVEL_NAMES.basic;
}

export function cefrLevelLabel(level) {
  return `CEFR ${normalizeLevel(level)}`;
}

export function friendlyCefrLevelLabel(level, separator = ' - ') {
  const normalized = normalizeLevel(level);
  return `${friendlyLevelName(normalized)}${separator}${cefrLevelLabel(normalized)}`;
}

export function friendlyCefrRangeLabel(levelOrKey, separator = ' - ') {
  const key = FRIENDLY_LEVEL_NAMES[levelOrKey] ? levelOrKey : friendlyLevelKey(levelOrKey);
  const name = FRIENDLY_LEVEL_NAMES[key] || FRIENDLY_LEVEL_NAMES.basic;
  const range = FRIENDLY_LEVEL_CEFR_RANGES[key] || FRIENDLY_LEVEL_CEFR_RANGES.basic;
  return `${name}${separator}CEFR ${range}`;
}
