import { describe, expect, it, vi } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';

const copy = {
  'common.errorTitle': 'Could not load',
  'common.errorBody': 'Something went wrong. Please try again.',
  'common.retry': 'Retry',
  'practice.title': 'Practice',
  'practice.story.title': 'Story Mode',
  'practice.cafe.title': 'Cafe',
};

vi.mock('/i18n/index.js', () => ({
  t: (key) => copy[key],
}));

vi.mock('../app/router.js', () => ({
  navigate: vi.fn(),
}));

vi.mock('../app/lib/motion.js', () => ({
  pageEnter: vi.fn(async () => {}),
  staggerCards: vi.fn(async () => {}),
}));

vi.mock('../app/lib/analytics.js', () => ({
  trackEvent: vi.fn(),
}));

vi.mock('../app/api.js', () => ({
  api: vi.fn(async () => ({ targetLanguage: 'en', cefrLevel: 'A2' })),
  apiBinary: vi.fn(),
}));

vi.mock('../app/components/skeleton.js', () => ({
  skeletonHTML: () => '<div class="skeleton"></div>',
}));

vi.mock('../app/components/errorState.js', () => ({
  createErrorState: vi.fn(() => ({ nodeType: 1 })),
}));

const { __practiceTest } = await import('../app/views/practice.js');

