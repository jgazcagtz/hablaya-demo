import { describe, expect, it } from 'vitest';
import {
  resolveVoiceModeForTurn,
  ttsChunkDuplicateReason,
  voiceTurnFingerprint,
} from '../app/lib/voiceNaturalness.js';

describe('Voice 2 natural conversation guards', () => {
  it('defaults to free talk when a prompt was not explicitly launched', () => {
    expect(resolveVoiceModeForTurn({
      level: 'A0',
      activePromptExplicit: false,
      activePrompt: { id: 'shadow', voiceMode: 'shadow_sprint' },
    })).toBe('free_talk');
  });

  it('honors guided voice modes for explicit prompt launches', () => {
    expect(resolveVoiceModeForTurn({
      level: 'A2',
      activePromptExplicit: true,
      activePrompt: { id: 'shadow', voiceMode: 'shadow_sprint' },
    })).toBe('shadow_sprint');
  });

  it('keeps duplicate STT turn fingerprints independent from prompt id', () => {
    const base = {
      language: 'es',
      nativeLanguage: 'en',
      level: 'A2',
      persona: { id: 'sophia' },
    };
    expect(voiceTurnFingerprint('Hola otra vez', { ...base, activePrompt: { id: 'p1' } }))
      .toBe(voiceTurnFingerprint('Hola otra vez', { ...base, activePrompt: { id: 'p2' } }));
  });

  it('suppresses exact and near-duplicate TTS chunks inside one spoken turn', () => {
    expect(ttsChunkDuplicateReason(
      'Vamos a practicar una frase corta.',
      '',
      new Set(['vamos a practicar una frase corta']),
    )).toBe('exact');

    expect(ttsChunkDuplicateReason(
      'Vamos a practicar una frase corta',
      'Perfecto. Vamos a practicar una frase corta.',
      new Set(),
    )).toBe('contained');

    expect(ttsChunkDuplicateReason(
      'Vamos a practicar una frase muy corta',
      'Bien. Vamos a practicar una frase corta.',
      new Set(),
    )).toBe('similar');
  });
});
