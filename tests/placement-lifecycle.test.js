import { describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { createContext, runInContext } from 'node:vm';

import { createPlacementLifecycleTracker } from '../app/lib/placementLifecycle.js';

describe('placement lifecycle analytics', () => {
  it('measures the server-accepted start through completion without learner content', () => {
    const trackEvent = vi.fn();
    const lifecycle = createPlacementLifecycleTracker({
      trackEvent,
      targetLanguage: 'es',
      surface: 'onboarding',
    });

    expect(lifecycle.reach('writing')).toBe(false);
    lifecycle.start({ total: 12 });
    lifecycle.answer({ itemIndex: 0, skill: 'reading' });
    expect(lifecycle.answer({ itemIndex: 0, skill: 'reading' })).toBe(false);
    expect(lifecycle.answer({ itemIndex: -1, skill: 'reading' })).toBe(false);
    lifecycle.answer({ itemIndex: 1, skill: 'listening', skipped: true });
    expect(lifecycle.reach('writing')).toBe(true);
    expect(lifecycle.reach('writing')).toBe(false);
    expect(lifecycle.reach('learner@example.com')).toBe(false);
    lifecycle.reach('writing_submitted');
    lifecycle.reach('speaking_offered');
    lifecycle.reach('speaking_skipped');
    lifecycle.reach('finalizing');
    expect(lifecycle.complete({ level: 'A2' })).toBe(true);
    expect(lifecycle.abandon('unmount')).toBe(false);

    expect(trackEvent.mock.calls.map(([type]) => type)).toEqual([
      'placement_started',
      'placement_answered',
      'placement_answered',
      'placement_stage_reached',
      'placement_stage_reached',
      'placement_stage_reached',
      'placement_stage_reached',
      'placement_stage_reached',
      'placement_completed',
    ]);
    expect(trackEvent).toHaveBeenCalledWith('placement_started', expect.objectContaining({
      surface: 'onboarding',
      targetLanguage: 'es',
      status: 'questions',
      value: 12,
    }));
    expect(trackEvent).toHaveBeenCalledWith('placement_answered', expect.objectContaining({
      step: 2,
      status: 'skipped',
      skill: 'listening',
    }));
    expect(trackEvent).toHaveBeenLastCalledWith('placement_completed', expect.objectContaining({
      step: 2,
      status: 'completed',
      level: 'A2',
    }));
    expect(JSON.stringify(trackEvent.mock.calls)).not.toMatch(/transcript|writingSample|sessionId/i);
  });

  it('records restart and unmount abandonment once with the last reached stage', () => {
    const trackEvent = vi.fn();
    const lifecycle = createPlacementLifecycleTracker({ trackEvent, targetLanguage: 'de', surface: 'retake' });

    lifecycle.start({ total: 12 });
    lifecycle.answer({ itemIndex: 4, skill: 'reading' });
    lifecycle.reach('writing');
    lifecycle.start({ total: 12 });
    expect(lifecycle.abandon('unmount')).toBe(true);
    expect(lifecycle.abandon('unmount')).toBe(false);

    const abandoned = trackEvent.mock.calls.filter(([type]) => type === 'placement_abandoned');
    expect(abandoned).toEqual([
      ['placement_abandoned', expect.objectContaining({
        surface: 'retake',
        step: 5,
        status: 'writing',
        reason: 'restart',
      })],
      ['placement_abandoned', expect.objectContaining({
        surface: 'retake',
        step: 0,
        status: 'questions',
        reason: 'unmount',
      })],
    ]);
  });

  it('separates an unknown in-flight completion outcome from abandonment', () => {
    const trackEvent = vi.fn();
    const lifecycle = createPlacementLifecycleTracker({
      trackEvent,
      targetLanguage: 'fr',
      surface: 'settings_retake',
    });

    lifecycle.start({ total: 12 });
    lifecycle.reach('finalizing');
    expect(lifecycle.completionUnknown()).toBe(true);
    expect(lifecycle.abandon('unmount')).toBe(false);

    expect(trackEvent).toHaveBeenLastCalledWith('placement_completion_unknown', expect.objectContaining({
      surface: 'settings_retake',
      status: 'completion_unknown',
      reason: 'request_failed_after_unmount',
    }));
  });

  // WS1: stopPlacementSpeech() aborts the in-flight /api/tts fetch when the
  // learner moves on. Those deliberate cancellations (7 events/14d in
  // production, DOMException code 20) are not TTS failures.
  it('treats deliberate speech cancellation as silence, not error_tts', async () => {
    const source = readFileSync('app/views/placement.js', 'utf8');
    const trackEvent = vi.fn();
    const abortError = new DOMException('Aborted', 'AbortError');
    const apiBinary = vi.fn((_url, _body, opts) => new Promise((_resolve, reject) => {
      opts.signal.addEventListener('abort', () => reject(abortError), { once: true });
    }));
    const runtime = createContext({
      AbortController, console, trackEvent, apiBinary,
      playAudioStream: vi.fn(),
      placementSpeechRequest: null, placementSpeakTask: null, placementSpeechCtrl: null,
    });
    // Executes a slice of the repo's own first-party view source.
    runInContext(source.slice(source.indexOf('function stopPlacementSpeech'), source.indexOf('function scheduleSpeak')), runtime);
    const pending = runtime.speak('Hola.', 'es');
    runtime.stopPlacementSpeech();
    await expect(pending).resolves.toBe(false);
    expect(trackEvent).not.toHaveBeenCalled();
  });
});
