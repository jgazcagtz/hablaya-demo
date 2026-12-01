// Learn — the complete Course & Library V3 destination.
//
// Course presents the ordered A0-C2 path. Library exposes the same certified
// public assets for exploration without granting locked-level progression.

import { api } from '../api.js';
import { createErrorState } from '../components/errorState.js';
import { skeletonHTML } from '../components/skeleton.js';
import { navigate } from '../router.js';
import { loadLearnerProfilePrefs } from '../lib/profilePrefs.js';
import { courseContextParamsV3 } from '../lib/courseContextV3.js';
import { trackEvent } from '../lib/analytics.js';
import { maybeShowSupportPrompt } from '../lib/supporter.js';
import { consumeOnboardingSupportPrompt } from '../lib/supportPromptSignal.js';
import { getLang, t } from '/i18n/index.js';
import { normalizeLevel, friendlyCefrLevelLabel } from '/lib/levels.js';
import {
  COURSE_LEVELS_V3,
  LESSON_KIND_META_V3,
  courseLibraryItemsV3,
  escapeCourseHtmlV3,
  filterCourseLibraryV3,
  normalizeCourseCatalogV3,
} from '../components/courseCatalogV3.js';
import { createCourseRoadmap } from '../components/courseRoadmap.js';
import { createSkillTree } from '../components/skillTree.js';

const escapeHtml = escapeCourseHtmlV3;

let _mountAbort = null;
let _loadSeq = 0;
let state = null;
let _restoreLevelFocus = '';
let _supportPromptFrame = 0;

const COLLECTIONS = Object.freeze([
  ['all', 'fa-border-all', 'learn.library.all', 'All'],
  ['vocabulary', 'fa-layer-group', 'learn.library.vocabulary', 'Vocabulary'],
  ['readings', 'fa-book-open-reader', 'learn.library.readings', 'Readings'],
  ['listening', 'fa-headphones-simple', 'learn.library.listening', 'Listening'],
  ['grammar', 'fa-shapes', 'learn.library.grammar', 'Grammar & pronunciation'],
  ['production', 'fa-comments', 'learn.library.production', 'Speaking & writing'],
]);

const STATUS_META = Object.freeze({
  locked: ['fa-lock', 'learn.status.locked', 'Locked'],
  available: ['fa-play', 'learn.status.available', 'Ready'],
  not_started: ['fa-circle', 'learn.status.notStarted', 'Not started'],
  current: ['fa-location-dot', 'learn.status.current', 'Current'],
  in_progress: ['fa-hourglass-half', 'learn.status.inProgress', 'In progress'],
  repair: ['fa-screwdriver-wrench', 'learn.status.repair', 'Practice needed'],
  review_due: ['fa-rotate', 'learn.status.reviewDue', 'Review due'],
  mastery_ready: ['fa-bullseye', 'learn.status.masteryReady', 'Mastery ready'],
  mastered: ['fa-circle-check', 'learn.status.mastered', 'Mastered'],
  completed: ['fa-circle-check', 'learn.status.completed', 'Completed'],
});

function tr(key, fallback, vars = {}) {
  const raw = t(key, vars) || fallback || key;
  return String(raw).replace(/\{(\w+)\}/g, (_, name) => vars[name] ?? '');
}

function cleanParam(value, fallback = '') {
  return String(value ?? '').trim() || fallback;
}

function statusLabel(status) {
  const [icon, key, fallback] = STATUS_META[status] || STATUS_META.not_started;
  return { icon, label: tr(key, fallback) };
}

function levelLabel(level) {
  return tr(`levels.${level}`, friendlyCefrLevelLabel(level));
}

function selectedTab(params = {}) {
  return params.tab === 'library' ? 'library' : 'course';
}

function shellHTML(tab) {
  return `
    <section class="learn-v3-shell tw:mx-auto tw:w-full tw:max-w-7xl tw:min-w-0" data-learn-v3>
      <header class="learn-v3-hero">
        <div class="learn-v3-hero-copy">
          <span class="learn-v3-eyebrow">
            <i class="fa-solid fa-route" aria-hidden="true"></i>
            ${escapeCourseHtmlV3(tr('learn.eyebrow', 'Your language path'))}
          </span>
          <h1>${escapeCourseHtmlV3(tr('learn.title', 'Learn with a clear path'))}</h1>
          <p>${escapeCourseHtmlV3(tr(
            'learn.subtitle',
            'Move chapter by chapter, or explore readings, listening and vocabulary in your library.',
          ))}</p>
        </div>
        <div class="learn-v3-overview" data-slot="overview" aria-live="polite">
          <span class="learn-v3-overview-level">—</span>
          <span class="learn-v3-overview-progress">—</span>
        </div>
      </header>

      <div class="learn-beginner-start" data-slot="beginner-start" hidden></div>
      <div data-slot="course-release-notice"></div>

      <div class="learn-v3-tabs" role="tablist" aria-label="${escapeCourseHtmlV3(tr('learn.sections', 'Learn sections'))}">
        <button type="button" id="learn-v3-tab-course"
                class="learn-v3-tab${tab === 'course' ? ' is-active' : ''}"
                role="tab" aria-selected="${tab === 'course'}" aria-controls="learn-v3-panel"
                tabindex="${tab === 'course' ? '0' : '-1'}"
                data-act="tab" data-tab="course" disabled aria-disabled="true">
          <i class="fa-solid fa-road" aria-hidden="true"></i>
          <span>${escapeCourseHtmlV3(tr('learn.courseTab', 'Course'))}</span>
        </button>
        <button type="button" id="learn-v3-tab-library"
                class="learn-v3-tab${tab === 'library' ? ' is-active' : ''}"
                role="tab" aria-selected="${tab === 'library'}" aria-controls="learn-v3-panel"
                tabindex="${tab === 'library' ? '0' : '-1'}"
                data-act="tab" data-tab="library" disabled aria-disabled="true">
          <i class="fa-solid fa-book-bookmark" aria-hidden="true"></i>
          <span>${escapeCourseHtmlV3(tr('learn.libraryTab', 'Library'))}</span>
        </button>
      </div>

      <details class="learn-level-disclosure" data-slot="level-disclosure" open>
        <summary>${escapeCourseHtmlV3(tr('learn.levelShelf', 'Course levels'))}</summary>
        <nav class="learn-level-shelf" data-slot="levels"
           aria-label="${escapeCourseHtmlV3(tr('learn.levelShelf', 'Course levels'))}">
        ${COURSE_LEVELS_V3.map((level) => `
          <button type="button" class="learn-level-chip" data-act="level" data-level="${level}"
                  aria-label="${escapeCourseHtmlV3(levelLabel(level))}" disabled aria-disabled="true">
            <span>${level}</span>
          </button>`).join('')}
        </nav>
      </details>

      <section id="learn-v3-panel" class="learn-v3-panel" role="tabpanel" tabindex="-1"
               aria-labelledby="learn-v3-tab-${tab}" aria-busy="true" data-slot="body">
        <div class="learn-v3-loading" aria-label="${escapeCourseHtmlV3(tr('common.loading', 'Loading'))}">
          ${skeletonHTML({ kind: 'block', count: 3, height: '148px' })}
        </div>
      </section>
    </section>`;
}

