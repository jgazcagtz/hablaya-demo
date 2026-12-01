// Pronunciation Mirror.
//
// "Hear it. Speak it. See yourself." A focused practice loop that:
//   1. Plays the target phrase in our HablaYa AI voice (server-streamed TTS)
//      and renders its waveform on a canvas.
//   2. Records the learner via MediaRecorder, decodes the resulting blob,
//      and renders THEIR waveform side-by-side underneath the target.
//   3. POSTs the audio to /api/pronunciation, gets a per-word score,
//      and color-codes each target word green/amber/red.
//
// Compared to /karaoke (which scores word-by-word as a list), Mirror's
// pitch is the visual side-by-side comparison — you can SEE pace, gaps,
// and emphasis differences between the model and yourself.

import { api, apiBinary } from '../api.js';
import { showToast } from '../components/toast.js';
import { playAudioStream } from '../lib/audio.js';
import { celebrate, floatXP, pageEnter, shake } from '../lib/motion.js';
import { trackEvent } from '../lib/analytics.js';
import { nonCritical } from '../lib/errors.js';
import { maybeShowSupportPrompt } from '../lib/supporter.js';
import { t, getLang } from '/i18n/index.js';
import { navigate } from '../router.js';
import { LANGUAGES } from '/lib/languages.js';
import { DEFAULT_LEVEL, normalizeLevel } from '/lib/levels.js';
import { scorePronunciationPitch } from '../lib/pitchAnalysis.js';
import { mountPitchContour } from '../components/pitchContour.js';
import {
  mergeCourseContextV3,
  resolveCourseReturnV3,
} from '../lib/courseContextV3.js';

const PHRASE_COUNT = 6;
const WAVEFORM_BARS = 180;

let state = null;

function freshState() {
  return {
    language: 'en',
    nativeLanguage: getLang(),
    level: DEFAULT_LEVEL,
    courseContext: {},
    phrases: [],
    current: null,
    customMode: false,
    micStream: null,
    recorder: null,
    chunks: [],
    recording: false,
    nativeWave: null,    // Float32Array of bar amplitudes
    nativeBlob: null,    // raw mp3 from /api/tts (kept so user can re-listen)
    userWave: null,
    userBlob: null,
    lastResult: null,
    busy: false,
  };
}

function navigateToCourseReturn(fallbackName = 'practice', fallbackParams = {}) {
  const destination = resolveCourseReturnV3(state?.courseContext, fallbackName, fallbackParams);
  navigate(destination.name, destination.params);
}

function shellHTML() {
  return `
    <div class="mirror-shell tw:mx-auto tw:w-full tw:max-w-5xl tw:min-w-0">
      <header class="mirror-head">
        <button type="button" class="icon-btn mirror-back" data-act="back" aria-label="${t('common.back') || 'Back'}">
          <i class="fa-solid fa-arrow-left"></i>
        </button>
        <span class="mirror-eyebrow"><i class="fa-solid fa-wave-square"></i> <span data-i18n="mirror.eyebrow">Pronunciation Mirror</span></span>
        <h1 class="mirror-h1" data-i18n="mirror.title">Hear it. Speak it. See yourself.</h1>
        <p class="mirror-sub" data-i18n="mirror.subtitle">Side-by-side waveform comparison powered by HablaYa AI.</p>
      </header>

      <section class="mirror-pickers glass">
        <div class="mirror-suggested" data-slot="suggested"></div>
        <div class="mirror-custom">
          <label for="mirror-custom-input" class="muted small" data-i18n="mirror.orType">Or type your own:</label>
          <div class="mirror-custom-row">
            <input type="text" id="mirror-custom-input" maxlength="160" autocomplete="off" placeholder="Type a phrase to practice…">
            <button type="button" class="btn btn-ghost btn-sm" data-act="use-custom" data-i18n="mirror.useCustom">Use this</button>
          </div>
        </div>
      </section>

      <section class="mirror-stage glass" data-slot="stage" hidden>
        <div class="mirror-target" data-slot="target"></div>

        <div class="mirror-row mirror-row-native">
          <div class="mirror-row-meta">
            <span class="mirror-row-label" data-i18n="mirror.native">Reference voice</span>
            <button type="button" class="btn btn-primary btn-sm" data-act="listen">
              <i class="fa-solid fa-play"></i>
              <span data-i18n="mirror.listen">Listen</span>
            </button>
          </div>
          <canvas class="mirror-wave" data-slot="wave-native" aria-label="Reference voice waveform"></canvas>
        </div>

        <div class="mirror-row mirror-row-user">
          <div class="mirror-row-meta">
            <span class="mirror-row-label" data-i18n="mirror.you">You</span>
            <button type="button" class="btn btn-google btn-sm" data-act="record">
              <i class="fa-solid fa-microphone"></i>
              <span data-bind="record-label" data-i18n="mirror.record">Record</span>
            </button>
          </div>
          <canvas class="mirror-wave" data-slot="wave-user" aria-label="Your waveform"></canvas>
        </div>

        <div class="mirror-result" data-slot="result" hidden></div>
      </section>
    </div>
  `;
}

