// Audio playback helper for streamed TTS responses (audio/mpeg).
//
// Two playback paths:
//   * MediaSource — preferred. Audio bytes flow into a SourceBuffer as they
//     arrive over the network so playback can start before the upstream has
//     finished generating the full response. Cuts perceived TTS latency by
//     500–1000 ms on Chrome / Edge / Firefox.
//   * Buffered Blob — fallback for Safari and any browser whose MSE
//     implementation refuses raw audio/mpeg. Trades ~200 ms of pre-play
//     buffering for cross-browser reliability.
//
// Both paths surface the assembled Blob via `onBlob` once the network read
// completes, so downstream consumers (pitch-contour analysis for tonal
// languages, waveform decoding) see the same data regardless of path.
//
// Callbacks:
//   onStart        — fired when audio.onplay fires (browser has scheduled playback)
//   onFirstAudible — fired when audio.onplaying fires (first byte is rendering)
//   onEnd          — natural end of playback
//   onError        — playback or network failure
//   onBlob         — assembled Blob (audio/mpeg) for parallel decoding

import { normalizeVoicePreferences } from '../../lib/voice-preferences.js';
import { createPlaybackAudio, requestAudioPlayback } from './voiceAudioOutput.js';

export function canUseMSE() {
  try {
    if (typeof window === 'undefined' || !window.MediaSource) return false;
    if (typeof MediaSource.isTypeSupported !== 'function') return false;
    return MediaSource.isTypeSupported('audio/mpeg');
  } catch { return false; }
}

function webSocketCtor() {
  if (typeof WebSocket === 'function') return WebSocket;
  if (typeof window !== 'undefined' && typeof window.WebSocket === 'function') return window.WebSocket;
  return null;
}

const DEFAULT_TTS_FIRST_AUDIO_TIMEOUT_MS = 6000;

function ttsWebSocketUrl(info = {}) {
  const voiceId = String(info.voiceId || '').trim();
  const token = String(info.token || '').trim();
  if (!voiceId || !token) return '';
  const params = new URLSearchParams({
    model_id: String(info.model || 'eleven_flash_v2_5'),
    output_format: String(info.outputFormat || 'mp3_44100_128'),
    single_use_token: token,
  });
  if (info.languageCode) params.set('language_code', String(info.languageCode));
  if (info.syncAlignment !== false) params.set('sync_alignment', 'true');
  if (info.autoMode !== false) params.set('auto_mode', 'true');
  return `wss://api.elevenlabs.io/v1/text-to-speech/${encodeURIComponent(voiceId)}/stream-input?${params.toString()}`;
}

function ttsMultiContextWebSocketUrl(info = {}) {
  const url = ttsWebSocketUrl(info);
  return url ? url.replace('/stream-input?', '/multi-stream-input?') : '';
}

function createAbortError() {
  try { return new DOMException('Aborted', 'AbortError'); }
  catch {
    const error = new Error('Aborted');
    error.name = 'AbortError';
    return error;
  }
}

/**
 * One turn-level ElevenLabs multi-context socket. Each sentence receives its
 * own context/ReadableStream, so sentence N+1 can synthesize while sentence N
 * plays without opening another authenticated WebSocket.
 */
