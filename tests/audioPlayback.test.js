import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  createTtsWebSocketSession,
  playAudioStream,
  playAudioStreamWithTimestamps,
  playTtsWebSocket,
} from '../app/lib/audio.js';

const originalWindow = globalThis.window;
const originalMediaSource = globalThis.MediaSource;
const originalAudio = globalThis.Audio;
const originalWebSocket = globalThis.WebSocket;
const originalCreateObjectURL = globalThis.URL.createObjectURL;
const originalRevokeObjectURL = globalThis.URL.revokeObjectURL;

function installMediaMocks() {
  class FakeSourceBuffer {
    constructor() {
      this.listeners = new Map();
      this.appended = [];
    }
    addEventListener(type, fn) {
      if (!this.listeners.has(type)) this.listeners.set(type, new Set());
      this.listeners.get(type).add(fn);
    }
    removeEventListener(type, fn) {
      this.listeners.get(type)?.delete(fn);
    }
    appendBuffer(chunk) {
      this.appended.push(chunk);
      queueMicrotask(() => {
        for (const fn of this.listeners.get('updateend') || []) fn();
      });
    }
  }

  class FakeMediaSource {
    static isTypeSupported(type) {
      return type === 'audio/mpeg';
    }
    constructor() {
      this.listeners = new Map();
      queueMicrotask(() => this.dispatch('sourceopen'));
    }
    addEventListener(type, fn) {
      if (!this.listeners.has(type)) this.listeners.set(type, new Set());
      this.listeners.get(type).add(fn);
    }
    removeEventListener(type, fn) {
      this.listeners.get(type)?.delete(fn);
    }
    dispatch(type) {
      for (const fn of this.listeners.get(type) || []) fn();
    }
    addSourceBuffer() {
      return new FakeSourceBuffer();
    }
    endOfStream() {}
  }

  class FakeAudio {
    constructor(src) {
      this.src = src;
      this.muted = false;
      this.preload = '';
      this.crossOrigin = '';
    }
    play() {
      return new Promise(() => {});
    }
    pause() {}
  }

  globalThis.window = { MediaSource: FakeMediaSource };
  globalThis.MediaSource = FakeMediaSource;
  globalThis.Audio = FakeAudio;
  globalThis.URL.createObjectURL = vi.fn(() => 'blob:audio-test');
  globalThis.URL.revokeObjectURL = vi.fn();
}

function installFirstAppendFailureMediaMocks() {
  const audios = [];

  class FakeSourceBuffer {
    constructor() {
      this.listeners = new Map();
    }
    addEventListener(type, fn) {
      if (!this.listeners.has(type)) this.listeners.set(type, new Set());
      this.listeners.get(type).add(fn);
    }
    removeEventListener(type, fn) {
      this.listeners.get(type)?.delete(fn);
    }
    appendBuffer() {
      queueMicrotask(() => {
        for (const fn of this.listeners.get('error') || []) fn(new Error('append failed'));
      });
    }
  }

  class FakeMediaSource {
    static isTypeSupported(type) {
      return type === 'audio/mpeg';
    }
    constructor() {
      this.listeners = new Map();
      queueMicrotask(() => this.dispatch('sourceopen'));
    }
    addEventListener(type, fn) {
      if (!this.listeners.has(type)) this.listeners.set(type, new Set());
      this.listeners.get(type).add(fn);
    }
    removeEventListener(type, fn) {
      this.listeners.get(type)?.delete(fn);
    }
    dispatch(type) {
      for (const fn of this.listeners.get(type) || []) fn();
    }
    addSourceBuffer() {
      return new FakeSourceBuffer();
    }
    endOfStream() {}
  }

  class FakeAudio {
    constructor(src) {
      this.src = src;
      this.muted = false;
      this.preload = '';
      this.crossOrigin = '';
      this.play = vi.fn(() => Promise.resolve());
      this.pause = vi.fn();
      audios.push(this);
    }
  }

  let objectUrlCount = 0;
  globalThis.window = { MediaSource: FakeMediaSource };
  globalThis.MediaSource = FakeMediaSource;
  globalThis.Audio = FakeAudio;
  globalThis.URL.createObjectURL = vi.fn(() => `blob:audio-test-${objectUrlCount += 1}`);
  globalThis.URL.revokeObjectURL = vi.fn();

  return { audios };
}

