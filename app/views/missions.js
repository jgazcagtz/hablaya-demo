// Resumable, server-graded scenario missions. The browser never receives the
// authored answer key. Speaking clips are sent only for transient server-side
// pronunciation verification; raw audio is not persisted by the mission.

import { t } from '/i18n/index.js';
import { api, apiBinary } from '../api.js';
import { navigate } from '../router.js';
import { playAudioStream } from '../lib/audio.js';
import { pageEnter, staggerCards } from '../lib/motion.js';
import { trackEvent } from '../lib/analytics.js';
import { showToast } from '../components/toast.js';
import { skeletonHTML } from '../components/skeleton.js';
import { offerLearningReminderAfterValueMoment } from '../lib/learningReminders.js';

let state = null;
let scope = null;
let recorder = null;
let micStream = null;
let audioHandle = null;

function sessionIsActive(session, signal) {
  return Boolean(session && signal && state === session && !signal.aborted);
}

const FALLBACK = {
  'missions.eyebrow': 'Mission Rooms',
  'missions.title': 'Practice like it matters',
  'missions.subtitle': 'Inspect clues, make decisions, repair mistakes, and finish a real-world language mission.',
  'missions.continue': 'Continue mission',
  'missions.activeFirst': 'Finish or resume your active mission first.',
  'missions.start': 'Start mission',
  'missions.resume': 'Resume',
  'missions.minutes': '{n} min',
  'missions.stepOf': 'Step {current} of {total}',
  'missions.step.inspect': 'Inspect the evidence before you act.',
  'missions.step.choose': 'Choose the line that solves the mission.',
  'missions.step.order': 'Put the key phrase in order.',
  'missions.step.branch': 'Choose how to prove you can use the phrase.',
  'missions.step.listen': 'Listen once without reading, then continue.',
  'missions.step.speak': 'Record the phrase for a private pronunciation check.',
  'missions.step.type': 'Type the phrase from memory to close the case.',
  'missions.feedback.correct': 'Evidence accepted. Keep going.',
  'missions.feedback.repaired': 'Repair complete. That correction will return later.',
  'missions.feedback.incorrect': 'Not yet. Study the explanation, then repair the same clue.',
  'missions.feedback.context': 'The correct line matches the place, object, and goal in the evidence.',
  'missions.feedback.order': 'Use the phrase structure shown in the correction, then build it again.',
  'missions.feedback.recall': 'Compare the full phrase, then type it once more from memory.',
  'missions.continueStep': 'Continue',
  'missions.listen': 'Play clue',
  'missions.listening': 'Playing…',
  'missions.record': 'Record',
  'missions.stopRecording': 'Stop recording',
  'missions.audioPrivate': 'Your clip is analyzed for pronunciation evidence and is not stored with the mission.',
  'missions.submit': 'Check answer',
  'missions.undo': 'Undo',
  'missions.reset': 'Reset',
  'missions.saveExit': 'Save & exit',
  'missions.saving': 'Saving…',
  'missions.complete': 'Complete mission',
  'missions.completeTitle': 'Mission accomplished',
  'missions.completeBody': 'You solved the case with {accuracy}% accuracy and {repairs} repairs.',
  'missions.another': 'Choose another mission',
  'missions.backToPlay': 'Back to Play',
  'missions.loadError': 'Could not load missions. Try again.',
  'missions.actionError': 'That evidence was not saved. Try again.',
  'missions.micError': 'Microphone access is required for this path.',
  'missions.typePlaceholder': 'Type the phrase…',
  'missions.correctAnswer': 'Repair with: {answer}',
  'missions.city.title': 'City Quest',
  'missions.city.description': 'Read the station clues and find the right platform before departure.',
  'missions.inbox.title': 'Inbox Investigator',
  'missions.inbox.description': 'Inspect a scheduling thread and send the clear, polite reply.',
  'missions.lost.title': 'Lost & Found Casefile',
  'missions.lost.description': 'Match the evidence and give staff a precise description of the missing item.',
};

function tr(key, vars = {}, fallback = '') {
  const value = t(key, vars) || FALLBACK[key] || fallback || key;
  return String(value).replace(/\{(\w+)\}/g, (_, name) => vars[name] ?? '');
}

function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, (char) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  })[char]);
}

