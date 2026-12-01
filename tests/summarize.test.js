import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  chatText: vi.fn(),
}));

vi.mock('../lib/providers.js', () => ({
  chatText: mocks.chatText,
}));

const { summarizeEarlier } = await import('../lib/summarize.js');

beforeEach(() => {
  vi.clearAllMocks();
  mocks.chatText.mockResolvedValue({
    provider: 'deepseek',
    model: 'deepseek-v4-flash',
    text: 'Updated learner recap.',
  });
});

describe('summarizeEarlier', () => {
  it('extends a recap with only the newly omitted turn range on the background task', async () => {
    const messages = Array.from({ length: 30 }, (_, index) => ({
      role: index % 2 === 0 ? 'user' : 'assistant',
      content: `[T${String(index).padStart(2, '0')}]`,
    }));

    const result = await summarizeEarlier({
      messages,
      recentN: 20,
      previousSummary: 'Existing recap.',
      nativeLanguage: 'es',
      fromTurn: 8,
      targetUpToTurn: 10,
    });

    expect(result).toMatchObject({
      summary: 'Updated learner recap.',
      summaryUpToTurn: 10,
      provider: 'deepseek',
    });
    expect(mocks.chatText).toHaveBeenCalledTimes(1);
    const request = mocks.chatText.mock.calls[0][0];
    expect(request).toEqual(expect.objectContaining({
      task: 'chat_background',
      maxTokens: 320,
    }));
    expect(request).not.toHaveProperty('requested');
    const prompt = request.messages[1].content;
    expect(prompt).toContain('Existing recap.');
    expect(prompt).toContain('[T08]');
    expect(prompt).toContain('[T09]');
    expect(prompt).not.toContain('[T07]');
    expect(prompt).not.toContain('[T10]');
  });

  it('maps absolute turn boundaries onto a posted rolling window', async () => {
    const messages = Array.from({ length: 21 }, (_, index) => ({
      role: index % 2 === 0 ? 'user' : 'assistant',
      content: `[GLOBAL-${20 + index}]`,
    }));

    const result = await summarizeEarlier({
      messages,
      recentN: 20,
      nativeLanguage: 'en',
      baseTurn: 20,
      fromTurn: 20,
      targetUpToTurn: 21,
    });

    expect(result?.summaryUpToTurn).toBe(21);
    const prompt = mocks.chatText.mock.calls[0][0].messages[1].content;
    expect(prompt).toContain('[GLOBAL-20]');
    expect(prompt).not.toContain('[GLOBAL-21]');
  });

  it('does not call a provider when there is no newly omitted range', async () => {
    const result = await summarizeEarlier({
      messages: [{ role: 'user', content: 'Only recent context.' }],
      fromTurn: 4,
      targetUpToTurn: 4,
      baseTurn: 4,
    });

    expect(result).toBeNull();
    expect(mocks.chatText).not.toHaveBeenCalled();
  });
});
