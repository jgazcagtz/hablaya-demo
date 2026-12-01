const SENTENCE_END_RE = /[.!?\u2026\u3002\uFF01\uFF1F\u061F\u06D4\u0964\u0965]/u;
const SENTENCE_BOUNDARY_RE = /[.!?\u2026\u3002\uFF01\uFF1F\u061F\u06D4\u0964\u0965](?:["'\u2019\u201D\u00BB\u300D\u300F\u3011\u3015\u3017\u3019\u301B)]*)?(?:\s+|$)/u;
const CJK_SENTENCE_BOUNDARY_RE = /[.!?\u2026\u3002\uFF01\uFF1F](?:["'\u2019\u201D\u00BB\u300D\u300F\u3011\u3015\u3017\u3019\u301B)]*)?/u;
const FULL_WIDTH_SENTENCE_BOUNDARY_RE = /[\u3002\uFF01\uFF1F](?:["'\u2019\u201D\u00BB\u300D\u300F\u3011\u3015\u3017\u3019\u301B)]*)?/u;
const CJK_LANGUAGE_RE = /^(?:ja|zh|ko)(?:-|$)/i;

function safeNow() {
  try { return performance.now(); } catch { return Date.now(); }
}

function abortError() {
  try { return new DOMException('Aborted', 'AbortError'); }
  catch {
    const error = new Error('Aborted');
    error.name = 'AbortError';
    return error;
  }
}

function linkAbortSignal(source, controller) {
  if (!source) return () => {};
  const abort = () => controller.abort(source.reason);
  if (source.aborted) abort();
  else source.addEventListener?.('abort', abort, { once: true });
  return () => source.removeEventListener?.('abort', abort);
}

function sentenceBoundaryWithIntl(text, language) {
  if (!globalThis.Intl?.Segmenter) return -1;
  try {
    const segmenter = new Intl.Segmenter(language || 'en', { granularity: 'sentence' });
    for (const part of segmenter.segment(text)) {
      const value = String(part.segment || '');
      if (!SENTENCE_END_RE.test(value)) continue;
      const end = Number(part.index) + value.length;
      if (end > 0) return end;
    }
  } catch { /* explicit punctuation fallback below */ }
  return -1;
}

function sentenceBoundaryFallback(text, language) {
  const spaced = SENTENCE_BOUNDARY_RE.exec(text);
  const unspaced = (CJK_LANGUAGE_RE.test(String(language || ''))
    ? CJK_SENTENCE_BOUNDARY_RE
    : FULL_WIDTH_SENTENCE_BOUNDARY_RE).exec(text);
  const match = !spaced
    ? unspaced
    : !unspaced || spaced.index <= unspaced.index
      ? spaced
      : unspaced;
  return match ? match.index + match[0].length : -1;
}

function fastChunkBoundary(text, language, targetChars, minChars) {
  if (text.length <= targetChars) return -1;
  const beforeTarget = text.slice(0, targetChars + 1);
  const whitespace = Math.max(
    beforeTarget.lastIndexOf(' '),
    beforeTarget.lastIndexOf('\n'),
    beforeTarget.lastIndexOf('\t'),
  );
  if (whitespace >= minChars) return whitespace + 1;
  if (CJK_LANGUAGE_RE.test(String(language || '')) && text.length >= targetChars + 12) {
    return targetChars;
  }
  return -1;
}

/**
 * Incrementally splits model output without treating an unfinished tail as a
 * sentence. The explicit fallback covers Arabic, Indic, CJK and full-width
 * punctuation even in browsers whose Intl.Segmenter implementation is partial.
 */
export function createVoiceSentenceChunker({
  language = 'en',
  targetChars = 96,
  minChars = 32,
} = {}) {
  let buffer = '';

  const take = (force = false) => {
    if (!buffer) return '';
    let end = sentenceBoundaryWithIntl(buffer, language);
    if (end < 0) end = sentenceBoundaryFallback(buffer, language);
    if (end < 0 && !force) end = fastChunkBoundary(buffer, language, targetChars, minChars);
    if (end < 0 && force) end = buffer.length;
    if (end <= 0) return '';
    const value = buffer.slice(0, end);
    buffer = buffer.slice(end);
    return value;
  };

  return {
    push(delta) {
      buffer += String(delta || '');
      const chunks = [];
      let chunk;
      while ((chunk = take(false))) chunks.push(chunk);
      return chunks;
    },
    flush() {
      const chunks = [];
      let chunk;
      while ((chunk = take(false))) chunks.push(chunk);
      if (buffer) chunks.push(take(true));
      return chunks;
    },
    pending() { return buffer; },
  };
}

/**
 * @typedef {Object} VoiceSpeechSegment
 * @property {string} id
 * @property {string} text
 * @property {string} language
 * @property {'target'|'native'} kind
 * @property {string=} translation
 * @property {Object=} alignment
 */

/** @returns {VoiceSpeechSegment} */
export function createVoiceSpeechSegment({ id, text, language, kind = 'target', translation, alignment } = {}) {
  const value = {
    id: String(id || ''),
    text: String(text || ''),
    language: String(language || ''),
    kind: kind === 'native' ? 'native' : 'target',
  };
  if (translation !== undefined) value.translation = String(translation || '');
  if (alignment !== undefined) value.alignment = alignment;
  return value;
}

async function cancelPreparedValue(value) {
  try {
    if (typeof value?.cancel === 'function') await value.cancel();
    else if (typeof value?.body?.cancel === 'function') await value.body.cancel();
  } catch { /* cancellation is best effort */ }
}

/**
 * Starts synthesis for exactly one future item when the current item begins
 * playback. Playback itself remains strictly ordered.
 */
export function createSynthesizeAheadQueue({
  prepare,
  play,
  cancelPrepared = cancelPreparedValue,
  signal,
  onError,
  lookahead = true,
} = {}) {
  if (typeof prepare !== 'function' || typeof play !== 'function') {
    throw new TypeError('prepare_and_play_required');
  }
  const controller = new AbortController();
  const unlinkAbort = linkAbortSignal(signal, controller);
  const records = new Set();
  let preparationGate = Promise.resolve();
  let playbackTail = Promise.resolve();
  let cancelled = controller.signal.aborted;

  const cancelPreparedRecords = () => {
    for (const record of records) {
      if (record.cancelRequested || !record.value || record.status === 'playing') continue;
      record.cancelRequested = true;
      Promise.resolve(cancelPrepared(record.value, record.item)).catch(() => {});
    }
  };
  const cancel = (reason = 'cancelled') => {
    if (cancelled) return;
    cancelled = true;
    controller.abort(reason);
    cancelPreparedRecords();
  };
  controller.signal.addEventListener('abort', () => {
    cancelled = true;
    cancelPreparedRecords();
  }, { once: true });

  const enqueue = (item) => {
    if (cancelled) return Promise.resolve(null);
    let releaseNextPreparation;
    let released = false;
    const nextPreparationGate = new Promise((resolve) => { releaseNextPreparation = resolve; });
    const release = () => {
      if (released) return;
      released = true;
      releaseNextPreparation();
    };
    const record = { item, value: null, status: 'preparing' };
    records.add(record);
    const prepared = preparationGate.then(async () => {
      if (controller.signal.aborted) throw abortError();
      const value = await prepare(item, { signal: controller.signal });
      record.value = value;
      record.status = 'prepared';
      if (controller.signal.aborted) {
        await cancelPrepared(value, item);
        throw abortError();
      }
      return value;
    });
    preparationGate = nextPreparationGate;

    const result = playbackTail.catch(() => null).then(async () => {
      let value;
      try {
        value = await prepared;
      } catch (error) {
        release();
        records.delete(record);
        if (error?.name !== 'AbortError') onError?.(error, item, 'prepare');
        return null;
      }
      if (lookahead) release();
      if (controller.signal.aborted) {
        await cancelPrepared(value, item);
        release();
        records.delete(record);
        return null;
      }
      record.status = 'playing';
      try {
        return await play(value, item, { signal: controller.signal });
      } catch (error) {
        if (error?.name !== 'AbortError') onError?.(error, item, 'play');
        return null;
      } finally {
        release();
        record.status = 'done';
        records.delete(record);
      }
    });
    playbackTail = result;
    return result;
  };

  return {
    enqueue,
    drain: () => playbackTail.catch(() => null),
    cancel,
    get cancelled() { return cancelled; },
    dispose() {
      cancel('disposed');
      unlinkAbort();
    },
  };
}

const RECEIPT_STATE_RANK = Object.freeze({ failed: 0, interrupted: 1, complete: 2 });

function growHeardText(current, next) {
  const before = String(current || '').trim();
  const after = String(next || '').trim();
  if (!before) return after;
  if (!after || after.length <= before.length) return before;
  if (after.startsWith(before)) return after;
  return before;
}

function strongerReceiptState(current, next) {
  const before = RECEIPT_STATE_RANK[current] ?? -1;
  const after = RECEIPT_STATE_RANK[next] ?? -1;
  return after > before ? next : current;
}

function receiptSignature(value) {
  return `${value.playbackState}\u0000${value.heardContent}`;
}

/**
 * Fire-and-forget, per-turn receipt coalescing. Enqueue never waits for the
 * network; later cumulative heard text and stronger terminal states supersede
 * older snapshots.
 */
export function createPlaybackReceiptQueue({
  send,
  retryDelaysMs = [0, 200, 600, 1200],
  wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  onError,
  maxTurns = 64,
} = {}) {
  if (typeof send !== 'function') throw new TypeError('receipt_sender_required');
  const turns = new Map();
  const completedTurns = new Map();
  let disposed = false;

  const run = async (turnKey, entry) => {
    if (entry.running || disposed) return;
    entry.running = true;
    try {
      while (!disposed) {
        const snapshot = { ...entry.latest };
        const signature = receiptSignature(snapshot);
        if (signature === entry.sentSignature) break;
        if (signature === entry.failedSignature) break;
        let sent = false;
        let lastError = null;
        for (const delayMs of retryDelaysMs) {
          if (disposed) break;
          if (delayMs > 0) await wait(delayMs);
          try {
            await send(snapshot);
            sent = true;
            break;
          } catch (error) {
            lastError = error;
            if (error?.retryable === false) break;
          }
        }
        if (!sent) {
          entry.failedSignature = signature;
          onError?.(lastError || new Error('playback_receipt_failed'), snapshot);
          break;
        }
        entry.failedSignature = '';
        entry.sentSignature = signature;
        if (entry.latest.playbackState === 'complete'
            && receiptSignature(entry.latest) === signature) {
          completedTurns.set(turnKey, Date.now());
          if (completedTurns.size > maxTurns) completedTurns.delete(completedTurns.keys().next().value);
          turns.delete(turnKey);
          break;
        }
      }
    } finally {
      entry.running = false;
      if (!disposed && turns.get(turnKey) === entry
          && receiptSignature(entry.latest) !== entry.sentSignature
          && receiptSignature(entry.latest) !== entry.failedSignature) {
        queueMicrotask(() => run(turnKey, entry));
      }
    }
  };

  const enqueue = (turnKey, value = {}) => {
    if (disposed || !turnKey) return;
    if (completedTurns.has(turnKey)) return;
    let entry = turns.get(turnKey);
    if (!entry) {
      if (turns.size >= maxTurns) turns.delete(turns.keys().next().value);
      entry = {
        latest: { ...value, heardContent: '', playbackState: 'failed' },
        sentSignature: '',
        failedSignature: '',
        running: false,
      };
      turns.set(turnKey, entry);
    }
    entry.latest = {
      ...entry.latest,
      ...value,
      heardContent: growHeardText(entry.latest.heardContent, value.heardContent),
      playbackState: strongerReceiptState(entry.latest.playbackState, value.playbackState),
    };
    void run(turnKey, entry);
  };

  return {
    enqueue,
    async whenIdle() {
      while ([...turns.values()].some((entry) => entry.running)) await wait(0);
    },
    dispose() {
      disposed = true;
      turns.clear();
      completedTurns.clear();
    },
  };
}

export function createAudioWatchdogs({
  firstAudioTimeoutMs = 6_000,
  playbackTimeoutMs = 60_000,
  onFirstAudioTimeout,
  onPlaybackTimeout,
} = {}) {
  let firstTimer = null;
  let playbackTimer = null;

  const clearFirst = () => {
    if (firstTimer !== null) clearTimeout(firstTimer);
    firstTimer = null;
  };
  const clearPlayback = () => {
    if (playbackTimer !== null) clearTimeout(playbackTimer);
    playbackTimer = null;
  };

  return {
    start() {
      clearFirst();
      if (Number(firstAudioTimeoutMs) > 0) {
        firstTimer = setTimeout(() => {
          firstTimer = null;
          onFirstAudioTimeout?.();
        }, Number(firstAudioTimeoutMs));
      }
    },
    markAudible() {
      clearFirst();
      clearPlayback();
      if (Number(playbackTimeoutMs) > 0) {
        playbackTimer = setTimeout(() => {
          playbackTimer = null;
          onPlaybackTimeout?.();
        }, Number(playbackTimeoutMs));
      }
    },
    finish() {
      clearFirst();
      clearPlayback();
    },
    cancel() {
      clearFirst();
      clearPlayback();
    },
  };
}

// iPhone Safari has no MediaSource: whole TTS segments buffer before first
// sound, so fetch + download needs a larger budget than MSE streaming.
export function firstAudioBudgetMs({ hasMediaSource, streamingMs = 5_000, bufferedMs = 12_000 } = {}) {
  return hasMediaSource ? streamingMs : bufferedMs;
}

// The fallback VAD is torn down when realtime STT activates, so nothing in the
// session proves the socket can actually hear the learner. Sustained mic
// energy with no partial transcript means a deaf recognizer (observed on iOS
// worklet/ScriptProcessor paths) — the owner fails over to the recorder
// fallback instead of stranding the learner on a "Live" meter that never hears.
export function createRealtimeDeafnessGuard({
  rmsThreshold = 0.03,
  graceMs = 6_000,
  sustainMs = 1_500,
  partialWindowMs = 4_000,
  gapRearmMs = 800,
  now = Date.now,
} = {}) {
  let speechSince = null;
  let activatedAt = null;
  let lastPartialAt = 0;
  return {
    // Call when the realtime recognizer (re)activates.
    activate(at = now()) {
      activatedAt = at;
      speechSince = null;
    },
    // Call whenever a realtime partial transcript arrives.
    notePartial(at = now()) {
      lastPartialAt = at;
    },
    sample(rms, at = now()) {
      if (activatedAt === null) return false;
      if (rms <= rmsThreshold) {
        // Re-arm unless the dip was a micro-pause inside continuous speech.
        if (speechSince !== null && at - speechSince > gapRearmMs) speechSince = null;
        return false;
      }
      speechSince ??= at;
      if (at - speechSince < sustainMs) return false;
      if (at - activatedAt < graceMs) return false;
      if (at - lastPartialAt < partialWindowMs) return false;
      speechSince = null;
      return true;
    },
  };
}

export function createVoiceLatencyTracker({ now = safeNow, startedAt = now() } = {}) {
  const metrics = {
    sttMs: null,
    modelMs: null,
    firstAudioMs: null,
    maxGapMs: 0,
    audioEndMs: null,
    microphoneRearmedMs: null,
  };
  let previousAudioEndAt = null;
  let committedAtMs = null;
  let requestAt = null;
  const stages = {};
  const ttsStarts = new Map();

  const elapsed = (at = now()) => Math.max(0, at - startedAt);
  const rounded = (value) => (Number.isFinite(value) ? Math.round(value) : undefined);
  return {
    markStt({ speechEndedAt, committedAt = now() } = {}) {
      committedAtMs = committedAt;
      if (Number.isFinite(speechEndedAt)) metrics.sttMs = Math.max(0, committedAt - speechEndedAt);
    },
    markRequest(at = now()) { requestAt ??= at; },
    markFirstToken(at = now()) {
      if (requestAt !== null) stages.request_first_token_ms ??= Math.max(0, at - requestAt);
    },
    markServerTiming(timing = {}) {
      for (const [key, name] of Object.entries({ serverPreparationMs: 'server_preparation_ms', providerHeadersMs: 'provider_headers_ms', providerFirstTokenMs: 'provider_first_token_ms', providerCompleteMs: 'provider_complete_ms' })) {
        if (typeof timing[key] === 'number' && Number.isFinite(timing[key]) && timing[key] >= 0) stages[name] = timing[key];
      }
    },
    markTtsStarted(id, at = now()) { ttsStarts.set(id, at); },
    markTtsFirstByte(id, at = now()) {
      if (ttsStarts.has(id)) stages.tts_first_byte_ms ??= Math.max(0, at - ttsStarts.get(id));
      ttsStarts.delete(id);
    },
    markModelComplete(at = now()) { if (metrics.modelMs === null) metrics.modelMs = elapsed(at); },
    markFirstAudible(at = now()) {
      if (metrics.firstAudioMs === null) metrics.firstAudioMs = elapsed(at);
      if (committedAtMs !== null) stages.committed_to_audio_ms ??= Math.max(0, at - committedAtMs);
      if (previousAudioEndAt !== null) metrics.maxGapMs = Math.max(metrics.maxGapMs, at - previousAudioEndAt);
    },
    markAudioEnd(at = now()) {
      previousAudioEndAt = at;
      metrics.audioEndMs = elapsed(at);
    },
    markMicrophoneRearmed(at = now()) {
      metrics.microphoneRearmedMs = elapsed(at);
      if (previousAudioEndAt !== null) stages.microphone_rearm_delay_ms = Math.max(0, at - previousAudioEndAt);
    },
    summary() {
      return {
        stt_ms: rounded(metrics.sttMs),
        model_ms: rounded(metrics.modelMs),
        first_audio_ms: rounded(metrics.firstAudioMs),
        max_gap_ms: rounded(metrics.maxGapMs),
        audio_end_ms: rounded(metrics.audioEndMs),
        microphone_rearmed_ms: rounded(metrics.microphoneRearmedMs),
        ...Object.fromEntries(Object.entries(stages).map(([key, value]) => [key, rounded(value)])),
      };
    },
  };
}
