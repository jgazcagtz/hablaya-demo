import { describe, expect, it } from 'vitest';
import { preferredTalkMode, rememberTalkMode } from '../app/lib/talkMode.js';

function memoryStorage() {
  const records = new Map();
  return { getItem: (key) => records.get(key), setItem: (key, value) => records.set(key, value), records };
}

describe('Talk mode entry preference', () => {
  it('starts Voice, then remembers each signed-in learner independently', () => {
    const storage = memoryStorage();
    expect(preferredTalkMode({}, 'alex', storage)).toBe('voice');
    rememberTalkMode('text', 'alex', storage);
    expect(preferredTalkMode({}, 'alex', storage)).toBe('text');
    expect(preferredTalkMode({}, 'bea', storage)).toBe('voice');
    expect(preferredTalkMode({}, null, storage)).toBe('voice');
  });

  it('honors explicit practice modes without changing learning context', () => {
    const storage = memoryStorage();
    rememberTalkMode('voice', 'alex', storage);
    const params = { mode: 'text', cid: 'session', level: 'A0', lang: 'es', nativeLanguage: 'en', lessonId: 'hello' };
    const before = { ...params };
    expect(preferredTalkMode(params, 'alex', storage)).toBe('text');
    expect(params).toEqual(before);
    expect(preferredTalkMode({}, 'alex', storage)).toBe('voice');
    expect([...storage.records.values()]).toEqual(['voice']);
  });

  it('does not persist anonymous or invalid modes and tolerates denied storage', () => {
    const storage = memoryStorage();
    rememberTalkMode('text', null, storage);
    rememberTalkMode('unknown', 'alex', storage);
    expect(storage.records.size).toBe(0);
    const denied = { getItem() { throw new Error('denied'); }, setItem() { throw new Error('denied'); } };
    expect(preferredTalkMode({}, 'alex', denied)).toBe('voice');
    expect(preferredTalkMode({ mode: 'text' }, 'alex', denied)).toBe('text');
    expect(() => rememberTalkMode('text', 'alex', denied)).not.toThrow();
  });
});
