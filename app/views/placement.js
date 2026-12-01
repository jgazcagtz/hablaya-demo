// Adaptive CEFR placement test UI.
//
// Mounts inside a <dialog> opened from onboarding step 3 (and from Settings →
// "Re-take placement"). Handles the full lifecycle:
//
//   start()  → POST /api/placement/start         → first item
//   answer() → POST /api/placement/answer        → next item or { done }
//   complete() → POST /api/placement/complete    → final CEFR result
//
// On success, calls the host's `onComplete({ cefrLevel, ... })` so the host
// can do cleanup (close modal, advance onboarding step, regenerate plan).
//
// UI: one screen per item, mobile-first, no horizontal scroll at 360px.

import { api, apiBinary } from '../api.js';
import { t, getLang } from '/i18n/index.js';
import { trackEvent } from '../lib/analytics.js';
import { playAudioStream } from '../lib/audio.js';
import { regeneratePlacementPlan } from '../lib/placementPlan.js';
import { createPlacementLifecycleTracker } from '../lib/placementLifecycle.js';
import { friendlyCefrLevelLabel } from '/lib/levels.js';
import { isRtl, rovingIndexForKey } from '../lib/direction.js';
import { voicePlacementCopy } from '../lib/placementVoiceCopy.js';
import { openDonationModal } from '../lib/supporter.js';

const voiceCopy = key => voicePlacementCopy(key, getLang());

// Map machine error codes from the API or the api() wrapper into a friendly,
// localized string for the error UI. Falls back to the raw code if none match
// so we don't hide unexpected failures from the user.
function friendlyErrorMessage(err) {
  const status = err?.status;
  const code = err?.code || err?.body?.error || '';
  if (code === 'insufficient_voice_evidence') return voiceCopy('insufficient');
  if (code === 'invalid_voice_assessment') return voiceCopy('audioError');
  if (code === 'timeout' || status === 0) {
    return t('placement.errorTimeout') || "The server didn't respond in time. Check your connection and try again.";
  }
  if (status === 401) {
    return t('placement.errorAuth') || 'Please sign in again to take the placement test.';
  }
  if (status === 429 || code === 'daily_limit') {
    return t('placement.errorDailyLimit') || "You've reached today's placement attempts. Try again tomorrow.";
  }
  if (code === 'completion_in_progress') {
    return t('placement.scoring') || 'Scoring your placement…';
  }
  if (code === 'auth_misconfigured' || status === 503) {
    return t('placement.errorService') || 'The placement service is temporarily unavailable. Try again in a moment.';
  }
  if (code === 'placement_unavailable' || code === 'no_items_available' || status === 502 || status >= 500) {
    return t('placement.errorService') || 'The placement service is temporarily unavailable. Try again in a moment.';
  }
  return err?.message || code || 'unknown';
}

const SKILL_ICONS = { reading: 'book', grammar: 'cube', vocab: 'language', listening: 'volume-high' };
const PLACEMENT_COMPLETE_TIMEOUT_MS = 65_000;
const BAND_BLURBS = {
  A0: 'placement.resultA0',
  A1: 'placement.resultA1',
  A2: 'placement.resultA2',
  B1: 'placement.resultB1',
  B2: 'placement.resultB2',
  C1: 'placement.resultC1',
  C2: 'placement.resultC2',
};

// Speak the listening transcript with the browser's TTS. Best-effort —
// silent failure if remote playback is unavailable (older browsers / locked
// device) so the learner can still read the transcript on screen.
function browserSpeechDeprecated(text, lang) {
  if (!text) return;
  // Bail when the tab is hidden — mobile Safari has been seen to wedge the
  // synth queue if speak() fires while the page is backgrounded.
  if (typeof document !== 'undefined' && document.hidden) return;
  // Isolate cancel() from speak(): on some Edge/Safari builds cancel() can
  // throw during voice initialization, which would skip the queue if both
  // calls shared one try block.
  try { void lang; } catch { /* ignore */ }
  try {
    return;
  } catch { /* ignore */ }
}

let placementSpeechCtrl = null;
let placementSpeakTask = null;
let placementSpeechRequest = null;

function stopPlacementSpeech() {
  placementSpeechRequest?.abort();
  placementSpeechRequest = null;
  if (placementSpeakTask) {
    if (placementSpeakTask.kind === 'idle') window.cancelIdleCallback?.(placementSpeakTask.id);
    else clearTimeout(placementSpeakTask.id);
    placementSpeakTask = null;
  }
  if (!placementSpeechCtrl) return;
  try { placementSpeechCtrl.stop?.(); } catch { /* ignore */ }
  placementSpeechCtrl = null;
}

async function speak(text, lang) {
  if (!text) return;
  if (typeof document !== 'undefined' && document.hidden) return;
  stopPlacementSpeech();
  const request = new AbortController();
  placementSpeechRequest = request;
  try {
    const res = await apiBinary('/api/tts', {
      text,
      language: lang || 'en',
      latencyMode: 'low',
    }, { timeoutMs: 20_000, signal: request.signal });
    if (request.signal.aborted) return false;
    placementSpeechCtrl = await playAudioStream(res, { signal: request.signal });
    return true;
  } catch (e) {
    // Deliberate cancellations (navigation, a newer speak() request aborting
    // this one via stopPlacementSpeech) are not TTS failures.
    if (request.signal.aborted || e?.name === 'AbortError' || e?.code === 20) return false;
    trackEvent('error_tts', {
      stage: 'placement',
      status: e?.status || 0,
      code: String(e?.body?.error || e?.code || e?.name || 'unknown').slice(0, 80),
    });
    return false;
  }
}

// Schedule speak() off the critical path so a slow voice-init doesn't block
// the click handler that just rendered the item. requestIdleCallback when
// available, otherwise a small setTimeout.
function scheduleSpeak(text, lang) {
  if (placementSpeakTask) {
    try {
      if (placementSpeakTask.kind === 'idle') window.cancelIdleCallback?.(placementSpeakTask.id);
      else clearTimeout(placementSpeakTask.id);
    } catch {}
    placementSpeakTask = null;
  }
  const fn = () => speak(text, lang);
  if (typeof window !== 'undefined' && typeof window.requestIdleCallback === 'function') {
    placementSpeakTask = { kind: 'idle', id: window.requestIdleCallback(() => { placementSpeakTask = null; fn(); }, { timeout: 800 }) };
  } else {
    placementSpeakTask = { kind: 'timeout', id: setTimeout(() => { placementSpeakTask = null; fn(); }, 250) };
  }
}

