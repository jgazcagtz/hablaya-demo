import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  audioWorkletFallbackReason,
  awaitAudioContextRunning,
  createRealtimeScribeClient,
  downsampleFloat32,
  parseRealtimeScribeEvent,
  pcm16Base64,
  realtimeScribeWorkletUrl,
  realtimeScribeParams,
} from '../app/lib/realtimeStt.js';
import { createServiceWorker } from '../scripts/service-worker.mjs';

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('Realtime Scribe client helpers', () => {
  it('awaits a running AudioContext and fails closed after a bounded timeout', async () => {
    const running = { state: 'suspended', resume: vi.fn(async function resume() { this.state = 'running'; }) };
    await expect(awaitAudioContextRunning(running, { timeoutMs: 100 })).resolves.toBe(true);
    expect(running.resume).toHaveBeenCalledTimes(1);

    vi.useFakeTimers();
    const blocked = { state: 'suspended', resume: vi.fn(() => new Promise(() => {})) };
    const result = awaitAudioContextRunning(blocked, { timeoutMs: 100 });
    await vi.advanceTimersByTimeAsync(100);
    await expect(result).resolves.toBe(false);
  });

  it('parses partial and committed transcript events', () => {
    expect(parseRealtimeScribeEvent({
      message_type: 'partial_transcript',
      text: 'hola mun',
    })).toMatchObject({ kind: 'partial', text: 'hola mun' });

    expect(parseRealtimeScribeEvent({
      message_type: 'committed_transcript',
      text: 'hola mundo',
    })).toMatchObject({ kind: 'final', text: 'hola mundo' });

    expect(parseRealtimeScribeEvent({
      message_type: 'committed_transcript_with_timestamps',
      text: 'hola mundo',
      language_code: 'es',
      language_probability: 0.98,
      words: [{ text: 'hola', start: 0, end: 0.3 }],
    })).toMatchObject({
      kind: 'metadata',
      text: 'hola mundo',
      language: 'es',
      languageProbability: 0.98,
      words: [{ text: 'hola', start: 0, end: 0.3 }],
    });

    expect(parseRealtimeScribeEvent({
      message_type: 'scribe_quota_exceeded_error',
      message: 'quota',
    })).toMatchObject({ kind: 'error', code: 'scribe_quota_exceeded_error' });

    // Previously fell through as kind:'other' and were silently ignored,
    // leaving a deaf session until the watchdogs fired.
    expect(parseRealtimeScribeEvent({
      message_type: 'invalid_request',
      message: 'bad params',
    })).toMatchObject({ kind: 'error', code: 'invalid_request' });
    expect(parseRealtimeScribeEvent({
      message_type: 'session_time_limit_exceeded',
    })).toMatchObject({ kind: 'error', code: 'session_time_limit_exceeded' });
  });

  it('downsamples browser audio and encodes pcm16 base64', () => {
    const input = new Float32Array(480).fill(0).map((_, i) => Math.sin(i / 12));
    const downsampled = downsampleFloat32(input, 48000, 16000);

    expect(downsampled.length).toBe(160);
    expect(pcm16Base64(new Float32Array([-1, 0, 1]))).toBe('AIAAAP9/');
  });

  it('interpolates non-integer phone sample ratios without aliasing drift', () => {
    // 44.1 kHz phones: 2.75625 source samples per output sample.
    const input = new Float32Array(4410).fill(0).map((_, i) => (i % 100 < 50 ? 0.5 : -0.5));
    const out = downsampleFloat32(input, 44100, 16000);
    expect(out.length).toBe(1600);
    // A constant-input region must map to that same value, not a drifting
    // box average that bleeds across the sign boundary.
    expect(out[10]).toBeCloseTo(0.5, 5);
    let errorSum = 0;
    for (const value of out) errorSum += Math.abs(value) <= 0.5 + 1e-6 ? 0 : 1;
    expect(errorSum).toBe(0);
  });

  it('uses low-latency realtime VAD settings', () => {
    const params = realtimeScribeParams({
      token: 'sutkn',
      language: 'es',
      secondaryLanguages: ['en', 'es', 'en', 'ja'],
      includeLanguageDetection: true,
    });

    expect(params.get('language_code')).toBe('es');
    expect(params.getAll('secondary_languages')).toEqual(['en', 'ja']);
    expect(params.get('include_language_detection')).toBe('true');
    expect(params.get('vad_silence_threshold_secs')).toBe('0.55');
    expect(params.get('min_speech_duration_ms')).toBe('80');
    expect(params.get('min_silence_duration_ms')).toBe('180');
  });

  it('keeps target-only drills strict even if bilingual options are supplied', () => {
    const params = realtimeScribeParams({
      token: 'sutkn',
      language: 'ja',
      secondaryLanguages: ['en'],
      includeLanguageDetection: true,
      strictLanguage: true,
    });

    expect(params.get('language_code')).toBe('ja');
    expect(params.getAll('secondary_languages')).toEqual([]);
    expect(params.has('include_language_detection')).toBe(false);
    expect(params.get('include_timestamps')).toBe('true');
  });

  it('passes turn_prediction through for scribe v3 live and rejects unknown strategies', () => {
    const v3 = realtimeScribeParams({ token: 'sutkn', language: 'en', commitStrategy: 'turn_prediction' });
    expect(v3.get('commit_strategy')).toBe('turn_prediction');
    expect(v3.get('model_id')).toBe('scribe_v2_realtime');
    const forced = realtimeScribeParams({
      token: 'sutkn',
      language: 'en',
      commitStrategy: 'turn_prediction',
      model: 'scribe_v3_live',
    });
    expect(forced.get('model_id')).toBe('scribe_v3_live');
    const unknown = realtimeScribeParams({ token: 'sutkn', language: 'en', commitStrategy: 'server_pick' });
    expect(unknown.get('commit_strategy')).toBe('vad');
  });

  it('keeps the worklet URL and fallback diagnostics privacy-safe', () => {
    expect(realtimeScribeWorkletUrl()).toContain('realtimeSttWorklet.js');
    expect(audioWorkletFallbackReason(null, {
      audioWorkletAvailable: false,
      nodeAvailable: false,
    })).toBe('audio_worklet_unavailable');
    expect(audioWorkletFallbackReason(
      Object.assign(new Error('blocked'), { name: 'SecurityError' }),
    )).toBe('audio_worklet_security_restriction');
  });

  it('pre-caches the fingerprinted worklet with the production app shell', () => {
    const output = createServiceWorker({
      manifest: {
        appHtml: '/app.html',
        appJs: '/assets/app.js',
        appHeadJs: '/assets/app-head.js',
        realtimeSttWorkletJs: '/assets/realtime-stt-worklet-buildhash.js',
      },
      buildId: 'test-build',
      mode: 'production',
    });

    expect(output).toContain('/assets/realtime-stt-worklet-buildhash.js');
  });

  it('normalizes blocked websocket construction for fallback handling', () => {
    vi.stubGlobal('window', {
      AudioContext: class AudioContext {},
    });
    vi.stubGlobal('WebSocket', class BlockedWebSocket {
      constructor() {
        throw new Error('blocked by csp');
      }
    });

    try {
      createRealtimeScribeClient({ stream: {}, token: 'sutkn_test' });
      throw new Error('expected createRealtimeScribeClient to throw');
    } catch (err) {
      expect(err.message).toBe('realtime_stt_socket_blocked');
      expect(err.code).toBe('socket_blocked');
      expect(err.cause?.message).toBe('blocked by csp');
    }
  });

  it('closes and rejects when the realtime socket never becomes ready', async () => {
    vi.useFakeTimers();
    let socket;
    const onError = vi.fn();
    class FakeWebSocket {
      static CONNECTING = 0;
      static OPEN = 1;
      static CLOSED = 3;

      constructor() {
        socket = this;
        this.readyState = FakeWebSocket.CONNECTING;
        this.listeners = {};
        this.close = vi.fn(() => {
          this.readyState = FakeWebSocket.CLOSED;
        });
      }

      addEventListener(type, cb) {
        this.listeners[type] = this.listeners[type] || [];
        this.listeners[type].push(cb);
      }
    }
    vi.stubGlobal('window', { AudioContext: class AudioContext {} });
    vi.stubGlobal('WebSocket', FakeWebSocket);

    const client = createRealtimeScribeClient({
      stream: {},
      token: 'sutkn_test',
      onError,
      readyTimeoutMs: 25,
    });
    const readyResult = client.ready.catch((error) => error);
    await vi.advanceTimersByTimeAsync(25);
    const error = await readyResult;

    expect(error).toMatchObject({
      message: 'realtime_stt_ready_timeout',
      code: 'ready_timeout',
    });
    expect(onError).toHaveBeenCalledWith(error);
    expect(socket.close).toHaveBeenCalledTimes(1);
    expect(socket.readyState).toBe(FakeWebSocket.CLOSED);
  });

  it('uses an AudioWorklet pump when the browser supports it', async () => {
    let socket;
    let addModuleUrl = '';
    let ctx;
    let workletNode;
    const onAudioChunk = vi.fn();
    const onFinal = vi.fn();
    const onMetadata = vi.fn();
    const source = { connect: vi.fn(), disconnect: vi.fn() };
    const gain = { gain: { value: 1 }, connect: vi.fn(), disconnect: vi.fn() };

    class FakeWebSocket {
      static CONNECTING = 0;
      static OPEN = 1;
      static CLOSED = 3;

      constructor(url) {
        socket = this;
        this.url = url;
        this.readyState = FakeWebSocket.CONNECTING;
        this.sent = [];
        this.listeners = {};
      }

      addEventListener(type, cb) {
        this.listeners[type] = this.listeners[type] || [];
        this.listeners[type].push(cb);
      }

      send(data) {
        this.sent.push(data);
      }

      close() {
        this.readyState = FakeWebSocket.CLOSED;
      }

      async emit(type, ev = {}) {
        if (type === 'open') this.readyState = FakeWebSocket.OPEN;
        if (type === 'close') this.readyState = FakeWebSocket.CLOSED;
        for (const cb of this.listeners[type] || []) await cb(ev);
      }
    }

    class FakeAudioContext {
      constructor() {
        ctx = this;
        this.sampleRate = 16000;
        this.state = 'running';
        this.destination = {};
        this.audioWorklet = {
          addModule: vi.fn(async (url) => { addModuleUrl = url; }),
        };
        this.createMediaStreamSource = vi.fn(() => source);
        this.createScriptProcessor = vi.fn(() => {
          throw new Error('script_processor_should_not_start');
        });
        this.createGain = vi.fn(() => gain);
        this.close = vi.fn();
      }
    }

    class FakeAudioWorkletNode {
      constructor(context, name, options) {
        workletNode = this;
        this.context = context;
        this.name = name;
        this.options = options;
        this.port = { onmessage: null, postMessage: vi.fn(), close: vi.fn() };
        this.connect = vi.fn();
        this.disconnect = vi.fn();
      }
    }

    vi.stubGlobal('window', {
      AudioContext: FakeAudioContext,
      AudioWorkletNode: FakeAudioWorkletNode,
    });
    vi.stubGlobal('WebSocket', FakeWebSocket);

    const client = createRealtimeScribeClient({
      stream: {},
      token: 'sutkn_test',
      onAudioChunk,
      onFinal,
      onMetadata,
    });
    await socket.emit('open');
    await client.ready;

    expect(addModuleUrl).toContain('realtimeSttWorklet.js');
    expect(workletNode.name).toBe('hablaya-realtime-scribe-pump');
    expect(workletNode.options.processorOptions.bufferSize).toBe(2048);
    expect(ctx.createScriptProcessor).not.toHaveBeenCalled();
    expect(source.connect).toHaveBeenCalledWith(workletNode);
    expect(workletNode.connect).toHaveBeenCalledWith(gain);

    workletNode.port.onmessage({
      data: { type: 'audio', audio: new Float32Array([-1, 0, 1]) },
    });

    expect(socket.sent).toHaveLength(1);
    expect(JSON.parse(socket.sent[0])).toMatchObject({
      message_type: 'input_audio_chunk',
      audio_base_64: 'AIAAAP9/',
      sample_rate: 16000,
    });
    expect(onAudioChunk).toHaveBeenCalledWith({
      pcm16Base64: 'AIAAAP9/',
      sampleRate: 16000,
      byteLength: 6,
    });

    client.pause();
    for (let i = 0; i < 30; i += 1) workletNode.port.onmessage({ data: { type: 'audio', audio: new Float32Array(400).fill(0.1) } });
    expect(socket.sent).toHaveLength(1); // paused microphone never reaches provider
    await client.resume({ includePreRoll: true });
    expect(socket.sent.length).toBeGreaterThan(1);
    expect(socket.sent.length).toBeLessThanOrEqual(17); // at most 400 ms at 16 kHz
    expect(client.commit()).toBe(true);
    expect(JSON.parse(socket.sent.at(-1))).toMatchObject({ commit: true, message_type: 'input_audio_chunk' });
    const count = socket.sent.length;
    client.pause();
    workletNode.port.onmessage({ data: { type: 'audio', audio: new Float32Array(400).fill(0.1) } });
    await client.resume();
    expect(socket.sent).toHaveLength(count); // normal rearm discards tutor-era preroll

    await socket.emit('message', {
      data: JSON.stringify({ message_type: 'committed_transcript', text: 'hello world' }),
    });
    await socket.emit('message', {
      data: JSON.stringify({
        message_type: 'committed_transcript_with_timestamps',
        text: 'hello world',
        language_code: 'en',
        language_probability: 0.96,
        words: [{ text: 'hello', start: 0, end: 0.4 }],
      }),
    });

    expect(onFinal).toHaveBeenCalledTimes(1);
    expect(onFinal).toHaveBeenCalledWith('hello world', expect.any(Object));
    expect(onMetadata).toHaveBeenCalledWith({
      text: 'hello world',
      language: 'en',
      languageProbability: 0.96,
      words: [{ text: 'hello', start: 0, end: 0.4 }],
      messageType: 'committed_transcript_with_timestamps',
    }, expect.any(Object));

    client.stop();
    expect(workletNode.port.close).toHaveBeenCalled();
  });

  it('reuses an already-unlocked AudioContext without constructing or closing another one', async () => {
    let socket;
    const source = { connect: vi.fn(), disconnect: vi.fn() };
    const processor = { connect: vi.fn(), disconnect: vi.fn(), onaudioprocess: null };
    const sharedContext = {
      state: 'running',
      sampleRate: 48000,
      destination: {},
      createMediaStreamSource: vi.fn(() => source),
      createScriptProcessor: vi.fn(() => processor),
      close: vi.fn(),
    };
    const AudioContext = vi.fn(() => { throw new Error('must_not_construct'); });
    class FakeWebSocket {
      static CONNECTING = 0;
      static OPEN = 1;
      static CLOSED = 3;
      constructor() {
        socket = this;
        this.readyState = FakeWebSocket.CONNECTING;
        this.listeners = {};
      }
      addEventListener(type, callback) {
        this.listeners[type] = this.listeners[type] || [];
        this.listeners[type].push(callback);
      }
      send() {}
      close() { this.readyState = FakeWebSocket.CLOSED; }
      async emit(type, event = {}) {
        if (type === 'open') this.readyState = FakeWebSocket.OPEN;
        for (const callback of this.listeners[type] || []) await callback(event);
      }
    }
    vi.stubGlobal('window', { AudioContext });
    vi.stubGlobal('WebSocket', FakeWebSocket);

    const client = createRealtimeScribeClient({
      stream: {},
      token: 'sutkn_test',
      audioContext: sharedContext,
    });
    await socket.emit('open');
    await client.ready;
    client.stop();

    expect(AudioContext).not.toHaveBeenCalled();
    expect(sharedContext.createMediaStreamSource).toHaveBeenCalledTimes(1);
    expect(sharedContext.close).not.toHaveBeenCalled();
  });

  it('falls back to ScriptProcessor when AudioWorklet is unavailable', async () => {
    let socket;
    let ctx;
    let processor;
    const onAudioFallback = vi.fn();
    const source = { connect: vi.fn(), disconnect: vi.fn() };

    class FakeWebSocket {
      static CONNECTING = 0;
      static OPEN = 1;
      static CLOSED = 3;

      constructor() {
        socket = this;
        this.readyState = FakeWebSocket.CONNECTING;
        this.sent = [];
        this.listeners = {};
      }

      addEventListener(type, cb) {
        this.listeners[type] = this.listeners[type] || [];
        this.listeners[type].push(cb);
      }

      send(data) {
        this.sent.push(data);
      }

      close() {
        this.readyState = FakeWebSocket.CLOSED;
      }

      async emit(type, ev = {}) {
        if (type === 'open') this.readyState = FakeWebSocket.OPEN;
        if (type === 'close') this.readyState = FakeWebSocket.CLOSED;
        for (const cb of this.listeners[type] || []) await cb(ev);
      }
    }

    class FakeAudioContext {
      constructor() {
        ctx = this;
        this.sampleRate = 16000;
        this.state = 'running';
        this.destination = {};
        this.createMediaStreamSource = vi.fn(() => source);
        this.createScriptProcessor = vi.fn(() => {
          processor = { connect: vi.fn(), disconnect: vi.fn(), onaudioprocess: null };
          return processor;
        });
        this.close = vi.fn();
      }
    }

    vi.stubGlobal('window', { AudioContext: FakeAudioContext });
    vi.stubGlobal('WebSocket', FakeWebSocket);

    const client = createRealtimeScribeClient({
      stream: {},
      token: 'sutkn_test',
      onAudioFallback,
    });
    await socket.emit('open');
    await client.ready;

    expect(ctx.createScriptProcessor).toHaveBeenCalledWith(2048, 1, 1);
    expect(source.connect).toHaveBeenCalledWith(processor);
    expect(onAudioFallback).toHaveBeenCalledWith({
      from: 'audio_worklet',
      to: 'script_processor',
      reason: 'audio_worklet_unavailable',
    });

    processor.onaudioprocess({
      outputBuffer: { getChannelData: () => new Float32Array(3) },
      inputBuffer: { getChannelData: () => new Float32Array([-1, 0, 1]) },
    });

    expect(socket.sent).toHaveLength(1);
    expect(JSON.parse(socket.sent[0])).toMatchObject({
      message_type: 'input_audio_chunk',
      audio_base_64: 'AIAAAP9/',
      sample_rate: 16000,
    });

    client.stop();
  });

  it('reports lifecycle details when an opened realtime socket closes', async () => {
    let socket;
    let ctx;
    const source = { connect: vi.fn(), disconnect: vi.fn() };
    const onClose = vi.fn();

    class FakeWebSocket {
      static CONNECTING = 0;
      static OPEN = 1;
      static CLOSED = 3;

      constructor() {
        socket = this;
        this.readyState = FakeWebSocket.CONNECTING;
        this.listeners = {};
      }

      addEventListener(type, cb) {
        this.listeners[type] = this.listeners[type] || [];
        this.listeners[type].push(cb);
      }

      send() {}

      close() {
        this.readyState = FakeWebSocket.CLOSED;
      }

      async emit(type, ev = {}) {
        if (type === 'open') this.readyState = FakeWebSocket.OPEN;
        if (type === 'close') this.readyState = FakeWebSocket.CLOSED;
        for (const cb of this.listeners[type] || []) await cb(ev);
      }
    }

    class FakeAudioContext {
      constructor() {
        ctx = this;
        this.sampleRate = 16000;
        this.state = 'running';
        this.destination = {};
        this.createMediaStreamSource = vi.fn(() => source);
        this.createScriptProcessor = vi.fn(() => ({
          connect: vi.fn(),
          disconnect: vi.fn(),
          onaudioprocess: null,
        }));
        this.close = vi.fn();
      }
    }

    vi.stubGlobal('window', { AudioContext: FakeAudioContext });
    vi.stubGlobal('WebSocket', FakeWebSocket);

    const client = createRealtimeScribeClient({ stream: {}, token: 'sutkn_test', onClose });
    await socket.emit('open');
    await client.ready;
    await socket.emit('close', { code: 4000, reason: 'idle timeout', wasClean: true });

    expect(ctx.close).toHaveBeenCalled();
    expect(onClose).toHaveBeenCalledWith({
      opened: true,
      failed: false,
      intentional: false,
      code: 4000,
      reason: 'idle timeout',
      wasClean: true,
    });
  });
});