function renderOverview(root) {
  const host = root.querySelector('[data-slot="overview"]');
  if (!host || !state?.catalog) return;
  const { catalog } = state;
  const beginner = catalog.level === 'A0';
  root.querySelector('[data-learn-v3]')?.setAttribute('data-beginner', String(beginner));
  const levelDisclosure = root.querySelector('[data-slot="level-disclosure"]');
  if (levelDisclosure) levelDisclosure.open = !beginner || !!_restoreLevelFocus;
  if (beginner) {
    root.querySelector('.learn-v3-hero h1').textContent = tr('learn.beginnerTitle', 'Your first steps');
    root.querySelector('.learn-v3-hero-copy p').textContent = tr(
      'learn.beginnerSubtitle',
      'Start with a few useful words. Listen, choose, then try a short reply.',
    );
  }
  const status = catalog.aiAuthoredBeta
    ? tr('learn.beta.label', 'Free beta')
    : tr('learn.courseTab', 'Course');
  host.innerHTML = `
    <span class="learn-v3-overview-level">${escapeCourseHtmlV3(levelLabel(catalog.level))}</span>
    <span class="learn-v3-overview-progress">${catalog.completionPct}% · ${escapeCourseHtmlV3(status)}</span>`;
}

function renderBetaAnnouncement(root) {
  const host = root.querySelector('[data-slot="course-release-notice"]');
  if (!host) return;
  if (state?.catalog?.aiAuthoredBeta !== true) {
    host.replaceChildren();
    return;
  }
  host.innerHTML = `
    <aside class="learn-course-beta" data-course-beta-announcement
           aria-labelledby="learn-course-beta-title">
      <span class="learn-course-beta-icon" aria-hidden="true">
        <i class="fa-solid fa-flask"></i>
      </span>
      <div class="learn-course-beta-copy">
        <strong id="learn-course-beta-title">${escapeCourseHtmlV3(tr('learn.beta.label', 'Free beta'))}</strong>
        <p>${escapeCourseHtmlV3(tr(
          'learn.beta.body',
          'This course is free. Its content and audio are still under human review. Your progress is saved as usual.',
        ))}</p>
      </div>
      <a class="btn btn-ghost btn-sm learn-course-beta-report"
         href="mailto:support@hablaya.cloud?subject=HablaYa%20course%20beta%20report">
        <i class="fa-solid fa-bug" aria-hidden="true"></i>
        <span>${escapeCourseHtmlV3(tr('learn.beta.report', 'Report a problem'))}</span>
      </a>
    </aside>`;
}

function renderLevels(root) {
  if (!state?.catalog) return;
  const host = root.querySelector('[data-slot="levels"]');
  host.innerHTML = state.catalog.levels.map((item) => {
    const status = statusLabel(item.state);
    const selected = item.level === state.catalog.level;
    return `
      <button type="button"
              class="learn-level-chip${selected ? ' is-selected' : ''}${item.current ? ' is-current' : ''}"
              data-act="level" data-level="${item.level}"
              aria-current="${item.current ? 'step' : 'false'}"
              aria-pressed="${selected}"
              aria-label="${escapeCourseHtmlV3(`${levelLabel(item.level)} · ${status.label}`)}">
        <span class="learn-level-code">${item.level}</span>
        <i class="fa-solid ${status.icon}" aria-hidden="true"></i>
      </button>`;
  }).join('');
}

function progressHTML(value, label) {
  const pct = Math.max(0, Math.min(100, Math.round(Number(value) || 0)));
  return `
    <span class="learn-progress" role="progressbar" aria-valuemin="0" aria-valuemax="100"
          aria-valuenow="${pct}" aria-label="${escapeCourseHtmlV3(label)}">
      <span style="--course-progress:${pct}%"></span>
    </span>`;
}

