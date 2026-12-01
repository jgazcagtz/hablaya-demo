import { afterEach, describe, expect, it, vi } from 'vitest';

import { attachVad } from '../app/lib/speech.js';

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('speech VAD audio activation', () => {
  it('reuses the unlocked Voice AudioContext, samples on a hide-safe timer, and leaves ownership with Voice', () => {
    const source = { connect: vi.fn(), disconnect: vi.fn() };
    const analyser = {
      fftSize: 0,
      getByteTimeDomainData: vi.fn(),
    };
    const sharedContext = {
      state: 'running',
      createMediaStreamSource: vi.fn(() => source),
      createAnalyser: vi.fn(() => analyser),
      close: vi.fn(),
    };
    const AudioContext = vi.fn(() => { throw new Error('must_not_construct'); });
    // The VAD must not depend on requestAnimationFrame: rAF pauses when the
    // page hides (phones lock mid-session). It samples on a 60 ms timer.
    const setTimeoutFn = vi.fn(() => 17);
    const clearTimeoutFn = vi.fn();
    vi.stubGlobal('window', { AudioContext });
    vi.stubGlobal('setTimeout', setTimeoutFn);
    vi.stubGlobal('clearTimeout', clearTimeoutFn);

    const vad = attachVad({}, { audioContext: sharedContext });
    expect(vad).toBeTruthy();
    expect(AudioContext).not.toHaveBeenCalled();
    expect(sharedContext.createMediaStreamSource).toHaveBeenCalledTimes(1);
    expect(setTimeoutFn).toHaveBeenCalledWith(expect.any(Function), 60);

    vad.stop();
    expect(source.disconnect).toHaveBeenCalledTimes(1);
    expect(clearTimeoutFn).toHaveBeenCalledWith(17);
    expect(sharedContext.close).not.toHaveBeenCalled();
  });

  it('fails closed when the supplied Voice AudioContext is not running', () => {
    vi.stubGlobal('window', { AudioContext: vi.fn() });
    expect(attachVad({}, { audioContext: { state: 'suspended' } })).toBeNull();
  });
});
