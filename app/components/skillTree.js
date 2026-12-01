// Skill Tree — Duolingo-style zig-zag path of lesson nodes.
//
// Reads:
//   - /api/plan       → units & lessons
//   - /api/lessons    → progress map (completed / in_progress / null)
//
// Renders a vertical SVG with one node per lesson. Nodes alternate left/right
// to evoke a winding path. Three visual states:
//   - completed: filled with brand color, check icon
//   - current:   pulsing ring, lesson icon highlighted
//   - locked:    muted, lock icon, no pointer events
//
// Public API:
//   const tree = createSkillTree({ onSelectLesson, plan, progress });
//   container.appendChild(tree.el);
//   tree.update({ plan, progress });

import { staggerCards } from '../lib/motion.js';
import { trackEvent } from '../lib/analytics.js';
import { nonCritical } from '../lib/errors.js';
import { t } from '/i18n/index.js';
import { navigate } from '../router.js';

const LESSON_TYPE_ICON = {
  conversation:  'fa-comments',
  grammar:       'fa-spell-check',
  vocab:         'fa-book',
  roleplay:      'fa-masks-theater',
  pronunciation: 'fa-microphone-lines',
  culture:       'fa-globe',
};

// Lay out lessons on a sinusoidal-ish path within their unit's column.
// Returns [{ x, y, side }, ...] in SVG units (column is 280px wide).
function layoutLessons(count, opts = {}) {
  const colWidth = opts.colWidth ?? 280;
  const nodeStride = opts.stride ?? 110; // vertical px between nodes
  const offset = (colWidth / 2) - 40; // amplitude of zig-zag
  const cx = colWidth / 2;
  const out = [];
  for (let i = 0; i < count; i++) {
    // Phase 0..3 mapped to offsets right-far → right → left → left-far
    const phase = i % 4;
    const dx = phase === 0 ? 0
            : phase === 1 ? offset
            : phase === 2 ? 0
            : -offset;
    const x = cx + dx;
    const y = 24 + i * nodeStride;
    out.push({ x, y, side: dx > 0 ? 'right' : dx < 0 ? 'left' : 'center' });
  }
  return out;
}

function pathBetween(a, b) {
  // Smooth cubic between two nodes for a Duolingo-ish curve.
  const dx = (b.x - a.x);
  const dy = (b.y - a.y);
  const cp1x = a.x + dx * 0.05;
  const cp1y = a.y + dy * 0.55;
  const cp2x = a.x + dx * 0.95;
  const cp2y = a.y + dy * 0.45;
  return `M ${a.x} ${a.y} C ${cp1x} ${cp1y}, ${cp2x} ${cp2y}, ${b.x} ${b.y}`;
}

function nodeStateFor(lessonId, progress, isFirstUncompleted) {
  const p = progress?.[lessonId];
  if (p?.status === 'completed') return 'completed';
  if (isFirstUncompleted)        return 'current';
  return 'locked';
}

function nodeIconHTML(lesson, state) {
  if (state === 'completed') return `<i class="fa-solid fa-check"></i>`;
  if (state === 'locked')    return `<i class="fa-solid fa-lock"></i>`;
  const icon = LESSON_TYPE_ICON[lesson.type] || 'fa-graduation-cap';
  return `<i class="fa-solid ${icon}"></i>`;
}

function unitColorAt(idx) {
  const palette = ['#4361ee', '#4895ef', '#a855f7', '#f72585', '#f59e0b', '#06b6d4'];
  return palette[idx % palette.length];
}

