import { beforeEach, describe, expect, it, vi } from 'vitest';
import { invoke } from './helpers/http.js';

const mocks = vi.hoisted(() => ({
  docs: new Map(),
  streamTTS: vi.fn(),
  consume: vi.fn(async () => {}),
}));

function snapshot(path) {
  const value = mocks.docs.get(path);
  return { exists: Boolean(value), data: () => value };
}

function ref(path) {
  return {
    path,
    get: vi.fn(async () => snapshot(path)),
    set: vi.fn(async (data, options = {}) => {
      mocks.docs.set(path, options.merge
        ? { ...(mocks.docs.get(path) || {}), ...data }
        : { ...data });
    }),
  };
}

vi.mock('firebase-admin/firestore', () => ({
  FieldValue: { serverTimestamp: () => 'server-time' },
}));

vi.mock('../lib/firebase-admin.js', () => ({
  db: vi.fn(() => ({
    doc: vi.fn((path) => ref(path)),
    runTransaction: vi.fn(async (fn) => fn({
      get: vi.fn(async (document) => snapshot(document.path)),
      set: vi.fn((document, data, options = {}) => {
        mocks.docs.set(document.path, options.merge
          ? { ...(mocks.docs.get(document.path) || {}), ...data }
          : { ...data });
      }),
    })),
  })),
}));

vi.mock('../lib/auth-node.js', () => ({
  requireUser: vi.fn(async () => ({ uid: 'user-1' })),
  corsHeaders: vi.fn(() => ({})),
  jsonResponse: vi.fn((res, status, body) => {
    res.statusCode = status;
    res.setHeader('Content-Type', 'application/json');
    res.end(JSON.stringify(body));
  }),
  handleError: vi.fn((error, _req, res) => {
    res.statusCode = error?.status || 500;
    res.setHeader('Content-Type', 'application/json');
    res.end(JSON.stringify({ error: error?.message || 'internal_error' }));
  }),
}));

vi.mock('../lib/languageTracks.js', () => ({
  ensureLanguageTrack: vi.fn(async (_uid, input = {}) => ({
    targetLanguage: input.targetLanguage || 'en',
    nativeLanguage: 'es',
    level: 'A1',
  })),
  trackSubdocPath: (uid, language, collection, id) =>
    `users/${uid}/languageTracks/${language}/${collection}/${id}`,
}));

vi.mock('../lib/elevenlabs.js', () => ({
  streamTTS: mocks.streamTTS,
  MissingVoiceIdError: class MissingVoiceIdError extends Error {},
}));

vi.mock('../lib/ratelimit.js', () => ({
  consume: mocks.consume,
  TTS_CHARS_DAILY_LIMIT: 10000,
  RateLimitError: class RateLimitError extends Error {},
}));

const practiceAudioHandler = (await import('../api/practice-audio.js')).default;
const vocabAudioHandler = (await import('../api/vocab-audio.js')).default;
const { publicActivityItem } = await import('../lib/activity-attempts.js');

function audioResponse() {
  return {
    body: new ReadableStream({
      start(controller) {
        controller.enqueue(new TextEncoder().encode('audio'));
        controller.close();
      },
    }),
  };
}

function attemptPath(attemptId) {
  return `users/user-1/languageTracks/en/activityAttempts/${attemptId}`;
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.docs.clear();
  mocks.streamTTS.mockImplementation(async () => audioResponse());
});

