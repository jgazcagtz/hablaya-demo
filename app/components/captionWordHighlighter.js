// Caption word-by-word highlighter.
//
// Live voice streams can emit transcript deltas ahead of
// the audio that's actually playing through the WebRTC stream — usually by
// 80–250 ms. So we don't try to align to delta arrival; instead we estimate
// playback elapsed time and walk through the rendered word tokens,
// highlighting them as the audio (very roughly) reaches them.
//
// Timing source priority:
//   1. Remote audio element `currentTime` (set via setAudioElement) —
//      ticks exactly with audio playback, immune to network jitter, no
//      ahead-of-audio bias needed. This is the preferred path.
//   2. Wall clock since `start()` + delta-arrival cps estimate — used
//      only when no media element is bound.
//
// The cps estimator uses the *rate* of recent delta arrivals (chars per
// ms) rather than wall-clock against the first delta. That self-corrects
// when the model changes speaking rate mid-utterance (common for long
// replies).
//
// Pure DOM: walks `.word-token` children of a host element and toggles two
// classes — `.word-token--spoken` (already past) and `.word-token--current`
// (the word at the highlight cursor).

const LEAD_OFFSET_MS = 120;        // Ahead-of-audio bias on transcript delta (wall-clock path only)
const RECENT_WINDOW_MS = 800;      // Slice of timeline used to estimate cps
const FALLBACK_CHARS_PER_MS = 0.018; // ~18 chars/sec — sane default before deltas

/**
 * Estimate characters-per-millisecond from the trailing window of timeline
 * entries. `timeline` is `[{ chars, t }, ...]` where `chars` is the running
 * total length and `t` is the arrival timestamp (perf.now()). Returns a
 * positive number; falls back to `FALLBACK_CHARS_PER_MS` until the window
 * has at least 2 entries.
 */
export function estimateCharsPerMs(timeline) {
  if (!timeline || timeline.length < 2) return FALLBACK_CHARS_PER_MS;
  const last = timeline[timeline.length - 1];
  const cutoff = last.t - RECENT_WINDOW_MS;
  let firstIdx = timeline.length - 2;
  while (firstIdx > 0 && timeline[firstIdx].t > cutoff) firstIdx--;
  const first = timeline[firstIdx];
  const dt = last.t - first.t;
  const dc = last.chars - first.chars;
  if (dt <= 0 || dc <= 0) return FALLBACK_CHARS_PER_MS;
  return dc / dt;
}

/**
 * Build a highlighter bound to a host element (the caption "now" line).
 * The host is expected to contain `.word-token` spans (produced by
 * tokenizeText). The highlighter does NOT tokenize — captionStream owns
 * that. The highlighter only walks tokens and toggles classes.
 *
 * Lifecycle:
 *   start()   — begin RAF loop and reset timeline
 *   pushDelta(totalChars) — record (chars, now) into the timeline
 *   stop()    — cancel RAF, clear classes
 *   reset()   — clear timeline + classes without canceling state
 *
 * Owner is responsible for calling `start()` on the first delta of a
 * response and `stop()` on `transcript.done` / `response.done`.
 */