export function unmountPlacement(host) {
  stopPlacementSpeech();
  if (placementSpeakTask) {
    try {
      if (placementSpeakTask.kind === 'idle') window.cancelIdleCallback?.(placementSpeakTask.id);
      else clearTimeout(placementSpeakTask.id);
    } catch {}
    placementSpeakTask = null;
  }
  if (host?._placementSlowTimer) clearTimeout(host._placementSlowTimer);
  host && (host._placementSlowTimer = null);
  try { host?._placementLifecycleCleanup?.(); } catch {}
  if (host) host._placementLifecycleCleanup = null;
  try { host?._placementCleanup?.(); } catch {}
  if (host) host._placementCleanup = null;
}

function escapeHTML(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

function focusPlacementScreen(host, selector) {
  const target = host?.querySelector?.(selector);
  if (!target) return;
  if (!target.matches('button, input, textarea, select, a[href], [tabindex]')) {
    target.setAttribute('tabindex', '-1');
  }
  requestAnimationFrame(() => {
    if (!target.isConnected) return;
    try { target.focus({ preventScroll: true }); } catch { target.focus?.(); }
  });
}

function isRenderableItem(item) {
  if (!item || typeof item !== 'object') return false;
  if (!['reading', 'grammar', 'vocab', 'listening'].includes(item.skill)) return false;
  if (!String(item.prompt || '').trim()) return false;
  if (!Array.isArray(item.options) || item.options.length !== 4) return false;
  if (item.options.some((opt) => !String(opt || '').trim())) return false;
  if (item.skill === 'reading' && String(item.passage || '').trim().length < 20) return false;
  if (item.skill === 'listening' && !String(item.transcript || '').trim()) return false;
  return true;
}

function chooseRecorderMimeType() {
  if (typeof window === 'undefined' || typeof window.MediaRecorder !== 'function') return '';
  const candidates = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4', 'audio/mpeg'];
  return candidates.find((type) => {
    try { return window.MediaRecorder.isTypeSupported(type); } catch { return false; }
  }) || '';
}

async function transcribePlacementAudio(blob, targetLanguage) {
  const form = new FormData();
  form.append('audio', blob, 'placement-speaking.webm');
  return await api('/api/stt', {
    method: 'POST',
    headers: { 'X-Language': targetLanguage || 'en' },
    body: form,
    timeoutMs: 30000,
  });
}

// Render a single MCQ item screen. Returns the host element so the caller
// can replace it on next-item.
function renderItem({ host, item, total, idx, targetLanguage, onSubmit, onSkip }) {
  const transcript = item.transcript || '';
  const questionProgress = t('placement.questionProgress', { current: idx + 1, total })
    || `Question ${idx + 1} of ${total}`;
  const promptId = `placement-prompt-${idx}`;
  const skillLabel = t(`placement.skill_${item.skill}`) || item.skill;
  host.innerHTML = `
    <div class="placement-item tw:mx-auto tw:w-full tw:max-w-4xl tw:min-w-0">
      <div class="placement-progress" role="progressbar" aria-label="${escapeHTML(t('placement.progressLabel') || 'Placement progress')}" aria-valuemin="1" aria-valuemax="${total}" aria-valuenow="${idx + 1}" aria-valuetext="${escapeHTML(questionProgress)}">
        <div class="placement-progress-fill" style="width:${Math.round(((idx + 1) / total) * 100)}%"></div>
      </div>
      <div class="placement-meta">
        <span class="placement-skill" data-skill="${item.skill}">
          <i class="fa-solid fa-${SKILL_ICONS[item.skill] || 'circle'}" aria-hidden="true"></i>
          <span>${escapeHTML(skillLabel)}</span>
        </span>
        <span class="placement-counter">${idx + 1} / ${total}</span>
      </div>
      ${item.transcript ? `
        <button type="button" class="placement-listen-btn" data-act="listen" aria-label="${escapeHTML(t('placement.playAudio') || 'Play audio')}">
          <i class="fa-solid fa-volume-high" aria-hidden="true"></i>
          <span data-i18n="placement.playAudio">Play audio</span>
        </button>
        <p class="placement-transcript hidden-by-default" data-slot="transcript">${escapeHTML(transcript)}</p>
      ` : ''}
      ${item.passage ? '<p class="placement-transcript" data-slot="passage"></p>' : ''}
      <h3 class="placement-prompt" id="${promptId}">${escapeHTML(item.prompt)}</h3>
      <div class="placement-options" role="radiogroup" aria-labelledby="${promptId}">
        ${item.options.map((opt, i) => `
          <button type="button" class="placement-option" role="radio" aria-checked="false" tabindex="${i === 0 ? '0' : '-1'}" data-index="${i}">
            <span class="placement-option-letter">${String.fromCharCode(65 + i)}</span>
            <span class="placement-option-text">${escapeHTML(opt)}</span>
          </button>
        `).join('')}
      </div>
      <div class="placement-actions">
        <button type="button" class="btn btn-ghost" data-act="skip" data-i18n="placement.skipItem">Skip</button>
        <button type="button" class="btn btn-primary" data-act="submit" data-i18n="common.next" disabled>Next</button>
      </div>
    </div>`;

  // i18n
  host.querySelectorAll('[data-i18n]').forEach((el) => {
    const k = el.dataset.i18n;
    const v = t(k);
    if (v && v !== k) el.textContent = v;
  });
  const passageEl = host.querySelector('[data-slot="passage"]');
  if (passageEl) passageEl.textContent = item.passage || '';

  // Auto-play transcript on listening items. Deferred via idle callback so
  // a cold speech-synth init never stalls the just-rendered click target.
  if (item.transcript) {
    scheduleSpeak(transcript, targetLanguage);
  }

  let selected = -1;
  const submitBtn = host.querySelector('[data-act="submit"]');
  const skipBtn = host.querySelector('[data-act="skip"]');
  const options = Array.from(host.querySelectorAll('.placement-option'));
  let answerInFlight = false;

  async function runAnswer(action) {
    if (answerInFlight) return;
    answerInFlight = true;
    submitBtn.disabled = true;
    skipBtn.disabled = true;
    options.forEach((option) => { option.disabled = true; });
    try {
      await action();
    } finally {
      // A successful answer replaces this screen. Only restore controls when
      // the same item is still mounted (for example after a local callback
      // failure), and never allow Submit without a selection.
      if (submitBtn.isConnected && host.contains(submitBtn)) {
        answerInFlight = false;
        skipBtn.disabled = false;
        options.forEach((option) => { option.disabled = false; });
        submitBtn.disabled = selected < 0;
      }
    }
  }
  function selectOption(btn, { focus = false } = {}) {
    if (!btn) return;
    selected = +btn.dataset.index;
    options.forEach((option) => {
      const on = +option.dataset.index === selected;
      option.classList.toggle('selected', on);
      option.setAttribute('aria-checked', String(on));
      option.setAttribute('tabindex', on ? '0' : '-1');
    });
    submitBtn.disabled = false;
    if (focus) btn.focus();
  }
  options.forEach((btn) => {
    btn.addEventListener('click', () => {
      selectOption(btn);
    });
  });
  host.querySelector('.placement-options')?.addEventListener('keydown', (event) => {
    const current = event.target.closest('.placement-option');
    if (!current) return;
    const nextIndex = rovingIndexForKey({
      key: event.key,
      currentIndex: options.indexOf(current),
      itemCount: options.length,
      rtl: isRtl(host),
    });
    if (nextIndex == null) return;
    event.preventDefault();
    selectOption(options[nextIndex], { focus: true });
  });

  host.querySelector('[data-act="listen"]')?.addEventListener('click', () => {
    speak(transcript, targetLanguage);
    const tEl = host.querySelector('[data-slot="transcript"]');
    if (tEl) tEl.classList.remove('hidden-by-default');
  });

  submitBtn.addEventListener('click', () => {
    if (selected < 0) return;
    void runAnswer(() => onSubmit(selected));
  });
  skipBtn?.addEventListener('click', () => {
    void runAnswer(onSkip);
  });
  focusPlacementScreen(host, `#${promptId}`);
}

function renderWritingPrompt({ host, prompt, onSubmit, onSkip }) {
  host.innerHTML = `
    <div class="placement-writing tw:mx-auto tw:w-full tw:max-w-4xl tw:min-w-0">
      <div class="placement-progress placement-progress-done" role="progressbar" aria-valuemax="100" aria-valuenow="92">
        <div class="placement-progress-fill" style="width:92%"></div>
      </div>
      <h2 id="placement-writing-title" data-i18n="placement.writingTitle">One last step — quick writing sample</h2>
      <p class="muted" data-i18n="placement.writingHelp">Write 2 sentences. This calibrates your level for productive skills.</p>
      <p class="placement-writing-prompt">${escapeHTML(prompt)}</p>
      <textarea class="placement-writing-input" rows="5" maxlength="800" aria-labelledby="placement-writing-title" placeholder="..."></textarea>
      <div class="placement-actions">
        <button type="button" class="btn btn-ghost" data-act="skip" data-i18n="placement.skipWriting">Skip</button>
        <button type="button" class="btn btn-primary" data-act="submit" data-i18n="placement.finish">Finish</button>
      </div>
    </div>`;
  host.querySelectorAll('[data-i18n]').forEach((el) => {
    const k = el.dataset.i18n;
    const v = t(k);
    if (v && v !== k) el.textContent = v;
  });
  const ta = host.querySelector('textarea');
  const submitBtn = host.querySelector('[data-act="submit"]');
  const skipBtn = host.querySelector('[data-act="skip"]');
  let actionTaken = false;
  async function takeAction(action) {
    if (actionTaken) return;
    actionTaken = true;
    submitBtn.disabled = true;
    skipBtn.disabled = true;
    try {
      await action();
    } finally {
      if (submitBtn.isConnected && host.contains(submitBtn)) {
        actionTaken = false;
        submitBtn.disabled = false;
        skipBtn.disabled = false;
      }
    }
  }
  setTimeout(() => ta.focus(), 100);
  submitBtn.addEventListener('click', () => {
    void takeAction(() => onSubmit(ta.value || ''));
  });
  skipBtn.addEventListener('click', () => {
    void takeAction(onSkip);
  });
}

function renderSpeakingGate({ host, onStart, onSkip }) {
  host.innerHTML = `
    <div class="placement-speaking tw:mx-auto tw:w-full tw:max-w-4xl tw:min-w-0">
      <div class="placement-progress placement-progress-done" role="progressbar" aria-valuemax="100" aria-valuenow="96">
        <div class="placement-progress-fill" style="width:96%"></div>
      </div>
      <h2 data-i18n="placement.speakingTitle">Optional voice sample</h2>
      <p class="muted" data-i18n="placement.speakingHelp">Answer two short prompts aloud. This can improve your speaking-level estimate.</p>
      <div class="placement-actions">
        <button type="button" class="btn btn-ghost" data-act="skip" data-i18n="placement.skipSpeaking">Skip voice sample</button>
        <button type="button" class="btn btn-primary" data-act="start" data-i18n="placement.startSpeaking">Start voice sample</button>
      </div>
    </div>`;
  host.querySelectorAll('[data-i18n]').forEach((el) => {
    const k = el.dataset.i18n;
    const v = t(k);
    if (v && v !== k) el.textContent = v;
  });
  const startBtn = host.querySelector('[data-act="start"]');
  const skipBtn = host.querySelector('[data-act="skip"]');
  let actionTaken = false;
  async function takeAction(action) {
    if (actionTaken) return;
    actionTaken = true;
    startBtn.disabled = true;
    skipBtn.disabled = true;
    try {
      await action();
    } finally {
      if (startBtn.isConnected && host.contains(startBtn)) {
        actionTaken = false;
        startBtn.disabled = false;
        skipBtn.disabled = false;
      }
    }
  }
  startBtn.addEventListener('click', () => { void takeAction(onStart); });
  skipBtn.addEventListener('click', () => { void takeAction(onSkip); });
  focusPlacementScreen(host, 'h2');
}

function renderSpeakingPrompt({ host, prompt, total, targetLanguage, onTranscript, onAudio, onSkip, voiceOnly = false, allowSkipToSelfRate = false }) {
  try { host._placementCleanup?.(); } catch {}
  const hasMedia = !!(navigator.mediaDevices && typeof navigator.mediaDevices.getUserMedia === 'function');
  const hasRecorder = typeof window !== 'undefined' && typeof window.MediaRecorder === 'function';
  host.innerHTML = `
    <div class="placement-speaking tw:mx-auto tw:w-full tw:max-w-4xl tw:min-w-0">
      <div class="placement-progress placement-progress-done" role="progressbar" aria-label="${escapeHTML(t('placement.progressLabel') || 'Placement progress')}" aria-valuemin="1" aria-valuemax="${total}" aria-valuenow="${prompt.idx + 1}">
        <div class="placement-progress-fill" style="width:${Math.round(((prompt.idx + 1) / total) * 100)}%"></div>
      </div>
      <div class="placement-meta">
        <span class="placement-skill" data-skill="listening">
          <i class="fa-solid fa-microphone"></i>
          <span ${voiceOnly ? '' : 'data-i18n="placement.skill_speaking"'}>${escapeHTML(voiceOnly ? voiceCopy('title') : (t('placement.skill_speaking') || 'speaking'))}</span>
        </span>
        <span class="placement-counter" dir="ltr">${prompt.idx + 1} / ${total}</span>
      </div>
      <h2 class="placement-writing-prompt" data-slot="speaking-prompt"></h2>
      ${voiceOnly ? `<p class="muted">${escapeHTML(prompt.help || '')}</p><p class="muted">${escapeHTML(voiceCopy('intro'))}</p>` : ''}
      <div class="placement-actions">
        <button type="button" class="btn btn-ghost" data-act="play" data-i18n="placement.playPrompt">Play prompt</button>
        <button type="button" class="btn btn-primary" data-act="record" ${hasMedia && hasRecorder ? '' : 'disabled'} data-i18n="placement.recordAnswer">Record answer</button>
        <button type="button" class="btn btn-ghost" data-act="stop" hidden data-i18n="placement.stopRecording">Stop</button>
        <button type="button" class="btn btn-ghost" data-act="skip" data-i18n="${voiceOnly && allowSkipToSelfRate ? 'placement.skipToSelfRate' : (voiceOnly ? 'common.cancel' : 'placement.skipSpeaking')}">Cancel</button>
      </div>
      ${hasMedia && hasRecorder ? '' : `<p class="muted">${escapeHTML(voiceOnly ? voiceCopy('micError') : (t('placement.speakingUnsupported') || 'Voice recording is not available on this device.'))}</p>`}
      <p class="muted" data-slot="speaking-status" aria-live="polite"></p>
    </div>`;
  host.querySelectorAll('[data-i18n]').forEach((el) => {
    const k = el.dataset.i18n;
    const v = t(k);
    if (v && v !== k) el.textContent = v;
  });
  const promptEl = host.querySelector('[data-slot="speaking-prompt"]');
  if (promptEl) {
    promptEl.textContent = prompt.text || '';
    promptEl.lang = targetLanguage || 'en';
    promptEl.dir = 'auto';
  }

  const status = host.querySelector('[data-slot="speaking-status"]');
  const recordBtn = host.querySelector('[data-act="record"]');
  const stopBtn = host.querySelector('[data-act="stop"]');
  const skipBtn = host.querySelector('[data-act="skip"]');
  let stream = null;
  let recorder = null;
  let chunks = [];
  let disposed = false;
  let interactionInFlight = false;
  let recordingTimer = null;
  let recordedBlob = null;
  let recordedBytes = 0;
  const captureAbort = new AbortController();
  const playBtn = host.querySelector('[data-act="play"]');

  function setInteractionBusy(busy) {
    interactionInFlight = busy;
    if (recordBtn) recordBtn.disabled = busy || !hasMedia || !hasRecorder;
    if (skipBtn) skipBtn.disabled = busy;
    if (playBtn) playBtn.disabled = busy;
  }

  function cleanupStream() {
    try { stream?.getTracks?.().forEach((track) => track.stop()); } catch {}
    stream = null;
  }

  host._placementCleanup = () => {
    disposed = true;
    captureAbort.abort();
    clearTimeout(recordingTimer);
    stopPlacementSpeech();
    try { if (recorder?.state === 'recording') recorder.stop(); } catch {}
    cleanupStream();
  };

  host.querySelector('[data-act="play"]').addEventListener('click', async () => {
    const ok = await speak(prompt.text, targetLanguage);
    if (!ok && !disposed) status.textContent = voiceCopy('playError');
  });
  skipBtn.addEventListener('click', async () => {
    if (interactionInFlight) return;
    setInteractionBusy(true);
    cleanupStream();
    try {
      await onSkip();
    } finally {
      if (!disposed && skipBtn.isConnected && host.contains(skipBtn)) setInteractionBusy(false);
    }
  });
  recordBtn?.addEventListener('click', async () => {
    if (!hasMedia || !hasRecorder || interactionInFlight) return;
    setInteractionBusy(true);
    stopPlacementSpeech();
    try {
      stream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
      });
      if (disposed) {
        cleanupStream();
        return;
      }
      chunks = [];
      recordedBytes = 0;
      const mimeType = chooseRecorderMimeType();
      recorder = new window.MediaRecorder(stream, { ...(mimeType ? { mimeType } : {}), audioBitsPerSecond: 64_000 });
      recorder.addEventListener('dataavailable', (ev) => {
        if (ev.data && ev.data.size > 0) { chunks.push(ev.data); recordedBytes += ev.data.size; }
        if (recordedBytes >= 1800 * 1024 && recorder.state === 'recording') recorder.stop();
      });
      recorder.addEventListener('stop', async () => {
        clearTimeout(recordingTimer);
        recordBtn.hidden = false;
        stopBtn.hidden = true;
        recordBtn.disabled = true;
        cleanupStream();
        if (disposed) return;
        status.textContent = t('placement.transcribing') || 'Transcribing...';
        try {
          const blob = new Blob(chunks, { type: recorder?.mimeType || 'audio/webm' });
          recordedBlob = blob;
          if (voiceOnly) {
            if (blob.size > 2 * 1024 * 1024) throw new Error('audio_too_large');
            await onAudio(blob, captureAbort.signal);
            return;
          }
          const out = await transcribePlacementAudio(blob, targetLanguage);
          const text = String(out?.text || '').trim();
          if (!text) throw new Error('empty_transcript');
          status.textContent = t('placement.scoringSpeaking') || 'Scoring voice sample...';
          await onTranscript(text);
        } catch (err) {
          if (disposed) return;
          trackEvent('placement_speaking_error', { code: err?.code || err?.body?.error || err?.message || 'unknown' });
          status.textContent = voiceOnly ? voiceCopy('audioError') : (t('placement.speakingRetry') || 'Could not transcribe that. Try again or skip this step.');
          setInteractionBusy(false);
          if (voiceOnly && recordedBlob && !host.querySelector('[data-act="retry-audio"]')) {
            const retry = document.createElement('button');
            retry.type = 'button'; retry.className = 'btn btn-ghost'; retry.dataset.act = 'retry-audio';
            retry.textContent = t('common.retry') || 'Try again';
            retry.addEventListener('click', async () => {
              if (interactionInFlight) return;
              setInteractionBusy(true); retry.disabled = true;
              try { await onAudio(recordedBlob, captureAbort.signal); }
              catch { if (!disposed) { status.textContent = voiceCopy('audioError'); setInteractionBusy(false); retry.disabled = false; } }
            });
            status.after(retry);
          }
        }
      }, { once: true });
      recorder.start(250);
      recordingTimer = setTimeout(() => { if (recorder?.state === 'recording') recorder.stop(); }, 60_000);
      recordBtn.hidden = true;
      stopBtn.hidden = false;
      stopBtn.disabled = false;
      status.textContent = t('placement.recording') || 'Recording...';
    } catch (err) {
      cleanupStream();
      if (disposed) return;
      trackEvent('placement_speaking_error', { code: err?.name || err?.message || 'mic_error' });
      status.textContent = voiceOnly ? voiceCopy('micError') : (t('placement.speakingUnsupported') || 'Voice recording is not available on this device. You can skip this step.');
      setInteractionBusy(false);
      // A denied or missing microphone must not dead-end the funnel: promote
      // the escape hatch to the self-rate copy and focus it so one tap exits
      // to the chip picker instead of a retry loop against a disabled mic.
      const denied = ['NotAllowedError', 'PermissionDeniedError', 'NotFoundError', 'SecurityError'].includes(err?.name);
      if (voiceOnly && allowSkipToSelfRate && denied && skipBtn && !skipBtn.dataset.selfRate) {
        skipBtn.dataset.selfRate = '1';
        skipBtn.textContent = t('placement.skipToSelfRate') || 'Skip and self-rate';
        skipBtn.focus();
      }
    }
  });
  stopBtn?.addEventListener('click', () => {
    stopBtn.disabled = true;
    try { recorder?.stop?.(); } catch {}
  });
  focusPlacementScreen(host, '[data-slot="speaking-prompt"]');
}

