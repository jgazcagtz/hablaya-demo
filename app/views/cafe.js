// Café Mode — listen to two AI personas have a casual conversation, jump in
// whenever you want.
//
// Flow:
//   - Pick a topic (auto-suggest from /api/plan goals + a small curated set).
//   - Two personas (Sophia + Marco by default) trade turns, each generated
//     by /api/cafe (DeepSeek primary). The view auto-advances every ~3.5s.
//   - User can type or speak a line; it's injected into history and the
//     next AI turn reacts to it.
//   - Tap a line to replay it via /api/tts in the persona's voice.
//   - 5-minute soft session; the timer prompts to continue / wrap up.

import { api, apiBinary } from '../api.js';
import { showToast } from '../components/toast.js';
import { createErrorState } from '../components/errorState.js';
import { playAudioStream } from '../lib/audio.js';
import { celebrate, pageEnter } from '../lib/motion.js';
import { trackEvent } from '../lib/analytics.js';
import { t, getLang } from '/i18n/index.js';
import { navigate } from '../router.js';
import { topicIcon } from '../components/svgIcon.js';
import { DEFAULT_LEVEL, normalizeLevel } from '/lib/levels.js';
import { ambienceEnabled, duckAmbience, stopAmbience, toggleAmbience } from '../lib/ambientAudio.js';
import {
  mergeCourseContextV3,
  resolveCourseReturnV3,
} from '../lib/courseContextV3.js';

const TOPIC_SUGGESTIONS = [
  { id: 'weekend_plans',   key: 'cafe.topic.weekend_plans',   icon: 'topic-weekend_plans' },
  { id: 'travel',          key: 'cafe.topic.travel',          icon: 'topic-travel' },
  { id: 'food',            key: 'cafe.topic.food',            icon: 'topic-food' },
  { id: 'movies',          key: 'cafe.topic.movies',          icon: 'topic-movies' },
  { id: 'work',            key: 'cafe.topic.work',            icon: 'topic-work' },
  { id: 'music',           key: 'cafe.topic.music',           icon: 'topic-music' },
  { id: 'family',          key: 'cafe.topic.family',          icon: 'topic-family' },
  { id: 'sports',          key: 'cafe.topic.sports',          icon: 'topic-sports' },
];

let state = null;

function freshState() {
  return {
    language: 'en',
    nativeLanguage: getLang(),
    level: DEFAULT_LEVEL,
    topic: null,
    personas: ['sophia', 'marco'],
    history: [],          // [{ role: 'persona'|'user', personaId?, text, ts }]
    autoAdvance: false,
    autoAdvanceTimer: null,
    attemptId: null,
    courseContext: {},
    completion: null,
    speakingCtrl: null,
    busy: false,
    turnSeq: 0,
    serverTurnCount: 0,
    learnerTurnCount: 0,
    speechTurnCount: 0,
    lastFailedInput: '',
    lastFailedRequestId: '',
    lastFailedSpeechEvidenceId: '',
    lastFailedSpeechText: '',
    micStream: null,
    recorder: null,
    chunks: [],
    recording: false,
    recordingTimer: null,
    sessionStartedAt: null,
    sessionTimer: null,
    elapsedSec: 0,
  };
}

function navigateToCourseReturn(fallbackName = 'practice', fallbackParams = {}) {
  const destination = resolveCourseReturnV3(state?.courseContext, fallbackName, fallbackParams);
  navigate(destination.name, destination.params);
}

