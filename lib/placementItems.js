import { PLACEMENT_BANDS, PLACEMENT_SKILLS } from './placementPrompts.js';

export const PLACEMENT_TOTAL_ITEMS = 12;

export const PLACEMENT_SKILL_PLAN = [
  'reading', 'listening', 'grammar', 'vocab',
  'reading', 'listening', 'grammar', 'vocab',
  'reading', 'listening', 'grammar', 'vocab',
];

const VALID_BANDS = new Set(PLACEMENT_BANDS);
const VALID_SKILLS = new Set(PLACEMENT_SKILLS);
const MIN_READING_PASSAGE_CHARS = 20;

function cleanText(value, max = 1200) {
  return String(value ?? '').replace(/\s+/g, ' ').trim().slice(0, max);
}

function optionKey(value) {
  return cleanText(value).toLocaleLowerCase();
}

export function expectedPlacementSkill(index) {
  const idx = Number.isInteger(index) && index >= 0 ? index : 0;
  return PLACEMENT_SKILL_PLAN[idx % PLACEMENT_SKILL_PLAN.length];
}

export function normalizePlacementItem(input = {}, {
  language,
  band,
  requireCorrectIndex = true,
} = {}) {
  const errors = [];
  const raw = input && typeof input === 'object' ? input : {};
  const skill = cleanText(raw.skill, 32);
  const prompt = cleanText(raw.prompt);
  const passage = raw.passage == null ? null : cleanText(raw.passage, 1800);
  const transcript = raw.transcript == null ? null : cleanText(raw.transcript);
  const contextBand = cleanText(band, 8);
  const itemBand = cleanText(raw.band, 8);
  const resolvedBand = itemBand || contextBand;

  if (!VALID_SKILLS.has(skill)) errors.push('skill_invalid');
  if (!VALID_BANDS.has(resolvedBand)) errors.push('band_invalid');
  if (itemBand && contextBand && itemBand !== contextBand) errors.push('band_mismatch');
  if (!prompt) errors.push('prompt_required');

  let options = [];
  if (!Array.isArray(raw.options) || raw.options.length !== 4) {
    errors.push('options_length');
  } else {
    options = raw.options.map((option) => cleanText(option, 300));
    if (options.some((option) => !option)) errors.push('option_required');
    const unique = new Set(options.map(optionKey));
    if (unique.size !== options.length) errors.push('options_duplicate');
  }

  const correctIndex = raw.correctIndex;
  if (requireCorrectIndex && (!Number.isInteger(correctIndex) || correctIndex < 0 || correctIndex > 3)) {
    errors.push('correctIndex_invalid');
  }

  if (skill === 'listening') {
    if (!transcript) errors.push('transcript_required');
  } else if (transcript) {
    errors.push('transcript_unexpected');
  }

  if (skill === 'reading') {
    if (!passage) {
      errors.push('passage_required');
    } else {
      if (passage.length < MIN_READING_PASSAGE_CHARS) errors.push('passage_too_short');
      if (optionKey(passage) === optionKey(prompt)) errors.push('passage_matches_prompt');
    }
  } else if (passage) {
    errors.push('passage_unexpected');
  }

  const normalized = {
    ...raw,
    language: cleanText(raw.language || language, 8),
    band: resolvedBand,
    skill,
    passage: skill === 'reading' ? passage : null,
    prompt,
    transcript: skill === 'listening' ? transcript : null,
    options,
  };
  if (requireCorrectIndex || Number.isInteger(correctIndex)) normalized.correctIndex = correctIndex;

  return {
    ok: errors.length === 0,
    errors,
    item: normalized,
  };
}

export function publicPlacementItem(input, idx) {
  const normalized = normalizePlacementItem(input, {
    band: input?.band,
    language: input?.language,
    requireCorrectIndex: false,
  });
  if (!normalized.ok) {
    const err = new Error(`invalid_public_placement_item:${normalized.errors.join(',')}`);
    err.code = 'invalid_public_placement_item';
    err.errors = normalized.errors;
    throw err;
  }
  const item = normalized.item;
  return {
    idx,
    skill: item.skill,
    passage: item.passage || null,
    prompt: item.prompt,
    options: item.options,
    transcript: item.transcript || null,
    band: item.band,
  };
}

export function filterValidPlacementItems(items = [], context = {}) {
  const valid = [];
  const invalid = [];
  for (const item of items || []) {
    const normalized = normalizePlacementItem(item, {
      language: context.language || item?.language,
      band: context.band || item?.band,
      requireCorrectIndex: true,
    });
    if (normalized.ok) valid.push({ ...item, ...normalized.item });
    else invalid.push({ id: item?.id || null, errors: normalized.errors, skill: item?.skill || null });
  }
  return { valid, invalid };
}

export function pickUnusedPlacementItem(cache, usedIds = [], preferredSkill) {
  const used = new Set((usedIds || []).filter(Boolean));
  const available = (cache || []).filter((item) => item?.id && !used.has(item.id));
  if (!available.length) return { item: null, matchedSkill: false };
  const skillPool = preferredSkill
    ? available.filter((item) => item.skill === preferredSkill)
    : available;
  const pool = skillPool.length ? skillPool : available;
  return {
    item: pool[Math.floor(Math.random() * pool.length)] || null,
    matchedSkill: !preferredSkill || skillPool.length > 0,
  };
}