function installMidstreamAppendFailureMediaMocks() {
  class FakeSourceBuffer {
    constructor() {
      this.listeners = new Map();
      this.appendCount = 0;
    }
    addEventListener(type, fn) {
      if (!this.listeners.has(type)) this.listeners.set(type, new Set());
      this.listeners.get(type).add(fn);
    }
    removeEventListener(type, fn) {
      this.listeners.get(type)?.delete(fn);
    }
    appendBuffer() {
      this.appendCount += 1;
      const event = this.appendCount === 1 ? 'updateend' : 'error';
      queueMicrotask(() => {
        for (const fn of this.listeners.get(event) || []) fn();
      });
    }
  }

  class FakeMediaSource {
    static isTypeSupported(type) { return type === 'audio/mpeg'; }
    constructor() {
      this.listeners = new Map();
      queueMicrotask(() => this.dispatch('sourceopen'));
    }
    addEventListener(type, fn) {
      if (!this.listeners.has(type)) this.listeners.set(type, new Set());
      this.listeners.get(type).add(fn);
    }
    removeEventListener(type, fn) { this.listeners.get(type)?.delete(fn); }
    dispatch(type) { for (const fn of this.listeners.get(type) || []) fn(); }
    addSourceBuffer() { return new FakeSourceBuffer(); }
    endOfStream() {}
  }

  class FakeAudio {
    constructor(src) { this.src = src; this.muted = false; }
    play() { return Promise.resolve(); }
    pause() {}
  }

  globalThis.window = { MediaSource: FakeMediaSource };
  globalThis.MediaSource = FakeMediaSource;
  globalThis.Audio = FakeAudio;
  globalThis.URL.createObjectURL = vi.fn(() => 'blob:audio-midstream');
  globalThis.URL.revokeObjectURL = vi.fn();
}

function installBufferedAudioMock(playImpl) {
  class FakeAudio {
    constructor(src) {
      this.src = src;
      this.muted = false;
      this.preload = '';
      this.crossOrigin = '';
    }
    play() {
      return playImpl(this);
    }
    pause() {}
  }

  globalThis.window = {};
  globalThis.MediaSource = undefined;
  globalThis.Audio = FakeAudio;
  globalThis.URL.createObjectURL = vi.fn(() => 'blob:audio-test');
  globalThis.URL.revokeObjectURL = vi.fn();
}

function makeAudioResponse() {
  let readCalls = 0;
  const reader = {
    read: vi.fn(() => {
      readCalls += 1;
      if (readCalls === 1) return Promise.resolve({ value: new Uint8Array([1, 2, 3]), done: false });
      return Promise.resolve({ done: true });
    }),
    cancel: vi.fn(),
  };
  return {
    response: { body: { getReader: () => reader } },
    reader,
  };
}

function makeTimestampResponse() {
  let readCalls = 0;
  const line = JSON.stringify({
    audio_base64: 'AQID',
    alignment: {
      characters: ['h', 'i'],
      character_start_times_seconds: [0, 0.1],
    },
  }) + '\n';
  const reader = {
    read: vi.fn(() => {
      readCalls += 1;
      if (readCalls === 1) return Promise.resolve({ value: new TextEncoder().encode(line), done: false });
      return Promise.resolve({ done: true });
    }),
    cancel: vi.fn(),
  };
  return {
    response: { body: { getReader: () => reader } },
    reader,
  };
}