function lessonCardHTML(lesson, chapter) {
  const meta = LESSON_KIND_META_V3[lesson.kind] || LESSON_KIND_META_V3.discover;
  const status = statusLabel(lesson.state);
  const canOpen = !lesson.locked;
  const cta = lesson.completed
    ? tr('learn.reviewLesson', 'Review')
    : lesson.state === 'in_progress'
      ? tr('learn.continueLesson', 'Continue')
      : tr('learn.startLesson', 'Start');
  return `
    <li class="learn-lesson-card is-${escapeCourseHtmlV3(lesson.state)}">
      <div class="learn-lesson-icon" aria-hidden="true"><i class="fa-solid ${meta.icon}"></i></div>
      <div class="learn-lesson-copy">
        <div class="learn-lesson-meta">
          <span>${escapeCourseHtmlV3(tr(`learn.lessonKind.${lesson.kind}`, meta.fallback))}</span>
          <span>${lesson.estimatedMinutes} ${escapeCourseHtmlV3(tr('common.minutesShort', 'min'))}</span>
        </div>
        <h3>${escapeCourseHtmlV3(lesson.title)}</h3>
        ${lesson.description ? `<p>${escapeCourseHtmlV3(lesson.description)}</p>` : ''}
        <span class="learn-status is-${escapeCourseHtmlV3(lesson.state)}">
          <i class="fa-solid ${status.icon}" aria-hidden="true"></i>
          ${escapeCourseHtmlV3(status.label)}
        </span>
      </div>
      <button type="button" class="btn btn-primary btn-sm learn-lesson-cta"
              data-act="lesson" data-chapter-id="${escapeCourseHtmlV3(chapter.chapterId)}"
              data-topic-id="${escapeCourseHtmlV3(chapter.topicId)}"
              data-lesson-id="${escapeCourseHtmlV3(lesson.lessonId)}"
              data-content-id="${escapeCourseHtmlV3(lesson.contentId)}"
              ${canOpen ? '' : 'disabled aria-disabled="true"'}>
        ${canOpen ? escapeCourseHtmlV3(cta) : `<i class="fa-solid fa-lock" aria-hidden="true"></i><span class="sr-only">${escapeCourseHtmlV3(status.label)}</span>`}
      </button>
    </li>`;
}

function resumableLesson(catalog) {
  const chapters = Array.isArray(catalog?.chapters) ? catalog.chapters : [];
  const rankedStates = ['in_progress', 'current', 'repair', 'review_due', 'available'];
  for (const wantedState of rankedStates) {
    for (const chapter of chapters) {
      const lesson = (chapter.lessons || []).find((item) => !item.locked && !item.completed && item.state === wantedState);
      if (lesson) return { chapter, lesson };
    }
  }
  for (const chapter of chapters) {
    const lesson = (chapter.lessons || []).find((item) => !item.locked && !item.completed);
    if (lesson) return { chapter, lesson };
  }
  return null;
}

function resumeLessonHTML(catalog) {
  const candidate = resumableLesson(catalog);
  if (!candidate) return '';
  const { chapter, lesson } = candidate;
  const beginner = catalog.level === 'A0';
  const firstLesson = beginner && catalog.completedLessons === 0 && lesson.kind === 'discover' && chapter.order === 1;
  const actionLabel = lesson.state === 'in_progress'
    ? tr('learn.continueLesson', 'Continue')
    : firstLesson ? tr('learn.beginnerStart', 'Start my first lesson') : tr('learn.startLesson', 'Start');
  const goal = beginner ? (chapter.canDo?.[0] || lesson.description) : '';
  return `
    <aside class="learn-resume-card" aria-labelledby="learn-resume-title">
      <span class="learn-resume-icon" aria-hidden="true"><i class="fa-solid fa-play"></i></span>
      <div class="learn-resume-copy">
        <span class="learn-v3-eyebrow">${escapeCourseHtmlV3(levelLabel(catalog.level))}</span>
        <h2 id="learn-resume-title">${escapeCourseHtmlV3(lesson.title)}</h2>
        <p>${escapeCourseHtmlV3(chapter.title)} · ${lesson.estimatedMinutes} ${escapeCourseHtmlV3(tr('common.minutesShort', 'min'))}</p>
        ${goal ? `<p class="learn-resume-goal"><strong>${escapeCourseHtmlV3(tr('learn.beginnerGoal', 'One small goal'))}:</strong> ${escapeCourseHtmlV3(goal)}</p>` : ''}
      </div>
      <button type="button" class="btn btn-primary learn-resume-cta"
              data-act="lesson" data-entry="resume" data-chapter-id="${escapeCourseHtmlV3(chapter.chapterId)}"
              data-topic-id="${escapeCourseHtmlV3(chapter.topicId)}"
              data-lesson-id="${escapeCourseHtmlV3(lesson.lessonId)}"
              data-content-id="${escapeCourseHtmlV3(lesson.contentId)}">
        <i class="fa-solid fa-arrow-right" aria-hidden="true"></i>
        <span>${escapeCourseHtmlV3(actionLabel)}</span>
      </button>
    </aside>`;
}