export function createTtsWebSocketSession(info = {}, {
  signal,
  firstAudioTimeoutMs = DEFAULT_TTS_FIRST_AUDIO_TIMEOUT_MS,
} = {}) {
  const WS = webSocketCtor();
  const url = ttsMultiContextWebSocketUrl(info);
  if (!WS || !url) throw new Error('tts_websocket_unavailable');

  let socket;
  let opened = false;
  let closed = false;
  let sequence = 0;
  const contexts = new Map();
  let resolveOpen;
  let rejectOpen;
  let openSettled = false;
  let openTimer = null;
  const openPromise = new Promise((resolve, reject) => {
    resolveOpen = () => {
      if (openSettled) return;
      openSettled = true;
      if (openTimer !== null) clearTimeout(openTimer);
      openTimer = null;
      resolve();
    };
    rejectOpen = (error) => {
      if (openSettled) return;
      openSettled = true;
      if (openTimer !== null) clearTimeout(openTimer);
      openTimer = null;
      reject(error);
    };
  });
  // A turn may end before the first sentence calls synthesize(). Keep that
  // normal cancellation from surfacing as an unhandled internal promise.
  openPromise.catch(() => {});

  const openState = typeof WS.OPEN === 'number' ? WS.OPEN : 1;
  const connectingState = typeof WS.CONNECTING === 'number' ? WS.CONNECTING : 0;
  const closeSocket = (reason = 'done') => {
    if (closed) return;
    closed = true;
    if (!opened) rejectOpen?.(reason === 'abort' ? createAbortError() : new Error('tts_websocket_closed'));
    try {
      if (socket?.readyState === openState) socket.send(JSON.stringify({ close_socket: true }));
    } catch {}
    try {
      if (socket && (socket.readyState === openState || socket.readyState === connectingState)) {
        socket.close(1000, reason);
      }
    } catch {}
  };

  const settleContext = (context, error = null) => {
    if (!context || context.settled) return;
    context.settled = true;
    if (context.timer !== null) clearTimeout(context.timer);
    context.timer = null;
    context.unlinkAbort?.();
    contexts.delete(context.id);
    if (error) {
      if (!context.receivedAudio) context.rejectReady(error);
      try { context.controller?.error(error); } catch {}
      return;
    }
    if (!context.receivedAudio) {
      const empty = new Error('tts_websocket_empty');
      context.rejectReady(empty);
      try { context.controller?.error(empty); } catch {}
      return;
    }
    try { context.controller?.close(); } catch {}
  };

  const failAll = (error) => {
    const value = error instanceof Error ? error : new Error(String(error || 'tts_websocket_error'));
    if (!opened) rejectOpen?.(value);
    for (const context of [...contexts.values()]) settleContext(context, value);
  };

  try { socket = new WS(url); }
  catch (error) {
    rejectOpen(error);
    closed = true;
  }

  const openTimeout = Number(firstAudioTimeoutMs);
  if (!closed && Number.isFinite(openTimeout) && openTimeout > 0) {
    openTimer = setTimeout(() => {
      const error = new Error('tts_websocket_open_timeout');
      error.code = 'open_timeout';
      rejectOpen?.(error);
      failAll(error);
      closeSocket('open_timeout');
    }, openTimeout);
  }

  socket?.addEventListener?.('open', () => {
    if (closed) return;
    opened = true;
    resolveOpen?.();
  });
  socket?.addEventListener?.('message', (event) => {
    let data;
    try { data = JSON.parse(event.data); } catch { return; }
    const context = contexts.get(String(data?.context_id || data?.contextId || ''));
    if (!context || context.settled) return;
    try {
      const alignment = data.normalizedAlignment || data.normalized_alignment || data.alignment || null;
      if (alignment) context.onAlignment?.(alignment);
      const audio = data.audio || data.audio_base64 || data.audioBase64 || '';
      if (audio) {
        const first = !context.receivedAudio;
        context.receivedAudio = true;
        if (first && context.timer !== null) clearTimeout(context.timer);
        context.timer = null;
        context.controller?.enqueue(base64ToUint8(audio));
        if (first) context.resolveReady({ body: context.stream });
      }
      if (data.isFinal || data.is_final) settleContext(context);
    } catch (error) {
      settleContext(context, error);
    }
  });
  socket?.addEventListener?.('error', () => {
    failAll(new Error('tts_websocket_error'));
  });
  socket?.addEventListener?.('close', () => {
    if (!closed) failAll(new Error('tts_websocket_closed'));
    closed = true;
  });

  const abortSession = () => {
    const error = createAbortError();
    for (const context of [...contexts.values()]) settleContext(context, error);
    closeSocket('abort');
  };
  if (signal?.aborted) abortSession();
  else signal?.addEventListener?.('abort', abortSession, { once: true });

  const synthesize = async (text, { segmentId, onAlignment, signal: segmentSignal } = {}) => {
    const spokenText = String(text || '').trim();
    if (!spokenText) throw new Error('tts_websocket_text_required');
    if (closed || signal?.aborted || segmentSignal?.aborted) throw createAbortError();
    await openPromise;
    if (closed || signal?.aborted || segmentSignal?.aborted) throw createAbortError();

    const safeId = String(segmentId || `segment-${sequence += 1}`)
      .replace(/[^a-zA-Z0-9_-]/g, '-')
      .slice(0, 80) || `segment-${sequence += 1}`;
    const id = contexts.has(safeId) ? `${safeId}-${sequence += 1}` : safeId;
    let resolveReady;
    let rejectReady;
    const ready = new Promise((resolve, reject) => {
      resolveReady = resolve;
      rejectReady = reject;
    });
    const context = {
      id,
      stream: null,
      controller: null,
      resolveReady,
      rejectReady,
      receivedAudio: false,
      settled: false,
      timer: null,
      onAlignment,
      unlinkAbort: null,
    };
    context.stream = new ReadableStream({
      start(controller) { context.controller = controller; },
      cancel() {
        if (context.settled) return;
        try {
          if (socket?.readyState === openState) {
            socket.send(JSON.stringify({ context_id: id, close_context: true }));
          }
        } catch {}
        settleContext(context, createAbortError());
      },
    });
    const abortContext = () => {
      try {
        if (socket?.readyState === openState) {
          socket.send(JSON.stringify({ context_id: id, close_context: true }));
        }
      } catch {}
      settleContext(context, createAbortError());
    };
    if (segmentSignal) {
      segmentSignal.addEventListener?.('abort', abortContext, { once: true });
      context.unlinkAbort = () => segmentSignal.removeEventListener?.('abort', abortContext);
    }
    contexts.set(id, context);
    const timeout = Number(firstAudioTimeoutMs);
    if (Number.isFinite(timeout) && timeout > 0) {
      context.timer = setTimeout(() => {
        const error = new Error('tts_websocket_first_audio_timeout');
        error.code = 'first_audio_timeout';
        try {
          if (socket?.readyState === openState) {
            socket.send(JSON.stringify({ context_id: id, close_context: true }));
          }
        } catch {}
        settleContext(context, error);
      }, timeout);
    }
    try {
      socket.send(JSON.stringify({
        context_id: id,
        text: ' ',
        voice_settings: {
          speed: normalizeVoicePreferences({ speechSpeed: info.speechSpeed }).speechSpeed ?? 1,
          stability: 0.45,
          similarity_boost: 0.75,
          style: 0.2,
          use_speaker_boost: true,
        },
        generation_config: { chunk_length_schedule: [50, 80, 120, 160] },
      }));
      socket.send(JSON.stringify({ context_id: id, text: `${spokenText} `, flush: true }));
      socket.send(JSON.stringify({ context_id: id, close_context: true }));
    } catch (error) {
      settleContext(context, error);
    }
    return ready;
  };

  return {
    synthesize,
    close: () => {
      for (const context of [...contexts.values()]) settleContext(context, createAbortError());
      closeSocket('done');
      signal?.removeEventListener?.('abort', abortSession);
    },
    get closed() { return closed; },
  };
}