function pickerHTML() {
  return `
    <div class="cafe-picker tw:mx-auto tw:w-full tw:max-w-5xl tw:min-w-0">
      <header class="cafe-head">
        <button type="button" class="icon-btn cafe-picker-back" data-act="exit-picker" aria-label="${t('common.back') || 'Back'}">
          <i class="fa-solid fa-arrow-left"></i>
        </button>
        <span class="cafe-eyebrow"><i class="fa-solid fa-mug-hot"></i> <span data-i18n="cafe.eyebrow">Café Mode</span></span>
        <h1 class="cafe-h1" data-i18n="cafe.pickTitle">Pull up a chair.</h1>
        <p class="cafe-sub" data-i18n="cafe.pickSub">Two AI tutors chat in your target language. Listen, then jump in whenever.</p>
      </header>
      <div class="cafe-topic-grid" data-slot="topics">
        ${TOPIC_SUGGESTIONS.map((tp) => `
          <button type="button" class="cafe-topic" data-act="pick-topic" data-id="${tp.id}">
            <span class="cafe-topic-icon" aria-hidden="true">${topicIcon(tp.id)}</span>
            <span class="cafe-topic-name">${t(tp.key) || tp.id.replace(/_/g, ' ')}</span>
          </button>
        `).join('')}
      </div>
      <div class="cafe-custom">
        <input type="text" class="cafe-custom-input" aria-label="${t('cafe.customPlaceholder') || 'Or type your own topic'}" placeholder="${t('cafe.customPlaceholder') || 'Or type your own topic…'}" maxlength="80">
        <button type="button" class="btn btn-primary" data-act="pick-custom">${t('cafe.start') || 'Start'} →</button>
      </div>
    </div>
  `;
}

function chatHTML() {
  return `
    <div class="cafe-chat tw:mx-auto tw:w-full tw:max-w-5xl tw:min-w-0">
      <header class="cafe-chat-head">
        <button type="button" class="icon-btn" data-act="back" aria-label="${t('common.back') || 'Back'}"><i class="fa-solid fa-arrow-left"></i></button>
        <div class="cafe-topic-pill"><i class="fa-solid fa-comments"></i> <span data-bind="topic">…</span></div>
        <div class="cafe-controls">
          <button type="button" class="icon-btn" data-act="toggle-ambience" aria-pressed="${ambienceEnabled() ? 'true' : 'false'}" title="${t('activity.ambience') || 'Background ambience'}"><i class="fa-solid fa-volume-low"></i></button>
          <button type="button" class="icon-btn" data-act="toggle-auto" aria-pressed="false" title="${t('cafe.toggleAuto') || 'Auto-advance'}"><i class="fa-solid fa-play"></i></button>
          <span class="cafe-timer" data-bind="timer">00:00</span>
        </div>
      </header>
      <ol class="cafe-transcript" data-slot="transcript" aria-live="polite"></ol>
      <div class="cafe-status" data-slot="status" hidden></div>
      <footer class="cafe-foot">
        <input type="text" class="cafe-input" aria-label="${t('cafe.inputPlaceholder') || 'Jump in to the conversation'}" placeholder="${t('cafe.inputPlaceholder') || 'Jump in… (press Enter)'}" enterkeyhint="send">
        <button type="button" class="btn btn-ghost-light cafe-record" data-act="record" aria-pressed="false" aria-label="${t('cafe.record') || 'Speak your answer'}" title="${t('cafe.record') || 'Speak your answer'}"><i class="fa-solid fa-microphone" aria-hidden="true"></i><span class="sr-only" data-bind="record-label">${t('cafe.record') || 'Speak your answer'}</span></button>
        <button type="button" class="btn btn-primary" data-act="send" aria-label="${t('cafe.send') || 'Send message'}"><i class="fa-solid fa-paper-plane" aria-hidden="true"></i></button>
        <button type="button" class="btn btn-ghost-light" data-act="finish" disabled>${t('cafe.finish') || 'Finish & review'}</button>
        <small class="cafe-participation muted" data-slot="participation" aria-live="polite">${t('cafe.needTwoTurns') || 'Add two replies to unlock feedback.'}</small>
      </footer>
    </div>
  `;
}

function escapeHtml(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  })[c]);
}

function renderTranscript(host) {
  if (!host) return;
  host.innerHTML = state.history.map((h, i) => {
    if (h.role === 'persona') {
      return `
        <li class="cafe-line cafe-line-${h.personaId}" data-i="${i}" style="--char-color:${h.color || '#475569'}">
          <strong class="cafe-name">${escapeHtml(h.name || h.personaId)}</strong>
          <button type="button" class="cafe-text" data-act="replay-line" title="${t('cafe.replay') || 'Replay'}">${escapeHtml(h.text)}</button>
        </li>
      `;
    }
    return `
      <li class="cafe-line cafe-line-user" data-i="${i}">
        <strong class="cafe-name">${t('common.you') || 'You'}${h.modality === 'speech' ? ' · 🎙' : ''}</strong>
        <span class="cafe-text">${escapeHtml(h.text)}</span>
      </li>
    `;
  }).join('');
  host.scrollTop = host.scrollHeight;
}