function renderLoading(host, { initialKey = 'placement.scoring', initialFallback = 'Scoring your placement…' } = {}) {
  // Clear any previous slow-hint timer left dangling on the host element.
  if (host._placementSlowTimer) {
    clearTimeout(host._placementSlowTimer);
    host._placementSlowTimer = null;
  }
  host.innerHTML = `
    <div class="placement-loading tw:mx-auto tw:w-full tw:max-w-4xl tw:min-w-0">
      <div class="generating-orb" aria-hidden="true"></div>
      <p data-slot="loading-caption" data-i18n="${initialKey}">${initialFallback}</p>
    </div>`;
  host.querySelectorAll('[data-i18n]').forEach((el) => {
    const k = el.dataset.i18n;
    const v = t(k);
    if (v && v !== k) el.textContent = v;
  });
  // After 4s, swap the caption to the slow-cold-cache hint. First-time
  // Item generation routinely takes several seconds; without this users sit
  // staring at "Scoring…" and assume the app froze.
  host._placementSlowTimer = setTimeout(() => {
    const cap = host.querySelector('[data-slot="loading-caption"]');
    if (!cap) return;
    const hint = t('placement.scoringSlowHint') || 'Preparing your test… this can take a few seconds the first time.';
    cap.textContent = hint;
  }, 4000);
}