function openTtsWebSocketStream(info = {}, text = '', {
  signal,
  onAlignment,
  firstAudioTimeoutMs = DEFAULT_TTS_FIRST_AUDIO_TIMEOUT_MS,
} = {}) {
  const WS = webSocketCtor();
  const url = ttsWebSocketUrl(info);
  if (!WS || !url) throw new Error('tts_websocket_unavailable');
  const spokenText = String(text || '').trim();
  if (!spokenText) throw new Error('tts_websocket_text_required');

  let socket = null;
  let receivedAudio = false;
  let settled = false;
  let resolveReady;
  let rejectReady;
  let firstAudioTimer = null;

  const clearFirstAudioTimer = () => {
    if (firstAudioTimer === null) return;
    clearTimeout(firstAudioTimer);
    firstAudioTimer = null;
  };

  const closeSocket = (code = 1000, reason = 'done') => {
    try {
      const openState = typeof WS.OPEN === 'number' ? WS.OPEN : 1;
      const connectingState = typeof WS.CONNECTING === 'number' ? WS.CONNECTING : 0;
      if (socket && (socket.readyState === openState || socket.readyState === connectingState)) socket.close(code, reason);
    } catch {}
  };

  const ready = new Promise((resolve, reject) => {
    resolveReady = resolve;
    rejectReady = reject;
  });
  const abortError = () => {
    let err;
    try { err = new DOMException('Aborted', 'AbortError'); }
    catch { err = new Error('Aborted'); err.name = 'AbortError'; }
    return err;
  };

  const stream = new ReadableStream({
    start(controller) {
      const fail = (err) => {
        if (settled) return;
        settled = true;
        clearFirstAudioTimer();
        closeSocket(4000, 'error');
        const error = err instanceof Error ? err : new Error(String(err || 'tts_websocket_error'));
        if (!receivedAudio) rejectReady?.(error);
        try { controller.error(error); } catch {}
      };
      const finish = () => {
        if (settled) return;
        settled = true;
        clearFirstAudioTimer();
        if (!receivedAudio) rejectReady?.(new Error('tts_websocket_empty'));
        try { controller.close(); } catch {}
        closeSocket(1000, 'done');
      };
      const abort = () => {
        if (settled) return;
        settled = true;
        clearFirstAudioTimer();
        closeSocket(1000, 'abort');
        if (!receivedAudio) rejectReady?.(abortError());
        try { controller.close(); } catch {}
      };

      if (signal?.aborted) {
        abort();
        return;
      }
      signal?.addEventListener?.('abort', abort, { once: true });

      try {
        socket = new WS(url);
      } catch (err) {
        fail(err);
        return;
      }

      const timeoutMs = Number(firstAudioTimeoutMs);
      if (Number.isFinite(timeoutMs) && timeoutMs > 0) {
        firstAudioTimer = setTimeout(() => {
          const err = new Error('tts_websocket_first_audio_timeout');
          err.code = 'first_audio_timeout';
          fail(err);
        }, timeoutMs);
      }

      socket.addEventListener('open', () => {
        try {
          socket.send(JSON.stringify({
            text: ' ',
            voice_settings: {
              speed: normalizeVoicePreferences({ speechSpeed: info.speechSpeed }).speechSpeed ?? 1,
              stability: 0.45,
              similarity_boost: 0.75,
              style: 0.2,
              use_speaker_boost: true,
            },
            generation_config: { chunk_length_schedule: [50, 80, 120, 160] },
          }));
          socket.send(JSON.stringify({ text: `${spokenText} `, try_trigger_generation: true }));
          socket.send(JSON.stringify({ text: '' }));
        } catch (err) {
          fail(err);
        }
      });

      socket.addEventListener('message', (ev) => {
        if (settled) return;
        let data = null;
        try { data = JSON.parse(ev.data); } catch { return; }
        try {
          const alignment = data.normalizedAlignment || data.normalized_alignment || data.alignment || null;
          if (alignment) onAlignment?.(alignment);
          const audio = data.audio || data.audio_base64 || data.audioBase64 || '';
          if (audio) {
            const firstAudio = !receivedAudio;
            receivedAudio = true;
            if (firstAudio) clearFirstAudioTimer();
            controller.enqueue(base64ToUint8(audio));
            if (firstAudio) resolveReady?.(stream);
          }
          if (data.isFinal || data.is_final) finish();
        } catch (err) {
          fail(err);
        }
      });

      socket.addEventListener('error', () => {
        fail(new Error('tts_websocket_error'));
      });

      socket.addEventListener('close', () => {
        if (settled) return;
        if (receivedAudio) finish();
        else fail(new Error('tts_websocket_empty'));
      });
    },
    cancel() {
      settled = true;
      clearFirstAudioTimer();
      closeSocket(1000, 'cancel');
    },
  });

  return ready;
}

