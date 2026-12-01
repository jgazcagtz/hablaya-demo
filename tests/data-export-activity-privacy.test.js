import { describe, expect, it } from 'vitest';

import {
  activityAttemptExportProjection,
  publicActivityItem,
} from '../lib/activity-attempts.js';

describe('activity-attempt privacy export projection', () => {
  it('reuses the public item boundary without exporting mappings, keys, hidden targets, or revealing hints', () => {
    const matchItem = {
      id: 'match-1',
      type: 'match',
      responseType: 'match',
      promptKey: 'missions.step.match',
      prompt: 'Match each greeting.',
      answer: 'private authored answer',
      acceptedAnswers: ['private authored answer', 'private alias'],
      correctAnswer: 'private correct answer',
      privateAnswer: 'private alternate answer',
      solution: 'private solution',
      rubric: { expected: 'private rubric answer' },
      answerKey: { nested: { correct: 'private nested key' } },
      nestedMapping: { hello: { target: 'private nested mapping' } },
      pairs: [
        { id: 'hello', left: 'Hello', right: 'Hola' },
        { id: 'bye', left: 'Goodbye', right: 'Adios' },
      ],
      orderItems: ['first private step', 'second private step'],
      hintSteps: [
        'Use the greeting context.',
        'The accepted answer is private alias.',
        'private authored answer',
      ],
    };
    const listeningItem = {
      id: 'listen-1',
      responseType: 'listen',
      prompt: 'Type private listening target exactly.',
      sentence: 'private listening target',
      audioText: 'private audio target',
      targetText: 'private target text',
      publicTargetText: 'private public-target decoy',
      nativeTranslation: 'private native translation',
      sourceText: 'private source text',
      answer: 'private listening target',
    };
    const exported = activityAttemptExportProjection({ items: [matchItem, listeningItem] });

    const { orderItems: _authoredOrder, ...canonicalMatch } = publicActivityItem(matchItem);
    expect(exported.items[0]).toEqual({ ...canonicalMatch, promptKey: 'missions.step.match' });
    expect(exported.items[0].pairs).toEqual([
      { id: 'hello', left: 'Hello' },
      { id: 'bye', left: 'Goodbye' },
    ]);
    expect(exported.items[0].pairOptions).toEqual(expect.arrayContaining(['Hola', 'Adios']));
    expect(exported.items[0].pairs.every((pair) => !Object.hasOwn(pair, 'right'))).toBe(true);
    expect(exported.items[0].hintSteps).toEqual(['Use the greeting context.']);
    expect(exported.items[0]).not.toHaveProperty('orderItems');

    expect(exported.items[1]).toMatchObject({
      prompt: '',
      sentence: '',
      audioText: '',
      targetText: '',
      publicTargetText: '',
      nativeTranslation: '',
      sourceText: '',
    });
    const serialized = JSON.stringify(exported);
    for (const secret of [
      'private authored answer',
      'private alias',
      'private correct answer',
      'private alternate answer',
      'private solution',
      'private rubric answer',
      'private nested key',
      'private nested mapping',
      'first private step',
      'second private step',
      'private listening target',
      'private audio target',
      'private target text',
      'private public-target decoy',
      'private native translation',
      'private source text',
    ]) expect(serialized).not.toContain(secret);

    const malformed = activityAttemptExportProjection({
      items: { first: { answer: 'private object-shaped answer key' } },
      evidence: { playCount: 1 },
    });
    expect(malformed.items).toEqual([]);
    expect(malformed.evidence).toEqual({ playCount: 1 });
    expect(JSON.stringify(malformed)).not.toContain('private object-shaped answer key');
  });

  it('preserves learner-owned answers, progress, evidence, and explicitly public speaking targets', () => {
    const answers = { 'speak-1': { response: 'learner response', correct: false } };
    const evidence = {
      playCount: 2,
      recordCount: 1,
      pronunciationItems: { 'speak-1': { score: 0.82 } },
    };
    const responseHistory = [{ itemId: 'speak-1', responseDigest: 'learner-digest', correct: false }];
    const exported = activityAttemptExportProjection({
      status: 'submitted',
      score: 82,
      answers,
      evidence,
      responseHistory,
      items: [{
        id: 'speak-1',
        responseType: 'pronunciation',
        answer: 'private grading answer',
        targetText: 'private raw target',
        publicTargetText: 'Hola, mucho gusto.',
      }],
    });

    expect(exported).toMatchObject({
      status: 'submitted',
      score: 82,
      answers,
      evidence,
      responseHistory,
      serverAuthoredAnswerKeysRedacted: true,
    });
    expect(exported.items[0]).toMatchObject({
      sentence: 'Hola, mucho gusto.',
      audioText: 'Hola, mucho gusto.',
      targetText: 'Hola, mucho gusto.',
      publicTargetText: 'Hola, mucho gusto.',
    });
    expect(JSON.stringify(exported)).not.toContain('private grading answer');
    expect(JSON.stringify(exported)).not.toContain('private raw target');
  });

  it('allowlists Story choices and attempt history without exporting answer keys or future private fields', () => {
    const source = {
      type: 'story',
      answers: {
        '0': {
          correct: true,
          firstTryCorrect: false,
          choiceIndex: 2,
          correctIndex: 1,
          answeredAtMs: 200,
          futureServerField: 'private future grading data',
          attempts: [
            {
              requestId: 'request-1',
              correct: false,
              choiceIndex: 0,
              correctIndex: 1,
              answeredAtMs: 100,
              answerKey: 'private nested answer key',
            },
            {
              requestId: 'request-2',
              correct: true,
              choiceIndex: 2,
              answeredAtMs: 200,
              rubric: { expected: 'private nested rubric' },
            },
          ],
        },
        malformed: 'private malformed answer',
      },
    };

    const exported = activityAttemptExportProjection(source);

    expect(exported.answers).toEqual({
      '0': {
        correct: true,
        firstTryCorrect: false,
        choiceIndex: 2,
        answeredAtMs: 200,
        attempts: [
          { requestId: 'request-1', correct: false, choiceIndex: 0, answeredAtMs: 100 },
          { requestId: 'request-2', correct: true, choiceIndex: 2, answeredAtMs: 200 },
        ],
      },
    });
    expect(JSON.stringify(exported)).not.toMatch(/correctIndex|futureServerField|answerKey|rubric/);
    expect(JSON.stringify(exported)).not.toContain('private');
    expect(source.answers['0'].correctIndex).toBe(1);
  });
});
