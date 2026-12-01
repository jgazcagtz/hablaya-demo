import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  chatText: vi.fn(),
}));

vi.mock('../lib/providers.js', () => ({
  chatText: mocks.chatText,
}));

const { extractVocab } = await import('../lib/vocab-extract.js');

beforeEach(() => {
  vi.clearAllMocks();
});

describe('extractVocab', () => {
  it('does not drop short A0 or voice phrases before extraction', async () => {
    mocks.chatText.mockResolvedValue({
      text: JSON.stringify({
        words: [{
          lemma: 'hola',
          partOfSpeech: 'phrase',
          exampleSentence: 'Hola.',
          nativeTranslation: 'hello',
          sourceRole: 'learner',
          sourceTextSnippet: 'Hola',
        }],
      }),
    });

    const words = await extractVocab({
      text: 'Hola',
      assistantText: 'Hola, repite: hola.',
      language: 'es',
      nativeLanguage: 'en',
      level: 'A0',
      source: 'voice',
    });

    expect(mocks.chatText).toHaveBeenCalledTimes(1);
    const request = mocks.chatText.mock.calls[0][0];
    expect(request).toEqual(expect.objectContaining({ task: 'chat_background' }));
    expect(request).not.toHaveProperty('requested');
    expect(request.messages[1].content).toContain('Learner text: Hola');
    expect(request.messages[1].content).toContain('Tutor reply: Hola, repite: hola.');
    expect(words).toHaveLength(1);
    expect(words[0]).toMatchObject({ lemma: 'hola', sourceRole: 'learner' });
  });
});
