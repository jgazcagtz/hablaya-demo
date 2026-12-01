import { describe, expect, it } from 'vitest';

import { publicPlan } from '../lib/public-plan.js';

describe('learner-safe plan projection', () => {
  it('recursively strips answer keys and grading-only fields', () => {
    const stored = {
      level: 'A2',
      units: [{
        title: 'Unit',
        lessons: [{
          id: 'lesson-1',
          title: 'Safe title',
          teacherNotes: 'private',
          exercises: [{
            id: 'ex-1',
            type: 'choice',
            prompt: 'Choose.',
            answer: 'b',
            expectedAnswer: 'b',
            correctIndex: 1,
            rubric: { answer: 'b' },
            options: [
              { text: 'a', correct: false },
              { text: 'b', correct: true },
            ],
          }],
        }],
      }],
    };

    const safe = publicPlan(stored);

    expect(safe.units[0].lessons[0]).toMatchObject({
      id: 'lesson-1',
      title: 'Safe title',
      exercises: [{
        id: 'ex-1',
        type: 'choice',
        prompt: 'Choose.',
        options: [{ text: 'a' }, { text: 'b' }],
      }],
    });
    expect(JSON.stringify(safe)).not.toMatch(
      /answer|correctIndex|teacherNotes|rubric/i,
    );
    expect(stored.units[0].lessons[0].exercises[0].answer).toBe('b');
  });
});
