import { describe, expect, it } from 'vitest';

import {
  canonicalTutorMessage,
  createTutorOutputStreamParser,
  parseTutorOutput,
} from '../lib/tutor-output.js';

describe('canonical tutor output', () => {
  it('removes private reasoning and SSML while deriving structured presentation metadata', () => {
    const raw = [
      '<think>Never show this chain of thought.</think>',
      '<speak>Try <prosody rate="slow">I went yesterday</prosody>.</speak>',
      '[STEP 2] Say it once more.',
      'ROLE: hidden tutor directive',
      '^^^correction-before: I goed yesterday',
      '^^^correction-after: I went yesterday',
      '^^^correction-note: Usa el pasado irregular.',
      '^^^^suggestions\uFF1A I went home | I went to work | I stayed home',
    ].join('\n');

    expect(parseTutorOutput(raw, { language: 'es' })).toEqual({
      text: 'Try I went yesterday.\nSay it once more.',
      correction: {
        before: 'I goed yesterday',
        after: 'I went yesterday',
        note: 'Usa el pasado irregular.',
        language: 'es',
      },
      suggestions: ['I went home', 'I went to work', 'I stayed home'],
      presentationVersion: 1,
    });
  });

  it('never exposes controls split across arbitrary provider chunks', () => {
    const chunks = [
      '<thi',
      'nk>private</think><spe',
      'ak>Hello **learner**.</speak>\n^^',
      '^^suggest',
      'ions: Yes | No | Maybe\n^^^correction-be',
      'fore: She go\n^^^correction-after: She goes\n^^^correction-note: Third person',
    ];
    const parser = createTutorOutputStreamParser({ surface: 'chat', language: 'en' });
    let visible = '';
    for (const chunk of chunks) {
      const delta = parser.push(chunk);
      visible += delta;
      expect(parser.text()).toBe(visible);
      expect(visible).not.toMatch(/private|suggestions|correction|<\/?(?:think|speak)/i);
    }
    visible += parser.flush();

    expect(visible).toBe('Hello **learner**.');
    expect(parser.presentation()).toMatchObject({
      text: visible,
      correction: { before: 'She go', after: 'She goes', note: 'Third person', language: 'en' },
      suggestions: ['Yes', 'No', 'Maybe'],
    });
  });

  it('never exposes split or malformed private Voice feedback to SSE or TTS text', () => {
    const parser = createTutorOutputStreamParser({ surface: 'speech', language: 'es' });
    const chunks = [
      'Muy bien. Intenta otra vez.\n^^',
      '^voice-feed',
      'back: {"errorFamily":"grammar","feedbackType":"supportive_recast",',
      '"uptake":"attempted","upgradedPhrase":"Fui a casa ayer."}',
    ];
    let visible = '';
    for (const chunk of chunks) {
      visible += parser.push(chunk);
      expect(visible).not.toMatch(/voice-feedback|errorFamily|upgradedPhrase|Fui a casa ayer/i);
    }
    visible += parser.flush();

    expect(visible).toBe('Muy bien. Intenta otra vez.');
    expect(parser.presentation().voiceFeedback).toEqual({
      errorFamily: 'grammar',
      feedbackType: 'supportive_recast',
      uptake: 'attempted',
      upgradedPhrase: 'Fui a casa ayer.',
    });

    const malformed = createTutorOutputStreamParser({ surface: 'speech', language: 'es' });
    expect(malformed.push('Respuesta segura.\n^^^voice-feedback: {not-json')).toBe('Respuesta segura.');
    expect(malformed.flush()).toBe('');
    expect(malformed.text()).toBe('Respuesta segura.');
    expect(malformed.presentation().voiceFeedback).toBeNull();

    const prettyPrinted = createTutorOutputStreamParser({ surface: 'speech', language: 'en' });
    const prettyChunks = [
      'Safe response.\n^^^voice-feedback: {\n  "errorFamily": "grammar",',
      '\n  "feedbackType": "supportive_recast",\n  "uptake": "attempted",',
      '\n  "upgradedPhrase": "I went home yesterday."\n}\nNext safe sentence.',
    ];
    let prettyVisible = '';
    for (const chunk of prettyChunks) {
      prettyVisible += prettyPrinted.push(chunk);
      expect(prettyVisible).not.toMatch(/errorFamily|feedbackType|upgradedPhrase|I went home yesterday/i);
    }
    prettyVisible += prettyPrinted.flush();
    expect(prettyVisible).toBe('Safe response.\nNext safe sentence.');
    expect(prettyPrinted.presentation().voiceFeedback).toEqual({
      errorFamily: 'grammar',
      feedbackType: 'supportive_recast',
      uptake: 'attempted',
      upgradedPhrase: 'I went home yesterday.',
    });

    const malformedPretty = createTutorOutputStreamParser({ surface: 'speech', language: 'en' });
    const malformedPrettyRaw = [
      'Visible before.',
      '^^^voice-feedback: {',
      '  "errorFamily": grammar,',
      '  "upgradedPhrase": "private correction"',
      '}',
      'Visible after.',
    ].join('\n');
    expect(malformedPretty.push(malformedPrettyRaw)).toBe('Visible before.\nVisible after.');
    expect(malformedPretty.flush()).toBe('');
    expect(malformedPretty.text()).not.toMatch(/errorFamily|upgradedPhrase|private correction/i);
    expect(malformedPretty.presentation().voiceFeedback).toBeNull();
  });

  it('keeps ordinary Voice output valid when a provider omits the private control', () => {
    const parser = createTutorOutputStreamParser({ surface: 'speech', language: 'en' });
    expect(parser.push('Keep going.')).toBe('Keep going.');
    expect(parser.flush()).toBe('');
    expect(parser.presentation()).toMatchObject({
      text: 'Keep going.',
      voiceFeedback: null,
    });
  });

  it('cleans legacy rows on read without requiring stored metadata', () => {
    expect(canonicalTutorMessage({
      content: 'Keep practicing.\n[Correction] "I goed" -> "I went"\n^^^suggestions: Again | New topic',
    }, { language: 'es' })).toMatchObject({
      content: 'Keep practicing.',
      correction: { before: 'I goed', after: 'I went', language: 'es' },
      suggestions: ['Again', 'New topic'],
      completionStatus: 'complete',
      presentationVersion: 1,
    });
  });

  it('preserves approved markdown and SSML inner prose', () => {
    const out = parseTutorOutput('<think>one<think>two</think>three</think><speak>Use **went**, not `goed`.</speak>');
    expect(out.text).toBe('Use **went**, not `goed`.');
    expect(parseTutorOutput('<speak>Hello<break/>world</speak>').text).toBe('Hello world');
    expect(parseTutorOutput('<p>First sentence.</p><s>Second sentence.</s>').text)
      .toBe('First sentence. Second sentence.');
    expect(parseTutorOutput('<speak>Hello<break/>world</speak>', { surface: 'speech' }).text)
      .toBe('Hello world');
  });

  it('removes inline controls and entity-encoded private wrappers', () => {
    const raw = '&lt;think&gt;private chain&lt;/think&gt;Visible text ^^^suggestions： One | Two';
    expect(parseTutorOutput(raw)).toMatchObject({
      text: 'Visible text',
      suggestions: ['One', 'Two'],
    });

    const parser = createTutorOutputStreamParser({ surface: 'chat', language: 'en' });
    expect(parser.push('Visible text ^')).toBe('Visible text');
    expect(parser.push('^^suggestions: One | Two')).toBe('');
    expect(parser.flush()).toBe('');
    expect(parser.text()).toBe('Visible text');
  });

  it('holds a split legacy correction until it can be structured', () => {
    const parser = createTutorOutputStreamParser({ surface: 'chat', language: 'en' });
    expect(parser.push('Keep trying.\nCorrection: "I goed" ')).toBe('Keep trying.');
    expect(parser.push('-> "I went"')).toBe('');
    expect(parser.flush()).toBe('');
    expect(parser.presentation().correction).toMatchObject({
      before: 'I goed',
      after: 'I went',
      language: 'en',
    });
  });

  it('preserves a learner-facing single caret expression', () => {
    expect(parseTutorOutput('Use x ^ 2 in this formula.').text)
      .toBe('Use x ^ 2 in this formula.');
  });
});
