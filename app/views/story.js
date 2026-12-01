// Story Mode — interactive branching narrative.
//
// Flow:
//   - mount() with no params: show theme picker (browse cached stories per theme).
//   - mount({ theme, id }): load that specific story and start at scene 0.
//   - Each scene: paint backdrop + characters + dialogue. Dialogue lines play
//     sequentially via /api/tts using the persona-mapped ElevenLabs voice.
//     Tap a dialogue line to replay it; tap a highlighted vocab word to save.
//   - At a choice scene: show options. Wrong → consume a heart, shake, allow
//     retry. Right → confetti and advance.
//   - Final scene → session summary card with vocab review + restart CTA.

import { api, apiBinary } from '../api.js';
import { showToast } from '../components/toast.js';
import { createErrorState } from '../components/errorState.js';
import { getPersona, getStoredPersona } from '../lib/personas.js';
import { playAudioStream } from '../lib/audio.js';
import { celebrate, floatXP, pageEnter, shake } from '../lib/motion.js';
import { trackEvent } from '../lib/analytics.js';
import { nonCritical, wrapAsync } from '../lib/errors.js';
import { maybeShowSupportPrompt } from '../lib/supporter.js';
import { t, getLang } from '/i18n/index.js';
import { navigate } from '../router.js';
import { topicIcon } from '../components/svgIcon.js';
import { DEFAULT_LEVEL, normalizeLevel } from '/lib/levels.js';
import { ambienceEnabled, duckAmbience, stopAmbience, toggleAmbience } from '../lib/ambientAudio.js';
import {
  courseContextParamsV3,
  mergeCourseContextV3,
  resolveCourseReturnV3,
} from '../lib/courseContextV3.js';

const PALETTE_BG = {
  dawn:   'linear-gradient(135deg,#fde68a 0%,#f9a8d4 100%)',
  dusk:   'linear-gradient(135deg,#7c3aed 0%,#f97316 100%)',
  noon:   'linear-gradient(135deg,#67e8f9 0%,#fde68a 100%)',
  rain:   'linear-gradient(135deg,#475569 0%,#1e293b 100%)',
  cafe:   'linear-gradient(135deg,#a78bfa 0%,#fb7185 100%)',
  street: 'linear-gradient(135deg,#22d3ee 0%,#6366f1 100%)',
  home:   'linear-gradient(135deg,#fbbf24 0%,#f97316 100%)',
  office: 'linear-gradient(135deg,#94a3b8 0%,#475569 100%)',
};

let state = null;
let _sessionSeq = 0;

function freshState() {
  return {
    sessionId: ++_sessionSeq,
    language: 'en',
    nativeLanguage: getLang(),
    level: DEFAULT_LEVEL,
    theme: null,
    storyId: null,
    attemptId: null,
    courseContext: {},
    story: null,
    sceneIdx: 0,
    speakingCtrl: null,
    busy: false,
    saved: new Set(),
    // Per-scene art cache (Map<sceneId, dataUrl>) survives within session.
    artBySceneId: new Map(),
  };
}

function isActive(sessionId) {
  return !!state && state.sessionId === sessionId;
}

function courseContextFromParams(params = {}) {
  return mergeCourseContextV3({ source: 'story' }, params);
}

function navigateWithCourseContext(name, extra = {}) {
  navigate(name, courseContextParamsV3(state?.courseContext, extra));
}

function navigateToCourseReturn(fallbackName = 'practice', fallbackParams = {}) {
  const destination = resolveCourseReturnV3(state?.courseContext, fallbackName, fallbackParams);
  navigate(destination.name, destination.params);
}

function storyApiUrl(extra = {}) {
  const query = new URLSearchParams({
    language: state.language,
    nativeLanguage: state.nativeLanguage,
    level: state.level,
    ...courseContextParamsV3(state.courseContext),
    ...Object.fromEntries(Object.entries(extra).filter(([, value]) => value !== null && value !== undefined && value !== '')),
  });
  return `/api/story?${query.toString()}`;
}