function renderResult({ host, result, onContinue, onRetake }) {
  const { cefrLevel, skillScores } = result;
  const blurb = t(BAND_BLURBS[cefrLevel] || 'placement.resultB1') || '';
  host.innerHTML = `
    <div class="placement-result tw:mx-auto tw:w-full tw:max-w-4xl tw:min-w-0">
      <div class="placement-progress placement-progress-done" role="progressbar" aria-valuemax="100" aria-valuenow="100">
        <div class="placement-progress-fill" style="width:100%"></div>
      </div>
      <div class="placement-result-band">
        <div class="placement-result-letter" data-band="${cefrLevel}">${cefrLevel}</div>
        <h2 class="placement-result-title">${escapeHTML(friendlyCefrLevelLabel(cefrLevel))}</h2>
        <p class="placement-result-blurb">${escapeHTML(blurb)}</p>
        ${result.mode === 'voice_v2' ? `<p class="muted">${escapeHTML(voiceCopy('scope'))}</p>` : ''}
      </div>
      <div class="placement-skills">
        ${(result.mode === 'voice_v2' ? [] : ['reading', 'grammar', 'vocab', 'listening']).map((skill) => {
          const pct = skillScores?.[skill];
          const display = pct == null ? '—' : `${pct}%`;
          return `
            <div class="placement-skill-row">
              <span class="placement-skill-icon" data-skill="${skill}">
                <i class="fa-solid fa-${SKILL_ICONS[skill]}"></i>
              </span>
              <div class="placement-skill-bar">
                <div class="placement-skill-fill" style="width:${pct == null ? 0 : pct}%"></div>
              </div>
              <span class="placement-skill-label" data-i18n="placement.skill_${skill}">${skill}</span>
              <span class="placement-skill-pct">${display}</span>
            </div>`;
        }).join('')}
      </div>
      <div class="placement-actions">
        <button type="button" class="btn btn-ghost" data-act="retake" data-i18n="placement.retake">Re-take</button>
        <button type="button" class="btn btn-primary" data-act="continue" data-i18n="placement.continue">Continue</button>
      </div>
    </div>`;
  host.querySelectorAll('[data-i18n]').forEach((el) => {
    const k = el.dataset.i18n;
    const v = t(k);
    if (v && v !== k) el.textContent = v;
  });
  host.querySelector('[data-act="continue"]').addEventListener('click', onContinue);
  host.querySelector('[data-act="retake"]').addEventListener('click', onRetake);
  focusPlacementScreen(host, '.placement-result-title');
}

