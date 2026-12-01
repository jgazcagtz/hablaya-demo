// Client-side pitch contour extraction + comparison.
//
// Why: tonal languages (Mandarin, Vietnamese, Thai, Cantonese) carry meaning
// in the pitch contour of each syllable, not just the phonemes. Transcript-based
// transcription scoring (api/pronunciation.js) measures segmental accuracy
// but is BLIND to tones — a learner can score 100% on the transcript while
// pronouncing every tone wrong.
//
// This module pulls a pitch contour out of recorded audio in the browser
// (no backend round-trip, no extra Vercel cost), then compares the learner's
// contour against the model TTS contour. The resulting correlation is blended
// into the existing segmental score for tonal target languages.
//
// Algorithm: YIN-style autocorrelation per ~30ms frame. Pure JS, no FFT lib.
// Quality is "good enough for tutoring" — tracks broad pitch shape reliably,
// not laboratory-grade pitch perfection. Voiced/unvoiced detection via energy
// + autocorrelation peak strength so unvoiced consonants don't pollute the
// contour with garbage values.

const FRAME_MS = 30;        // analysis frame size in milliseconds
const HOP_MS = 15;          // hop between frames (50% overlap)
const MIN_HZ = 60;          // human voice floor (deepest male)
const MAX_HZ = 500;         // pitch ceiling (children / animated speech)
const MIN_VOICED_RMS = 0.012; // amplitude floor below which the frame is treated as silence

/**
 * Decode an audio Blob (e.g. from MediaRecorder or fetch of TTS stream) into
 * a Float32Array of mono PCM samples + sample rate.
 *
 * @param {Blob|ArrayBuffer} input
 * @returns {Promise<{ samples: Float32Array, sampleRate: number }>}
 */
export async function decodeAudio(input) {
  const buf = input instanceof ArrayBuffer ? input : await input.arrayBuffer();
  // Use a one-shot AudioContext so the browser handles MP3/WAV/Opus decoding.
  // Suspended AudioContexts can't decode in some browsers — explicit resume()
  // is unnecessary because decodeAudioData works in either state.
  const Ctor = window.AudioContext || window.webkitAudioContext;
  const ctx = new Ctor();
  try {
    const audioBuf = await ctx.decodeAudioData(buf.slice(0));
    // Mix down to mono if needed.
    const channels = audioBuf.numberOfChannels;
    const length = audioBuf.length;
    const mono = new Float32Array(length);
    for (let c = 0; c < channels; c++) {
      const data = audioBuf.getChannelData(c);
      for (let i = 0; i < length; i++) mono[i] += data[i] / channels;
    }
    return { samples: mono, sampleRate: audioBuf.sampleRate };
  } finally {
    // Free the context — leaving it open accumulates resources across many
    // recordings and Safari is especially aggressive about throttling unused
    // AudioContexts.
    try { ctx.close(); } catch { /* ignore */ }
  }
}

// YIN threshold — d'(t) below this is considered "periodic enough." 0.15 is
// the canonical paper value; lower = stricter (more unvoiced), higher = noisier.
const YIN_THRESHOLD = 0.15;

/**
 * Estimate fundamental frequency for ONE frame using YIN-style autocorrelation.
 * Returns 0 (unvoiced) when the frame is silent or no clear period stands out.
 *
 * Two-pass strategy from the YIN paper:
 *   Pass 1 — compute the cumulative-mean-normalized difference d'(τ) for
 *            every candidate lag.
 *   Pass 2 — pick the FIRST local minimum below the threshold, not the
 *            global minimum. The global-minimum approach is biased toward
 *            multiples of the true period (e.g. 3× period for pure tones),
 *            producing a 1/3-frequency subharmonic error. The first-minimum
 *            rule prefers the smallest lag, which is the true period.
 */