function updateParticipation(root) {
  if (!state) return;
  const remaining = Math.max(0, 2 - state.learnerTurnCount);
  const finish = root.querySelector('[data-act="finish"]');
  const status = root.querySelector('[data-slot="participation"]');
  if (finish && !state.completion) finish.disabled = state.busy || state.recording || remaining > 0;
  if (status) {
    status.textContent = remaining
      ? (t('cafe.needTurns') || 'Add {count} more reply to unlock feedback.').replace('{count}', String(remaining))
      : state.speechTurnCount
        ? (t('cafe.speechReady') || 'Voice evidence captured. You can finish for feedback.')
        : (t('cafe.writingReady') || 'Text practice ready. Use the mic if you want speaking evidence.');
  }
}

function renderStatus(root, kind, userInput = '', requestId = '', speechEvidenceId = '', speechText = '') {
  const host = root.querySelector('[data-slot="status"]');
  if (!host) return;
  const waiting = kind === 'loading';
  const input = root.querySelector('.cafe-input');
  const send = root.querySelector('[data-act="send"]');
  const record = root.querySelector('[data-act="record"]');
  if (input) input.disabled = waiting;
  if (send) {
    send.disabled = waiting;
    if (waiting) send.setAttribute('aria-busy', 'true');
    else send.removeAttribute('aria-busy');
  }
  if (record) record.disabled = waiting;
  updateParticipation(root);
  host.innerHTML = '';
  host.hidden = !kind;
  if (!kind) return;

  if (kind === 'loading') {
    host.innerHTML = `
      <div class="cafe-loading glass" role="status" aria-live="polite">
        <i class="fa-solid fa-mug-hot" aria-hidden="true"></i>
        <span>${t('cafe.loading') || 'Preparing the next turn...'}</span>
      </div>`;
    return;
  }

  if (kind === 'error') {
    host.appendChild(createErrorState({
      title: t('cafe.errorTitle') || 'Could not continue Cafe',
      message: t('cafe.error') || 'Could not fetch the next turn.',
      retryLabel: t('common.retry') || 'Retry',
      onRetry: () => nextTurn(root, userInput, requestId, speechEvidenceId, speechText),
      variant: 'centered',
    }));
  }
}

function startTimer(root) {
  state.sessionStartedAt = Date.now();
  const el = root.querySelector('[data-bind="timer"]');
  state.sessionTimer = setInterval(() => {
    state.elapsedSec = Math.floor((Date.now() - state.sessionStartedAt) / 1000);
    const m = String(Math.floor(state.elapsedSec / 60)).padStart(2, '0');
    const s = String(state.elapsedSec % 60).padStart(2, '0');
    if (el) el.textContent = `${m}:${s}`;
    // Soft 5-min wrap.
    if (state.elapsedSec === 300) {
      showToast(t('cafe.fiveMin') || 'You\'ve been chatting 5 minutes — keep going or wrap up.', 'info');
    }
  }, 1000);
}