function escapeHtml(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  })[c]);
}

// Split keeping word and non-word fragments (whitespace, punctuation) so
// joining the rendered parts back together preserves the original spacing.
function tokenizeWithWhitespace(s) {
  return String(s || '').split(/(\p{L}+)/u);
}

function isWord(s) { return /\p{L}/u.test(s); }

// Decode an audio blob to a downsampled Float32Array of peak amplitudes per
// bar. We pick peaks rather than RMS because they're visually punchier and
// match how speakers perceive emphasis.
async function decodeWaveform(blob, bars = WAVEFORM_BARS) {
  if (!blob || !blob.size) return { waveform: null, duration: 0 };
  const buf = await blob.arrayBuffer();
  const Ctx = window.AudioContext || window.webkitAudioContext;
  if (!Ctx) return { waveform: null, duration: 0 };
  const ctx = new Ctx();
  let audioBuf;
  try { audioBuf = await ctx.decodeAudioData(buf.slice(0)); }
  catch (e) {
    try { ctx.close(); } catch {}
    console.warn('[mirror] decodeAudioData failed', e);
    return { waveform: null, duration: 0 };
  }
  const ch = audioBuf.getChannelData(0);
  // Trim leading/trailing silence so two clips of similar speech are
  // compared on the same visual scale.
  const noiseFloor = 0.02;
  let s = 0; while (s < ch.length && Math.abs(ch[s]) < noiseFloor) s++;
  let e = ch.length - 1; while (e > s && Math.abs(ch[e]) < noiseFloor) e--;
  const span = Math.max(1, e - s);
  const samplesPerBar = Math.max(1, Math.floor(span / bars));
  const out = new Float32Array(bars);
  let peak = 0;
  for (let i = 0; i < bars; i++) {
    let m = 0;
    const base = s + i * samplesPerBar;
    for (let j = 0; j < samplesPerBar && base + j < ch.length; j++) {
      const v = Math.abs(ch[base + j]);
      if (v > m) m = v;
    }
    out[i] = m;
    if (m > peak) peak = m;
  }
  // Normalize so quiet recordings still show shape.
  if (peak > 0) for (let i = 0; i < bars; i++) out[i] = out[i] / peak;
  try { ctx.close(); } catch {}
  return { waveform: out, duration: audioBuf.duration };
}

function drawWave(canvas, waveform, color) {
  if (!canvas) return;
  const dpr = window.devicePixelRatio || 1;
  const cssW = canvas.clientWidth || 600;
  const cssH = canvas.clientHeight || 80;
  if (canvas.width !== Math.round(cssW * dpr) || canvas.height !== Math.round(cssH * dpr)) {
    canvas.width = Math.round(cssW * dpr);
    canvas.height = Math.round(cssH * dpr);
  }
  const ctx = canvas.getContext('2d');
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, cssW, cssH);
  if (!waveform || !waveform.length) {
    // Empty placeholder: thin centerline.
    ctx.fillStyle = 'rgba(255,255,255,0.08)';
    ctx.fillRect(0, cssH / 2 - 1, cssW, 2);
    return;
  }
  const bars = waveform.length;
  const barW = cssW / bars;
  for (let i = 0; i < bars; i++) {
    const v = waveform[i];
    const barH = Math.max(2, v * cssH * 0.92);
    const y = (cssH - barH) / 2;
    ctx.fillStyle = color;
    ctx.fillRect(i * barW + barW * 0.15, y, barW * 0.7, barH);
  }
}

function renderSuggested(host) {
  if (!state.phrases.length) {
    host.innerHTML = `<p class="muted small">${t('mirror.noCorpus') || 'No suggestions for this language yet — type your own below.'}</p>`;
    return;
  }
  host.innerHTML = `
    <h3 class="mirror-section-title" data-i18n="mirror.tryThese">Try one of these</h3>
    <div class="mirror-chips">
      ${state.phrases.slice(0, PHRASE_COUNT).map((p) => `
        <button type="button" class="mirror-chip ${state.current?.id === p.id ? 'is-active' : ''}" data-phrase-id="${p.id}">
          <span>${escapeHtml(p.text)}</span>
        </button>
      `).join('')}
    </div>
  `;
}

