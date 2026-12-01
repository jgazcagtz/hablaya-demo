// Structured Course & Library V3 lesson player.
//
// Public teaching content comes from the versioned course pack. Assessment
// answers never enter this view: start returns public exercises, grade checks
// one response server-side, and complete accepts only the verified attempt.

import { api, apiBinary } from '../api.js';
import { createErrorState } from '../components/errorState.js';
import { skeletonHTML } from '../components/skeleton.js';
import { showToast } from '../components/toast.js';
import { playAudioStream } from '../lib/audio.js';
import { loadLearnerProfilePrefs } from '../lib/profilePrefs.js';
import { courseContextParamsV3 } from '../lib/courseContextV3.js';
import { navigate } from '../router.js';
import { getLang, t } from '/i18n/index.js';
import { normalizeLevel } from '/lib/levels.js';
import { beginnerTeaching } from '/lib/beginner-teaching.js';
import {
  LESSON_KIND_META_V3,
  escapeCourseHtmlV3,
  findCourseLessonV3,
  normalizeCourseCatalogV3,
} from '../components/courseCatalogV3.js';

const escapeHtml = escapeCourseHtmlV3;

let _mountAbort = null;
let _loadSeq = 0;
let state = null;

function tr(key, fallback, vars = {}) {
  const raw = t(key, vars) || fallback || key;
  return String(raw).replace(/\{(\w+)\}/g, (_, name) => vars[name] ?? '');
}

function clean(value, fallback = '') {
  return String(value ?? '').trim() || fallback;
}

function boolParam(value) {
  return ['1', 'true', 'yes'].includes(String(value || '').toLowerCase());
}

function randomRequestId() {
  try {
    if (typeof crypto?.randomUUID === 'function') return `lesson-${crypto.randomUUID()}`;
  } catch {}
  return `lesson-${Date.now()}-${Math.random().toString(36).slice(2, 12)}`;
}

function isStale(root, seq) {
  return seq !== _loadSeq || !root?.isConnected;
}

function shellHTML() {
  return `
    <section class="lesson-v3-shell tw:mx-auto tw:w-full tw:max-w-6xl tw:min-w-0" data-lesson-v3>
      <header class="lesson-v3-topbar">
        <button type="button" class="icon-btn lesson-v3-back" data-act="back"
                aria-label="${escapeCourseHtmlV3(tr('common.back', 'Back'))}">
          <i class="fa-solid fa-arrow-left" aria-hidden="true"></i>
        </button>
        <div class="lesson-v3-breadcrumb" data-slot="breadcrumb">
          <span>${escapeCourseHtmlV3(tr('learn.courseTab', 'Course'))}</span>
          <strong>${escapeCourseHtmlV3(tr('common.loading', 'Loading…'))}</strong>
        </div>
        <span class="lesson-v3-mode" data-slot="mode"></span>
      </header>

      <nav class="lesson-v3-steps" data-slot="steps"
           aria-label="${escapeCourseHtmlV3(tr('lesson.chapterSteps', 'Chapter lessons'))}">
        ${skeletonHTML({ kind: 'text', count: 6 })}
      </nav>

      <section class="lesson-v3-stage" data-slot="stage" aria-live="polite">
        ${skeletonHTML({ kind: 'block', count: 2, height: '180px' })}
      </section>
    </section>`;
}

function contextForLesson(lesson = state?.lesson, source = null) {
  const catalog = state.catalog;
  const chapter = state.chapter;
  const preview = state.preview || lesson?.locked;
  return {
    targetLanguage: catalog.targetLanguage,
    nativeLanguage: catalog.nativeLanguage,
    level: catalog.level,
    chapterId: chapter.chapterId,
    topicId: chapter.topicId,
    lessonId: lesson?.lessonId,
    contentId: lesson?.contentId,
    contentVersion: lesson?.contentVersion || catalog.contentVersion,
    questStep: clean(state.params.questStep),
    courseRunId: preview ? '' : clean(state.params.courseRunId, `lesson:${lesson?.lessonId}`),
    source: source || (preview ? 'library_preview' : clean(state.params.source, 'course')),
    dialect: lesson?.dialect || catalog.dialect,
    script: lesson?.script || catalog.script,
    returnTo: lessonReturnPath(lesson),
    canDoId: clean(state.params.canDoId),
    outcomeId: lesson?.outcomeId || chapter.outcomeId,
    missionId: lesson?.missionId || chapter.missionId,
  };
}

function lessonReturnPath(lesson = state?.lesson) {
  const context = {
    lang: state?.catalog?.targetLanguage || state?.params?.lang || '',
    nativeLanguage: state?.catalog?.nativeLanguage || state?.params?.nativeLanguage || '',
    level: state?.catalog?.level || state?.params?.level || '',
    chapterId: state?.chapter?.chapterId || state?.params?.chapterId || '',
    topicId: state?.chapter?.topicId || state?.params?.topicId || '',
    lessonId: lesson?.lessonId || state?.params?.lessonId || '',
    contentId: lesson?.contentId || state?.params?.contentId || '',
    contentVersion: lesson?.contentVersion || state?.catalog?.contentVersion || '',
    outcomeId: lesson?.outcomeId || state?.chapter?.outcomeId || '',
    missionId: lesson?.missionId || state?.chapter?.missionId || '',
    source: state?.preview ? 'library_preview' : clean(state?.params?.source, 'course'),
    ...(state?.preview ? { preview: 'true' } : {}),
    ...(state?.params?.assetId ? { assetId: state.params.assetId } : {}),
  };
  return `lesson?${new URLSearchParams(
    Object.fromEntries(Object.entries(context).filter(([, value]) => value)),
  ).toString()}`;
}

