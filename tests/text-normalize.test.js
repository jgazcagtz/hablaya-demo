import { describe, expect, it } from 'vitest';

import {
  createAssistantTextStreamNormalizer,
  normalizeChatText,
  normalizeSpeechText,
  normalizeVisibleText,
} from '../lib/text-normalize.js';

describe('visible text normalization', () => {
  it('removes isolated symbol garbage and invisible artifacts', () => {
    expect(normalizeVisibleText('Hola \uFFFD $%& mundo\u200B', { trim: true })).toBe('Hola mundo');
    expect(normalizeSpeechText('<speak>Repeat **hola**</speak> $%& https://x.test', { trim: true })).toBe('Repeat hola');
  });

  it('preserves multilingual text, valid punctuation, and currency', () => {
    const text = 'Español: ¿Cómo estás? 日本語 عربى US$1 $1';
    expect(normalizeVisibleText(text, { trim: true })).toBe(text);
    expect(normalizeChatText('Save **US$1** please', { trim: true })).toBe('Save **US$1** please');
  });

  it('preserves script joiners while removing unsafe bidi controls', () => {
    const persianWithZwnj = 'می\u200Cروم';
    const devanagariWithZwj = 'क्\u200Dष';
    expect(normalizeVisibleText(`${persianWithZwnj} ${devanagariWithZwj}`, { trim: true }))
      .toBe(`${persianWithZwnj} ${devanagariWithZwj}`);
    expect(normalizeVisibleText('safe\u202Ehidden\u2066text\u2069', { trim: true }))
      .toBe('safehiddentext');
  });

  it('repairs encoded apostrophes before chat rendering and speech', () => {
    expect(normalizeChatText('I&#39;m ready &amp; you&apos;re next', { trim: true }))
      .toBe("I'm ready & you're next");
    expect(normalizeSpeechText('I&amp;#39;m ready', { trim: true })).toBe("I'm ready");
  });

  it('removes tutor control syntax from captions and TTS', () => {
    expect(normalizeSpeechText('[Correction] Use ==subjunctive==.\n^^^suggestions: One | Two', { trim: true }))
      .toBe('Use subjunctive.');
  });

  it('emits append-only text when entities and garbage span chunks', () => {
    const normalizer = createAssistantTextStreamNormalizer({ surface: 'speech' });
    const deltas = [
      normalizer.push('I&'),
      normalizer.push('#39;m ready #'),
      normalizer.push('$%&'),
      normalizer.push(' now'),
      normalizer.flush(),
    ];
    expect(deltas.join('')).toBe("I'm ready now");
    expect(normalizer.text()).toBe("I'm ready now");
  });
});