function renderTarget(host) {
  if (!state.current) { host.innerHTML = ''; return; }
  const parts = tokenizeWithWhitespace(state.current.text);
  const perWord = state.lastResult?.perWord || [];
  let wordIdx = 0;
  host.innerHTML = `
    <p class="mirror-target-text">${
      parts.map((tk) => {
        if (!isWord(tk)) return escapeHtml(tk);
        const pw = perWord[wordIdx++];
        const cls = pw
          ? (pw.score >= 0.8 ? 's-good' : pw.score >= 0.5 ? 's-mid' : 's-bad')
          : '';
        // Don't rely on color alone for scoring (WCAG 1.4.1). Surface the
        // tier as both an aria-label (screen readers) and title (hover).
        const tier = pw
          ? (pw.score >= 0.8 ? (t('mirror.scoreTierGood') || 'Good')
            : pw.score >= 0.5 ? (t('mirror.scoreTierOk')   || 'OK')
            :                    (t('mirror.scoreTierWeak') || 'Needs work'))
          : '';
        const a11y = tier ? `${tk}: ${tier} (${Math.round((pw?.score || 0) * 100)}%)` : '';
        const tipText = pw?.suggestion ? `${a11y} — ${pw.suggestion}` : a11y;
        const attrs = a11y
          ? ` title="${escapeHtml(tipText)}" aria-label="${escapeHtml(a11y)}"`
          : '';
        return `<span class="mw ${cls}"${attrs}>${escapeHtml(tk)}</span>`;
      }).join('')
    }</p>
  `;
}

function showStage(root) {
  const stage = root.querySelector('[data-slot="stage"]');
  if (stage) stage.hidden = false;
}

function pickPhrase(root, idObj) {
  // idObj is either { id } from the corpus or { custom: text } for user input.
  if (idObj.custom) {
    state.current = { id: '__custom', text: idObj.custom };
    state.customMode = true;
  } else {
    const found = state.phrases.find((p) => p.id === idObj.id);
    if (!found) return;
    state.current = found;
    state.customMode = false;
  }
  state.nativeWave = null;
  state.nativeBlob = null;
  state.userWave = null;
  state.userBlob = null;
  state.lastResult = null;
  renderSuggested(root.querySelector('[data-slot="suggested"]'));
  renderTarget(root.querySelector('[data-slot="target"]'));
  showStage(root);
  drawWave(root.querySelector('[data-slot="wave-native"]'), null);
  drawWave(root.querySelector('[data-slot="wave-user"]'), null);
  const resultHost = root.querySelector('[data-slot="result"]');
  if (resultHost) { resultHost.hidden = true; resultHost.innerHTML = ''; }
  trackEvent('lesson_start', { kind: 'mirror', language: state.language });
}

async function listenNative(root) {
  if (!state.current) return;
  // If we already have the blob cached, just play + redraw — no extra API call.
  if (state.nativeBlob) {
    const audio = new Audio(URL.createObjectURL(state.nativeBlob));
    try { await audio.play(); } catch {}
    audio.onended = () => URL.revokeObjectURL(audio.src);
    drawWave(root.querySelector('[data-slot="wave-native"]'), state.nativeWave, '#9aa6ff');
    return;
  }
  let resp;
  try {
    resp = await apiBinary('/api/tts', {
      text: state.current.text,
      language: state.language,
    });
  } catch (e) {
    if (e.status === 429) showToast(t('mirror.quotaExceeded') || 'Something went wrong. Please try again in a moment.', 'error');
    else showToast(t('mirror.ttsError') || 'Could not load reference voice.', 'error');
    return;
  }
  // Buffer the entire stream so we can BOTH decode its waveform AND play it.
  const arrayBuf = await resp.arrayBuffer();
  const blob = new Blob([arrayBuf], { type: 'audio/mpeg' });
  state.nativeBlob = blob;
  // Play immediately.
  const audio = new Audio(URL.createObjectURL(blob));
  audio.play().catch(() => {});
  audio.onended = () => URL.revokeObjectURL(audio.src);
  // Decode for waveform (background — don't block playback).
  const { waveform } = await decodeWaveform(blob);
  state.nativeWave = waveform;
  drawWave(root.querySelector('[data-slot="wave-native"]'), waveform, '#9aa6ff');
}

