import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';

const autoHide = () => readFileSync('app/lib/bottombarAutoHide.js', 'utf8');
const styles = () => readFileSync('style.css', 'utf8');

describe('bottombar auto-hide and shell height contract', () => {
  it('observes inner scrollers via a capture-phase document scroll listener', () => {
    const js = autoHide();
    // Scroll events do not bubble; only the capture phase sees inner scroller
    // views (.voice2-shell, chat history, lesson readers).
    expect(js).toContain("document.addEventListener('scroll', onScroll, { capture: true, passive: true })");
    expect(js).toContain('scrollOffsetOf');
    expect(js).toContain('target.scrollTop');
  });

  it('re-baselines when the active scroller changes instead of misreading a jump', () => {
    expect(autoHide()).toContain('if (target !== lastTarget)');
  });

  it('derives mobile chat-shell heights from the bottombar var instead of a magic 72px', () => {
    const css = styles();
    expect(css).not.toContain('calc(100dvh - var(--app-topbar-h) - 72px)');
    expect(css).toContain('calc(100dvh - var(--app-topbar-h) - var(--app-mobile-bottombar-h, 86px))');
  });

  it('keeps the app-shell horizontal bleed clip in place', () => {
    expect(styles()).toContain('overflow-x: clip;');
  });
});
