// One gesture-activated media element per Voice session. Network transport and
// synthesis stay in audio.js; a blocked output keeps its prepared source here.
// ≥500 ms of digital silence (600 ms @ 8 kHz 8-bit mono), precomputed. The old
// 0.5 ms clip made Safari leave play() pending forever — sub-~100 ms clips
// never settle their promise — which dead-ended elementDirect activation on
// iOS. A clip long enough to actually start fires playing/timeupdate/ended
// like any real source, so the element itself can prove activation. Keeping
// the data: URI prefix preserves the playback-metrics convention where the
// prime clip is not counted as a "play"; pure silence gzips to ~96 B.
const PRIME_AUDIO = 'data:audio/wav;base64,UklGRuQSAABXQVZFZm10IBAAAAABAAEAQB8AAEAfAAABAAgAZGF0YcASAACAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgIA=';

const owners = new WeakMap();

export function createPlaybackAudio(url, owner) {
  return owner ? owner.createAudio(url) : new Audio(url);
}

export function requestAudioPlayback(audio, { onError, isStopped } = {}) {
  if (isStopped?.()) return;
  const owner = owners.get(audio);
  if (owner) return owner.play({ onError, isStopped });
  try {
    Promise.resolve(audio.play()).catch((error) => { if (!isStopped?.()) onError?.(error); });
  } catch (error) { if (!isStopped?.()) onError?.(error); }
}

