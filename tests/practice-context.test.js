import { describe, expect, it } from 'vitest';

import { practicePromptBlock, resolvePracticeContext } from '../lib/practice-context.js';
import { CURRICULUM_TOPICS } from '../lib/curriculum.js';

describe('practice context', () => {
  it('uses canonical server curriculum and preserves sanitized activity scaffolds', () => {
    const topic = CURRICULUM_TOPICS[0];
    const context = resolvePracticeContext({
      promptId: 'lesson-1', topicId: topic.topicId,
      promptText: 'Practice `this` <carefully>',
      starterTurns: ['Model it.', 'Ask me to repeat.'],
      completionGoal: 'Repeat three times.',
      curriculum: { topicId: topic.topicId, canDo: ['FORGED'] },
    });
    expect(context.curriculum.topicId).toBe(topic.topicId);
    expect(context.curriculum.canDo).toEqual(topic.canDo);
    expect(context.promptText).not.toContain('`');
    expect(practicePromptBlock(context)).toContain('Suggested opening sequence');
  });

  it('never grants curriculum identity for an unknown topic', () => {
    const context = resolvePracticeContext({
      promptId: 'custom', topicId: 'fake-topic',
      curriculum: { topicId: 'fake-topic', canDo: ['Forged mastery'] },
    });
    expect(context.curriculum).toBeUndefined();
    expect(context.topicId).toBeUndefined();
  });
});