function pickerHTML() {
  return `
    <div class="story-picker tw:mx-auto tw:w-full tw:max-w-6xl tw:min-w-0">
      <header class="story-picker-head">
        <button type="button" class="icon-btn story-picker-back" data-act="exit-picker" aria-label="${t('common.back') || 'Back'}">
          <i class="fa-solid fa-arrow-left"></i>
        </button>
        <span class="story-eyebrow"><i class="fa-solid fa-book-open"></i> <span data-i18n="story.eyebrow">Story Mode</span></span>
        <h1 class="story-h1" data-i18n="story.pickTitle">Pick your story</h1>
        <p class="story-sub" data-i18n="story.pickSub">Multi-character voice acting, choices that matter, vocab you'll remember.</p>
      </header>
      <div class="story-grid" data-slot="grid"></div>
    </div>`;
}

function themeCardHTML(theme) {
  const meta = THEME_META[theme.theme] || { icon: 'sparkles', label: theme.theme };
  if (!theme.available) {
    return `
      <button type="button" class="story-card story-card-empty" data-act="generate" data-theme="${theme.theme}">
        <span class="story-card-icon" aria-hidden="true">${topicIcon(meta.icon || theme.theme)}</span>
        <span class="story-card-name">${meta.label}</span>
        <span class="story-card-cta"><i class="fa-solid fa-sparkles"></i> ${t('story.generate') || 'Generate'}</span>
      </button>`;
  }
  return `
    <button type="button" class="story-card" data-act="play" data-theme="${theme.theme}" data-id="${theme.id}">
      <span class="story-card-icon" aria-hidden="true">${topicIcon(meta.icon || theme.theme)}</span>
      <span class="story-card-name">${escapeHtml(theme.title || meta.label)}</span>
      <span class="story-card-summary">${escapeHtml(theme.summary || '')}</span>
      <span class="story-card-cta"><i class="fa-solid fa-play"></i> ${t('story.play') || 'Play'}</span>
    </button>`;
}

const THEME_META = {
  cafe:           { icon: 'cafe', label: 'Cafe' },
  airport:        { icon: 'airport', label: 'Airport' },
  market:         { icon: 'market', label: 'Market' },
  first_day:      { icon: 'first_day', label: 'First Day' },
  family_dinner:  { icon: 'family_dinner', label: 'Family Dinner' },
  roommates:      { icon: 'roommates', label: 'Roommates' },
  job_interview:  { icon: 'job_interview', label: 'Job Interview' },
  doctor_visit:   { icon: 'doctor_visit', label: 'Doctor Visit' },
  street_fair:    { icon: 'street_fair', label: 'Street Fair' },
  rainy_day:      { icon: 'rainy_day', label: 'Rainy Day' },
};

function playerHTML() {
  return `
    <div class="story-player tw:mx-auto tw:w-full tw:max-w-6xl tw:min-w-0">
      <header class="story-player-head">
        <button type="button" class="icon-btn" data-act="back" aria-label="${t('common.back') || 'Back'}"><i class="fa-solid fa-arrow-left"></i></button>
        <h1 class="story-player-title" data-bind="title">…</h1>
        <button type="button" class="icon-btn" data-act="toggle-ambience" aria-pressed="${ambienceEnabled() ? 'true' : 'false'}" title="${t('activity.ambience') || 'Background ambience'}"><i class="fa-solid fa-volume-low"></i></button>
        <span class="story-player-progress" data-bind="progress">1 / 6</span>
      </header>
      <div class="story-stage" data-slot="stage"></div>
      <footer class="story-player-foot" data-slot="foot"></footer>
    </div>`;
}

function escapeHtml(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  })[c]);
}

function characterById(id) {
  const c = (state.story?.characters || []).find((c) => c.id === id);
  if (c) return c;
  if (id === 'narrator') return { id: 'narrator', name: t('story.narrator') || 'Narrator', color: '#94a3b8', personaId: 'sophia' };
  return null;
}

