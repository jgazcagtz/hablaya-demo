// Friendly empty-state card for slots that legitimately have no data yet —
// e.g. a new user's streak (0), today's XP (0), badges (none), conversations
// (none). Renders a clear "no data, here's how to get some" message instead
// of a misleading zero that reads as a bug.
//
// Mirrors the shape of components/errorState.js so callers can swap between
// error and empty states with minimal code churn.

import { t } from '/i18n/index.js';

function escapeHtml(s) {
  return String(s ?? '').replace(/[&<>"']/g, (ch) => (
    { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]
  ));
}

// Font Awesome icon names follow `fa-<word>(-word)*`. Reject anything else to
// prevent callers from injecting arbitrary class names (or broken icons that
// render as the empty FA placeholder square).
const FA_ICON_RE = /^fa-[a-z0-9-]+$/;
function safeIcon(icon, fallback = 'fa-circle-info') {
  return (typeof icon === 'string' && FA_ICON_RE.test(icon)) ? icon : fallback;
}

export function createEmptyState({
  title,
  message,
  icon = 'fa-seedling',
  ctaLabel,
  ctaHref,
  ctaOnClick,
  variant = 'inline', // 'inline' | 'centered'
} = {}) {
  const resolvedTitle = title || t('common.emptyTitle') || 'Nothing here yet';
  const resolvedMessage = message || t('common.emptyBody') || 'Start a session to see this fill up.';
  const safe = safeIcon(icon, 'fa-seedling');

  const el = document.createElement('div');
  el.className = `empty-state empty-state-${variant} glass`;
  el.setAttribute('role', 'status');

  const cta = ctaLabel
    ? (ctaHref
        ? `<a href="${escapeHtml(ctaHref)}" class="btn btn-primary btn-sm empty-state-cta">${escapeHtml(ctaLabel)}</a>`
        : `<button type="button" class="btn btn-primary btn-sm empty-state-cta">${escapeHtml(ctaLabel)}</button>`)
    : '';

  el.innerHTML = `
    <span class="empty-state-icon" aria-hidden="true"><i class="fa-solid ${safe}"></i></span>
    <div class="empty-state-body">
      <strong class="empty-state-title">${escapeHtml(resolvedTitle)}</strong>
      <p class="empty-state-msg">${escapeHtml(resolvedMessage)}</p>
    </div>
    ${cta}`;

  if (ctaLabel && ctaOnClick && !ctaHref) {
    el.querySelector('.empty-state-cta').addEventListener('click', (ev) => {
      try { ctaOnClick(ev); } catch (e) { console.warn('[emptyState] cta handler threw', e); }
    });
  }
  return el;
}

// String form for innerHTML composition. CTA links/buttons rendered inline;
// for click handlers, use createEmptyState() instead.
export function emptyStateHTML({
  title = 'Nothing here yet',
  message = 'Start a session to see this fill up.',
  icon = 'fa-seedling',
  ctaLabel,
  ctaHref,
  variant = 'inline',
} = {}) {
  const safe = safeIcon(icon, 'fa-seedling');
  const cta = ctaLabel && ctaHref
    ? `<a href="${escapeHtml(ctaHref)}" class="btn btn-primary btn-sm empty-state-cta">${escapeHtml(ctaLabel)}</a>`
    : '';
  return `
    <div class="empty-state empty-state-${variant} glass" role="status">
      <span class="empty-state-icon" aria-hidden="true"><i class="fa-solid ${safe}"></i></span>
      <div class="empty-state-body">
        <strong class="empty-state-title">${escapeHtml(title)}</strong>
        <p class="empty-state-msg">${escapeHtml(message)}</p>
      </div>
      ${cta}
    </div>`;
}
