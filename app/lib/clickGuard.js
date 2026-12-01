// Idempotency helpers for click handlers. Used across SPA views/components
// to prevent double-fires on rapid clicks, leaked listeners on re-mount, and
// race conditions between tap and an `state.busy` flag flipping.
//
// Every state-mutating button in the SPA should be wrapped with `guard` (or
// `once` for single-shot modal actions). The marketing site has an equivalent
// IIFE-attached `window.__habla_guard` at the top of script.js.

/**
 * Wrap an async click handler so the button is locked while the action runs.
 *
 * - Sets `disabled` and `aria-busy="true"` on entry.
 * - Awaits the handler.
 * - Restores both attributes in `finally`, even if the handler throws.
 * - Short-circuits if the button is already `disabled` (defends against keyboard
 *   `Enter` repeat or programmatic re-fires).
 *
 * Usage:
 *   btn.addEventListener('click', guard(async (e) => { await api(...); }));
 */
export function guard(handler) {
  return async function guardedClick(e) {
    const btn = e?.currentTarget;
    if (btn && btn.disabled) return;
    if (btn) {
      btn.disabled = true;
      btn.setAttribute('aria-busy', 'true');
    }
    try {
      return await handler.call(this, e);
    } finally {
      if (btn) {
        btn.disabled = false;
        btn.removeAttribute('aria-busy');
      }
    }
  };
}

/**
 * Wrap a click handler so it fires at most once. The button stays disabled
 * after the first invocation — caller is expected to either remove the button
 * (e.g. via `dlg.close()`) or accept it as permanently inert.
 *
 * Used for modal action buttons and single-use suggestion chips.
 */
export function once(handler) {
  let fired = false;
  return async function oncedClick(e) {
    if (fired) return;
    fired = true;
    const btn = e?.currentTarget;
    if (btn) {
      btn.disabled = true;
      btn.setAttribute('aria-busy', 'true');
    }
    try {
      return await handler.call(this, e);
    } finally {
      if (btn) btn.removeAttribute('aria-busy');
      // Leave `disabled` set — by design.
    }
  };
}

/**
 * Trailing-edge debounce. For cases without a stable button reference (e.g.
 * delegated handlers where the matched element changes between events).
 */
export function debounce(fn, ms = 300) {
  let timer = null;
  return function debounced(...args) {
    if (timer) clearTimeout(timer);
    timer = setTimeout(() => {
      timer = null;
      fn.apply(this, args);
    }, ms);
  };
}
