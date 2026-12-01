// Plan view — render units → lessons tree with real completion %.
import { api } from '../api.js';
import { skeletonHTML } from '../components/skeleton.js';
import { createErrorState } from '../components/errorState.js';
import { t } from '/i18n/index.js';
import { navigate } from '../router.js';
import { languageIcon } from '../components/svgIcon.js';

let _plan = null;
let _progress = null;
let _mountAbort = null;
let _loadSeq = 0;

function shellHTML() {
  return `
    <div class="plan-shell tw:mx-auto tw:w-full tw:max-w-6xl tw:min-w-0">
      <header class="plan-header glass">
        <div class="plan-flag" data-slot="flag" aria-hidden="true">${languageIcon('en')}</div>
        <div class="plan-meta">
          <h1 data-slot="title" data-i18n="plan.title">Your plan</h1>
          <p class="muted" data-slot="summary"></p>
        </div>
        <div class="plan-completion" aria-live="polite">
          <strong data-slot="pct">0%</strong>
          <span data-i18n="plan.completed">Completed</span>
        </div>
      </header>
      <div class="plan-empty" hidden>
        <p data-i18n="plan.noPlan">No plan yet.</p>
        <button type="button" class="btn btn-primary" data-act="create" data-i18n="plan.create">Create plan</button>
      </div>
      <section class="plan-start-card" data-slot="beginner-start" hidden></section>
      <details class="plan-catalog" open>
      <summary class="btn btn-ghost" data-i18n="plan.browseLessons">Browse lessons</summary>
      <div class="plan-units">
        ${skeletonHTML({ kind: 'block', count: 3, height: '120px' })}
      </div></details>
    </div>`;
}

function renderUnits(plan, progressMap, host) {
  if (!plan?.units?.length) { host.innerHTML = ''; return; }
  host.innerHTML = plan.units.map((u, i) => {
    const lessons = (u.lessons || []).map((l, j) => {
      const lessonId = l.id || `u${i}l${j}`;
      const curriculum = l.curriculum || {};
      const canDo = Array.isArray(curriculum.canDo) ? curriculum.canDo[0] : '';
      const skills = Array.isArray(curriculum.skillTargets) ? curriculum.skillTargets.slice(0, 3) : [];
      const missions = curriculum.missionRequirements || l.missionRequirements || {};
      const status = progressMap[lessonId]?.status || 'not_started';
      const statusBadge = status === 'completed'
        ? `<span class="lesson-status completed"><i class="fa-solid fa-circle-check"></i> ${t('plan.completed') || 'Completed'}</span>`
        : status === 'in_progress'
          ? `<span class="lesson-status in-progress"><i class="fa-solid fa-clock"></i> ${t('plan.inProgress') || 'In progress'}</span>`
          : '';
      const ctaLabel = status === 'completed' ? (t('plan.review') || 'Review')
                     : status === 'in_progress' ? (t('plan.continue') || 'Continue')
                     : (t('plan.startLesson') || 'Start');
      return `
        <li class="lesson-card glass ${status}" data-unit="${i}" data-lesson="${j}" data-lesson-id="${lessonId}">
          <div class="lesson-meta">
            <span class="lesson-type">${l.type || ''}</span>
            <span class="lesson-time">${l.estimatedMinutes || 0} min</span>
            ${statusBadge}
          </div>
          <h3>${escapeHtml(l.title || '')}</h3>
          <p class="muted">${escapeHtml(l.description || '')}</p>
          ${curriculum.topicId && plan.level !== 'A0' ? `
            <div class="lesson-curriculum">
              <span class="lesson-topic"><i class="fa-solid fa-route" aria-hidden="true"></i>${escapeHtml(curriculum.topicTitle || curriculum.topicId)}</span>
              ${canDo ? `<span class="lesson-can-do">${escapeHtml(canDo)}</span>` : ''}
              ${skills.length ? `<span class="lesson-skills">${skills.map((skill) => escapeHtml(skill)).join(' / ')}</span>` : ''}
              <span class="lesson-missions">${escapeHtml(`Missions: lesson ${missions.lesson ?? 1}, voice ${missions.voice ?? 1}, practice ${missions.practice ?? 1}`)}</span>
            </div>` : ''}
          <button type="button" class="btn btn-primary btn-sm" data-act="start" data-unit="${i}" data-lesson="${j}" data-lesson-id="${lessonId}">${ctaLabel}</button>
        </li>`;
    }).join('');
    return `<details class="plan-unit" ${i === 0 ? 'open' : ''}>
      <summary>
        <span class="unit-num">${String(i + 1).padStart(2, '0')}</span>
        <span class="unit-title">${escapeHtml(u.title || '')}</span>
        <span class="unit-time">${u.estimatedHours || 0}h</span>
      </summary>
      <p class="unit-desc muted">${escapeHtml(u.description || '')}</p>
      <ul class="lesson-grid">${lessons}</ul>
    </details>`;
  }).join('');
}