function chapterHTML(chapter, index) {
  const status = statusLabel(chapter.state);
  const open = ['current', 'in_progress', 'available', 'repair', 'review_due', 'mastery_ready'].includes(chapter.state)
    || index === 0;
  const canDos = chapter.canDo.length
    ? `<ul class="learn-can-do-list">${chapter.canDo.map((item) => `<li>${escapeCourseHtmlV3(item)}</li>`).join('')}</ul>`
    : '';
  return `
    <article class="learn-chapter is-${escapeCourseHtmlV3(chapter.state)}" data-chapter="${escapeCourseHtmlV3(chapter.chapterId)}" data-topic-id="${escapeCourseHtmlV3(chapter.topicId)}">
      <details ${open ? 'open' : ''}>
        <summary>
          <span class="learn-chapter-number">${String(chapter.order).padStart(2, '0')}</span>
          <span class="learn-chapter-title">
            <strong>${escapeCourseHtmlV3(chapter.title)}</strong>
            <small>${chapter.completedLessons}/${chapter.totalLessons} ${escapeCourseHtmlV3(tr('learn.lessons', 'lessons'))}</small>
          </span>
          <span class="learn-status is-${escapeCourseHtmlV3(chapter.state)}">
            <i class="fa-solid ${status.icon}" aria-hidden="true"></i>
            ${escapeCourseHtmlV3(status.label)}
          </span>
          ${progressHTML(chapter.masteryScore, tr('learn.chapterProgress', 'Chapter progress'))}
        </summary>
        <div class="learn-chapter-body">
          ${chapter.description ? `<p class="learn-chapter-description">${escapeCourseHtmlV3(chapter.description)}</p>` : ''}
          ${canDos ? `
            <section class="learn-can-do">
              <h3>${escapeCourseHtmlV3(tr('learn.canDoHeading', 'After this chapter, I can…'))}</h3>
              ${canDos}
            </section>` : ''}
          <ol class="learn-lesson-list">
            ${chapter.lessons.map((lesson) => lessonCardHTML(lesson, chapter)).join('')}
          </ol>
        </div>
      </details>
    </article>`;
}

function renderCourse(root) {
  const body = root.querySelector('[data-slot="body"]');
  const catalog = state.catalog;
  if (!catalog.chapters.length) {
    body.innerHTML = `
      <div class="learn-empty">
        <i class="fa-solid fa-book-open" aria-hidden="true"></i>
        <h2>${escapeCourseHtmlV3(tr('learn.emptyTitle', 'This level is being prepared'))}</h2>
        <p>${escapeCourseHtmlV3(tr('learn.emptyBody', 'Choose another level or return to your current course.'))}</p>
      </div>`;
    return;
  }
  body.innerHTML = `
    ${catalog.level === 'A0' ? '' : resumeLessonHTML(catalog)}
    <div class="learn-course-roadmap-slot" data-slot="course-roadmap" hidden></div>
    <div class="learn-course-head">
      <div>
        <span class="learn-v3-eyebrow">${escapeCourseHtmlV3(levelLabel(catalog.level))}</span>
        <h2>${escapeHtml(catalog.title)}</h2>
        ${catalog.summary ? `<p>${escapeHtml(catalog.summary)}</p>` : ''}
      </div>
      <div class="learn-course-total">
        <strong>${catalog.completionPct}%</strong>
        <span>${catalog.completedLessons}/${catalog.totalLessons} ${escapeCourseHtmlV3(tr('learn.lessonsComplete', 'lessons complete'))}</span>
      </div>
    </div>
    <div class="learn-chapter-list">
      ${catalog.chapters.map(chapterHTML).join('')}
    </div>
    <details class="learn-skill-tree-fold" data-skill-tree-fold hidden>
      <summary>
        <i class="fa-solid fa-diagram-project" aria-hidden="true"></i>
        <span>${escapeCourseHtmlV3(tr('learn.skillTreeFold', 'View as skill tree'))}</span>
      </summary>
      <div data-slot="skill-tree"></div>
    </details>`;
  mountCourseExtras(root);
}

// The roadmap and skill-tree components predate this view but never had a
// consumer. Both are pure DOM factories fed from the same catalog response,
// so they mount as progressive disclosure around the chapter list.
function lessonSelectionFor(lessonId) {
  const id = String(lessonId || '');
  if (!id || !state?.catalog) return null;
  for (const chapter of state.catalog.chapters || []) {
    const lesson = (chapter.lessons || []).find((item) => item.lessonId === id || item.contentId === id);
    if (lesson) return { chapter, lesson };
  }
  return null;
}

function openLessonSelection(selection, entry) {
  if (!selection) return false;
  const { chapter, lesson } = selection;
  openLesson({
    dataset: {
      ...(entry ? { entry } : {}),
      chapterId: chapter.chapterId,
      topicId: chapter.topicId,
      lessonId: lesson.lessonId,
      contentId: lesson.contentId,
      ...(lesson.assetId ? { assetId: lesson.assetId } : {}),
    },
  });
  return true;
}

