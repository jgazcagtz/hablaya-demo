// Mobile bottombar auto-hide on downward scroll.
//
// The fixed bottom nav (app.html:129 — .app-bottombar-2026) is always
// visible at ~64px tall, which covers the bottom of long lists (vocab
// review, conversation history) on small screens. iOS/Android browsers
// hide their own chrome on downward scroll; we mirror that behaviour for
// the in-app nav so the learner can read more content per swipe.
//
// Behaviour:
//   - Downward scroll past `THRESHOLD` px → add `is-hidden` class.
//   - Upward scroll OR top-of-page → remove the class.
//   - Mobile only — desktop gets the bottombar hidden by CSS anyway, so
//     adding/removing the class on desktop is a no-op cost-wise.
//   - Coarse pointers only. Mouse/keyboard layouts keep navigation stable.
//   - Honors both the device preference and HablaYa's device-local reduced
//     motion setting.
//   - Reveals before a bottom-nav item receives focus so keyboard users never
//     tab into a translated-off-screen control.
//   - Observes the ACTIVE scroller, not just the window: scroll events do not
//     bubble, but they DO propagate in the capture phase, so a single
//     document-level capture listener also sees inner scroller views
//     (.voice2-shell, .chat-shell-2026b history, lesson readers) whose
//     scrolling element is not the window. Per-view scroll offsets are
//     tracked so switching views re-baselines instead of misreading a big
//     jump as a downward scroll.
//
// The corresponding CSS (`.app-bottombar-2026.is-hidden { transform:
// translateY(100%); transition: transform .2s ease; }`) lives in style.css.

const THRESHOLD_PX = 12;
const MIN_TOP_PX = 60;

let _installed = false;

export function installBottombarAutoHide() {
  if (_installed) return;
  _installed = true;
  if (typeof window === 'undefined' || typeof document === 'undefined') return;

  const bar = document.querySelector('.app-bottombar-2026');
  if (!bar) return;

  // The view whose scroll events we are currently tracking, plus its last
  // scroll offset. Scroll positions are not comparable across different
  // scrollers, so a target switch re-baselines without hide/reveal side
  // effects (route changes already reveal via hashchange).
  let lastTarget = null;
  let lastY = 0;
  let ticking = false;

  const prefersReducedMotion = () => (
    document.documentElement.dataset.motion === 'reduced'
    || (typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches)
  );

  const usesCoarsePointer = () => (
    typeof matchMedia === 'function'
    && (matchMedia('(pointer: coarse)').matches || matchMedia('(any-pointer: coarse)').matches)
  );

  function reveal() {
    bar.classList.remove('is-hidden');
  }

  function mayAutoHide() {
    return usesCoarsePointer()
      && !prefersReducedMotion()
      && !bar.matches(':focus-within');
  }

  function scrollOffsetOf(target) {
    if (target === document || target === document.documentElement || target === window) {
      return window.scrollY || window.pageYOffset || 0;
    }
    if (target && typeof target.scrollTop === 'number') return target.scrollTop;
    return window.scrollY || window.pageYOffset || 0;
  }

  function update(target) {
    ticking = false;
    const y = scrollOffsetOf(target);
    if (!mayAutoHide()) {
      reveal();
      lastTarget = target;
      lastY = y;
      return;
    }
    if (target !== lastTarget) {
      // First event from a newly active scroller: re-baseline only.
      lastTarget = target;
      lastY = y;
      return;
    }
    // Always show near the top of the page so users on short pages don't
    // get a hidden bar they can't reveal.
    if (y < MIN_TOP_PX) {
      reveal();
    } else if (y - lastY > THRESHOLD_PX) {
      bar.classList.add('is-hidden');
    } else if (lastY - y > THRESHOLD_PX) {
      reveal();
    }
    lastY = y;
  }

  function onScroll(event) {
    if (ticking) return;
    ticking = true;
    const target = event?.target ?? document;
    requestAnimationFrame(() => update(target));
  }

  // Capture phase is required: scroll events never bubble, so the inner
  // scroller views (voice, chat history, lesson readers) are otherwise
  // invisible to a window- or bubble-phase listener.
  document.addEventListener('scroll', onScroll, { capture: true, passive: true });
  window.addEventListener('hashchange', reveal);
  window.addEventListener('habla:accessibility-change', reveal);
  window.addEventListener('pageshow', reveal);
  bar.addEventListener('focusin', reveal);
}
