// iOS elementDirect activation contracts (mission 2026-11-29: the hotfix
// 33d19aef5 still left the owner's iPhone mute because activate() demanded a
// settled play() on a 0.5 ms prime clip Safari never resolves).
// Import-based: no VM slices. Fake timers keep the 3 s optimism window fast.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createVoiceAudioOutput } from '../app/lib/voiceAudioOutput.js';

function makeEnv({ elementDirect = true, playBehavior } = {}) {
  let audioInstance = null;
  class Audio extends EventTarget {
    paused = true; muted = false; volume = 1; currentTime = 0; readyState = 0; networkState = 0; error = null;
    constructor(src) { super(); this.src = src; audioInstance = this; }
    setAttribute() {} removeAttribute() {} load() {}
    play() { return playBehavior(this); }
    pause() { this.paused = true; }
  }
  vi.stubGlobal('Audio', Audio);
  vi.stubGlobal('window', {});
  vi.spyOn(URL, 'createObjectURL').mockImplementation(() => 'blob:prime');
  const context = Object.assign(new EventTarget(), { state: 'suspended', resume: () => Promise.resolve() });
  const doc = Object.assign(new EventTarget(), { visibilityState: 'visible' });
  const win = new EventTarget();
  const onBlocked = vi.fn();
  const onRecovered = vi.fn();
  const onActivationResult = vi.fn();
  const owner = createVoiceAudioOutput({
    context, elementDirect, onBlocked, onRecovered, onActivationResult, document: doc, window: win,
  });
  return { owner, audio: () => audioInstance, onBlocked, onRecovered, onActivationResult };
}

describe('elementDirect activation survives iOS promise quirks', () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

  it('resolves true when the element proves playback while play() stays pending forever', async () => {
    const { owner, audio, onBlocked, onActivationResult } = makeEnv({
      playBehavior: () => new Promise(() => {}), // iOS 17 shape: the promise never settles
    });
    const ready = owner.activate();
    await vi.advanceTimersByTimeAsync(1);
    audio().dispatchEvent(new Event('playing'));
    expect(await ready).toBe(true);
    expect(onBlocked).not.toHaveBeenCalled();
    expect(onActivationResult).toHaveBeenCalledWith(expect.objectContaining({ mode: 'elementDirect', play: 'pending' }));
  });

  it('resolves optimistically after 3 s of silence from both play() and the element', async () => {
    const { owner, onBlocked, onActivationResult } = makeEnv({
      playBehavior: () => new Promise(() => {}),
    });
    const ready = owner.activate();
    await vi.advanceTimersByTimeAsync(3000);
    expect(await ready).toBe(true);
    expect(onBlocked).not.toHaveBeenCalled();
    expect(onActivationResult).toHaveBeenCalledWith(expect.objectContaining({ play: 'pending' }));
  });

  it('fails only on NotAllowedError/NotSupportedError or an element error event', async () => {
    const { owner, onBlocked, onActivationResult } = makeEnv({
      playBehavior: () => Promise.reject(new DOMException('gesture required', 'NotAllowedError')),
    });
    expect(await owner.activate()).toBe(false);
    expect(onBlocked).toHaveBeenCalledWith(expect.objectContaining({ reason: 'activation_failed' }));
    expect(onActivationResult).toHaveBeenCalledWith(expect.objectContaining({ play: 'rejected', playError: 'NotAllowedError' }));
  });

  it('an element error event refutes a pending play()', async () => {
    const { owner, audio, onBlocked } = makeEnv({
      playBehavior: () => new Promise(() => {}),
    });
    const ready = owner.activate();
    await vi.advanceTimersByTimeAsync(1);
    audio().dispatchEvent(new Event('error'));
    expect(await ready).toBe(false);
    expect(onBlocked).toHaveBeenCalledWith(expect.objectContaining({ reason: 'activation_failed' }));
  });

  it('non-fatal rejections (AbortError from a load interrupt) stay optimistic', async () => {
    const { owner, onBlocked } = makeEnv({
      playBehavior: () => Promise.reject(new DOMException('interrupted', 'AbortError')),
    });
    expect(await owner.activate()).toBe(true);
    expect(onBlocked).not.toHaveBeenCalled();
  });

  it('routed (desktop) activation is unchanged: 1.5 s of pending play() still fails', async () => {
    const { owner, onBlocked, onActivationResult } = makeEnv({
      elementDirect: false,
      playBehavior: () => new Promise(() => {}),
    });
    const ready = owner.activate();
    await vi.advanceTimersByTimeAsync(1500);
    expect(await ready).toBe(false);
    expect(onBlocked).toHaveBeenCalledWith(expect.objectContaining({ reason: 'activation_failed' }));
    expect(onActivationResult).toHaveBeenCalledWith(expect.objectContaining({ mode: 'routed', play: 'pending' }));
  });

  it('primes with one memoized runtime-generated WAV data URI ≥500 ms', async () => {
    const { owner, audio } = makeEnv({
      playBehavior: (element) => { element.currentTime = 0.1; return Promise.resolve(); },
    });
    expect(await owner.activate()).toBe(true);
    expect(String(audio().src).startsWith('data:audio/wav;base64,')).toBe(true);
    // 600 ms @ 8 kHz 8-bit mono + 44-byte RIFF header ≈ 6.4 KB before base64.
    expect(String(audio().src).length).toBeGreaterThan(4000);
  });
});