function mountCourseExtras(root) {
  const catalog = state?.catalog;
  if (!catalog || !root?.isConnected) return;
  const roadmapHost = root.querySelector('[data-slot="course-roadmap"]');
  if (roadmapHost && state.courseState) {
    const roadmap = createCourseRoadmap({
      courseState: state.courseState,
      compact: true,
      onContinue: (lesson) => {
        trackEvent('roadmap_action_clicked', { kind: 'continue', level: catalog.level });
        if (!openLessonSelection(lessonSelectionFor(lesson?.id || lesson?.lessonId), 'resume')) {
          const resumable = root.querySelector('[data-act="lesson"][data-entry="resume"]');
          resumable?.click();
        }
      },
      onOpen: () => {
        trackEvent('roadmap_opened', { surface: 'learn', level: catalog.level });
        roadmap.update({ compact: false });
      },
      onRequirement: (requirement) => {
        trackEvent('roadmap_action_clicked', {
          kind: requirement?.type || 'requirement',
          level: catalog.level,
        });
        const topicId = String(requirement?.topicId || '');
        const target = topicId ? root.querySelector(`[data-topic-id="${CSS.escape(topicId)}"]`) : null;
        if (target) {
          target.querySelector('details')?.setAttribute('open', '');
          target.scrollIntoView({ block: 'start', inline: 'nearest', behavior: 'smooth' });
        }
      },
    });
    roadmapHost.appendChild(roadmap.el);
    roadmapHost.hidden = false;
  }
  const treeHost = root.querySelector('[data-slot="skill-tree"]');
  const fold = root.querySelector('[data-skill-tree-fold]');
  if (treeHost && fold && (catalog.chapters || []).length) {
    const tree = createSkillTree({
      plan: {
        level: catalog.level,
        units: catalog.chapters.map((chapter) => ({
          title: chapter.title,
          lessons: (chapter.lessons || []).map((lesson) => ({
            id: lesson.lessonId,
            title: lesson.title,
          })),
        })),
      },
      progress: Object.fromEntries((catalog.chapters || []).flatMap((chapter) => (chapter.lessons || []).map((lesson) => [
        lesson.lessonId,
        { status: lesson.completed ? 'completed' : (lesson.state || 'not_started') },
      ]))),
      courseState: state.courseState,
      onSelectLesson: ({ lessonId }) => {
        openLessonSelection(lessonSelectionFor(lessonId));
      },
    });
    treeHost.appendChild(tree.el);
    fold.hidden = false;
  }
}

function renderUnavailableCourse(root, errorCode) {
  const body = root.querySelector('[data-slot="body"]');
  if (!body) return;
  body.setAttribute('aria-busy', 'false');
  const pairUnavailable = errorCode === 'course_v3_pair_unavailable';
  const contentUnpublished = errorCode === 'course_v3_content_unpublished';
  const fallbackBody = contentUnpublished
    ? 'This structured course is still being prepared. AI practice remains available in all 16 languages.'
    : pairUnavailable
      ? 'This structured course is not yet available with your current explanation language. AI practice remains available now.'
      : 'Structured courses are not available for this target language yet. AI practice remains available in all 16 languages.';
  const bodyKey = contentUnpublished
    ? 'learn.contentUnavailableBody'
    : pairUnavailable
      ? 'learn.pairUnavailableBody'
      : 'learn.languageUnavailableBody';
  body.innerHTML = `
    <div class="learn-empty learn-course-unavailable">
      <i class="fa-solid fa-compass" aria-hidden="true"></i>
      <h2>${escapeCourseHtmlV3(tr('learn.emptyTitle', 'This course is being prepared'))}</h2>
      <p>${escapeCourseHtmlV3(tr(bodyKey, fallbackBody))}</p>
      <div class="learn-course-unavailable-actions">
        <a class="btn btn-primary" href="#talk?mode=text">
          <i class="fa-solid fa-message" aria-hidden="true"></i>
          ${escapeCourseHtmlV3(tr('nav.talk', 'Practice with AI'))}
        </a>
        <a class="btn btn-secondary" href="#talk?mode=voice">
          <i class="fa-solid fa-microphone" aria-hidden="true"></i>
          ${escapeCourseHtmlV3(tr('nav.voice2', 'Voice practice'))}
        </a>
        <a class="btn btn-secondary" href="#practice">
          <i class="fa-solid fa-dumbbell" aria-hidden="true"></i>
          ${escapeCourseHtmlV3(tr('nav.practice', 'Practice'))}
        </a>
      </div>
    </div>`;
}

function filterOption(value, label, selected) {
  return `<option value="${escapeCourseHtmlV3(value)}" ${value === selected ? 'selected' : ''}>${escapeCourseHtmlV3(label)}</option>`;
}

function libraryCardHTML(item) {
  const meta = LESSON_KIND_META_V3[item.kind] || LESSON_KIND_META_V3.discover;
  const preview = item.locked || item.level !== state.catalog.activeLevel;
  return `
    <article class="learn-library-card" data-library-item="${escapeCourseHtmlV3(item.contentId)}">
      <div class="learn-library-card-top">
        <span class="learn-library-icon" aria-hidden="true"><i class="fa-solid ${meta.icon}"></i></span>
        <span class="learn-library-level">${escapeCourseHtmlV3(item.level)}</span>
        ${item.saved ? `<i class="fa-solid fa-bookmark learn-library-marker" aria-label="${escapeCourseHtmlV3(tr('learn.library.saved', 'Saved'))}"></i>` : ''}
      </div>
      <span class="learn-library-collection">${escapeCourseHtmlV3(
        tr(`learn.lessonKind.${item.kind}`, meta.fallback),
      )}</span>
      <h3>${escapeCourseHtmlV3(item.title)}</h3>
      ${item.chapterTitle ? `<p class="learn-library-chapter">${escapeCourseHtmlV3(item.chapterTitle)}</p>` : ''}
      ${item.description ? `<p>${escapeCourseHtmlV3(item.description)}</p>` : ''}
      <div class="learn-library-card-foot">
        <span><i class="fa-regular fa-clock" aria-hidden="true"></i> ${item.estimatedMinutes} ${escapeCourseHtmlV3(tr('common.minutesShort', 'min'))}</span>
        <button type="button" class="btn btn-secondary btn-sm" data-act="library-item"
                data-chapter-id="${escapeCourseHtmlV3(item.chapterId)}"
                data-topic-id="${escapeCourseHtmlV3(item.topicId)}"
                data-lesson-id="${escapeCourseHtmlV3(item.lessonId)}"
                data-content-id="${escapeCourseHtmlV3(item.contentId)}"
                data-asset-id="${escapeCourseHtmlV3(item.assetId || '')}"
                data-preview="${preview}">
          ${escapeCourseHtmlV3(preview ? tr('learn.preview', 'Preview') : tr('learn.open', 'Open'))}
        </button>
      </div>
    </article>`;
}

