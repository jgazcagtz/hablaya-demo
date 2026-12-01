// Standardized error / empty-data state for views that fail to load.
//
// Use this everywhere a fetch can fail visibly to the user — keeps the look
// (icon, badge color, retry button) consistent across views and avoids each
// one inventing its own error UI.

import { t } from '/i18n/index.js';

function escapeHtml(s) {
  return String(s ?? '').replace(/[&<>"']/g, (ch) => (
    { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]
  ));
}

export function createErrorState({
  title,
  message,
  icon = 'fa-circle-exclamation',
  onRetry,
  retryLabel,
  variant = 'inline', // 'inline' | 'centered'
} = {}) {
  const resolvedTitle = title || t('common.errorTitle') || 'Could not load';
  const resolvedMessage = message || t('common.errorBody') || 'Something went wrong. Please try again.';
  const resolvedRetry = retryLabel || t('common.retry') || 'Retry';

  const el = document.createElement('div');
  el.className = `error-state error-state-${variant} glass`;
  el.setAttribute('role', 'alert');
  el.innerHTML = `
    <span class="error-state-icon" aria-hidden="true"><i class="fa-solid ${icon}"></i></span>
    <div class="error-state-body">
      <strong class="error-state-title">${escapeHtml(resolvedTitle)}</strong>
      <p class="error-state-msg">${escapeHtml(resolvedMessage)}</p>
    </div>
    ${onRetry ? `<button type="button" class="btn btn-ghost btn-sm error-state-retry"><i class="fa-solid fa-rotate-right" aria-hidden="true"></i> <span>${escapeHtml(resolvedRetry)}</span></button>` : ''}`;

  if (onRetry) {
    el.querySelector('.error-state-retry').addEventListener('click', async (ev) => {
      const btn = ev.currentTarget;
      if (btn.disabled) return;
      btn.disabled = true;
      btn.setAttribute('aria-busy', 'true');
      try { await onRetry(); }
      catch (e) { console.warn('[errorState] retry threw', e); }
      finally {
        btn.disabled = false;
        btn.removeAttribute('aria-busy');
      }
    });
  }
  return el;
}

// String form for innerHTML composition. No retry handler (caller wires it
// up after rendering).
export function errorStateHTML({
  title = 'Could not load',
  message = 'Something went wrong. Please try again.',
  icon = 'fa-circle-exclamation',
  variant = 'inline',
} = {}) {
  return `
    <div class="error-state error-state-${variant} glass" role="alert">
      <span class="error-state-icon" aria-hidden="true"><i class="fa-solid ${icon}"></i></span>
      <div class="error-state-body">
        <strong class="error-state-title">${escapeHtml(title)}</strong>
        <p class="error-state-msg">${escapeHtml(message)}</p>
      </div>
    </div>`;
}