function escapeHtml(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  })[c]);
}

export async function mount(root) {
  _mountAbort?.abort();
  _mountAbort = new AbortController();
  const { signal } = _mountAbort;
  const loadSeq = ++_loadSeq;
  root.innerHTML = shellHTML();
  const empty = root.querySelector('.plan-empty');
  const host = root.querySelector('.plan-units');

  // Fetch plan + lesson progress in parallel. Distinguish "fetch failed"
  // (network/server) from "no plan exists" — the existing code conflated
  // them, so an offline user got pushed to onboarding instead of a retry.
  let planResp, lessonsResp;
  let fetchError = null;
  try {
    [planResp, lessonsResp] = await Promise.all([
      api('/api/plan',    { method: 'GET' }),
      api('/api/lessons', { method: 'GET' }),
    ]);
  } catch (e) {
    // 404 is "no plan yet" — fall through to the empty CTA. Anything else
    // is a real error.
    if (e?.status !== 404) {
      fetchError = e;
    }
  }
  if (signal.aborted || loadSeq !== _loadSeq) return;

  if (fetchError) {
    host.innerHTML = '';
    const errEl = createErrorState({
      title: t('plan.loadFailedTitle') || 'Could not load your plan',
      message: t('plan.loadFailedBody') || 'Check your connection and try again.',
      onRetry: () => mount(root),
      variant: 'centered',
    });
    host.appendChild(errEl);
    return;
  }

  _plan = planResp?.plan || null;
  _progress = lessonsResp?.progress || {};

  if (!_plan) {
    host.innerHTML = '';
    empty.hidden = false;
    root.querySelector('[data-act="create"]').addEventListener('click', () => navigate('onboarding'));
    return;
  }
  const beginner = _plan.level === 'A0';
  root.querySelector('.plan-shell').dataset.beginner = String(beginner);
  root.querySelector('[data-slot="title"]').textContent = beginner ? t('learn.beginnerTitle') : _plan.title || t('plan.title');
  root.querySelector('[data-slot="summary"]').textContent = beginner ? t('learn.beginnerSubtitle') : _plan.summary || '';
  root.querySelector('[data-slot="flag"]').innerHTML = languageIcon(_plan.targetLanguage || 'en');
  const pct = Math.round((lessonsResp?.completionPct || 0) * 100);
  root.querySelector('[data-slot="pct"]').textContent = `${pct}%`;
  renderUnits(_plan, _progress, host);

  host.addEventListener('click', (e) => {
    const tBtn = e.target.closest('[data-act="start"]');
    if (!tBtn) return;
    const u = +tBtn.dataset.unit;
    const l = +tBtn.dataset.lesson;
    const lesson = _plan.units[u].lessons[l];
    const lessonId = tBtn.dataset.lessonId;
    const curriculum = lesson.curriculum || null;
    navigate('talk', {
      mode: 'text',
      lang: _plan.targetLanguage,
      nativeLanguage: _plan.nativeLanguage,
      level: _plan.level,
      lessonId,
      ...(curriculum?.topicId ? { topicId: curriculum.topicId } : {}),
      unit: String(u),
      lesson: String(l),
    });
  }, { signal });

  if (beginner) {
    // Today and the course entry share the server's review, prerequisite and
    // active-session policy. A read failure keeps the existing catalog usable.
    try {
      const response = await api(`/api/next-action?language=${encodeURIComponent(_plan.targetLanguage)}`, { method: 'GET' });
      if (signal.aborted || loadSeq !== _loadSeq) return;
      const action = response?.action;
      const href = action?.primary?.href || action?.href || '';
      if (!/^#[a-z][a-z-]*(?:\?|$)/.test(href)) return;
      const localized = (value, field) => value?.[`${field}Key`] ? t(value[`${field}Key`], value[`${field}Vars`] || {}) : value?.[field] || '';
      const minutes = Number(action.estimatedMinutes);
      const slot = root.querySelector('[data-slot="beginner-start"]');
      slot.innerHTML = `
        <span class="plan-start-label">${escapeHtml(t('learn.beginnerGoal'))}</span>
        <h2>${escapeHtml(localized(action, 'title'))}</h2>
        <p>${escapeHtml(localized(action, 'sub'))}</p>
        ${Number.isFinite(minutes) && minutes > 0 ? `<span class="plan-start-time">${Math.ceil(minutes)} min</span>` : ''}
        <a class="btn btn-primary" href="${escapeHtml(href)}">${escapeHtml(localized(action.primary, 'label') || t('learn.startLesson'))}</a>`;
      slot.hidden = false;
      root.querySelector('.plan-catalog').open = false;
    } catch { /* The lesson catalog remains the recovery path. */ }
  }
}

export function unmount() { _loadSeq += 1; _mountAbort?.abort(); _mountAbort = null; }
