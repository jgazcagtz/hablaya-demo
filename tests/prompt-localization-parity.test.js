import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

import { ALLOWED_LANGS } from '../lib/languages.js';
import { HABLAYA_LEVELS } from '../lib/levels.js';
import { buildPromptCards } from '../lib/promptCatalog.js';
import { publicPromptCard } from '../lib/prompt-service.js';
import { nameOf } from '../lib/prompts.js';

function locale(code) {
  return JSON.parse(readFileSync(new URL(`../i18n/${code}.json`, import.meta.url), 'utf8'));
}

function valueAt(source, dottedKey) {
  return String(dottedKey || '').split('.').reduce((value, key) => value?.[key], source);
}

describe('suggested-prompt localization parity', () => {
  it('localizes visible language-name variables for the learner locale', () => {
    const cards = buildPromptCards({ language: 'ja', nativeLanguage: 'hi', level: 'A0' });
    const daily = cards.find((card) => card.category === 'daily');
    expect(daily.displayVars).toMatchObject({
      target: nameOf('ja', 'hi'),
      native: nameOf('hi', 'hi'),
    });
    expect(daily.displayVars.target).not.toBe(nameOf('ja', 'en'));
  });

  it('ranks repair, due review, next lesson, goal, then skill balance', () => {
    const cards = buildPromptCards({
      language: 'en', nativeLanguage: 'es', level: 'A1',
      summary: { skills: { speaking: 1, grammar: 5 } },
      goals: ['travel'],
      vocab: [{ lemma: 'hello', nextDueAt: Date.now() - 1000 }],
      nextLesson: {
        id: 'next', title: 'Next', type: 'grammar',
        curriculum: { topicId: 'a1-self-family', skillTargets: ['grammar'] },
      },
      curriculumProgress: [{
        topicId: 'a1-self-family', unlocked: false, masteryScore: 30, recentCorrectness: 0.4,
        repair: { skill: 'speaking' },
      }],
    });

    expect(cards.slice(0, 5).map((card) => card.category)).toEqual([
      'repair_evidence', 'due_review', 'next_lesson', 'goal', 'roleplay',
    ]);
  });

  it('has learner-visible copy and recommendation reasons in all 112 language-level pairs', () => {
    let combinations = 0;
    for (const language of ALLOWED_LANGS) {
      const messages = locale(language);
      for (const level of HABLAYA_LEVELS) {
        combinations += 1;
        const cards = buildPromptCards({
          language,
          nativeLanguage: language === 'en' ? 'es' : 'en',
          level,
          summary: { skills: { speaking: 1, grammar: 5 }, recentPromptIds: [] },
          goals: ['travel'],
          vocab: [{ lemma: 'example', nextDueAt: Date.now() - 1000 }],
          nextLesson: {
            id: `${level.toLowerCase()}-next`, title: 'Server lesson', type: 'grammar',
            curriculum: { topicId: `${level.toLowerCase()}-topic`, skillTargets: ['grammar'] },
          },
        });

        expect(cards.length, `${language}/${level}`).toBeGreaterThanOrEqual(8);
        expect(cards[0].category, `${language}/${level}/priority`).toBe('due_review');
        for (const sourceCard of cards) {
          const card = publicPromptCard(sourceCard);
          for (const key of [card.titleKey, card.displayTextKey, card.reasonCode].filter(Boolean)) {
            const translated = valueAt(messages, key);
            expect(typeof translated, `${language}/${level}/${card.id}/${key}`).toBe('string');
            expect(translated.trim().length, `${language}/${level}/${card.id}/${key}`).toBeGreaterThan(0);
          }
          expect(card).not.toHaveProperty('promptText');
          expect(card).not.toHaveProperty('starterTurns');
          expect(card).not.toHaveProperty('completionGoal');
          expect(card.completionRule === null || card.completionRule.kind === 'accepted_turns').toBe(true);
          if (level === 'A0' && card.completionRule) {
            expect(card.completionRule).toMatchObject(card.teaching
              ? { minTurns: 2, requiredSurface: ['speaking', 'pronunciation', 'listening'].includes(card.skill) ? 'voice' : 'any' }
              : { minTurns: 3, requiredSurface: 'voice' });
          }
        }
      }
    }
    expect(combinations).toBe(112);
  });
});
