import { describe, expect, it } from 'vitest';

import {
  expectedPlacementSkill,
  filterValidPlacementItems,
  normalizePlacementItem,
  PLACEMENT_SKILL_PLAN,
} from '../lib/placementItems.js';
import { ALLOWED_LANGS } from '../lib/languages.js';
import { PLACEMENT_BANDS } from '../lib/placementPrompts.js';

const baseItem = {
  skill: 'reading',
  passage: 'Mary has three apples. Her friend gives her two more apples.',
  prompt: 'Choose the best answer.',
  transcript: null,
  options: ['uno', 'dos', 'tres', 'cuatro'],
  correctIndex: 1,
  band: 'B1',
};

describe('placement item normalization', () => {
  it('accepts a valid item and trims learner-visible text', () => {
    const out = normalizePlacementItem({
      ...baseItem,
      prompt: '  Choose   the best answer.  ',
      options: [' uno ', 'dos', 'tres', 'cuatro'],
    }, { language: 'es', band: 'B1' });

    expect(out.ok).toBe(true);
    expect(out.item.prompt).toBe('Choose the best answer.');
    expect(out.item.options[0]).toBe('uno');
  });

  it('normalizes valid items across all supported languages and CEFR bands', () => {
    expect(ALLOWED_LANGS).toHaveLength(16);
    for (const language of ALLOWED_LANGS) {
      for (const band of PLACEMENT_BANDS) {
        const out = normalizePlacementItem({ ...baseItem, band }, { language, band });
        expect(out.ok, `${language}/${band}`).toBe(true);
        expect(out.item.language).toBe(language);
        expect(out.item.band).toBe(band);
      }
    }
  });

  it('rejects blank reading prompts before they can render as empty questions', () => {
    const out = normalizePlacementItem({ ...baseItem, prompt: '   ' }, { language: 'es', band: 'B1' });

    expect(out.ok).toBe(false);
    expect(out.errors).toContain('prompt_required');
  });

  it('rejects contextless reading questions before they can render without a passage', () => {
    const out = normalizePlacementItem({
      ...baseItem,
      passage: null,
      prompt: 'How many apples does Mary have?',
    }, { language: 'en', band: 'B1' });

    expect(out.ok).toBe(false);
    expect(out.errors).toContain('passage_required');
  });

  it('rejects reading passages that are too short or just repeat the question', () => {
    const tooShort = normalizePlacementItem({
      ...baseItem,
      passage: 'Mary has apples.',
    }, { language: 'en', band: 'B1' });
    const repeated = normalizePlacementItem({
      ...baseItem,
      passage: 'Choose the best answer.',
    }, { language: 'en', band: 'B1' });

    expect(tooShort.ok).toBe(false);
    expect(tooShort.errors).toContain('passage_too_short');
    expect(repeated.ok).toBe(false);
    expect(repeated.errors).toContain('passage_matches_prompt');
  });

  it('rejects malformed listening transcripts', () => {
    const out = normalizePlacementItem({
      ...baseItem,
      skill: 'listening',
      passage: null,
      transcript: '',
    }, { language: 'es', band: 'B1' });

    expect(out.ok).toBe(false);
    expect(out.errors).toContain('transcript_required');
  });

  it('rejects transcripts on non-listening items', () => {
    const out = normalizePlacementItem({
      ...baseItem,
      skill: 'grammar',
      passage: null,
      transcript: 'This should only exist on listening.',
    }, { language: 'es', band: 'B1' });

    expect(out.ok).toBe(false);
    expect(out.errors).toContain('transcript_unexpected');
  });

  it('rejects passages on non-reading items', () => {
    const out = normalizePlacementItem({
      ...baseItem,
      skill: 'vocab',
      passage: 'This should only exist on reading items.',
    }, { language: 'es', band: 'B1' });

    expect(out.ok).toBe(false);
    expect(out.errors).toContain('passage_unexpected');
  });

  it('rejects blank or duplicate options and invalid answer indexes', () => {
    const out = normalizePlacementItem({
      ...baseItem,
      options: ['uno', 'uno', ' ', 'cuatro'],
      correctIndex: 7,
    }, { language: 'es', band: 'B1' });

    expect(out.ok).toBe(false);
    expect(out.errors).toEqual(expect.arrayContaining([
      'option_required',
      'options_duplicate',
      'correctIndex_invalid',
    ]));
  });

  it('filters old bad cached items while preserving valid cache rows', () => {
    const { valid, invalid } = filterValidPlacementItems([
      { id: 'ok', ...baseItem },
      { id: 'bad', ...baseItem, prompt: '' },
    ], { language: 'es', band: 'B1' });

    expect(valid.map((item) => item.id)).toEqual(['ok']);
    expect(invalid).toEqual([expect.objectContaining({ id: 'bad', errors: ['prompt_required'] })]);
  });

  it('uses a balanced 12-item skill plan', () => {
    const counts = PLACEMENT_SKILL_PLAN.reduce((acc, skill, idx) => {
      expect(expectedPlacementSkill(idx)).toBe(skill);
      acc[skill] = (acc[skill] || 0) + 1;
      return acc;
    }, {});

    expect(PLACEMENT_SKILL_PLAN).toHaveLength(12);
    expect(counts).toEqual({
      reading: 3,
      listening: 3,
      grammar: 3,
      vocab: 3,
    });
  });
});