function renderError({ host, error, errorCode, onRetry, onSkip, allowSkipToSelfRate = true }) {
  const locked = ['language_unlock_required', 'placement_retake_unlock_required'].includes(errorCode);
  host.innerHTML = `
    <div class="placement-error tw:mx-auto tw:w-full tw:max-w-4xl tw:min-w-0">
      <i class="fa-solid fa-circle-exclamation placement-error-icon"></i>
      <h2 data-i18n="placement.errorTitle">Couldn't load the placement test</h2>
      <p class="muted">${escapeHTML(locked ? (t('support.accessOffer') || t('support.donateUnlock') || 'Donate to unlock access.') : (error || ''))}</p>
      <div class="placement-actions">
        ${locked ? `<button type="button" class="btn btn-primary" data-act="donate">${escapeHTML(t('support.donateUnlock') || 'Donate to unlock')}</button>` : ''}
        ${onSkip ? `<button type="button" class="btn btn-ghost" data-act="skip" data-i18n="${allowSkipToSelfRate ? 'placement.skipToSelfRate' : 'common.cancel'}">Cancel</button>` : ''}
        <button type="button" class="btn btn-primary" data-act="retry" data-i18n="common.retry">Try again</button>
      </div>
    </div>`;
  host.querySelectorAll('[data-i18n]').forEach((el) => {
    const k = el.dataset.i18n;
    const v = t(k);
    if (v && v !== k) el.textContent = v;
  });
  host.querySelector('[data-act="retry"]').addEventListener('click', onRetry);
  host.querySelector('[data-act="donate"]')?.addEventListener('click', () => openDonationModal(errorCode === 'placement_retake_unlock_required' ? 'placement_retake' : 'language_unlock'));
  host.querySelector('[data-act="skip"]')?.addEventListener('click', onSkip);
  focusPlacementScreen(host, 'h2');
}