function navigateToPath(path, fallback = { name: 'learn', params: {} }) {
  const value = clean(path);
  const [name, query = ''] = value.replace(/^#/, '').split('?');
  if (!['learn', 'today', 'you'].includes(name)) {
    navigate(fallback.name, fallback.params);
    return;
  }
  navigate(name, Object.fromEntries(new URLSearchParams(query)));
}

const NEXT_ACTION_ROUTES = new Set([
  'today',
  'learn',
  'talk',
  'practice',
  'games',
  'vocab',
  'you',
  'lesson',
]);

function localizedNextAction(response = null) {
  const action = response?.primary || response?.action || null;
  const cta = action?.cta || action?.primary || action;
  const href = clean(cta?.href || action?.href);
  if (!href.startsWith('#')) return null;
  const [name] = href.slice(1).split('?');
  if (!NEXT_ACTION_ROUTES.has(name)) return null;
  const localizedLabel = cta?.labelKey
    ? t(cta.labelKey, cta.labelVars || {})
    : '';
  return {
    href,
    icon: clean(cta?.icon || action?.icon, 'fa-arrow-right'),
    label: clean(
      localizedLabel || cta?.label,
      tr('lesson.continueLearning', 'Continue learning'),
    ),
  };
}

function navigateToNextAction() {
  const href = clean(state?.nextAction?.href);
  if (!href.startsWith('#')) {
    navigate('learn', { tab: 'course', level: state?.catalog?.level || '' });
    return;
  }
  const [name, query = ''] = href.slice(1).split('?');
  if (!NEXT_ACTION_ROUTES.has(name)) {
    navigate('learn', { tab: 'course', level: state?.catalog?.level || '' });
    return;
  }
  navigate(name, Object.fromEntries(new URLSearchParams(query)));
}

function navigateToCourseHref(href, fallback = { name: 'learn', params: { tab: 'course' } }) {
  const value = clean(href);
  if (!value.startsWith('#')) {
    navigate(fallback.name, fallback.params);
    return;
  }
  const [name, query = ''] = value.slice(1).split('?');
  if (!NEXT_ACTION_ROUTES.has(name)) {
    navigate(fallback.name, fallback.params);
    return;
  }
  navigate(name, Object.fromEntries(new URLSearchParams(query)));
}

function openRepairActivity(repairActivity) {
  if (state?.attempt?.attemptId && state?.lesson) {
    void api('/api/lessons?action=repair', {
      method: 'POST',
      body: {
        ...startBody(),
        attemptId: state.attempt.attemptId,
      },
      quietErrors: true,
    }).catch(() => {});
  }
  navigateToCourseHref(repairActivity?.href, {
    name: 'practice',
    params: { scenario: 'mixed' },
  });
}

function renderHeader(root) {
  const betaBadge = state.catalog.aiAuthoredBeta === true
    ? `<span class="lesson-course-beta-badge" data-course-beta-badge>
         <i class="fa-solid fa-flask" aria-hidden="true"></i>
         ${escapeCourseHtmlV3(tr('learn.beta.label', 'Free beta'))}
       </span>`
    : '';
  root.querySelector('[data-slot="breadcrumb"]').innerHTML = `
    <span>${escapeCourseHtmlV3(`${state.catalog.level} · ${state.chapter.title}`)}</span>
    <div class="lesson-v3-title-line">
      <strong>${escapeHtml(state.lesson.title)}</strong>
      ${betaBadge}
    </div>`;
  const mode = state.preview
    ? `<i class="fa-regular fa-eye" aria-hidden="true"></i> ${escapeCourseHtmlV3(tr('lesson.previewMode', 'Preview'))}`
    : state.lesson.completed
      ? `<i class="fa-solid fa-circle-check" aria-hidden="true"></i> ${escapeCourseHtmlV3(tr('lesson.completed', 'Completed'))}`
      : `<i class="fa-solid fa-route" aria-hidden="true"></i> ${escapeCourseHtmlV3(tr('lesson.courseMode', 'Course lesson'))}`;
  root.querySelector('[data-slot="mode"]').innerHTML = `
    <span>${mode}</span>
    <button type="button" class="icon-btn" data-act="toggle-save"
            aria-pressed="${state.saved === true}"
            aria-label="${escapeCourseHtmlV3(state.saved
              ? tr('learn.library.saved', 'Saved')
              : tr('common.save', 'Save'))}"
            ${state.saving ? 'disabled' : ''}>
      <i class="${state.saved ? 'fa-solid' : 'fa-regular'} fa-bookmark" aria-hidden="true"></i>
    </button>`;
}

function renderSteps(root) {
  const host = root.querySelector('[data-slot="steps"]');
  host.innerHTML = state.chapter.lessons.map((lesson, index) => {
    const meta = LESSON_KIND_META_V3[lesson.kind] || LESSON_KIND_META_V3.discover;
    const active = lesson.contentId === state.lesson.contentId;
    const locked = lesson.locked && !state.preview;
    return `
      <button type="button" class="lesson-step${active ? ' is-active' : ''}${lesson.completed ? ' is-complete' : ''}"
              data-act="step" data-index="${index}" aria-current="${active ? 'step' : 'false'}"
              ${locked ? 'disabled aria-disabled="true"' : ''}>
        <span class="lesson-step-icon">
          <i class="fa-solid ${lesson.completed ? 'fa-check' : locked ? 'fa-lock' : meta.icon}" aria-hidden="true"></i>
        </span>
        <span class="lesson-step-label">${escapeCourseHtmlV3(
          tr(`learn.lessonKind.${lesson.kind}`, meta.fallback),
        )}</span>
      </button>`;
  }).join('');
}

function focusChips(title, items) {
  if (!items?.length) return '';
  return `
    <section class="lesson-focus-group">
      <h3>${escapeCourseHtmlV3(title)}</h3>
      <ul>${items.map((item) => `<li>${escapeCourseHtmlV3(item)}</li>`).join('')}</ul>
    </section>`;
}

function discoverHTML(lesson) {
  return `
    <div class="lesson-content-card lesson-discover">
      <div class="lesson-content-icon" aria-hidden="true"><i class="fa-solid fa-compass"></i></div>
      <div>
        <h2>${escapeCourseHtmlV3(lesson.title)}</h2>
        ${lesson.description ? `<p class="lesson-lead">${escapeCourseHtmlV3(lesson.description)}</p>` : ''}
        ${lesson.instructions ? `<p>${escapeCourseHtmlV3(lesson.instructions)}</p>` : ''}
        ${lesson.explanation ? `<div class="lesson-teaching-text">${escapeCourseHtmlV3(lesson.explanation)}</div>` : ''}
      </div>
    </div>
    <div class="lesson-focus-grid">
      ${focusChips(tr('lesson.grammarFocus', 'Grammar focus'), lesson.grammarFocus)}
      ${focusChips(tr('lesson.pronunciationFocus', 'Pronunciation focus'), lesson.pronunciationFocus)}
      ${focusChips(tr('lesson.cultureFocus', 'Culture & pragmatics'), lesson.cultureFocus)}
    </div>`;
}

function instructionGuidanceHTML(lesson) {
  const rows = [
    [tr('lesson.grammarFocus', 'Grammar focus'), lesson.grammarInstruction],
    [tr('lesson.pronunciationFocus', 'Pronunciation focus'), lesson.pronunciationInstruction],
    [tr('lesson.cultureFocus', 'Culture & pragmatics'), lesson.cultureInstruction],
  ].filter(([, value]) => clean(value));
  if (!rows.length) return '';
  return `
    <section class="lesson-focus-grid" aria-label="${escapeCourseHtmlV3(tr('lesson.reviewContent', 'Lesson guidance'))}">
      ${rows.map(([title, value]) => `
        <article class="lesson-focus-group">
          <h3>${escapeCourseHtmlV3(title)}</h3>
          <p>${escapeCourseHtmlV3(value)}</p>
        </article>`).join('')}
    </section>`;
}

function successCriteriaHTML(lesson) {
  if (!lesson.successCriteria?.length) return '';
  return `
    <aside class="lesson-can-do-banner lesson-success-criteria">
      <i class="fa-solid fa-list-check" aria-hidden="true"></i>
      <div>
        <span>${escapeCourseHtmlV3(tr('lesson.successCriteria', 'Success criteria'))}</span>
        <ul>${lesson.successCriteria.map((criterion) => (
          `<li>${escapeCourseHtmlV3(criterion)}</li>`
        )).join('')}</ul>
      </div>
    </aside>`;
}

function vocabularyHTML(lesson) {
  if (!lesson.vocabulary.length) {
    return discoverHTML(lesson);
  }
  return `
    <div class="lesson-content-card">
      <h2>${escapeCourseHtmlV3(lesson.title)}</h2>
      ${lesson.description ? `<p class="lesson-lead">${escapeCourseHtmlV3(lesson.description)}</p>` : ''}
      <ul class="lesson-vocab-grid">
        ${lesson.vocabulary.map((item, index) => `
          <li class="lesson-vocab-item">
            <div class="lesson-vocab-term">
              <strong lang="${escapeCourseHtmlV3(state.catalog.targetLanguage)}">${escapeCourseHtmlV3(item.lemma)}</strong>
              <button type="button" class="icon-btn" data-act="speak-vocab" data-vocab-index="${index}"
                      aria-label="${escapeCourseHtmlV3(tr('lesson.listenToWord', 'Listen to {word}', { word: item.lemma }))}">
                <i class="fa-solid fa-volume-high" aria-hidden="true"></i>
              </button>
            </div>
            ${item.pronunciation ? `<span class="lesson-vocab-pronunciation">${escapeCourseHtmlV3(item.pronunciation)}</span>` : ''}
            ${item.definition || item.meaning ? `<span class="lesson-vocab-meaning" lang="${escapeCourseHtmlV3(state.catalog.targetLanguage)}">${escapeCourseHtmlV3(item.definition || item.meaning)}</span>` : ''}
            ${item.gloss ? `<span class="lesson-exercise-gloss" lang="${escapeCourseHtmlV3(state.catalog.nativeLanguage)}">${escapeCourseHtmlV3(item.gloss)}</span>` : ''}
            ${item.example ? `
              <p lang="${escapeCourseHtmlV3(state.catalog.targetLanguage)}">${escapeCourseHtmlV3(item.example)}</p>
              ${item.exampleMeaning ? `<small>${escapeCourseHtmlV3(item.exampleMeaning)}</small>` : ''}` : ''}
            ${item.collocations?.length ? `<small>${escapeCourseHtmlV3(item.collocations.join(' · '))}</small>` : ''}
            ${item.variants?.length ? `<small>${escapeCourseHtmlV3(item.variants.join(' · '))}</small>` : ''}
            ${item.register ? `<small>${escapeCourseHtmlV3(item.register)}</small>` : ''}
          </li>`).join('')}
      </ul>
    </div>`;
}

function readingHTML(lesson) {
  const reading = lesson.readings?.find((item) => item.id === state.params.assetId)
    || lesson.reading
    || lesson.readings?.[0];
  if (!reading?.text) return discoverHTML(lesson);
  return `
    <article class="lesson-content-card lesson-reading-card">
      <header>
        <span class="lesson-content-kicker"><i class="fa-solid fa-book-open-reader" aria-hidden="true"></i>
          ${escapeCourseHtmlV3(tr('learn.lessonKind.read', 'Read'))}</span>
        <h2>${escapeCourseHtmlV3(reading.title || lesson.title)}</h2>
        ${reading.introduction ? `<p>${escapeCourseHtmlV3(reading.introduction)}</p>` : ''}
      </header>
      <div class="lesson-reading-text" lang="${escapeCourseHtmlV3(state.catalog.targetLanguage)}"
           dir="auto">${escapeCourseHtmlV3(reading.text)}</div>
      ${reading.sourceLabel ? `<footer>${escapeCourseHtmlV3(reading.sourceLabel)}</footer>` : ''}
    </article>`;
}

function submittedExerciseAttemptCount(listening, lesson = state?.lesson, attempt = state?.attempt) {
  const exercises = Array.isArray(attempt?.exercises) ? attempt.exercises : [];
  const progress = Array.isArray(attempt?.exerciseProgress) ? attempt.exerciseProgress : [];
  const progressById = new Map(progress.map((item) => [String(item.id || ''), item]));
  const listeningId = String(listening?.id || '');
  let relevant = exercises.filter((exercise) => (
    listeningId && String(exercise?.assetRef || '') === listeningId
  ));
  if (!relevant.length && String(lesson?.kind || '').toLowerCase() === 'listen') {
    relevant = exercises;
  }
  return relevant.reduce((total, exercise) => {
    const evidence = progressById.get(String(exercise?.id || '')) || {};
    const attempts = Math.max(0, Number(evidence.attemptCount) || 0);
    return total + (attempts || (evidence.complete === true ? 1 : 0));
  }, 0);
}

function transcriptCanReveal(listening) {
  if (listening.transcriptReveal === 'always' || listening.transcriptReveal === 'immediate') {
    return true;
  }
  if (listening.learnerCanReveal === false) return false;
  const requiredAttempts = Math.max(1, Number(listening.revealAfterAttempts) || 1);
  return submittedExerciseAttemptCount(listening) >= requiredAttempts;
}

// "Words you'll hear" — the first few chapter terms this listening recycles,
// so learners preview the vocabulary before pressing play.
function listeningVocabChipsHTML(lesson, listening) {
  const refs = Array.isArray(listening?.vocabularyRefs) ? listening.vocabularyRefs : [];
  const pool = (lesson?.vocabulary?.length && lesson.vocabulary)
    || (state?.catalog?.chapters || []).find((chapter) => chapter?.topicId === lesson?.chapterId
      || chapter?.topicId === lesson?.topicId
      || chapter?.id === lesson?.chapterId)?.vocabulary
    || [];
  const entries = refs
    .map((ref) => pool.find((item) => item?.id === ref))
    .filter((item) => item?.lemma)
    .slice(0, 6);
  if (!entries.length) return '';
  const lang = state?.catalog?.targetLanguage || lesson?.language || '';
  return `
      <div class="lesson-listen-vocab">
        <span class="lesson-listen-vocab-label">${escapeCourseHtmlV3(tr('lesson.wordsToListenFor', 'Words you will hear'))}</span>
        <div class="lesson-listen-vocab-chips">
          ${entries.map((item) => `
            <span class="lesson-listen-vocab-chip"${lang ? ` lang="${escapeCourseHtmlV3(lang)}" dir="auto"` : ''}>
              <strong>${escapeCourseHtmlV3(item.lemma)}</strong>${(item.gloss || item.definition || item.meaning) ? `<small>${escapeCourseHtmlV3(item.gloss || item.definition || item.meaning)}</small>` : ''}
            </span>`).join('')}
        </div>
      </div>`;
}

function listeningHTML(lesson) {
  const listening = lesson.listenings?.find((item) => item.id === state.params.assetId)
    || lesson.listening
    || lesson.listenings?.[0];
  if (!listening?.audioText && !listening?.audioUrl) return discoverHTML(lesson);
  const canReveal = transcriptCanReveal(listening);
  const revealed = state.revealed.has(listening.id) && canReveal;
  const attemptsRemaining = Math.max(
    1,
    (Math.max(1, Number(listening.revealAfterAttempts) || 1))
      - submittedExerciseAttemptCount(listening),
  );
  return `
    <section class="lesson-content-card lesson-listening-card">
      <span class="lesson-content-kicker"><i class="fa-solid fa-headphones-simple" aria-hidden="true"></i>
        ${escapeCourseHtmlV3(tr('learn.lessonKind.listen', 'Listen'))}</span>
      <h2>${escapeCourseHtmlV3(listening.title || lesson.title)}</h2>
      ${listening.introduction ? `<p class="lesson-lead">${escapeCourseHtmlV3(listening.introduction)}</p>` : ''}
      <div class="lesson-listen-controls">
        <button type="button" class="btn ${state.completion ? 'btn-secondary' : 'btn-primary'} lesson-play-button" data-act="listen"
                data-listening-id="${escapeCourseHtmlV3(listening.id)}" ${state.busyAudio ? 'disabled' : ''}>
          <i class="fa-solid ${state.busyAudio ? 'fa-spinner fa-spin' : 'fa-play'}" aria-hidden="true"></i>
          <span>${escapeCourseHtmlV3(
            state.listened.has(listening.id) ? tr('lesson.listenAgain', 'Listen again') : tr('lesson.playAudio', 'Play audio'),
          )}</span>
        </button>
        <span>${listening.durationSec ? `${listening.durationSec} ${escapeCourseHtmlV3(tr('common.secondsShort', 'sec'))}` : ''}</span>
      </div>
      ${listeningVocabChipsHTML(lesson, listening)}
      ${listening.transcript ? `
        <button type="button" class="btn btn-secondary" data-act="transcript"
                data-listening-id="${escapeCourseHtmlV3(listening.id)}"
                ${canReveal ? '' : 'disabled aria-disabled="true"'}
                aria-expanded="${revealed}">
          <i class="fa-regular fa-closed-captioning" aria-hidden="true"></i>
          ${escapeCourseHtmlV3(revealed ? tr('lesson.hideTranscript', 'Hide transcript') : tr('lesson.showTranscript', 'Show transcript'))}
        </button>
        ${!canReveal ? `<p class="lesson-transcript-hint">${escapeCourseHtmlV3(
          tr('lesson.retryRemaining', '{count} attempt remaining', { count: attemptsRemaining }),
        )}</p>` : ''}
        <div class="lesson-transcript" ${revealed ? '' : 'hidden'} lang="${escapeCourseHtmlV3(state.catalog.targetLanguage)}"
             dir="auto">${escapeCourseHtmlV3(listening.transcript)}</div>` : ''}
    </section>`;
}

function productionHTML(lesson) {
  return `
    <section class="lesson-content-card lesson-production-card">
      <span class="lesson-content-kicker"><i class="fa-solid fa-comments" aria-hidden="true"></i>
        ${escapeCourseHtmlV3(tr('learn.lessonKind.produce', 'Produce'))}</span>
      <h2>${escapeCourseHtmlV3(lesson.title)}</h2>
      ${lesson.description ? `<p class="lesson-lead">${escapeCourseHtmlV3(lesson.description)}</p>` : ''}
      ${lesson.speakingPrompt || lesson.prompt ? `
        <div class="lesson-production-prompt">
          <i class="fa-solid fa-microphone-lines" aria-hidden="true"></i>
          <div>
            <strong>${escapeCourseHtmlV3(tr('lesson.speakingTask', 'Speaking task'))}</strong>
            <p>${escapeCourseHtmlV3(lesson.speakingPrompt || lesson.prompt)}</p>
          </div>
        </div>` : ''}
      ${lesson.writingPrompt ? `
        <div class="lesson-production-prompt">
          <i class="fa-solid fa-pen" aria-hidden="true"></i>
          <div>
            <strong>${escapeCourseHtmlV3(tr('lesson.writingTask', 'Writing task'))}</strong>
            <p>${escapeCourseHtmlV3(lesson.writingPrompt)}</p>
          </div>
        </div>` : ''}
      <div class="lesson-ai-handoffs">
        <button type="button" class="btn btn-secondary" data-act="chat">
          <i class="fa-solid fa-message" aria-hidden="true"></i>
          ${escapeCourseHtmlV3(tr('lesson.practiceInChat', 'Practice in Chat'))}
        </button>
        <button type="button" class="btn ${state.completion ? 'btn-secondary' : 'btn-primary'}" data-act="voice">
          <i class="fa-solid fa-microphone-lines" aria-hidden="true"></i>
          ${escapeCourseHtmlV3(tr('lesson.practiceWithVoice', 'Practice with Voice'))}
        </button>
      </div>
    </section>`;
}

function masteryHTML(lesson) {
  return `
    <section class="lesson-content-card lesson-mastery-card">
      <span class="lesson-content-kicker"><i class="fa-solid fa-award" aria-hidden="true"></i>
        ${escapeCourseHtmlV3(tr('learn.lessonKind.mastery', 'Master'))}</span>
      <h2>${escapeCourseHtmlV3(lesson.title)}</h2>
      <p class="lesson-lead">${escapeCourseHtmlV3(
        lesson.description || tr('lesson.masteryIntro', 'Show what you can do without hints. Your answers are checked securely.'),
      )}</p>
      ${state.chapter.canDo.length ? `
        <ul class="lesson-mastery-goals">
          ${state.chapter.canDo.map((goal) => `<li><i class="fa-solid fa-check" aria-hidden="true"></i>${escapeCourseHtmlV3(goal)}</li>`).join('')}
        </ul>` : ''}
    </section>`;
}

function lessonBodyHTML(lesson) {
  if (lesson.kind === 'vocabulary') return vocabularyHTML(lesson);
  if (lesson.kind === 'read') return readingHTML(lesson);
  if (lesson.kind === 'listen') return listeningHTML(lesson);
  if (lesson.kind === 'produce') return productionHTML(lesson);
  if (lesson.kind === 'mastery') return masteryHTML(lesson);
  return discoverHTML(lesson);
}

function publicExerciseProgress(attempt, exercise) {
  return attempt?.exerciseProgress?.find((item) => item.id === exercise.id) || {};
}

function activeExercise(attempt) {
  const exercises = Array.isArray(attempt?.exercises) ? attempt.exercises : [];
  return exercises.find((exercise) => !publicExerciseProgress(attempt, exercise).complete) || null;
}

function displayedExercise() {
  return state?.attempt?.exercises?.find((exercise) => exercise.id === state.feedbackExerciseId)
    || activeExercise(state?.attempt);
}

function exercisePromptId(exercise) {
  return `lesson-prompt-${encodeURIComponent(String(exercise.id || 'active'))}`;
}

// Drafts belong only to this mounted attempt. Never persist learner responses
// in storage or capture the previous lesson's DOM into a newly started attempt.
function captureExerciseDraft(root) {
  const form = root.querySelector('[data-form="lesson-check"]');
  if (!state?.attempt?.attemptId || form?.dataset.attemptId !== String(state.attempt.attemptId)) return;
  const values = [...form.querySelectorAll('input[name], textarea[name], select[name]')].map((control) => ({
    name: control.name,
    value: control.value,
    checked: control.checked === true,
  }));
  state.drafts.set(form.dataset.exerciseId, values);
}

function restoreExerciseDraft(root) {
  const form = root.querySelector('[data-form="lesson-check"]');
  const values = state.drafts.get(form?.dataset.exerciseId) || [];
  for (const control of form?.querySelectorAll('input[name], textarea[name], select[name]') || []) {
    const saved = values.find((item) => item.name === control.name
      && (control.type !== 'radio' || item.value === control.value));
    if (!saved) continue;
    if (control.type === 'radio' || control.type === 'checkbox') control.checked = saved.checked;
    else control.value = saved.value;
  }
}

function captureRenderFocus(root) {
  const active = document.activeElement;
  if (!root.contains(active)) return null;
  const descriptor = active.name
    ? { selector: `[name="${CSS.escape(active.name)}"]`, value: active.type === 'radio' ? active.value : null }
    : active.id
      ? { selector: `#${CSS.escape(active.id)}` }
      : active.dataset.act
        ? { selector: `[data-act="${CSS.escape(active.dataset.act)}"]`, index: active.dataset.index, vocabIndex: active.dataset.vocabIndex }
        : active.dataset.slot ? { selector: `[data-slot="${CSS.escape(active.dataset.slot)}"]` }
          : active.type === 'submit' ? { selector: '[data-form="lesson-check"] [type="submit"]' } : null;
  if (descriptor) {
    descriptor.start = active.selectionStart;
    descriptor.end = active.selectionEnd;
    descriptor.direction = active.selectionDirection;
  }
  return descriptor;
}

function restoreRenderFocus(root, descriptor) {
  if (!descriptor) return;
  const target = [...root.querySelectorAll(descriptor.selector)].find((element) => (
    (descriptor.value == null || element.value === descriptor.value)
    && (descriptor.index == null || element.dataset.index === descriptor.index)
    && (descriptor.vocabIndex == null || element.dataset.vocabIndex === descriptor.vocabIndex)
    && !element.disabled
  )) || root.querySelector('[data-form="lesson-check"] input:not(:disabled), [data-form="lesson-check"] textarea:not(:disabled), [data-form="lesson-check"] select:not(:disabled), [data-act="exercise-continue"], [data-act="complete"]')
    || root.querySelector('.lesson-exercise-prompt');
  target?.focus({ preventScroll: true });
  if (descriptor.start != null && target?.setSelectionRange) {
    try { target.setSelectionRange(descriptor.start, descriptor.end, descriptor.direction); } catch {}
  }
}

function exerciseStimulusHTML(exercise) {
  const availableHints = Array.isArray(exercise.hintSteps) ? exercise.hintSteps.slice(0, 2) : [];
  const revealedHintCount = Math.min(
    availableHints.length,
    Math.max(0, Number(state.hintRevealCounts.get(exercise.id)) || 0),
  );
  const revealedHints = availableHints.slice(0, revealedHintCount);
  const hintListId = `lesson-hints-${String(exercise.id || 'active').replace(/[^a-zA-Z0-9_-]/g, '-')}`;
  return `
    ${exercise.audioAvailable ? `
      <button type="button" class="btn btn-secondary lesson-play-button" data-act="exercise-audio"
              ${state.exerciseAudioBusy ? 'disabled' : ''}>
        <i class="fa-solid ${state.exerciseAudioBusy ? 'fa-spinner fa-spin' : 'fa-headphones-simple'}" aria-hidden="true"></i>
        ${escapeCourseHtmlV3(
          state.exerciseAudioPlayed
            ? tr('lesson.listenAgain', 'Listen again')
            : tr('lesson.playAudio', 'Play audio'),
        )}
      </button>` : ''}
    ${exercise.sourceText ? `
      <div class="lesson-production-prompt" dir="auto">
        <i class="fa-solid fa-language" aria-hidden="true"></i>
        <p>${escapeCourseHtmlV3(exercise.sourceText)}</p>
      </div>` : ''}
    ${exercise.blankText ? `
      <div class="lesson-production-prompt" dir="auto">
        <i class="fa-solid fa-pen-to-square" aria-hidden="true"></i>
        <p>${escapeCourseHtmlV3(exercise.blankText)}</p>
      </div>` : ''}
    ${availableHints.length ? `
      <div class="lesson-exercise-hints">
        ${revealedHints.length ? `<ol id="${escapeCourseHtmlV3(hintListId)}">
          ${revealedHints.map((hint) => `<li>${escapeCourseHtmlV3(hint)}</li>`).join('')}
        </ol>` : ''}
        ${revealedHintCount < availableHints.length ? `<button type="button" class="btn btn-secondary"
          data-act="exercise-hint" aria-controls="${escapeCourseHtmlV3(hintListId)}">
          <i class="fa-regular fa-lightbulb" aria-hidden="true"></i>
          ${escapeCourseHtmlV3(
            revealedHintCount === 0
              ? tr('lesson.reviewContent', 'Show a strategic hint')
              : tr('common.next', 'Show the partial cue'),
          )}
        </button>` : ''}
      </div>` : ''}`;
}

function isVoiceExercise(exercise = {}) {
  return [
    'speak',
    'speaking',
    'audio_recording',
    'voice_recording',
    'roleplay',
    'text_or_speech',
    'pronunciation',
    'record',
  ].includes(String(exercise.responseType || exercise.type || '').toLowerCase());
}

function attrValue(value) {
  return String(value ?? '').replace(/&/g, '&amp;').replace(/"/g, '&quot;')
    .replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

// Interactive boards keep their state in hidden form controls so draft
// capture, answer serialization, and grading contracts stay unchanged.
function pairTilesHTML(exercise) {
  const rightPool = exercise.pairOptions || [];
  const statusLabel = tr('lesson.pairStatus', 'Tap an expression, then tap its match.');
  return `
    <div class="lesson-pair-board" data-board="pairs">
      <p class="lesson-board-hint" role="status" data-pair-status>${escapeCourseHtmlV3(statusLabel)}</p>
      <div class="lesson-pair-lefts" role="group"
           aria-label="${escapeCourseHtmlV3(tr('lesson.pairPrompts', 'Expressions to match'))}">
        ${(exercise.pairs || []).map((pair) => `
          <div class="lesson-pair-row">
            <button type="button" class="lesson-tile lesson-pair-left" data-pair-left="${attrValue(pair.id)}"
                    aria-pressed="false">
              <span lang="${escapeCourseHtmlV3(state.catalog.targetLanguage)}">${escapeCourseHtmlV3(pair.left)}</span>
              <span class="lesson-pair-match" data-pair-match="${attrValue(pair.id)}"></span>
            </button>
            <input type="hidden" name="pair:${attrValue(pair.id)}" value="">
          </div>`).join('')}
      </div>
      <div class="lesson-pair-rights" role="group"
           aria-label="${escapeCourseHtmlV3(tr('lesson.pairOptions', 'Possible matches'))}">
        ${rightPool.map((option) => `
          <button type="button" class="lesson-tile lesson-pair-right" data-pair-right="${attrValue(option)}"
                  aria-pressed="false">${escapeCourseHtmlV3(option)}</button>`).join('')}
      </div>
    </div>`;
}

function orderBoardHTML({ tiles, slotCount, hiddenName, slotLabel }) {
  const pool = [...tiles];
  return `
    <div class="lesson-order-board" data-board="order">
      <ol class="lesson-order-slots" role="list"
          aria-label="${escapeCourseHtmlV3(tr('lesson.orderSlots', 'Your answer in order'))}">
        ${Array.from({ length: slotCount }, (_, index) => `
          <li class="lesson-order-slot" role="listitem">
            <span class="lesson-order-index" aria-hidden="true">${index + 1}</span>
            <button type="button" class="lesson-tile lesson-order-slot-btn" data-slot-btn="${index}"
                    aria-label="${escapeCourseHtmlV3(`${slotLabel} ${index + 1}`)}"></button>
            <input type="hidden" name="${hiddenName}" value="">
          </li>`).join('')}
      </ol>
      <div class="lesson-order-bank" role="group"
           aria-label="${escapeCourseHtmlV3(tr('lesson.orderBank', 'Tap the tiles in order'))}">
        ${pool.map((tile) => `
          <button type="button" class="lesson-tile lesson-order-tile" data-order-tile="${attrValue(tile)}"
                  aria-pressed="false">${escapeCourseHtmlV3(tile)}</button>`).join('')}
      </div>
    </div>`;
}

function sortingBoardHTML(exercise) {
  const items = exercise.sortItems || [];
  const groups = exercise.sortGroups || [];
  return `
    <div class="lesson-sort-board" data-board="sorting">
      <p class="lesson-board-hint" role="status" data-sort-status>${escapeCourseHtmlV3(
    tr('lesson.sortHint', 'Choose a group, then tap each expression that belongs in it.'),
  )}</p>
      <div class="lesson-sort-pool" role="group"
           aria-label="${escapeCourseHtmlV3(tr('lesson.sortItems', 'Expressions to sort'))}">
        ${items.map((text) => `
          <button type="button" class="lesson-tile lesson-sort-tile" data-sort-tile="${attrValue(text)}"
                  aria-pressed="false">${escapeCourseHtmlV3(text)}</button>`).join('')}
      </div>
      <div class="lesson-sort-groups">
        ${groups.map((group, index) => `
          <fieldset class="lesson-sort-group" data-sort-group="${attrValue(group.id)}">
            <button type="button" class="lesson-sort-group-btn" data-sort-group-btn="${attrValue(group.id)}"
                    aria-pressed="${index === 0 ? 'true' : 'false'}">
              ${escapeCourseHtmlV3(group.label)}
            </button>
            <div class="lesson-sort-group-items" data-sort-group-items="${attrValue(group.id)}"></div>
          </fieldset>`).join('')}
      </div>
      ${items.map(() => '<input type="hidden" name="sort" value="">').join('')}
    </div>`;
}

function syncBoards(root) {
  const form = root.querySelector('[data-form="lesson-check"]');
  if (!form) return;
  if (form.querySelector('[data-board="pairs"]')) {
    const status = [];
    form.querySelectorAll('input[name^="pair:"]').forEach((input) => {
      const id = input.name.slice(5);
      const match = form.querySelector(`[data-pair-match="${CSS.escape(id)}"]`);
      const leftButton = form.querySelector(`[data-pair-left="${CSS.escape(id)}"]`);
      if (match) match.textContent = input.value ? `→ ${input.value}` : '';
      if (leftButton) leftButton.setAttribute('aria-pressed', input.value ? 'true' : 'false');
      if (input.value) status.push(input.value);
    });
    form.querySelectorAll('[data-pair-right]').forEach((tile) => {
      const used = status.includes(tile.dataset.pairRight);
      tile.setAttribute('aria-pressed', used ? 'true' : 'false');
      tile.disabled = used && tile.getAttribute('aria-pressed') === 'true' ? false : false;
    });
  }
  if (form.querySelector('[data-board="order"]')) {
    const slots = [...form.querySelectorAll('[data-slot-btn]')];
    slots.forEach((slot) => {
      const input = slot.parentElement.querySelector('input[type="hidden"]');
      slot.textContent = input.value || '';
      slot.setAttribute('aria-pressed', input.value ? 'true' : 'false');
    });
    const used = slots.map((slot) => slot.textContent).filter(Boolean);
    form.querySelectorAll('[data-order-tile]').forEach((tile) => {
      tile.setAttribute('aria-pressed', used.includes(tile.dataset.orderTile) ? 'true' : 'false');
    });
  }
  if (form.querySelector('[data-board="sorting"]')) {
    const assignments = form.querySelectorAll('input[name="sort"]');
    const byGroup = {};
    assignments.forEach((input) => {
      const [group, text] = String(input.value || '').split('::');
      if (group && text) {
        (byGroup[group] ||= []).push(text);
      }
    });
    form.querySelectorAll('[data-sort-tile]').forEach((tile) => {
      const assigned = Object.values(byGroup).flat().includes(tile.dataset.sortTile);
      tile.setAttribute('aria-pressed', assigned ? 'true' : 'false');
    });
    Object.entries(byGroup).forEach(([group, texts]) => {
      const host = form.querySelector(`[data-sort-group-items="${CSS.escape(group)}"]`);
      if (host) {
        host.innerHTML = texts.map((text) => `<span class="lesson-sort-placed">${escapeCourseHtmlV3(text)}</span>`).join('');
      }
    });
  }
}

function exerciseInputHTML(exercise) {
  const type = String(exercise.type || '').toLowerCase();
  if (isVoiceExercise(exercise)) {
    return `
      <div class="lesson-open-response lesson-voice-response">
        <button type="button" class="btn btn-primary" data-act="exercise-voice">
          <i class="fa-solid fa-microphone-lines" aria-hidden="true"></i>
          ${escapeCourseHtmlV3(tr('lesson.practiceWithVoice', 'Answer with Voice'))}
        </button>
      </div>`;
  }
  if (exercise.pairs?.length && exercise.pairOptions?.length) {
    return pairTilesHTML(exercise);
  }
  if (exercise.sortGroups?.length && exercise.sortItems?.length) {
    return sortingBoardHTML(exercise);
  }
  if (type === 'word_bank' && exercise.bankWords?.length) {
    return orderBoardHTML({
      tiles: exercise.bankWords,
      slotCount: exercise.bankWords.filter((word) => String(word || '').trim()).length,
      hiddenName: 'answer',
      slotLabel: tr('lesson.orderSlots', 'Position'),
    });
  }
  if (exercise.orderItems?.length) {
    return orderBoardHTML({
      tiles: exercise.orderItems,
      slotCount: exercise.orderItems.length,
      hiddenName: 'order',
      slotLabel: tr('common.next', 'Position'),
    });
  }
  if (exercise.options?.length) {
    const chipMode = type === 'listen_then_tap';
    const multiMode = type === 'multi_choice';
    return `
      <fieldset class="lesson-answer-options${chipMode ? ' lesson-chip-options' : ''}">
        <legend class="sr-only">${escapeCourseHtmlV3(exercise.prompt)}</legend>
        ${exercise.options.map((option) => `
          <label class="lesson-answer-option${chipMode ? ' is-chip' : ''}">
            <input type="${multiMode ? 'checkbox' : 'radio'}" name="answer" value="${attrValue(option)}"
                   ${multiMode ? '' : 'required'}>
            <span>${escapeCourseHtmlV3(option)}</span>
          </label>`).join('')}
      </fieldset>`;
  }
  const longAnswer = ['speak', 'roleplay', 'writing', 'long_text', 'open_text', 'text_or_speech']
    .includes(String(exercise.responseType || exercise.type || '').toLowerCase());
  return longAnswer
    ? `<div class="lesson-open-response">
        <textarea name="answer" rows="4" maxlength="1200" required aria-labelledby="${escapeCourseHtmlV3(exercisePromptId(exercise))}"
          autocomplete="off" placeholder="${escapeCourseHtmlV3(tr('lesson.yourAnswer', 'Your answer'))}"></textarea>
      </div>`
    : `<input type="text" name="answer" maxlength="500" required autocomplete="off" aria-labelledby="${escapeCourseHtmlV3(exercisePromptId(exercise))}"
          placeholder="${escapeCourseHtmlV3(tr('lesson.yourAnswer', 'Your answer'))}">`;
}

function serializedExerciseAnswer(form, exercise) {
  const formData = new FormData(form);
  if (exercise.pairs?.length) {
    const pairs = Object.fromEntries(exercise.pairs.map((pair) => [
      pair.id,
      clean(formData.get(`pair:${pair.id}`)),
    ]));
    return Object.values(pairs).every(Boolean) ? JSON.stringify(pairs) : '';
  }
  if (exercise.sortGroups?.length && exercise.sortItems?.length) {
    const entries = formData.getAll('sort')
      .map((value) => String(value || '').split('::'))
      .filter((parts) => parts.length === 2 && parts[0] && parts[1]);
    if (entries.length !== exercise.sortItems.length) return '';
    const grouped = {};
    for (const [group, text] of entries) {
      (grouped[group] ||= []).push(text);
    }
    return JSON.stringify(grouped);
  }
  if (exercise.type === 'word_bank' && exercise.bankWords?.length) {
    const values = formData.getAll('answer').map((value) => clean(value)).filter(Boolean);
    return values.length === exercise.bankWords.length ? JSON.stringify(values) : '';
  }
  if (exercise.orderItems?.length) {
    const ordered = exercise.orderItems.map((_, index) => clean(formData.get(`order:${index}`)));
    return ordered.every(Boolean) ? JSON.stringify(ordered) : '';
  }
  const all = formData.getAll('answer').map((value) => clean(value)).filter(Boolean);
  return all.length > 1 ? JSON.stringify(all) : clean(all[0]);
}

function localizedGradeMessage(feedback) {
  if (!feedback || typeof feedback !== 'object') return '';
  const structured = feedback.feedback && typeof feedback.feedback === 'object'
    ? feedback.feedback
    : {};
  const keyedMessages = [
    ['feedbackKey', 'feedbackVars'],
    ['nextStepKey', 'nextStepVars'],
  ].map(([keyField, varsField]) => {
    const structuredKey = keyField === 'feedbackKey' ? structured.messageKey : structured.nextStepKey;
    const structuredVars = varsField === 'feedbackVars' ? structured.messageVars : structured.nextStepVars;
    const key = clean(feedback[keyField] || structuredKey);
    return key ? tr(key, '', feedback[varsField] || structuredVars || {}) : '';
  }).filter(Boolean);
  const declaredLanguage = clean(
    feedback.feedbackLanguage || structured.language || feedback.language,
  ).toLowerCase();
  const trustedRawCopy = feedback.learnerLocaleSafe === true
    || structured.learnerLocaleSafe === true
    || [state.catalog.nativeLanguage, state.catalog.targetLanguage]
      .map((value) => clean(value).toLowerCase())
      .includes(declaredLanguage);
  const rawMessages = trustedRawCopy
    ? [
        structured.summary,
        structured.strengths,
        structured.correction,
        structured.postAttemptModel,
        structured.nextStep,
        structured.message,
        feedback.nextStep,
      ].map((value) => clean(value)).filter(Boolean)
    : [];
  return [...new Set([...keyedMessages, ...rawMessages])].join(' ');
}

// After-lesson practice rail: chapter-contextual arcade games that now award
// durable XP from course-provenance content.
const CHAPTER_PRACTICE_GAMES = [
  { mode: 'dictation-dash', icon: 'fa-keyboard', fallback: 'Dictation dash' },
  { mode: 'cloze-rush', icon: 'fa-puzzle-piece', fallback: 'Cloze rush' },
  { mode: 'echo-rush', icon: 'fa-volume-high', fallback: 'Echo rush' },
  { mode: 'roleplay-replies', icon: 'fa-comments', fallback: 'Roleplay replies' },
];

function practiceRailHTML() {
  const chapterTitle = state.chapter?.title || '';
  return `
    <section class="lesson-practice-rail" aria-label="${escapeCourseHtmlV3(
    tr('lesson.practiceRail', 'Keep practising this chapter'),
  )}">
      <h4>${escapeCourseHtmlV3(tr('lesson.practiceRail', 'Keep practising this chapter'))}</h4>
      <div class="lesson-practice-rail-games">
        ${CHAPTER_PRACTICE_GAMES.map((game) => `
          <button type="button" class="lesson-practice-game" data-act="practice-game" data-mode="${escapeCourseHtmlV3(game.mode)}">
            <i class="fa-solid ${escapeCourseHtmlV3(game.icon)}" aria-hidden="true"></i>
            <span>${escapeCourseHtmlV3(tr(`lesson.practice.${game.mode}`, game.fallback))}</span>
            <small>${escapeCourseHtmlV3(chapterTitle)}</small>
          </button>`).join('')}
      </div>
    </section>`;
}

function assessmentHTML() {
  if (state.preview) {
    return `
      <aside class="lesson-preview-note">
        <i class="fa-regular fa-eye" aria-hidden="true"></i>
        <div>
          <strong>${escapeCourseHtmlV3(tr('lesson.previewMode', 'Preview mode'))}</strong>
          <p>${escapeCourseHtmlV3(tr(
            'lesson.previewDoesNotCount',
            'Explore freely. Preview activity does not unlock chapters or change mastery.',
          ))}</p>
        </div>
      </aside>`;
  }
  if (state.starting) {
    return `<section class="lesson-check-card">${skeletonHTML({ kind: 'block', count: 1, height: '120px' })}</section>`;
  }
  if (state.startError) {
    return `
      <section class="lesson-check-card lesson-check-error">
        <h3>${escapeCourseHtmlV3(tr('lesson.checkUnavailable', 'Lesson check unavailable'))}</h3>
        <p>${escapeCourseHtmlV3(state.startError)}</p>
        <button type="button" class="btn btn-secondary" data-act="retry-start">${escapeCourseHtmlV3(tr('common.retry', 'Retry'))}</button>
      </section>`;
  }
  if (state.completion) {
    const nextAction = state.nextAction;
    const needsRepair = state.completion.masteryEligible === false
      || state.completion.needsRepair === true;
    return `
      <section class="lesson-complete-card${needsRepair ? ' is-repair' : ''}" tabindex="-1" data-slot="completion">
        <i class="fa-solid ${needsRepair ? 'fa-screwdriver-wrench' : 'fa-circle-check'}" aria-hidden="true"></i>
        <div>
          <h3>${escapeCourseHtmlV3(tr('lesson.completeTitle', 'Lesson complete'))}</h3>
          <p>${escapeCourseHtmlV3(tr(
            needsRepair ? 'lesson.feedback.nextRetry' : 'lesson.completeBody',
            needsRepair
              ? 'Your lesson is saved and navigation is unlocked. Complete the focused repair before this counts toward mastery.'
              : 'Your verified result is saved. Keep going while the pattern is fresh.',
          ))}</p>
          ${!needsRepair && Number(state.completion?.progress?.xpDelta) > 0 ? `
          <p class="lesson-complete-xp">
            <i class="fa-solid fa-bolt" aria-hidden="true"></i>
            <strong>+${Number(state.completion.progress.xpDelta)}</strong>
            <span>${escapeCourseHtmlV3(tr('lesson.xpEarned', 'XP'))}</span>
          </p>` : ''}
          ${state.reviewSignal?.due > 0 ? `
          <p class="lesson-complete-reviews">
            <i class="fa-solid fa-rotate" aria-hidden="true"></i>
            <span>${escapeCourseHtmlV3(tr('lesson.reviewsDue', '{count} vocabulary reviews are due', {
              count: state.reviewSignal.due,
            }))}${state.reviewSignal.intervalDays > 0 ? ` ${escapeCourseHtmlV3(tr('lesson.reviewInterval', '· next scheduled {days}d out', {
              days: state.reviewSignal.intervalDays,
            }))}` : ''}</span>
          </p>` : ''}
          <div class="lesson-complete-actions">
            ${needsRepair && state.completion.repairActivity?.href ? `
              <button type="button" class="btn btn-secondary" data-act="repair">
                <i class="fa-solid fa-arrows-rotate" aria-hidden="true"></i>
                ${escapeCourseHtmlV3(tr('practice.activities.grammarRepair.title', 'Start focused repair'))}
              </button>` : ''}
            ${state.nextActionLoading ? `
              <span class="lesson-next-loading" role="status">
                <i class="fa-solid fa-spinner fa-spin" aria-hidden="true"></i>
                ${escapeCourseHtmlV3(tr('lesson.findingNextStep', 'Finding your next step…'))}
              </span>` : `
              <button type="button" class="btn btn-primary" data-act="${nextAction ? 'next-action' : 'return-learn'}">
                <i class="fa-solid ${escapeCourseHtmlV3(nextAction?.icon || 'fa-book-open')}" aria-hidden="true"></i>
                ${escapeCourseHtmlV3(nextAction?.label || tr('lesson.returnToLearn', 'Return to Learn'))}
              </button>`}
          </div>
          ${needsRepair ? '' : practiceRailHTML()}
        </div>
      </section>`;
  }
  if (state.attempt?.replay && !state.attempt?.attemptId) {
    const needsRepair = state.attempt.masteryEligible === false || state.attempt.needsRepair === true;
    return `
      <section class="lesson-complete-card${needsRepair ? ' is-repair' : ''}">
        <i class="fa-solid ${needsRepair ? 'fa-screwdriver-wrench' : 'fa-circle-check'}" aria-hidden="true"></i>
        <div>
          <h3>${escapeCourseHtmlV3(tr('lesson.alreadyComplete', 'Already completed'))}</h3>
          <p>${escapeCourseHtmlV3(tr(
            needsRepair ? 'lesson.feedback.nextRetry' : 'lesson.reviewAnytime',
            needsRepair
              ? 'Navigation is unlocked, but focused repair is still recommended before mastery.'
              : 'Review this content any time without changing your saved score.',
          ))}</p>
          ${needsRepair && state.attempt.repairActivity?.href ? `
            <button type="button" class="btn btn-secondary" data-act="repair-attempt">
              ${escapeCourseHtmlV3(tr('practice.activities.grammarRepair.title', 'Start focused repair'))}
            </button>` : ''}
        </div>
      </section>`;
  }
  const exercise = displayedExercise();
  if (!exercise) {
    const hasExercises = state.attempt?.exercises?.length > 0;
    return hasExercises
      ? `
        <section class="lesson-check-card">
          <h3>${escapeCourseHtmlV3(tr('lesson.allChecksDone', 'All checks answered'))}</h3>
          <p>${escapeCourseHtmlV3(tr('lesson.finishToSave', 'Finish the lesson to save verified progress.'))}</p>
          <button type="button" class="btn btn-primary" data-act="complete" ${state.busy ? 'disabled' : ''}>
            ${escapeCourseHtmlV3(tr('lesson.finishLesson', 'Finish lesson'))}
          </button>
        </section>`
      : `
        <section class="lesson-check-card">
          <h3>${escapeCourseHtmlV3(tr('lesson.reviewContent', 'Review the lesson content'))}</h3>
          <p>${escapeCourseHtmlV3(tr('lesson.noCheck', 'No graded check is attached to this preview.'))}</p>
        </section>`;
  }
  const progress = publicExerciseProgress(state.attempt, exercise);
  const exerciseNumber = state.attempt.exercises.findIndex((item) => item.id === exercise.id) + 1;
  const feedbackMessage = localizedGradeMessage(state.feedback);
  const voiceOnly = isVoiceExercise(exercise);
  const teaching = beginnerTeaching({ level: state.catalog.level, language: state.catalog.targetLanguage,
    nativeLanguage: state.catalog.nativeLanguage, topicId: state.chapter.topicId, lessonKind: state.lesson.kind });
  return `
    <section class="lesson-check-card">
      <header>
        <div>
          <span class="lesson-content-kicker"><i class="fa-solid fa-shield-halved" aria-hidden="true"></i>
            ${escapeCourseHtmlV3(tr('lesson.verifiedCheck', 'Verified check'))}</span>
          <h3>${escapeCourseHtmlV3(tr('lesson.tryIt', 'Now try it yourself'))}</h3>
        </div>
        <span>${exerciseNumber}/${state.attempt.exercises.length}</span>
      </header>
      <form data-form="lesson-check" data-exercise-id="${escapeCourseHtmlV3(exercise.id)}" data-attempt-id="${escapeCourseHtmlV3(state.attempt.attemptId)}" aria-busy="${state.busy}">
        <p class="lesson-exercise-prompt" id="${escapeCourseHtmlV3(exercisePromptId(exercise))}" tabindex="-1">${escapeCourseHtmlV3(exercise.nativeInstruction || exercise.prompt)}</p>
        ${exercise.publicTargetText ? `${exercise.initiallyHideModel && teaching ? `<details class="lesson-model-reveal"><summary class="btn btn-ghost">${escapeCourseHtmlV3(teaching.helpCue)}</summary>` : ''}<p class="lesson-exercise-target" lang="${escapeCourseHtmlV3(state.catalog.targetLanguage)}">${escapeCourseHtmlV3(exercise.publicTargetText)}</p>${exercise.initiallyHideModel && teaching ? '</details>' : ''}` : ''}
        ${exercise.nativeTranslation ? `<p class="lesson-exercise-gloss">${escapeCourseHtmlV3(exercise.nativeTranslation)}</p>` : ''}
        ${exerciseStimulusHTML(exercise)}
        ${exerciseInputHTML(exercise)}
        ${voiceOnly || progress.complete ? '' : `<button type="submit" class="btn btn-primary" ${state.busy ? 'disabled' : ''}>
          ${state.busy ? escapeCourseHtmlV3(tr('lesson.checking', 'Checking…')) : escapeCourseHtmlV3(tr('lesson.checkAnswer', 'Check answer'))}
        </button>`}
      </form>
      <div class="lesson-feedback${state.feedback?.correctness ? ' is-correct' : state.feedback ? ' is-retry' : ''}"
           data-slot="feedback" aria-live="polite" ${state.feedback ? 'tabindex="-1"' : ''}>
        ${state.feedback ? `
          <strong>${escapeCourseHtmlV3(
            state.feedback.correctness ? tr('lesson.correct', 'Nice work') : tr('lesson.tryAgain', 'Keep going'),
          )}</strong>
          ${feedbackMessage ? `<p>${escapeCourseHtmlV3(feedbackMessage)}</p>` : ''}
          ${progress.retryRemaining ? `<small>${escapeCourseHtmlV3(
            tr('lesson.retryRemaining', '{count} retry remaining', { count: progress.retryRemaining }),
          )}</small>` : ''}
          ${state.feedback.repairActivity?.required ? `
            <small>${escapeCourseHtmlV3(tr(
              'lesson.feedback.nextRetry',
              'This check is settled for navigation. Focused repair is ready before mastery.',
            ))}</small>` : ''}` : ''}
      </div>
      ${progress.complete ? `<button type="button" class="btn btn-primary" data-act="exercise-continue">${escapeCourseHtmlV3(tr('common.next', 'Continue'))}</button>` : ''}
    </section>`;
}

function footerHTML() {
  const lessons = state.chapter.lessons;
  const index = lessons.findIndex((lesson) => lesson.contentId === state.lesson.contentId);
  const previous = index > 0 ? lessons[index - 1] : null;
  const next = index >= 0 && index < lessons.length - 1 ? lessons[index + 1] : null;
  return `
    <footer class="lesson-v3-footer">
      <button type="button" class="btn btn-secondary" data-act="previous" ${!previous ? 'disabled' : ''}>
        <i class="fa-solid fa-arrow-left" aria-hidden="true"></i>
        ${escapeCourseHtmlV3(tr('lesson.previous', 'Previous'))}
      </button>
      <span>${index + 1} / ${lessons.length}</span>
      <button type="button" class="btn ${state.completion ? 'btn-secondary' : 'btn-primary'}" data-act="${next ? 'next' : state.completion ? 'return-learn' : 'next'}"
              ${(!next && !state.completion) || (next?.locked && !state.preview) ? 'disabled' : ''}>
        ${escapeCourseHtmlV3(next
          ? tr('lesson.next', 'Next')
          : state.completion
            ? tr('lesson.returnToLearn', 'Return to Learn')
            : tr('lesson.chapterDone', 'Chapter complete'))}
        <i class="fa-solid fa-arrow-right" aria-hidden="true"></i>
      </button>
    </footer>`;
}

function renderStage(root, { focus = false } = {}) {
  captureExerciseDraft(root);
  const previousFocus = focus ? null : captureRenderFocus(root);
  renderHeader(root);
  renderSteps(root);
  const stage = root.querySelector('[data-slot="stage"]');
  const canDos = state.lesson.canDo.length ? state.lesson.canDo : state.chapter.canDo;
  stage.innerHTML = `
    ${canDos.length ? `
      <aside class="lesson-can-do-banner">
        <i class="fa-solid fa-bullseye" aria-hidden="true"></i>
        <div>
          <span>${escapeCourseHtmlV3(tr('lesson.goal', 'Lesson goal'))}</span>
          <strong>${escapeCourseHtmlV3(canDos[0])}</strong>
        </div>
      </aside>` : ''}
    ${state.lesson.nativeInstruction ? `
      <aside class="lesson-preview-note lesson-native-support" lang="${escapeCourseHtmlV3(state.catalog.nativeLanguage)}">
        <i class="fa-solid fa-language" aria-hidden="true"></i>
        <div>
          ${state.chapter.nativeTitle ? `<strong>${escapeCourseHtmlV3(state.chapter.nativeTitle)}</strong>` : ''}
          <p>${escapeCourseHtmlV3(state.lesson.nativeInstruction)}</p>
        </div>
      </aside>` : ''}
    ${successCriteriaHTML(state.lesson)}
    ${instructionGuidanceHTML(state.lesson)}
    ${lessonBodyHTML(state.lesson)}
    ${assessmentHTML()}
    ${footerHTML()}`;
  restoreExerciseDraft(root);
  syncBoards(root);
  if (state.busy || publicExerciseProgress(state.attempt, displayedExercise() || {}).complete) {
    stage.querySelectorAll('[data-form="lesson-check"] input, [data-form="lesson-check"] textarea, [data-form="lesson-check"] select').forEach((control) => { control.disabled = true; });
  }
  if (focus) {
    const heading = stage.querySelector('h2');
    if (heading) {
      heading.tabIndex = -1;
      heading.focus({ preventScroll: true });
    }
  } else {
    restoreRenderFocus(root, previousFocus);
  }
}

function startBody() {
  const context = contextForLesson();
  return {
    language: state.catalog.targetLanguage,
    targetLanguage: state.catalog.targetLanguage,
    nativeLanguage: state.catalog.nativeLanguage,
    level: state.catalog.level,
    lessonId: state.lesson.lessonId,
    contentId: state.lesson.contentId,
    contentVersion: state.lesson.contentVersion || state.catalog.contentVersion,
    chapterId: state.chapter.chapterId,
    topicId: state.chapter.topicId,
    courseContext: context,
  };
}

async function startLesson(root, seq) {
  const startSeq = ++state.attemptStartSeq;
  state.startError = '';
  state.feedback = null;
  state.feedbackExerciseId = null;
  state.drafts.clear();
  state.hintRevealCounts.clear();
  state.attempt = null;
  state.completion = null;
  state.exerciseAudioPlayed = false;
  if (state.preview || state.lesson.locked) {
    state.attempt = null;
    state.starting = false;
    renderStage(root);
    return;
  }
  state.starting = true;
  const requestedLessonId = state.lesson.lessonId;
  renderStage(root);
  try {
    const attempt = await api('/api/lessons?action=start', {
      method: 'POST',
      body: startBody(),
      signal: _mountAbort.signal,
    });
    if (isStale(root, seq) || state.attemptStartSeq !== startSeq || state.lesson.lessonId !== requestedLessonId) return;
    state.attempt = attempt;
    state.starting = false;
    renderStage(root);
  } catch (error) {
    if (error?.name === 'AbortError' || isStale(root, seq) || state.attemptStartSeq !== startSeq || state.lesson.lessonId !== requestedLessonId) return;
    state.starting = false;
    state.startError = error?.status === 409
      ? tr('lesson.lockedBody', 'Complete the previous chapter requirement before starting this lesson.')
      : tr('lesson.startFailed', 'We could not start the verified lesson check. Try again.');
    renderStage(root);
  }
}

async function selectLesson(root, index, { focus = true } = {}) {
  const lesson = state.chapter.lessons[index];
  if (!lesson || (lesson.locked && !state.preview) || lesson.contentId === state.lesson.contentId) return;
  state.audioHandle?.stop?.();
  state.audioHandle = null;
  state.lesson = lesson;
  state.saved = lesson.saved === true;
  state.params.assetId = '';
  state.attempt = null;
  state.drafts.clear();
  state.feedbackExerciseId = null;
  state.busy = false;
  state.busyAudio = false;
  state.exerciseAudioBusy = false;
  state.nextAction = null;
  state.nextActionLoading = false;
  state.feedback = null;
  state.completion = null;
  state.startedAt = Date.now();
  const context = contextForLesson(lesson);
  history.replaceState(null, '', `#lesson?${new URLSearchParams(
    courseContextParamsV3(context, state.preview ? { preview: 'true' } : {}),
  ).toString()}`);
  renderStage(root, { focus });
  updateLibraryState(root, 'open', { quiet: true }).catch(() => {});
  await startLesson(root, _loadSeq);
}

async function playText(root, {
  text,
  audioUrl = '',
  personaId = '',
  listeningId = '',
} = {}) {
  const spoken = clean(text);
  const reviewedAudioUrl = clean(audioUrl);
  if ((!spoken && !reviewedAudioUrl) || state.busyAudio) return;
  const viewState = state;
  const lesson = state.lesson;
  const current = () => state === viewState && state.lesson === lesson && root.isConnected && !_mountAbort?.signal.aborted;
  state.busyAudio = true;
  state.audioHandle?.stop?.();
  try {
    const response = reviewedAudioUrl
      ? await fetch(reviewedAudioUrl, {
        method: 'GET',
        headers: { Accept: 'audio/mpeg,audio/*;q=0.9' },
        credentials: new URL(reviewedAudioUrl, location.origin).origin === location.origin
          ? 'same-origin'
          : 'omit',
        signal: _mountAbort.signal,
      })
      : await apiBinary('/api/tts', {
        text: spoken,
        language: state.catalog.targetLanguage,
        ...(personaId ? { personaId } : {}),
        ...(state.catalog.dialect ? { dialect: state.catalog.dialect } : {}),
      }, { signal: _mountAbort.signal });
    if (!response.ok) throw new Error(`audio_request_failed:${response.status}`);
    if (!current()) return;
    const handle = await playAudioStream(response, {
      onEnd: () => {
        if (current()) {
          if (listeningId) {
            state.listened.add(listeningId);
          }
          state.busyAudio = false;
          state.audioHandle = null;
          if (root?.isConnected) renderStage(root);
        }
      },
      onError: () => {
        if (current()) {
          state.busyAudio = false;
          state.audioHandle = null;
          if (root?.isConnected) renderStage(root);
        }
      },
    });
    if (!current()) { handle?.stop?.(); return; }
    state.audioHandle = handle;
    renderStage(root);
  } catch (error) {
    if (!current()) return;
    if (error?.name !== 'AbortError') showToast(tr('lesson.audioFailed', 'Audio is unavailable right now.'), 'error');
    if (state) state.busyAudio = false;
  }
}

async function playExerciseAudio(root) {
  const exercise = displayedExercise();
  if (!exercise?.audioAvailable || !state.attempt?.attemptId || state.exerciseAudioBusy) return;
  const viewState = state;
  const attempt = state.attempt;
  const current = () => state === viewState && state.attempt === attempt
    && displayedExercise()?.id === exercise.id && root.isConnected && !_mountAbort?.signal.aborted;
  state.exerciseAudioBusy = true;
  state.audioHandle?.stop?.();
  renderStage(root);
  try {
    const reviewedAudioUrl = clean(exercise.audioUrl);
    const response = reviewedAudioUrl
      ? await fetch(reviewedAudioUrl, {
        method: 'GET',
        headers: { Accept: 'audio/mpeg,audio/*;q=0.9' },
        credentials: new URL(reviewedAudioUrl, location.origin).origin === location.origin
          ? 'same-origin'
          : 'omit',
        signal: _mountAbort.signal,
      })
      : await apiBinary('/api/practice-audio', {
        language: state.catalog.targetLanguage,
        attemptId: state.attempt.attemptId,
        itemId: exercise.id,
      }, { signal: _mountAbort.signal });
    if (!response.ok) throw new Error(`exercise_audio_request_failed:${response.status}`);
    if (!current()) return;
    const handle = await playAudioStream(response, {
      onEnd: () => {
        if (!current()) return;
        state.exerciseAudioBusy = false;
        state.exerciseAudioPlayed = true;
        state.audioHandle = null;
        if (root?.isConnected) renderStage(root);
      },
      onError: () => {
        if (!current()) return;
        state.exerciseAudioBusy = false;
        state.audioHandle = null;
        if (root?.isConnected) renderStage(root);
      },
    });
    if (!current()) { handle?.stop?.(); return; }
    state.audioHandle = handle;
    state.exerciseAudioPlayed = true;
    renderStage(root);
  } catch (error) {
    if (!current()) return;
    if (error?.name !== 'AbortError') {
      showToast(tr('lesson.audioFailed', 'Audio is unavailable right now.'), 'error');
    }
    if (state) state.exerciseAudioBusy = false;
    if (root?.isConnected) renderStage(root);
  }
}

function libraryMutationBody(action) {
  return {
    action,
    language: state.catalog.targetLanguage,
    targetLanguage: state.catalog.targetLanguage,
    nativeLanguage: state.catalog.nativeLanguage,
    level: state.catalog.level,
    lessonId: state.lesson.lessonId,
    contentId: state.lesson.contentId,
    contentVersion: state.lesson.contentVersion || state.catalog.contentVersion,
  };
}

async function updateLibraryState(root, action, { quiet = false } = {}) {
  if (!state?.catalog || !state?.lesson || state.saving) return null;
  const capturedLessonId = state.lesson.contentId;
  if (action !== 'open') {
    state.saving = true;
    renderHeader(root);
  }
  try {
    const result = await api(`/api/course-catalog?action=${encodeURIComponent(action)}`, {
      method: 'POST',
      body: libraryMutationBody(action),
      signal: _mountAbort.signal,
      quietErrors: quiet,
    });
    if (!state || state.lesson.contentId !== capturedLessonId) return result;
    if (typeof result?.libraryState?.saved === 'boolean') {
      state.saved = result.libraryState.saved;
      state.lesson.saved = result.libraryState.saved;
    }
    if (!quiet && action !== 'open') {
      showToast(
        state.saved
          ? tr('learn.library.saved', 'Saved to your library.')
          : tr('common.done', 'Removed from saved.'),
        'success',
      );
    }
    return result;
  } catch (error) {
    if (!quiet && error?.name !== 'AbortError') {
      showToast(tr('lesson.completeFailed', 'Could not update your library. Try again.'), 'error');
    }
    return null;
  } finally {
    if (state && state.lesson.contentId === capturedLessonId && action !== 'open') {
      state.saving = false;
      renderHeader(root);
    }
  }
}

async function submitAnswer(root, form) {
  const exercise = displayedExercise();
  if (!exercise || state.busy || publicExerciseProgress(state.attempt, exercise).complete) return;
  const viewState = state;
  const attempt = state.attempt;
  const current = () => state === viewState && state.attempt === attempt && root.isConnected && !_mountAbort?.signal.aborted;
  const responseFocus = captureRenderFocus(root);
  const answer = serializedExerciseAnswer(form, exercise);
  if (!answer) {
    showToast(tr('lesson.answerRequired', 'Add your answer first.'), 'error');
    return;
  }
  state.busy = true;
  state.feedback = null;
  renderStage(root);
  try {
    const result = await api('/api/lessons?action=grade', {
      method: 'POST',
      body: {
        ...startBody(),
        attemptId: state.attempt.attemptId,
        requestId: randomRequestId(),
        exerciseId: exercise.id,
        answer,
      },
      signal: _mountAbort.signal,
    });
    if (!current()) return;
    const progress = state.attempt.exerciseProgress || [];
    const index = progress.findIndex((item) => item.id === exercise.id);
    const nextProgress = {
      id: exercise.id,
      attemptCount: result.exerciseProgress?.attemptCount || (progress[index]?.attemptCount || 0) + 1,
      complete: result.exerciseProgress?.complete === true,
      correctness: result.correctness === true,
      retryRemaining: result.retry?.remaining || 0,
      masteryEligible: result.exerciseProgress?.masteryEligible === true,
      settledWithoutMastery: result.exerciseProgress?.settledWithoutMastery === true,
    };
    if (index >= 0) progress[index] = { ...progress[index], ...nextProgress };
    else progress.push(nextProgress);
    state.attempt.exerciseProgress = progress;
    state.feedback = result;
    state.feedbackExerciseId = exercise.id;
    state.attempt.masteryEligible = result.masteryEligible === true
      && state.attempt.exerciseProgress.every((item) => item.masteryEligible === true);
    state.attempt.needsRepair = state.attempt.exerciseProgress.some(
      (item) => item.settledWithoutMastery === true,
    );
    state.busy = false;
    renderStage(root);
    root.querySelector('[data-slot="feedback"]')?.focus?.({ preventScroll: true });
  } catch (error) {
    if (error?.name === 'AbortError' || !current()) return;
    state.busy = false;
    showToast(
      error?.body?.error === 'lesson_retry_exhausted'
        ? tr('lesson.retryExhausted', 'That check is settled. Continue to the next one.')
        : tr('lesson.gradeFailed', 'Your answer could not be checked. Try again.'),
      'error',
    );
    renderStage(root);
    restoreRenderFocus(root, responseFocus);
  }
}

async function completeLesson(root) {
  if (state.busy || !state.attempt?.attemptId || activeExercise(state.attempt) || state.feedbackExerciseId) return;
  const viewState = state;
  const attempt = state.attempt;
  const current = () => state === viewState && state.attempt === attempt && root.isConnected && !_mountAbort?.signal.aborted;
  state.busy = true;
  renderStage(root);
  try {
    const result = await api('/api/lessons?action=complete', {
      method: 'POST',
      body: {
        ...startBody(),
        attemptId: state.attempt.attemptId,
        durationSec: Math.max(1, Math.round((Date.now() - state.startedAt) / 1000)),
      },
      signal: _mountAbort.signal,
    });
    if (!current()) return;
    state.busy = false;
    state.completion = result;
    state.nextAction = null;
    state.nextActionLoading = true;
    state.reviewSignal = null;
    state.lesson.completed = true;
    state.lesson.state = 'completed';
    state.lesson.masteryEligible = result.masteryEligible === true;
    state.lesson.needsRepair = result.needsRepair === true;
    renderStage(root);
    requestAnimationFrame(() => root.querySelector('[data-slot="completion"]')?.focus({ preventScroll: true }));
    // One bounded fetch surfaces the SRS state on the completion card: the
    // exact due count plus the next card's schedule. Failure stays silent —
    // the card works without it.
    api(`/api/vocab?${new URLSearchParams({
      status: 'due',
      limit: '1',
      language: state.catalog.targetLanguage,
    }).toString()}`, {
      method: 'GET',
      signal: _mountAbort.signal,
    }).then((reviewResponse) => {
      if (!current() || state.completion !== result) return;
      state.reviewSignal = {
        due: Math.max(0, Number(reviewResponse?.due) || 0),
        intervalDays: Math.max(0, Math.round(Number(reviewResponse?.items?.[0]?.interval) || 0)),
      };
      renderStage(root);
    }).catch(() => {});
    try {
      const response = await api(`/api/next-action?${new URLSearchParams({
        language: state.catalog.targetLanguage,
        nativeLanguage: state.catalog.nativeLanguage,
        level: state.catalog.level,
      }).toString()}`, {
        method: 'GET',
        signal: _mountAbort.signal,
      });
      if (!current()) return;
      state.nextAction = localizedNextAction(response);
    } catch (error) {
      if (error?.name === 'AbortError' || !current()) return;
      state.nextAction = null;
    } finally {
      if (current()) {
        state.nextActionLoading = false;
        renderStage(root);
        requestAnimationFrame(() => root.querySelector('[data-slot="completion"]')?.focus({ preventScroll: true }));
      }
    }
  } catch (error) {
    if (error?.name === 'AbortError' || !current()) return;
    state.busy = false;
    showToast(
      error?.body?.error === 'lesson_exercises_incomplete'
        ? tr('lesson.finishChecksFirst', 'Finish each lesson check before completing the lesson.')
        : tr('lesson.completeFailed', 'Progress could not be saved. Try again.'),
      'error',
    );
    renderStage(root);
  }
}

let _pairActiveId = '';

function assignPair(root, form, leftId, rightText) {
  const input = form.querySelector(`input[name="pair:${CSS.escape(leftId)}"]`);
  if (!input) return;
  // Re-tapping a used tile clears its existing assignment first.
  form.querySelectorAll('input[name^="pair:"]').forEach((other) => {
    if (other !== input && other.value === rightText) other.value = '';
  });
  input.value = input.value === rightText ? '' : rightText;
  const status = form.querySelector('[data-pair-status]');
  if (status) {
    const done = [...form.querySelectorAll('input[name^="pair:"]')].every((item) => item.value);
    status.textContent = done
      ? tr('lesson.pairReady', 'All matched. Check your answer.')
      : tr('lesson.pairStatus', 'Tap an expression, then tap its match.');
  }
  syncBoards(root);
}

function fillOrderSlot(root, form, tileText) {
  const slots = [...form.querySelectorAll('[data-slot-btn]')];
  const filled = slots.map((slot) => slot.parentElement.querySelector('input[type="hidden"]'));
  const existing = filled.findIndex((input) => input.value === tileText);
  if (existing >= 0) {
    filled[existing].value = '';
    syncBoards(root);
    return;
  }
  const target = filled.find((input) => !input.value);
  if (!target) return;
  target.value = tileText;
  syncBoards(root);
}

let _sortActiveGroup = '';

function assignSortTile(root, form, tileText) {
  const groupId = _sortActiveGroup
    || form.querySelector('[data-sort-group]')?.dataset.sortGroup || '';
  if (!groupId) return;
  const inputs = [...form.querySelectorAll('input[name="sort"]')];
  const existing = inputs.find((input) => input.value.endsWith(`::${tileText}`));
  if (existing) {
    existing.value = '';
  } else {
    const target = inputs.find((input) => !input.value);
    if (!target) return;
    target.value = `${groupId}::${tileText}`;
  }
  syncBoards(root);
}

function handleBoardClick(root, button) {
  const form = button.closest('[data-form="lesson-check"]');
  if (!form || form.dataset.attemptId !== String(state.attempt?.attemptId || '')) return false;
  if (button.dataset.pairLeft) {
    _pairActiveId = button.dataset.pairLeft;
    form.querySelectorAll('[data-pair-left]').forEach((tile) => {
      tile.classList.toggle('is-active', tile.dataset.pairLeft === _pairActiveId);
    });
    return true;
  }
  if (button.dataset.pairRight) {
    const leftId = _pairActiveId
      || [...form.querySelectorAll('input[name^="pair:"]')]
        .find((input) => !input.value)?.name.slice(5)
      || form.querySelector('input[name^="pair:"]')?.name.slice(5);
    if (leftId) assignPair(root, form, leftId, button.dataset.pairRight);
    return true;
  }
  if (button.dataset.orderTile) {
    fillOrderSlot(root, form, button.dataset.orderTile);
    return true;
  }
  if (button.dataset.slotBtn !== undefined) {
    const input = button.parentElement.querySelector('input[type="hidden"]');
    if (input) input.value = '';
    syncBoards(root);
    return true;
  }
  if (button.dataset.sortGroupBtn) {
    _sortActiveGroup = button.dataset.sortGroupBtn;
    form.querySelectorAll('[data-sort-group-btn]').forEach((tile) => {
      tile.setAttribute('aria-pressed', tile.dataset.sortGroupBtn === _sortActiveGroup ? 'true' : 'false');
    });
    return true;
  }
  if (button.dataset.sortTile) {
    assignSortTile(root, form, button.dataset.sortTile);
    return true;
  }
  return false;
}

function bindEvents(root) {
  const signal = _mountAbort.signal;
  root.addEventListener('click', (event) => {
    const button = event.target.closest('button[data-act], .lesson-tile');
    if (!button || button.disabled) return;
    if (!button.dataset.act) {
      if (handleBoardClick(root, button)) {
        captureExerciseDraft(root);
      }
      return;
    }
    const action = button.dataset.act;
    const currentIndex = state?.chapter?.lessons?.findIndex((lesson) => lesson.contentId === state.lesson.contentId) ?? -1;
    if (action === 'back') {
      navigateToPath(state.params.returnTo, {
        name: 'learn',
        params: { tab: state.params.source?.startsWith('library') ? 'library' : 'course', level: state.catalog?.level || '' },
      });
    } else if (action === 'step') {
      selectLesson(root, Number(button.dataset.index));
    } else if (action === 'previous') {
      selectLesson(root, currentIndex - 1);
    } else if (action === 'next') {
      selectLesson(root, currentIndex + 1);
    } else if (action === 'retry-start') {
      startLesson(root, _loadSeq);
    } else if (action === 'complete') {
      completeLesson(root);
    } else if (action === 'exercise-continue') {
      const exercise = displayedExercise();
      if (state.busy || !exercise || !publicExerciseProgress(state.attempt, exercise).complete) return;
      state.audioHandle?.stop?.();
      state.audioHandle = null;
      state.exerciseAudioBusy = false;
      state.feedback = null;
      state.feedbackExerciseId = null;
      state.exerciseAudioPlayed = false;
      renderStage(root);
      root.querySelector('.lesson-exercise-prompt, [data-act="complete"]')?.focus({ preventScroll: true });
    } else if (action === 'toggle-save') {
      updateLibraryState(root, state.saved ? 'unsave' : 'save');
    } else if (action === 'focus-check') {
      const check = root.querySelector('.lesson-check-card');
      const reduced = document.documentElement.dataset.motion === 'reduced'
        || window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
      check?.scrollIntoView?.({ behavior: reduced ? 'auto' : 'smooth', block: 'center' });
      check?.querySelector?.('input, textarea, select, button')?.focus?.({ preventScroll: true });
    } else if (action === 'exercise-audio') {
      playExerciseAudio(root);
    } else if (action === 'exercise-hint') {
      const exercise = displayedExercise();
      if (!exercise) return;
      const available = Math.min(2, exercise.hintSteps?.length || 0);
      const current = Math.max(0, Number(state.hintRevealCounts.get(exercise.id)) || 0);
      state.hintRevealCounts.set(exercise.id, Math.min(available, current + 1));
      renderStage(root);
    } else if (action === 'exercise-voice') {
      const context = contextForLesson(state.lesson, state.preview ? 'library_preview' : 'lesson');
      navigate('talk', courseContextParamsV3(context, {
        mode: 'voice',
        ...(state.attempt?.attemptId ? { lessonAttemptId: state.attempt.attemptId } : {}),
        ...(state.preview ? { preview: 'true' } : {}),
      }));
    } else if (action === 'repair') {
      openRepairActivity(state.completion?.repairActivity);
    } else if (action === 'practice-game') {
      const context = contextForLesson(state.lesson, 'course');
      navigate('games', courseContextParamsV3(context, { mode: button.dataset.mode || '' }));
    } else if (action === 'repair-attempt') {
      openRepairActivity(state.attempt?.repairActivity);
    } else if (action === 'next-action') {
      navigateToNextAction();
    } else if (action === 'return-learn') {
      navigate('learn', { tab: 'course', level: state.catalog?.level || '' });
    } else if (action === 'listen') {
      const listening = state.lesson.listenings.find((item) => item.id === button.dataset.listeningId)
        || state.lesson.listening;
      playText(root, {
        text: listening?.spokenText || listening?.audioText,
        audioUrl: listening?.audioUrl,
        personaId: listening?.personaId,
        listeningId: listening?.id,
      });
    } else if (action === 'speak-vocab') {
      const item = state.lesson.vocabulary[Number(button.dataset.vocabIndex)];
      playText(root, { text: item?.audioText || item?.lemma });
    } else if (action === 'transcript') {
      const listening = state.lesson.listenings.find((item) => item.id === button.dataset.listeningId)
        || state.lesson.listening;
      if (!listening || !transcriptCanReveal(listening)) return;
      if (state.revealed.has(listening.id)) state.revealed.delete(listening.id);
      else state.revealed.add(listening.id);
      renderStage(root);
    } else if (action === 'chat' || action === 'voice') {
      const context = contextForLesson(state.lesson, state.preview ? 'library_preview' : 'lesson');
      navigate('talk', courseContextParamsV3(context, {
        mode: action === 'voice' ? 'voice' : 'text',
        ...(state.attempt?.attemptId ? { lessonAttemptId: state.attempt.attemptId } : {}),
        ...(state.preview ? { preview: 'true' } : {}),
      }));
    }
  }, { signal });

  root.addEventListener('submit', (event) => {
    if (!event.target.matches('[data-form="lesson-check"]')) return;
    event.preventDefault();
    submitAnswer(root, event.target);
  }, { signal });

  for (const eventName of ['input', 'change']) {
    root.addEventListener(eventName, (event) => {
      if (event.target.closest('[data-form="lesson-check"]')) captureExerciseDraft(root);
    }, { signal });
  }

  root.addEventListener('keydown', (event) => {
    const step = event.target.closest('.lesson-step');
    if (!step || !['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
    const buttons = [...root.querySelectorAll('.lesson-step:not([disabled])')];
    if (!buttons.length) return;
    event.preventDefault();
    let index = buttons.indexOf(step);
    if (event.key === 'Home') index = 0;
    else if (event.key === 'End') index = buttons.length - 1;
    else {
      const rtl = getComputedStyle(step).direction === 'rtl';
      const delta = event.key === 'ArrowRight' ? (rtl ? -1 : 1) : (rtl ? 1 : -1);
      index = (index + delta + buttons.length) % buttons.length;
    }
    buttons[index].focus();
  }, { signal });
}

function catalogQuery({ language, nativeLanguage, level }) {
  return `/api/course-catalog?${new URLSearchParams({
    language,
    nativeLanguage,
    level,
    include: 'full',
  }).toString()}`;
}

export async function mount(root, params = {}) {
  _mountAbort?.abort();
  _mountAbort = new AbortController();
  const seq = ++_loadSeq;
  state = {
    params: { ...params },
    catalog: null,
    chapter: null,
    lesson: null,
    preview: boolParam(params.preview) || params.source === 'library_preview',
    attempt: null,
    attemptStartSeq: 0,
    completion: null,
    nextAction: null,
    nextActionLoading: false,
    feedback: null,
    feedbackExerciseId: null,
    drafts: new Map(),
    startError: '',
    starting: false,
    busy: false,
    busyAudio: false,
    exerciseAudioBusy: false,
    exerciseAudioPlayed: false,
    audioHandle: null,
    saved: false,
    saving: false,
    listened: new Set(),
    hintRevealCounts: new Map(),
    revealed: new Set(),
    startedAt: Date.now(),
  };
  root.innerHTML = shellHTML();
  bindEvents(root);

  const prefs = await loadLearnerProfilePrefs({ timeoutMs: 6000 });
  if (isStale(root, seq)) return;
  const uiLanguage = getLang() || 'es';
  const targetLanguage = clean(params.lang || params.targetLanguage || prefs?.targetLanguage, uiLanguage === 'en' ? 'es' : 'en');
  const nativeLanguage = clean(params.nativeLanguage || prefs?.nativeLanguage, uiLanguage);
  const level = normalizeLevel(params.level || prefs?.level || 'A0');

  try {
    const response = await api(catalogQuery({ language: targetLanguage, nativeLanguage, level }), {
      method: 'GET',
      signal: _mountAbort.signal,
    });
    if (isStale(root, seq)) return;
    state.catalog = normalizeCourseCatalogV3(response, {
      requestedLevel: level,
      targetLanguage,
      nativeLanguage,
    });
    const found = findCourseLessonV3(state.catalog, {
      chapterId: params.chapterId,
      topicId: params.topicId,
      lessonId: params.lessonId,
      contentId: params.contentId,
    });
    if (!found.chapter || !found.lesson) throw Object.assign(new Error('course_lesson_not_found'), { status: 404 });
    state.chapter = found.chapter;
    state.lesson = found.lesson;
    state.saved = found.lesson.saved === true;
    if (state.lesson.locked && params.source?.startsWith('library')) state.preview = true;
    renderStage(root);
    updateLibraryState(root, 'open', { quiet: true }).catch(() => {});
    await startLesson(root, seq);
  } catch (error) {
    if (error?.name === 'AbortError' || isStale(root, seq)) return;
    const stage = root.querySelector('[data-slot="stage"]');
    stage.innerHTML = '';
    stage.appendChild(createErrorState({
      title: error?.status === 404
        ? tr('lesson.notFoundTitle', 'Lesson not found')
        : tr('lesson.loadFailedTitle', 'Could not load this lesson'),
      message: error?.status === 404
        ? tr('lesson.notFoundBody', 'Return to Learn and choose another lesson.')
        : tr('lesson.loadFailedBody', 'Check your connection and try again.'),
      onRetry: () => mount(root, params),
      variant: 'centered',
    }));
  }
}

export function unmount() {
  _mountAbort?.abort();
  _mountAbort = null;
  _loadSeq += 1;
  state?.audioHandle?.stop?.();
  state = null;
}