export function createCaptionWordHighlighter(host) {
  const state = {
    host,
    timeline: [],
    startedAt: 0,
    raf: 0,
    running: false,
    audioEl: null,
    audioStartTime: 0,
    lastAudioCurrentTime: 0,
    lastAudioWallTime: 0,
    alignment: [],
    alignmentCharOffset: 0,
    alignmentTimeOffsetMs: 0,
    // Cursor tracking exposed for the lip-sync engine. The caption stream
    // pushes the active text via setText(); highlightUpToChar() updates
    // lastCursorChar. Lipsync reads both via getCursor() and maps the
    // grapheme at that position to a mouth shape.
    currentText: '',
    lastCursorChar: 0,
  };

  function tokens() {
    if (!state.host) return [];
    return Array.from(state.host.querySelectorAll('.word-token'));
  }

  function clearClasses() {
    tokens().forEach((t) => {
      t.classList.remove('word-token--spoken');
      t.classList.remove('word-token--current');
    });
  }

  /**
   * Walk tokens and apply classes so the cursor sits at `cursorChar`
   * characters into the visible text. Tokens whose START is past the
   * cursor are unhighlighted; the token straddling the cursor is
   * marked `--current`; everything before is `--spoken`.
   *
   * captionStream writes exact source offsets into data-start/data-end.
   * Legacy tokens without offsets retain a conservative accumulated-length
   * fallback, so callers created before the tokenizer upgrade still work.
   */
  function highlightUpToChar(cursorChar) {
    const ts = tokens();
    if (!ts.length) return;
    let legacyAcc = 0;
    let currentSet = false;
    for (let i = 0; i < ts.length; i++) {
      const tk = ts[i];
      const len = tk.textContent.length;
      const exactStart = Number(tk.dataset?.start);
      const exactEnd = Number(tk.dataset?.end);
      const hasExactRange = Number.isFinite(exactStart)
        && Number.isFinite(exactEnd)
        && exactStart >= 0
        && exactEnd >= exactStart;
      const start = hasExactRange ? exactStart : legacyAcc;
      const end = hasExactRange ? exactEnd : legacyAcc + len;
      legacyAcc = end + 1;

      if (end <= cursorChar) {
        tk.classList.add('word-token--spoken');
        tk.classList.remove('word-token--current');
      } else if (!currentSet && cursorChar < end) {
        tk.classList.add('word-token--current');
        tk.classList.remove('word-token--spoken');
        currentSet = true;
      } else {
        tk.classList.remove('word-token--spoken');
        tk.classList.remove('word-token--current');
      }
    }
  }

  function alignmentArrays(alignment = {}) {
    const chars = alignment.characters || alignment.chars || [];
    const startsSec = alignment.character_start_times_seconds || alignment.char_start_times_seconds || [];
    const startsMs = alignment.charStartTimesMs || alignment.char_start_times_ms || [];
    const endsSec = alignment.character_end_times_seconds || alignment.char_end_times_seconds || [];
    const durationsMs = alignment.charDurationsMs || alignment.char_durations_ms
      || endsSec.map((end, index) => Math.max(0, (Number(end) - Number(startsSec[index])) * 1000));
    const starts = startsMs.length ? startsMs : startsSec.map((n) => Number(n) * 1000);
    return { chars, starts, durationsMs };
  }

  function cursorFromAlignment(elapsedMs) {
    if (!state.alignment.length) return null;
    let cursor = 0;
    for (const entry of state.alignment) {
      if (entry.startMs > elapsedMs) break;
      cursor = entry.char;
    }
    return cursor;
  }

  function tick() {
    if (!state.running) return;
    const wallNow = performance.now();
    let elapsed = 0;
    let usingAudioClock = false;

    const audioEl = state.audioEl;
    // A bound media clock is authoritative, including pauses and underruns.
    // Advancing by wall time during silence falsely marks unheard words spoken.
    if (audioEl) {
      elapsed = Math.max(0, (audioEl.currentTime - state.audioStartTime) * 1000);
      usingAudioClock = true;
    }

    if (!usingAudioClock) {
      if (!state.startedAt) {
        state.raf = requestAnimationFrame(tick);
        return;
      }
      elapsed = wallNow - state.startedAt;
    }

    const alignedCursor = cursorFromAlignment(elapsed);
    if (alignedCursor !== null) {
      state.lastCursorChar = alignedCursor;
      highlightUpToChar(alignedCursor);
      state.raf = requestAnimationFrame(tick);
      return;
    }

    const cps = estimateCharsPerMs(state.timeline);
    // Audio clock IS playback time — no ahead-of-audio bias needed.
    const lead = usingAudioClock ? 0 : LEAD_OFFSET_MS;
    const cursorChar = Math.max(0, elapsed * cps - lead * cps);
    state.lastCursorChar = cursorChar;
    highlightUpToChar(cursorChar);
    state.raf = requestAnimationFrame(tick);
  }

  return {
    /**
     * Begin highlighting. `audioStartedAt` (perf.now() value) lets the
     * caller anchor the wall-clock cursor to the first remote audio frame.
     * When an audio element has been provided via `setAudioElement()`,
     * the highlighter prefers `audioEl.currentTime` and ignores the
     * wall-clock anchor for elapsed (it's only a fallback).
     */
    start(audioStartedAt) {
      state.timeline = [];
      state.startedAt = audioStartedAt || performance.now();
      // Snapshot the audio element's playback time at the start of THIS
      // turn so elapsed measures from here, not from session start.
      state.audioStartTime = state.audioEl ? state.audioEl.currentTime : 0;
      state.lastAudioCurrentTime = state.audioStartTime;
      state.lastAudioWallTime = 0;
      state.running = true;
      cancelAnimationFrame(state.raf);
      state.raf = requestAnimationFrame(tick);
    },
    /**
     * Bind a remote audio element so the cursor advances by playback
     * clock instead of wall clock. Pass null to detach.
     */
    setAudioElement(el) {
      state.audioEl = el || null;
    },
    /**
     * Record that the assistant's running transcript is now `totalChars`
     * characters long. Call once per `transcript.delta`.
     */
    pushDelta(totalChars) {
      state.timeline.push({ chars: totalChars, t: performance.now() });
    },
    setAlignment(alignment) {
      const { chars, starts, durationsMs } = alignmentArrays(alignment);
      if (!chars.length || !starts.length) return;
      const firstStart = Number(starts[0]) || 0;
      const baseTime = state.alignmentTimeOffsetMs;
      let charOffset = 0;
      for (let i = 0; i < chars.length; i += 1) {
        const ch = String(chars[i] || '');
        const startMs = baseTime + Math.max(0, (Number(starts[i]) || 0) - firstStart);
        state.alignment.push({
          startMs,
          char: state.alignmentCharOffset + charOffset,
        });
        charOffset += ch.length || 1;
      }
      const lastIdx = chars.length - 1;
      const lastStart = Math.max(0, (Number(starts[lastIdx]) || 0) - firstStart);
      const lastDuration = Math.max(1, Number(durationsMs[lastIdx]) || 40);
      state.alignmentCharOffset += charOffset;
      state.alignmentTimeOffsetMs = baseTime + lastStart + lastDuration;
    },
    /** Stop the RAF loop and clear classes. */
    stop({ preserveClasses = false } = {}) {
      state.running = false;
      cancelAnimationFrame(state.raf);
      state.raf = 0;
      if (!preserveClasses) clearClasses();
    },
    /** Reset timeline + classes (when caption text is fully replaced). */
    reset() {
      state.timeline = [];
      state.alignment = [];
      state.alignmentCharOffset = 0;
      state.alignmentTimeOffsetMs = 0;
      state.startedAt = 0;
      clearClasses();
    },
    /** Replace the host element (e.g. when caption-now is re-rendered). */
    setHost(el) {
      state.host = el;
    },
    /**
     * Tell the highlighter which transcript text it's tracking. Used so
     * lip-sync consumers can read the grapheme at the current cursor.
     * Called by captionStream whenever current.text changes.
     */
    setText(text) {
      state.currentText = String(text || '');
    },
    /**
     * Snapshot of the current cursor position for external consumers
     * (lip-sync). Returns the latest text and floating-point char index.
     */
    getCursor() {
      return { text: state.currentText || '', char: state.lastCursorChar || 0 };
    },
    /** Manual cursor for testing. */
    _highlightUpToChar: highlightUpToChar,
    _state: state,
  };
}