function renderPlanRegenerationError({ host, result, onRetry }) {
  host.innerHTML = `
    <div class="placement-error tw:mx-auto tw:w-full tw:max-w-4xl tw:min-w-0">
      <i class="fa-solid fa-arrows-rotate placement-error-icon" aria-hidden="true"></i>
      <h2 data-i18n="placement.regenPlanTitle">Update your plan</h2>
      <p class="muted" data-i18n="placement.planUpdateFailed">Could not update plan.</p>
      <p class="placement-result-band">
        <strong>${escapeHTML(friendlyCefrLevelLabel(result?.cefrLevel))}</strong>
      </p>
      <div class="placement-actions">
        <button type="button" class="btn btn-primary" data-act="retry-plan" data-i18n="common.retry">Try again</button>
      </div>
    </div>`;
  host.querySelectorAll('[data-i18n]').forEach((el) => {
    const k = el.dataset.i18n;
    const v = t(k);
    if (v && v !== k) el.textContent = v;
  });
  host.querySelector('[data-act="retry-plan"]').addEventListener('click', onRetry);
  focusPlacementScreen(host, 'h2');
}

// Public mount. `host` is a container element (typically a modal body).
// `onComplete({ cefrLevel, ... })` fires after the user clicks "Continue".
// `onSkip()` fires if the user bails out when self-rating fallback is allowed.
export function mountPlacement({
  host,
  targetLanguage,
  nativeLanguage,
  onComplete,
  onSkip,
  allowSkipToSelfRate = true,
  regeneratePlanOnConfirm = false,
  surface = 'placement',
  mode = 'voice_v2',
  resumeSessionId = null,
  onSessionStarted,
}) {
  unmountPlacement(host);
  let sessionId = resumeSessionId;
  let total = 12;
  let disposed = false;
  let completionRequestInFlight = false;
  let completionOutcomeUnknown = false;
  let retainedResult = null;
  const lifecycle = createPlacementLifecycleTracker({
    trackEvent,
    targetLanguage,
    surface,
  });
  const lifecycleCleanup = () => {
    if (disposed) return;
    disposed = true;
    // A completion request can outlive its UI. Wait for its response so a
    // server-accepted completion is not mislabeled as an abandonment.
    if (!completionRequestInFlight) {
      if (completionOutcomeUnknown) lifecycle.completionUnknown();
      else lifecycle.abandon('unmount');
    }
  };
  host._placementLifecycleCleanup = lifecycleCleanup;
  const isCurrentMount = () => !disposed && host._placementLifecycleCleanup === lifecycleCleanup;

  async function start() {
    if (!isCurrentMount()) return;
    renderLoading(host);
    try {
      // 35s timeout: cold (lang, B1) cache forces server-side item
      // generation that can take several seconds. The previous 15s ceiling
      // caused first-time users to see only the spinner before timing out,
      // perceived as a freeze. Warm-cache calls still return in <2s.
      let r;
      if (mode === 'voice_v2' && sessionId) {
        try {
          r = await api('/api/placement/speaking/start', { method: 'POST', body: { sessionId, targetLanguage }, timeoutMs: 15000 });
          r.sessionId = sessionId;
        } catch (error) {
          if (error?.body?.error === 'session_done') { await completePlacement(); return; }
          if (![404, 410].includes(error?.status)) throw error;
          sessionId = null;
        }
      }
      r ||= await api('/api/placement/start', {
        method: 'POST',
        body: { targetLanguage, nativeLanguage, mode },
        timeoutMs: 35000,
      });
      total = r.total || 12;
      lifecycle.start({ total });
      if (!isCurrentMount()) {
        lifecycle.abandon('unmount');
        return;
      }
      sessionId = r.sessionId;
      onSessionStarted?.(sessionId);
      if (r.mode === 'voice_v2') {
        if (r.done) { await completePlacement(); return; }
        showVoicePrompt(r.prompt, r.total);
      } else showItem(r.item);
    } catch (e) {
      if (!isCurrentMount()) return;
      trackEvent('placement_start_error', {
        code: e?.code || e?.body?.error || 'unknown',
        status: e?.status ?? -1,
      });
      renderError({
        host,
        error: friendlyErrorMessage(e),
        errorCode: e?.body?.error || e?.code,
        onRetry: start,
        onSkip: retainedResult ? () => showResult(retainedResult) : onSkip,
        allowSkipToSelfRate: retainedResult ? false : allowSkipToSelfRate,
      });
    }
  }

  function showVoicePrompt(prompt, promptTotal) {
    if (!isCurrentMount()) return;
    if (!prompt || !Number.isInteger(prompt.idx) || !prompt.text) {
      renderError({ host, error: voiceCopy('audioError'), onRetry: start, onSkip, allowSkipToSelfRate });
      return;
    }
    renderSpeakingPrompt({ host, prompt, total: promptTotal || 4, targetLanguage, voiceOnly: true, allowSkipToSelfRate,
      onSkip: () => {
        host._placementCleanup?.();
        if (onSkip) onSkip();
        else renderError({ host, error: voiceCopy('intro'), onRetry: start, allowSkipToSelfRate: false });
      },
      onAudio: async (blob, signal) => {
        if (!isCurrentMount()) return;
        const audioBase64 = await new Promise((resolve, reject) => {
          const reader = new FileReader();
          reader.onload = () => resolve(String(reader.result).split(',')[1]);
          reader.onerror = reject;
          reader.readAsDataURL(blob);
        });
        if (!isCurrentMount()) return;
        const result = await api('/api/placement/speaking/answer', {
          method: 'POST', body: { sessionId, targetLanguage, promptIndex: prompt.idx, audioBase64, mime: blob.type }, timeoutMs: 60000, signal,
        });
        if (!isCurrentMount()) return;
        lifecycle.reach('speaking_answered');
        if (result.done) { host._placementCleanup?.(); await completePlacement(); }
        else showVoicePrompt(result.prompt, result.total);
      },
    });
  }

  async function completePlacement({ writingSample = '', skipped = false } = {}) {
    if (!isCurrentMount() || completionRequestInFlight) return;
    completionRequestInFlight = true;
    completionOutcomeUnknown = false;
    lifecycle.reach('finalizing');
    renderLoading(host);
    try {
      const result = await api('/api/placement/complete', {
        method: 'POST',
        body: { sessionId, writingSample, skipped, targetLanguage, nativeLanguage },
        // The function may validly spend up to 60s grading with provider
        // fallback, so the browser should not abort first and invent an
        // unknown completion outcome.
        timeoutMs: PLACEMENT_COMPLETE_TIMEOUT_MS,
      });
      completionOutcomeUnknown = false;
      lifecycle.complete({ level: result?.cefrLevel || '' });
      if (!isCurrentMount()) return;
      showResult(result);
    } catch (err) {
      trackEvent('placement_complete_error', { code: err?.code || err?.body?.error || 'unknown', status: err?.status ?? -1 });
      const errorCode = err?.code || err?.body?.error || '';
      completionOutcomeUnknown = errorCode === 'timeout'
        || err?.status === 0
        || (errorCode === 'completion_in_progress' && err?.body?.retryable === true)
        || Number(err?.status || 0) >= 500;
      if (!isCurrentMount()) {
        if (completionOutcomeUnknown) lifecycle.completionUnknown();
        else lifecycle.abandon('unmount');
        return;
      }
      renderError({
        host,
        error: friendlyErrorMessage(err),
        onRetry: errorCode === 'insufficient_voice_evidence'
          ? () => { sessionId = null; start(); }
          : () => completePlacement({ writingSample, skipped }),
        onSkip,
        allowSkipToSelfRate,
      });
    } finally {
      completionRequestInFlight = false;
    }
  }

  function showWritingStep(writingPrompt) {
    if (!isCurrentMount()) return;
    lifecycle.reach('writing');
    renderWritingPrompt({
      host,
      prompt: writingPrompt || '',
      onSubmit: async (sample) => {
        if (!isCurrentMount()) return;
        lifecycle.reach(String(sample || '').trim() ? 'writing_submitted' : 'writing_skipped');
        showSpeakingGateStep({ writingSample: sample || '', skippedWriting: false });
      },
      onSkip: async () => {
        if (!isCurrentMount()) return;
        lifecycle.reach('writing_skipped');
        showSpeakingGateStep({ writingSample: '', skippedWriting: true });
      },
    });
  }

  function showSpeakingGateStep({ writingSample = '', skippedWriting = false } = {}) {
    if (!isCurrentMount()) return;
    lifecycle.reach('speaking_offered');
    renderSpeakingGate({
      host,
      onStart: async () => {
        if (!isCurrentMount()) return;
        lifecycle.reach('speaking_started');
        renderLoading(host, {
          initialKey: 'placement.scoringSpeaking',
          initialFallback: 'Preparing voice sample...',
        });
        try {
          const r = await api('/api/placement/speaking/start', {
            method: 'POST',
            body: { sessionId, targetLanguage, nativeLanguage },
            timeoutMs: 15000,
          });
          if (!isCurrentMount()) return;
          if (r?.prompt) {
            showSpeakingPromptStep(r.prompt, r.total || 2, { writingSample, skippedWriting });
          } else {
            completePlacement({ writingSample, skipped: skippedWriting });
          }
        } catch (err) {
          if (!isCurrentMount()) return;
          trackEvent('placement_speaking_start_error', { code: err?.code || err?.body?.error || 'unknown', status: err?.status ?? -1 });
          completePlacement({ writingSample, skipped: skippedWriting });
        }
      },
      onSkip: () => {
        if (!isCurrentMount()) return;
        lifecycle.reach('speaking_skipped');
        completePlacement({ writingSample, skipped: skippedWriting });
      },
    });
  }

  function showSpeakingPromptStep(prompt, speakingTotal, context) {
    if (!isCurrentMount()) return;
    if (!prompt || !Number.isInteger(prompt.idx)) {
      completePlacement({ writingSample: context.writingSample, skipped: context.skippedWriting });
      return;
    }
    renderSpeakingPrompt({
      host,
      prompt,
      total: speakingTotal || 2,
      targetLanguage,
      onTranscript: async (transcript) => {
        if (!isCurrentMount()) return;
        try {
          const r = await api('/api/placement/speaking/answer', {
            method: 'POST',
            body: { sessionId, promptIndex: prompt.idx, transcript, targetLanguage, nativeLanguage },
            timeoutMs: 60000,
          });
          if (!isCurrentMount()) return;
          lifecycle.reach('speaking_answered');
          if (r.done) {
            completePlacement({ writingSample: context.writingSample, skipped: context.skippedWriting });
          } else if (r.prompt) {
            showSpeakingPromptStep(r.prompt, r.total || speakingTotal, context);
          } else {
            completePlacement({ writingSample: context.writingSample, skipped: context.skippedWriting });
          }
        } catch (err) {
          if (!isCurrentMount()) return;
          trackEvent('placement_speaking_answer_error', { code: err?.code || err?.body?.error || 'unknown', status: err?.status ?? -1 });
          showSpeakingGateStep(context);
        }
      },
      onSkip: async () => {
        if (!isCurrentMount()) return;
        lifecycle.reach('speaking_skipped');
        try {
          await api('/api/placement/speaking/answer', {
            method: 'POST',
            body: { sessionId, skipped: true, targetLanguage, nativeLanguage },
            timeoutMs: 10000,
          });
        } catch (err) {
          if (!isCurrentMount()) return;
          trackEvent('placement_speaking_skip_error', { code: err?.code || err?.body?.error || 'unknown', status: err?.status ?? -1 });
        }
        if (!isCurrentMount()) return;
        completePlacement({ writingSample: context.writingSample, skipped: context.skippedWriting });
      },
    });
  }

  function showItem(item) {
    if (!isCurrentMount()) return;
    if (!isRenderableItem(item)) {
      trackEvent('placement_bad_item', {
        skill: item?.skill || '',
        band: item?.band || '',
        idx: Number.isInteger(item?.idx) ? item.idx : -1,
      });
      renderError({
        host,
        error: t('placement.errorBadItem') || 'We found a malformed placement item. Please retry.',
        onRetry: start,
        onSkip,
        allowSkipToSelfRate,
      });
      return;
    }
    renderItem({
      host,
      item,
      total,
      idx: item.idx,
      targetLanguage,
      onSubmit: async (selectedIndex) => {
        if (!isCurrentMount()) return;
        try {
          const r = await api('/api/placement/answer', {
            method: 'POST',
            body: { sessionId, itemIndex: item.idx, selectedIndex, targetLanguage, nativeLanguage },
            timeoutMs: 15000,
          });
          if (!isCurrentMount()) return;
          lifecycle.answer({ itemIndex: item.idx, skill: item.skill, skipped: false });
          if (r.done && r.requiresWritingSample) {
            const writingPrompt = r.writingPrompt?.promptInTarget || '';
            showWritingStep(writingPrompt);
          } else if (r.item) {
            showItem(r.item);
          } else {
            renderError({ host, error: 'unknown_response', onRetry: start, onSkip, allowSkipToSelfRate });
          }
        } catch (err) {
          if (!isCurrentMount()) return;
          trackEvent('placement_answer_error', { code: err?.code || err?.body?.error || 'unknown', status: err?.status ?? -1 });
          renderError({
            host, error: friendlyErrorMessage(err),
            onRetry: () => showItem(item), onSkip,
            allowSkipToSelfRate,
          });
        }
      },
      onSkip: async () => {
        if (!isCurrentMount()) return;
        try {
          const r = await api('/api/placement/answer', {
            method: 'POST',
            body: { sessionId, itemIndex: item.idx, skipped: true, targetLanguage, nativeLanguage },
            timeoutMs: 15000,
          });
          if (!isCurrentMount()) return;
          lifecycle.answer({ itemIndex: item.idx, skill: item.skill, skipped: true });
          if (r.done && r.requiresWritingSample) {
            const writingPrompt = r.writingPrompt?.promptInTarget || '';
            showWritingStep(writingPrompt);
          } else if (r.item) {
            showItem(r.item);
          } else {
            renderError({ host, error: 'unknown_response', onRetry: () => showItem(item), onSkip, allowSkipToSelfRate });
          }
        } catch (err) {
          if (!isCurrentMount()) return;
          trackEvent('placement_answer_error', { code: err?.code || err?.body?.error || 'unknown', status: err?.status ?? -1 });
          renderError({
            host, error: friendlyErrorMessage(err),
            onRetry: () => showItem(item), onSkip,
            allowSkipToSelfRate,
          });
        }
      },
    });
  }

  function showResult(result) {
    retainedResult = result;
    if (!isCurrentMount()) return;
    let planRegenerationInFlight = false;
    const confirmResult = async () => {
      if (!isCurrentMount()) return;
      if (!regeneratePlanOnConfirm) {
        stopPlacementSpeech();
        onComplete?.(result);
        return;
      }
      if (planRegenerationInFlight) return;
      planRegenerationInFlight = true;
      stopPlacementSpeech();
      renderLoading(host, {
        initialKey: 'placement.regenPlanTitle',
        initialFallback: 'Updating your plan…',
      });
      try {
        const planResult = await regeneratePlacementPlan(api, targetLanguage);
        if (!isCurrentMount()) return;
        trackEvent('placement_plan_regeneration_completed', {
          targetLanguage,
          level: result?.cefrLevel || '',
        });
        onComplete?.(result, planResult);
      } catch (err) {
        if (!isCurrentMount()) return;
        trackEvent('placement_plan_regeneration_failed', {
          targetLanguage,
          level: result?.cefrLevel || '',
          code: err?.code || err?.body?.error || 'unknown',
          status: err?.status ?? -1,
        });
        planRegenerationInFlight = false;
        renderPlanRegenerationError({
          host,
          result,
          onRetry: confirmResult,
        });
      }
    };
    renderResult({
      host,
      result,
      onContinue: confirmResult,
      onRetake: () => {
        if (!isCurrentMount()) return;
        sessionId = null;
        start();
      },
    });
  }

  start();
}