async function ensureMic() {
  if (state.micStream) return true;
  try {
    state.micStream = await navigator.mediaDevices.getUserMedia({
      audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
    });
    return true;
  } catch (e) {
    showToast(t('mirror.micDenied') || 'Microphone access is required.', 'error');
    return false;
  }
}

function startRecording(root) {
  state.chunks = [];
  try {
    state.recorder = new MediaRecorder(state.micStream, { mimeType: 'audio/webm' });
  } catch {
    try { state.recorder = new MediaRecorder(state.micStream); } catch { return; }
  }
  state.recorder.ondataavailable = (e) => { if (e.data.size > 0) state.chunks.push(e.data); };
  state.recorder.start(250);
  state.recording = true;
  const lab = root.querySelector('[data-bind="record-label"]');
  if (lab) lab.textContent = t('mirror.stop') || 'Stop';
  root.querySelector('.mirror-row-user .btn')?.classList.add('is-recording');
}

async function stopRecording(root) {
  if (!state.recorder) return null;
  state.recording = false;
  const blob = await new Promise((resolve) => {
    state.recorder.onstop = () => {
      resolve(new Blob(state.chunks, { type: 'audio/webm' }));
      state.chunks = [];
      state.recorder = null;
    };
    try { state.recorder.stop(); } catch { resolve(null); }
  });
  const lab = root.querySelector('[data-bind="record-label"]');
  if (lab) lab.textContent = t('mirror.record') || 'Record';
  root.querySelector('.mirror-row-user .btn')?.classList.remove('is-recording');
  return blob;
}