export async function playTtsWebSocket(info, text, opts = {}) {
  const body = await openTtsWebSocketStream(info, text, {
    signal: opts.signal,
    onAlignment: opts.onAlignment,
    firstAudioTimeoutMs: opts.firstAudioTimeoutMs,
  });
  return playAudioStream({ body }, opts);
}

export async function playAudioStream(response, opts = {}) {
  if (canUseMSE()) {
    const attempt = await playAudioStreamMSE(response, opts);
    if (attempt.outcome === 'playing') {
      return { ...attempt.playback, outcome: 'playing' };
    }
    if (attempt.outcome === 'safe_fallback') {
      if (attempt.playback) return { ...attempt.playback, outcome: 'safe_fallback' };
      const playback = await playAudioStreamBuffered(response, opts);
      return playback ? { ...playback, outcome: 'safe_fallback' } : {
        outcome: 'terminal_failure',
        audio: null,
        stop() {},
        error: attempt.error || new Error('buffered_playback_unavailable'),
      };
    }
    // The response reader is already owned (and may already be consumed) by
    // MediaSource. Re-opening it in the buffered path is invalid and can play
    // duplicate/truncated audio, so terminal failures stop here explicitly.
    return {
      outcome: 'terminal_failure',
      audio: null,
      stop() {},
      error: attempt.error || new Error('mse_playback_terminal_failure'),
    };
  }
  const playback = await playAudioStreamBuffered(response, opts);
  return playback ? { ...playback, outcome: 'playing' } : {
    outcome: 'terminal_failure',
    audio: null,
    stop() {},
    error: new Error('buffered_playback_unavailable'),
  };
}

// Assemble played chunks into a Blob and run it through a fresh media
// element with the standard handler wiring. Shared by the buffered player
// and the MSE mid-init continuation so both paths stay byte-identical.
function startBlobPlayback(chunks, { onEnd, onError, onStart, onFirstAudible, onBlob, onAudioReady, playbackOwner, onStop, isStopped }) {
  const blob = new Blob(chunks, { type: 'audio/mpeg' });
  // Expose the assembled blob to callers that need the raw audio bytes —
  // e.g. pitch-contour analysis for tonal-language pronunciation scoring.
  // Fired once, before playback starts, so listeners can decode in parallel.
  try { onBlob?.(blob); } catch { /* downstream analysis is optional */ }
  const url = URL.createObjectURL(blob);
  const audio = createPlaybackAudio(url, playbackOwner);
  audio.preload = 'auto';
  audio.crossOrigin = 'anonymous';
  function stop() {
    onStop?.();
    try { audio.pause(); audio.currentTime = 0; } catch {}
    URL.revokeObjectURL(url);
  }
  audio.onplay = () => onStart?.();
  audio.onplaying = () => { onFirstAudible?.(); };
  audio.onended = () => { URL.revokeObjectURL(url); onEnd?.(); };
  audio.onerror = (e) => { URL.revokeObjectURL(url); onError?.(e); };
  try { onAudioReady?.(audio, stop); } catch {}
  requestAudioPlayback(audio, { onError, isStopped });
  return { audio, stop };
}

async function playAudioStreamBuffered(response, { onEnd, onError, onStart, onBlob, onFirstAudible, onAudioReady, playbackOwner, signal } = {}) {
  if (signal?.aborted) return null;
  let stopped = false;
  const chunks = [];
  const reader = response.body.getReader();
  const cancelRead = () => { stopped = true; try { reader.cancel()?.catch?.(() => {}); } catch {} };
  signal?.addEventListener('abort', cancelRead, { once: true });
  try {
    while (!stopped) {
      const { value, done } = await reader.read();
      if (done) break;
      chunks.push(value);
    }
  } catch (e) { if (!signal?.aborted) onError?.(e); return null; }
  finally { signal?.removeEventListener('abort', cancelRead); }

  if (stopped) return null;
  return startBlobPlayback(chunks, { onEnd, onError, onStart, onFirstAudible, onBlob, onAudioReady, playbackOwner, onStop: () => { stopped = true; }, isStopped: () => stopped });
}