export function createVoiceAudioOutput({ context, elementDirect = false, onBlocked, onRecovered, onActivationResult, document: doc = globalThis.document, window: win = globalThis.window } = {}) {
  const audio = new Audio();
  audio.preload = 'auto';
  audio.setAttribute?.('playsinline', '');
  let disposed = false;
  let record = null;
  let generation = 0;
  let activation = null;
  let foregroundRequired = false;
  let contextRouted = false;
  // elementDirect: the element is NOT routed through the AudioContext (iOS
  // silent-switch fix), so tutor audibility never depends on the context —
  // iOS suspends contexts on lock/interruptions/silent switch and a resume
  // can fail even inside a gesture. The context is still resumed best-effort
  // for the mic analyser, but no block state may hang on it.
  const contextGatesOutput = elementDirect !== true;

  const notifyBlocked = (reason) => {
    if (disposed) return;
    if (record?.blocked) return;
    if (record) {
      record.blocked = true;
      record.callbacks.onPlaybackBlocked?.(reason);
      try { audio.pause(); } catch {}
    }
    onBlocked?.({ reason, state: context?.state || 'unavailable', retained: !!record });
  };
  const clearRecord = () => {
    if (!record) return;
    clearInterval(record.timer);
    record.signal?.removeEventListener('abort', record.abort);
    record = null;
  };
  const sample = (ending = false) => {
    const current = record;
    if (!current || disposed || current.blocked) return false;
    const time = Number(audio.currentTime) || 0;
    const contextAdvanced = !contextRouted || typeof context?.currentTime !== 'number' || context.currentTime > current.contextTime + 0.001;
    const outputReady = !audio.muted && audio.volume !== 0 && (elementDirect || !context || context.state === 'running') && contextAdvanced;
    if (outputReady && (!audio.paused || ending) && time > current.lastTime + 0.001) {
      current.lastTime = time;
      current.contextTime = Number(context?.currentTime) || 0;
      current.progressAt = Date.now();
      if (!current.started || current.resuming) {
        const first = !current.started;
        current.started = true;
        current.resuming = false;
        current.callbacks.onStart?.();
        if (first) current.callbacks.onFirstAudible?.();
      }
      return true;
    }
    if (contextGatesOutput && context && context.state !== 'running') notifyBlocked('context_interrupted');
    else if (current.started && (audio.paused || audio.muted || audio.volume === 0) && !ending) notifyBlocked('output_paused');
    else if (Date.now() - current.progressAt >= 3500 && !ending) notifyBlocked('output_stalled');
    return false;
  };
  const onContextState = () => {
    if (disposed || !contextGatesOutput || context?.state === 'running') return;
    foregroundRequired = true;
    notifyBlocked('context_interrupted');
  };
  const onVisibility = () => {
    if (doc?.visibilityState === 'hidden') {
      foregroundRequired = true;
      if (record) notifyBlocked('page_hidden');
    } else if (foregroundRequired) notifyBlocked('foreground');
  };
  const onPageShow = () => { if (foregroundRequired) notifyBlocked('foreground'); };
  context?.addEventListener?.('statechange', onContextState);
  doc?.addEventListener?.('visibilitychange', onVisibility);
  win?.addEventListener?.('pageshow', onPageShow);

  const owner = {
    get audio() { return audio; },
    get needsGesture() { return !!record?.blocked || foregroundRequired; },
    get retained() { return !!record; },
    setContextRouting(routed) { contextRouted = Boolean(routed); },
    createAudio(url) {
      clearRecord();
      generation += 1;
      audio.onplay = audio.onplaying = audio.onended = audio.onerror = null;
      try { audio.pause(); } catch {}
      audio.src = url;
      audio.muted = false;
      return audio;
    },
    play({ onError, isStopped } = {}) {
      if (disposed || isStopped?.()) return;
      const requestedGeneration = generation;
      try {
        Promise.resolve(audio.play()).catch((error) => {
          if (disposed || generation !== requestedGeneration || isStopped?.()) return;
          if (error?.name === 'NotAllowedError') notifyBlocked('autoplay_blocked');
          else onError?.(error);
        });
      } catch (error) {
        if (error?.name === 'NotAllowedError') notifyBlocked('autoplay_blocked');
        else onError?.(error);
      }
    },
    // Invoke directly inside a click handler, before any await. Both resume and
    // play must receive the gesture, including when reusing a prepared source.
    activate() {
      if (disposed) return Promise.resolve(false);
      if (activation) return activation;
      const pending = record;
      const requestedGeneration = generation;
      if (!pending) audio.src = PRIME_AUDIO;
      audio.muted = false;
      const startedAt = Date.now();
      let playOutcome = 'pending';
      let playError = null;
      let resumed;
      let played;
      try { resumed = context?.state === 'running' ? Promise.resolve() : Promise.resolve(context?.resume?.()); }
      catch (error) { resumed = Promise.reject(error); }
      if (elementDirect) resumed = resumed.catch(() => false);
      try {
        played = Promise.resolve(audio.play()).then(
          () => { playOutcome = 'resolved'; },
          (error) => { playOutcome = 'rejected'; playError = error; throw error; },
        );
      } catch (error) {
        playOutcome = 'rejected';
        playError = error;
        played = Promise.reject(error);
      }

      let readySignal;
      let timeoutMs;
      if (elementDirect) {
        // The element IS the output and iOS may leave play() pending or the
        // context suspended forever: gate on the element, not on promises.
        // Activation is proven by a settled play() or any playback signal
        // (playing/timeupdate/ended); only a hard autoplay rejection or an
        // element error refutes it. After a 3 s quiet window with neither,
        // resolve optimistically — a wrong guess still has the
        // autoplay_blocked tap-to-continue path as a safety net.
        timeoutMs = 3000;
        readySignal = new Promise((resolve) => {
          const events = ['playing', 'timeupdate', 'ended'];
          let settled = false;
          const done = (value) => {
            if (settled) return;
            settled = true;
            for (const type of events) audio.removeEventListener(type, onProgress);
            audio.removeEventListener('error', onFail);
            resolve(value);
          };
          const onProgress = () => done(true);
          const onFail = () => done(false);
          for (const type of events) audio.addEventListener(type, onProgress, { once: true });
          audio.addEventListener('error', onFail, { once: true });
          played.then(() => done(true), (error) => {
            const name = error?.name || '';
            done(name === 'NotAllowedError' || name === 'NotSupportedError' ? false : true);
          });
        });
      } else {
        timeoutMs = 1500;
        readySignal = Promise.all([resumed, played]).then(() => !context || context.state === 'running');
      }
      let timeout;
      activation = Promise.race([
        readySignal,
        new Promise((resolve) => { timeout = setTimeout(() => resolve(elementDirect), timeoutMs); }),
      ]).catch(() => false).then((ready) => {
        if (disposed || generation !== requestedGeneration) return false;
        if (ready) {
          foregroundRequired = false;
          if (pending && record === pending) {
            pending.blocked = false;
            pending.resuming = true;
            pending.lastTime = Number(audio.currentTime) || 0;
            pending.contextTime = Number(context?.currentTime) || 0;
            pending.progressAt = Date.now();
            pending.callbacks.onPlaybackResumed?.();
          } else { try { audio.pause(); } catch {} }
          onRecovered?.({ retained: !!pending });
        } else notifyBlocked('activation_failed');
        onActivationResult?.({
          mode: elementDirect ? 'elementDirect' : 'routed',
          play: playOutcome,
          playError: playError ? String(playError.name || playError.message || 'error').slice(0, 80) : '',
          elapsedMs: Date.now() - startedAt,
          readyState: audio.readyState,
          networkState: audio.networkState,
          mediaErrorCode: audio.error?.code ?? null,
          contextState: context?.state || 'unavailable',
        });
        return ready;
      }).finally(() => { clearTimeout(timeout); activation = null; });
      return activation;
    },
    callbacks(callbacks = {}) {
      let callbackRecord = null;
      return {
        ...callbacks,
        playbackOwner: owner,
        onStart() {},
        onFirstAudible() { if (record === callbackRecord) sample(); },
        onAudioReady(element, stop) {
          if (callbacks.signal?.aborted || disposed) { stop?.(); return; }
          clearRecord();
          const current = {
            callbacks, started: false, blocked: false,
            lastTime: Number(element.currentTime) || 0, progressAt: Date.now(),
            contextTime: Number(context?.currentTime) || 0,
            signal: callbacks.signal, timer: null, abort: null,
          };
          record = current;
          callbackRecord = current;
          const stopOwned = () => {
            if (record !== current) return;
            clearRecord();
            stop?.();
          };
          current.abort = stopOwned;
          current.signal?.addEventListener('abort', stopOwned, { once: true });
          current.timer = setInterval(() => sample(), 100);
          callbacks.onAudioReady?.(element, stopOwned);
          if (current.signal?.aborted) stopOwned();
        },
        onEnd() {
          if (!callbackRecord || record !== callbackRecord || callbacks.signal?.aborted) return;
          sample(true);
          const completed = record?.started && !record?.blocked && (elementDirect || !context || context.state === 'running');
          // A chunk that ended without ever advancing while the output itself
          // is unavailable (already blocked, muted, or a hidden tab) is the
          // blocked-output recovery path, not a TTS defect — surface the
          // tap-to-continue panel instead of poisoning error_tts. A suspended
          // context is already flagged by the sample() call above.
          const blockedAtEnd = !completed && !!(
            record?.blocked || audio.muted || audio.volume === 0
            || doc?.visibilityState === 'hidden');
          if (blockedAtEnd) notifyBlocked('output_paused');
          clearRecord();
          if (completed) callbacks.onEnd?.();
          else if (!blockedAtEnd) callbacks.onError?.(Object.assign(new Error('audio_did_not_advance'), { code: 'audio_did_not_advance' }));
        },
        onError(error) {
          if (callbacks.signal?.aborted || (callbackRecord && record !== callbackRecord)) return;
          try { audio.pause(); } catch {}
          clearRecord(); callbacks.onError?.(error);
        },
      };
    },
    dispose() {
      disposed = true;
      generation += 1;
      clearRecord();
      context?.removeEventListener?.('statechange', onContextState);
      doc?.removeEventListener?.('visibilitychange', onVisibility);
      win?.removeEventListener?.('pageshow', onPageShow);
      try { audio.pause(); audio.removeAttribute?.('src'); audio.load?.(); } catch {}
      owners.delete(audio);
    },
  };
  owners.set(audio, owner);
  return owner;
}
