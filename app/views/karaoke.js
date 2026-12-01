// Pronunciation Karaoke.
//
// Flow:
//   1. Pick a phrase (tongue twister or everyday phrase) for the target language.
//   2. Tap "Listen" → /api/tts streams the model voice. Words highlight in turn.
//   3. Tap "Repeat" → MediaRecorder captures user audio.
//   4. POST audio to /api/pronunciation. The server returns a per-word
//      similarity score without exposing the raw transcript. Each target word is colored:
//          green  ≥ 0.8
//          amber  0.5–0.8
//          red    < 0.5
//   5. Show overall score, allow retry, award XP / +1 heart on a perfect run.

import { api, apiBinary } from '../api.js';
import { getIdToken } from '../auth.js';
import { showToast } from '../components/toast.js';
import { playAudioStream, playAudioStreamWithTimestamps } from '../lib/audio.js';
import { celebrate, floatXP, pageEnter, shake } from '../lib/motion.js';
import { trackEvent } from '../lib/analytics.js';
import { wrapAsync } from '../lib/errors.js';
import { maybeShowSupportPrompt } from '../lib/supporter.js';
import { getStoredPersona } from '../lib/personas.js';
import { t, getLang } from '/i18n/index.js';
import { navigate } from '../router.js';
import { LANGUAGES } from '/lib/languages.js';
import { DEFAULT_LEVEL, friendlyCefrLevelLabel, normalizeLevel, validLevelOrNull } from '/lib/levels.js';
import { scorePronunciationPitch } from '../lib/pitchAnalysis.js';
import { mountPitchContour } from '../components/pitchContour.js';
import {
  mergeCourseContextV3,
  resolveCourseReturnV3,
} from '../lib/courseContextV3.js';

let state = null;

function freshState() {
  return {
    language: 'en',
    nativeLanguage: getLang(),
    level: DEFAULT_LEVEL,
    items: [],
    current: null,
    speakingCtrl: null,
    recorder: null,
    chunks: [],
    recording: false,
    micStream: null,
    lastResult: null,
    busy: false,
    // Captured TTS reference audio for the current item — used by the
    // pitch-contour scorer for tonal target languages. Reset whenever the
    // user picks a new phrase or replays.
    nativeBlob: null,
    annotations: new Map(),
    recordingPending: false,
    recordingAttempt: null,
    scoringAttempt: null,
    courseContext: {},
    courseBinding: null,
  };
}

function navigateToCourseReturn(fallbackName = 'practice', fallbackParams = {}) {
  const destination = resolveCourseReturnV3(state?.courseContext, fallbackName, fallbackParams);
  navigate(destination.name, destination.params);
}

function shellHTML() {
  return `
    <div class="kara-shell tw:mx-auto tw:w-full tw:max-w-6xl tw:min-w-0">
      <header class="kara-head">
        <button type="button" class="icon-btn kara-back" data-act="back" aria-label="${t('common.back') || 'Back'}">
          <i class="fa-solid fa-arrow-left"></i>
        </button>
        <span class="kara-eyebrow"><i class="fa-solid fa-microphone-lines"></i> <span data-i18n="karaoke.eyebrow">Karaoke</span></span>
        <h1 class="kara-h1" data-i18n="karaoke.title">Pronunciation Karaoke</h1>
        <p class="kara-sub" data-i18n="karaoke.subtitle">Listen, repeat, see how every word lands.</p>
      </header>
      <div class="kara-body">
        <aside class="kara-list glass" data-slot="list"></aside>
        <section class="kara-stage glass" data-slot="stage">
          <div class="kara-empty" data-i18n="karaoke.pickOne">Pick a phrase to start.</div>
        </section>
      </div>
    </div>
  `;
}

function escapeHtml(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  })[c]);
}

function tokenize(s) {
  return String(s || '').split(/(\s+|[.,!?¿¡;:])/g).filter((p) => p && /\S/.test(p));
}

function isWord(s) { return /\p{L}/u.test(s); }

function difficultyLabel(value) {
  const level = validLevelOrNull(value);
  return level ? friendlyCefrLevelLabel(level) : String(value || '');
}