// Serialized SourceBuffer append queue shared by both MSE paths. Concurrent
// appendBuffer calls throw InvalidStateError on every browser, so draining one
// chunk at a time (awaiting `updateend` between appends) is mandatory.
function createMseDrain(sourceBuffer, isStopped) {
  const queue = [];
  let appending = false;
  let appendError = null;
  const drain = async () => {
    if (appending || appendError) return;
    appending = true;
    while (queue.length && !isStopped() && !appendError) {
      const chunk = queue.shift();
      try {
        sourceBuffer.appendBuffer(chunk);
        await new Promise((resolve, reject) => {
          const onEnd = () => { cleanup(); resolve(); };
          const onErr = () => { cleanup(); reject(new Error('mse_append_failed')); };
          const cleanup = () => {
            sourceBuffer.removeEventListener('updateend', onEnd);
            sourceBuffer.removeEventListener('error', onErr);
          };
          sourceBuffer.addEventListener('updateend', onEnd);
          sourceBuffer.addEventListener('error', onErr);
        });
      } catch (e) { appendError = e; break; }
    }
    appending = false;
  };
  return {
    push: (chunk) => queue.push(chunk),
    drain,
    error: () => appendError,
    busy: () => appending || queue.length > 0,
  };
}

// MSE path. The outcome is explicit because the response may only be handed
// to the buffered player before MediaSource claims its reader. Once a reader
// has been acquired, any fallback must continue from that exact reader.
async function playAudioStreamMSE(response, { onEnd, onError, onStart, onBlob, onFirstAudible, onAudioReady, playbackOwner, signal } = {}) {
  if (signal?.aborted) return { outcome: 'terminal_failure', error: createAbortError() };
  let stopped = false;
  let firstAudibleFired = false;
  const allChunks = []; // assembled for the onBlob callback
  const ms = new MediaSource();
  const url = URL.createObjectURL(ms);
  const audio = createPlaybackAudio(url, playbackOwner);
  audio.preload = 'auto';
  audio.crossOrigin = 'anonymous';
  let reader = null;
  function stop() {
    stopped = true;
    try { audio.pause(); audio.currentTime = 0; } catch {}
    try { reader?.cancel()?.catch?.(() => {}); } catch {}
    try { URL.revokeObjectURL(url); } catch {}
  }

  audio.onplay = () => onStart?.();
  audio.onplaying = () => {
    if (!firstAudibleFired) { firstAudibleFired = true; onFirstAudible?.(); }
  };
  audio.onended = () => { URL.revokeObjectURL(url); onEnd?.(); };
  audio.onerror = (e) => { URL.revokeObjectURL(url); onError?.(e); };

  // Wait for sourceopen (or a setup error) before adding the SourceBuffer.
  // 1500 ms is plenty — typical sourceopen latency is single-digit ms.
  let sourceOpenError = null;
  try {
    await new Promise((resolve, reject) => {
      const t = setTimeout(() => reject(new Error('mse_sourceopen_timeout')), 1500);
      ms.addEventListener('sourceopen', () => { clearTimeout(t); resolve(); }, { once: true });
      ms.addEventListener('error', () => { clearTimeout(t); reject(new Error('mse_open_failed')); }, { once: true });
    });
  } catch (e) {
    sourceOpenError = e;
  }
  if (sourceOpenError) {
    URL.revokeObjectURL(url);
    return { outcome: 'safe_fallback', error: sourceOpenError };
  }
  if (signal?.aborted) { stop(); return { outcome: 'terminal_failure', error: createAbortError() }; }

  let sourceBuffer;
  try {
    sourceBuffer = ms.addSourceBuffer('audio/mpeg');
  } catch (e) {
    URL.revokeObjectURL(url);
    return { outcome: 'safe_fallback', error: e };
  }

  // Start playback without awaiting it: some browsers keep the play promise
  // pending until MSE has buffered data, so awaiting here blocks the stream
  // reads that would provide that data.
  try { onAudioReady?.(audio, stop); } catch {}
  requestAudioPlayback(audio, { onError, isStopped: () => stopped });

  reader = response.body.getReader();
  const appends = createMseDrain(sourceBuffer, () => stopped);

  // First-append failure → fall back. We need to keep the same on-the-wire
  // bytes for the buffered path; we already buffer them in `allChunks`.
  let firstAppendOK = false;
  try {
    while (!stopped) {
      const { value, done } = await reader.read();
      if (done) break;
      allChunks.push(value);
      appends.push(value);
      await appends.drain();
      if (appends.error()) {
        // First-append failure with a non-empty buffer — fall back without
        // the user noticing. Pass the bytes we've already drained from the
        // network into the buffered path so we don't double-fetch.
        if (!firstAppendOK) {
          try { audio.pause(); } catch {}
          URL.revokeObjectURL(url);
          const playback = await replayBuffered(
            { onEnd, onError, onStart, onBlob, onFirstAudible, onAudioReady, playbackOwner, signal },
            allChunks,
            reader,
          );
          return playback
            ? { outcome: 'safe_fallback', playback }
            : { outcome: 'terminal_failure', error: appends.error() };
        }
        // Mid-stream append failure — surface to caller.
        onError?.(appends.error());
        try { reader.cancel()?.catch?.(() => {}); } catch {}
        return { outcome: 'terminal_failure', error: appends.error() };
      }
      firstAppendOK = true;
    }
    // Network read complete — wait for in-flight appends to settle, then
    // signal end of stream so playback can finish naturally.
    while (appends.busy()) await new Promise((r) => setTimeout(r, 16));
    if (!stopped) {
      try { ms.endOfStream(); } catch { /* MS may already be in 'ended' state */ }
    }
  } catch (e) {
    // A deliberately aborted turn arrives here as an AbortError from the
    // aborted fetch body. The buffered path already filters it; MSE needs the
    // same guard so interruptions never surface as playback errors.
    if (!signal?.aborted) onError?.(e);
    try { reader?.cancel()?.catch?.(() => {}); } catch {}
    return { outcome: 'terminal_failure', error: e };
  }

  // Surface the assembled Blob so pitch analysis / waveform decode can run
  // in parallel with playback. Fired AFTER endOfStream so the contents are
  // final.
  if (!stopped && onBlob) {
    try { onBlob(new Blob(allChunks, { type: 'audio/mpeg' })); }
    catch { /* downstream analysis is optional */ }
  }

  return {
    outcome: 'playing',
    playback: { audio, stop },
  };
}

