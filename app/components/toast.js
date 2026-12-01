// Toast notifications. Stacked at top-right (top-center on mobile via CSS).
// Important/actionable notices survive transient bursts. Focus and hover pause
// timed notices; removing or dismissing a notice retires its timers once.
const ROOT_ID = 'toast-root';
const MAX_STACK = 3;
const notices = new WeakMap();

function ensureRoot() {
  let root = document.getElementById(ROOT_ID);
  if (!root) {
    root = document.createElement('div');
    root.id = ROOT_ID;
    root.setAttribute('aria-live', 'polite');
    root.setAttribute('aria-atomic', 'true');
    document.body.appendChild(root);
  }
  return root;
}

function trimStack(root) {
  const transient = [...root.querySelectorAll('.toast')].filter((el) => {
    const notice = notices.get(el);
    return notice && !notice.protected && !el.contains(document.activeElement);
  });
  transient.slice(0, Math.max(0, transient.length - MAX_STACK)).forEach((el) => {
    notices.get(el)?.dismiss('overflow', { immediate: true, notify: false });
  });
}

/**
 * Show a toast notification.
 * @param {string} message
 * @param {'info'|'success'|'error'} kind
 * @param {{ duration?: number, actions?: Array<{ label: string, onClick: () => void }>, onDismiss?: (reason: string) => void }} opts
 */
export function showToast(message, kind = 'info', opts = {}) {
  const { duration = 3500, actions = [], onDismiss } = opts;
  const root = ensureRoot();
  const el = document.createElement('div');
  el.className = `toast toast-${kind}`;
  el.role = kind === 'error' ? 'alert' : 'status';
  const icon = kind === 'error' ? 'fa-circle-exclamation'
             : kind === 'success' ? 'fa-circle-check' : 'fa-circle-info';
  const actionsHTML = actions.length
    ? `<div class="toast-actions">${actions.map((a, i) => `<button type="button" class="toast-action" data-action-i="${i}">${a.label}</button>`).join('')}</div>`
    : '';
  el.innerHTML = `
    <i class="fa-solid ${icon}" aria-hidden="true"></i>
    <span class="toast-msg"></span>
    ${actionsHTML}
    <button type="button" class="toast-close" data-i18n-aria="common.dismiss" aria-label="Dismiss">×</button>`;
  // The initialized document i18n observer translates this marker. Keeping
  // that browser dependency out of imports also lets non-DOM error helpers load.
  el.querySelector('.toast-msg').textContent = message;
  root.appendChild(el);
  let dismissTimer = null;
  let removeTimer = null;
  let enterFrame = null;
  let dismissed = false;
  let hovered = false;
  const clearTimers = () => {
    clearTimeout(dismissTimer);
    clearTimeout(removeTimer);
    if (enterFrame !== null) cancelAnimationFrame(enterFrame);
    dismissTimer = removeTimer = enterFrame = null;
  };
  const dismiss = (reason = 'dismissed', { immediate = false, notify = true } = {}) => {
    if (dismissed) return;
    dismissed = true;
    clearTimers();
    notices.delete(el);
    // A caller may remove the returned element directly after recovery.
    // Never run its former timeout callback against that retired notice.
    if (!el.isConnected) return;
    el.classList.remove('toast-in');
    el.classList.add('toast-out');
    if (immediate) el.remove();
    else removeTimer = setTimeout(() => { el.remove(); removeTimer = null; }, 250);
    if (notify) { try { onDismiss?.(reason); } catch {} }
  };
  const startTimer = () => {
    if (dismissed || dismissTimer || duration <= 0 || hovered || el.contains(document.activeElement)) return;
    dismissTimer = setTimeout(() => {
      dismissTimer = null;
      if (hovered || el.contains(document.activeElement)) return;
      dismiss('timeout');
    }, duration);
  };
  const pauseTimer = () => {
    if (!dismissTimer) return;
    clearTimeout(dismissTimer);
    dismissTimer = null;
  };

  notices.set(el, { protected: duration <= 0 || actions.length > 0, dismiss });
  trimStack(root);
  enterFrame = requestAnimationFrame(() => {
    enterFrame = null;
    if (!dismissed && el.isConnected) el.classList.add('toast-in');
  });
  startTimer();
  el.addEventListener('mouseenter', () => { hovered = true; pauseTimer(); });
  el.addEventListener('focusin', pauseTimer);
  el.addEventListener('mouseleave', () => { hovered = false; startTimer(); });
  el.addEventListener('focusout', () => queueMicrotask(() => { trimStack(root); startTimer(); }));

  el.addEventListener('click', (e) => {
    if (dismissed || !el.isConnected) return;
    if (e.target.closest('.toast-close')) { dismiss('close'); return; }
    const actBtn = e.target.closest('[data-action-i]');
    if (actBtn) {
      const i = +actBtn.dataset.actionI;
      const a = actions[i];
      if (a?.onClick) {
        try { a.onClick(); } catch {}
      }
      dismiss('action');
    }
  });

  return el;
}
