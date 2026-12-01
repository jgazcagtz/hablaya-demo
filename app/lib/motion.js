// Motion library wrapper — native Web Animations for core interaction motion,
// with tsParticles confetti loaded lazily as an optional celebration extra.
// Route, feedback, XP, and theme motion remains available offline.
//
// Honors `prefers-reduced-motion: reduce` and the in-app motion preference —
// optional celebrations and non-essential transitions are skipped.
//
// Core effects use native Web Animations; confetti is the only optional CDN
// enhancement and never gates learner feedback or navigation.
//
// Usage:
//   import { celebrate, floatXP, staggerCards, pageEnter } from './motion.js';
//   floatXP(10, document.querySelector('.streak-chip'));
//   celebrate({ kind: 'lesson_complete' });

import { prefersReducedMotion as reduceMotion } from './motionPreference.js';

let _confettiPromise = null;

function motionToken(name, fallback) {
  if (typeof getComputedStyle !== 'function' || typeof document === 'undefined') return fallback;
  return getComputedStyle(document.documentElement).getPropertyValue(name).trim() || fallback;
}

function motionDuration(name, fallback) {
  const value = motionToken(name, '');
  if (!value) return fallback;
  if (value.endsWith('ms')) return Number.parseFloat(value) || fallback;
  if (value.endsWith('s')) return (Number.parseFloat(value) || (fallback / 1000)) * 1000;
  return fallback;
}

async function loadConfetti() {
  if (!_confettiPromise) {
    _confettiPromise = import('@tsparticles/confetti').then((m) => m.confetti || m.default || m).catch(() => null);
  }
  return _confettiPromise;
}

function animateNative(element, keyframes, options, onFinish) {
  if (!element || typeof element.animate !== 'function') {
    onFinish?.();
    return null;
  }
  const animation = element.animate(keyframes, options);
  if (onFinish) {
    animation.addEventListener?.('finish', onFinish, { once: true });
    animation.addEventListener?.('cancel', onFinish, { once: true });
    if (!animation.addEventListener) animation.onfinish = onFinish;
  }
  return animation;
}

/**
 * Float a "+N XP" chip up from an anchor element and fade out.
 * Falls back to a brief opacity flash on the anchor when motion is reduced.
 * @param {number|string} amount  e.g. 10 or "+10 XP"
 * @param {HTMLElement} [anchorEl] Where to anchor the chip (defaults to viewport center)
 * @param {object} [opts] { color, duration }
 */
export async function floatXP(amount, anchorEl, opts = {}) {
  const text = typeof amount === 'number' ? `+${amount} XP` : String(amount);
  const color = opts.color || 'var(--success, #4ade80)';
  const duration = opts.duration ?? motionDuration('--motion-duration-cinematic', 600) * 2;

  if (reduceMotion()) return;

  const chip = document.createElement('div');
  chip.className = 'xp-float';
  chip.textContent = text;
  chip.style.cssText = `
    position: fixed; pointer-events: none; z-index: 9999;
    font-family: var(--font-display, 'Bricolage Grotesque', system-ui, sans-serif);
    font-weight: 800; font-size: 18px; letter-spacing: 0.2px;
    color: ${color};
    text-shadow: 0 2px 12px rgba(0,0,0,0.4), 0 0 0 1px rgba(0,0,0,0.06);
    will-change: transform, opacity; opacity: 0;
  `;

  let x, y;
  if (anchorEl) {
    const r = anchorEl.getBoundingClientRect();
    x = r.left + r.width / 2;
    y = r.top + r.height / 2;
  } else {
    x = window.innerWidth / 2;
    y = window.innerHeight / 2;
  }
  chip.style.left = `${Math.round(x - 30)}px`;
  chip.style.top  = `${Math.round(y - 14)}px`;
  document.body.appendChild(chip);

  animateNative(
    chip,
    [
      { transform: 'translateY(0) scale(0.85)', opacity: 0 },
      { transform: 'translateY(-12px) scale(1.15)', opacity: 1, offset: 0.25 },
      { transform: 'translateY(-72px) scale(1)', opacity: 0 },
    ],
    { duration, easing: motionToken('--motion-ease-deliberate', 'cubic-bezier(0.34, 1.56, 0.64, 1)'), fill: 'forwards' },
    () => chip.remove(),
  );
}

/**
 * Confetti / cinematic celebration. Multiple presets keyed by `kind`.
 * @param {{ kind?: string, originX?: number, originY?: number }} [opts]
 */
export async function celebrate(opts = {}) {
  try {
    if (localStorage.getItem('habla.ui.accessibility.celebrations') === '0') return;
  } catch {}
  if (reduceMotion()) return;
  const confetti = await loadConfetti();
  if (!confetti || reduceMotion()) return;
  const kind = opts.kind || 'default';
  const x = (opts.originX ?? window.innerWidth / 2) / window.innerWidth;
  const y = (opts.originY ?? window.innerHeight * 0.4) / window.innerHeight;

  const presets = {
    default: {
      particleCount: 80, spread: 70, startVelocity: 35, ticks: 200,
      colors: ['#4361ee', '#4895ef', '#f72585', '#4ade80', '#ffd700'],
      origin: { x, y },
    },
    lesson_complete: {
      particleCount: 140, spread: 90, startVelocity: 45, ticks: 240,
      colors: ['#4361ee', '#4895ef', '#f72585', '#4ade80', '#ffd700', '#a855f7'],
      origin: { x: 0.5, y: 0.6 },
    },
    streak: {
      particleCount: 50, spread: 60, startVelocity: 30, ticks: 160,
      colors: ['#f59e0b', '#f72585', '#ffd700'],
      origin: { x, y },
      shapes: ['circle'],
    },
    levelup: {
      particleCount: 200, spread: 130, startVelocity: 55, ticks: 280,
      colors: ['#ffd700', '#4895ef', '#a855f7', '#f72585', '#4ade80'],
      origin: { x: 0.5, y: 0.5 },
    },
    badge: {
      particleCount: 60, spread: 80, startVelocity: 30, ticks: 180,
      colors: ['#ffd700', '#f59e0b', '#f72585'],
      origin: { x, y },
    },
  };
  const cfg = presets[kind] || presets.default;
  try { confetti(cfg); } catch {}
}

