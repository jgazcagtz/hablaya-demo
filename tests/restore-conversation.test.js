import { describe, expect, it, vi } from 'vitest';
import { restoreConversation } from '../app/lib/restoreConversation.js';

function harness(overrides = {}) {
  let uid = 'learner-1';
  let current = true;
  let state = { conversationId: 'other', language: 'en', nativeLanguage: 'es', level: 'B1',
    activePrompt: { id: 'unrelated' }, messages: [{ role: 'user', content: 'Unrelated history' }] };
  const data = { cid: 'saved-1', conversation: { id: 'saved-1', language: 'fr', nativeLanguage: 'en',
    level: 'A0', mode: 'conversation', promptId: '', practiceRunId: '' },
    messages: [{ id: 'turn-1:user', role: 'user', content: 'Bonjour', source: 'chat' },
      { id: 'turn-1:assistant', role: 'assistant', content: 'Bonjour !', source: 'voice',
        generatedContent: 'Bonjour ! Unheard extra sentence.', playbackConfirmed: true }] };
  const api = vi.fn(async () => data);
  const updateState = vi.fn(patch => { state = { ...state, ...patch }; });
  return { api, data, updateState, getState: () => state,
    changeUid: value => { uid = value; }, unmount: () => { current = false; },
    deps: { api, currentUid: () => uid, getState: () => state, updateState,
      isCurrent: () => current, ...overrides } };
}

describe('saved conversation Voice continuation', () => {
  it('replaces unrelated memory with exact ordered canonical history and trusted context', async () => {
    const h = harness();
    const result = await restoreConversation({ cid: 'saved-1' }, h.deps);
    expect(h.api).toHaveBeenCalledWith('/api/conversations?cid=saved-1&action=messages', { method: 'GET' });
    expect(h.getState()).toMatchObject({ conversationId: 'saved-1', language: 'fr', nativeLanguage: 'en', level: 'A0', activePrompt: null });
    expect(h.getState().messages).toEqual(h.data.messages);
    expect(h.getState().messages[1].content).toBe('Bonjour !');
    expect(result.context.messages[1].content).not.toContain('Unheard');
  });

  it('retains an already loaded conversation during a mode switch', async () => {
    const h = harness();
    await restoreConversation({ cid: 'saved-1' }, h.deps);
    h.api.mockClear();
    await restoreConversation({ cid: 'saved-1' }, h.deps);
    expect(h.api).not.toHaveBeenCalled();
  });

  it.each(['account-change', 'unmount'])('discards a delayed response after %s', async (change) => {
    const h = harness();
    h.api.mockImplementation(async () => {
      if (change === 'account-change') h.changeUid('learner-2');
      else h.unmount();
      return h.data;
    });
    await expect(restoreConversation({ cid: 'saved-1' }, h.deps)).rejects.toThrow('stale_conversation_restore');
    expect(h.updateState).not.toHaveBeenCalled();
  });

  it.each(['mismatched-id', 'invalid-language', 'empty-history', 'unavailable'])('does not replace history on %s', async (failure) => {
    const h = harness();
    if (failure === 'mismatched-id') h.data.conversation.id = 'other';
    if (failure === 'invalid-language') h.data.conversation.language = 'invalid';
    if (failure === 'empty-history') h.data.messages = [];
    if (failure === 'unavailable') h.api.mockRejectedValue(new Error('unavailable'));
    await expect(restoreConversation({ cid: 'saved-1' }, h.deps)).rejects.toThrow();
    expect(h.updateState).not.toHaveBeenCalled();
  });

  it('restores a matching active exercise and excludes explicitly unconfirmed speech', async () => {
    const h = harness();
    h.data.conversation.promptId = 'greetings-fr-A0';
    h.data.conversation.practiceRunId = 'practice-1';
    h.data.practiceRun = { practiceRunId: 'practice-1', promptId: 'greetings-fr-A0', status: 'active', turnCount: 2 };
    h.data.messages.push({ role: 'assistant', content: 'Not heard', playbackConfirmed: false });
    await restoreConversation({ cid: 'saved-1' }, h.deps);
    expect(h.getState().activePrompt).toMatchObject({ id: 'greetings-fr-A0', practiceRunId: 'practice-1', practiceStatus: 'active' });
    expect(h.getState().messages).toHaveLength(2);
  });
});
