// ElevenLabs Realtime Scribe browser client.
// The server mints a single-use token; this module keeps the API key out of
// the browser while streaming PCM16 chunks over the WebSocket API.

import { normalizeVisibleText } from '/lib/text-normalize.js';

const REALTIME_STT_ENDPOINT = 'wss://api.elevenlabs.io/v1/speech-to-text/realtime';
const TARGET_SAMPLE_RATE = 16000;
const DEFAULT_AUDIO_CONTEXT_RUNNING_TIMEOUT_MS = 1500;
const DEFAULT_READY_TIMEOUT_MS = 8000;
const WORKLET_NAME = 'hablaya-realtime-scribe-pump';
const WORKLET_MODULE_URL = typeof __HABLAYA_REALTIME_STT_WORKLET_URL__ !== 'undefined'
  ? __HABLAYA_REALTIME_STT_WORKLET_URL__
  : new URL('./realtimeSttWorklet.js', import.meta.url).href;

export function realtimeScribeWorkletUrl() {
  return WORKLET_MODULE_URL;
}

export function audioWorkletFallbackReason(error, {
  audioWorkletAvailable = true,
  nodeAvailable = true,
} = {}) {
  if (!audioWorkletAvailable) return 'audio_worklet_unavailable';
  if (!nodeAvailable) return 'audio_worklet_node_unavailable';
  const name = String(error?.name || '').toLowerCase();
  if (name === 'securityerror') return 'audio_worklet_security_restriction';
  if (name === 'notsupportederror') return 'audio_worklet_not_supported';
  if (name === 'aborterror') return 'audio_worklet_load_aborted';
  return 'audio_worklet_initialization_failed';
}

function clientError(message, code, cause) {
  const err = new Error(message);
  err.code = code || message;
  if (cause) err.cause = cause;
  return err;
}

function audioContextCtor() {
  if (typeof window === 'undefined') return null;
  return window.AudioContext || window.webkitAudioContext || null;
}

function audioWorkletNodeCtor() {
  if (typeof window === 'undefined') return null;
  return window.AudioWorkletNode || (typeof AudioWorkletNode === 'function' ? AudioWorkletNode : null);
}

function bytesToBase64(bytes) {
  if (typeof btoa === 'function') {
    let binary = '';
    const chunk = 0x8000;
    for (let i = 0; i < bytes.length; i += chunk) {
      binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
    }
    return btoa(binary);
  }
  if (typeof Buffer !== 'undefined') return Buffer.from(bytes).toString('base64');
  throw new Error('base64_unavailable');
}

export function downsampleFloat32(input, inputSampleRate, outputSampleRate = TARGET_SAMPLE_RATE) {
  if (!input || !input.length) return new Float32Array(0);
  if (!inputSampleRate || inputSampleRate === outputSampleRate) return new Float32Array(input);
  if (inputSampleRate < outputSampleRate) return new Float32Array(input);
  const ratio = inputSampleRate / outputSampleRate;
  const length = Math.max(1, Math.round(input.length / ratio));
  const out = new Float32Array(length);
  if (Number.isInteger(ratio)) {
    for (let i = 0; i < length; i += 1) {
      const start = i * ratio;
      const end = Math.min(input.length, start + ratio);
      let sum = 0;
      let count = 0;
      for (let j = start; j < end; j += 1) {
        sum += input[j];
        count += 1;
      }
      out[i] = count ? sum / count : input[start] || 0;
    }
    return out;
  }
  // Non-integer ratios (48k/44.1k phone mics): box windows drift against the
  // source and alias speech energy; linear interpolation stays anti-aliased
  // enough for 16 kHz STT without a pre-pass filter.
  for (let i = 0; i < length; i += 1) {
    const center = (i + 0.5) * ratio - 0.5;
    const left = Math.max(0, Math.floor(center));
    const right = Math.min(input.length - 1, left + 1);
    const t = Math.min(1, Math.max(0, center - left));
    out[i] = input[left] * (1 - t) + input[right] * t;
  }
  return out;
}

