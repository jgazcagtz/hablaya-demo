import { describe, expect, it } from 'vitest';

import {
  applyVoiceCorrectionFeedback,
  normalizeVoiceCorrectionLedger,
  sanitizeVoiceFeedback,
  voiceCorrectionPolicy,
} from '../lib/voice-correction-ledger.js';

describe('server-owned Voice correction ledger', () => {
  it('keeps only bounded enum/count fields and discards raw learner content', () => {
    const rows = normalizeVoiceCorrectionLedger([
      {
        errorFamily: 'Word Order',
        recurrenceCount: 999,
        lastFeedbackType: 'Short Contrast',
        uptake: 'repaired',
        transcript: 'raw learner transcript',
        audio: 'base64-audio',
        note: 'free-form note',
      },
      { errorFamily: 'invented', recurrenceCount: 4, raw: 'must disappear' },
    ]);

    expect(rows).toEqual([{
      errorFamily: 'word_order',
      recurrenceCount: 9,
      lastFeedbackType: 'short_contrast',
      uptake: 'repaired',
    }]);
    expect(JSON.stringify(rows)).not.toMatch(/transcript|audio|note|raw learner/i);
  });

  it('increments recurrence, bounds the ledger, and never persists the upgraded phrase', () => {
    let ledger = [{
      errorFamily: 'grammar', recurrenceCount: 1, lastFeedbackType: 'supportive_recast', uptake: 'attempted',
    }];
    ledger = applyVoiceCorrectionFeedback(ledger, {
      errorFamily: 'grammar',
      feedbackType: 'uptake_prompt',
      uptake: 'repaired',
      upgradedPhrase: 'I went home yesterday.',
      transcript: 'I goed home',
    });

    expect(ledger).toEqual([{
      errorFamily: 'grammar',
      recurrenceCount: 2,
      lastFeedbackType: 'uptake_prompt',
      uptake: 'repaired',
    }]);
    expect(ledger[0]).not.toHaveProperty('upgradedPhrase');
    expect(ledger[0]).not.toHaveProperty('transcript');

    for (const family of ['agreement', 'tense', 'word_order', 'vocabulary', 'register', 'pragmatics']) {
      ledger = applyVoiceCorrectionFeedback(ledger, {
        errorFamily: family,
        feedbackType: 'supportive_recast',
        uptake: 'not_observed',
      });
    }
    expect(ledger).toHaveLength(6);
    expect(ledger.map((row) => row.errorFamily)).not.toContain('grammar');
  });

  it('sanitizes the ephemeral structured phrase without accepting arbitrary fields', () => {
    const feedback = sanitizeVoiceFeedback({
      errorFamily: 'LEXICAL-PRECISION',
      feedbackType: 'delayed feedback',
      uptake: 'repeated',
      upgradedPhrase: `  A more precise phrase.\n${'x'.repeat(300)}  `,
      rawAudio: 'secret',
    });

    expect(feedback).toEqual({
      errorFamily: 'lexical_precision',
      feedbackType: 'delayed_feedback',
      uptake: 'repeated',
      upgradedPhrase: expect.any(String),
    });
    expect(feedback.upgradedPhrase.length).toBeLessThanOrEqual(180);
    expect(feedback.upgradedPhrase).not.toContain('\n');
    expect(feedback).not.toHaveProperty('rawAudio');
  });

  it('selects the required CEFR correction cadence without raw session content', () => {
    const prior = [{
      errorFamily: 'register',
      recurrenceCount: 2,
      lastFeedbackType: 'short_contrast',
      uptake: 'repeated',
      transcript: 'do not include',
    }];
    expect(voiceCorrectionPolicy('A0', prior)).toMatch(/at most one high-value correction/i);
    expect(voiceCorrectionPolicy('A2', prior)).toMatch(/supportive recast/i);
    expect(voiceCorrectionPolicy('B1', prior)).toMatch(/one primary recast or short contrast/i);
    expect(voiceCorrectionPolicy('B2', prior)).toMatch(/one brief uptake opportunity/i);
    expect(voiceCorrectionPolicy('C1', prior)).toMatch(/Delay most correction until the task ends/i);
    expect(voiceCorrectionPolicy('C2', prior)).toMatch(/pragmatics, register/i);
    expect(voiceCorrectionPolicy('C2', prior)).not.toContain('do not include');
  });
});