describe('Practice scenario helpers', () => {
  it('preserves a browser-native recording MIME for pronunciation requests', () => {
    const nativeChunk = new Blob(['voice'], { type: 'audio/mp4;codecs=mp4a.40.2' });
    const blob = __practiceTest.createRecordingBlob({ mimeType: 'audio/webm' }, [nativeChunk]);
    expect(blob.type).toBe('audio/mp4;codecs=mp4a.40.2');
    expect(__practiceTest.recordingMimeForRequest(blob)).toBe('audio/mp4');

    const fallback = __practiceTest.createRecordingBlob({ mimeType: 'audio/ogg;codecs=opus' }, [new Blob(['voice'])]);
    expect(fallback.type).toBe('audio/ogg;codecs=opus');
    expect(__practiceTest.recordingMimeForRequest(fallback)).toBe('audio/ogg');
  });

  it('keeps Story and Cafe registered as delegated scenarios', () => {
    expect(__practiceTest.scenarioIds()).toEqual(['missions', 'story', 'cafe', 'karaoke', 'mirror']);
    expect(__practiceTest.activityIds()).toEqual([
      'mastery-check',
      'daily-warmup',
      'pronunciation-tuneup',
      'grammar-repair',
      'mistake-remix',
      'travel-survival',
      'work-interview',
      'listening-boost',
      'shadow-studio',
      'clip-coach',
      'music-memory',
      'song-builder',
    ]);
    expect(__practiceTest.hubIds()).toEqual([
      'mixed',
      'missions',
      'story',
      'cafe',
      'karaoke',
      'mirror',
      'mastery-check',
      'daily-warmup',
      'pronunciation-tuneup',
      'grammar-repair',
      'mistake-remix',
      'travel-survival',
      'work-interview',
      'listening-boost',
      'shadow-studio',
      'clip-coach',
      'music-memory',
      'song-builder',
    ]);
    expect(__practiceTest.scenarioIds()).not.toContain('games');
    expect(__practiceTest.findScenarioId('story')).toBe('story');
    expect(__practiceTest.findScenarioId('CAFE')).toBe('cafe');
    expect(__practiceTest.findActivityId('WORK-INTERVIEW')).toBe('work-interview');
  });

  it('cycles mixed-practice steps and fills short AI output with starter items', () => {
    expect([
      __practiceTest.mixedStepType(0),
      __practiceTest.mixedStepType(1),
      __practiceTest.mixedStepType(2),
      __practiceTest.mixedStepType(3),
    ]).toEqual(['listen', 'choice', 'speak', 'save']);

    const items = __practiceTest.normalizeMixedItems([
      {
        id: 'mix-1',
        answer: 'coffee',
        sentence: 'I would like coffee',
        options: ['tea', 'coffee'],
      },
    ], 'en');
    expect(items).toHaveLength(4);
    expect(items[0]).toMatchObject({ id: 'mix-1', answer: 'coffee' });
  });

  it('keeps response-specific public targets without requiring an answer leak', () => {
    const items = __practiceTest.normalizeMixedItems([{
      id: 'shadow-1',
      prompt: 'Shadow the phrase after listening.',
      targetText: 'Could you say that again?',
      responseType: 'pronunciation',
      evidenceRole: 'shadow',
      skill: 'pronunciation',
      options: ['Listen', 'Record'],
    }], 'en', 1, { allowFallback: false });

    expect(items).toEqual([expect.objectContaining({
      id: 'shadow-1',
      answer: '',
      targetText: 'Could you say that again?',
      responseType: 'pronunciation',
      evidenceRole: 'shadow',
      skill: 'pronunciation',
    })]);
    expect(__practiceTest.practiceTargetText(items[0])).toBe('Could you say that again?');
  });

  it('requires real listen and pronunciation evidence before advancing', () => {
    expect(__practiceTest.practiceStepReady('listen', {})).toBe(false);
    expect(__practiceTest.practiceStepReady('listen', { listened: true })).toBe(false);
    expect(__practiceTest.practiceStepReady('listen', {
      listened: true,
      comprehensionCorrect: true,
    })).toBe(true);
    expect(__practiceTest.practiceStepReady('speak', {})).toBe(false);
    expect(__practiceTest.practiceStepReady('speak', { pronunciationScore: 0 })).toBe(true);
    expect(__practiceTest.practiceStepReady('choice', {})).toBe(true);
  });

  it('marks mixed listening complete only from the natural playback end callback', () => {
    const source = fs.readFileSync(path.join(process.cwd(), 'app/views/practice.js'), 'utf8');
    const body = source.match(/async function playMixedAudio\([\s\S]*?\n}\n\nasync function blobToBase64/)?.[0] || '';
    expect(body).toContain('onEnd: () => { finishPlayback()');
    expect(body).toContain("recordPracticeEvidence(session, { kind: 'audio_played'");
    expect(body.indexOf('item.listened = true')).toBeGreaterThan(body.indexOf('const finishPlayback = async'));
  });

  it('never fills a mastery checkpoint with starter or answer-revealing items', () => {
    expect(__practiceTest.normalizeMixedItems([], 'en', 5, {
      allowFallback: false, mastery: true,
    })).toEqual([]);
    const items = __practiceTest.normalizeMixedItems([
      {
        id: 'revealed', prompt: 'Choose coffee', answer: 'coffee', sentence: 'Coffee, please.',
        options: ['coffee', 'tea', 'water'],
      },
      {
        id: 'valid', prompt: 'Elige la bebida que pedirias.', answer: 'coffee', sentence: 'Coffee, please.',
        options: ['tea', 'coffee', 'water'],
      },
    ], 'en', 5, { allowFallback: false, mastery: true });
    expect(items.map((item) => item.id)).toEqual(['valid']);
  });

  it('preserves contextual mastery hrefs and sends context-free mastery entry to Progress', () => {
    const contextual = __practiceTest.hubCardRouteAttrs({ id: 'mastery-check', drillMode: 'mastery_check' }, {
      type: 'practice-activity',
      targetId: 'mastery-check',
      href: '#practice?scenario=mixed&activity=mastery-check&topicId=a1-self-family&lessonId=lesson-1',
    });
    expect(contextual).toContain('data-recommendation-href=');
    expect(contextual).toContain('topicId=a1-self-family');
    expect(__practiceTest.recommendationHasTopicHref({ href: '#practice?topicId=a1-self-family' })).toBe(true);

    const withoutContext = __practiceTest.hubCardRouteAttrs({ id: 'mastery-check', drillMode: 'mastery_check' }, {
      type: 'practice-activity', targetId: 'mastery-check', href: '#practice?scenario=mixed&activity=mastery-check',
    });
    expect(withoutContext).toContain('data-practice-route="you"');
    expect(withoutContext).toContain('progress');
    expect(withoutContext).not.toContain('data-scenario="mixed"');
  });

  it('builds the All Games CTA href without dropping course context', () => {
    const href = __practiceTest.routeHrefForContext('games', {
      chapterId: 'chapter-a2',
      courseRunId: 'run-a2',
      level: 'A2',
      topicId: 'travel-basics',
      lessonId: 'lesson-3',
      targetLanguage: 'en',
      nativeLanguage: 'es',
      source: 'practice',
    });
    const [route, query = ''] = href.split('?');
    const params = Object.fromEntries(new URLSearchParams(query));

    expect(route).toBe('#games');
    expect(params).toMatchObject({
      chapterId: 'chapter-a2',
      courseRunId: 'run-a2',
      level: 'A2',
      topicId: 'travel-basics',
      lessonId: 'lesson-3',
      lang: 'en',
      nativeLanguage: 'es',
      source: 'practice',
    });
    expect(params).not.toHaveProperty('scenario');
  });

  it('recognizes an explicit level-scope mastery route without requiring a topic pointer', () => {
    const mastery = { id: 'mastery-check' };
    expect(__practiceTest.checkpointScopeFromParams({
      scenario: 'mixed',
      activity: 'mastery-check',
      scope: 'level',
      level: 'A1',
    }, mastery)).toBe('level');
    expect(__practiceTest.checkpointScopeFromParams({
      scenario: 'mixed',
      activity: 'mastery-check',
      topicId: 'a1-self-family',
    }, mastery)).toBe('topic');
  });

  it('uses target-locale matching for German fragments and Turkish option casing', () => {
    const german = __practiceTest.normalizeMixedItems([{
      id: 'de-1', prompt: 'Which sentence is correct?', answer: 'ich', sentence: 'Ich lerne.',
      options: ['ich', 'du', 'wir'],
    }], 'de', 5, { allowFallback: false, mastery: true });
    expect(german).toHaveLength(1);

    const turkish = __practiceTest.normalizeMixedItems([{
      id: 'tr-1', prompt: 'Dogru secenegi sec.', answer: 'İ', sentence: 'İ ile baslar.',
      options: ['İ', 'i', 'I', 'ev'],
    }], 'tr', 5, { allowFallback: false, mastery: true });
    expect(turkish).toHaveLength(1);
    expect(turkish[0].options).toEqual(['İ', 'I', 'ev']);
  });

  it('exposes activity learning profiles for progress and renderer decisions', () => {
    const meta = __practiceTest.activityMeta();
    expect(meta.find((activity) => activity.id === 'mastery-check')).toMatchObject({
      evidenceRequired: 'graded_checkpoint',
      feedbackType: 'mastery_evidence',
      stepPattern: [],
    });
    expect(meta.find((activity) => activity.id === 'pronunciation-tuneup')).toMatchObject({
      skill: 'pronunciation',
      skillDelta: 3,
      evidenceRequired: 'recording_scored',
      feedbackType: 'pronunciation_score',
      recommendedNextAction: 'voice_replay',
      stepPattern: ['listen', 'speak', 'speak', 'choice'],
    });
    expect(meta.find((activity) => activity.id === 'grammar-repair')).toMatchObject({
      skill: 'grammar',
      evidenceRequired: 'grammar_choice',
      feedbackType: 'grammar_contrast',
    });
    expect(meta.find((activity) => activity.id === 'mistake-remix')).toMatchObject({
      skill: 'vocab',
      skillDelta: 2,
      evidenceRequired: 'weak_item_retrieval',
      feedbackType: 'corrective_remix',
      stepPattern: ['choice', 'listen', 'choice', 'speak'],
    });
    expect(meta.find((activity) => activity.id === 'listening-boost')).toMatchObject({
      skill: 'listening',
      evidenceRequired: 'audio_played',
      feedbackType: 'delayed_transcript',
      stepPattern: ['listen', 'listen', 'choice', 'speak'],
    });
    expect(meta.find((activity) => activity.id === 'shadow-studio')).toMatchObject({
      skill: 'pronunciation',
      evidenceRequired: 'timestamped_shadow',
      feedbackType: 'shadow_alignment',
      stepPattern: ['listen', 'speak', 'listen', 'save'],
    });
    expect(meta.find((activity) => activity.id === 'clip-coach')).toMatchObject({
      skill: 'listening',
      evidenceRequired: 'media_transcribed',
      feedbackType: 'clip_phrase_loop',
    });
    expect(meta.find((activity) => activity.id === 'music-memory')).toMatchObject({
      skill: 'listening',
      evidenceRequired: 'audio_played',
      feedbackType: 'music_prompt',
      recommendedNextAction: 'beat_builder',
    });
    expect(meta.find((activity) => activity.id === 'song-builder')).toMatchObject({
      skill: 'listening',
      evidenceRequired: 'audio_played',
      feedbackType: 'learner_song',
      recommendedNextAction: 'beat_builder',
    });
  });

  it('identifies stale or disconnected async mounts', () => {
    expect(__practiceTest.shouldAbortMount(1, 1, true)).toBe(false);
    expect(__practiceTest.shouldAbortMount(1, 2, true)).toBe(true);
    expect(__practiceTest.shouldAbortMount(1, 1, false)).toBe(true);
  });

  it('provides retryable inline error copy for delegated scenario failures', () => {
    expect(__practiceTest.scenarioErrorCopy('story')).toEqual({
      title: 'Could not load',
      message: 'Something went wrong. Please try again.',
      retryLabel: 'Retry',
    });
  });
});