function renderLibraryResults(root) {
  const host = root.querySelector('[data-slot="library-results"]');
  const count = root.querySelector('[data-slot="library-count"]');
  if (!host || !state) return;
  const items = filterCourseLibraryV3(state.libraryItems, state.filters);
  if (count) {
    count.textContent = tr('learn.library.resultCount', '{count} resources', { count: items.length });
  }
  host.innerHTML = items.length
    ? items.map(libraryCardHTML).join('')
    : `
      <div class="learn-empty learn-library-empty">
        <i class="fa-solid fa-filter-circle-xmark" aria-hidden="true"></i>
        <h3>${escapeCourseHtmlV3(tr('learn.library.noResults', 'No resources match these filters'))}</h3>
        <button type="button" class="btn btn-secondary" data-act="clear-filters">
          ${escapeCourseHtmlV3(tr('learn.library.clearFilters', 'Clear filters'))}
        </button>
      </div>`;
}

function renderLibrary(root) {
  const body = root.querySelector('[data-slot="body"]');
  const catalog = state.catalog;
  const skills = [...new Set(state.libraryItems.flatMap((item) => item.skillTargets || []))].sort();
  body.innerHTML = `
    <header class="learn-library-head">
      <div>
        <span class="learn-v3-eyebrow">${escapeCourseHtmlV3(tr('learn.library.eyebrow', 'Browse and review'))}</span>
        <h2>${escapeCourseHtmlV3(tr('learn.library.title', 'Your language library'))}</h2>
        <p>${escapeCourseHtmlV3(tr(
          'learn.library.subtitle',
          'Explore course resources freely. Preview work never unlocks or completes a locked chapter.',
        ))}</p>
      </div>
      <span class="learn-library-count" data-slot="library-count" aria-live="polite"></span>
    </header>

    <div class="learn-library-collections" role="group"
         aria-label="${escapeCourseHtmlV3(tr('learn.library.collections', 'Collections'))}">
      ${COLLECTIONS.map(([id, icon, key, fallback]) => `
        <button type="button" class="learn-collection-chip${state.filters.collection === id ? ' is-active' : ''}"
                data-act="collection" data-collection="${id}" aria-pressed="${state.filters.collection === id}">
          <i class="fa-solid ${icon}" aria-hidden="true"></i>
          <span>${escapeCourseHtmlV3(tr(key, fallback))}</span>
        </button>`).join('')}
    </div>

    <details class="learn-library-filter-disclosure" data-slot="filter-disclosure">
      <summary>
        <span><i class="fa-solid fa-sliders" aria-hidden="true"></i> ${escapeCourseHtmlV3(tr('learn.library.filters', 'Library filters'))}</span>
        <i class="fa-solid fa-chevron-down" aria-hidden="true"></i>
      </summary>
      <form class="learn-library-filters" data-slot="filters" aria-label="${escapeCourseHtmlV3(tr('learn.library.filters', 'Library filters'))}">
        <label>
          <span>${escapeCourseHtmlV3(tr('learn.library.chapterFilter', 'Chapter'))}</span>
          <select name="chapter">
            ${filterOption('all', tr('learn.library.allChapters', 'All chapters'), state.filters.chapterId)}
            ${catalog.chapters.map((chapter) =>
              filterOption(chapter.chapterId, `${chapter.order}. ${chapter.title}`, state.filters.chapterId)).join('')}
          </select>
        </label>
        <label>
          <span>${escapeCourseHtmlV3(tr('learn.library.skillFilter', 'Skill'))}</span>
          <select name="skill">
            ${filterOption('all', tr('learn.library.allSkills', 'All skills'), state.filters.skill)}
            ${skills.map((skill) => filterOption(skill, tr(`progress.skill.${skill}`, skill), state.filters.skill)).join('')}
          </select>
        </label>
        <label>
          <span>${escapeCourseHtmlV3(tr('learn.library.durationFilter', 'Duration'))}</span>
          <select name="duration">
            ${filterOption('all', tr('learn.library.anyDuration', 'Any duration'), state.filters.duration)}
            ${filterOption('short', tr('learn.library.short', '5 min or less'), state.filters.duration)}
            ${filterOption('medium', tr('learn.library.medium', '6–12 min'), state.filters.duration)}
            ${filterOption('long', tr('learn.library.long', '13+ min'), state.filters.duration)}
          </select>
        </label>
        <label>
          <span>${escapeCourseHtmlV3(tr('learn.library.statusFilter', 'Study status'))}</span>
          <select name="status">
            ${filterOption('all', tr('learn.library.anyStatus', 'Any status'), state.filters.status)}
            ${filterOption('saved', tr('learn.library.saved', 'Saved'), state.filters.status)}
            ${filterOption('due', tr('learn.library.due', 'Due for review'), state.filters.status)}
            ${filterOption('recent', tr('learn.library.recent', 'Recent'), state.filters.status)}
            ${filterOption('completed', tr('learn.library.completed', 'Completed'), state.filters.status)}
          </select>
        </label>
      </form>
    </details>

    <div class="learn-library-grid" data-slot="library-results"></div>`;
  const filterDisclosure = body.querySelector('[data-slot="filter-disclosure"]');
  if (filterDisclosure) {
    filterDisclosure.open = !window.matchMedia?.('(max-width: 720px)').matches;
  }
  renderLibraryResults(root);
}