export function pcm16Base64(float32) {
  const buffer = new ArrayBuffer(float32.length * 2);
  const view = new DataView(buffer);
  for (let i = 0; i < float32.length; i += 1) {
    const s = Math.max(-1, Math.min(1, float32[i] || 0));
    view.setInt16(i * 2, s < 0 ? s * 0x8000 : s * 0x7fff, true);
  }
  return bytesToBase64(new Uint8Array(buffer));
}

function eventText(data) {
  if (!data || typeof data !== 'object') return '';
  const candidates = [
    data.text,
    data.transcript,
    data.partial,
    data.final,
    data.committed_transcript,
    data?.transcript?.text,
  ];
  return normalizeVisibleText(candidates.find((v) => typeof v === 'string' && v.trim()) || '', { trim: true });
}

export async function awaitAudioContextRunning(ctx, {
  timeoutMs = DEFAULT_AUDIO_CONTEXT_RUNNING_TIMEOUT_MS,
} = {}) {
  if (!ctx) return false;
  if (ctx.state === 'running') return true;
  let timer = null;
  const boundedTimeout = Math.max(100, Math.min(5000, Number(timeoutMs) || DEFAULT_AUDIO_CONTEXT_RUNNING_TIMEOUT_MS));
  try {
    const resumed = await Promise.race([
      Promise.resolve().then(() => ctx.resume?.()).then(() => ctx.state === 'running'),
      new Promise((resolve) => {
        timer = setTimeout(() => resolve(false), boundedTimeout);
      }),
    ]);
    return resumed === true && ctx.state === 'running';
  } catch {
    return false;
  } finally {
    if (timer) clearTimeout(timer);
  }
}

function eventLanguage(data) {
  if (!data || typeof data !== 'object') return '';
  return String(
    data.language_code
    || data.language
    || data.detected_language
    || data.detected_language_code
    || '',
  ).trim().toLowerCase();
}

function isDelayedMetadataEvent(messageType) {
  if (!messageType.includes('transcript')) return false;
  return messageType.includes('with_timestamp')
    || messageType.includes('language_detection')
    || messageType.includes('detected_language');
}

export function parseRealtimeScribeEvent(data) {
  const messageType = String(data?.message_type || data?.type || data?.event || '').toLowerCase();
  const text = eventText(data);
  if (messageType.includes('partial')) return { kind: 'partial', text, raw: data };
  if (isDelayedMetadataEvent(messageType)) {
    return {
      kind: 'metadata',
      text,
      language: eventLanguage(data),
      languageProbability: data?.language_probability !== null
        && data?.language_probability !== undefined
        && Number.isFinite(Number(data.language_probability))
        ? Number(data.language_probability)
        : null,
      words: Array.isArray(data?.words) ? data.words : [],
      messageType,
      raw: data,
    };
  }
  if (messageType.includes('committed') || messageType.includes('final')) return { kind: 'final', text, raw: data };
  // invalid_request / session_time_limit_exceeded previously fell through as
  // kind:'other' and were ignored, leaving the session deaf until watchdogs.
  if (messageType.includes('error') || messageType.includes('quota') || messageType.includes('throttled')
      || messageType.includes('limited') || messageType.includes('overflow') || messageType.includes('exhausted')
      || messageType.includes('unaccepted') || messageType.includes('input')
      || messageType.includes('invalid_request') || messageType.includes('session_time_limit')) {
    return { kind: 'error', code: messageType || 'scribe_error', text, raw: data };
  }
  return { kind: 'other', text, raw: data };
}

function normalizeRealtimeLanguage(language) {
  const value = String(language || '').trim().toLowerCase();
  return /^[a-z]{2,3}$/.test(value) ? value : '';
}

// turn_prediction (scribe v3 live) commits turns server-side for speakers who
// pause mid-sentence; gated behind the server-minted token policy.
const COMMIT_STRATEGY_VALUES = new Set(['vad', 'manual', 'turn_prediction']);