function createRecordingBlob(recorder, chunks = []) {
  const parts = Array.isArray(chunks) ? chunks.filter(Boolean) : [];
  const chunkType = parts.find((part) => String(part?.type || '').trim())?.type;
  const mimeType = String(chunkType || recorder?.mimeType || '').trim();
  return mimeType ? new Blob(parts, { type: mimeType }) : new Blob(parts);
}

function recordingMimeForRequest(blob) {
  return String(blob?.type || '').split(';', 1)[0].trim().toLowerCase();
}

async function blobToBase64(blob) {
  const reader = new FileReader();
  return await new Promise((resolve, reject) => {
    reader.onloadend = () => resolve(String(reader.result || '').split(',')[1] || '');
    reader.onerror = reject;
    reader.readAsDataURL(blob);
  });
}

function phraseSelectionLocked(snapshot = state) {
  return Boolean(snapshot?.recordingPending || snapshot?.recording || snapshot?.recorder || snapshot?.recordingAttempt || snapshot?.scoringAttempt);
}

function serverScoreForDisplay(result = {}) {
  const value = Number(result?.effectiveScore ?? result?.score ?? result?.overallScore ?? 0);
  return Number.isFinite(value) ? Math.max(0, Math.min(1, value)) : 0;
}

function syncSelectionLocks(root) {
  const locked = phraseSelectionLocked();
  root.querySelectorAll('.kara-pick, [data-act="listen"], [data-act="next"]').forEach((button) => {
    button.disabled = locked;
    if (locked) button.setAttribute('aria-disabled', 'true');
    else button.removeAttribute('aria-disabled');
  });
}

function clearScoringAttempt(root) {
  if (!state) return;
  state.busy = false;
  state.scoringAttempt = null;
  if (root?.querySelectorAll) syncSelectionLocks(root);
}

function renderList(host) {
  const items = state.items;
  if (!items.length) {
    host.innerHTML = `<div class="kara-empty">${t('karaoke.empty') || 'No phrases for this language yet.'}</div>`;
    return;
  }
  // Group by category for an organized scrolling list.
  const groups = items.reduce((acc, it) => {
    const k = it.category || 'phrase';
    (acc[k] ||= []).push(it);
    return acc;
  }, {});
  const order = ['course_phrase', 'tongue_twister', 'phrase'];
  const labels = {
    course_phrase: t('karaoke.cat.course_phrase') || 'Your course phrases',
    tongue_twister: t('karaoke.cat.tongue_twister') || 'Tongue twisters',
    phrase: t('karaoke.cat.phrase') || 'Everyday phrases',
  };
  host.innerHTML = order.filter((k) => groups[k]?.length).map((k) => `
    <section class="kara-group">
      <h3>${labels[k]}</h3>
      <ul>
        ${groups[k].map((it) => `
          <li>
            <button type="button" class="kara-pick ${state.current?.id === it.id ? 'is-active' : ''}" data-id="${it.id}" ${phraseSelectionLocked() ? 'disabled aria-disabled="true"' : ''}>
              <span class="kara-pick-text">${escapeHtml(it.text)}</span>
              <span class="kara-pick-meta">${escapeHtml(difficultyLabel(it.difficulty))}</span>
            </button>
          </li>
        `).join('')}
      </ul>
    </section>
  `).join('');
}

function annotationHTML(annotation = null) {
  if (!annotation) {
    return `<div class="kara-coach muted" data-slot="annotation">${t('karaoke.coachLoading') || 'Preparing pronunciation coaching…'}</div>`;
  }
  const words = Array.isArray(annotation.words) ? annotation.words : [];
  const wordHTML = (word) => `
    <span class="${word.tricky ? 'is-tricky' : ''}">
      <b>${escapeHtml(word.word || word.text || '')}</b>
      ${word.ipa ? ` ${escapeHtml(word.ipa)}` : ''}
      ${word.stress ? ` · ${escapeHtml(word.stress)}` : ''}
      ${word.gloss ? `<small>${escapeHtml(word.gloss)}</small>` : ''}
    </span>`;
  const primaryWords = words.slice(0, 8);
  const extraWords = words.slice(8);
  return `
    <aside class="kara-coach" data-slot="annotation">
      <div class="kara-coach-meta">
        <span><i class="fa-solid fa-gauge-high" aria-hidden="true"></i>${escapeHtml(annotation.paceBand || '')}${annotation.paceWpm ? ` · ${Number(annotation.paceWpm)} WPM` : ''}</span>
      </div>
      ${annotation.connectedSpeech ? `<p><strong>${t('karaoke.connectedSpeech') || 'Connect it'}:</strong> ${escapeHtml(annotation.connectedSpeech)}</p>` : ''}
      ${annotation.mnemonic ? `<p><strong>${t('karaoke.memoryTip') || 'Memory tip'}:</strong> ${escapeHtml(annotation.mnemonic)}</p>` : ''}
      ${primaryWords.length ? `<div class="kara-word-coach">${primaryWords.map(wordHTML).join('')}</div>` : ''}
      ${extraWords.length ? `<details class="kara-word-more">
        <summary>${escapeHtml(t('karaoke.moreWords') || `Show ${extraWords.length} more words`)}</summary>
        <div class="kara-word-coach">${extraWords.map(wordHTML).join('')}</div>
      </details>` : ''}
    </aside>`;
}

