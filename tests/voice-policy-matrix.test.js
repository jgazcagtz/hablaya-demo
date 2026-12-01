import { describe, expect, it } from 'vitest';

import { ALLOWED_LANGS } from '../lib/languages.js';
import { HABLAYA_LEVELS } from '../lib/levels.js';
import { LEVEL_GUIDANCE, nameOf, tutorSystemPrompt, tutorVoiceSystemPrompt } from '../lib/prompts.js';

const VOICE_MODES = [
  'free_talk',
  'a0_survival',
  'shadow_sprint',
  'listen_answer',
  'roleplay_quest',
  'repair_replay',
];

describe('16-language x 7-level x 6-mode Voice policy matrix', () => {
  it('covers all 672 combinations with the standalone spoken-output contract', () => {
    expect(ALLOWED_LANGS).toHaveLength(16);
    expect(HABLAYA_LEVELS).toHaveLength(7);
    expect(VOICE_MODES).toHaveLength(6);

    let cases = 0;
    for (const targetLanguage of ALLOWED_LANGS) {
      for (const level of HABLAYA_LEVELS) {
        for (const voiceMode of VOICE_MODES) {
          const prompt = tutorVoiceSystemPrompt({
            targetLanguage,
            nativeLanguage: targetLanguage === 'en' ? 'es' : 'en',
            level,
            voiceMode,
            personaId: 'sophia',
            appOwnedBilingualScaffolding: true,
          });
          cases += 1;

          expect(prompt, `${targetLanguage}/${level}/${voiceMode}`).toContain(`Target language: ${nameOf(targetLanguage, 'en')}.`);
          expect(prompt, `${targetLanguage}/${level}/${voiceMode}`).toContain(`Learner level: ${level}. ${LEVEL_GUIDANCE[level]}`);
          expect(prompt, `${targetLanguage}/${level}/${voiceMode}`).toMatch(/VOICE MODE:/);
          expect(prompt, `${targetLanguage}/${level}/${voiceMode}`).toContain('return only natural words to be spoken');
          expect(prompt, `${targetLanguage}/${level}/${voiceMode}`).toContain(`produce speech only in ${nameOf(targetLanguage, 'en')}`);
          expect(prompt, `${targetLanguage}/${level}/${voiceMode}`).toContain('Do not output language markers, translations');
          expect(prompt, `${targetLanguage}/${level}/${voiceMode}`).not.toContain('^^^suggestions');
          expect(prompt, `${targetLanguage}/${level}/${voiceMode}`).not.toContain('[Correction]');
          expect(prompt, `${targetLanguage}/${level}/${voiceMode}`).not.toContain('==double equals==');
          expect(prompt, `${targetLanguage}/${level}/${voiceMode}`).not.toContain('Markup hint');
        }
      }
    }

    expect(cases).toBe(672);
  });

  it('keeps all seven level policies distinct', () => {
    expect(new Set(HABLAYA_LEVELS.map((level) => LEVEL_GUIDANCE[level])).size).toBe(7);
    expect(LEVEL_GUIDANCE.A0).toContain('native-language support');
    expect(LEVEL_GUIDANCE.A1).toContain('single-clause');
    expect(LEVEL_GUIDANCE.A2).toContain('past/future');
    expect(LEVEL_GUIDANCE.B1).toContain('varied tenses');
    expect(LEVEL_GUIDANCE.B2).toContain('conditionals');
    expect(LEVEL_GUIDANCE.C1).toContain('register shifts');
    expect(LEVEL_GUIDANCE.C2).toContain('abstract ideas');
  });

  it('applies the same explicit level policy to all 112 text language-level pairs', () => {
    let cases = 0;
    for (const targetLanguage of ALLOWED_LANGS) {
      for (const level of HABLAYA_LEVELS) {
        const prompt = tutorSystemPrompt({
          targetLanguage,
          nativeLanguage: targetLanguage === 'en' ? 'es' : 'en',
          level,
          mode: 'conversation',
        });
        cases += 1;
        expect(prompt, `${targetLanguage}/${level}`).toContain(`Target language: ${nameOf(targetLanguage, 'en')}.`);
        expect(prompt, `${targetLanguage}/${level}`).toContain(`Learner level: ${level}. ${LEVEL_GUIDANCE[level]}`);
      }
    }
    expect(cases).toBe(112);
  });
});
