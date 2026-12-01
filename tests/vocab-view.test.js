import { describe, expect, it, vi } from 'vitest';

vi.mock('/i18n/index.js', () => ({
  t: () => undefined,
}));

vi.mock('../app/api.js', () => ({
  api: vi.fn(),
  apiBinary: vi.fn(),
}));

vi.mock('../app/router.js', () => ({
  navigate: vi.fn(),
}));

vi.mock('../app/components/srsCard.js', () => ({
  createSrsCard: vi.fn(() => ({ el: document.createElement('div') })),
}));

vi.mock('../app/components/toast.js', () => ({
  showToast: vi.fn(),
}));

vi.mock('../app/components/skeleton.js', () => ({
  skeletonHTML: () => '<div class="skeleton"></div>',
}));

vi.mock('../app/components/errorState.js', () => ({
  createErrorState: vi.fn(() => document.createElement('div')),
}));

vi.mock('../app/lib/audio.js', () => ({
  playAudioStream: vi.fn(async () => ({ stop: vi.fn() })),
}));

vi.mock('../app/lib/motion.js', () => ({
  pageEnter: vi.fn(async () => {}),
  shake: vi.fn(async () => {}),
}));

vi.mock('../app/lib/analytics.js', () => ({
  trackEvent: vi.fn(),
}));

const { __vocabTest } = await import('../app/views/vocab.js');