function renderActivePanel(root) {
  const beginnerStart = root.querySelector('[data-slot="beginner-start"]');
  if (beginnerStart) {
    const showStart = state.catalog.level === 'A0' && state.tab === 'course';
    beginnerStart.innerHTML = showStart ? resumeLessonHTML(state.catalog) : '';
    beginnerStart.hidden = !beginnerStart.innerHTML;
  }
  root.querySelectorAll('[data-act="tab"]').forEach((button) => {
    const active = button.dataset.tab === state.tab;
    button.classList.toggle('is-active', active);
    button.setAttribute('aria-selected', String(active));
    button.removeAttribute('disabled');
    button.setAttribute('aria-disabled', 'false');
    button.tabIndex = active ? 0 : -1;
  });
  const panel = root.querySelector('[data-slot="body"]');
  panel?.setAttribute('aria-labelledby', `learn-v3-tab-${state.tab}`);
  panel?.setAttribute('aria-busy', 'false');
  if (state.tab === 'library') renderLibrary(root);
  else renderCourse(root);
}

function catalogQuery({ language, nativeLanguage, level }) {
  const query = new URLSearchParams({
    language,
    nativeLanguage,
    level,
    include: 'full',
  });
  return `/api/course-catalog?${query.toString()}`;
}

function returnToLearn() {
  const query = new URLSearchParams({
    tab: state.tab,
    level: state.catalog.level,
  });
  return `learn?${query.toString()}`;
}

function openLesson(button, { library = false } = {}) {
  const editorialPreview = state.catalog.releaseEligible !== true;
  const outOfSequenceLevel = state.catalog.level !== state.catalog.activeLevel;
  const preview = editorialPreview
    || outOfSequenceLevel
    || (library && button.dataset.preview === 'true');
  const context = {
    targetLanguage: state.catalog.targetLanguage,
    nativeLanguage: state.catalog.nativeLanguage,
    level: state.catalog.level,
    chapterId: button.dataset.chapterId,
    topicId: button.dataset.topicId,
    lessonId: button.dataset.lessonId,
    contentId: button.dataset.contentId,
    contentVersion: state.catalog.contentVersion,
    source: editorialPreview
      ? 'catalog_preview'
      : outOfSequenceLevel
        ? 'level_preview'
        : library
          ? 'library'
          : 'course',
    dialect: state.catalog.dialect,
    script: state.catalog.script,
    returnTo: returnToLearn(),
  };
  navigate('lesson', courseContextParamsV3(context, {
    ...(preview ? { preview: 'true' } : {}),
    ...(button.dataset.assetId ? { assetId: button.dataset.assetId } : {}),
  }));
}