export function realtimeScribeParams({
  token,
  language = 'en',
  secondaryLanguages = [],
  includeLanguageDetection = false,
  includeTimestamps = true,
  strictLanguage = false,
  model = 'scribe_v2_realtime',
  endpointSilenceMs = 550,
  commitStrategy = 'vad',
} = {}) {
  const primaryLanguage = normalizeRealtimeLanguage(language) || 'en';
  const commitStrategyValue = COMMIT_STRATEGY_VALUES.has(commitStrategy) ? commitStrategy : 'vad';
  const params = new URLSearchParams({
    model_id: model,
    token,
    include_timestamps: String(includeTimestamps !== false),
    audio_format: 'pcm_16000',
    language_code: primaryLanguage,
    commit_strategy: commitStrategyValue,
    vad_silence_threshold_secs: String(Math.max(300, Math.min(3000, Number(endpointSilenceMs) || 550)) / 1000),
    vad_threshold: '0.35',
    min_speech_duration_ms: '80',
    min_silence_duration_ms: '180',
  });
  if (!strictLanguage) {
    const uniqueSecondary = [...new Set(
      (Array.isArray(secondaryLanguages) ? secondaryLanguages : [secondaryLanguages])
        .map(normalizeRealtimeLanguage)
        .filter((code) => code && code !== primaryLanguage),
    )].slice(0, 3);
    for (const code of uniqueSecondary) params.append('secondary_languages', code);
    if (includeLanguageDetection) params.set('include_language_detection', 'true');
  }
  return params;
}