function pitchOfFrame(frame, sampleRate) {
  const n = frame.length;

  // RMS as voicing gate — silence / unvoiced consonants return 0.
  let sumSq = 0;
  for (let i = 0; i < n; i++) sumSq += frame[i] * frame[i];
  const rms = Math.sqrt(sumSq / n);
  if (rms < MIN_VOICED_RMS) return 0;

  const minLag = Math.max(2, Math.floor(sampleRate / MAX_HZ));
  const maxLag = Math.min(n - 1, Math.floor(sampleRate / MIN_HZ));
  if (maxLag <= minLag) return 0;

  // Pass 1: compute d'(τ) for each lag.
  const d = new Float32Array(maxLag + 1);
  for (let lag = minLag; lag <= maxLag; lag++) {
    let diff = 0;
    for (let i = 0; i < n - lag; i++) {
      const x = frame[i] - frame[i + lag];
      diff += x * x;
    }
    d[lag] = diff;
  }
  // Cumulative mean normalization: d'(τ) = d(τ) · τ / Σ d(j)
  const dPrime = new Float32Array(maxLag + 1);
  let cum = 0;
  for (let lag = minLag; lag <= maxLag; lag++) {
    cum += d[lag];
    dPrime[lag] = cum > 0 ? d[lag] * (lag - minLag + 1) / cum : Infinity;
  }

  // Pass 2: first local minimum below threshold. Walk lag→lag+1; once we
  // dip under YIN_THRESHOLD, descend to the bottom of the dip and lock on.
  let bestLag = -1;
  for (let lag = minLag; lag <= maxLag; lag++) {
    if (dPrime[lag] < YIN_THRESHOLD) {
      // Walk down to the trough — keep advancing while d' is still falling.
      let lockLag = lag;
      while (lockLag + 1 <= maxLag && dPrime[lockLag + 1] < dPrime[lockLag]) {
        lockLag++;
      }
      bestLag = lockLag;
      break;
    }
  }
  if (bestLag < 0) return 0;

  // Parabolic interpolation around the trough for sub-sample accuracy.
  // Improves pitch resolution especially at higher Hz (where 1-sample lag
  // change = several Hz of frequency resolution).
  let refinedLag = bestLag;
  if (bestLag > minLag && bestLag < maxLag) {
    const yLeft = dPrime[bestLag - 1];
    const yMid  = dPrime[bestLag];
    const yRight = dPrime[bestLag + 1];
    const denom = (yLeft - 2 * yMid + yRight);
    if (denom !== 0) {
      const offset = 0.5 * (yLeft - yRight) / denom;
      refinedLag = bestLag + offset;
    }
  }

  return sampleRate / refinedLag;
}

/**
 * Extract a pitch contour (Hz per frame, 0 for unvoiced/silent frames) from
 * a mono PCM signal. Smoothes with a 3-point median filter to drop isolated
 * octave errors that autocorrelation occasionally produces.
 *
 * @param {Float32Array} samples
 * @param {number} sampleRate
 * @returns {Float32Array} pitch contour, length = floor((samples.length - frameSize) / hop) + 1
 */
export function extractPitchContour(samples, sampleRate) {
  if (!samples || samples.length === 0) return new Float32Array(0);
  const frameSize = Math.floor(sampleRate * FRAME_MS / 1000);
  const hop = Math.floor(sampleRate * HOP_MS / 1000);
  const n = Math.max(0, Math.floor((samples.length - frameSize) / hop) + 1);
  const raw = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const frame = samples.subarray(i * hop, i * hop + frameSize);
    raw[i] = pitchOfFrame(frame, sampleRate);
  }
  // Median-of-3 smoothing — kills isolated octave glitches without flattening
  // real fast pitch movements (which span > 1 frame at 15ms hop).
  const smoothed = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const a = raw[i - 1] ?? raw[i];
    const b = raw[i];
    const c = raw[i + 1] ?? raw[i];
    const arr = [a, b, c].sort((x, y) => x - y);
    smoothed[i] = arr[1];
  }
  return smoothed;
}

/**
 * Resample one contour to match the length of another using linear
 * interpolation. Both contours must be the same length before correlation.
 */
function resampleTo(contour, targetLen) {
  if (contour.length === targetLen) return contour;
  if (contour.length === 0 || targetLen === 0) return new Float32Array(targetLen);
  const out = new Float32Array(targetLen);
  const step = (contour.length - 1) / (targetLen - 1);
  for (let i = 0; i < targetLen; i++) {
    const x = i * step;
    const lo = Math.floor(x);
    const hi = Math.min(contour.length - 1, lo + 1);
    const frac = x - lo;
    out[i] = contour[lo] * (1 - frac) + contour[hi] * frac;
  }
  return out;
}

/**
 * Compute a 0-1 similarity score between two pitch contours. Considers only
 * voiced frames in BOTH contours; converts Hz to semitones (log scale) so the
 * comparison is octave-invariant; returns Pearson correlation mapped to [0, 1].
 *
 * Returns null when there isn't enough overlapping voiced data to score
 * reliably (caller should fall back to segmental-only scoring).
 *
 * @param {Float32Array} userContour
 * @param {Float32Array} refContour
 * @returns {number|null} similarity in [0, 1], or null if insufficient data
 */