async function speakLine(line) {
  if (!line || !state) return;
  const char = characterById(line.characterId) || characterById('narrator');
  const personaId = char.personaId || 'sophia';
  // Tear down any prior playback (interrupting an in-flight line is fine).
  if (state.speakingCtrl) { try { state.speakingCtrl.stop(); } catch {} state.speakingCtrl = null; }
  try {
    const r = await apiBinary('/api/tts', {
      text: line.text,
      language: state.language,
      personaId,
    });
    return new Promise((resolve) => {
      playAudioStream(r, {
        onStart: () => duckAmbience(true),
        onEnd: () => { duckAmbience(false); state && (state.speakingCtrl = null); resolve(); },
        onError: () => { duckAmbience(false); state && (state.speakingCtrl = null); resolve(); },
      }).then((ctrl) => { if (state && ctrl) state.speakingCtrl = ctrl; });
    });
  } catch {
    // Silently degrade — text is already on screen.
  }
}

function renderScene(root, scene, idx) {
  if (!scene) return;
  const sessionId = state.sessionId;
  const stage = root.querySelector('[data-slot="stage"]');
  const foot = root.querySelector('[data-slot="foot"]');
  const total = state.story.scenes.length;

  root.querySelector('[data-bind="title"]').textContent = state.story.title || '';
  root.querySelector('[data-bind="progress"]').textContent = `${idx + 1} / ${total}`;

  const palette = scene.backdrop?.palette || 'cafe';
  // If legacy cached art exists for this scene, use it as a hero backdrop
  // with the gradient layered behind for fallback feel.
  const cachedArt = state.artBySceneId.get(scene.id);
  if (cachedArt) {
    stage.style.background = `linear-gradient(rgba(0,0,0,0.35), rgba(0,0,0,0.55)), url("${cachedArt}") center/cover no-repeat`;
  } else {
    stage.style.background = PALETTE_BG[palette] || PALETTE_BG.cafe;
  }
  stage.innerHTML = `
    <div class="scene-backdrop">
      <span class="scene-icon" aria-hidden="true">${topicIcon(scene.backdrop?.icon || scene.backdrop?.theme || scene.backdrop?.palette || 'sparkles')}</span>
      <h2 class="scene-title">${escapeHtml(scene.title || '')}</h2>
      <p class="scene-caption">${escapeHtml(scene.backdrop?.caption || '')}</p>
    </div>
    <ol class="scene-dialogue" aria-live="polite">
      ${(scene.dialogue || []).map((line, li) => {
        const char = characterById(line.characterId) || characterById('narrator');
        const isNarrator = (line.characterId === 'narrator');
        return `
          <li class="dlg ${isNarrator ? 'dlg-narrator' : ''}" data-line-idx="${li}" style="--char-color:${char?.color || '#475569'}">
            ${!isNarrator ? `<strong class="dlg-name">${escapeHtml(char?.name || '')}</strong>` : ''}
            <button type="button" class="dlg-text" data-act="replay-line">${escapeHtml(line.text)}</button>
            ${line.gloss ? `<small class="dlg-gloss">${escapeHtml(line.gloss)}</small>` : ''}
          </li>`;
      }).join('')}
    </ol>
    ${scene.choice ? renderChoice(scene.choice) : ''}
  `;

  // Foot: prev / next / heart counter.
  foot.innerHTML = `
    <button type="button" class="btn btn-ghost-light" data-act="prev" ${idx === 0 ? 'disabled' : ''}>
      <i class="fa-solid fa-arrow-left"></i> ${t('story.prev') || 'Back'}
    </button>
    <span class="story-foot-progress">
      ${Array.from({ length: total }).map((_, i) =>
        `<span class="story-foot-dot ${i === idx ? 'on' : i < idx ? 'done' : ''}"></span>`
      ).join('')}
    </span>
    <button type="button" class="btn btn-primary" data-act="next" ${scene.choice ? 'disabled' : ''}>
      ${idx === total - 1 ? (t('story.finish') || 'Finish') : (t('story.next') || 'Next')} <i class="fa-solid fa-arrow-right"></i>
    </button>
  `;

  // Auto-play first dialogue line after a small beat.
  setTimeout(() => {
    if (!isActive(sessionId)) return;
    const first = (scene.dialogue || [])[0];
    if (first) speakLine(first);
  }, 350);

  trackEvent('lesson_view', { kind: 'story_scene', scene: idx });
}