async function nextTurn(root, userInput = '', retryRequestId = '', speechEvidenceId = '', speechText = '') {
  if (state.busy) return;
  const runState = state;
  const seq = ++state.turnSeq;
  const requestId = retryRequestId || crypto.randomUUID();
  state.busy = true;
  state.lastFailedInput = '';
  state.lastFailedRequestId = '';
  state.lastFailedSpeechEvidenceId = '';
  state.lastFailedSpeechText = '';
  renderStatus(root, 'loading', userInput, requestId, speechEvidenceId, speechText);
  let resp;
  try {
    resp = await api('/api/cafe', {
      method: 'POST',
      body: {
        topic: state.topic,
        language: state.language,
        nativeLanguage: state.nativeLanguage,
        level: state.level,
        personas: state.personas,
        attemptId: state.attemptId || undefined,
        requestId,
        expectedTurnCount: state.serverTurnCount,
        userInput: userInput || undefined,
        speechEvidenceId: speechEvidenceId || undefined,
        ...state.courseContext,
      },
    });
  } catch (e) {
    if (!state || state !== runState || seq !== state.turnSeq) return;
    state.busy = false;
    state.lastFailedInput = userInput || '';
    state.lastFailedRequestId = requestId;
    state.lastFailedSpeechEvidenceId = speechEvidenceId || '';
    state.lastFailedSpeechText = speechText || '';
    renderStatus(root, 'error', state.lastFailedInput, state.lastFailedRequestId, state.lastFailedSpeechEvidenceId, state.lastFailedSpeechText);
    if (e.status === 429) {
      showToast(t('cafe.quota') || 'Something went wrong. Please try again in a moment.', 'error');
      pauseAuto();
      return;
    }
    pauseAuto();
    showToast(t('cafe.error') || 'Could not fetch the next turn.', 'error');
    return;
  }
  if (!state || state !== runState || seq !== state.turnSeq) return;
  const { speaker, text } = resp;
  state.attemptId = resp.attemptId || state.attemptId;
  state.serverTurnCount = Number(resp.turnCount) || state.serverTurnCount;
  state.learnerTurnCount = Number(resp.learnerTurnCount) || state.learnerTurnCount;
  state.speechTurnCount = Number(resp.speechTurnCount) || state.speechTurnCount;
  if (resp.topic) {
    state.topic = resp.topic;
    const topicNode = root.querySelector('[data-bind="topic"]');
    if (topicNode) topicNode.textContent = resp.topic;
  }
  const learnerText = speechText || userInput;
  if (learnerText) {
    state.history.push({
      role: 'user',
      text: learnerText,
      modality: speechEvidenceId ? 'speech' : 'typed',
      ts: Date.now(),
    });
  }
  state.history.push({
    role: 'persona',
    personaId: speaker.id,
    name: speaker.name,
    color: speaker.color,
    text,
    ts: Date.now(),
  });
  state.busy = false;
  renderTranscript(root.querySelector('[data-slot="transcript"]'));
  renderStatus(root, null);
  updateParticipation(root);
  trackEvent('lesson_view', { kind: 'cafe_turn', personaId: speaker.id });

  if (state.autoAdvance) {
    state.autoAdvanceTimer = setTimeout(() => {
      if (state && state === runState && state.autoAdvance) nextTurn(root);
    }, 3500);
  }
}

function pauseAuto() {
  if (!state) return;
  state.autoAdvance = false;
  if (state.autoAdvanceTimer) { clearTimeout(state.autoAdvanceTimer); state.autoAdvanceTimer = null; }
  const btn = document.querySelector('[data-act="toggle-auto"]');
  if (btn) {
    btn.setAttribute('aria-pressed', 'false');
    btn.querySelector('i').className = 'fa-solid fa-play';
    btn.title = t('cafe.resume') || 'Resume';
  }
}
function resumeAuto(root) {
  if (!state) return;
  state.autoAdvance = true;
  const btn = document.querySelector('[data-act="toggle-auto"]');
  if (btn) {
    btn.setAttribute('aria-pressed', 'true');
    btn.querySelector('i').className = 'fa-solid fa-pause';
    btn.title = t('cafe.toggleAuto') || 'Pause';
  }
  nextTurn(root);
}

async function speakLine(line) {
  if (!line) return;
  if (state.speakingCtrl) try { state.speakingCtrl.stop(); } catch {}
  try {
    const r = await apiBinary('/api/tts', {
      text: line.text,
      language: state.language,
      personaId: line.personaId,
    });
    state.speakingCtrl = await playAudioStream(r, {
      onStart: () => duckAmbience(true),
      onEnd:   () => { duckAmbience(false); state && (state.speakingCtrl = null); },
      onError: () => { duckAmbience(false); state && (state.speakingCtrl = null); },
    });
  } catch {}
}

async function ensureMic() {
  if (state?.micStream) return state.micStream;
  if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder !== 'function') {
    showToast(t('cafe.micUnsupported') || 'Voice recording is not supported here. You can still type.', 'info');
    return null;
  }
  try {
    state.micStream = await navigator.mediaDevices.getUserMedia({
      audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
    });
    return state.micStream;
  } catch {
    showToast(t('voice.denied') || 'Microphone access denied. You can still type.', 'error');
    return null;
  }
}