afterEach(() => {
  vi.useRealTimers();
  globalThis.window = originalWindow;
  globalThis.MediaSource = originalMediaSource;
  globalThis.Audio = originalAudio;
  globalThis.WebSocket = originalWebSocket;
  globalThis.URL.createObjectURL = originalCreateObjectURL;
  globalThis.URL.revokeObjectURL = originalRevokeObjectURL;
  vi.restoreAllMocks();
});

describe('audio playback helper', () => {
  it('starts reading MSE audio bytes even when audio.play() stays pending', async () => {
    installMediaMocks();
    const { response, reader } = makeAudioResponse();

    const result = await playAudioStream(response);

    expect(reader.read).toHaveBeenCalled();
    expect(result?.audio).toBeTruthy();
  });

  it('exposes an early stop hook for streamed TTS audio', async () => {
    installMediaMocks();
    const { response, reader } = makeAudioResponse();
    const onAudioReady = vi.fn();

    const result = await playAudioStream(response, { onAudioReady });
    const stop = onAudioReady.mock.calls[0]?.[1];
    stop?.();

    expect(result?.audio).toBeTruthy();
    expect(onAudioReady).toHaveBeenCalled();
    expect(reader.cancel).toHaveBeenCalled();
  });

  it('pauses failed MSE audio before replacing it with buffered fallback playback', async () => {
    const { audios } = installFirstAppendFailureMediaMocks();
    const { response, reader } = makeAudioResponse();
    const onAudioReady = vi.fn();

    const result = await playAudioStream(response, { onAudioReady });

    expect(reader.read).toHaveBeenCalled();
    expect(audios).toHaveLength(2);
    expect(onAudioReady).toHaveBeenCalledTimes(2);
    expect(audios[0].pause).toHaveBeenCalled();
    expect(audios[1].play).toHaveBeenCalled();
    expect(result?.audio).toBe(audios[1]);
    expect(result?.outcome).toBe('safe_fallback');
  });

  it('returns terminal failure after a midstream MSE error without reusing the consumed response', async () => {
    installMidstreamAppendFailureMediaMocks();
    let readCount = 0;
    const reader = {
      read: vi.fn(async () => {
        readCount += 1;
        if (readCount <= 2) return { value: new Uint8Array([readCount]), done: false };
        return { done: true };
      }),
      cancel: vi.fn(),
    };
    const getReader = vi.fn(() => reader);

    const result = await playAudioStream({ body: { getReader } });

    expect(result).toMatchObject({ outcome: 'terminal_failure', audio: null });
    expect(getReader).toHaveBeenCalledTimes(1);
    expect(reader.cancel).toHaveBeenCalledTimes(1);
  });

  // WS1: aborting the turn aborts the /api/tts fetch body, which rejects the
  // MSE reader with an AbortError. Deliberate interruption must not surface
  // as an error_tts playback failure (was 4 events/14d in production).
  it('does not surface a deliberately aborted MSE read as a playback error', async () => {
    installMediaMocks();
    const controller = new AbortController();
    const onError = vi.fn();
    let pullCount = 0;
    const body = new ReadableStream({
      pull(streamController) {
        pullCount += 1;
        if (controller.signal.aborted) {
          streamController.error(new DOMException('Aborted', 'AbortError'));
          return;
        }
        streamController.enqueue(new Uint8Array([pullCount]));
      },
    });
    const onAudioReady = vi.fn(() => controller.abort());

    const pending = playAudioStream({ body }, { onError, onAudioReady, signal: controller.signal });
    const result = await pending;

    expect(pullCount).toBeGreaterThanOrEqual(1);
    expect(result).toMatchObject({ outcome: 'terminal_failure', audio: null });
    expect(onError).not.toHaveBeenCalled();
  });

  it('starts reading timestamped MSE audio bytes even when audio.play() stays pending', async () => {
    installMediaMocks();
    const { response, reader } = makeTimestampResponse();

    const result = await playAudioStreamWithTimestamps(response);

    expect(reader.read).toHaveBeenCalled();
    expect(result?.audio).toBeTruthy();
  });

  it('lets a stale timestamped owner cancel before buffered playback starts', async () => {
    const play = vi.fn(() => Promise.resolve());
    installBufferedAudioMock(play);
    const { response } = makeTimestampResponse();
    const ready = vi.fn((_audio, stop) => stop());
    const result = await playAudioStreamWithTimestamps(response, { onAudioReady: ready });
    expect(ready).toHaveBeenCalledTimes(1);
    expect(result?.audio).toBeTruthy();
    expect(play).not.toHaveBeenCalled();
  });

  it('surfaces blocked playback without attempting a misleading muted autoplay', async () => {
    const playCalls = [];
    installBufferedAudioMock((audio) => {
      playCalls.push(audio.muted);
      if (playCalls.length === 1) return Promise.reject(new DOMException('Gesture required', 'NotAllowedError'));
      return Promise.resolve();
    });
    const { response, reader } = makeAudioResponse();
    const onError = vi.fn();

    const result = await playAudioStream(response, { onError });
    await Promise.resolve();
    await Promise.resolve();

    expect(reader.read).toHaveBeenCalled();
    expect(result?.audio).toBeTruthy();
    expect(playCalls).toEqual([false]);
    expect(result.audio.muted).toBe(false);
    expect(onError).toHaveBeenCalledWith(expect.objectContaining({ name: 'NotAllowedError' }));
  });

  it('plays ElevenLabs TTS WebSocket audio through the shared stream player', async () => {
    installMediaMocks();
    const sent = [];
    class FakeWebSocket {
      static CONNECTING = 0;
      static OPEN = 1;
      constructor(url) {
        this.url = url;
        this.readyState = FakeWebSocket.CONNECTING;
        this.listeners = new Map();
        queueMicrotask(() => {
          this.readyState = FakeWebSocket.OPEN;
          this.dispatch('open', {});
        });
      }
      addEventListener(type, fn) {
        if (!this.listeners.has(type)) this.listeners.set(type, new Set());
        this.listeners.get(type).add(fn);
      }
      dispatch(type, event) {
        for (const fn of this.listeners.get(type) || []) fn(event);
      }
      send(payload) {
        sent.push(JSON.parse(payload));
        if (sent.length === 2) {
          queueMicrotask(() => {
            this.dispatch('message', {
              data: JSON.stringify({
                audio: 'AQID',
                normalizedAlignment: { chars: ['h', 'i'], charStartTimesMs: [0, 40] },
                isFinal: true,
              }),
            });
            this.readyState = 3;
            this.dispatch('close', {});
          });
        }
      }
      close() {
        this.readyState = 3;
      }
    }
    globalThis.WebSocket = FakeWebSocket;

    const result = await playTtsWebSocket({
      token: 'single-use',
      voiceId: 'voice-1',
      model: 'eleven_flash_v2_5',
      languageCode: 'es',
      outputFormat: 'mp3_44100_128',
    }, 'Hola mundo');

    expect(result?.audio).toBeTruthy();
    expect(sent[0]).toMatchObject({ text: ' ' });
    expect(sent[1]).toMatchObject({ text: 'Hola mundo ', try_trigger_generation: true });
  });

  it('rejects a TTS WebSocket attempt when aborted before first audio', async () => {
    let closed = false;
    class FakeWebSocket {
      static CONNECTING = 0;
      static OPEN = 1;
      constructor() {
        this.readyState = FakeWebSocket.CONNECTING;
        this.listeners = new Map();
        queueMicrotask(() => {
          this.readyState = FakeWebSocket.OPEN;
          this.dispatch('open', {});
        });
      }
      addEventListener(type, fn) {
        if (!this.listeners.has(type)) this.listeners.set(type, new Set());
        this.listeners.get(type).add(fn);
      }
      dispatch(type, event) {
        for (const fn of this.listeners.get(type) || []) fn(event);
      }
      send() {}
      close() {
        closed = true;
        this.readyState = 3;
      }
    }
    globalThis.WebSocket = FakeWebSocket;
    const ctrl = new AbortController();
    const attempt = playTtsWebSocket({
      token: 'single-use',
      voiceId: 'voice-1',
    }, 'Hola mundo', { signal: ctrl.signal });

    await Promise.resolve();
    ctrl.abort();

    await expect(attempt).rejects.toMatchObject({ name: 'AbortError' });
    expect(closed).toBe(true);
  });

  it('closes and rejects when a TTS WebSocket produces no first audio', async () => {
    vi.useFakeTimers();
    let socket;
    class FakeWebSocket {
      static CONNECTING = 0;
      static OPEN = 1;
      static CLOSED = 3;

      constructor() {
        socket = this;
        this.readyState = FakeWebSocket.CONNECTING;
        this.listeners = new Map();
        this.close = vi.fn((code, reason) => {
          this.closeCode = code;
          this.closeReason = reason;
          this.readyState = FakeWebSocket.CLOSED;
        });
        queueMicrotask(() => {
          this.readyState = FakeWebSocket.OPEN;
          this.dispatch('open', {});
        });
      }

      addEventListener(type, fn) {
        if (!this.listeners.has(type)) this.listeners.set(type, new Set());
        this.listeners.get(type).add(fn);
      }

      dispatch(type, event) {
        for (const fn of this.listeners.get(type) || []) fn(event);
      }

      send() {}
    }
    globalThis.WebSocket = FakeWebSocket;
    const attempt = playTtsWebSocket({
      token: 'single-use',
      voiceId: 'voice-1',
    }, 'Hola mundo', {
      firstAudioTimeoutMs: 25,
    });
    const result = attempt.catch((error) => error);
    await Promise.resolve();
    await vi.advanceTimersByTimeAsync(25);
    const error = await result;

    expect(error).toMatchObject({
      message: 'tts_websocket_first_audio_timeout',
      code: 'first_audio_timeout',
    });
    expect(socket.close).toHaveBeenCalledWith(4000, 'error');
    expect(socket.readyState).toBe(FakeWebSocket.CLOSED);
  });

  it('reuses one multi-context WebSocket for turn-level sentence lookahead', async () => {
    const sockets = [];
    const sent = [];
    class FakeWebSocket {
      static CONNECTING = 0;
      static OPEN = 1;
      constructor(url) {
        this.url = url;
        this.readyState = FakeWebSocket.CONNECTING;
        this.listeners = new Map();
        sockets.push(this);
        queueMicrotask(() => {
          this.readyState = FakeWebSocket.OPEN;
          this.dispatch('open', {});
        });
      }
      addEventListener(type, fn) {
        if (!this.listeners.has(type)) this.listeners.set(type, new Set());
        this.listeners.get(type).add(fn);
      }
      dispatch(type, event) {
        for (const fn of this.listeners.get(type) || []) fn(event);
      }
      send(payload) {
        const message = JSON.parse(payload);
        sent.push(message);
        if (message.flush && message.context_id) {
          queueMicrotask(() => this.dispatch('message', {
            data: JSON.stringify({
              context_id: message.context_id,
              audio: 'AQID',
              is_final: true,
            }),
          }));
        }
      }
      close() { this.readyState = 3; }
    }
    globalThis.WebSocket = FakeWebSocket;
    const session = createTtsWebSocketSession({ token: 'single-use', voiceId: 'voice-1' });
    const first = await session.synthesize('Primera.', { segmentId: 's1' });
    const second = await session.synthesize('Segunda.', { segmentId: 's2' });

    expect(sockets).toHaveLength(1);
    expect(sockets[0].url).toContain('/multi-stream-input?');
    expect(await first.body.getReader().read()).toMatchObject({ value: new Uint8Array([1, 2, 3]) });
    expect(await second.body.getReader().read()).toMatchObject({ value: new Uint8Array([1, 2, 3]) });
    expect(sent.filter((message) => message.flush).map((message) => message.context_id)).toEqual(['s1', 's2']);
    session.close();
    expect(sent.at(-1)).toEqual({ close_socket: true });
  });
});