function renderChoice(choice) {
  return `
    <div class="scene-choice glass">
      <p class="scene-choice-prompt">${escapeHtml(choice.prompt || '')}</p>
      <div class="scene-choice-options">
        ${(choice.options || []).map((opt, i) => `
          <button type="button" class="scene-choice-option" data-act="choose" data-idx="${i}">
            <span class="opt-letter">${String.fromCharCode(65 + i)}</span>
            <span class="opt-text">${escapeHtml(opt.text)}</span>
          </button>`).join('')}
      </div>
      <div class="scene-choice-feedback" data-slot="choice-feedback" hidden></div>
    </div>
  `;
}

async function gradeChoice(scene, idx) {
  if (!state?.storyId || !state?.theme || !state?.attemptId) throw new Error('story_attempt_missing');
  const resp = await api('/api/story/answer', {
    method: 'POST',
    body: {
      attemptId: state.attemptId,
      language: state.language,
      level: state.level,
      theme: state.theme,
      storyId: state.storyId,
      sceneIndex: state.sceneIdx,
      choiceIndex: idx,
      requestId: `story-choice-${state.attemptId}-${state.sceneIdx}-${idx}-${Date.now().toString(36)}`,
      ...state.courseContext,
    },
  });
  return {
    ...resp,
    correct: !!resp.correct,
    correctIndex: resp.correct && Number.isInteger(resp.correctIndex) ? resp.correctIndex : -1,
    saved: true,
  };
}

async function handleChoiceClick(root, btn) {
  if (state.busy) return;
  state.busy = true;
  const sessionId = state.sessionId;
  const idx = Number(btn.dataset.idx) || 0;
  const scene = state.story.scenes[state.sceneIdx];
  const fb = root.querySelector('[data-slot="choice-feedback"]');
  btn.setAttribute('aria-busy', 'true');
  root.querySelectorAll('.scene-choice-option').forEach((b) => {
    b.disabled = true;
  });

  let result;
  try {
    result = await gradeChoice(scene, idx);
  } catch (err) {
    nonCritical(err, 'story.answer');
    if (!isActive(sessionId)) return;
    btn.removeAttribute('aria-busy');
    root.querySelectorAll('.scene-choice-option').forEach((option) => { option.disabled = false; });
    state.busy = false;
    showToast(t('story.answerSaveError') || 'Could not check that answer. Try again.', 'error');
    return;
  }
  if (!isActive(sessionId)) return;
  btn.removeAttribute('aria-busy');

  const correctIndex = Number.isInteger(result.correctIndex) ? result.correctIndex : -1;
  root.querySelectorAll('.scene-choice-option').forEach((b) => {
    const i = Number(b.dataset.idx);
    const isCorrect = i === correctIndex;
    b.classList.toggle('correct', isCorrect);
    b.classList.toggle('wrong', i === idx && !result.correct);
    b.disabled = true;
  });
  if (fb) {
    fb.hidden = false;
    fb.textContent = result.feedback || '';
    fb.dataset.kind = result.correct ? 'correct' : 'wrong';
  }

  if (result.correct) {
    celebrate({ kind: 'streak', originX: window.innerWidth / 2, originY: window.innerHeight * 0.45 }).catch(() => {});
    floatXP(5, btn).catch(() => {});
    trackEvent('lesson_complete', { kind: 'story_choice', correct: true });
    // Enable Next.
    root.querySelector('[data-act="next"]').disabled = false;
    state.busy = false;
    return;
  }

  trackEvent('lesson_complete', { kind: 'story_choice', correct: false });
  // Wrong → gentle nudge, then let them retry. No life lost — the app is free.
  shake(btn, { intensity: 8 }).catch(() => {});
  try { window.__habla?.haptic?.('error'); } catch {}
  root.querySelectorAll('.scene-choice-option').forEach((b) => {
    if (Number(b.dataset.idx) !== idx) {
      b.disabled = false;
      b.classList.remove('correct', 'wrong');
    }
  });
  btn.disabled = true;
  state.busy = false;
}

