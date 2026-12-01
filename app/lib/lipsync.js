// Lip-sync engine — turns a Web Audio AnalyserNode into a per-frame mouth
// shape + energy reading. Pure browser, no APIs. Same RMS math the legacy
// tutorAvatar uses for its mouth-scale, plus an envelope follower (so the
// mouth doesn't jitter on every sample) and a rough F1/F2 formant estimate
// (so vowels approximately differ — closed / half / open / round / wide).
//
// Why approximate-formants instead of true visemes: the live voice stream never
// exposes phoneme timestamps, and shipping a phoneme classifier (~1 MB,
// accent-fragile) would be heavy for a feature most users perceive as "the
// mouth moves with the voice." This is "uncanny-valley dodge" quality —
// better than amplitude alone, an order of magnitude lighter than ML.
//
// Cost: ~3 ms per RAF tick on a midrange phone with fftSize 1024.
//
// Hybrid mode: `tickHybrid({ text, cursorChar, language })` augments the
// formant classifier with a grapheme→shape lookup at the caption cursor
// (driven by the live transcript stream). Energy still comes from the
// formant path; shape choice goes through visemeMap.blendShapes so
// silence and quick consonants behave correctly.

import { graphemeToShape, blendShapes } from './visemeMap.js';

// Numeric openness per shape token — lets the warp renderer glide between
// visemes. The caption cursor is a FLOAT, so tickHybrid interpolates
// openness across the two graphemes it sits between instead of snapping
// token to token; `shape` (discrete) stays for the SVG fallback.
const OPENNESS = { closed: 0, half: 0.45, wide: 0.55, round: 0.65, open: 0.9 };

/**
 * Find the FFT bin with peak magnitude inside [loBin, hiBin], converted
 * back to a Hz-like scalar (we use the bin index multiplied by binHz).
 * Returns 0 if the range is empty or all zeros.
 */
function peakBinHz(fd, loBin, hiBin, binHz) {
  const lo = Math.max(0, Math.floor(loBin));
  const hi = Math.min(fd.length - 1, Math.ceil(hiBin));
  if (hi <= lo) return 0;
  let peak = 0, peakIdx = lo;
  for (let i = lo; i <= hi; i++) {
    if (fd[i] > peak) { peak = fd[i]; peakIdx = i; }
  }
  return peak > 0 ? peakIdx * binHz : 0;
}

/**
 * Classify (energy, f1Hz, f2Hz) into a coarse vowel-shape token. Thresholds
 * are tuned for English/Spanish formants on 24 kHz speech. Five outputs:
 *   - closed  : sub-threshold energy (silence / consonant tail)
 *   - half    : mid-energy default mouth
 *   - open    : low F1/F2 → "ah" (boca abierta)
 *   - round   : low F1, low F2 → "oh / oo"
 *   - wide    : low F1, high F2 → "ee / iy"
 */
export function classifyShape(energy, f1Hz, f2Hz) {
  if (energy < 0.06) return 'closed';
  if (f1Hz < 350 && f2Hz > 1800) return 'wide';
  if (f1Hz > 600 && f2Hz < 1200) return 'open';
  if (f1Hz < 500 && f2Hz < 1100) return 'round';
  return 'half';
}

/**
 * Build a stateful lip-sync engine bound to an AnalyserNode. Caller drives
 * it with `tick()` once per RAF — the engine returns `{ shape, energy }` so
 * the UI layer can render. Engine is pure: no DOM access, no side effects.
 *
 * Pass `{ attack, decay }` to override the envelope follower coefficients.
 * Higher attack = mouth opens faster on sudden onsets; lower decay = mouth
 * lingers open longer between syllables (helps 24fps screens look smoother).
 */