// NDJSON timestamped-audio path. Used by karaoke "Listen" so word highlights
// fire on real character offsets instead of being approximated from the
// audio's playback position alone.
//
// Each NDJSON line from the upstream is `{ audio_base64, alignment, ... }`.
// We:
//   * decode each base64 chunk and feed it through the same MSE/Blob path
//     as `playAudioStream`, so playback latency is the same as without
//     timestamps (no extra round trip).
//   * collect alignment entries into a flat schedule of
//     `{ charIndex, startSec }` records covering the original (un-normalized)
//     text. Once playback starts, a rAF loop drives `onCharProgress` with
//     the highest charIndex whose startSec ≤ audio.currentTime.
//
// The caller (karaoke.js) maps charIndex → wordIndex and toggles the `lit`
// class accordingly.
export async function playAudioStreamWithTimestamps(response, {
  onStart, onFirstAudible, onEnd, onError, onBlob, onCharProgress, onAudioReady, onAlignment, signal, playbackOwner,
} = {}) {
  if (signal?.aborted) return null;
  let stopped = false;
  let firstAudibleFired = false;
  const allChunks = [];                  // collected mp3 chunks for Blob/onBlob
  const alignment = [];                  // [{ charIndex, startSec }]
  let alignmentCharCount = 0;            // running offset into the source text

  const useMSE = canUseMSE();

  // Set up either MSE or Blob. We don't know up-front whether MSE will work
  // until we've attempted the first append; on failure we fall back to Blob.
  // To keep things simple, when MSE is supported we attempt it; if any step
  // throws we drop to the buffered path, which always plays.
  if (useMSE) {
    const r = await playWithTimestampsMSE(response, alignment, allChunks, {
      onStart, onFirstAudible, onEnd, onError, onBlob, onCharProgress, onAudioReady, onAlignment, signal, playbackOwner,
    });
    if (r) return r;
  }
  return playWithTimestampsBuffered(response, alignment, allChunks, {
    onStart, onFirstAudible, onEnd, onError, onBlob, onCharProgress, onAudioReady, onAlignment, signal, playbackOwner,
  });
}

// Walk an upstream NDJSON stream, extracting audio chunks and alignment
// records. Calls `onAudioChunk(uint8)` for each decoded mp3 chunk and
// returns once the stream finishes.
async function readNDJSON(reader, onAudioChunk, onAlignment) {
  const decoder = new TextDecoder('utf-8');
  let buffer = '';
  let audioBytes = 0;
  const processLine = (line) => {
    let obj;
    try { obj = JSON.parse(line); } catch { throw new Error('tts_timestamp_stream_invalid'); }
    if (!obj || typeof obj !== 'object' || Array.isArray(obj) || obj.error || obj.detail) throw new Error('tts_timestamp_stream_invalid');
    if (typeof obj.audio_base64 !== 'string' && !obj.alignment) throw new Error('tts_timestamp_stream_invalid');
    if (obj.audio_base64) {
      const chunk = base64ToUint8(obj.audio_base64);
      audioBytes += chunk.byteLength;
      onAudioChunk(chunk);
    }
    if (obj.alignment) onAlignment(obj.alignment);
  };
  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    let nl;
    while ((nl = buffer.indexOf('\n')) >= 0) {
      const line = buffer.slice(0, nl).trim();
      buffer = buffer.slice(nl + 1);
      if (!line) continue;
      processLine(line);
    }
  }
  // Drain any final non-newline-terminated line.
  const tail = (buffer + decoder.decode()).trim();
  if (tail) processLine(tail);
  if (!audioBytes) throw new Error('tts_timestamp_audio_missing');
}

