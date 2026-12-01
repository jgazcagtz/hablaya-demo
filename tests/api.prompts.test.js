import { beforeEach, describe, expect, it, vi } from 'vitest';

import { invoke } from './helpers/http.js';

const mocks = vi.hoisted(() => ({
  docs: new Map(),
  collections: new Map(),
}));

function snap(path) {
  if (!mocks.docs.has(path)) return { exists: false, data: () => ({}) };
  return { exists: true, data: () => mocks.docs.get(path) };
}

function collectionSnap(path) {
  const rows = mocks.collections.get(path) || [];
  return {
    docs: rows.map((row) => ({
      id: row.id,
      data: () => row.data,
    })),
  };
}

function query(path) {
  const q = {
    orderBy: vi.fn(() => q),
    limit: vi.fn(() => q),
    get: vi.fn(async () => collectionSnap(path)),
  };
  return q;
}

vi.mock('../lib/auth-node.js', () => ({
  requireUser: vi.fn(async () => ({ uid: 'user-1', email: 'learner@example.com' })),
  corsHeaders: vi.fn(() => ({ 'Access-Control-Allow-Origin': 'https://hablaya.cloud' })),
  jsonResponse: vi.fn((res, status, body, headers = {}) => {
    res.statusCode = status;
    for (const [key, value] of Object.entries(headers)) res.setHeader(key, value);
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.end(JSON.stringify(body));
  }),
  handleError: vi.fn((err, _req, res) => {
    res.statusCode = err?.status || 500;
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.end(JSON.stringify({ error: err?.message || 'internal_error' }));
  }),
}));

vi.mock('../lib/firebase-admin.js', () => ({
  db: vi.fn(() => ({
    doc: vi.fn((path) => ({ get: vi.fn(async () => snap(path)) })),
    collection: vi.fn((path) => query(path)),
  })),
}));

const handler = (await import('../api/prompts.js')).default;

beforeEach(() => {
  mocks.docs.clear();
  mocks.collections.clear();
  mocks.docs.set('users/user-1', {
    activeTargetLanguage: 'pt',
    targetLanguage: 'pt',
    nativeLanguage: 'es',
    cefrLevel: 'B1',
    supporter: { active: true },
  });
  mocks.docs.set('users/user-1/languageTracks/pt', {
    targetLanguage: 'pt',
    nativeLanguage: 'es',
    cefrLevel: 'B1',
    goals: ['travel'],
  });
});

describe('GET /api/prompts', () => {
  it('returns deterministic prompts scoped to the requested language track', async () => {
    mocks.docs.set('users/user-1/languageTracks/pt/progress/summary', {
      skills: { speaking: 1, grammar: 7, vocab: 5 },
    });
    mocks.docs.set('users/user-1/languageTracks/pt/plan/current', {
      units: [{ title: 'Unit 1', lessons: [{ id: 'pt-l1', title: 'Cafe basics', type: 'roleplay' }] }],
    });
    mocks.collections.set('users/user-1/languageTracks/pt/vocab', [
      { id: 'pt_ola', data: { lemma: 'ola', word: 'ola', archived: false } },
    ]);

    const out = await invoke(handler, {
      method: 'GET',
      url: '/api/prompts?language=pt&limit=5',
      headers: { origin: 'https://hablaya.cloud', authorization: 'Bearer test' },
    });

    expect(out.statusCode).toBe(200);
    expect(out.json.track).toMatchObject({ targetLanguage: 'pt', nativeLanguage: 'es', level: 'B1' });
    expect(out.json.nextLesson).toMatchObject({ id: 'pt-l1', title: 'Cafe basics' });
    expect(out.json.prompts).toHaveLength(5);
    expect(out.json.prompts.slice(0, 3).map((prompt) => prompt.category)).toEqual([
      'next_lesson', 'goal', 'roleplay',
    ]);
    const focusPrompt = out.json.prompts.find((prompt) => prompt.id.startsWith('focus-'));
    expect(focusPrompt).toMatchObject({
      category: 'roleplay',
      skill: 'speaking',
      level: 'B1',
      recommendedMode: 'voice',
      voiceMode: 'roleplay_quest',
      titleKey: 'chat.promptCards.focus.title',
      titleVars: { skill: 'speaking' },
      nativeHintKey: 'chat.promptCards.focus.hint',
      nativeHintVars: expect.any(Object),
      displayTextKey: 'chat.promptCards.focus.hint',
      reasonCode: 'chat.promptCards.focus.hint',
      completionRule: { kind: 'accepted_turns', minTurns: 3, requiredSurface: 'any' },
    });
    expect(focusPrompt).not.toHaveProperty('promptText');
    expect(focusPrompt).not.toHaveProperty('starterTurns');
    expect(focusPrompt).not.toHaveProperty('completionGoal');
  });

  it('honors the visible session level and keeps path/goal cards in the first three', async () => {
    mocks.docs.set('users/user-1/languageTracks/pt/plan/current', {
      level: 'A2',
      units: [{ title: 'Unit 1', lessons: [{ id: 'pt-a2', title: 'A2 lesson' }] }],
    });
    const out = await invoke(handler, {
      method: 'GET',
      url: '/api/prompts?language=pt&level=B1&limit=9',
      headers: { origin: 'https://hablaya.cloud', authorization: 'Bearer test' },
    });
    expect(out.statusCode).toBe(200);
    expect(out.json.track).toMatchObject({ level: 'B1', trackLevel: 'B1' });
    expect(out.json.nextLesson).toBeNull();
    expect(out.json.prompts.slice(0, 3).some((prompt) => prompt.category === 'goal')).toBe(true);
  });

  it('returns A0 voice-mode metadata for absolute beginners', async () => {
    mocks.docs.set('users/user-1', {
      activeTargetLanguage: 'es',
      targetLanguage: 'es',
      nativeLanguage: 'en',
      cefrLevel: 'A0',
      supporter: { active: true },
    });
    mocks.docs.set('users/user-1/languageTracks/es', {
      targetLanguage: 'es',
      nativeLanguage: 'en',
      cefrLevel: 'A0',
      goals: [],
    });

    const out = await invoke(handler, {
      method: 'GET',
      url: '/api/prompts?language=es&limit=4',
      headers: { origin: 'https://hablaya.cloud', authorization: 'Bearer test' },
    });

    expect(out.statusCode).toBe(200);
    expect(out.json.track).toMatchObject({ targetLanguage: 'es', nativeLanguage: 'en', level: 'A0' });
    expect(out.json.prompts.map((prompt) => prompt.voiceMode)).toEqual([
      'a0_survival',
      'shadow_sprint',
      'listen_answer',
      'repair_replay',
    ]);
    expect(out.json.prompts[0]).toMatchObject({
      level: 'A0',
      scaffoldLevel: 'native_first',
      displayTextKey: '',
      targetPhrase: 'Hola.',
      teaching: expect.objectContaining({ nativeLanguage: 'en', targetLanguage: 'es', step: 'see' }),
      completionRule: { kind: 'accepted_turns', minTurns: 2, requiredSurface: 'voice' },
      launch: { voice: expect.objectContaining({ voiceMode: 'a0_survival' }) },
    });
    expect(out.json.prompts[0]).not.toHaveProperty('promptText');
  });
});