function startRecording(root) {
  if (!state?.micStream || state.recorder || state.recording) return;
  state.chunks = [];
  try {
    const options = MediaRecorder.isTypeSupported?.('audio/webm') ? { mimeType: 'audio/webm' } : {};
    state.recorder = new MediaRecorder(state.micStream, options);
  } catch {
    try { state.recorder = new MediaRecorder(state.micStream); } catch { return; }
  }
  state.recorder.ondataavailable = (event) => {
    if (event.data?.size) state.chunks.push(event.data);
  };
  state.recorder.start(250);
  state.recording = true;
  const input = root.querySelector('.cafe-input');
  const send = root.querySelector('[data-act="send"]');
  const finish = root.querySelector('[data-act="finish"]');
  if (input) input.disabled = true;
  if (send) send.disabled = true;
  if (finish) finish.disabled = true;
  const button = root.querySelector('[data-act="record"]');
  button?.setAttribute('aria-pressed', 'true');
  button?.classList.add('is-recording');
  const label = root.querySelector('[data-bind="record-label"]');
  if (label) label.textContent = t('cafe.stopRecording') || 'Stop recording';
  state.recordingTimer = setTimeout(async () => {
    if (!state?.recording) return;
    showToast(t('cafe.recordingLimit') || 'Recording stopped after 30 seconds.', 'info');
    const blob = await stopRecording(root);
    await sendRecordedTurn(root, blob);
  }, 30000);
}

async function stopRecording(root) {
  if (!state?.recorder) return null;
  state.recording = false;
  if (state.recordingTimer) {
    clearTimeout(state.recordingTimer);
    state.recordingTimer = null;
  }
  const recorder = state.recorder;
  const blob = await new Promise((resolve) => {
    recorder.onstop = () => {
      resolve(new Blob(state?.chunks || [], { type: recorder.mimeType || 'audio/webm' }));
      if (state) {
        state.chunks = [];
        state.recorder = null;
      }
    };
    try { recorder.stop(); } catch { resolve(null); }
  });
  const button = root.querySelector('[data-act="record"]');
  button?.setAttribute('aria-pressed', 'false');
  button?.classList.remove('is-recording');
  const label = root.querySelector('[data-bind="record-label"]');
  if (label) label.textContent = t('cafe.record') || 'Speak your answer';
  const input = root.querySelector('.cafe-input');
  const send = root.querySelector('[data-act="send"]');
  if (input) input.disabled = state.busy;
  if (send) send.disabled = state.busy;
  updateParticipation(root);
  return blob;
}

async function sendRecordedTurn(root, blob) {
  if (!blob || !state?.attemptId || state.busy) return;
  const requestId = crypto.randomUUID();
  const reader = new FileReader();
  const audioBase64 = await new Promise((resolve, reject) => {
    reader.onloadend = () => resolve(String(reader.result || '').split(',')[1] || '');
    reader.onerror = reject;
    reader.readAsDataURL(blob);
  });
  if (!audioBase64) return;
  state.busy = true;
  renderStatus(root, 'loading');
  let result;
  try {
    result = await api('/api/pronunciation', {
      method: 'POST',
      body: {
        audioBase64,
        mime: String(blob.type || 'audio/webm').split(';')[0],
        language: state.language,
        requestId,
        cafeAttemptId: state.attemptId,
      },
    });
  } catch (error) {
    state.busy = false;
    renderStatus(root, null);
    showToast(error?.status === 409
      ? (t('cafe.noSpeech') || 'No clear speech was heard. Try again or type your reply.')
      : (t('cafe.voiceError') || 'Could not process that recording. Try again or type.'), 'error');
    return;
  }
  state.busy = false;
  const transcript = String(result?.transcript || '').trim();
  const evidenceId = String(result?.evidence?.id || result?.evidence?.requestId || '').trim();
  if (!transcript || !evidenceId) {
    renderStatus(root, null);
    showToast(t('cafe.noSpeech') || 'No clear speech was heard. Try again or type your reply.', 'error');
    return;
  }
  await nextTurn(root, '', '', evidenceId, transcript);
}