function base64ToUint8(b64) {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

// Append an alignment block (one chunk's worth of character-level timings)
// to the running schedule. ElevenLabs returns `characters`,
// `character_start_times_seconds`, and `character_end_times_seconds`.
// Some early/normalized variants use `chars` / `char_start_times_ms`. We
// accept either shape so future ElevenLabs response tweaks don't break us.
function pushAlignment(scheduleArr, charOffsetRef, alignment) {
  if (!alignment) return charOffsetRef.value;
  const chars = alignment.characters || alignment.chars;
  const startsSec = alignment.character_start_times_seconds;
  const startsMs = alignment.char_start_times_ms;
  if (!Array.isArray(chars) || !chars.length) return charOffsetRef.value;
  for (let i = 0; i < chars.length; i++) {
    let startSec;
    if (Array.isArray(startsSec) && i < startsSec.length) startSec = Number(startsSec[i]);
    else if (Array.isArray(startsMs) && i < startsMs.length) startSec = Number(startsMs[i]) / 1000;
    else continue;
    if (!Number.isFinite(startSec)) continue;
    scheduleArr.push({ charIndex: charOffsetRef.value + i, startSec });
  }
  charOffsetRef.value += chars.length;
  return charOffsetRef.value;
}

// Drive `onCharProgress(charIndex)` from the audio's currentTime via rAF.
// Cheap — array index advances monotonically; we never rescan past entries.
function startProgressLoop(audio, schedule, onCharProgress, isStopped) {
  if (!onCharProgress || !schedule.length) return;
  let i = 0;
  let raf = null;
  const tick = () => {
    if (isStopped()) { if (raf) cancelAnimationFrame(raf); return; }
    const t = audio.currentTime;
    while (i < schedule.length && schedule[i].startSec <= t) {
      try { onCharProgress(schedule[i].charIndex, t); } catch { /* ignore */ }
      i++;
    }
    raf = requestAnimationFrame(tick);
  };
  raf = requestAnimationFrame(tick);
}

async function playWithTimestampsMSE(response, schedule, allChunks, {
  onStart, onFirstAudible, onEnd, onError, onBlob, onCharProgress, onAudioReady, onAlignment, signal, playbackOwner,
}) {
  let stopped = false;
  let unbindAbort = () => {};
  let firstAudibleFired = false;
  const ms = new MediaSource();
  const url = URL.createObjectURL(ms);
  const audio = createPlaybackAudio(url, playbackOwner);
  audio.preload = 'auto';
  audio.crossOrigin = 'anonymous';

  audio.onplay = () => { if (!stopped) onStart?.(); };
  audio.onplaying = () => {
    if (!stopped && !firstAudibleFired) { firstAudibleFired = true; onFirstAudible?.(); }
  };
  audio.onended = () => { if (stopped) return; stopped = true; unbindAbort(); URL.revokeObjectURL(url); onEnd?.(); };
  audio.onerror = (e) => { if (stopped) return; stopped = true; unbindAbort(); URL.revokeObjectURL(url); onError?.(e); };

  try {
    await new Promise((resolve, reject) => {
      const t = setTimeout(() => reject(new Error('mse_sourceopen_timeout')), 1500);
      ms.addEventListener('sourceopen', () => { clearTimeout(t); resolve(); }, { once: true });
      ms.addEventListener('error', () => { clearTimeout(t); reject(new Error('mse_open_failed')); }, { once: true });
    });
  } catch {
    URL.revokeObjectURL(url);
    return null;
  }

  let sourceBuffer;
  try { sourceBuffer = ms.addSourceBuffer('audio/mpeg'); }
  catch { URL.revokeObjectURL(url); return null; }

  const reader = response.body.getReader();
  const stop = () => {
    stopped = true;
    unbindAbort();
    try { audio.pause(); audio.currentTime = 0; } catch {}
    reader.cancel().catch(() => {});
    try { URL.revokeObjectURL(url); } catch {}
  };
  const onAbort = () => stop();
  unbindAbort = () => signal?.removeEventListener('abort', onAbort);
  signal?.addEventListener('abort', onAbort, { once: true });
  if (signal?.aborted) stop();
  try { onAudioReady?.(audio, stop); } catch {}
  if (stopped) return { audio, stop };
  requestAudioPlayback(audio, { onError, isStopped: () => stopped });
  startProgressLoop(audio, schedule, onCharProgress, () => stopped);
  const appends = createMseDrain(sourceBuffer, () => stopped);
  const charOffsetRef = { value: 0 };

  try {
    await readNDJSON(
      reader,
      (chunk) => { allChunks.push(chunk); appends.push(chunk); appends.drain(); },
      (al) => { if (!stopped) { pushAlignment(schedule, charOffsetRef, al); onAlignment?.(al); } },
    );
    while (!stopped && appends.busy()) {
      await new Promise((r) => setTimeout(r, 16));
    }
    if (!stopped && !appends.error()) {
      try { ms.endOfStream(); } catch { /* ignore */ }
    }
    if (appends.error()) {
      if (firstAudibleFired) {
        stop(); onError?.(appends.error());
        return { audio, stop, outcome: 'terminal_failure', error: appends.error() };
      }
      // Setup chunks already in `allChunks` — fall back to Blob path with
      // them. The reader is exhausted at this point, so we just rebuild
      // playback from the assembled Blob.
      try { audio.pause(); } catch {}
      unbindAbort();
      URL.revokeObjectURL(url);
      return await playFromAssembledChunks(allChunks, schedule, {
        onStart, onFirstAudible, onEnd, onError, onBlob, onCharProgress, onAudioReady, signal, playbackOwner,
      });
    }
  } catch (e) {
    stop();
    if (!signal?.aborted) onError?.(e);
    return { audio, stop, outcome: 'terminal_failure', error: e };
  }

  if (!stopped && onBlob) {
    try { onBlob(new Blob(allChunks, { type: 'audio/mpeg' })); }
    catch { /* downstream analysis is optional */ }
  }

  return {
    audio,
    stop,
  };
}

async function playWithTimestampsBuffered(response, schedule, allChunks, {
  onStart, onFirstAudible, onEnd, onError, onBlob, onCharProgress, onAudioReady, onAlignment, signal, playbackOwner,
}) {
  let stopped = false;
  const reader = response.body.getReader();
  const onAbort = () => { stopped = true; reader.cancel().catch(() => {}); };
  signal?.addEventListener('abort', onAbort, { once: true });
  if (signal?.aborted) onAbort();
  const charOffsetRef = { value: 0 };
  try {
    await readNDJSON(
      reader,
      (chunk) => { allChunks.push(chunk); },
      (al) => { if (!stopped) { pushAlignment(schedule, charOffsetRef, al); onAlignment?.(al); } },
    );
  } catch (e) { if (!signal?.aborted) onError?.(e); return null; }
  finally { signal?.removeEventListener('abort', onAbort); }
  if (stopped) return null;
  return await playFromAssembledChunks(allChunks, schedule, {
    onStart, onFirstAudible, onEnd, onError, onBlob, onCharProgress, onAudioReady, signal, playbackOwner,
  });
}

async function playFromAssembledChunks(allChunks, schedule, {
  onStart, onFirstAudible, onEnd, onError, onBlob, onCharProgress, onAudioReady, signal, playbackOwner,
}) {
  if (signal?.aborted) return null;
  let stopped = false;
  let unbindAbort = () => {};
  const blob = new Blob(allChunks, { type: 'audio/mpeg' });
  try { onBlob?.(blob); } catch { /* downstream analysis is optional */ }
  const url = URL.createObjectURL(blob);
  const audio = createPlaybackAudio(url, playbackOwner);
  audio.preload = 'auto';
  audio.crossOrigin = 'anonymous';
  audio.onplay = () => { if (!stopped) onStart?.(); };
  audio.onplaying = () => { if (!stopped) onFirstAudible?.(); };
  audio.onended = () => { if (stopped) return; stopped = true; unbindAbort(); URL.revokeObjectURL(url); onEnd?.(); };
  audio.onerror = (e) => { if (stopped) return; stopped = true; unbindAbort(); URL.revokeObjectURL(url); onError?.(e); };
  const stop = () => {
    stopped = true;
    unbindAbort();
    try { audio.pause(); audio.currentTime = 0; } catch {}
    URL.revokeObjectURL(url);
  };
  const onAbort = () => stop();
  unbindAbort = () => signal?.removeEventListener('abort', onAbort);
  signal?.addEventListener('abort', onAbort, { once: true });
  if (signal?.aborted) stop();
  try { onAudioReady?.(audio, stop); } catch {}
  if (!stopped) {
    startProgressLoop(audio, schedule, onCharProgress, () => stopped);
    requestAudioPlayback(audio, { onError, isStopped: () => stopped });
  }
  return { audio, stop };
}

// Continuation path when MSE drops mid-init: we already have `bufferedChunks`
// from the network reader, plus the unread reader still attached. Drain the
// rest into the same array, build a Blob, and play it like the buffered path.
async function replayBuffered({ onEnd, onError, onStart, onBlob, onFirstAudible, onAudioReady, playbackOwner, signal }, bufferedChunks, reader) {
  if (signal?.aborted) return null;
  let stopped = false;
  try {
    while (!stopped) {
      const { value, done } = await reader.read();
      if (done) break;
      bufferedChunks.push(value);
    }
  } catch (e) { if (!signal?.aborted) onError?.(e); return null; }

  if (stopped || signal?.aborted) return null;
  return startBlobPlayback(bufferedChunks, { onEnd, onError, onStart, onFirstAudible, onBlob, onAudioReady, playbackOwner, onStop: () => { stopped = true; }, isStopped: () => stopped });
}