/**
 * Stagger-reveal the immediate children of a container (lesson cards, etc).
 * Uses native Web Animations so card feedback never waits on a remote library.
 * @param {HTMLElement|string} target  Element or selector.
 * @param {object} [opts] { stagger, fromY, duration }
 */
export async function staggerCards(target, opts = {}) {
  const root = typeof target === 'string' ? document.querySelector(target) : target;
  if (!root) return;
  const cards = Array.from(root.children).filter((el) => el.nodeType === 1);
  if (!cards.length) return;
  if (reduceMotion()) return;

  const stagger = opts.stagger ?? 0.06;
  const fromY = opts.fromY ?? 12;
  const duration = opts.duration ?? motionDuration('--motion-duration-base', 240) / 1000;

  cards.forEach((card, index) => {
    animateNative(
      card,
      [
        { transform: `translateY(${fromY}px)`, opacity: 0 },
        { transform: 'translateY(0)', opacity: 1 },
      ],
      { duration: duration * 1000, delay: index * stagger * 1000, easing: motionToken('--motion-ease-deliberate', 'cubic-bezier(0.22, 1, 0.36, 1)'), fill: 'backwards' },
    );
  });
}

/**
 * Subtle whole-view enter animation. Call from view mount() after first paint.
 * @param {HTMLElement} root  The view's root element.
 */
export async function pageEnter(root) {
  if (!root || reduceMotion()) return;
  animateNative(
    root,
    [{ opacity: 0, transform: 'translateY(8px)' }, { opacity: 1, transform: 'translateY(0)' }],
    { duration: motionDuration('--motion-duration-base', 240), easing: motionToken('--motion-ease-deliberate', 'cubic-bezier(0.22, 1, 0.36, 1)'), fill: 'backwards' },
  );
}

/**
 * Brief shake animation — used on error / wrong answer / heart loss.
 */
export async function shake(el, opts = {}) {
  if (!el || reduceMotion()) return;
  const intensity = opts.intensity ?? 6;
  animateNative(
    el,
    [
      { transform: 'translateX(0)' },
      { transform: `translateX(-${intensity}px)` },
      { transform: `translateX(${intensity}px)` },
      { transform: `translateX(-${intensity * 0.6}px)` },
      { transform: `translateX(${intensity * 0.6}px)` },
      { transform: 'translateX(0)' },
    ],
    { duration: motionDuration('--motion-duration-base', 240), easing: motionToken('--motion-ease-flow', 'ease-out') },
  );
}

/**
 * Smoothly cross-fade the document while swapping themes. Call BEFORE flipping
 * the data-theme attribute. Returns a promise that resolves once the swap is
 * visible, so callers can await it before touching things that depend on
 * theme tokens.
 *
 * When the View Transitions API is available, we upgrade the basic opacity
 * fade to a radial sweep originating from the toggle button — much more
 * delightful and tied to the user's pointer location. The fallback path is
 * the original cross-fade so older browsers still get a clean swap.
 */
export async function themeCrossfade(applyFn, originEvent) {
  const root = document.documentElement;
  if (reduceMotion()) { applyFn(); return; }

  // View Transitions path: radial reveal from the click position.
  if (document.startViewTransition && typeof CSS !== 'undefined' && CSS.supports?.('clip-path: circle(0)')) {
    // Set CSS variables for the sweep origin so the keyframe in style.css
    // knows where to start/end the circle. Defaults to centered if no event.
    let cx = window.innerWidth / 2;
    let cy = window.innerHeight / 2;
    const btn = originEvent?.currentTarget?.getBoundingClientRect?.()
             || originEvent?.target?.closest?.('button')?.getBoundingClientRect?.();
    if (btn) {
      cx = btn.x + btn.width / 2;
      cy = btn.y + btn.height / 2;
    }
    root.style.setProperty('--theme-sweep-cx', `${cx}px`);
    root.style.setProperty('--theme-sweep-cy', `${cy}px`);
    root.classList.add('theme-sweep');
    try {
      const tr = document.startViewTransition(() => applyFn());
      // The View Transition API exposes three promises: `ready`,
      // `updateCallbackDone`, and `finished`. When a transition is skipped
      // (e.g. another transition starts before this one settles, or a hash
      // navigation interrupts it), `ready` rejects with an AbortError
      // ("Transition was skipped"). We don't await `ready` here — but we
      // MUST attach a catch to it, otherwise the rejection is unhandled and
      // surfaces in devtools as an uncaught promise rejection. Same defensive
      // attach for `updateCallbackDone` so a synchronous throw inside
      // `applyFn()` doesn't escape either.
      tr.ready.catch(() => {});
      tr.updateCallbackDone.catch(() => {});
      await tr.finished.catch(() => {});
    } finally {
      root.classList.remove('theme-sweep');
      root.style.removeProperty('--theme-sweep-cx');
      root.style.removeProperty('--theme-sweep-cy');
    }
    return;
  }

  // Fallback: the original opacity cross-fade.
  root.classList.add('theme-fade');
  const fadeStep = motionDuration('--motion-duration-quick', 160);
  await new Promise((r) => setTimeout(r, fadeStep));
  applyFn();
  await new Promise((r) => setTimeout(r, fadeStep));
  root.classList.remove('theme-fade');
}