async function finishConversation(root) {
  if (!state || state.busy || state.completion) return;
  if (state.learnerTurnCount < 2) {
    showToast(t('cafe.needTwoTurns') || 'Add two replies before finishing.', 'info');
    return;
  }
  if (state.recording || state.recorder) await stopRecording(root);
  for (const track of state.micStream?.getTracks?.() || []) track.stop();
  state.micStream = null;
  pauseAuto();
  state.busy = true;
  const finish = root.querySelector('[data-act="finish"]');
  if (finish) {
    finish.disabled = true;
    finish.setAttribute('aria-busy', 'true');
  }
  renderStatus(root, 'loading');
  try {
    const feedback = await api('/api/cafe?action=feedback', {
      method: 'POST',
      body: {
        action: 'feedback',
        attemptId: state.attemptId,
        requestId: `cafe-complete-${state.attemptId || 'legacy'}`,
        topic: state.topic,
        language: state.language,
        nativeLanguage: state.nativeLanguage,
        level: state.level,
        ...state.courseContext,
      },
    });
    state.completion = feedback;
    const status = root.querySelector('[data-slot="status"]');
    status.hidden = false;
    status.innerHTML = `
      <section class="cafe-recap glass" aria-labelledby="cafe-recap-title">
        <span class="cafe-eyebrow">${t('cafe.recapEyebrow') || 'Mission recap'}</span>
        <h2 id="cafe-recap-title" tabindex="-1">${Math.round((Number(feedback.score) || 0) * 100)}%</h2>
        <p>${escapeHtml(feedback.feedback || '')}</p>
        <div class="cafe-repair">
          <strong>${t('cafe.nextStep') || 'Try next'}</strong>
          <span>${escapeHtml(feedback.nextStep || '')}</span>
        </div>
        <div class="cafe-recap-actions">
          <button type="button" class="btn btn-ghost-light" data-act="retry-cafe">${t('cafe.retryMission') || 'Try mission again'}</button>
          <button type="button" class="btn btn-primary" data-act="done-cafe">${t('common.done') || 'Done'}</button>
        </div>
      </section>`;
    root.querySelector('.cafe-foot')?.setAttribute('hidden', '');
    status.querySelector('#cafe-recap-title')?.focus();
    trackEvent('lesson_complete', {
      kind: 'cafe',
      score: feedback.score,
      topic: state.topic,
      saved: feedback.saved !== false,
    });
    if (feedback?.assessment?.eligible) celebrate({ kind: 'lesson_complete' }).catch(() => {});
  } catch (err) {
    showToast(t('cafe.finishError') || 'Could not save your Cafe mission. Try again.', 'error');
    renderStatus(root, null);
    if (finish) {
      finish.disabled = false;
      finish.removeAttribute('aria-busy');
    }
  } finally {
    state.busy = false;
  }
}

function bindChat(root) {
  root.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-act]');
    if (btn) {
      const act = btn.dataset.act;
      if (act === 'back') {
        cleanup();
        navigateToCourseReturn('practice');
      } else if (act === 'toggle-auto') {
        state.autoAdvance ? pauseAuto() : resumeAuto(root);
      } else if (act === 'toggle-ambience') {
        toggleAmbience('cafe', { surface: 'cafe' }).then((enabled) => btn.setAttribute('aria-pressed', String(enabled)));
      } else if (act === 'send') {
        if (state.busy) {
          showToast(t('cafe.loading') || 'Preparing the next turn...', 'info');
          return;
        }
        const input = root.querySelector('.cafe-input');
        const v = input.value.trim();
        if (!v) return;
        input.value = '';
        if (state.autoAdvanceTimer) { clearTimeout(state.autoAdvanceTimer); state.autoAdvanceTimer = null; }
        nextTurn(root, v);
      } else if (act === 'record') {
        if (state.busy || !state.attemptId) {
          showToast(t('cafe.loading') || 'Preparing the conversation...', 'info');
          return;
        }
        if (state.recording) {
          stopRecording(root).then((blob) => sendRecordedTurn(root, blob));
        } else {
          ensureMic().then((stream) => { if (stream) startRecording(root); });
        }
      } else if (act === 'finish') {
        finishConversation(root);
      } else if (act === 'replay-line') {
        const li = btn.closest('.cafe-line');
        const idx = Number(li?.dataset.i);
        const line = state.history[idx];
        if (line?.role === 'persona') speakLine(line);
      } else if (act === 'retry-cafe') {
        startConversation(root, state.topic);
      } else if (act === 'done-cafe') {
        cleanup();
        navigateToCourseReturn('today');
      }
      return;
    }
    const txt = e.target.closest('.cafe-text');
    if (txt) {
      const li = txt.closest('.cafe-line');
      const idx = Number(li?.dataset.i);
      const line = state.history[idx];
      if (line?.role === 'persona') speakLine(line);
    }
  });

  root.querySelector('.cafe-input')?.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      root.querySelector('[data-act="send"]')?.click();
    }
  });
}

