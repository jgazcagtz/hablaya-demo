import { describe, expect, it } from 'vitest';
import { ALLOWED_LANGS } from '../lib/languages.js';
import { drillSystemPrompt } from '../lib/drillPrompts.js';
import { nameOf } from '../lib/prompts.js';
import {
  normalizeDrillText,
  promptRevealsDrillAnswer,
  sameDrillText,
  uniqueDrillOptions,
} from '../lib/drill-item-validation.js';

describe('cross-language mastery item validation', () => {
  const answerByLanguage = {
    es: 'hola', en: 'hello', pt: 'ola', fr: 'bonjour', it: 'ciao', de: 'hallo',
    ja: 'こんにちは', zh: '你好', ko: '안녕하세요', ar: 'مرحبا', hi: 'नमस्ते', nl: 'hallo',
    pl: 'czesc', tr: 'merhaba', id: 'halo', ru: 'привет',
  };

  it('builds explicit target/native mastery guidance for all 16 supported languages', () => {
    expect(ALLOWED_LANGS).toHaveLength(16);
    for (let index = 0; index < ALLOWED_LANGS.length; index += 1) {
      const targetLanguage = ALLOWED_LANGS[index];
      const nativeLanguage = ALLOWED_LANGS[(index + 1) % ALLOWED_LANGS.length];
      const prompt = drillSystemPrompt({
        kind: 'mixed_practice', mode: 'mastery_check', targetLanguage, nativeLanguage,
        level: 'A1', count: 5, curriculum: { topicId: 'a1-self-family' },
      });
      expect(prompt).toContain(`learner of ${nameOf(targetLanguage, 'en')}`);
      expect(prompt).toContain(`speaks ${nameOf(nativeLanguage, 'en')}`);
      expect(prompt).toContain(`Write prompts, explanations, and translations in ${nameOf(nativeLanguage, 'en')}.`);
      expect(prompt).toContain(`Write target answers, sentences, options, and audioText in ${nameOf(targetLanguage, 'en')}.`);
      expect(normalizeDrillText(nameOf(targetLanguage, 'en'), targetLanguage)).toBeTruthy();
    }
  });

  it('detects standalone revealed answers without matching unrelated word fragments', () => {
    expect(promptRevealsDrillAnswer('Choose the answer: coffee.', 'coffee', 'en')).toBe(true);
    expect(promptRevealsDrillAnswer('Which sentence is correct?', 'ich', 'de')).toBe(false);
    expect(promptRevealsDrillAnswer('Elige la opcion correcta.', 'I', 'en')).toBe(false);
    expect(promptRevealsDrillAnswer('Selecciona: no.', 'no', 'es')).toBe(true);
    expect(promptRevealsDrillAnswer('请选择你好', '你好', 'zh')).toBe(true);
  });

  it('accepts hidden answers and rejects explicit reveals across the 16 target languages', () => {
    for (const language of ALLOWED_LANGS) {
      const answer = answerByLanguage[language];
      expect(promptRevealsDrillAnswer('Choose the correct response from the situation.', answer, language)).toBe(false);
      expect(promptRevealsDrillAnswer(`Choose the response: ${answer}`, answer, language)).toBe(true);
      expect(uniqueDrillOptions([answer, answer, 'option-2', 'option-3'], language)).toHaveLength(3);
    }
  });

  it('dedupes Turkish dotted and dotless I using the target locale', () => {
    expect(sameDrillText('İ', 'i', 'tr')).toBe(true);
    expect(sameDrillText('I', 'ı', 'tr')).toBe(true);
    expect(uniqueDrillOptions(['İ', 'i', 'I', 'ı', 'ev'], 'tr')).toEqual(['İ', 'I', 'ev']);
  });
});