async function score(root, blob) {
  if (!blob || !blob.size) return;
  state.busy = true;
  state.userBlob = blob;
  // Decode + draw user waveform immediately so the user has feedback even
  // if the scoring API takes a beat.
  const { waveform } = await decodeWaveform(blob);
  state.userWave = waveform;
  drawWave(root.querySelector('[data-slot="wave-user"]'), waveform, '#7ed7c1');
  // Decode failure is rare (malformed/unsupported codec) but visible — the
  // record button hides itself, so surface a toast and reset busy so the
  // user can try again. Scoring still runs in case the API can decode it.
  if (!waveform) {
    showToast(t('mirror.replayFailed') || "Couldn't replay this take. Try recording again.", 'error');
  }

  // Send to scoring API.
  const reader = new FileReader();
  const base64 = await new Promise((resolve, reject) => {
    reader.onloadend = () => resolve(String(reader.result || '').split(',')[1] || '');
    reader.onerror = reject;
    reader.readAsDataURL(blob);
  });
  const tonalForRequest = LANGUAGES[state.language]?.tonal === true;
  let pitchScoreForRequest = null;
  if (tonalForRequest && state.nativeBlob && state.userBlob) {
    try {
      const { score } = await scorePronunciationPitch(state.userBlob, state.nativeBlob);
      pitchScoreForRequest = score;
    } catch { /* graceful fallback - segmental-only */ }
  }
  let result;
  try {
    result = await api('/api/pronunciation', {
      method: 'POST',
      body: {
        audioBase64: base64,
        targetText: state.current.text,
        language: state.language,
        requestId: crypto.randomUUID(),
        activityKind: 'mirror',
        ...state.courseContext,
        ...(pitchScoreForRequest != null ? { toneScore: pitchScoreForRequest } : {}),
      },
    });
  } catch (e) {
    state.busy = false;
    if (e.status === 429) showToast(t('mirror.quotaExceeded') || 'Something went wrong. Please try again in a moment.', 'error');
    else showToast(t('mirror.scoreError') || 'Could not score audio.', 'error');
    return;
  }
  state.lastResult = result;

  renderTarget(root.querySelector('[data-slot="target"]'));

  // For tonal target languages (Mandarin, etc.) blend pitch-contour
  // similarity into the overall score. Both blobs are already in memory:
  //   state.nativeBlob — model TTS audio
  //   state.userBlob   — user's recording
  // pitchAnalysis decodes them client-side via Web Audio, runs YIN-style
  // autocorrelation per frame, and Pearson-correlates the contours.
  // segmental score is ALWAYS preserved; pitch is a blended bonus/penalty.
  const isTonal = LANGUAGES[state.language]?.tonal === true;
  let pitchScore = pitchScoreForRequest;
  if (pitchScore == null && isTonal && state.nativeBlob && state.userBlob) {
    try {
      const { score } = await scorePronunciationPitch(state.userBlob, state.nativeBlob);
      pitchScore = score;
    } catch { /* graceful — silent fall back to segmental-only */ }
  }
  const segmentalScore = result.overallScore || 0;
  const blendedScore = (pitchScore != null)
    ? (0.6 * segmentalScore + 0.4 * pitchScore)
    : segmentalScore;
  const scorePct = Math.round(blendedScore * 100);
  const tone = scorePct >= 80 ? 'good' : scorePct >= 50 ? 'mid' : 'bad';
  const resultHost = root.querySelector('[data-slot="result"]');
  if (resultHost) {
    resultHost.hidden = false;
    // Tonal disclosure copy now reflects whether pitch was ACTUALLY scored.
    // pitchScore != null  → "tone scored at X%" — real feedback
    // pitchScore == null  → "tone scoring couldn't run on this take" — fall back
    // not isTonal         → no note
    const tonalNote = isTonal
      ? (pitchScore != null
          ? `<p class="mirror-tonal-note" role="note">${
              (t('mirror.tonalScored') || 'Tone match: {pct}% (pitch contour vs. model). Blended with segmental accuracy for the overall %.').replace('{pct}', Math.round(pitchScore * 100))
            }</p>`
          : `<p class="mirror-tonal-note" role="note">${t('mirror.tonalBeta') || 'Heads-up: couldn\'t score tones on this take (too short or unvoiced). Match the model voice\'s pitch contour by ear; the % grades segmental accuracy only.'}</p>`)
      : '';
    resultHost.innerHTML = `
      <div class="mirror-score" data-tone="${tone}" role="status" aria-live="polite" aria-atomic="true">
        <div class="mirror-score-num">${scorePct}<small>%</small></div>
        <div class="mirror-score-label">${
          scorePct >= 80 ? (t('mirror.scoreGreat') || 'Great match!')
          : scorePct >= 50 ? (t('mirror.scoreOk') || 'Solid — try once more.')
          : (t('mirror.scoreLow') || 'Focus on the red words.')
        }</div>
      </div>
      ${tonalNote}
      <div class="mirror-contour" data-slot="contour"></div>
      <div class="mirror-feedback">
        <ul class="mirror-words">
          ${(result.perWord || []).map((w) => {
            const tier = w.score >= 0.8 ? (t('mirror.scoreTierGood') || 'Good')
                       : w.score >= 0.5 ? (t('mirror.scoreTierOk')   || 'OK')
                       :                    (t('mirror.scoreTierWeak') || 'Needs work');
            const cls = w.score >= 0.8 ? 's-good' : w.score >= 0.5 ? 's-mid' : 's-bad';
            return `
            <li class="mw ${cls}" aria-label="${escapeHtml(`${w.word}: ${tier} (${Math.round(w.score * 100)}%)`)}">
              <span class="mw-word">${escapeHtml(w.word)}</span>
              <span class="mw-score" aria-hidden="true">${Math.round(w.score * 100)}</span>
              <span class="mw-tier sr-only">${escapeHtml(tier)}</span>
              ${w.suggestion ? `<span class="mw-suggestion muted small">${escapeHtml(w.suggestion)}</span>` : ''}
            </li>`;
          }).join('')}
        </ul>
      </div>
      <div class="mirror-actions">
        <button type="button" class="btn btn-ghost btn-sm" data-act="redo" data-i18n="mirror.tryAgain">Try again</button>
      </div>
    `;
    // Render the side-by-side pitch contour ONLY for tonal targets — the
    // visualization is meaningful for tone matching but adds noise for
    // non-tonal languages where pitch isn't part of the score.
    if (isTonal && state.nativeBlob && state.userBlob) {
      const contourHost = resultHost.querySelector('[data-slot="contour"]');
      if (contourHost) {
        mountPitchContour({ host: contourHost, userBlob: state.userBlob, refBlob: state.nativeBlob })
          .catch(() => { /* graceful — contour is decorative */ });
      }
    }
  }

  trackEvent('lesson_complete', { kind: 'mirror', score: scorePct, language: state.language });
  if (scorePct >= 80) {
    maybeShowSupportPrompt('mirror_high_score');
    celebrate({ kind: 'streak', originX: window.innerWidth / 2, originY: window.innerHeight * 0.4 }).catch(() => {});
    // /api/pronunciation already persists the authoritative voice_turn,
    // correctness, activity summary, and XP under its idempotent request ID.
    // Rendering the returned award avoids a second client-created voice_turn.
    const awardedXp = Math.max(0, Number(result.progress?.xpDelta || 0));
    if (awardedXp) floatXP(awardedXp, root.querySelector('.mirror-row-user .btn')).catch(() => {});
  } else if (scorePct < 40) {
    shake(root.querySelector('.mirror-row-user .btn'), { intensity: 6 }).catch(() => {});
  }
  state.busy = false;
}