function renderStage(host, item) {
  if (!host) return;
  if (!item) {
    host.innerHTML = `<div class="kara-empty">${t('karaoke.pickOne') || 'Pick a phrase to start.'}</div>`;
    return;
  }
  const tokens = tokenize(item.text);
  host.innerHTML = `
    <div class="kara-target" data-slot="target">
      ${tokens.map((tok, i) => isWord(tok)
          ? `<span class="kw" data-i="${i}">${escapeHtml(tok)}</span>`
          : `<span class="ks">${escapeHtml(tok)}</span>`
        ).join('')}
    </div>
    <p class="kara-translation">${escapeHtml(item.translation || '')}</p>
    ${annotationHTML(state.annotations.get(item.id))}
    <div class="kara-controls">
      <button type="button" class="btn btn-ghost-light" data-act="listen" ${phraseSelectionLocked() ? 'disabled aria-disabled="true"' : ''}>
        <i class="fa-solid fa-volume-high"></i> ${t('karaoke.listen') || 'Listen'}
      </button>
      <button type="button" class="btn btn-primary kara-record" data-act="record" ${state.scoringAttempt ? 'disabled' : ''}>
        <i class="fa-solid fa-microphone"></i> <span data-bind="record-label">${t('karaoke.record') || 'Tap to record'}</span>
      </button>
      <button type="button" class="btn btn-ghost-light" data-act="next" ${phraseSelectionLocked() ? 'disabled aria-disabled="true"' : ''}>
        <i class="fa-solid fa-forward"></i> ${t('karaoke.next') || 'Next'}
      </button>
    </div>
    <div class="kara-result" data-slot="result" hidden></div>
  `;
}