describe('attempt-bound activity audio', () => {
  it('publishes structured lesson controls without exposing pair mappings or answer keys', () => {
    const item = publicActivityItem({
      id: 'match-1',
      type: 'match',
      responseType: 'match',
      prompt: 'Match each phrase.',
      sourceText: 'Useful greetings',
      blankText: '_____',
      answer: 'private-answer',
      pairs: [
        { id: 'a', left: 'Hello', right: 'Hola' },
        { id: 'b', left: 'Goodbye', right: 'AdiÃ³s' },
      ],
      orderItems: ['First', 'Second'],
      hintSteps: ['Think about the communicative purpose.', 'Use private-answer now.'],
      masteryRequired: true,
    });

    expect(item).toMatchObject({
      type: 'match',
      responseType: 'match',
      sourceText: 'Useful greetings',
      blankText: '_____',
      pairs: [
        { id: 'a', left: 'Hello' },
        { id: 'b', left: 'Goodbye' },
      ],
      pairOptions: ['AdiÃ³s', 'Hola'],
      orderItems: ['First', 'Second'],
      hintSteps: ['Think about the communicative purpose.'],
      hintCount: 1,
      masteryRequired: true,
    });
    expect(JSON.stringify(item)).not.toContain('private-answer');
    expect(item.pairs.every((pair) => !Object.hasOwn(pair, 'right'))).toBe(true);
  });

  it('keeps Practice listening targets private and records server-issued audio separately from completion', async () => {
    const attemptId = 'practice-listen-1';
    mocks.docs.set(attemptPath(attemptId), {
      attemptId,
      uid: 'user-1',
      language: 'en',
      type: 'practice',
      mode: 'listening_boost',
      status: 'open',
      expiresAt: new Date(Date.now() + 60_000),
      items: [{
        id: 'listen-1',
        responseType: 'listen',
        prompt: 'Listen and type the key phrase.',
        answer: 'coffee',
        sentence: 'Could I have a coffee, please?',
        audioText: 'Could I have a coffee, please?',
        nativeTranslation: '¿Podría tomar un café?',
        publicTargetText: '',
        options: ['coffee', 'tea'],
      }],
      evidence: {},
    });

    const publicItem = publicActivityItem(mocks.docs.get(attemptPath(attemptId)).items[0]);
    expect(JSON.stringify(publicItem)).not.toContain('Could I have a coffee, please?');
    expect(JSON.stringify(publicItem)).not.toContain('coffee');
    expect(JSON.stringify(publicItem)).not.toContain('¿Podría tomar un café?');
    expect(publicItem.options).toEqual([]);
    expect(publicItem.prompt).toBe('Listen and type the key phrase.');
    expect(publicItem.sentence).toBe('');
    expect(publicItem.audioText).toBe('');
    expect(publicItem.targetText).toBe('');
    expect(publicItem.nativeTranslation).toBe('');

    const out = await invoke(practiceAudioHandler, {
      method: 'POST',
      headers: { authorization: 'Bearer test' },
      body: { attemptId, itemId: 'listen-1', language: 'en' },
    });

    expect(out.statusCode).toBe(200);
    expect(mocks.streamTTS).toHaveBeenCalledWith(expect.objectContaining({
      text: 'Could I have a coffee, please?',
      language: 'en',
    }));
    expect(mocks.docs.get(attemptPath(attemptId)).evidence.audioIssuedItems['listen-1'])
      .toEqual(expect.any(Number));
    expect(mocks.docs.get(attemptPath(attemptId)).evidence.audioItems).toEqual({});
  });

  it('rejects oversized private audio without truncating or recording playback evidence', async () => {
    const attemptId = 'practice-listen-too-long';
    const privateText = 'x'.repeat(1201);
    mocks.docs.set(attemptPath(attemptId), {
      attemptId,
      uid: 'user-1',
      language: 'en',
      type: 'practice',
      mode: 'listening_boost',
      status: 'open',
      expiresAt: new Date(Date.now() + 60_000),
      items: [{
        id: 'listen-long',
        responseType: 'listen',
        prompt: 'Listen.',
        answer: 'private',
        audioText: privateText,
      }],
      evidence: {},
    });

    const out = await invoke(practiceAudioHandler, {
      method: 'POST',
      headers: { authorization: 'Bearer test' },
      body: { attemptId, itemId: 'listen-long', language: 'en' },
    });

    expect(out.statusCode).toBe(422);
    expect(out.json).toEqual({ error: 'practice_audio_text_too_long', maxChars: 1200 });
    expect(JSON.stringify(out.json)).not.toContain(privateText);
    expect(mocks.consume).not.toHaveBeenCalled();
    expect(mocks.streamTTS).not.toHaveBeenCalled();
    expect(mocks.docs.get(attemptPath(attemptId)).evidence).toEqual({});
  });

  it('passes the exact private-audio length boundary without losing text', async () => {
    const attemptId = 'practice-listen-boundary';
    const privateText = 'x'.repeat(1200);
    mocks.docs.set(attemptPath(attemptId), {
      attemptId,
      uid: 'user-1',
      language: 'en',
      type: 'lesson',
      mode: 'guided',
      status: 'open',
      expiresAt: new Date(Date.now() + 60_000),
      items: [{
        id: 'listen-boundary',
        responseType: 'listen',
        prompt: 'Listen.',
        answer: 'private',
        audioText: privateText,
      }],
      evidence: {},
    });

    const out = await invoke(practiceAudioHandler, {
      method: 'POST',
      headers: { authorization: 'Bearer test' },
      body: { attemptId, itemId: 'listen-boundary', language: 'en' },
    });

    expect(out.statusCode).toBe(200);
    expect(mocks.streamTTS).toHaveBeenCalledWith(expect.objectContaining({ text: privateText }));
    expect(mocks.consume).toHaveBeenCalledWith(expect.objectContaining({ units: 1200 }));
    expect(mocks.docs.get(attemptPath(attemptId)).evidence.audioIssuedItems['listen-boundary'])
      .toEqual(expect.any(Number));
  });

  it('reuses the private audio route for Course lesson listening checks', async () => {
    const attemptId = 'lesson-listen-1';
    mocks.docs.set(attemptPath(attemptId), {
      attemptId,
      uid: 'user-1',
      language: 'en',
      type: 'lesson',
      sourceId: 'en-a0-greetings-listen',
      mode: 'guided',
      status: 'open',
      expiresAt: new Date(Date.now() + 60_000),
      items: [{
        id: 'listen-check-1',
        responseType: 'listen',
        prompt: 'Listen and choose the greeting.',
        answer: 'Hello',
        audioText: 'Hello, my name is Ana.',
        options: ['Hello', 'Goodbye'],
      }],
      evidence: {},
    });

    const publicItem = publicActivityItem(mocks.docs.get(attemptPath(attemptId)).items[0]);
    expect(publicItem.audioAvailable).toBe(true);
    expect(publicItem.audioText).toBe('');

    const out = await invoke(practiceAudioHandler, {
      method: 'POST',
      headers: { authorization: 'Bearer test' },
      body: { attemptId, itemId: 'listen-check-1', language: 'en' },
    });

    expect(out.statusCode).toBe(200);
    expect(mocks.streamTTS).toHaveBeenCalledWith(expect.objectContaining({
      text: 'Hello, my name is Ana.',
      language: 'en',
    }));
    expect(mocks.docs.get(attemptPath(attemptId)).evidence.audioIssuedItems['listen-check-1'])
      .toEqual(expect.any(Number));
  });

  it('keeps choice, ordering, and dictation inputs while enabling private listening playback', async () => {
    const attemptId = 'lesson-mixed-listening-1';
    const items = [
      {
        id: 'choice-listen',
        type: 'listen',
        responseType: 'choice',
        audioRequired: true,
        audioText: 'Private choice listening script.',
        optionsPublic: true,
        options: ['One', 'Two'],
        answer: 'One',
      },
      {
        id: 'order-listen',
        type: 'sequence',
        responseType: 'order',
        audioRequired: true,
        audioText: 'Private ordering listening script.',
        orderItems: ['First', 'Second'],
        correctOrder: ['First', 'Second'],
      },
      {
        id: 'dictation-listen',
        type: 'dictation',
        responseType: 'short_text',
        audioRequired: true,
        audioText: 'Private dictation phrase.',
        answer: 'Private dictation phrase.',
      },
    ];
    mocks.docs.set(attemptPath(attemptId), {
      attemptId,
      uid: 'user-1',
      language: 'en',
      type: 'lesson',
      sourceId: 'en-a0-listening',
      mode: 'guided',
      status: 'open',
      expiresAt: new Date(Date.now() + 60_000),
      items,
      evidence: {},
    });

    const publicItems = items.map(publicActivityItem);
    expect(publicItems.map((item) => item.responseType)).toEqual(['choice', 'order', 'short_text']);
    expect(publicItems.every((item) => item.audioAvailable && item.audioRequired)).toBe(true);
    expect(JSON.stringify(publicItems)).not.toContain('Private choice listening script.');
    expect(JSON.stringify(publicItems)).not.toContain('Private ordering listening script.');
    expect(JSON.stringify(publicItems)).not.toContain('Private dictation phrase.');
    expect(publicItems[0].options).toEqual(['One', 'Two']);
    expect(publicItems[1].orderItems).toEqual(['First', 'Second']);

    for (const item of items) {
      const out = await invoke(practiceAudioHandler, {
        method: 'POST',
        headers: { authorization: 'Bearer test' },
        body: { attemptId, itemId: item.id, language: 'en' },
      });
      expect(out.statusCode).toBe(200);
    }
    expect(mocks.streamTTS.mock.calls.map(([input]) => input.text)).toEqual([
      'Private choice listening script.',
      'Private ordering listening script.',
      'Private dictation phrase.',
    ]);
  });

  it('streams a private Vocab target and records the receipt without returning text', async () => {
    const attemptId = 'vocab-listen-1';
    mocks.docs.set(attemptPath(attemptId), {
      attemptId,
      uid: 'user-1',
      language: 'en',
      type: 'vocab',
      mode: 'listen',
      sourceId: 'en_private',
      status: 'open',
      expiresAt: new Date(Date.now() + 60_000),
      items: [{
        id: 'listen-card',
        answer: 'secret word',
        audioText: 'secret word',
        options: ['secret word', 'other word'],
      }],
      evidence: {},
    });

    const out = await invoke(vocabAudioHandler, {
      method: 'POST',
      headers: { authorization: 'Bearer test' },
      body: { attemptId, itemId: 'listen-card', language: 'en' },
    });

    expect(out.statusCode).toBe(200);
    expect(mocks.streamTTS).toHaveBeenCalledWith(expect.objectContaining({
      text: 'secret word',
    }));
    expect(mocks.docs.get(attemptPath(attemptId)).evidence.audioItems['listen-card'])
      .toEqual(expect.any(Number));
    expect(String(out.body || '')).not.toContain('secret word');
  });
});