function bindStage(root) {
  root.addEventListener('click', async (e) => {
    const chip = e.target.closest('[data-phrase-id]');
    if (chip) {
      pickPhrase(root, { id: chip.dataset.phraseId });
      return;
    }
    const btn = e.target.closest('[data-act]');
    if (!btn) return;
    // Back button is a navigation, not an async action — don't gate it on
    // aria-busy so users can always escape the view.
    if (btn.dataset.act === 'back') {
      navigateToCourseReturn('practice');
      return;
    }
    if (btn.disabled || btn.getAttribute('aria-busy') === 'true') return;
    btn.setAttribute('aria-busy', 'true');
    const act = btn.dataset.act;
    try {
      if (act === 'use-custom') {
        const inp = root.querySelector('#mirror-custom-input');
        const text = (inp?.value || '').trim();
        if (text.length < 2) {
          showToast(t('mirror.typeMore') || 'Type at least a couple of words.', 'info');
          return;
        }
        pickPhrase(root, { custom: text });
      } else if (act === 'listen' && state.current) {
        await listenNative(root);
      } else if (act === 'record' && state.current && !state.busy) {
        if (!state.recording) {
          const ok = await ensureMic();
          if (!ok) return;
          startRecording(root);
        } else {
          const blob = await stopRecording(root);
          if (blob) await score(root, blob);
        }
      } else if (act === 'redo') {
        state.userBlob = null;
        state.userWave = null;
        state.lastResult = null;
        drawWave(root.querySelector('[data-slot="wave-user"]'), null);
        renderTarget(root.querySelector('[data-slot="target"]'));
        const resultHost = root.querySelector('[data-slot="result"]');
        if (resultHost) { resultHost.hidden = true; resultHost.innerHTML = ''; }
      }
    } finally {
      btn.removeAttribute('aria-busy');
    }
  });
}

async function loadCorpus() {
  // Reuse the karaoke phrase corpus — no need for a parallel data source.
  try {
    const r = await fetch(`/i18n/karaoke/${state.language}.json`, { cache: 'force-cache' });
    if (!r.ok) throw new Error('no_corpus');
    const data = await r.json();
    const items = Array.isArray(data.items) ? data.items : [];
    // Prefer everyday phrases over tongue twisters for first-time users.
    state.phrases = items.sort((a, b) => {
      const ra = a.category === 'phrase' ? 0 : 1;
      const rb = b.category === 'phrase' ? 0 : 1;
      return ra - rb;
    });
  } catch {
    state.phrases = [];
  }
}

export async function mount(root, params = {}) {
  state = freshState();
  const billing = window.__habla?.billing;
  state.language = params.lang || params.language || billing?.language || getLang() || 'en';
  state.nativeLanguage = params.nativeLanguage || billing?.nativeLanguage || state.nativeLanguage;
  state.level = normalizeLevel(params.level || billing?.level, DEFAULT_LEVEL);
  state.courseContext = mergeCourseContextV3({
    targetLanguage: state.language,
    nativeLanguage: state.nativeLanguage,
    level: state.level,
    source: 'mirror',
  }, params);
  root.innerHTML = shellHTML();
  bindStage(root);
  pageEnter(root).catch(() => {});
  trackEvent('view_changed', { view: 'mirror' });
  await loadCorpus();
  renderSuggested(root.querySelector('[data-slot="suggested"]'));

  // Re-draw waveforms on resize so the canvas stays sharp at any width.
  state._onResize = () => {
    drawWave(root.querySelector('[data-slot="wave-native"]'), state.nativeWave, '#9aa6ff');
    drawWave(root.querySelector('[data-slot="wave-user"]'), state.userWave, '#7ed7c1');
  };
  window.addEventListener('resize', state._onResize);
}

export function unmount() {
  if (state?._onResize) window.removeEventListener('resize', state._onResize);
  if (state?.recorder) try { state.recorder.stop(); } catch {}
  if (state?.micStream) state.micStream.getTracks().forEach((tk) => { try { tk.stop(); } catch {} });
  state = null;
}