export function createRealtimeScribeClient({
  stream,
  token,
  audioContext = null,
  language = 'en',
  secondaryLanguages = [],
  includeLanguageDetection = false,
  includeTimestamps = true,
  strictLanguage = false,
  model = 'scribe_v2_realtime',
  endpointSilenceMs = 550,
  commitStrategy = 'vad',
  preRollMs = 400,
  initiallyPaused = false,
  onOpen,
  onPartial,
  onFinal,
  onMetadata,
  onAudioChunk,
  onAudioFallback,
  onError,
  onClose,
  readyTimeoutMs = DEFAULT_READY_TIMEOUT_MS,
} = {}) {
  const sharedAudioContext = audioContext && audioContext.state !== 'closed'
    ? audioContext
    : null;
  const AudioCtx = sharedAudioContext ? null : audioContextCtor();
  if (!sharedAudioContext && !AudioCtx) throw clientError('audio_context_unavailable', 'audio_context_unavailable');
  if (typeof WebSocket !== 'function') throw clientError('websocket_unavailable', 'websocket_unavailable');
  if (!stream) throw clientError('mic_stream_required', 'mic_stream_required');
  if (!token) throw clientError('realtime_token_required', 'realtime_token_required');

  const params = realtimeScribeParams({
    token,
    language,
    secondaryLanguages,
    includeLanguageDetection,
    includeTimestamps,
    strictLanguage,
    model,
    endpointSilenceMs,
    commitStrategy,
  });

  let socket;
  try {
    socket = new WebSocket(`${REALTIME_STT_ENDPOINT}?${params.toString()}`);
  } catch (err) {
    throw clientError('realtime_stt_socket_blocked', 'socket_blocked', err);
  }
  let ctx = null;
  let ownsAudioContext = false;
  let src = null;
  let processor = null;
  let processorSink = null;
  let closed = false;
  let paused = initiallyPaused;
  let preRoll = [];
  let preRollSamples = 0;
  let opened = false;
  let failed = false;
  let resolveReady;
  let rejectReady;
  let readyTimer = null;
  const ready = new Promise((resolve, reject) => {
    resolveReady = resolve;
    rejectReady = reject;
  });

  function clearReadyTimer() {
    if (readyTimer === null) return;
    clearTimeout(readyTimer);
    readyTimer = null;
  }

  function cleanupAudio() {
    if (processor) {
      try { processor.port?.postMessage?.({ type: 'stop' }); } catch {}
      try { processor.port?.close?.(); } catch {}
      try { processor.disconnect(); } catch {}
      processor.onaudioprocess = null;
      if (processor.port) processor.port.onmessage = null;
      processor = null;
    }
    if (processorSink) {
      try { processorSink.disconnect(); } catch {}
      processorSink = null;
    }
    if (src) {
      try { src.disconnect(); } catch {}
      src = null;
    }
    if (ctx && ownsAudioContext) {
      try { ctx.close(); } catch {}
    }
    ctx = null;
    ownsAudioContext = false;
  }

  function fail(err) {
    if (closed || failed) return;
    failed = true;
    clearReadyTimer();
    cleanupAudio();
    if (!opened && rejectReady) rejectReady(err);
    try { onError?.(err); } catch {}
  }

  const timeoutMs = Number(readyTimeoutMs);
  if (Number.isFinite(timeoutMs) && timeoutMs > 0) {
    readyTimer = setTimeout(() => {
      const err = clientError('realtime_stt_ready_timeout', 'ready_timeout');
      fail(err);
      try {
        if (socket.readyState === WebSocket.OPEN
          || socket.readyState === WebSocket.CONNECTING) socket.close();
      } catch {}
    }, timeoutMs);
  }

  function sendAudioChunk(input) {
    if (closed || socket.readyState !== WebSocket.OPEN) return;
    const pcm = downsampleFloat32(input, ctx?.sampleRate || TARGET_SAMPLE_RATE, TARGET_SAMPLE_RATE);
    if (!pcm.length) return;
    if (paused) {
      preRoll.push(pcm);
      preRollSamples += pcm.length;
      const maxSamples = TARGET_SAMPLE_RATE * Math.max(0, Math.min(600, preRollMs)) / 1000;
      while (preRollSamples > maxSamples && preRoll.length) preRollSamples -= preRoll.shift().length;
      return;
    }
    const audioBase64 = pcm16Base64(pcm);
    socket.send(JSON.stringify({
      message_type: 'input_audio_chunk',
      audio_base_64: audioBase64,
      sample_rate: TARGET_SAMPLE_RATE,
    }));
    try {
      onAudioChunk?.({
        pcm16Base64: audioBase64,
        sampleRate: TARGET_SAMPLE_RATE,
        byteLength: pcm.length * 2,
      });
    } catch {}
  }

  async function startWorkletPump() {
    const WorkletNode = audioWorkletNodeCtor();
    if (!ctx.audioWorklet || !WorkletNode) return false;

    await ctx.audioWorklet.addModule(WORKLET_MODULE_URL);
    let node = null;
    let sink = null;
    try {
      node = new WorkletNode(ctx, WORKLET_NAME, {
        numberOfInputs: 1,
        numberOfOutputs: 1,
        outputChannelCount: [1],
        processorOptions: { bufferSize: 2048 },
      });
      node.port.onmessage = (ev) => {
        const audio = ev.data?.type === 'audio' ? ev.data.audio : null;
        if (audio?.length) sendAudioChunk(audio);
      };
      sink = ctx.createGain();
      sink.gain.value = 0;
      src.connect(node);
      node.connect(sink);
      sink.connect(ctx.destination);
    } catch (err) {
      try { node?.disconnect?.(); } catch {}
      try { node?.port?.close?.(); } catch {}
      try { sink?.disconnect?.(); } catch {}
      throw err;
    }
    processor = node;
    processorSink = sink;
    return true;
  }

  function startScriptProcessorPump() {
    processor = ctx.createScriptProcessor(2048, 1, 1);
    processor.onaudioprocess = (ev) => {
      const out = ev.outputBuffer?.getChannelData?.(0);
      if (out) out.fill(0);
      sendAudioChunk(ev.inputBuffer.getChannelData(0));
    };
    src.connect(processor);
    processor.connect(ctx.destination);
  }

  async function startAudioPump() {
    if (sharedAudioContext) {
      ctx = sharedAudioContext;
    } else {
      try { ctx = new AudioCtx({ sampleRate: TARGET_SAMPLE_RATE }); }
      catch { ctx = new AudioCtx(); }
      ownsAudioContext = true;
    }
    const running = await awaitAudioContextRunning(ctx);
    if (!running) throw clientError('audio_context_not_running', 'audio_context_blocked');
    src = ctx.createMediaStreamSource(stream);
    const WorkletNode = audioWorkletNodeCtor();
    let fallbackReason = '';
    try {
      if (await startWorkletPump()) return;
      fallbackReason = audioWorkletFallbackReason(null, {
        audioWorkletAvailable: Boolean(ctx.audioWorklet),
        nodeAvailable: Boolean(WorkletNode),
      });
    } catch (error) {
      fallbackReason = audioWorkletFallbackReason(error, {
        audioWorkletAvailable: Boolean(ctx.audioWorklet),
        nodeAvailable: Boolean(WorkletNode),
      });
    }
    try {
      onAudioFallback?.({
        from: 'audio_worklet',
        to: 'script_processor',
        reason: fallbackReason || 'audio_worklet_initialization_failed',
      });
    } catch {}
    startScriptProcessorPump();
  }

  socket.addEventListener('open', async () => {
    try {
      await startAudioPump();
      if (closed || socket.readyState !== WebSocket.OPEN) return;
      opened = true;
      clearReadyTimer();
      resolveReady?.();
      onOpen?.();
    } catch (err) {
      fail(err);
    }
  });

  socket.addEventListener('message', (ev) => {
    let data = null;
    try { data = JSON.parse(ev.data); } catch { return; }
    const parsed = parseRealtimeScribeEvent(data);
    if (parsed.kind === 'partial') onPartial?.(parsed.text, parsed.raw);
    else if (parsed.kind === 'final') onFinal?.(parsed.text, parsed.raw);
    else if (parsed.kind === 'metadata') {
      onMetadata?.({
        text: parsed.text,
        language: parsed.language,
        languageProbability: parsed.languageProbability,
        words: parsed.words,
        messageType: parsed.messageType,
      }, parsed.raw);
    } else if (parsed.kind === 'error') {
      const err = new Error(parsed.text || parsed.code || 'realtime_stt_error');
      err.code = parsed.code || 'realtime_stt_error';
      err.raw = parsed.raw;
      fail(err);
    }
  });

  socket.addEventListener('error', () => {
    fail(clientError('realtime_stt_socket_error', 'socket_error'));
  });

  socket.addEventListener('close', (ev = {}) => {
    clearReadyTimer();
    cleanupAudio();
    if (!closed && !opened && !failed) {
      const err = clientError('realtime_stt_socket_closed', 'socket_closed');
      failed = true;
      rejectReady?.(err);
    }
    try {
      onClose?.({
        opened,
        failed,
        intentional: closed,
        code: ev.code || 0,
        reason: ev.reason || '',
        wasClean: !!ev.wasClean,
      });
    } catch {}
  });

  return {
    ready,
    pause() { paused = true; preRoll = []; preRollSamples = 0; },
    commit() {
      if (closed || paused || socket.readyState !== WebSocket.OPEN) return false;
      // A short silence frame flushes already streamed speech without repeating it.
      socket.send(JSON.stringify({ message_type: 'input_audio_chunk', audio_base_64: pcm16Base64(new Float32Array(160)), sample_rate: TARGET_SAMPLE_RATE, commit: true }));
      return true;
    },
    resume({ includePreRoll = false } = {}) {
      paused = false;
      if (includePreRoll && socket.readyState === WebSocket.OPEN) {
        for (const pcm of preRoll) {
          socket.send(JSON.stringify({ message_type: 'input_audio_chunk', audio_base_64: pcm16Base64(pcm), sample_rate: TARGET_SAMPLE_RATE }));
        }
      }
      preRoll = [];
      preRollSamples = 0;
      if (ctx?.state !== 'running') {
        return awaitAudioContextRunning(ctx).then((running) => {
          if (!running) fail(clientError('audio_context_not_running', 'audio_context_blocked'));
          return running;
        });
      }
      return Promise.resolve(true);
    },
    stop() {
      closed = true;
      paused = true;
      preRoll = []; preRollSamples = 0;
      clearReadyTimer();
      cleanupAudio();
      try { if (socket.readyState === WebSocket.OPEN || socket.readyState === WebSocket.CONNECTING) socket.close(); } catch {}
    },
    get paused() { return paused; },
    get readyState() { return socket.readyState; },
  };
}