async function completeStoryAttempt(root) {
  if (!state?.attemptId || state.completionPosted || state.completionSaving) return null;
  state.completionSaving = true;
  const status = root?.querySelector('[data-slot="story-save-status"]');
  const retry = root?.querySelector('[data-act="retry-complete"]');
  if (status) {
    status.textContent = t('story.progressSaving') || 'Saving progress…';
    status.dataset.state = 'saving';
  }
  if (retry) retry.hidden = true;
  try {
    const result = await api('/api/story/answer', {
      method: 'POST',
      body: {
        action: 'complete',
        attemptId: state.attemptId,
        language: state.language,
        level: state.level,
        theme: state.theme,
        storyId: state.storyId,
        tzOffsetMinutes: new Date().getTimezoneOffset(),
        ...state.courseContext,
      },
    });
    state.completionPosted = true;
    if (status) {
      status.textContent = t('story.progressSaved') || 'Progress saved';
      status.dataset.state = 'saved';
    }
    trackEvent('lesson_complete', { kind: 'story', vocabCount: state.story?.vocab?.length || 0 });
    maybeShowSupportPrompt('story_complete');
    return result;
  } catch (err) {
    nonCritical(err, 'story.complete');
    if (status) {
      status.textContent = t('story.progressSaveError') || 'Story complete, but progress could not be saved yet.';
      status.dataset.state = 'error';
    }
    if (retry) retry.hidden = false;
    showToast(t('story.progressSaveError') || 'Story complete, but progress could not be saved yet.', 'error');
    return null;
  } finally {
    state.completionSaving = false;
  }
}

async function renderSummary(root) {
  const stage = root.querySelector('[data-slot="stage"]');
  const foot = root.querySelector('[data-slot="foot"]');
  const vocab = state.story?.vocab || [];
  stage.style.background = PALETTE_BG.dawn;
  stage.innerHTML = `
    <div class="scene-backdrop">
      <span class="scene-icon" aria-hidden="true">${topicIcon('party')}</span>
      <h2 class="scene-title">${t('story.complete') || 'Story complete!'}</h2>
      <p class="scene-caption">${t('story.completeSub') || 'Save the words you want to remember.'}</p>
      <p class="story-save-status" data-slot="story-save-status" data-state="saving" role="status" aria-live="polite">
        ${t('story.progressSaving') || 'Saving progress…'}
      </p>
    </div>
    <div class="story-vocab-grid">
      ${vocab.map((v) => `
        <button type="button" class="story-vocab-card" data-act="save-vocab" data-lemma="${escapeHtml(v.lemma)}">
          <strong>${escapeHtml(v.lemma)}</strong>
          <span class="vocab-pos">${escapeHtml(v.partOfSpeech || '')}</span>
          <em>${escapeHtml(v.translation || '')}</em>
          ${v.ipa ? `<small>${escapeHtml(v.ipa)}</small>` : ''}
        </button>
      `).join('')}
    </div>
  `;
  foot.innerHTML = `
    <button type="button" class="btn btn-ghost-light" data-act="restart"><i class="fa-solid fa-rotate-right"></i> ${t('story.restart') || 'Replay'}</button>
    <button type="button" class="btn btn-ghost-light" data-act="retry-complete" hidden>${t('common.retry') || 'Retry save'}</button>
    <button type="button" class="btn btn-primary" data-act="exit">${t('story.exit') || 'Done'} →</button>
  `;
  celebrate({ kind: 'lesson_complete' }).catch(() => {});
  const saved = await completeStoryAttempt(root);
  if (!saved) return;

  // First-save confirmation — same flag as chat.js so the toast shows once
  // total (whichever surface the user reaches first).
  try {
    if (localStorage.getItem('habla.seenSavedHint') !== '1') {
      localStorage.setItem('habla.seenSavedHint', '1');
      showToast(
        t('home.savedHint.message') || 'Progress saved to your account',
        'success',
        {
          duration: 5000,
          actions: [{
            label: t('home.savedHint.cta') || 'View profile',
            onClick: () => navigateWithCourseContext('you', { tab: 'progress' }),
          }],
        },
      );
    }
  } catch (err) {
    nonCritical(err, 'story.firstSavedHint');
  }
}