function requestId(prefix = 'mission') {
  const id = globalThis.crypto?.randomUUID?.()
    || `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
  return `${prefix}:${id}`;
}

function pendingRequestId(session, key, prefix) {
  if (!session?.pendingRequests) return requestId(prefix);
  const existing = session.pendingRequests.get(key);
  if (existing) return existing;
  const created = requestId(prefix);
  session.pendingRequests.set(key, created);
  return created;
}

function clearPendingRequest(session, key) {
  session?.pendingRequests?.delete(key);
}

function missionTitle(mission) {
  return tr(mission?.titleKey, {}, mission?.fallbackTitle || mission?.id || 'Mission');
}

function missionDescription(mission) {
  return tr(mission?.descriptionKey, {}, mission?.fallbackDescription || '');
}

function routeParams(extra = {}) {
  const base = state?.params || {};
  return {
    ...Object.fromEntries(Object.entries(base).filter(([key]) => !['scenario', 'mission', 'section'].includes(key))),
    ...extra,
  };
}

function loadingHTML() {
  return `<div class="mission-shell practice-shell ui-page-shell tw:mx-auto tw:w-full tw:max-w-6xl tw:min-w-0">
    <section class="ui-card mission-loading glass" role="status" aria-live="polite">
      <strong>${escapeHtml(tr('missions.eyebrow'))}</strong>
      ${skeletonHTML({ kind: 'block', height: '260px' })}
    </section>
  </div>`;
}

function catalogCardHTML(mission, activeRun = null) {
  const isActive = activeRun?.mission?.id === mission.id;
  const blocked = Boolean(activeRun?.mission?.id && !isActive);
  return `<button type="button" class="mission-card ui-card glass ui-ripple ${isActive ? 'is-active' : ''}" data-mission-id="${escapeHtml(mission.id)}" ${blocked ? 'disabled aria-disabled="true"' : ''}>
    <span class="mission-card-icon" aria-hidden="true"><i class="fa-solid ${escapeHtml(mission.icon)}"></i></span>
    <span class="mission-card-copy">
      <span class="mission-card-meta"><strong>${escapeHtml(mission.difficulty)}</strong><span>${escapeHtml(tr('missions.minutes', { n: mission.estimatedMinutes }))}</span></span>
      <strong>${escapeHtml(missionTitle(mission))}</strong>
      <small>${escapeHtml(missionDescription(mission))}</small>
      <span class="mission-card-skills">${mission.skills.map((skill) => `<span>${escapeHtml(t(`skills.${skill}`) || skill)}</span>`).join('')}</span>
    </span>
    <span class="mission-card-cta">${escapeHtml(tr(blocked ? 'missions.activeFirst' : isActive ? 'missions.resume' : 'missions.start'))}${blocked ? '' : '<i class="fa-solid fa-arrow-right" aria-hidden="true"></i>'}</span>
  </button>`;
}

function catalogHTML() {
  const activeRun = state?.serverState?.activeRun || null;
  return `<div class="mission-shell practice-shell ui-page-shell tw:mx-auto tw:w-full tw:max-w-6xl tw:min-w-0">
    <header class="mission-hero ui-page-header">
      <div>
        <button type="button" class="mission-back-link" data-mission-action="back-play"><i class="fa-solid fa-arrow-left" aria-hidden="true"></i>${escapeHtml(tr('missions.backToPlay'))}</button>
        <span class="practice-eyebrow"><i class="fa-solid fa-door-open" aria-hidden="true"></i>${escapeHtml(tr('missions.eyebrow'))}</span>
        <h1>${escapeHtml(tr('missions.title'))}</h1>
        <p class="muted">${escapeHtml(tr('missions.subtitle'))}</p>
      </div>
      ${activeRun ? `<button type="button" class="btn btn-primary mission-resume ui-ripple" data-mission-id="${escapeHtml(activeRun.mission.id)}">
        <i class="fa-solid fa-play" aria-hidden="true"></i><span>${escapeHtml(tr('missions.continue'))}</span>
      </button>` : ''}
    </header>
    <section class="mission-grid" data-slot="mission-grid" aria-label="${escapeHtml(tr('missions.eyebrow'))}">
      ${(state?.serverState?.catalog || []).map((mission) => catalogCardHTML(mission, activeRun)).join('')}
    </section>
  </div>`;
}

function currentPrompt(step) {
  return tr(step?.promptKey, {}, step?.fallbackPrompt || '');
}

function feedbackHTML() {
  const feedback = state?.feedback;
  if (!feedback) return '';
  const correct = feedback.correct === true;
  const key = correct
    ? feedback.repaired ? 'missions.feedback.repaired' : 'missions.feedback.correct'
    : 'missions.feedback.incorrect';
  return `<aside class="mission-feedback ${correct ? 'is-correct' : 'is-repair'}" role="${correct ? 'status' : 'alert'}">
    <i class="fa-solid ${correct ? 'fa-circle-check' : 'fa-screwdriver-wrench'}" aria-hidden="true"></i>
    <div><strong>${escapeHtml(tr(key))}</strong>
      ${!correct && feedback.explanationKey ? `<p>${escapeHtml(tr(feedback.explanationKey))}</p>` : ''}
      ${!correct && feedback.correctAnswer ? `<p class="mission-correction">${escapeHtml(tr('missions.correctAnswer', { answer: feedback.correctAnswer }))}</p>` : ''}
    </div>
  </aside>`;
}

function orderedResponseHTML(step) {
  const selected = state.orderSelection || [];
  const remaining = (step.orderItems || []).map((value, index) => ({ value, index }))
    .filter(({ index }) => !selected.includes(index));
  return `<div class="mission-order" data-mission-order>
    <div class="mission-order-answer" aria-live="polite">
      ${selected.length ? selected.map((index) => `<span>${escapeHtml(step.orderItems[index])}</span>`).join('') : `<span class="muted">…</span>`}
    </div>
    <div class="mission-order-bank">
      ${remaining.map(({ value, index }) => `<button type="button" class="mission-token ui-ripple" data-order-index="${index}">${escapeHtml(value)}</button>`).join('')}
    </div>
    <div class="mission-order-controls">
      <button type="button" class="btn btn-ghost-light" data-mission-action="order-undo" ${selected.length ? '' : 'disabled'}>${escapeHtml(tr('missions.undo'))}</button>
      <button type="button" class="btn btn-ghost-light" data-mission-action="order-reset" ${selected.length ? '' : 'disabled'}>${escapeHtml(tr('missions.reset'))}</button>
      <button type="button" class="btn btn-primary" data-mission-action="submit-order" ${selected.length === step.orderItems.length ? '' : 'disabled'}>${escapeHtml(tr('missions.submit'))}</button>
    </div>
  </div>`;
}

function stepActionHTML(step) {
  const disabled = state.busy ? 'disabled aria-busy="true"' : '';
  if (step.type === 'inspect') {
    return `<div class="mission-clue"><i class="fa-solid fa-magnifying-glass" aria-hidden="true"></i><strong>${escapeHtml(step.clue)}</strong></div>
      <button type="button" class="btn btn-primary" data-mission-action="advance" ${disabled}>${escapeHtml(tr('missions.continueStep'))}</button>`;
  }
  if (step.type === 'choose') {
    return `<div class="mission-choices">${step.choices.map((choice) => `<button type="button" class="mission-choice ui-ripple" data-mission-response="${escapeHtml(choice)}" ${disabled}>${escapeHtml(choice)}</button>`).join('')}</div>`;
  }
  if (step.type === 'branch') {
    return `<div class="mission-choices mission-branch-choices">${step.choices.map((choice) => `<button type="button" class="mission-choice ui-ripple" data-mission-response="${escapeHtml(choice.id)}" ${disabled}><i class="fa-solid ${choice.id === 'listen' ? 'fa-headphones' : 'fa-microphone-lines'}" aria-hidden="true"></i><span>${escapeHtml(tr(choice.labelKey, {}, choice.fallbackLabel))}</span></button>`).join('')}</div>`;
  }
  if (step.type === 'order') return orderedResponseHTML(step);
  if (step.type === 'type') {
    return `<form class="mission-type-form" data-mission-type-form>
      <label><span class="sr-only">${escapeHtml(currentPrompt(step))}</span><textarea name="response" rows="3" maxlength="300" autocomplete="off" placeholder="${escapeHtml(tr('missions.typePlaceholder'))}" ${disabled}></textarea></label>
      <button type="submit" class="btn btn-primary" ${disabled}>${escapeHtml(tr('missions.submit'))}</button>
    </form>`;
  }
  if (step.type === 'listen') {
    return `<div class="mission-evidence-actions">
      <button type="button" class="btn btn-primary" data-mission-action="listen" ${disabled}><i class="fa-solid fa-volume-high" aria-hidden="true"></i><span>${escapeHtml(tr(state.audioPlaying ? 'missions.listening' : 'missions.listen'))}</span></button>
      <button type="button" class="btn btn-ghost-light" data-mission-action="advance" ${state.listened && !state.busy ? '' : 'disabled'}>${escapeHtml(tr('missions.continueStep'))}</button>
    </div>`;
  }
  if (step.type === 'speak') {
    return `<div class="mission-speak-target"><i class="fa-solid fa-comment-dots" aria-hidden="true"></i><strong>${escapeHtml(step.targetText)}</strong></div>
      <p class="mission-privacy-note"><i class="fa-solid fa-shield-halved" aria-hidden="true"></i>${escapeHtml(tr('missions.audioPrivate'))}</p>
      <div class="mission-evidence-actions">
        <button type="button" class="btn btn-primary ${state.recording ? 'is-recording' : ''}" data-mission-action="record" ${disabled}><i class="fa-solid fa-microphone-lines" aria-hidden="true"></i><span>${escapeHtml(tr(state.recording ? 'missions.stopRecording' : 'missions.record'))}</span></button>
        <button type="button" class="btn btn-ghost-light" data-mission-action="advance" ${state.spoken && !state.busy ? '' : 'disabled'}>${escapeHtml(tr('missions.continueStep'))}</button>
      </div>`;
  }
  return '';
}

function runHTML(run) {
  if (run.status === 'ready_to_complete') {
    return `<div class="mission-shell practice-shell ui-page-shell tw:mx-auto tw:w-full tw:max-w-4xl tw:min-w-0">
      <section class="ui-card mission-ready glass">
        <span class="mission-ready-icon"><i class="fa-solid fa-flag-checkered" aria-hidden="true"></i></span>
        <h1>${escapeHtml(missionTitle(run.mission))}</h1>
        <p>${escapeHtml(tr('missions.feedback.correct'))}</p>
        <button type="button" class="btn btn-primary" data-mission-action="complete" ${state.busy ? 'disabled aria-busy="true"' : ''}>${escapeHtml(tr('missions.complete'))}</button>
      </section>
    </div>`;
  }
  const step = run.currentStep;
  const progress = run.progress || { completedSteps: 0, totalSteps: 6, percent: 0 };
  return `<div class="mission-shell mission-run-shell practice-shell ui-page-shell tw:mx-auto tw:w-full tw:max-w-4xl tw:min-w-0">
    <header class="mission-run-head">
      <button type="button" class="mission-back-link" data-mission-action="save-exit" ${state.busy ? 'disabled' : ''}><i class="fa-solid fa-arrow-left" aria-hidden="true"></i>${escapeHtml(tr('missions.saveExit'))}</button>
      <div>
        <span class="practice-eyebrow"><i class="fa-solid ${escapeHtml(run.mission.icon)}" aria-hidden="true"></i>${escapeHtml(tr('missions.eyebrow'))}</span>
        <h1>${escapeHtml(missionTitle(run.mission))}</h1>
      </div>
      <span class="mission-step-count">${escapeHtml(tr('missions.stepOf', { current: Math.min(progress.totalSteps, progress.completedSteps + 1), total: progress.totalSteps }))}</span>
    </header>
    <div class="mission-progress" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${progress.percent}"><span style="transform:scaleX(${Math.max(0, Math.min(1, progress.percent / 100)).toFixed(3)})"></span></div>
    <section class="ui-card mission-step-card glass" data-step-type="${escapeHtml(step.type)}" aria-live="polite">
      <span class="mission-step-type"><i class="fa-solid ${step.type === 'listen' ? 'fa-headphones' : step.type === 'speak' ? 'fa-microphone-lines' : step.type === 'inspect' ? 'fa-magnifying-glass' : 'fa-puzzle-piece'}" aria-hidden="true"></i>${escapeHtml(t(`missions.types.${step.type}`) || step.type)}</span>
      <h2>${escapeHtml(currentPrompt(step))}</h2>
      ${feedbackHTML()}
      <div class="mission-step-action">${stepActionHTML(step)}</div>
    </section>
  </div>`;
}

function completionHTML() {
  const result = state.completion?.result || {};
  return `<div class="mission-shell practice-shell ui-page-shell tw:mx-auto tw:w-full tw:max-w-4xl tw:min-w-0">
    <section class="ui-card mission-complete glass">
      <span class="mission-complete-icon"><i class="fa-solid fa-trophy" aria-hidden="true"></i></span>
      <h1>${escapeHtml(tr('missions.completeTitle'))}</h1>
      <p>${escapeHtml(tr('missions.completeBody', { accuracy: result.accuracy ?? 100, repairs: result.repairs ?? 0 }))}</p>
      <div class="games-summary-stats"><span><strong>${Number(result.accuracy ?? 100)}%</strong><small>${escapeHtml(t('games.accuracy') || 'accuracy')}</small></span><span><strong>${Number(result.repairs || 0)}</strong><small>${escapeHtml(t('missions.repairs') || 'repairs')}</small></span></div>
      <div class="mission-complete-actions"><button type="button" class="btn btn-primary" data-mission-action="catalog">${escapeHtml(tr('missions.another'))}</button><button type="button" class="btn btn-ghost-light" data-mission-action="back-play">${escapeHtml(tr('missions.backToPlay'))}</button></div>
    </section>
  </div>`;
}

function render(root) {
  if (!state) return;
  if (state.loading) root.innerHTML = loadingHTML();
  else if (state.error) root.innerHTML = `<div class="mission-shell practice-shell"><section class="ui-card mission-error glass" role="alert"><h1>${escapeHtml(tr('missions.eyebrow'))}</h1><p>${escapeHtml(tr('missions.loadError'))}</p><button type="button" class="btn btn-primary" data-mission-action="retry">${escapeHtml(t('common.retry') || 'Retry')}</button></section></div>`;
  else if (state.completion) root.innerHTML = completionHTML();
  else if (state.run) root.innerHTML = runHTML(state.run);
  else root.innerHTML = catalogHTML();
}

async function loadState(root) {
  const session = state;
  const signal = scope?.signal;
  if (!sessionIsActive(session, signal)) return;
  session.loading = true;
  session.error = false;
  render(root);
  try {
    const language = session.params.targetLanguage || session.params.language || '';
    const query = new URLSearchParams(language ? { language } : {});
    const serverState = await api(`/api/missions?action=state&${query.toString()}`, { method: 'GET', signal });
    if (!sessionIsActive(session, signal)) return;
    session.serverState = serverState;
    const requested = String(session.params.mission || '');
    if (requested && session.serverState.activeRun?.mission?.id === requested) session.run = session.serverState.activeRun;
  } catch {
    if (sessionIsActive(session, signal)) session.error = true;
  } finally {
    if (sessionIsActive(session, signal)) {
      session.loading = false;
      render(root);
      pageEnter(root).catch(() => {});
      staggerCards(root.querySelector('[data-slot="mission-grid"]'), { stagger: 0.06, fromY: 8, duration: 0.35 }).catch(() => {});
    }
  }
}

async function startMission(root, missionId) {
  const session = state;
  const signal = scope?.signal;
  if (!sessionIsActive(session, signal)) return;
  const active = session.serverState?.activeRun;
  if (active?.mission?.id === missionId) {
    session.run = active;
    session.feedback = null;
    render(root);
    return;
  }
  session.busy = true;
  render(root);
  const pendingKey = `start:${missionId}`;
  const actionRequestId = pendingRequestId(session, pendingKey, 'start');
  try {
    const response = await api('/api/missions?action=start_run', {
      method: 'POST',
      body: {
        missionId,
        requestId: actionRequestId,
        language: session.serverState?.language || session.params.targetLanguage || session.params.language,
      },
      signal,
    });
    if (!sessionIsActive(session, signal)) return;
    session.run = response.run;
    session.feedback = null;
    clearPendingRequest(session, pendingKey);
    trackEvent('mission_started', { mission: missionId, language: response.language });
  } catch {
    if (sessionIsActive(session, signal)) showToast(tr('missions.actionError'), 'error');
  } finally {
    if (sessionIsActive(session, signal)) {
      session.busy = false;
      render(root);
    }
  }
}

async function submitStep(root, response, { advance = false } = {}) {
  const session = state;
  const signal = scope?.signal;
  const run = session?.run;
  const step = run?.currentStep;
  if (!sessionIsActive(session, signal) || !step || session.busy) return;
  const responseKey = Array.isArray(response) ? JSON.stringify(response) : String(response ?? '');
  const pendingKey = `step:${run.attemptId}:${step.id}:${advance ? 'advance' : 'submit'}:${responseKey}`;
  const actionRequestId = pendingRequestId(session, pendingKey, 'step');
  session.busy = true;
  render(root);
  try {
    const result = await api(`/api/missions?action=${advance ? 'advance_step' : 'submit_step'}`, {
      method: 'POST',
      body: {
        attemptId: run.attemptId,
        stepId: step.id,
        requestId: actionRequestId,
        response,
        language: run.mission.language,
      },
      signal,
    });
    if (!sessionIsActive(session, signal)) return;
    session.run = result.run;
    session.feedback = result.feedback;
    session.orderSelection = [];
    session.listened = false;
    session.spoken = false;
    clearPendingRequest(session, pendingKey);
    trackEvent(result.feedback?.correct ? 'mission_step_completed' : 'mission_repair_started', {
      mission: session.run.mission.id,
      step: step.id,
      type: step.type,
      repaired: result.feedback?.repaired === true,
    });
  } catch {
    if (sessionIsActive(session, signal)) showToast(tr('missions.actionError'), 'error');
  } finally {
    if (sessionIsActive(session, signal)) {
      session.busy = false;
      render(root);
    }
  }
}

async function recordEvidence(
  kind,
  durationMs = 0,
  audioReceipt = '',
  evidenceRequestId = '',
  pronunciationEvidenceId = '',
) {
  const session = state;
  const signal = scope?.signal;
  const run = session?.run;
  const step = run?.currentStep;
  if (!sessionIsActive(session, signal) || !step) throw new Error('missing_step');
  const pendingKey = `evidence:${run.attemptId}:${step.id}:${kind}`;
  const actionRequestId = evidenceRequestId || pendingRequestId(session, pendingKey, 'evidence');
  await api('/api/missions?action=record_evidence', {
    method: 'POST',
    body: {
      attemptId: run.attemptId,
      stepId: step.id,
      requestId: actionRequestId,
      kind,
      durationMs,
      ...(kind === 'audio_played' && audioReceipt ? { audioReceipt } : {}),
      ...(kind === 'recording_completed' && pronunciationEvidenceId ? { pronunciationEvidenceId } : {}),
      language: run.mission.language,
    },
    signal,
  });
  if (sessionIsActive(session, signal)) clearPendingRequest(session, pendingKey);
}

async function blobToBase64(blob) {
  const reader = new FileReader();
  return await new Promise((resolve, reject) => {
    reader.onloadend = () => resolve(String(reader.result || '').split(',')[1] || '');
    reader.onerror = reject;
    reader.readAsDataURL(blob);
  });
}

async function playClue(root) {
  const session = state;
  const signal = scope?.signal;
  const run = session?.run;
  const step = run?.currentStep;
  if (!sessionIsActive(session, signal) || step?.audioAvailable !== true || session.busy) return;
  session.busy = true;
  session.audioPlaying = true;
  render(root);
  let settled = false;
  let audioReceipt = '';
  let completionRequestId = '';
  const finishPlayback = async () => {
    if (settled) return;
    settled = true;
    try {
      await recordEvidence('audio_played', 0, audioReceipt, completionRequestId);
      if (sessionIsActive(session, signal)
        && session.run?.currentStep?.id === step.id) session.listened = true;
    } catch {
      if (sessionIsActive(session, signal)) showToast(tr('missions.actionError'), 'error');
    } finally {
      if (sessionIsActive(session, signal)) {
        session.busy = false;
        session.audioPlaying = false;
        render(root);
      }
    }
  };
  const failPlayback = () => {
    if (settled) return;
    settled = true;
    if (!sessionIsActive(session, signal)) return;
    session.busy = false;
    session.audioPlaying = false;
    showToast(t('karaoke.ttsError') || tr('missions.actionError'), 'error');
    render(root);
  };
  try {
    audioHandle?.stop?.();
    const response = await apiBinary('/api/mission-audio', {
      attemptId: run.attemptId,
      stepId: step.id,
      language: run.mission.language,
    }, { signal, timeoutMs: 30000 });
    audioReceipt = String(response.headers.get('x-mission-audio-receipt') || '').trim();
    if (!audioReceipt) throw new Error('mission_audio_receipt_missing');
    completionRequestId = requestId('audio-evidence');
    if (!sessionIsActive(session, signal)) return;
    audioHandle = await playAudioStream(response, {
      onEnd: () => { finishPlayback().catch(failPlayback); },
      onError: failPlayback,
    });
    if (!audioHandle) throw new Error('audio_playback_unavailable');
  } catch {
    failPlayback();
  }
}

async function toggleRecording(root) {
  const session = state;
  const signal = scope?.signal;
  const run = session?.run;
  const step = run?.currentStep;
  if (!sessionIsActive(session, signal) || !run || step?.type !== 'speak' || session.busy) return;
  if (session.recording && recorder) {
    recorder.stop();
    return;
  }
  if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') {
    showToast(tr('missions.micError'), 'error');
    return;
  }
  try {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    if (!sessionIsActive(session, signal)) {
      stream.getTracks().forEach((track) => track.stop());
      return;
    }
    micStream = stream;
    const activeRecorder = new MediaRecorder(stream);
    recorder = activeRecorder;
    const chunks = [];
    recorder.ondataavailable = (event) => {
      if (event.data?.size > 0) chunks.push(event.data);
    };
    recorder.onstop = async () => {
      stream.getTracks().forEach((track) => track.stop());
      if (micStream === stream) micStream = null;
      if (recorder === activeRecorder) recorder = null;
      if (!sessionIsActive(session, signal)) return;
      session.recording = false;
      session.busy = true;
      render(root);
      try {
        const blob = new Blob(chunks, { type: activeRecorder.mimeType || 'audio/webm' });
        if (!blob.size) throw new Error('empty_recording');
        const audioBase64 = await blobToBase64(blob);
        const pronunciationRequestId = requestId('mission-pronunciation');
        const pronunciation = await api('/api/pronunciation', {
          method: 'POST',
          body: {
            audioBase64,
            mime: String(blob.type || 'audio/webm').split(';')[0],
            language: run.mission.language,
            requestId: pronunciationRequestId,
            missionAttemptId: run.attemptId,
            missionStepId: step.id,
          },
          timeoutMs: 30000,
          signal,
        });
        const verifiedEvidence = pronunciation?.evidence;
        if (
          verifiedEvidence?.verified !== true
          || verifiedEvidence?.authority !== 'pronunciation_api'
          || verifiedEvidence?.attemptId !== run.attemptId
          || verifiedEvidence?.stepId !== step.id
          || !verifiedEvidence?.id
        ) {
          throw new Error('mission_pronunciation_evidence_missing');
        }
        await recordEvidence(
          'recording_completed',
          0,
          '',
          requestId('speaking-evidence'),
          verifiedEvidence.id,
        );
        if (sessionIsActive(session, signal)) session.spoken = true;
      } catch {
        if (sessionIsActive(session, signal)) showToast(tr('missions.actionError'), 'error');
      } finally {
        if (sessionIsActive(session, signal)) {
          session.busy = false;
          render(root);
        }
      }
    };
    session.recording = true;
    recorder.start(250);
    render(root);
  } catch {
    micStream?.getTracks?.().forEach((track) => track.stop());
    micStream = null;
    recorder = null;
    showToast(tr('missions.micError'), 'error');
  }
}

async function saveAndExit(root) {
  const session = state;
  const signal = scope?.signal;
  const run = session?.run;
  if (!sessionIsActive(session, signal) || !run || session.busy) return;
  const pendingKey = `save:${run.attemptId}`;
  const actionRequestId = pendingRequestId(session, pendingKey, 'save');
  session.busy = true;
  render(root);
  try {
    await api('/api/missions?action=save_exit', {
      method: 'POST',
      body: {
        attemptId: run.attemptId,
        requestId: actionRequestId,
        language: run.mission.language,
      },
      signal,
    });
    if (!sessionIsActive(session, signal)) return;
    clearPendingRequest(session, pendingKey);
    trackEvent('mission_saved', { mission: run.mission.id, progress: run.progress?.percent || 0 });
    navigate('practice', routeParams());
  } catch {
    if (sessionIsActive(session, signal)) showToast(tr('missions.actionError'), 'error');
  } finally {
    if (sessionIsActive(session, signal)) {
      session.busy = false;
      render(root);
    }
  }
}

async function completeMission(root) {
  const session = state;
  const signal = scope?.signal;
  const run = session?.run;
  if (!sessionIsActive(session, signal) || !run || session.busy) return;
  let completionSaved = false;
  session.busy = true;
  render(root);
  try {
    const result = await api('/api/missions?action=complete_run', {
      method: 'POST',
      body: {
        attemptId: run.attemptId,
        language: run.mission.language,
        tzOffsetMinutes: new Date().getTimezoneOffset(),
      },
      signal,
    });
    if (!sessionIsActive(session, signal)) return;
    session.completion = result;
    session.run = null;
    trackEvent('mission_completed', { mission: result.completion?.activityId || '', score: result.result?.score || 0 });
    completionSaved = true;
  } catch {
    if (sessionIsActive(session, signal)) showToast(tr('missions.actionError'), 'error');
  } finally {
    if (sessionIsActive(session, signal)) {
      session.busy = false;
      render(root);
    }
  }
  if (completionSaved && sessionIsActive(session, signal)) {
    offerLearningReminderAfterValueMoment({
      valueMoment: 'mission_completed',
      surface: 'mission-room',
    }).catch(() => {});
  }
}

function bind(root) {
  root.addEventListener('submit', (event) => {
    const form = event.target.closest('[data-mission-type-form]');
    if (!form) return;
    event.preventDefault();
    const response = new FormData(form).get('response');
    submitStep(root, response).catch(() => {});
  }, { signal: scope.signal });
  root.addEventListener('click', (event) => {
    const mission = event.target.closest('[data-mission-id]');
    if (mission) {
      startMission(root, mission.dataset.missionId).catch(() => {});
      return;
    }
    const response = event.target.closest('[data-mission-response]');
    if (response) {
      submitStep(root, response.dataset.missionResponse).catch(() => {});
      return;
    }
    const token = event.target.closest('[data-order-index]');
    if (token) {
      state.orderSelection = [...(state.orderSelection || []), Number(token.dataset.orderIndex)];
      render(root);
      return;
    }
    const action = event.target.closest('[data-mission-action]')?.dataset.missionAction;
    if (!action) return;
    if (action === 'retry') loadState(root).catch(() => {});
    else if (action === 'back-play') navigate('practice', routeParams());
    else if (action === 'catalog') {
      state.completion = null;
      state.run = null;
      loadState(root).catch(() => {});
    } else if (action === 'advance') submitStep(root, '', { advance: true }).catch(() => {});
    else if (action === 'listen') playClue(root).catch(() => {});
    else if (action === 'record') toggleRecording(root).catch(() => {});
    else if (action === 'save-exit') saveAndExit(root).catch(() => {});
    else if (action === 'complete') completeMission(root).catch(() => {});
    else if (action === 'order-undo') {
      state.orderSelection = (state.orderSelection || []).slice(0, -1);
      render(root);
    } else if (action === 'order-reset') {
      state.orderSelection = [];
      render(root);
    } else if (action === 'submit-order') {
      const step = state.run?.currentStep;
      submitStep(root, (state.orderSelection || []).map((index) => step.orderItems[index])).catch(() => {});
    }
  }, { signal: scope.signal });
}

export async function mount(root, params = {}) {
  unmount();
  scope = new AbortController();
  state = {
    params,
    serverState: null,
    run: null,
    completion: null,
    loading: true,
    error: false,
    busy: false,
    audioPlaying: false,
    feedback: null,
    orderSelection: [],
    listened: false,
    spoken: false,
    recording: false,
    pendingRequests: new Map(),
  };
  const session = state;
  const signal = scope.signal;
  bind(root);
  await loadState(root);
  if (!sessionIsActive(session, signal)) return;
  const requested = String(params.mission || '');
  if (requested && !session.run && session.serverState?.catalog?.some((mission) => mission.id === requested)) {
    await startMission(root, requested);
  }
}

export function unmount() {
  scope?.abort();
  scope = null;
  audioHandle?.stop?.();
  audioHandle = null;
  if (recorder) recorder.onstop = null;
  if (recorder?.state === 'recording') {
    try { recorder.stop(); } catch {}
  }
  recorder = null;
  micStream?.getTracks?.().forEach((track) => track.stop());
  micStream = null;
  state?.pendingRequests?.clear?.();
  state = null;
}

export const __missionsViewTest = {
  requestId,
  pendingRequestId,
  missionTitle,
  missionDescription,
  currentPrompt,
  catalogCardHTML,
  orderedResponseHTML,
  stepActionHTML,
  runHTML,
};
