// Focus trap for modals and dialogs.
// Captures the previously-focused element, traps Tab/Shift-Tab inside the
// container, restores focus on release.

const FOCUSABLE = [
  'a[href]',
  'button:not([disabled])',
  'input:not([disabled]):not([type="hidden"])',
  'select:not([disabled])',
  'textarea:not([disabled])',
  '[tabindex]:not([tabindex="-1"])',
  '[contenteditable="true"]',
].join(',');

function focusables(container) {
  return Array.from(container.querySelectorAll(FOCUSABLE)).filter((el) => {
    return el.offsetParent !== null && !el.hasAttribute('aria-hidden');
  });
}

/**
 * Activate a focus trap on a container.
 * @param {HTMLElement} container
 * @returns {() => void} release function (restores previous focus)
 */
export function trapFocus(container) {
  if (!container) return () => {};
  const previouslyFocused = document.activeElement;

  // Move focus to the first focusable inside the container.
  const items = focusables(container);
  const first = items[0];
  if (first) first.focus();
  else container.focus?.();

  function onKey(e) {
    if (e.key !== 'Tab') return;
    const list = focusables(container);
    if (!list.length) return;
    const firstEl = list[0];
    const lastEl = list[list.length - 1];
    if (e.shiftKey) {
      if (document.activeElement === firstEl) {
        e.preventDefault();
        lastEl.focus();
      }
    } else {
      if (document.activeElement === lastEl) {
        e.preventDefault();
        firstEl.focus();
      }
    }
  }
  container.addEventListener('keydown', onKey);

  return function release() {
    container.removeEventListener('keydown', onKey);
    if (previouslyFocused && typeof previouslyFocused.focus === 'function') {
      try { previouslyFocused.focus(); } catch {}
    }
  };
}