// Build a flat `charIndex → wordEl` map for the rendered phrase. The DOM
// preserves source order (word + non-word fragments), and word elements
// carry `data-i` set to the token index. We walk the original phrase
// character-by-character so the lookup matches what ElevenLabs returns:
// it emits one alignment row per CHARACTER of the original `text` we sent.
function buildCharToWordMap(phrase) {
  const map = new Array(phrase.length);
  map.fill(-1);
  const matches = String(phrase || '').matchAll(/[\p{L}\p{N}]+(?:['’\-][\p{L}\p{N}]+)*/gu);
  let wordIndex = 0;
  for (const match of matches) {
    const start = Number(match.index) || 0;
    for (let offset = 0; offset < match[0].length; offset += 1) {
      map[start + offset] = wordIndex;
    }
    wordIndex += 1;
  }
  return map;
}

async function playReference(item) {
  if (state.speakingCtrl) try { state.speakingCtrl.stop(); } catch {}
  const wordEls = Array.from(document.querySelectorAll('.kara-target .kw'));
  wordEls.forEach((el) => el.classList.remove('lit'));
  const charToWord = buildCharToWordMap(item.text);
  let highestWord = -1;

  const lightWord = (wordIdx) => {
    if (wordIdx <= highestWord || wordIdx < 0) return;
    highestWord = wordIdx;
    for (let i = 0; i <= wordIdx && i < wordEls.length; i++) {
      wordEls[i].classList.add('lit');
    }
  };

  const persona = getStoredPersona();
  try {
    const r = await apiBinary('/api/tts', {
      text: item.text,
      language: state.language,
      personaId: persona?.id,
      // Switch to the timestamp endpoint so word highlights fire on real
      // character offsets instead of the duration-divided approximation.
      timestamps: true,
    });
    state.speakingCtrl = await playAudioStreamWithTimestamps(r, {
      // Capture the assembled TTS Blob so the pitch scorer can compare the
      // user's contour against the model's. Stored on state so the score()
      // step (after the user records themselves) can reach it.
      onBlob: (blob) => { state.nativeBlob = blob; },
      onCharProgress: (charIndex) => {
        // Map char → word; only advance forward (no rewind on partial
        // overlap from the next chunk's normalized variant).
        if (charIndex < 0 || charIndex >= charToWord.length) return;
        const w = charToWord[charIndex];
        if (w >= 0) lightWord(w);
      },
      onEnd: () => {
        // Fade highlights out so the user gets a clean state for retry.
        wordEls.forEach((el) => el.classList.remove('lit'));
        state.speakingCtrl = null;
      },
      onError: () => {
        wordEls.forEach((el) => el.classList.remove('lit'));
        state.speakingCtrl = null;
      },
    });
  } catch {
    showToast(t('karaoke.ttsError') || 'Could not play audio.', 'error');
  }
}

async function ensureMic() {
  if (state.micStream) return state.micStream;
  try {
    state.micStream = await navigator.mediaDevices.getUserMedia({
      audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
    });
    return state.micStream;
  } catch {
    showToast(t('voice.denied') || 'Microphone access denied.', 'error');
    return null;
  }
}

function startRecording(root) {
  // Double-tap guard: `state.recording` is set on line below the MediaRecorder
  // construction, so a fast second tap could create a parallel recorder while
  // recording is still false. Check `state.recorder` first to close the race.
  if (state.recorder) return;
  if (state.recording || !state.micStream || !state.current) return;
  state.chunks = [];
  try {
    state.recorder = new MediaRecorder(state.micStream, { mimeType: 'audio/webm' });
  } catch {
    try {
      state.recorder = new MediaRecorder(state.micStream);
    } catch {
      state.recordingPending = false;
      syncSelectionLocks(root);
      return;
    }
  }
  state.recordingAttempt = {
    requestId: crypto.randomUUID(),
    itemId: state.current.id,
    item: { ...state.current },
    language: state.language,
    courseContext: { ...state.courseContext },
    courseBinding: state.courseBinding ? { ...state.courseBinding } : null,
  };
  const recorder = state.recorder;
  recorder.ondataavailable = (e) => { if (e.data.size > 0) state.chunks.push(e.data); };
  try {
    recorder.start(250);
  } catch {
    state.recorder = null;
    state.recordingPending = false;
    state.recordingAttempt = null;
    syncSelectionLocks(root);
    return;
  }
  state.recordingPending = false;
  state.recording = true;
  const lab = root.querySelector('[data-bind="record-label"]');
  if (lab) lab.textContent = t('karaoke.stop') || 'Tap to stop';
  root.querySelector('.kara-record')?.classList.add('is-recording');
  syncSelectionLocks(root);
}

async function stopRecording(root) {
  if (!state.recorder) return null;
  const recorder = state.recorder;
  const chunks = state.chunks || [];
  const blob = await new Promise((resolve) => {
    recorder.onstop = () => resolve(createRecordingBlob(recorder, chunks));
    try { recorder.stop(); } catch { resolve(null); }
  });
  state.recording = false;
  state.chunks = [];
  state.recorder = null;
  if (!blob?.size) state.recordingAttempt = null;
  const lab = root.querySelector('[data-bind="record-label"]');
  if (lab) lab.textContent = t('karaoke.record') || 'Tap to record';
  root.querySelector('.kara-record')?.classList.remove('is-recording');
  syncSelectionLocks(root);
  return blob;
}

async function score(root, blob) {
  const recordingAttempt = state.recordingAttempt;
  if (!blob || !state.current || !recordingAttempt || state.scoringAttempt) return;
  if (state.current.id !== recordingAttempt.itemId) {
    state.recordingAttempt = null;
    syncSelectionLocks(root);
    return;
  }
  const scoringItem = recordingAttempt.item;
  const scoringLanguage = recordingAttempt.language;
  const referenceBlob = state.nativeBlob;
  const attemptId = recordingAttempt.requestId;
  state.recordingAttempt = null;
  state.scoringAttempt = { attemptId, itemId: scoringItem.id };
  state.busy = true;
  syncSelectionLocks(root);
  let base64;
  try {
    base64 = await blobToBase64(blob);
    if (!base64) throw new Error('empty_recording');
  } catch {
    clearScoringAttempt(root);
    showToast(t('karaoke.scoreError') || 'Could not score audio.', 'error');
    return;
  }

  const tonalForRequest = LANGUAGES[scoringLanguage]?.tonal === true;
  let pitchScoreForRequest = null;
  if (tonalForRequest && referenceBlob && blob) {
    try {
      const { score: ps } = await scorePronunciationPitch(blob, referenceBlob);
      pitchScoreForRequest = ps;
    } catch { /* graceful fallback - segmental-only */ }
  }

  let result;
  try {
    result = await api('/api/pronunciation', {
      method: 'POST',
      body: {
        audioBase64: base64,
        mime: recordingMimeForRequest(blob),
        targetText: scoringItem.text,
        language: scoringLanguage,
        requestId: attemptId,
        activityKind: 'karaoke',
        ...(scoringItem.contentBinding && recordingAttempt.courseBinding ? {
          ...recordingAttempt.courseContext,
          source: recordingAttempt.courseBinding.source || recordingAttempt.courseContext.source,
        } : { source: 'karaoke_browse' }),
        ...(pitchScoreForRequest != null ? { toneScore: pitchScoreForRequest } : {}),
      },
    });
  } catch (e) {
    clearScoringAttempt(root);
    if (e.status === 429) showToast(t('common.error') || 'Something went wrong. Please try again in a moment.', 'error');
    else showToast(t('karaoke.scoreError') || 'Could not score audio.', 'error');
    return;
  }
  state.lastResult = result;

  // Color each target word by score.
  const tokens = tokenize(scoringItem.text);
  const wordIdx = tokens.map((_, i) => i).filter((i) => isWord(tokens[i]));
  const perWord = result.perWord || [];
  const targetEls = root.querySelectorAll('.kara-target .kw');
  targetEls.forEach((el, i) => {
    const ti = wordIdx.indexOf(Number(el.dataset.i));
    const w = perWord[ti];
    if (!w) return;
    el.classList.remove('s-good', 's-mid', 's-bad', 'lit');
    el.classList.add(w.score >= 0.8 ? 's-good' : w.score >= 0.5 ? 's-mid' : 's-bad');
    // a11y + colorblind-friendly: don't rely on color alone. Surface the score
    // tier as both an aria-label (for screen readers) and a title (hover hint).
    // The label keeps the suggestion when one exists so we don't lose info.
    const tierLabel = w.score >= 0.8 ? (t('karaoke.scoreTierGood') || 'Good')
                    : w.score >= 0.5 ? (t('karaoke.scoreTierOk')   || 'OK')
                    :                   (t('karaoke.scoreTierWeak') || 'Needs work');
    const wordText = el.textContent || '';
    const a11y = `${wordText}: ${tierLabel} (${Math.round((w.score || 0) * 100)}%)`;
    el.setAttribute('aria-label', a11y);
    el.title = w.suggestion ? `${a11y} — ${w.suggestion}` : a11y;
  });

  // The server-recorded score is the only overall grade. Local pitch analysis
  // remains a separate tonal-language coaching metric.
  const isTonal = LANGUAGES[scoringLanguage]?.tonal === true;
  let pitchScore = pitchScoreForRequest;
  if (pitchScore == null && isTonal && referenceBlob && blob) {
    try {
      const { score: ps } = await scorePronunciationPitch(blob, referenceBlob);
      pitchScore = ps;
    } catch { /* graceful fallback — segmental-only */ }
  }
  const scorePct = Math.round(serverScoreForDisplay(result) * 100);
  const resultHost = root.querySelector('[data-slot="result"]');
  if (resultHost) {
    resultHost.hidden = false;
    // Disclosure copy reflects whether pitch was actually scored on this take.
    const tonalNote = isTonal
      ? (pitchScore != null
          ? `<p class="kara-tonal-note" role="note">${
              (t('karaoke.tonalScored') || 'Tone match: {pct}% (pitch contour vs. model). This is separate coaching; the overall score comes from the pronunciation check.').replace('{pct}', Math.round(pitchScore * 100))
            }</p>`
          : `<p class="kara-tonal-note" role="note">${t('karaoke.tonalBeta') || 'Heads-up: couldn\'t score tones on this take (too short or unvoiced). Match the model voice\'s pitch by ear; the % grades segmental accuracy only.'}</p>`)
      : '';
    resultHost.innerHTML = `
      <div class="kara-score" data-tone="${scorePct >= 80 ? 'good' : scorePct >= 50 ? 'mid' : 'bad'}" role="status" aria-live="polite" aria-atomic="true">
        <strong>${scorePct}%</strong>
        <small>${
          scorePct >= 80 ? (t('karaoke.scoreGreat') || 'Great pronunciation!')
          : scorePct >= 50 ? (t('karaoke.scoreOk') || 'Solid — try once more.')
          : (t('karaoke.scoreLow') || 'Focus on the red words.')
        }</small>
      </div>
      ${tonalNote}
      <div class="kara-contour" data-slot="contour"></div>
      ${(result.weakItems || result.weakWords || []).length
        ? `<p class="kara-heard">${escapeHtml(t('practice.mixed.weakWords') || 'Focus words')}: <em>${escapeHtml(
            (result.weakItems || result.weakWords).join(', '),
          )}</em></p>`
        : ''}
    `;
    // Render the side-by-side pitch contour ONLY for tonal targets — the
    // visualization is meaningful for tone matching but adds noise for
    // non-tonal languages where pitch isn't part of the score.
    if (isTonal && referenceBlob && blob) {
      const contourHost = resultHost.querySelector('[data-slot="contour"]');
      if (contourHost) {
        mountPitchContour({ host: contourHost, userBlob: blob, refBlob: referenceBlob })
          .catch(() => { /* graceful — contour is decorative */ });
      }
    }
  }

  trackEvent('lesson_complete', { kind: 'karaoke', score: scorePct, language: scoringLanguage });
  const xpDelta = Number(result?.progress?.xpDelta || result?.completion?.progress?.xpDelta || 0);
  if (xpDelta > 0) floatXP(xpDelta, root.querySelector('.kara-record')).catch(() => {});

  if (scorePct >= 80) {
    maybeShowSupportPrompt('karaoke_high_score');
    celebrate({ kind: 'streak', originX: window.innerWidth / 2, originY: window.innerHeight * 0.4 }).catch(() => {});
  } else if (scorePct < 40) {
    shake(root.querySelector('.kara-record'), { intensity: 6 }).catch(() => {});
  }
  state.busy = false;
  state.scoringAttempt = null;
  syncSelectionLocks(root);
}

async function loadAnnotation(root, item) {
  if (!item || state.annotations.has(item.id)) return;
  const selectedId = item.id;
  try {
    const response = await api('/api/karaoke', {
      method: 'POST',
      body: {
        text: item.text,
        language: state.language,
        nativeLanguage: state.nativeLanguage,
        level: state.level,
      },
    });
    if (!state || state.current?.id !== selectedId) return;
    state.annotations.set(selectedId, response.annotation || {});
    if (state.scoringAttempt || state.recording) return;
    renderStage(root.querySelector('[data-slot="stage"]'), state.current);
  } catch {
    if (!state || state.current?.id !== selectedId) return;
    state.annotations.set(selectedId, {});
    if (state.scoringAttempt || state.recording) return;
    renderStage(root.querySelector('[data-slot="stage"]'), state.current);
  }
}

async function pickItem(root, id) {
  if (phraseSelectionLocked()) return;
  state.current = state.items.find((i) => i.id === id) || null;
  if (!state.current) return;
  // Drop the previous item's reference audio so the pitch scorer doesn't
  // compare against a stale phrase. nativeBlob refills when "Listen" runs.
  state.nativeBlob = null;
  trackEvent('lesson_start', { kind: 'karaoke', id });
  renderList(root.querySelector('[data-slot="list"]'));
  renderStage(root.querySelector('[data-slot="stage"]'), state.current);
  loadAnnotation(root, state.current);
}

function bindStage(root) {
  root.addEventListener('click', wrapAsync(async (e) => {
    const pick = e.target.closest('.kara-pick');
    if (pick) {
      if (phraseSelectionLocked()) return;
      const id = pick.dataset.id;
      pickItem(root, id);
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
    if (state.scoringAttempt) return;
    // Per-button re-entry guard: blocks rapid double-taps on listen/record/next.
    if (btn.disabled || btn.getAttribute('aria-busy') === 'true') return;
    btn.setAttribute('aria-busy', 'true');
    const act = btn.dataset.act;
    try {
      if (act === 'listen' && state.current) {
        await playReference(state.current);
      } else if (act === 'record' && state.current && !state.busy) {
        if (!state.recording) {
          state.recordingPending = true;
          syncSelectionLocks(root);
          const ok = await ensureMic();
          if (!state) return;
          if (!ok) {
            state.recordingPending = false;
            syncSelectionLocks(root);
            return;
          }
          startRecording(root);
        } else {
          const blob = await stopRecording(root);
          if (blob) await score(root, blob);
        }
      } else if (act === 'next') {
        if (phraseSelectionLocked()) return;
        const idx = state.items.findIndex((i) => i.id === state.current?.id);
        const next = state.items[(idx + 1) % state.items.length];
        pickItem(root, next.id);
      }
    } finally {
      btn.removeAttribute('aria-busy');
    }
  }, 'karaoke.stage.click'));
}

async function loadCorpus() {
  if (state.courseContext?.topicId) {
    try {
      const courseResponse = await api('/api/karaoke', {
        method: 'POST',
        body: {
          action: 'catalog',
          language: state.language,
          nativeLanguage: state.nativeLanguage,
          level: state.level,
          ...state.courseContext,
        },
      });
      if (Array.isArray(courseResponse?.items) && courseResponse.items.length) {
        state.courseBinding = courseResponse.contentBinding || null;
        state.items = courseResponse.items.map((item, index) => ({
          ...item,
          translation: '',
          __order: index,
          __distance: 0,
        }));
        return;
      }
    } catch { /* Fall back to ungraded browse phrases. */ }
  }
  try {
    const r = await fetch(`/i18n/karaoke/${state.language}.json`, { cache: 'force-cache' });
    if (!r.ok) throw new Error('no_corpus');
    const data = await r.json();
    const levelOrder = ['A0', 'A1', 'A2', 'B1', 'B2', 'C1', 'C2'];
    const learnerRank = Math.max(0, levelOrder.indexOf(state.level));
    const corpusNativeLanguage = state.language === 'en' ? 'es' : 'en';
    state.items = (Array.isArray(data.items) ? data.items : [])
      .map((item, index) => ({
        ...item,
        translation: state.nativeLanguage === corpusNativeLanguage ? item.translation : '',
        translationLanguage: corpusNativeLanguage,
        __order: index,
        __distance: Math.abs(Math.max(0, levelOrder.indexOf(normalizeLevel(item.difficulty, state.level))) - learnerRank),
      }))
      .filter((item) => item.__distance <= 1)
      .sort((a, b) => a.__distance - b.__distance || a.__order - b.__order);
    state.courseBinding = null;
  } catch {
    state.items = [];
    state.courseBinding = null;
  }
}

export async function mount(root, params = {}) {
  state = freshState();
  const billing = window.__habla?.billing;
  state.language = params.lang || params.language || billing?.language || 'en';
  state.nativeLanguage = params.nativeLanguage || billing?.nativeLanguage || state.nativeLanguage;
  state.level = normalizeLevel(params.level || billing?.level, DEFAULT_LEVEL);
  state.courseContext = mergeCourseContextV3({
    targetLanguage: state.language,
    nativeLanguage: state.nativeLanguage,
    level: state.level,
    source: 'karaoke',
  }, params);
  root.innerHTML = shellHTML();
  bindStage(root);
  pageEnter(root).catch(() => {});
  trackEvent('view_changed', { view: 'karaoke' });
  await loadCorpus();
  renderList(root.querySelector('[data-slot="list"]'));
  // Auto-pick the first item so the stage is never empty.
  if (state.items[0]) pickItem(root, state.items[0].id);
}

export function unmount() {
  if (state?.speakingCtrl) try { state.speakingCtrl.stop(); } catch {}
  if (state?.recorder)     try { state.recorder.stop(); } catch {}
  if (state?.micStream)    state.micStream.getTracks().forEach((tk) => { try { tk.stop(); } catch {} });
  state = null;
}

export const __karaokeViewTest = {
  createRecordingBlob,
  recordingMimeForRequest,
  blobToBase64,
  phraseSelectionLocked,
  serverScoreForDisplay,
};