function bindEvents(root) {
  const signal = _mountAbort.signal;
  root.addEventListener('click', (event) => {
    const button = event.target.closest('button[data-act]');
    if (!button || button.disabled) return;
    const action = button.dataset.act;
    if (!state?.catalog && ['tab', 'level', 'lesson', 'library-item', 'collection', 'clear-filters'].includes(action)) {
      return;
    }
    if (action === 'tab') {
      state.tab = button.dataset.tab === 'library' ? 'library' : 'course';
      trackEvent('learn_tab_selected', {
        tab: state.tab,
        level: state.catalog.level,
      });
      const params = new URLSearchParams({ tab: state.tab, level: state.catalog.level });
      history.replaceState(null, '', `#learn?${params.toString()}`);
      renderActivePanel(root);
    } else if (action === 'level') {
      const level = COURSE_LEVELS_V3.includes(button.dataset.level) ? button.dataset.level : state.catalog.level;
      if (level === state.catalog.level) return;
      _restoreLevelFocus = level;
      navigate('learn', { tab: state.tab, level });
    } else if (action === 'lesson') {
      trackEvent('learn_lesson_opened', {
        surface: 'course',
        entry: button.dataset.entry === 'resume' ? 'resume' : 'chapter',
        level: state.catalog.level,
      });
      openLesson(button);
    } else if (action === 'library-item') {
      trackEvent('learn_lesson_opened', {
        surface: 'library',
        entry: button.dataset.preview === 'true' ? 'preview' : 'open',
        level: state.catalog.level,
        collection: state.filters.collection,
      });
      openLesson(button, { library: true });
    } else if (action === 'collection') {
      state.filters.collection = button.dataset.collection || 'all';
      trackEvent('learn_library_collection_changed', {
        collection: state.filters.collection,
        level: state.catalog.level,
      });
      root.querySelectorAll('[data-act="collection"]').forEach((chip) => {
        const active = chip.dataset.collection === state.filters.collection;
        chip.classList.toggle('is-active', active);
        chip.setAttribute('aria-pressed', String(active));
      });
      renderLibraryResults(root);
    } else if (action === 'clear-filters') {
      trackEvent('learn_library_filters_cleared', {
        level: state.catalog.level,
        activeFilterCount: Object.values(state.filters).filter((value) => value !== 'all').length,
      });
      state.filters = { collection: 'all', chapterId: 'all', skill: 'all', duration: 'all', status: 'all' };
      renderLibrary(root);
      requestAnimationFrame(() => {
        root.querySelector('[data-act="collection"][data-collection="all"]')?.focus({ preventScroll: true });
      });
    } else if (action === 'retry') {
      mount(root, state.params);
    }
  }, { signal });

  root.addEventListener('change', (event) => {
    if (!event.target.closest('[data-slot="filters"]')) return;
    const filter = ['chapter', 'skill', 'duration', 'status'].includes(event.target.name)
      ? event.target.name
      : 'unknown';
    if (event.target.name === 'chapter') state.filters.chapterId = event.target.value;
    if (event.target.name === 'skill') state.filters.skill = event.target.value;
    if (event.target.name === 'duration') state.filters.duration = event.target.value;
    if (event.target.name === 'status') state.filters.status = event.target.value;
    trackEvent('learn_library_filter_changed', {
      filter,
      value: cleanParam(event.target.value, 'all'),
      level: state.catalog.level,
    });
    renderLibraryResults(root);
  }, { signal });

  root.addEventListener('keydown', (event) => {
    const activeTab = event.target.closest('[role="tab"]');
    if (!activeTab || !['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
    event.preventDefault();
    const tabs = [...root.querySelectorAll('[role="tab"]')];
    const rtl = getComputedStyle(activeTab).direction === 'rtl';
    const delta = event.key === 'ArrowRight' ? (rtl ? -1 : 1) : (rtl ? 1 : -1);
    const next = event.key === 'Home'
      ? tabs[0]
      : event.key === 'End'
        ? tabs.at(-1)
        : tabs[(tabs.indexOf(activeTab) + delta + tabs.length) % tabs.length];
    next.focus();
    next.click();
  }, { signal });
}

export async function mount(root, params = {}) {
  if (_supportPromptFrame) cancelAnimationFrame(_supportPromptFrame);
  _supportPromptFrame = 0;
  const showOnboardingSupportPrompt = consumeOnboardingSupportPrompt();
  _mountAbort?.abort();
  _mountAbort = new AbortController();
  const seq = ++_loadSeq;
  const tab = selectedTab(params);
  state = {
    params: { ...params },
    tab,
    catalog: null,
    libraryItems: [],
    filters: {
      collection: cleanParam(params.collection, 'all'),
      chapterId: cleanParam(params.chapter || params.chapterId, 'all'),
      skill: cleanParam(params.skill, 'all'),
      duration: cleanParam(params.duration, 'all'),
      status: cleanParam(params.status, 'all'),
    },
  };
  root.innerHTML = shellHTML(tab);
  bindEvents(root);

  const prefs = await loadLearnerProfilePrefs({ timeoutMs: 6000 });
  if (seq !== _loadSeq || !root.isConnected) return;
  const uiLanguage = getLang() || 'es';
  const targetLanguage = cleanParam(params.lang || params.targetLanguage || prefs?.targetLanguage, uiLanguage === 'en' ? 'es' : 'en');
  const nativeLanguage = cleanParam(params.nativeLanguage || prefs?.nativeLanguage, uiLanguage);
  const level = normalizeLevel(params.level || prefs?.level || 'A0');

  try {
    const response = await api(catalogQuery({ language: targetLanguage, nativeLanguage, level }), {
      method: 'GET',
      signal: _mountAbort.signal,
    });
    if (seq !== _loadSeq || !root.isConnected) return;
    state.catalog = normalizeCourseCatalogV3(response, {
      requestedLevel: level,
      targetLanguage,
      nativeLanguage,
    });
    state.libraryItems = courseLibraryItemsV3(state.catalog, response?.library || response?.pack?.library);
    state.courseState = response?.courseState || null;
    renderOverview(root);
    renderBetaAnnouncement(root);
    renderLevels(root);
    renderActivePanel(root);
    if (_restoreLevelFocus === state.catalog.level) {
      _restoreLevelFocus = '';
      requestAnimationFrame(() => {
        root.querySelector(`[data-act="level"][data-level="${state.catalog.level}"]`)?.focus({ preventScroll: true });
      });
    }
    if (showOnboardingSupportPrompt) {
      // Let the router finish its route announcement/focus pass before opening
      // the modal. The signal was already consumed, so remounts cannot repeat it.
      _supportPromptFrame = requestAnimationFrame(() => {
        _supportPromptFrame = 0;
        if (seq === _loadSeq && root.isConnected) {
          maybeShowSupportPrompt('onboarding_complete');
        }
      });
    }
  } catch (error) {
    if (error?.name === 'AbortError' || seq !== _loadSeq || !root.isConnected) return;
    const errorCode = String(error?.body?.error || '');
    if ([
      'course_v3_language_unavailable',
      'course_v3_pair_unavailable',
      'course_v3_content_unpublished',
    ].includes(errorCode)) {
      renderUnavailableCourse(root, errorCode);
      return;
    }
    const body = root.querySelector('[data-slot="body"]');
    body.setAttribute('aria-busy', 'false');
    body.innerHTML = '';
    const errorState = createErrorState({
      title: tr('learn.loadFailedTitle', 'Could not load your course'),
      message: tr('learn.loadFailedBody', 'Check your connection and try again. Your progress is safe.'),
      onRetry: () => mount(root, params),
      variant: 'centered',
    });
    body.appendChild(errorState);
  }
}

export function unmount() {
  if (_supportPromptFrame) cancelAnimationFrame(_supportPromptFrame);
  _supportPromptFrame = 0;
  _mountAbort?.abort();
  _mountAbort = null;
  _loadSeq += 1;
  state = null;
}
