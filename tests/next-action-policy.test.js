import { describe, expect, it } from 'vitest';

import { chooseNextAction } from '../lib/next-action-policy.js';
import { A0_CONTENT_REVISION } from '../lib/a0-scaffold.js';

const track = { targetLanguage: 'fr', nativeLanguage: 'es', level: 'A2' };

function choose(overrides = {}) {
  return chooseNextAction({
    progress: { dailyXp: 0, dailyGoalXp: 50 },
    vocab: { due: 0 },
    track,
    now: Date.parse('2026-07-11T12:00:00Z'),
    ...overrides,
  });
}

describe('shared next-action policy', () => {
  const firstStructuredLesson = {
    id: 'en-hello-discover', contentId: 'en-hello-discover', chapterId: 'hello',
    contentVersion: '3.3.0', lessonKind: 'discover', unitIndex: 0, lessonIndex: 0,
    title: 'Say hello', estimatedMinutes: 3, curriculum: { topicId: 'hello' },
    learnerCopy: { title: 'Saluda', canDo: 'Puedo decir hola.' },
  };
  it('starts an existing A0 lesson ahead of a generic prompt with both language settings', () => {
    const action = choose({ track: { targetLanguage: 'en', nativeLanguage: 'es', level: 'A0' },
      nextLesson: firstStructuredLesson, prompt: { id: 'daily' } });
    expect(action.kind).toBe('course-lesson');
    expect(action.primary.labelKey).toBe('learn.beginnerStart');
    expect(action.estimatedMinutes).toBe(3);
    expect(action.title).toBe('Saluda');
    const params = new URLSearchParams(action.href.split('?')[1]);
    expect(action.href.startsWith('#lesson?')).toBe(true);
    expect(Object.fromEntries(params)).toMatchObject({ lang: 'en', nativeLanguage: 'es', level: 'A0',
      chapterId: 'hello', lessonId: 'en-hello-discover', contentId: 'en-hello-discover', contentVersion: '3.3.0' });
  });
  it('continues started lessons while retaining repair, review and non-A0 policy', () => {
    const inputs = { track: { targetLanguage: 'en', nativeLanguage: 'es', level: 'A0' },
      nextLesson: { ...firstStructuredLesson, status: 'in_progress' } };
    expect(choose(inputs).primary.labelKey).toBe('learn.continueLesson');
    expect(choose({ ...inputs, vocab: { due: 5 } }).kind).toBe('vocab');
    expect(choose({ ...inputs, correctness: { total30: 8, rate30: 0.3 } }).kind).toBe('correctness');
    expect(choose({ nextLesson: firstStructuredLesson }).kind).toBe('curriculum-topic');
    expect(choose({ ...inputs, nextLesson: { ...firstStructuredLesson, contentVersion: null } }).kind).not.toBe('course-lesson');
    expect(choose({ ...inputs, nextLesson: { ...firstStructuredLesson, status: 'locked' } }).kind).not.toBe('course-lesson');
  });
  it('opens only a current canonical fallback A0 lesson in the existing text tutor', () => {
    const nextLesson = { id: 'a0-greetings-core', contentRevision: A0_CONTENT_REVISION, title: 'Hello',
      estimatedMinutes: 3, unitIndex: 0, lessonIndex: 0 };
    const inputs = { track: { targetLanguage: 'en', nativeLanguage: 'es', level: 'A0' }, nextLesson };
    const action = choose(inputs);
    expect(action.primary.labelKey).toBe('learn.beginnerStart');
    expect(action.href).toMatch(/^#talk\?/);
    expect(Object.fromEntries(new URLSearchParams(action.href.split('?')[1]))).toMatchObject({ mode: 'text', lang: 'en', nativeLanguage: 'es', level: 'A0', lessonId: nextLesson.id });
    expect(action.estimatedMinutes).toBe(3);
    expect(choose({ ...inputs, nextLesson: { ...nextLesson, status: 'in_progress' } }).primary.labelKey).toBe('learn.continueLesson');
    expect(choose({ ...inputs, nextLesson: { ...nextLesson, contentRevision: 'old' } }).kind).not.toBe('course-lesson');
    expect(choose({ ...inputs, nextLesson: { ...nextLesson, id: 'custom' } }).kind).not.toBe('course-lesson');
  });
  const returnConversation = (overrides = {}) => ({
    id: 'saved-public-conversation', originPracticeId: 'fr-cafe-v1', language: 'fr', messageCount: 4,
    createdAt: '2026-07-04T13:00:00Z', updatedAt: '2026-07-04T13:10:00Z', ...overrides,
  });
  it('resumes the exact saved conversation in both modes through D7 ahead of prompts/course', () => {
    const action = choose({ lastConversation: returnConversation(), prompt: { id: 'daily' },
      nextLesson: { id: 'course-next', curriculum: { topicId: 'next-topic' } } });
    expect(action.kind).toBe('public-practice-return');
    for (const [link, mode] of [[action.primary, 'text'], [action.secondary, 'voice']]) {
      const params = new URLSearchParams(link.href.split('?')[1]);
      expect(params.get('mode')).toBe(mode);
      expect(params.get('cid')).toBe('saved-public-conversation');
      expect(params.get('promptId')).toBe('public-fr-cafe-v1');
    }
  });
  it('keeps repair and due review ahead of public exercise return', () => {
    expect(choose({ lastConversation: returnConversation(), vocab: { due: 5 } }).kind).toBe('vocab');
    expect(choose({ lastConversation: returnConversation(), correctness: { total30: 9, rate30: 0.3 } }).kind).toBe('correctness');
  });
  it.each([
    { originPracticeId: 'unknown' }, { language: 'ko' }, { id: '../escape' }, { messageCount: 0 },
    { createdAt: '2026-07-03T12:00:00Z', updatedAt: '2026-07-11T11:00:00Z' },
    { createdAt: '2026-07-12T12:00:00Z' },
  ])('rejects stale, unrelated, or unvalidated return evidence %j', (change) => {
    expect(choose({ lastConversation: returnConversation(change) }).kind).not.toBe('public-practice-return');
  });
  it('uses the documented evidence priority', () => {
    const action = choose({
      correctness: {
        total30: 12,
        rate30: 0.2,
        weakItems: [{ item: 'agreement' }],
        pronunciation: {
          total: 2,
          averageScore: 0.42,
          weakItems: [{ item: 'r' }],
          focusTypes: [{ type: 'sound' }],
        },
      },
      vocab: { due: 18 },
      nextLesson: {
        id: 'lesson-2',
        curriculum: { topicId: 'travel-basics', skillTargets: ['speaking'] },
      },
    });

    expect(action.kind).toBe('pronunciation-repair');
    expect(action.href).toContain('#talk?');
    expect(action.reasonKey).toBe('home.next.pronRepairSub');
  });

  it('chooses correctness repair before due vocabulary', () => {
    const action = choose({
      correctness: { total30: 8, rate30: 0.4, weakItems: [{ item: 'word order' }] },
      vocab: { due: 12 },
    });

    expect(action.kind).toBe('correctness');
    expect(action.reasonVars).toEqual({});
  });

  it('preserves curriculum and learner-native copy in contextual URLs', () => {
    const action = choose({
      nextLesson: {
        id: 'lesson-7',
        title: 'Canonical English title',
        learnerCopy: { title: 'En el mercado', canDo: 'Puedo comprar comida.' },
        curriculum: {
          topicId: 'market-basics',
          topicTitle: 'At the market',
          skillTargets: ['speaking', 'listening'],
        },
      },
    });

    expect(action.kind).toBe('curriculum-topic');
    expect(action.learnerCopy).toEqual({ title: 'En el mercado', canDo: 'Puedo comprar comida.' });
    expect(action.curriculum).toMatchObject({
      topicId: 'market-basics',
      lessonId: 'lesson-7',
      skillTargets: ['speaking', 'listening'],
    });
    expect(action.primary.href).toContain('topicId=market-basics');
    expect(action.primary.href).toContain('lessonId=lesson-7');
    expect(action.secondary.href).toContain('topicId=market-basics');
    expect(action.href).toBe(action.primary.href);
  });

  it('keeps guided prompt identifiers and curriculum context in both modes', () => {
    const action = choose({
      prompt: {
        id: 'prompt-4',
        topic: 'ordering lunch',
        title: 'Order lunch',
        nativeHint: 'Pide un almuerzo.',
        curriculum: { topicId: 'food', lessonId: 'food-2' },
        learnerCopy: { title: 'Pedir el almuerzo', canDo: 'Puedo pedir comida.' },
      },
    });

    expect(action.kind).toBe('prompt');
    for (const href of [action.primary.href, action.secondary.href]) {
      expect(href).toContain('promptId=prompt-4');
      expect(href).toContain('topicId=food');
      expect(href).toContain('lessonId=food-2');
    }
  });

  it('falls through to a recent conversation and then cold start', () => {
    const recent = choose({
      lastConversation: {
        id: 'conversation-9',
        updatedAt: '2026-07-11T10:00:00Z',
        title: 'Coffee chat',
      },
    });
    expect(recent.kind).toBe('continue');
    for (const [link, mode] of [[recent.primary, 'voice'], [recent.secondary, 'text']]) {
      const params = new URLSearchParams(link.href.split('?')[1]);
      expect(params.get('mode')).toBe(mode);
      expect(params.get('cid')).toBe('conversation-9');
    }

    const cold = choose();
    expect(cold.kind).toBe('first-talk');
    expect(cold.href).toBe('#talk?mode=voice');
  });

  it('preserves an encoded conversation identifier in either continuation mode', () => {
    const action = choose({ lastConversation: {
      id: 'conversation:fr+9', updatedAt: '2026-07-11T10:00:00Z',
    } });
    for (const link of [action.primary, action.secondary]) {
      expect(new URLSearchParams(link.href.split('?')[1]).get('cid')).toBe('conversation:fr+9');
    }
  });

  it('keeps the resume card alive for a lapsed week and recalls its title', () => {
    // `choose` pins now to 2026-07-11T12:00:00Z; age the conversation
    // against that clock. A 2-day lapse used to fall through to cold start;
    // now the titled continue card survives the whole 7-day window.
    const daysAgo = (days) => new Date(Date.parse('2026-07-11T12:00:00Z') - days * 24 * 3600 * 1000).toISOString();
    const lapsed = choose({ lastConversation: { id: 'conversation-7', updatedAt: daysAgo(6), title: 'Weekend plans' } });
    expect(lapsed.kind).toBe('continue');
    expect(lapsed.title).toBe('Weekend plans');
    // Beyond the window the card finally retires.
    const stale = choose({ lastConversation: { id: 'conversation-7', updatedAt: daysAgo(8), title: 'Weekend plans' } });
    expect(stale.kind).not.toBe('continue');
  });
});
