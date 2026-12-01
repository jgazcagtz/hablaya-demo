import { describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';

vi.mock('/i18n/index.js', () => ({
  t: () => undefined,
  getLang: () => 'en',
}));

vi.mock('../app/api.js', () => ({ api: vi.fn(), apiBinary: vi.fn() }));
vi.mock('../app/auth.js', () => ({ getIdToken: vi.fn() }));
vi.mock('../app/components/toast.js', () => ({ showToast: vi.fn() }));
vi.mock('../app/lib/audio.js', () => ({
  playAudioStream: vi.fn(),
  playAudioStreamWithTimestamps: vi.fn(),
}));
vi.mock('../app/lib/motion.js', () => ({
  celebrate: vi.fn(),
  floatXP: vi.fn(),
  pageEnter: vi.fn(),
  shake: vi.fn(),
}));
vi.mock('../app/lib/analytics.js', () => ({ trackEvent: vi.fn() }));
vi.mock('../app/lib/errors.js', () => ({ wrapAsync: (fn) => fn }));
vi.mock('../app/lib/supporter.js', () => ({ maybeShowSupportPrompt: vi.fn() }));
vi.mock('../app/lib/personas.js', () => ({ getStoredPersona: vi.fn(() => null) }));
vi.mock('../app/router.js', () => ({ navigate: vi.fn() }));
vi.mock('../app/lib/pitchAnalysis.js', () => ({ scorePronunciationPitch: vi.fn() }));
vi.mock('../app/components/pitchContour.js', () => ({ mountPitchContour: vi.fn() }));

const { __karaokeViewTest } = await import('../app/views/karaoke.js');

describe('Karaoke voice contracts', () => {
  it('preserves the native recorder MIME and sends its supported container type', () => {
    const nativeChunk = new Blob(['voice'], { type: 'audio/mp4;codecs=mp4a.40.2' });
    const blob = __karaokeViewTest.createRecordingBlob({ mimeType: 'audio/webm' }, [nativeChunk]);
    expect(blob.type).toBe('audio/mp4;codecs=mp4a.40.2');
    expect(__karaokeViewTest.recordingMimeForRequest(blob)).toBe('audio/mp4');

    const fallback = __karaokeViewTest.createRecordingBlob(
      { mimeType: 'audio/ogg;codecs=opus' },
      [new Blob(['voice'])],
    );
    expect(fallback.type).toBe('audio/ogg;codecs=opus');
    expect(__karaokeViewTest.recordingMimeForRequest(fallback)).toBe('audio/ogg');
  });

  it('rejects failed audio encoding and exits before submission or celebration', async () => {
    const originalFileReader = globalThis.FileReader;
    class BrokenFileReader {
      readAsDataURL() {
        this.onerror?.(new Error('encoding_failed'));
      }
    }
    globalThis.FileReader = BrokenFileReader;
    try {
      await expect(__karaokeViewTest.blobToBase64(new Blob(['voice']))).rejects.toThrow('encoding_failed');
    } finally {
      if (originalFileReader === undefined) delete globalThis.FileReader;
      else globalThis.FileReader = originalFileReader;
    }

    const source = readFileSync(new URL('../app/views/karaoke.js', import.meta.url), 'utf8');
    const scoreBody = source.slice(
      source.indexOf('async function score(root, blob)'),
      source.indexOf('async function loadAnnotation'),
    );
    const encodingGuard = scoreBody.indexOf('base64 = await blobToBase64(blob);');
    const guardedReturn = scoreBody.indexOf('return;', encodingGuard);
    const submission = scoreBody.indexOf("api('/api/pronunciation'");
    const celebration = scoreBody.indexOf("celebrate({ kind: 'streak'");
    expect(encodingGuard).toBeGreaterThanOrEqual(0);
    expect(scoreBody.slice(encodingGuard, guardedReturn)).toContain('clearScoringAttempt(root);');
    expect(scoreBody.slice(encodingGuard, guardedReturn)).toContain("t('karaoke.scoreError')");
    expect(guardedReturn).toBeLessThan(submission);
    expect(guardedReturn).toBeLessThan(celebration);
  });

  it('locks phrase selection throughout microphone setup, recording, and scoring', () => {
    expect(__karaokeViewTest.phraseSelectionLocked({})).toBe(false);
    expect(__karaokeViewTest.phraseSelectionLocked({ recordingPending: true })).toBe(true);
    expect(__karaokeViewTest.phraseSelectionLocked({ recording: true })).toBe(true);
    expect(__karaokeViewTest.phraseSelectionLocked({ recorder: {} })).toBe(true);
    expect(__karaokeViewTest.phraseSelectionLocked({ recordingAttempt: { itemId: 'phrase-1' } })).toBe(true);
    expect(__karaokeViewTest.phraseSelectionLocked({ scoringAttempt: { itemId: 'phrase-1' } })).toBe(true);
  });

  it('uses the server-recorded score for the visible grade and celebration threshold', () => {
    expect(__karaokeViewTest.serverScoreForDisplay({ effectiveScore: 0.31, score: 0.95, overallScore: 0.95 })).toBe(0.31);
    expect(__karaokeViewTest.serverScoreForDisplay({ score: 0.42, overallScore: 0.9 })).toBe(0.42);
    expect(__karaokeViewTest.serverScoreForDisplay({ overallScore: 2 })).toBe(1);

    const source = readFileSync(new URL('../app/views/karaoke.js', import.meta.url), 'utf8');
    expect(source).toContain('const scorePct = Math.round(serverScoreForDisplay(result) * 100);');
    expect(source).toContain('if (scorePct >= 80)');
    expect(source).not.toMatch(/0\.6\s*\*\s*segmentalScore/);
  });

  it('includes the actual recording MIME in every pronunciation frontend', () => {
    for (const path of ['../app/views/karaoke.js', '../app/views/practice.js', '../app/views/vocab.js']) {
      const source = readFileSync(new URL(path, import.meta.url), 'utf8');
      expect(source).toContain('mime: recordingMimeForRequest(blob)');
      expect(source).not.toContain("new Blob(state.chunks, { type: 'audio/webm' })");
      expect(source).not.toContain("new Blob(session.chunks || [], { type: 'audio/webm' })");
      expect(source).not.toContain("new Blob(_mixed.chunks || [], { type: 'audio/webm' })");
    }
  });
});
