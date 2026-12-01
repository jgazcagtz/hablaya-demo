// Pitch-contour visualization for tonal-language pronunciation feedback.
//
// Renders two pitch contours overlaid on the same time axis as SVG paths:
//   * the model TTS contour (reference, shown faintly)
//   * the learner's contour (foreground)
// Y axis: log-frequency (semitones), so a flat line in either contour means
// "monotone" rather than "high pitch". Both contours are normalized to a
// shared semitone window so the visual difference reflects tonal MOTION,
// not absolute pitch (a child speaker and an adult speaker matching tones
// look the same).
//
// Used by app/views/karaoke.js and app/views/mirror.js when the target
// language is tonal AND both audio blobs are available. Renders nothing
// when there's no usable voiced data on either side.

import { extractPitchContours } from '../lib/pitchAnalysis.js';
import { t } from '/i18n/index.js';

const SVG_NS = 'http://www.w3.org/2000/svg';

// Convert a Hz value to semitones relative to A4 (440 Hz). 0 → unvoiced.
function hzToSemitone(hz) {
  if (!hz || hz <= 0) return null;
  return 12 * Math.log2(hz / 440);
}

// Build an SVG path string from a contour. We treat unvoiced frames (value
// 0) as path breaks so the line doesn't draw artifact bridges across
// silences. `tMin..tMax` is the time window (seconds) the contour spans.
function contourToPath(contour, tMin, tMax, semMin, semMax, width, height) {
  if (!contour || !contour.length) return '';
  const span = Math.max(0.0001, tMax - tMin);
  const ySpan = Math.max(0.0001, semMax - semMin);
  let d = '';
  let pen = false; // whether we're mid-stroke
  for (let i = 0; i < contour.length; i++) {
    const sem = hzToSemitone(contour[i]);
    if (sem == null || sem < semMin || sem > semMax) {
      pen = false;
      continue;
    }
    const tFrac = i / Math.max(1, contour.length - 1);
    const x = tFrac * width;
    const y = height - ((sem - semMin) / ySpan) * height;
    d += pen ? ` L${x.toFixed(1)} ${y.toFixed(1)}` : ` M${x.toFixed(1)} ${y.toFixed(1)}`;
    pen = true;
  }
  return d.trim();
}

// Pick a shared semitone window that covers both contours' voiced ranges,
// padded by 2 semitones either side so the line never hugs the canvas edge.
// Returns null when neither contour has any usable voiced data.
function sharedSemitoneRange(userContour, refContour) {
  let lo = Infinity, hi = -Infinity, voicedAny = false;
  const scan = (c) => {
    if (!c) return;
    for (let i = 0; i < c.length; i++) {
      const s = hzToSemitone(c[i]);
      if (s == null) continue;
      voicedAny = true;
      if (s < lo) lo = s;
      if (s > hi) hi = s;
    }
  };
  scan(userContour); scan(refContour);
  if (!voicedAny) return null;
  // Pad and floor to whole semitones so gridlines look tidy.
  const pad = 2;
  return { lo: Math.floor(lo - pad), hi: Math.ceil(hi + pad) };
}

/**
 * Render a pitch-contour comparison into the given host element. Returns a
 * controller object so callers can re-render or remove it. Idempotent — a
 * second mount on the same host replaces the previous one.
 *
 * @param {Object} opts
 * @param {HTMLElement} opts.host          — element to mount into
 * @param {Blob|ArrayBuffer} opts.userBlob — learner's recording
 * @param {Blob|ArrayBuffer} opts.refBlob  — model TTS reference
 */
