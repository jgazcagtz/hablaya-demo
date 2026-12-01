// Native <dialog> wrapper with focus trap + ESC handling + focus restoration.
import { trapFocus } from '../lib/focusTrap.js';
import { guard } from '../lib/clickGuard.js';

let _idCounter = 0;

export function openModal({
  title,
  body,
  actions = [],
  dismissible = true,
  className = '',
  descriptionId = '',
  initialFocus = null,
  onClose = null,
  closeLabel = 'Close',
}) {
  // Remember the element that opened the modal so we can restore focus on
  // close. trapFocus() handles focus *while* the dialog is open; this is the
  // outer ring it can't see.
  const opener = (typeof document !== 'undefined' && document.activeElement instanceof HTMLElement)
    ? document.activeElement
    : null;

  const dlg = document.createElement('dialog');
  dlg.className = ['modal', ...String(className || '').split(/\s+/).filter((name) => /^[a-z0-9_-]+$/i.test(name))].join(' ');
  const titleId = `modal-title-${++_idCounter}`;
  const bodyId = `modal-body-${_idCounter}`;
  dlg.setAttribute('aria-labelledby', titleId);
  dlg.setAttribute('aria-describedby', descriptionId || bodyId);
  dlg.setAttribute('aria-modal', 'true');
  dlg.innerHTML = `
    <form method="dialog" class="modal-form glass">
      ${dismissible ? `<button type="button" class="modal-close" aria-label="Close" data-modal-close>&times;</button>` : ''}
      <h2 class="modal-title" id="${titleId}"></h2>
      <div class="modal-body" id="${bodyId}"></div>
      <div class="modal-actions"></div>
    </form>`;
  const closeButton = dlg.querySelector('[data-modal-close]');
  if (closeButton) closeButton.setAttribute('aria-label', String(closeLabel || 'Close'));
  dlg.querySelector('.modal-title').textContent = title || '';
  const bodyEl = dlg.querySelector('.modal-body');
  if (typeof body === 'string') bodyEl.textContent = body;
  else if (body) bodyEl.appendChild(body);
  if (bodyEl.querySelector('.placement-modal-body')) {
    dlg.classList.add('modal-placement');
  }
  const actionsEl = dlg.querySelector('.modal-actions');
  let closeReason = 'programmatic';
  dlg.closeWithReason = (reason = 'programmatic', returnValue = '') => {
    closeReason = String(reason || 'programmatic');
    try { dlg.close(returnValue); } catch {}
    queueMicrotask(cleanup);
  };
  let actionPending = false;
  const controlDisabledState = new WeakMap();
  const setActionPending = (pending) => {
    actionPending = pending;
    if (pending) {
      dlg.setAttribute('aria-busy', 'true');
      dlg.dataset.actionPending = 'true';
    } else {
      dlg.removeAttribute('aria-busy');
      delete dlg.dataset.actionPending;
    }
    dlg.querySelectorAll('.modal-actions button, [data-modal-close], .modal-body input, .modal-body select, .modal-body textarea, .modal-body button').forEach((control) => {
      if (pending) {
        controlDisabledState.set(control, control.disabled === true);
        control.disabled = true;
      } else {
        control.disabled = controlDisabledState.get(control) === true;
      }
    });
  };
  for (const a of actions) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = `btn ${a.kind === 'primary' ? 'btn-primary' : a.kind === 'danger' ? 'btn-danger' : 'btn-ghost'} ${String(a.className || '').split(/\s+/).filter((name) => /^[a-z0-9_-]+$/i.test(name)).join(' ')}`.trim();
    btn.textContent = a.label;
    if (a.id) btn.dataset.modalAction = String(a.id);
    if (a.disabled === true) btn.disabled = true;
    if (a.ariaDescribedby) btn.setAttribute('aria-describedby', String(a.ariaDescribedby));
    // `guard` disables the button while the (possibly async) onClick runs —
    // critical for destructive actions where a fast double-tap would otherwise
    // fire onClick twice. Restored after the action so non-closing buttons
    // remain usable; closing buttons are removed when dlg.close() fires.
    btn.addEventListener('click', guard(async () => {
      const lockDismissal = a.lockDismissalWhilePending === true;
      if (lockDismissal) setActionPending(true);
      let result;
      try { result = await a.onClick?.(); }
      finally {
        if (a.close !== false && result !== false) {
          closeReason = String(a.dismissReason || a.id || 'action');
          dlg.close();
          queueMicrotask(cleanup);
        }
        if (lockDismissal && dlg.open) setActionPending(false);
      }
    }));
    actionsEl.appendChild(btn);
  }
  document.body.appendChild(dlg);
  try {
    dlg.showModal();
  } catch (err) {
    // Older browsers without <dialog> support OR a dialog already in
    // showModal state would throw here. Surface it so the caller (e.g.
    // settings.js confirmSignOut) can fall back to a native confirm()
    // instead of failing silently.
    console.warn('[modal] showModal() failed; dialog will not be modal', err);
    dlg.removeAttribute('open');
  }

  // Trap focus only when the dialog actually entered modal state. This keeps
  // unsupported/failed showModal() paths from trapping focus in an invisible node.
  const release = dlg.open ? trapFocus(dlg) : () => {};
  if (dlg.open && initialFocus) {
    queueMicrotask(() => {
      const target = typeof initialFocus === 'string'
        ? dlg.querySelector(initialFocus)
        : (typeof initialFocus === 'function' ? initialFocus(dlg) : initialFocus);
      if (target instanceof HTMLElement && dlg.contains(target) && !target.hasAttribute('disabled')) {
        try { target.focus(); } catch {}
      }
    });
  }

  // Single cleanup path — runs at most once. Some browser builds (notably
  // certain headless Chromium versions) don't reliably fire the 'close'
  // event for programmatic dlg.close(), so we also invoke cleanup directly
  // from the X-button / backdrop handlers below. Idempotent via the guard.
  let cleaned = false;
  function cleanup() {
    if (cleaned) return;
    cleaned = true;
    release();
    if (dlg.parentNode) dlg.remove();
    try { onClose?.({ reason: closeReason, returnValue: dlg.returnValue || '' }); } catch {}
    // Restore focus to whatever opened the modal so keyboard users land back
    // where they were. If the opener was removed from the DOM (e.g. a modal
    // triggered a full re-render of the view), fall back to the first
    // focusable element inside the active view, then to <body>, so keyboard
    // and screen-reader users never get stranded with focus on nothing.
    let restored = false;
    if (opener && typeof opener.focus === 'function' && document.contains(opener)) {
      try { opener.focus(); restored = true; } catch {}
    }
    if (!restored) {
      const root = document.querySelector('main, #app-shell, #main-app') || document.body;
      const fallback = root.querySelector(
        'a[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'
      );
      try { (fallback || document.body).focus?.(); } catch {}
    }
  }

  // Block ESC for non-dismissible dialogs and while a protected action is pending.
  dlg.addEventListener('cancel', (e) => {
    if (!dismissible || actionPending) e.preventDefault();
    else closeReason = 'escape';
  });

  // X close button + backdrop click. Both only wire when the modal is
  // dismissible. The X is rendered inside the form (above); a click on the
  // <dialog> element directly (i.e. not on the form) means the user clicked
  // the backdrop padding around it.
  if (dismissible) {
    dlg.addEventListener('click', (e) => {
      if (actionPending) {
        e.preventDefault();
        return;
      }
      if (e.target instanceof HTMLElement && e.target.closest('[data-modal-close]')) {
        e.preventDefault();
        closeReason = 'close_button';
        try { dlg.close(); } catch {}
        cleanup();
        return;
      }
      // Backdrop click — the form fills the centered area; clicks on the
      // <dialog> itself are clicks on the gutter around the form.
      if (e.target === dlg) {
        closeReason = 'backdrop';
        try { dlg.close(); } catch {}
        cleanup();
      }
    });
  }

  // ESC relies on the native close event. Programmatic and action paths also
  // schedule the idempotent cleanup fallback for browser builds that omit it.
  dlg.addEventListener('close', cleanup, { once: true });
  return dlg;
}