export function comparePitchContours(userContour, refContour) {
  if (!userContour?.length || !refContour?.length) return null;
  // Resample shorter to longer so we can compare frame-by-frame.
  const len = Math.max(userContour.length, refContour.length);
  const u = resampleTo(userContour, len);
  const r = resampleTo(refContour, len);

  // Collect aligned voiced pairs in semitone space (relative to A4 = 440).
  // Hz → semitones from 440Hz: 12 * log2(hz / 440). The reference is
  // arbitrary; only DIFFERENCES matter for correlation.
  const xs = [];
  const ys = [];
  for (let i = 0; i < len; i++) {
    if (u[i] > 0 && r[i] > 0) {
      xs.push(12 * Math.log2(u[i] / 440));
      ys.push(12 * Math.log2(r[i] / 440));
    }
  }
  // Need at least 6 voiced frames (~90ms) to score meaningfully.
  if (xs.length < 6) return null;

  // Pearson correlation.
  let mx = 0, my = 0;
  for (let i = 0; i < xs.length; i++) { mx += xs[i]; my += ys[i]; }
  mx /= xs.length; my /= xs.length;
  let num = 0, dx2 = 0, dy2 = 0;
  for (let i = 0; i < xs.length; i++) {
    const dx = xs[i] - mx;
    const dy = ys[i] - my;
    num += dx * dy;
    dx2 += dx * dx;
    dy2 += dy * dy;
  }
  const denom = Math.sqrt(dx2 * dy2);
  if (denom === 0) return null; // flat contour — Pearson undefined
  const r_val = num / denom;
  // Map [-1, 1] → [0, 1]. Negative correlation (user inverts the model's
  // pitch direction) scores 0; perfect positive correlation scores 1.
  return Math.max(0, Math.min(1, (r_val + 1) / 2));
}

/**
 * Convenience helper: pull contours from two audio Blobs (or ArrayBuffers)
 * and return the similarity score. Handles all decoding + extraction.
 *
 * @param {Blob|ArrayBuffer} userAudio
 * @param {Blob|ArrayBuffer} referenceAudio
 * @returns {Promise<{ score: number|null, userVoicedFrames: number, refVoicedFrames: number }>}
 */
export async function scorePronunciationPitch(userAudio, referenceAudio) {
  try {
    const [u, r] = await Promise.all([
      decodeAudio(userAudio),
      decodeAudio(referenceAudio),
    ]);
    const uContour = extractPitchContour(u.samples, u.sampleRate);
    const rContour = extractPitchContour(r.samples, r.sampleRate);
    const score = comparePitchContours(uContour, rContour);
    return {
      score,
      userVoicedFrames: countVoiced(uContour),
      refVoicedFrames: countVoiced(rContour),
    };
  } catch (e) {
    // Decode/permission failures are non-critical — caller falls back to
    // segmental scoring only.
    console.warn('[pitchAnalysis] scorePronunciationPitch failed:', e?.message || e);
    return { score: null, userVoicedFrames: 0, refVoicedFrames: 0 };
  }
}

function countVoiced(contour) {
  let n = 0;
  for (let i = 0; i < contour.length; i++) if (contour[i] > 0) n++;
  return n;
}

/**
 * Extract pitch contours for both audios and return them alongside the
 * similarity score. The component layer (pitchContour.js) renders the two
 * contours overlaid as SVG so the learner can SEE where their pitch differs
 * from the model. Distinct from `scorePronunciationPitch` which only returns
 * the aggregate similarity.
 *
 * @param {Blob|ArrayBuffer} userAudio
 * @param {Blob|ArrayBuffer} referenceAudio
 * @returns {Promise<{
 *   userContour: Float32Array,
 *   refContour: Float32Array,
 *   userDuration: number,
 *   refDuration: number,
 *   score: number|null,
 * }>}
 */
export async function extractPitchContours(userAudio, referenceAudio) {
  try {
    const [u, r] = await Promise.all([
      decodeAudio(userAudio),
      decodeAudio(referenceAudio),
    ]);
    const userContour = extractPitchContour(u.samples, u.sampleRate);
    const refContour  = extractPitchContour(r.samples, r.sampleRate);
    const score = comparePitchContours(userContour, refContour);
    return {
      userContour,
      refContour,
      userDuration: u.samples.length / u.sampleRate,
      refDuration: r.samples.length / r.sampleRate,
      score,
    };
  } catch (e) {
    console.warn('[pitchAnalysis] extractPitchContours failed:', e?.message || e);
    return {
      userContour: new Float32Array(0),
      refContour: new Float32Array(0),
      userDuration: 0,
      refDuration: 0,
      score: null,
    };
  }
}