export async function mountPitchContour({ host, userBlob, refBlob }) {
  if (!host) return null;
  host.innerHTML = '';
  // Loading placeholder — analysis can take a few hundred ms on slow devices.
  const loading = document.createElement('div');
  loading.className = 'pitch-contour pitch-contour-loading';
  loading.setAttribute('role', 'status');
  loading.setAttribute('aria-live', 'polite');
  loading.textContent = t('mirror.contourAnalyzing') || t('karaoke.contourAnalyzing') || 'Analyzing pitch…';
  host.appendChild(loading);

  let result;
  try {
    result = await extractPitchContours(userBlob, refBlob);
  } catch (e) {
    loading.remove();
    return null;
  }
  loading.remove();

  const range = sharedSemitoneRange(result.userContour, result.refContour);
  if (!range) {
    // Not enough voiced data to draw anything meaningful.
    const note = document.createElement('p');
    note.className = 'pitch-contour pitch-contour-empty muted';
    note.setAttribute('role', 'note');
    note.textContent = t('mirror.contourEmpty')
      || t('karaoke.contourEmpty')
      || "Not enough voiced audio to chart pitch — try a longer take.";
    host.appendChild(note);
    return { remove: () => note.remove() };
  }

  const width = 600;
  const height = 120;
  const semMin = range.lo;
  const semMax = range.hi;

  // Both contours map to the same time axis (0..1 normalized) for visual
  // comparison even when their durations differ. Pearson correlation in
  // pitchAnalysis.js already handles length-mismatched alignment for the
  // numerical score; the visual is intentionally rougher because the
  // learner cares about SHAPE, not millisecond-accurate sync.
  const refPath = contourToPath(result.refContour, 0, 1, semMin, semMax, width, height);
  const userPath = contourToPath(result.userContour, 0, 1, semMin, semMax, width, height);

  const wrap = document.createElement('figure');
  wrap.className = 'pitch-contour';
  // The accessible-name-by-itself: SR announces "Pitch contour comparison"
  // with the score as a follow-up sentence, instead of dumping every
  // frame's Hz value.
  wrap.setAttribute(
    'aria-label',
    (t('mirror.contourLabel') || t('karaoke.contourLabel') || 'Pitch contour: model voice vs you')
      + (result.score != null
          ? ` — ${Math.round(result.score * 100)}% match`
          : ''),
  );

  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('viewBox', `0 0 ${width} ${height}`);
  svg.setAttribute('preserveAspectRatio', 'none');
  svg.setAttribute('aria-hidden', 'true'); // wrap carries the label

  // Subtle horizontal gridlines every 4 semitones so the eye has reference
  // points without dominating the chart. Hidden when the visible range is
  // narrow enough that gridlines would be noise.
  const gridStep = 4;
  if (semMax - semMin >= gridStep) {
    for (let s = Math.ceil(semMin / gridStep) * gridStep; s <= semMax; s += gridStep) {
      const y = height - ((s - semMin) / (semMax - semMin)) * height;
      const line = document.createElementNS(SVG_NS, 'line');
      line.setAttribute('x1', 0);
      line.setAttribute('y1', y.toFixed(1));
      line.setAttribute('x2', width);
      line.setAttribute('y2', y.toFixed(1));
      line.setAttribute('class', 'pitch-contour-grid');
      svg.appendChild(line);
    }
  }

  const refEl = document.createElementNS(SVG_NS, 'path');
  refEl.setAttribute('d', refPath);
  refEl.setAttribute('class', 'pitch-contour-ref');
  refEl.setAttribute('fill', 'none');
  svg.appendChild(refEl);

  const userEl = document.createElementNS(SVG_NS, 'path');
  userEl.setAttribute('d', userPath);
  userEl.setAttribute('class', 'pitch-contour-user');
  userEl.setAttribute('fill', 'none');
  svg.appendChild(userEl);

  wrap.appendChild(svg);

  // Visual legend using CSS-only swatches so it stays in sync with the
  // stroke colors defined in style.css (no JS color hardcoded twice).
  const legend = document.createElement('figcaption');
  legend.className = 'pitch-contour-legend';
  legend.innerHTML = `
    <span class="pitch-contour-swatch pitch-contour-ref-swatch"></span>
    <span>${escapeHtml(t('mirror.contourRef') || t('karaoke.contourRef') || 'Model')}</span>
    <span class="pitch-contour-swatch pitch-contour-user-swatch"></span>
    <span>${escapeHtml(t('mirror.contourYou') || t('karaoke.contourYou') || 'You')}</span>
  `;
  wrap.appendChild(legend);

  host.appendChild(wrap);
  return { remove: () => wrap.remove() };
}

function escapeHtml(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  })[c]);
}
