import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import { createChatOperations } from '../app/lib/chatOperations.js';

const source = readFileSync('app/views/chat.js', 'utf8');
describe('Chat operation ownership', () => {
  it('aborts superseded work and prevents its finally block releasing a new owner', () => {
    const operations = createChatOperations(); const first = operations.begin('history'); const second = operations.begin('history');
    expect(first.signal.aborted).toBe(true); expect(first.current()).toBe(false); first.finish(); expect(second.current()).toBe(true);
    operations.reset(); expect(second.current()).toBe(false); expect(second.signal.aborted).toBe(true);
  });
  it('does not overwrite B with a delayed A history response', async () => {
    const operations = createChatOperations();
    const state = { messages: [], conversationId: null, language: 'en', nativeLanguage: 'es', level: 'A2', mode: 'conversation', prompts: [] };
    const stream = { innerHTML: '', appendChild() {}, querySelector: () => null };
    const pending = new Map(); const shared = {};
    const deps = { operations, state, chatRoot: { querySelector: () => stream }, document: { querySelector: () => stream },
      resetChatWork: () => operations.reset(), t: () => '', skeletonHTML: () => '', conversationUrl: ({ cid }) => cid,
      api: (cid) => new Promise((resolve) => pending.set(cid, resolve)),
      conversationStore: { get: () => shared, set: (value) => Object.assign(shared, value), setMessages: (messages) => { shared.messages = messages; } }, scrollToBottom() {} };
    const body = source.slice(source.indexOf('let _loadConvTimer = null;'), source.indexOf('export async function mount'));
    const load = new Function(...Object.keys(deps), 'let followingLatest;\n' + body + '\nreturn loadConversation;')(...Object.values(deps));
    const a = load('A'); const b = load('B');
    pending.get('B')({ messages: [], conversation: { id: 'B', language: 'en' } }); await b;
    pending.get('A')({ messages: [], conversation: { id: 'A', language: 'en' } }); await a;
    expect(state.conversationId).toBe('B'); expect(shared.conversationId).toBe('B');
  });
  it('stops pending speech before handing it to any audio player after navigation', async () => {
    const operations = createChatOperations();
    let resolve;
    const response = new Promise((done) => { resolve = done; });
    const player = vi.fn(); const cancel = vi.fn(async () => {});
    const deps = { operations, state: { language: 'en', persona: { id: 'sophia' } }, normalizeSpeechText: (text) => text,
      apiBinary: () => response, playAudioStream: player, playAudioStreamWithTimestamps: player, trackEvent() {}, showToast() {}, t: () => '' };
    const body = source.slice(source.indexOf('async function playChatSpeech'), source.indexOf('function quickStartPrompts'));
    const play = new Function(...Object.keys(deps), body + '\nreturn playChatSpeech;')(...Object.values(deps));
    const pending = play('Hello'); operations.reset(); resolve({ body: { cancel } }); await pending;
    expect(cancel).toHaveBeenCalledOnce(); expect(player).not.toHaveBeenCalled();
  });
});
