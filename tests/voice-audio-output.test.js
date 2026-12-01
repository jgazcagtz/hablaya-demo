import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { playAudioStream, playAudioStreamWithTimestamps } from '../app/lib/audio.js';
import { createVoiceAudioOutput } from '../app/lib/voiceAudioOutput.js';
import { readFileSync } from 'node:fs';
import { createContext, runInContext } from 'node:vm';
import { beginnerTeaching } from '../lib/beginner-teaching.js';

let instances;
let blocked;
let gesture;
let calls;
let outputs;
beforeEach(() => {
  vi.useFakeTimers();
  instances = []; calls = []; outputs = []; blocked = false; gesture = false;
  class Audio extends EventTarget {
    paused = true; muted = false; volume = 1; currentTime = 0;
    constructor(src) { super(); this.src = src; instances.push(this); }
    setAttribute() {}
    removeAttribute() {}
    load() {}
    play() {
      calls.push({ audio: this, src: this.src, muted: this.muted, gesture });
      if (blocked && !gesture) return Promise.reject(new DOMException('Gesture required', 'NotAllowedError'));
      this.paused = false;
      this.onplay?.(); this.onplaying?.();
      this.dispatchEvent(new Event('playing'));
      return Promise.resolve();
    }
    pause() { this.paused = true; }
  }
  vi.stubGlobal('Audio', Audio);
  vi.stubGlobal('window', {});
  vi.stubGlobal('requestAnimationFrame', (fn) => setTimeout(fn, 16));
  vi.stubGlobal('cancelAnimationFrame', clearTimeout);
  vi.spyOn(URL, 'createObjectURL').mockImplementation(() => `blob:test-${calls.length}`);
  vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});
});
afterEach(() => { outputs.forEach((owner) => owner.dispose()); vi.useRealTimers(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

function setup({ elementDirect } = {}) {
  const context = Object.assign(new EventTarget(), { state: 'suspended', resume: vi.fn(function () { calls.push({ resume: true, gesture }); this.state = 'running'; return Promise.resolve(); }) });
  const doc = Object.assign(new EventTarget(), { visibilityState: 'visible' });
  const win = new EventTarget();
  const onBlocked = vi.fn(); const onRecovered = vi.fn();
  const owner = createVoiceAudioOutput({ context, elementDirect, onBlocked, onRecovered, document: doc, window: win });
  outputs.push(owner);
  return { owner, context, doc, win, onBlocked, onRecovered };
}
async function activate(owner) { gesture = true; const ready = owner.activate(); gesture = false; return ready; }
async function prepare(owner, callbacks = {}, timestamps = false) {
  const response = timestamps
    ? new Response(JSON.stringify({ audio_base64: 'AQID', alignment: { characters: ['h', 'i'], character_start_times_seconds: [0, 0.1] } }) + '\n')
    : new Response(new Uint8Array([1, 2, 3]));
  return (timestamps ? playAudioStreamWithTimestamps : playAudioStream)(response, owner.callbacks(callbacks));
}

describe('Voice gesture-owned output', () => {
  it('keeps the trusted current exercise model and hides recall before an explicit reveal', () => {
    const source = readFileSync('app/views/voice2.js', 'utf8');
    const state = { level: 'A0', language: 'en', nativeLanguage: 'es', courseContext: { lessonId: 'a0-greetings-core' },
      lessonAttempt: { exerciseProgress: [{ id: 'copy', complete: true }], exercises: [
        { id: 'copy', responseType: 'short_text', publicTargetText: 'Hello.' },
        { id: 'use', scaffoldStage: 'use', responseType: 'short_text', publicTargetText: 'Goodbye.', nativeTranslation: 'Adiós.', nativeInstruction: 'Cambia una palabra.' },
        { id: 'recall', scaffoldStage: 'recall', responseType: 'short_text', publicTargetText: 'Hello.', nativeTranslation: 'Hola.', initiallyHideModel: true },
      ] } };
    const runtime = createContext({ state, beginnerTeaching, Set });
    runInContext(source.slice(source.indexOf('function voiceBeginnerTeaching'), source.indexOf('function renderVoicePrompt')), runtime);
    expect(runtime.voiceBeginnerTeaching()).toMatchObject({ step: 'use', currentPhrase: { target: 'Goodbye.', meaning: 'Adiós.' }, instruction: 'Cambia una palabra.', initiallyHideModel: false });
    state.lessonAttempt.exerciseProgress.push({ id: 'use', complete: true });
    expect(runtime.voiceBeginnerTeaching()).toMatchObject({ step: 'recall', currentPhrase: { target: 'Hello.' }, initiallyHideModel: true });
  });
  it('retains a failed written reply outside heard history and clears it only when the entire reply played', () => {
    const source = readFileSync('app/views/voice2.js', 'utf8');
    let shared = { conversationId: 'conversation-1', messages: [] };
    const note = { hidden: true };
    const captions = { setState: vi.fn(), append: vi.fn() };
    const runtime = createContext({
      state: { activeLanguageSegmentId: 'en-segment' }, _dockRoot: { querySelector: () => note }, captions,
      normalizeVisibleText: (text) => text.trim(), normalizeTtsChunkForDuplicate: (text) => text.trim().toLowerCase(),
      conversationStore: { get: () => shared, set: (patch) => { shared = { ...shared, ...patch }; } }, setStatus: vi.fn(), t: () => '',
    });
    runInContext(source.slice(source.indexOf('function preserveUnheardVoiceText'), source.indexOf('function ensureVoiceAudioOutput')), runtime);
    const turn = { conversationId: 'conversation-1', turnId: 'turn-1', language: 'en', nativeLanguage: 'es', languageSegmentId: 'en-segment' };
    runtime.preserveUnheardVoiceText(turn, 'Hello. My name is Ana.', 'Hello.');
    expect(shared.messages).toEqual([]);
    expect(shared.pendingVoiceDisplay).toMatchObject({ content: 'Hello. My name is Ana.', playbackState: 'interrupted', turnId: 'turn-1' });
    expect(captions.setState).toHaveBeenCalledWith('idle');
    expect(note.hidden).toBe(false);
    expect(runtime.reconcileUnheardVoiceText(turn, 'Hello.')).toBe(false);
    expect(shared.pendingVoiceDisplay).toBeTruthy();
    expect(runtime.reconcileUnheardVoiceText(turn, 'Hello. My name is Ana.')).toBe(true);
    expect(shared.pendingVoiceDisplay).toBe(null);
    expect(note.hidden).toBe(true);
    shared = { conversationId: 'conversation-2', messages: [] };
    runtime.preserveUnheardVoiceText(turn, 'Old late result');
    expect(shared.pendingVoiceDisplay).toBeUndefined();
  });
  it('reconnects one MediaElementSource across consecutive chunks and fails open before claiming suspended output', () => {
    const source = readFileSync('app/views/voice2.js', 'utf8');
    const outputNode = { connect: vi.fn(), disconnect: vi.fn() };
    const context = { state: 'running', destination: {}, createAnalyser: () => ({ connect: vi.fn(), disconnect: vi.fn() }), createMediaElementSource: vi.fn(() => outputNode) };
    const runtime = createContext({ state: { audioContext: context }, stage: { setAnalyser: vi.fn() }, console, WeakMap });
    runInContext(source.slice(source.indexOf('function releaseRemoteAnalyserBinding'), source.indexOf('function attachInputAnalyser')), runtime);
    const audio = {};
    expect(runtime.attachAnalyserToAudioElement(audio)).toBe(true);
    runtime.releaseRemoteAnalyserBinding();
    expect(runtime.attachAnalyserToAudioElement(audio)).toBe(true);
    expect(context.createMediaElementSource).toHaveBeenCalledOnce();
    context.state = 'interrupted';
    expect(runtime.attachAnalyserToAudioElement({})).toBe(false);
    expect(context.createMediaElementSource).toHaveBeenCalledOnce();
  });
  it('Repeat reports a playback failure and releases turn/capture ownership', async () => {
    const { owner } = setup(); await activate(owner);
    const source = readFileSync('app/views/voice2.js', 'utf8');
    const state = { connected: true, audioOutput: owner, language: 'en', persona: { id: 'sophia' } };
    const reportTtsError = vi.fn(); const startVoiceCapture = vi.fn();
    const runtime = createContext({
      state, AbortController, setTimeout, clearTimeout, conversationStore: { get: () => ({ messages: [{ role: 'assistant', content: 'Hello.' }] }) },
      canInterruptTutor: () => false, stopVoiceCapture: vi.fn(), setVisualState: vi.fn(),
      apiBinary: vi.fn(async () => new Response(new Uint8Array([1, 2, 3]))),
      normalizeSpeechText: (text) => text, interactionPolicy: () => ({ speechSpeed: 0.75 }),
      playAudioStream, voiceAudioCallbacks: (callbacks) => owner.callbacks(callbacks),
      bindActiveAudio: (_audio, stop) => { state.stop = stop; },
      stopActiveAudio: () => state.stop?.(), reportTtsError, startVoiceCapture,
    });
    runInContext(source.slice(source.indexOf('async function replayVoicePhrase'), source.indexOf('function chooseRecorderMimeType')), runtime);
    owner.audio.play = () => Promise.reject(new DOMException('Cannot decode', 'NotSupportedError'));
    await runtime.replayVoicePhrase();
    expect(reportTtsError).toHaveBeenCalledWith(expect.objectContaining({ name: 'NotSupportedError' }), 'repeat');
    expect(startVoiceCapture).toHaveBeenCalledOnce();
    expect(state.voiceBusy).toBe(false);
    expect(state.turnController).toBe(null);
  });

  it('Repeat recovers the retained phrase without another TTS request or duplicate capture', async () => {
    const { owner } = setup(); await activate(owner);
    const source = readFileSync('app/views/voice2.js', 'utf8');
    const state = { connected: true, audioOutput: owner, language: 'es', persona: { id: 'sophia' } };
    const apiBinary = vi.fn(async () => new Response(new Uint8Array([1, 2, 3])));
    const startVoiceCapture = vi.fn();
    const runtime = createContext({
      state, AbortController, setTimeout, clearTimeout, _dockRoot: {}, conversationStore: { get: () => ({ messages: [{ role: 'assistant', content: 'Hola.' }] }) },
      canInterruptTutor: () => false, stopVoiceCapture: vi.fn(), setVisualState: vi.fn(), apiBinary,
      normalizeSpeechText: (text) => text, interactionPolicy: () => ({ speechSpeed: 0.75 }),
      playAudioStream, voiceAudioCallbacks: (callbacks) => owner.callbacks(callbacks),
      bindActiveAudio: (_audio, stop) => { state.stop = stop; },
      stopActiveAudio: () => state.stop?.(), reportTtsError: vi.fn(), startVoiceCapture,
      resumeVoiceAudio: () => activate(owner),
    });
    runInContext(source.slice(source.indexOf('async function replayVoicePhrase'), source.indexOf('function chooseRecorderMimeType')), runtime);
    blocked = true;
    const pending = runtime.replayVoicePhrase();
    await vi.advanceTimersByTimeAsync(0);
    expect(owner.retained).toBe(true);
    expect(owner.needsGesture).toBe(true);
    state.audioRecoveryRequired = true;
    await runtime.replayVoicePhrase();
    expect(apiBinary).toHaveBeenCalledOnce();
    owner.audio.currentTime = 0.3;
    await vi.advanceTimersByTimeAsync(100);
    owner.audio.onended();
    await pending;
    expect(startVoiceCapture).toHaveBeenCalledOnce();
    expect(state.voiceBusy).toBe(false);
  });
  it('activates both actual media and the shared context synchronously in the gesture, then reuses one element', async () => {
    const { owner } = setup();
    expect(await activate(owner)).toBe(true);
    expect(calls.filter((call) => call.resume || call.src?.startsWith('data:')).every((call) => call.gesture)).toBe(true);
    const first = await prepare(owner);
    first.audio.currentTime = 0.2;
    await vi.advanceTimersByTimeAsync(100);
    first.audio.onended();
    const second = await prepare(owner);
    expect(second.audio).toBe(first.audio);
    expect(instances).toHaveLength(1);
    second.stop();
  });

  it('elementDirect: activation succeeds on a context iOS refuses to resume, and a suspended context never blocks output', async () => {
    const { owner, context, onBlocked, onRecovered } = setup({ elementDirect: true });
    // iOS failure shape: resume is called but the context never leaves suspended.
    context.resume = vi.fn(function () { calls.push({ resume: true, gesture }); return Promise.resolve(); });
    expect(await activate(owner)).toBe(true);
    expect(context.state).toBe('suspended');
    expect(onBlocked).not.toHaveBeenCalled();

    const onFirstAudible = vi.fn(); const onEnd = vi.fn(); const onError = vi.fn();
    const result = await prepare(owner, { onFirstAudible, onEnd, onError });
    result.audio.currentTime = 0.2;
    await vi.advanceTimersByTimeAsync(200);
    expect(onFirstAudible).toHaveBeenCalledTimes(1);
    context.dispatchEvent(new Event('statechange')); // suspended context must not park output
    result.audio.currentTime = 0.4;
    await vi.advanceTimersByTimeAsync(200);
    expect(onBlocked).not.toHaveBeenCalled();
    result.audio.onended();
    expect(onEnd).toHaveBeenCalledTimes(1);
    expect(onError).not.toHaveBeenCalled();
    expect(owner.needsGesture).toBe(false);
  });

  it('elementDirect: a context that stays suspended can still strand autoplay-blocked output for a later tap', async () => {
    const { owner, context, onBlocked } = setup({ elementDirect: true });
    context.resume = vi.fn(() => Promise.resolve()); // never resumes, like iOS under interruptions
    blocked = true; // no gesture on first play attempt
    const onFirstAudible = vi.fn(); const onError = vi.fn();
    const result = await prepare(owner, { onFirstAudible, onError });
    await vi.advanceTimersByTimeAsync(0);
    expect(onBlocked).toHaveBeenCalledWith(expect.objectContaining({ reason: 'autoplay_blocked', retained: true }));
    expect(onFirstAudible).not.toHaveBeenCalled();
    blocked = false;
    expect(await activate(owner)).toBe(true); // tap in the gesture: element play wins even suspended
    result.audio.currentTime = 0.3;
    await vi.advanceTimersByTimeAsync(200);
    expect(onFirstAudible).toHaveBeenCalledTimes(1);
  });

  it.each([false, true])('retains blocked %s timestamp playback and retries its same prepared source without muted autoplay or new synthesis', async (timestamps) => {
    const { owner, onBlocked } = setup();
    await activate(owner);
    blocked = true;
    const onFirstAudible = vi.fn(); const onError = vi.fn(); const onEnd = vi.fn();
    const result = await prepare(owner, { onFirstAudible, onError, onEnd }, timestamps);
    await vi.advanceTimersByTimeAsync(0);
    const preparedUrl = result.audio.src;
    expect(owner.needsGesture).toBe(true);
    expect(onBlocked).toHaveBeenCalledWith(expect.objectContaining({ reason: 'autoplay_blocked', retained: true }));
    expect(onFirstAudible).not.toHaveBeenCalled();
    expect(onError).not.toHaveBeenCalled();
    expect(calls.filter((call) => call.src).every((call) => !call.muted)).toBe(true);
    expect(await activate(owner)).toBe(true);
    expect(result.audio.src).toBe(preparedUrl);
    expect(onFirstAudible).not.toHaveBeenCalled();
    result.audio.currentTime = 0.3;
    await vi.advanceTimersByTimeAsync(100);
    expect(onFirstAudible).toHaveBeenCalledTimes(1);
    result.audio.onended();
    expect(onEnd).toHaveBeenCalledTimes(1);
    expect(instances).toHaveLength(1);
  });

  it('never calls first-audible for playing events with a stalled clock, including muted/unmuted events', async () => {
    const { owner, onBlocked } = setup(); await activate(owner);
    const onFirstAudible = vi.fn(); const onEnd = vi.fn();
    const result = await prepare(owner, { onFirstAudible, onEnd });
    result.audio.muted = true; result.audio.onplaying(); result.audio.muted = false;
    await vi.advanceTimersByTimeAsync(3500);
    expect(onFirstAudible).not.toHaveBeenCalled();
    expect(onEnd).not.toHaveBeenCalled();
    expect(onBlocked).toHaveBeenCalledWith(expect.objectContaining({ reason: 'output_stalled' }));
    expect(result.audio.paused).toBe(true);
  });

  it('detects a running but frozen Web Audio graph instead of confirming the advancing media clock alone', async () => {
    const { owner, context, onBlocked } = setup(); await activate(owner);
    context.currentTime = 0;
    owner.setContextRouting(true);
    const onFirstAudible = vi.fn();
    const result = await prepare(owner, { onFirstAudible });
    for (let index = 1; index <= 35; index += 1) {
      result.audio.currentTime = index / 10;
      await vi.advanceTimersByTimeAsync(100);
    }
    expect(onFirstAudible).not.toHaveBeenCalled();
    expect(onBlocked).toHaveBeenCalledWith(expect.objectContaining({ reason: 'output_stalled' }));
    expect(owner.needsGesture).toBe(true);
  });

  it('pauses context interruption after output starts and completes only after an explicit resume', async () => {
    const { owner, context } = setup(); await activate(owner);
    const onEnd = vi.fn(); const onPlaybackBlocked = vi.fn(); const onPlaybackResumed = vi.fn(); const onStart = vi.fn(); const onFirstAudible = vi.fn();
    const result = await prepare(owner, { onEnd, onPlaybackBlocked, onPlaybackResumed, onStart, onFirstAudible });
    result.audio.currentTime = 0.2; await vi.advanceTimersByTimeAsync(100);
    context.state = 'interrupted'; context.dispatchEvent(new Event('statechange'));
    expect(owner.needsGesture).toBe(true);
    expect(result.audio.paused).toBe(true);
    expect(onPlaybackBlocked).toHaveBeenCalledOnce();
    expect(onEnd).not.toHaveBeenCalled();
    expect(await activate(owner)).toBe(true);
    expect(onPlaybackResumed).toHaveBeenCalledOnce();
    result.audio.currentTime = 0.4; await vi.advanceTimersByTimeAsync(100); result.audio.onended();
    expect(onEnd).toHaveBeenCalledOnce();
    expect(onStart).toHaveBeenCalledTimes(2);
    expect(onFirstAudible).toHaveBeenCalledOnce();
  });

  it('requires a tap after foregrounding and cancels retained output on abort', async () => {
    const { owner, doc } = setup(); await activate(owner);
    const controller = new AbortController(); const onEnd = vi.fn();
    const result = await prepare(owner, { signal: controller.signal, onEnd });
    doc.visibilityState = 'hidden'; doc.dispatchEvent(new Event('visibilitychange'));
    doc.visibilityState = 'visible'; doc.dispatchEvent(new Event('visibilitychange'));
    expect(owner.needsGesture).toBe(true);
    controller.abort();
    expect(owner.retained).toBe(false);
    expect(result.audio.paused).toBe(true);
    expect(onEnd).not.toHaveBeenCalled();
  });

  it('ignores a cancelled chunk late end callback after another chunk takes the reused element', async () => {
    const { owner } = setup(); await activate(owner);
    const firstEnd = vi.fn(); const secondEnd = vi.fn();
    const first = await prepare(owner, { onEnd: firstEnd });
    const staleEnd = first.audio.onended;
    first.stop();
    const second = await prepare(owner, { onEnd: secondEnd });
    staleEnd();
    expect(owner.retained).toBe(true);
    expect(firstEnd).not.toHaveBeenCalled();
    second.audio.currentTime = 0.2; await vi.advanceTimersByTimeAsync(100); second.audio.onended();
    expect(secondEnd).toHaveBeenCalledOnce();
  });

  it('cancels an unfinished ordinary buffered response before it can replace the active source', async () => {
    const { owner } = setup(); await activate(owner);
    const controller = new AbortController(); const cancel = vi.fn();
    const response = new Response(new ReadableStream({ cancel }));
    const onFirstAudible = vi.fn();
    const pending = playAudioStream(response, owner.callbacks({ signal: controller.signal, onFirstAudible }));
    controller.abort();
    const result = await pending;
    expect(result.outcome).toBe('terminal_failure');
    expect(cancel).toHaveBeenCalledOnce();
    expect(owner.retained).toBe(false);
    expect(onFirstAudible).not.toHaveBeenCalled();
    expect(calls.filter((call) => call.src)).toHaveLength(1); // only the activation prime clip ever played
  });

  // WS1: production 14d triage (2026-11-16) showed 99/124 error_tts events
  // were `audio_did_not_advance` paired 1:1 with blocked-output recovery
  // (muted device / hidden tab). Ending blocked is a recovery path, not a TTS
  // defect — these tests pin that classification.
  it('reports a muted chunk that ends without advancing as blocked output, not error_tts', async () => {
    const { owner, onBlocked } = setup(); await activate(owner);
    const onError = vi.fn(); const onEnd = vi.fn(); const onPlaybackBlocked = vi.fn();
    const result = await prepare(owner, { onError, onEnd, onPlaybackBlocked });
    result.audio.muted = true;                      // device/OS mute mid-session
    result.audio.currentTime = 0.2;                 // plays silently, clock advances
    await vi.advanceTimersByTimeAsync(100);
    result.audio.onended();
    expect(onError).not.toHaveBeenCalled();
    expect(onEnd).not.toHaveBeenCalled();
    expect(onPlaybackBlocked).toHaveBeenCalledOnce();
    expect(onBlocked).toHaveBeenCalledWith(expect.objectContaining({ reason: 'output_paused' }));
  });

  it('treats a chunk ending while the tab is hidden as blocked output, not error_tts', async () => {
    const { owner, doc, onBlocked } = setup(); await activate(owner);
    const onError = vi.fn(); const onPlaybackBlocked = vi.fn();
    const result = await prepare(owner, { onError, onPlaybackBlocked });
    doc.visibilityState = 'hidden';
    doc.dispatchEvent(new Event('visibilitychange'));
    result.audio.onended();
    expect(onError).not.toHaveBeenCalled();
    expect(onPlaybackBlocked).toHaveBeenCalledWith('page_hidden');
    expect(onBlocked).toHaveBeenCalledWith(expect.objectContaining({ reason: 'page_hidden' }));
  });
});