export function createSkillTree(opts = {}) {
  const root = document.createElement('div');
  root.className = 'skill-tree';

  let onSelect = opts.onSelectLesson || (() => {});
  let _plan = opts.plan || null;
  let _progress = opts.progress || {};
  let _courseState = opts.courseState || null;

  function findFirstUncompleted(units) {
    const preferredId = String(_courseState?.currentLessonId || _courseState?.currentLesson?.id || '');
    if (preferredId) {
      const exists = units.some((unit, ui) => (unit.lessons || []).some((lesson, li) => (
        String(lesson.id || `u${ui}l${li}`) === preferredId
      )));
      if (exists) return preferredId;
    }
    let target = null;
    for (let ui = 0; ui < units.length; ui++) {
      const u = units[ui];
      for (let li = 0; li < (u.lessons || []).length; li++) {
        const lesson = u.lessons[li];
        const id = lesson.id || `u${ui}l${li}`;
        if (_progress?.[id]?.status !== 'completed') {
          if (!target) target = id;
        }
      }
    }
    return target;
  }

  function renderUnit(unit, unitIdx, firstUncompletedId) {
    const lessons = unit.lessons || [];
    const layout = layoutLessons(lessons.length);
    const height = layout.length ? layout[layout.length - 1].y + 80 : 200;
    const color = unitColorAt(unitIdx);

    const completedCount = lessons.filter((l, li) => {
      const id = l.id || `u${unitIdx}l${li}`;
      return _progress?.[id]?.status === 'completed';
    }).length;
    const totalCount = lessons.length;
    const pct = totalCount ? Math.round((completedCount / totalCount) * 100) : 0;

    const wrap = document.createElement('section');
    wrap.className = 'skill-unit';
    wrap.style.setProperty('--unit-color', color);
    wrap.dataset.unitIndex = String(unitIdx);
    wrap.innerHTML = `
      <header class="skill-unit-head">
        <div class="skill-unit-mark" aria-hidden="true">
          <span class="skill-unit-num">${unitIdx + 1}</span>
        </div>
        <div class="skill-unit-text">
          <h2 class="skill-unit-title">${escapeHtml(unit.title || `Unit ${unitIdx + 1}`)}</h2>
          <p class="skill-unit-sub">${escapeHtml(unit.description || '')}</p>
          <div class="skill-unit-progress">
            <span class="skill-unit-progress-bar"><span style="width:${pct}%"></span></span>
            <span class="skill-unit-progress-label">${completedCount}/${totalCount}</span>
          </div>
        </div>
      </header>
      <div class="skill-unit-tree">
        <svg class="skill-paths" viewBox="0 0 280 ${height}" width="280" height="${height}" aria-hidden="true">
          <defs>
            <linearGradient id="path-grad-${unitIdx}" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stop-color="${color}" stop-opacity="0.45"/>
              <stop offset="100%" stop-color="${color}" stop-opacity="0.15"/>
            </linearGradient>
          </defs>
          ${layout.slice(1).map((p, i) => `
            <path d="${pathBetween(layout[i], p)}" stroke="url(#path-grad-${unitIdx})" stroke-width="6" fill="none" stroke-linecap="round" stroke-dasharray="2 12"/>
          `).join('')}
        </svg>
        <ol class="skill-nodes" style="height:${height}px">
          ${lessons.map((lesson, li) => {
            const id = lesson.id || `u${unitIdx}l${li}`;
            const state = nodeStateFor(id, _progress, id === firstUncompletedId);
            const pos = layout[li];
            const aria = state === 'locked' ? 'aria-disabled="true"' : '';
            const topicLabel = lesson.curriculum?.topicTitle || lesson.topicTitle || '';
            return `
              <li class="skill-node skill-node-${state}" style="left:${pos.x - 32}px; top:${pos.y - 32}px"
                  data-lesson-id="${id}" data-unit="${unitIdx}" data-lesson="${li}" data-state="${state}" ${aria}>
                <button type="button" class="skill-node-btn" tabindex="${state === 'locked' ? '-1' : '0'}"
                        ${state === 'current' ? 'data-roadmap-current aria-current="step"' : ''}
                        aria-label="${escapeHtml(lesson.title || 'Lesson')}">
                  <span class="skill-node-glow" aria-hidden="true"></span>
                  <span class="skill-node-icon">${nodeIconHTML(lesson, state)}</span>
                </button>
                <span class="skill-node-label">${escapeHtml(lesson.title || `Lesson ${li + 1}`)}</span>
                ${topicLabel ? `<span class="skill-node-topic">${escapeHtml(topicLabel)}</span>` : ''}
              </li>
            `;
          }).join('')}
        </ol>
      </div>
    `;
    return wrap;
  }

  function rerender() {
    if (!_plan) {
      root.innerHTML = `
        <div class="skill-tree-empty">
          <i class="fa-solid fa-seedling"></i>
          <h3>${t('skillTree.empty.title') || 'No plan yet'}</h3>
          <p>${t('skillTree.empty.body') || 'Generate your personalized path to unlock the tree.'}</p>
          <button type="button" class="btn btn-primary" data-act="create-plan">${t('plan.create') || 'Create plan'}</button>
        </div>
      `;
      return;
    }
    const units = Array.isArray(_plan.units) ? _plan.units : [];
    if (!units.length) {
      root.innerHTML = `
        <div class="skill-tree-empty">
          <i class="fa-solid fa-seedling"></i>
          <h3>${t('skillTree.empty.title') || 'No lessons yet'}</h3>
        </div>
      `;
      return;
    }
    const firstUncompletedId = findFirstUncompleted(units);
    root.innerHTML = '';
    units.forEach((u, idx) => {
      root.appendChild(renderUnit(u, idx, firstUncompletedId));
    });
    // Stagger-reveal the units (cards) — feels alive on first paint.
    staggerCards(root, { stagger: 0.08, fromY: 18, duration: 0.5 })
      .catch((err) => nonCritical(err, 'skillTree.stagger'));
    trackEvent('skill_tree_view', { units: units.length });
  }

  root.addEventListener('click', (e) => {
    // Empty-state CTA — only present when there's no plan. Routes to the
    // onboarding flow which is the same place plan.js sends users when its
    // own empty state is shown.
    const createBtn = e.target.closest('[data-act="create-plan"]');
    if (createBtn) {
      trackEvent('skill_tree_create_plan');
      navigate('onboarding');
      return;
    }

    const node = e.target.closest('.skill-node');
    if (!node) return;
    const state = node.dataset.state;
    if (state === 'locked') {
      trackEvent('skill_tree_node_locked', { unit: node.dataset.unit, lesson: node.dataset.lesson });
      // Subtle wiggle on the locked node so the user feels feedback.
      node.animate(
        [{ transform: 'translateX(0)' }, { transform: 'translateX(-4px)' }, { transform: 'translateX(4px)' }, { transform: 'translateX(0)' }],
        { duration: 240, easing: 'ease-out' }
      );
      return;
    }
    const lessonId = node.dataset.lessonId;
    const unitIdx = Number(node.dataset.unit) || 0;
    const lessonIdx = Number(node.dataset.lesson) || 0;
    trackEvent('skill_tree_node_tap', { state, lessonId });
    onSelect({ lessonId, unitIndex: unitIdx, lessonIndex: lessonIdx, state });
  });

  // Auto-paint on construction so callers can `appendChild(el)` without
  // remembering to call `update()`. Previously the tree mounted as an empty
  // <div> and only painted if a caller happened to invoke update() — most
  // call sites (home.js#renderTree) didn't, so the section sat blank.
  rerender();

  return {
    el: root,
    update({ plan, progress, courseState }) {
      if (plan !== undefined) _plan = plan;
      if (progress !== undefined) _progress = progress;
      if (courseState !== undefined) _courseState = courseState;
      rerender();
    },
    rerender,
    focusCurrent({ scroll = true } = {}) {
      const target = root.querySelector('[data-roadmap-current]') || root.querySelector('.skill-node-btn:not([tabindex="-1"])');
      if (!target) return false;
      try { target.focus({ preventScroll: true }); } catch { target.focus?.(); }
      if (scroll) {
        const reduced = document.documentElement.dataset.motion === 'reduced'
          || window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
        target.scrollIntoView?.({ block: 'center', inline: 'nearest', behavior: reduced ? 'auto' : 'smooth' });
      }
      return true;
    },
  };
}

function escapeHtml(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  })[c]);
}