async function saveVocab(card) {
  if (state.busy) return;
  state.busy = true;
  const lemma = card.dataset.lemma;
  const v = (state.story?.vocab || []).find((x) => x.lemma === lemma);
  if (!v) { state.busy = false; return; }
  try {
    await api('/api/explain', {
      method: 'POST',
      body: {
        word: v.lemma,
        contextSentence: v.example || '',
        language: state.language,
        nativeLanguage: state.nativeLanguage,
        level: state.level,
        save: true,
      },
    });
    state.saved.add(lemma);
    card.classList.add('saved');
    floatXP(2, card).catch(() => {});
  } catch (e) {
    if (e.status === 429) showToast(t('common.error') || 'Something went wrong. Please try again in a moment.', 'error');
  } finally {
    state.busy = false;
  }
}

function bindPlayer(root) {
  root.addEventListener('click', wrapAsync(async (e) => {
    const btn = e.target.closest('[data-act]');
    if (!btn) {
      const txt = e.target.closest('.dlg-text');
      if (txt) {
        const li = txt.closest('.dlg');
        const idx = Number(li?.dataset.lineIdx);
        const scene = state.story.scenes[state.sceneIdx];
        const line = scene?.dialogue?.[idx];
        if (line) speakLine(line);
      }
      return;
    }
    const act = btn.dataset.act;
    if (act === 'replay-line') {
      const li = btn.closest('.dlg');
      const idx = Number(li?.dataset.lineIdx);
      const scene = state.story.scenes[state.sceneIdx];
      const line = scene?.dialogue?.[idx];
      if (line) speakLine(line);
    } else if (act === 'back') {
      if (state.speakingCtrl) try { state.speakingCtrl.stop(); } catch {}
      navigateToCourseReturn('practice');
    } else if (act === 'prev') {
      if (state.sceneIdx > 0) {
        state.sceneIdx--;
        renderScene(root, state.story.scenes[state.sceneIdx], state.sceneIdx);
      }
    } else if (act === 'next') {
      if (state.sceneIdx < state.story.scenes.length - 1) {
        state.sceneIdx++;
        renderScene(root, state.story.scenes[state.sceneIdx], state.sceneIdx);
      } else {
        await renderSummary(root);
      }
    } else if (act === 'toggle-ambience') {
      toggleAmbience('story', { surface: 'story' }).then((enabled) => btn.setAttribute('aria-pressed', String(enabled)));
    } else if (act === 'choose') {
      handleChoiceClick(root, btn);
    } else if (act === 'save-vocab') {
      saveVocab(btn);
    } else if (act === 'retry-complete') {
      await completeStoryAttempt(root);
    } else if (act === 'restart') {
      playStory(root, state.theme, state.storyId).catch((err) => nonCritical(err, 'story.restart'));
    } else if (act === 'exit') {
      navigateToCourseReturn('today');
    }
  }, 'story.player.click'));
}

