import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

import {
  createTutorOutputStreamParser,
  parseTutorOutput,
  sanitizeTutorActing,
} from '../lib/tutor-output.js';
import { tutorSystemPrompt, tutorVoiceSystemPrompt } from '../lib/prompts.js';

const repositoryRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');

describe('sanitizeTutorActing', () => {
  it('accepts known emotions and gestures in both spellings', () => {
    expect(sanitizeTutorActing({ e: 'warm', g: 'nod' })).toEqual({ emotion: 'warm', gesture: 'nod' });
    expect(sanitizeTutorActing({ emotion: 'curious', gesture: 'tilt' })).toEqual({ emotion: 'curious', gesture: 'tilt' });
  });

  it('defaults the gesture to none and rejects unknown vocabulary', () => {
    expect(sanitizeTutorActing({ e: 'thoughtful' })).toEqual({ emotion: 'thoughtful', gesture: 'none' });
    expect(sanitizeTutorActing({ e: 'sarcastic', g: 'moonwalk' })).toBeNull();
    expect(sanitizeTutorActing(null)).toBeNull();
    expect(sanitizeTutorActing('warm')).toBeNull();
    // Gesture-only cues are meaningful (a nod without an emotion change).
    expect(sanitizeTutorActing({ g: 'nod' })).toEqual({ emotion: null, gesture: 'nod' });
  });
});

describe('tutor output act-cue stripping', () => {
  it('parses a valid cue and keeps it out of the spoken text', () => {
    const parsed = parseTutorOutput(
      '¡Hola! Me alegra verte.\n^^^act: {"e":"warm","g":"nod"}',
      { surface: 'speech', language: 'es', final: true },
    );
    expect(parsed.text).toBe('¡Hola! Me alegra verte.');
    expect(parsed.acting).toEqual({ emotion: 'warm', gesture: 'nod' });
  });

  it('drops malformed cue JSON silently — the line never reaches speech', () => {
    const parsed = parseTutorOutput('Hi there.\n^^^act: definitely not json', {
      surface: 'speech',
      final: true,
    });
    expect(parsed.text).toBe('Hi there.');
    expect(parsed.acting).toBeUndefined();
  });

  it('contains a cue the provider split across lines', () => {
    const parsed = parseTutorOutput('Hello!\n^^^act: {"e":"excited",\n"g":"tilt"}', {
      surface: 'speech',
      final: true,
    });
    expect(parsed.text).toBe('Hello!');
    expect(parsed.acting).toEqual({ emotion: 'excited', gesture: 'tilt' });
  });

  it('holds an incomplete cue tail mid-stream so it never flashes to captions', () => {
    const parser = createTutorOutputStreamParser({ surface: 'speech', language: 'en' });
    parser.push('Good morning! Ready?');
    parser.push('\n^^^act: {"e":"wa');
    expect(parser.text()).toBe('Good morning! Ready?');
    parser.push('rm","g":"nod"}');
    parser.flush();
    expect(parser.text()).toBe('Good morning! Ready?');
    expect(parser.presentation().acting).toEqual({ emotion: 'warm', gesture: 'nod' });
  });

  it('does not disturb existing voice-feedback controls on the same reply', () => {
    const parsed = parseTutorOutput(
      '¡Muy bien!\n^^^voice feedback: {"errorFamily":"agreement","feedbackType":"supportive_recast","uptake":"not_observed","upgradedPhrase":"la casa"}\n^^^act: {"e":"proud","g":"nod"}',
      { surface: 'speech', language: 'es', final: true },
    );
    expect(parsed.text).toBe('¡Muy bien!');
    expect(parsed.voiceFeedback?.errorFamily).toBe('agreement');
    expect(parsed.acting).toEqual({ emotion: 'proud', gesture: 'nod' });
  });
});

describe('acting-cue prompt contract', () => {
  it('is part of the voice system prompt in every variant', () => {
    const base = tutorVoiceSystemPrompt({ targetLanguage: 'es', nativeLanguage: 'en' });
    expect(base).toContain('^^^act: {"e":"<emotion>","g":"<gesture>"}');
    const bilingual = tutorVoiceSystemPrompt({
      targetLanguage: 'es',
      nativeLanguage: 'en',
      appOwnedBilingualScaffolding: true,
    });
    expect(bilingual).toContain('^^^act: {"e":"<emotion>","g":"<gesture>"}');
  });

  it('never appears in the text-chat prompt', () => {
    const chatPrompt = tutorSystemPrompt({ targetLanguage: 'es', nativeLanguage: 'en', mode: 'conversation' });
    expect(chatPrompt).not.toContain('^^^act:');
  });
});

describe('voice clip phrase source', () => {
  const phrases = JSON.parse(readFileSync(resolve(repositoryRoot, 'content/voice-clips/phrases.json'), 'utf8'));
  const languages = ['es', 'en', 'pt', 'fr', 'it', 'de', 'ja', 'zh', 'ko', 'ar', 'hi', 'nl', 'pl', 'tr', 'id', 'ru'];
  const personas = ['sophia', 'marco', 'yuki', 'lucas', 'nina'];

  it('ships a greeting for every persona in every supported language', () => {
    const grid = phrases.moments?.greeting?.personas;
    expect(grid).toBeTruthy();
    for (const persona of personas) {
      for (const language of languages) {
        const text = grid?.[persona]?.[language];
        expect(typeof text, `${persona}/${language}`).toBe('string');
        expect((text || '').trim().length, `${persona}/${language}`).toBeGreaterThan(8);
      }
    }
  });

  it('keeps greetings short enough for 4-7 second clips', () => {
    for (const persona of personas) {
      for (const language of languages) {
        const text = phrases.moments.greeting.personas[persona][language];
        expect(text.length, `${persona}/${language}`).toBeLessThanOrEqual(200);
      }
    }
  });
});