function cleanup() {
  if (!state) return;
  state.turnSeq++;
  state.busy = false;
  state.lastFailedInput = '';
  state.lastFailedRequestId = '';
  state.lastFailedSpeechEvidenceId = '';
  state.lastFailedSpeechText = '';
  if (state.autoAdvanceTimer) { clearTimeout(state.autoAdvanceTimer); state.autoAdvanceTimer = null; }
  if (state.sessionTimer)     { clearInterval(state.sessionTimer);    state.sessionTimer = null; }
  if (state.recordingTimer)   { clearTimeout(state.recordingTimer);  state.recordingTimer = null; }
  if (state.speakingCtrl)     try { state.speakingCtrl.stop(); } catch {}
  if (state.recorder && state.recorder.state !== 'inactive') try { state.recorder.stop(); } catch {}
  state.recorder = null;
  state.recording = false;
  for (const track of state.micStream?.getTracks?.() || []) track.stop();
  state.micStream = null;
  stopAmbience();
  state.history = [];
  state.elapsedSec = 0;
}

async function startConversation(root, topic) {
  cleanup();
  state.topic = topic;
  state.attemptId = null;
  state.serverTurnCount = 0;
  state.learnerTurnCount = 0;
  state.speechTurnCount = 0;
  state.completion = null;
  state.autoAdvance = false;
  root.innerHTML = chatHTML();
  bindChat(root);
  root.querySelector('[data-bind="topic"]').textContent = topic;
  startTimer(root);
  trackEvent('lesson_start', { kind: 'cafe', topic });
  pageEnter(root).catch(() => {});
  const beforeCount = state.history.length;
  await nextTurn(root); // open the conversation
  if (state && state.history.length > beforeCount) {
    celebrate({ kind: 'streak', originX: window.innerWidth / 2, originY: 60 }).catch(() => {});
  }
}

function mountPicker(root) {
  root.innerHTML = pickerHTML();
  root.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-act]');
    if (!btn) return;
    if (btn.dataset.act === 'pick-topic') {
      const id = btn.dataset.id;
      const tp = TOPIC_SUGGESTIONS.find((x) => x.id === id);
      const topic = tp ? (t(tp.key) || tp.id.replace(/_/g, ' ')) : id;
      startConversation(root, topic);
    } else if (btn.dataset.act === 'pick-custom') {
      const input = root.querySelector('.cafe-custom-input');
      const v = input?.value.trim();
      if (!v) return;
      startConversation(root, v);
    } else if (btn.dataset.act === 'exit-picker') {
      navigateToCourseReturn('practice');
    }
  });
  pageEnter(root).catch(() => {});
}

export async function mount(root, params = {}) {
  state = freshState();
  const billing = window.__habla?.billing;
  state.language = params.lang || params.language || billing?.language || state.language;
  state.nativeLanguage = params.nativeLanguage || billing?.nativeLanguage || state.nativeLanguage;
  state.level = normalizeLevel(params.level || billing?.level, state.level);
  state.courseContext = mergeCourseContextV3({
    targetLanguage: state.language,
    nativeLanguage: state.nativeLanguage,
    level: state.level,
    source: 'cafe',
  }, params);
  trackEvent('view_changed', { view: 'cafe' });
  if (params.topic) {
    await startConversation(root, params.topic);
  } else {
    mountPicker(root);
  }
}

export function unmount() {
  cleanup();
  state = null;
}