describe('Vocab Smart Review helpers', () => {
  it('preserves a browser-native recording MIME for pronunciation requests', () => {
    const nativeChunk = new Blob(['voice'], { type: 'audio/mp4;codecs=mp4a.40.2' });
    const blob = __vocabTest.createRecordingBlob({ mimeType: 'audio/webm' }, [nativeChunk]);
    expect(blob.type).toBe('audio/mp4;codecs=mp4a.40.2');
    expect(__vocabTest.recordingMimeForRequest(blob)).toBe('audio/mp4');

    const fallback = __vocabTest.createRecordingBlob({ mimeType: 'audio/ogg;codecs=opus' }, [new Blob(['voice'])]);
    expect(fallback.type).toBe('audio/ogg;codecs=opus');
    expect(__vocabTest.recordingMimeForRequest(fallback)).toBe('audio/ogg');
  });

  it('ships card, cloze, listen, and speak modes', () => {
    expect(__vocabTest.REVIEW_MODES()).toEqual(['card', 'cloze', 'listen', 'speak']);
  });

  it('exposes vocabulary review modes plus vocabulary games in the hub', () => {
    expect(__vocabTest.vocabularyActivityIds()).toEqual(expect.arrayContaining([
      'vocab:card',
      'vocab:cloze',
      'vocab:listen',
      'vocab:speak',
      'vocab:word-lab',
      'game:image-quest',
      'game:memory',
      'game:sound-pop',
      'game:sprint',
      'game:cloze-rush',
      'game:sound-check',
      'game:beat-builder',
    ]));
  });

  it('turns example sentences into cloze prompts', () => {
    expect(__vocabTest.clozeText({
      lemma: 'coffee',
      exampleSentence: 'I want coffee today',
    })).toEqual({
      prompt: 'I want ____ today',
      answer: 'coffee',
    });
  });

  it('uses server masking and supports no-space scripts without word boundaries', () => {
    expect(__vocabTest.clozeText({
      lemma: 'こんにちは',
      language: 'ja',
      exampleSentence: 'こんにちは世界',
    })).toEqual({
      prompt: '____世界',
      answer: 'こんにちは',
    });
    expect(__vocabTest.clozeText({
      lemma: 'ignored',
      maskedText: 'Server ____ prompt',
    }).prompt).toBe('Server ____ prompt');
  });

  it('maps pronunciation score to SRS grades', () => {
    expect(__vocabTest.gradeFromScore(0.9)).toBe(5);
    expect(__vocabTest.gradeFromScore(0.72)).toBe(4);
    expect(__vocabTest.gradeFromScore(0.5)).toBe(3);
    expect(__vocabTest.gradeFromScore(0.2)).toBe(1);
  });

  it('builds listening options with the current answer first and enough distractors', () => {
    const options = __vocabTest.buildReviewOptions([
      { lemma: 'coffee' },
      { lemma: 'water' },
      { lemma: 'station' },
    ], 0);

    expect(options[0]).toBe('coffee');
    expect(options.length).toBeGreaterThanOrEqual(4);
    expect(new Set(options).size).toBe(options.length);
  });

  it('uses target-language starter distractors for sparse decks', () => {
    const options = __vocabTest.buildReviewOptions([
      { lemma: 'こんにちは', language: 'ja' },
    ], 0, 4, 'ja');
    expect(options).toHaveLength(4);
    expect(options).not.toEqual(expect.arrayContaining(['coffee', 'water', 'friend']));
  });

  it('summarizes deck health from due and total counts', () => {
    expect(__vocabTest.deckHealth(0, 0)).toEqual({ pct: 0, state: 'empty' });
    expect(__vocabTest.deckHealth(1, 20)).toEqual({ pct: 95, state: 'strong' });
    expect(__vocabTest.deckHealth(8, 20)).toEqual({ pct: 60, state: 'steady' });
    expect(__vocabTest.deckHealth(12, 20)).toEqual({ pct: 40, state: 'needsReview' });
  });

  it('keeps guided Review on its course topic so the bound fallback can be used', () => {
    const curriculum = {
      topicId: 'a1-self-family',
      lessonId: 'a1-self-family-l1',
      courseRunId: 'topic-quest:a1-self-family:a1-self-family-l1',
      source: 'topic_quest',
      questStep: 'review',
    };
    const due = [{ key: 'due-other', lemma: 'station', topicId: 'a1-transport' }];
    const all = [
      { key: 'saved-other', lemma: 'coffee', topicId: 'a1-food' },
      { key: 'topic-card', lemma: 'family', topicId: 'a1-self-family' },
    ];

    expect(__vocabTest.guidedReviewDeck(due, all, curriculum).map((card) => card.key))
      .toEqual(['topic-card']);
    expect(__vocabTest.guidedReviewDeck([], [{ key: 'fallback', lemma: 'hello' }], curriculum))
      .toEqual([]);
    expect(__vocabTest.guidedReviewDeck([], [], curriculum)).toEqual([]);
  });

  it('filters ordinary roadmap reviews to due cards from the requested topic', () => {
    expect(__vocabTest.guidedReviewDeck(
      [
        { key: 'other-due', lemma: 'train', topicId: 'a1-transport' },
        { key: 'topic-due', lemma: 'family', topicId: 'a1-self-family' },
      ],
      [{ key: 'not-due', lemma: 'hello' }],
      { topicId: 'a1-self-family', source: 'vocab' },
    )).toEqual([
      { key: 'topic-due', lemma: 'family', topicId: 'a1-self-family' },
    ]);
  });

  it('prefers active user language settings before card fallbacks', () => {
    expect(__vocabTest.vocabPrefsFromProfile({
      activeTrack: { targetLanguage: 'ja', nativeLanguage: 'es', cefrLevel: 'B1' },
      targetLanguage: 'de',
      nativeLanguage: 'en',
      cefrLevel: 'A1',
    }, [{ language: 'fr', cefrLevel: 'A2' }])).toEqual({
      language: 'ja',
      nativeLanguage: 'es',
      level: 'B1',
    });

    expect(__vocabTest.vocabPrefsFromProfile(null, [{ language: 'fr', difficulty: 'A2' }])).toEqual({
      language: 'fr',
      nativeLanguage: 'es',
      level: 'A2',
    });
  });

  it('uses route params to request a specific vocabulary deck language', () => {
    const prefs = __vocabTest.vocabPrefsFromProfile({
      activeTrack: { targetLanguage: 'ja', nativeLanguage: 'es', cefrLevel: 'B1' },
    }, [], { lang: 'pt' });

    expect(prefs.language).toBe('pt');
    expect(__vocabTest.vocabApiUrl({ status: 'all', limit: 200, language: prefs.language }))
      .toBe('/api/vocab?status=all&limit=200&language=pt');
  });

  it('builds Word Lab enrichment payloads from active prefs and seed words', () => {
    const body = __vocabTest.createLabRequestBody([
      { lemma: 'bonjour', language: 'fr', cefrLevel: 'B1' },
      { word: 'merci' },
    ], {
      language: 'de',
      nativeLanguage: 'en',
      level: 'A1',
    }, 4);

    expect(body).toEqual({
      kind: 'vocab_enrichment',
      language: 'fr',
      nativeLanguage: 'en',
      level: 'B1',
      mode: 'word_lab',
      seedWords: ['bonjour', 'merci'],
      count: 4,
    });
  });

  it('falls back Word Lab language payloads safely when cards are sparse', () => {
    const body = __vocabTest.createLabRequestBody([{ word: 'hallo' }], {
      language: 'de',
      nativeLanguage: 'pt-BR',
      level: 'A2',
    }, 2);

    expect(body.language).toBe('de');
    expect(body.nativeLanguage).toBe('pt-BR');
    expect(body.level).toBe('A2');
    expect(body.seedWords).toEqual(['hallo']);
    expect(body.count).toBe(2);
  });

  it('builds starter Word Lab payloads when there are no saved words yet', () => {
    const body = __vocabTest.createLabRequestBody([], {
      language: 'hi',
      nativeLanguage: 'en',
      level: 'A1',
    }, 4);

    expect(body).toMatchObject({
      kind: 'vocab_enrichment',
      language: 'hi',
      nativeLanguage: 'en',
      level: 'A1',
      mode: 'starter_pack',
      count: 4,
    });
    expect(body.seedWords).toHaveLength(4);
  });

  it('normalizes Word Lab enrichment output for compact cards', () => {
    const items = __vocabTest.normalizeLabItems([
      {
        id: 'lab-1',
        answer: 'coffee',
        prompt: 'bebida caliente',
        sentence: 'I drink coffee in the morning.',
        nativeTranslation: 'Tomo cafe por la manana.',
        explanation: 'Useful daily routine phrase.',
        difficulty: 'A2',
      },
      { id: 'bad' },
    ]);

    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({
      id: 'lab-1',
      answer: 'coffee',
      sentence: 'I drink coffee in the morning.',
    });
  });
});
