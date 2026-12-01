import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';

import { KARAOKE_SCHEMA } from '../lib/karaokePrompts.js';
import {
  __courseActivityContentTest,
  coursePhraseCandidates,
  courseVocabularyCandidates,
} from '../lib/course-activity-content.js';
import { __cafeTest } from '../api/cafe.js';
import { __karaokeTest } from '../api/karaoke.js';

const here = dirname(fileURLToPath(import.meta.url));
const source = (path) => readFileSync(resolve(here, '..', path), 'utf8');

describe('Play semantic quality contracts', () => {
  it('uses one Karaoke word shape from generation through rendering', () => {
    const wordSchema = KARAOKE_SCHEMA.properties.words.items;
    expect(wordSchema.required).toEqual(expect.arrayContaining(['word', 'ipa', 'stress']));
    expect(wordSchema.properties).not.toHaveProperty('text');

    const normalized = __karaokeTest.normalizeAnnotation({
      paceBand: 'natural',
      paceWpm: 90,
      words: [{ text: 'hello', ipa: '/həˈLOʊ/', gloss: '', tricky: false }],
    }, { text: 'hello', language: 'en', nativeLanguage: 'es' });
    expect(normalized.words[0]).toMatchObject({ word: 'hello', stress: '' });
    const aligned = __karaokeTest.normalizeAnnotation({
      words: [
        { word: 'invented', ipa: '/fake/', gloss: 'wrong', tricky: true },
        { word: "don't", ipa: '/doʊnt/', gloss: 'do not', tricky: true },
        { word: 'stop', ipa: '/stɑp/', gloss: 'halt', tricky: false },
      ],
    }, { text: "don't stop", language: 'en', nativeLanguage: 'es' });
    expect(aligned.words).toEqual([
      expect.objectContaining({ word: "don't", ipa: '/doʊnt/', gloss: 'do not', tricky: true }),
      expect.objectContaining({ word: 'stop', ipa: '/stɑp/' }),
    ]);
  });

  it('does not treat tiny labels as course pronunciation phrases', () => {
    expect(__courseActivityContentTest.usefulPhrase('coffee')).toBe(false);
    expect(__courseActivityContentTest.usefulPhrase('a')).toBe(false);
    expect(__courseActivityContentTest.usefulPhrase('中央駅はどこですか')).toBe(true);
    expect(__courseActivityContentTest.comparable('  ¿Hola, mundo!  ')).toBe('hola mundo');
    const phrases = coursePhraseCandidates({ language: 'en', level: 'A1', topicId: 'a1-self-family' });
    expect(phrases.length).toBeGreaterThan(0);
    expect(phrases.every((item) => item.text.split(/\s+/u).length >= 2)).toBe(true);
  });

  it('localizes canonical Word Lab prompts only for authored language pairs', () => {
    const englishForSpanish = courseVocabularyCandidates({
      language: 'en', nativeLanguage: 'es', level: 'A1', topicId: 'a1-self-family', limit: 4,
    });
    expect(englishForSpanish).toHaveLength(4);
    expect(englishForSpanish[0]).toMatchObject({ answer: 'first name', prompt: 'nombre' });
    expect(englishForSpanish.every((item) => !String(item.explanation).includes('variant-status'))).toBe(true);
    expect(courseVocabularyCandidates({
      language: 'en', nativeLanguage: 'fr', level: 'A1', topicId: 'a1-self-family', limit: 4,
    })).toEqual([]);
  });

  it('requires two learner turns and derives Cafe skill from verified modality', () => {
    expect(__cafeTest.cafeAssessment({ transcript: [{ role: 'user', text: 'Hola' }] }))
      .toMatchObject({ eligible: false, skill: 'writing' });
    expect(__cafeTest.cafeAssessment({ transcript: [
      { role: 'user', text: 'Hola', modality: 'speech', speechVerified: true, speechScore: 0.8 },
      { role: 'user', text: 'Un café, por favor', modality: 'typed' },
    ] })).toMatchObject({
      eligible: true,
      skill: 'speaking',
      responseModality: 'mixed',
      speechTurnCount: 1,
      typedTurnCount: 1,
    });
  });

  it('uses dedicated Word Lab data and preserves wrong-answer repair', () => {
    const vocabView = source('app/views/vocab.js');
    const vocabApi = source('api/vocab.js');
    expect(vocabView).toContain("/api/vocab?action=word_lab");
    expect(vocabView).not.toContain("api('/api/drills',");
    expect(vocabApi).toContain("contractVersion: 'WordLabV1'");
    expect(vocabApi).toContain('repairRequired: true');
    expect(vocabView).toContain("session.repair = { mode: 'listen'");
  });

  it('does not award fake local Karaoke XP', () => {
    const karaokeView = source('app/views/karaoke.js');
    expect(karaokeView).not.toContain('floatXP(10');
    expect(karaokeView).toContain('result?.progress?.xpDelta');
  });
});
