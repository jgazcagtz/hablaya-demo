import { describe, expect, it } from 'vitest';
import { VOICE_ACTIVITY_COPY, VOICE_ACTIVITY_MODES } from '../lib/voice-practice.js';
import { ALLOWED_LANGS } from '../lib/languages.js';
import { HABLAYA_LEVELS } from '../lib/levels.js';
import { buildPromptCards } from '../lib/promptCatalog.js';
import { publicPromptCard } from '../lib/prompt-service.js';
import { resolvePracticeContext, practicePromptBlock } from '../lib/practice-context.js';
import { resolveVoiceModeForTurn } from '../app/lib/voiceNaturalness.js';
import { tutorVoiceSystemPrompt } from '../lib/prompts.js';
import { topicById } from '../lib/curriculum.js';

describe('guided spoken activities', () => {
  it('provides distinct learner copy in every supported locale', () => {
    expect(Object.keys(VOICE_ACTIVITY_COPY).sort()).toEqual([...ALLOWED_LANGS].sort());
    for (const language of ALLOWED_LANGS) {
      const copy = VOICE_ACTIVITY_COPY[language];
      expect(copy).toHaveLength(3);
      for (const [title, hint] of copy) {
        expect(title.length).toBeGreaterThan(2);
        expect(hint.length).toBeGreaterThan(title.length);
      }
      if (language !== 'en') expect(copy).not.toEqual(VOICE_ACTIVITY_COPY.en);
    }
  });

  it('launches topic-linked activities with the selected language and level across all 112 pairs', () => {
    for (const language of ALLOWED_LANGS) for (const level of HABLAYA_LEVELS) {
      const cards = buildPromptCards({ language, nativeLanguage: 'es', level })
        .filter((card) => VOICE_ACTIVITY_MODES.includes(card.voiceMode));
      expect(cards).toHaveLength(level === 'A0' ? 0 : ['A1', 'A2'].includes(level) ? 2 : 3);
      for (const card of cards) {
        expect(card.id).toContain(`-${language}-${level}`);
        expect(card.recommendedMode).toBe('voice');
        expect(card.launch.voice).toMatchObject({ promptId: card.id, voiceMode: card.voiceMode, topicId: card.curriculum.topicId });
        expect(topicById(card.curriculum.topicId)?.level).toBe(level);
        expect(card.completionRule).toEqual({ kind: 'accepted_turns', minTurns: 3, requiredSurface: 'voice' });
        const context = resolvePracticeContext(card);
        expect(context.voiceMode).toBe(card.voiceMode);
        expect(practicePromptBlock(context)).toContain(card.promptText);
        expect(resolveVoiceModeForTurn({ activePrompt: card, activePromptExplicit: true })).toBe(card.voiceMode);
        expect(resolveVoiceModeForTurn({ activePrompt: card, activePromptExplicit: false })).toBe('free_talk');
        const visible = publicPromptCard(card);
        expect(visible.titleKey).toBe(`voiceActivities.${card.voiceMode}.title`);
        expect(visible.displayTextKey).toBe(`voiceActivities.${card.voiceMode}.hint`);
        expect(visible).not.toHaveProperty('promptText');
      }
    }
  });

  it('preserves a matching lesson topic and rejects one from another level', () => {
    const card = buildPromptCards({ language: 'fr', level: 'B1', nextLesson: {
      curriculum: { topicId: 'a1-self-family' },
    } }).find((item) => item.voiceMode === 'story_relay');
    expect(topicById(card.curriculum.topicId).level).toBe('B1');
  });

  it.each(VOICE_ACTIVITY_MODES)('includes adaptive server-owned guidance for %s', (voiceMode) => {
    const prompt = tutorVoiceSystemPrompt({ language: 'ja', nativeLanguage: 'es', level: 'B1', voiceMode });
    expect(prompt).toContain('VOICE MODE:');
    expect(prompt).toContain(voiceMode === 'story_relay' ? 'story relay'
      : voiceMode === 'clarify_confirm' ? 'clarify and confirm' : 'explain and compare');
    expect(prompt).toContain('B1-B2');
  });
});