async function mountPicker(root) {
  root.innerHTML = pickerHTML();
  const sessionId = state.sessionId;
  // Picker exit button — returns to the practice hub. Wire on root so the
  // listener survives the grid innerHTML fetch below.
  root.querySelector('[data-act="exit-picker"]')?.addEventListener('click', () => {
    navigateToCourseReturn('practice');
  });
  const grid = root.querySelector('[data-slot="grid"]');
  const loadThemes = async () => {
    grid.innerHTML = `<div class="story-loading">${t('common.loading') || 'Loading…'}</div>`;
    try {
      const data = await api(storyApiUrl(), { method: 'GET' });
      if (!isActive(sessionId)) return;
      grid.innerHTML = (data.themes || []).map(themeCardHTML).join('');
    } catch {
      if (!isActive(sessionId)) return;
      grid.innerHTML = '';
      grid.appendChild(createErrorState({
        title: t('story.loadFailedTitle') || 'Could not load stories',
        message: t('story.loadFailedBody') || 'Check your connection and try again.',
        onRetry: loadThemes,
        variant: 'centered',
      }));
    }
  };
  await loadThemes();
  grid.addEventListener('click', async (e) => {
    const card = e.target.closest('[data-act]');
    if (!card) return;
    const act = card.dataset.act;
    const theme = card.dataset.theme;
    if (act === 'play') {
      const id = card.dataset.id;
      await playStory(root, theme, id);
    } else if (act === 'generate') {
      card.classList.add('busy');
      try {
        const resp = await api('/api/story', {
          method: 'POST',
          body: {
            theme,
            language: state.language,
            nativeLanguage: state.nativeLanguage,
            level: state.level,
            ...state.courseContext,
          },
        });
        await playStory(root, theme, resp.story?.id, resp.story, resp.attemptId);
      } catch (e) {
        showToast(t('story.generateError') || 'Could not generate the story.', 'error');
        card.classList.remove('busy');
      }
    }
  });
}

async function playStory(root, theme, id, prefetched = null, prefetchedAttemptId = null) {
  const sessionId = state.sessionId;
  let story = prefetched;
  if (!story) {
    try {
      const r = await api(storyApiUrl({ theme, id }), { method: 'GET' });
      if (!isActive(sessionId)) return;
      story = r.story;
      prefetchedAttemptId = r.attemptId;
    } catch {
      if (!isActive(sessionId)) return;
      showToast(t('story.loadError') || 'Could not load story.', 'error');
      return;
    }
  }
  if (!isActive(sessionId)) return;
  state.story = story;
  state.attemptId = prefetchedAttemptId || null;
  state.theme = theme || story?.theme || state.theme;
  state.storyId = story?.id || id || null;
  state.language = story?.targetLanguage || story?.language || state.language;
  state.nativeLanguage = story?.nativeLanguage || state.nativeLanguage;
  state.level = normalizeLevel(story?.level, state.level);
  state.courseContext = mergeCourseContextV3(state.courseContext, {
    targetLanguage: state.language,
    nativeLanguage: state.nativeLanguage,
    level: state.level,
  });
  state.sceneIdx = 0;
  state.saved = new Set();
  state.completionPosted = false;
  state.completionSaving = false;
  root.innerHTML = playerHTML();
  bindPlayer(root);
  renderScene(root, state.story.scenes[0], 0);
  trackEvent('lesson_start', { kind: 'story', theme });
  pageEnter(root).catch(() => {});
}

export async function mount(root, params = {}) {
  state = freshState();
  // Pull defaults from billing/plan if available.
  const billing = window.__habla?.billing;
  state.language = params.lang || params.language || billing?.language || state.language;
  state.nativeLanguage = params.nativeLanguage || billing?.nativeLanguage || state.nativeLanguage;
  state.level = normalizeLevel(params.level || billing?.level, state.level);
  state.courseContext = mergeCourseContextV3({
    targetLanguage: state.language,
    nativeLanguage: state.nativeLanguage,
    level: state.level,
    source: 'story',
  }, courseContextFromParams(params));

  if (params.theme && params.id) {
    await playStory(root, params.theme, params.id);
  } else {
    await mountPicker(root);
    pageEnter(root).catch(() => {});
  }
}

export function unmount() {
  if (state?.speakingCtrl) { try { state.speakingCtrl.stop(); } catch {} }
  stopAmbience();
  state = null;
}