export function createLipSyncEngine(analyser, opts = {}) {
  if (!analyser || typeof analyser.getByteTimeDomainData !== 'function') {
    return {
      tick: () => ({ shape: 'closed', energy: 0, open: 0 }),
      tickHybrid: () => ({ shape: 'closed', energy: 0, open: 0 }),
      reset: () => {},
    };
  }
  const ATTACK = typeof opts.attack === 'number' ? opts.attack : 0.45;
  const DECAY  = typeof opts.decay  === 'number' ? opts.decay  : 0.08;
  const td = new Uint8Array(analyser.fftSize);
  const fd = new Uint8Array(analyser.frequencyBinCount);
  const sampleRate = analyser.context?.sampleRate || 24000;
  const binHz = sampleRate / analyser.fftSize;
  let env = 0;

  // Shared frame computation — drives both `tick` (pure formant) and
  // `tickHybrid` (formant + transcript). Mutates `env` so the envelope
  // follower is identical regardless of which entry-point is used.
  function computeFrame() {
    analyser.getByteTimeDomainData(td);
    let sum = 0;
    for (let i = 0; i < td.length; i++) {
      const v = (td[i] - 128) / 128;
      sum += v * v;
    }
    const rms = Math.min(1, Math.sqrt(sum / td.length) * 4);
    env = rms > env
      ? env + (rms - env) * ATTACK
      : env + (rms - env) * DECAY;

    analyser.getByteFrequencyData(fd);
    const f1Hz = peakBinHz(fd, 200 / binHz, 900 / binHz, binHz);
    const f2Hz = peakBinHz(fd, 800 / binHz, 2500 / binHz, binHz);
    return { energy: env, formantShape: classifyShape(env, f1Hz, f2Hz) };
  }

  // Energy-shaped openness — quiet speech barely parts the lips.
  const shapeOpen = (token, e) =>
    e < 0.05 ? 0 : (OPENNESS[token] ?? 0.45) * (0.55 + 0.45 * Math.min(1, e));

  return {
    tick() {
      const { energy, formantShape } = computeFrame();
      return { shape: formantShape, energy, open: shapeOpen(formantShape, energy) };
    },
    /**
     * Tick with a transcript cue. `text` is the assistant's current line,
     * `cursorChar` is the (float) character index the caption highlighter
     * has advanced to. The graphemes bracketing the cursor are mapped via
     * visemeMap and blended with the formant shape (silence + plosive
     * cases deferring to formant); `open` interpolates numerically across
     * the bracket so the warp renderer glides between visemes. Falls back
     * to pure formant when no cue is supplied.
     */
    tickHybrid({ text = '', cursorChar = 0, language = 'es' } = {}) {
      const { energy, formantShape } = computeFrame();
      if (!text || typeof text !== 'string') {
        return { shape: formantShape, energy, open: shapeOpen(formantShape, energy) };
      }
      const floor = Math.max(0, Math.min(text.length - 1, Math.floor(cursorChar)));
      const ceil = Math.min(text.length - 1, floor + 1);
      const frac = Math.min(1, Math.max(0, cursorChar - floor));
      const shapeFloor = graphemeToShape(text[floor], language);
      const shapeCeil = ceil === floor ? shapeFloor : graphemeToShape(text[ceil], language);
      let open = OPENNESS[shapeFloor] + (OPENNESS[shapeCeil] - OPENNESS[shapeFloor]) * frac;
      // Mirror blendShapes' rules numerically: true silence closes; a
      // transcript "closed" (bilabial) defers to the formant shape so the
      // mouth doesn't slam shut on every plosive in fast speech.
      if (shapeFloor === 'closed' && formantShape !== 'closed') open = OPENNESS[formantShape] ?? 0.45;
      const shape = blendShapes(shapeFloor, formantShape, energy);
      return { shape, energy, open: energy < 0.05 ? 0 : open * (0.55 + 0.45 * Math.min(1, energy)) };
    },
    reset() { env = 0; },
  };
}

/**
 * Map a (shape, energy) pair to mouth-overlay geometry in viewBox units
 * (0..100). The persona-portrait component scales this against each
 * persona's normalized face anchors. Shapes other than `closed` widen
 * with energy so a loud "ah" looks louder than a quiet "ah".
 *
 *   width  = base × scaleX  (mouth horizontal half-axis)
 *   height = baseHeight + energyAdd × energy  (vertical half-axis)
 *   alpha  = mouth-interior opacity
 */
export function shapeGeometry(shape, energy = 0, mouthWidthVB = 14) {
  const w = mouthWidthVB;
  switch (shape) {
    case 'closed':
      return { rx: w * 0.40, ry: 1.0,                  alpha: 0.55 };
    case 'wide':
      return { rx: w * 0.55, ry: 2.0 + energy * 1.5,   alpha: 0.85 };
    case 'open':
      return { rx: w * 0.40, ry: 4.5 + energy * 4.0,   alpha: 0.92 };
    case 'round':
      return { rx: w * 0.30, ry: 4.2 + energy * 3.5,   alpha: 0.92 };
    case 'half':
    default:
      return { rx: w * 0.42, ry: 2.6 + energy * 2.0,   alpha: 0.78 };
  }
}
