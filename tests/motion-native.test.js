import { afterEach, describe, expect, it, vi } from 'vitest';
import { celebrate, pageEnter, themeCrossfade } from '../app/lib/motion.js';
import { observeMotionPreference } from '../app/lib/motionPreference.js';

function installMotionGlobals({ motion = 'system', systemReduced = false, startViewTransition } = {}) {
  const classes = new Set();
  const style = { setProperty: vi.fn(), removeProperty: vi.fn() };
  const documentElement = {
    dataset: { motion },
    style,
    classList: {
      add: vi.fn((name) => classes.add(name)),
      remove: vi.fn((name) => classes.delete(name)),
      contains: (name) => classes.has(name),
    },
    animate: vi.fn(),
  };
  vi.stubGlobal('window', {
    innerWidth: 1200,
    innerHeight: 800,
    matchMedia: vi.fn(() => ({ matches: systemReduced })),
  });
  vi.stubGlobal('document', { documentElement, startViewTransition });
  vi.stubGlobal('CSS', { supports: vi.fn(() => true) });
  vi.stubGlobal('localStorage', { getItem: vi.fn(() => null) });
  return { classes, documentElement, style };
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('native motion contract', () => {
  it('observes both preference sources and removes all media and app listeners', () => {
    const browser = new EventTarget();
    const system = Object.assign(new EventTarget(), { matches: false });
    const pointer = Object.assign(new EventTarget(), { matches: true });
    browser.matchMedia = (query) => query.includes('reduced-motion') ? system : pointer;
    vi.stubGlobal('window', browser);
    vi.stubGlobal('document', { documentElement: { dataset: { motion: 'system' } } });
    const change = vi.fn();
    const stop = observeMotionPreference(change, { media: ['(pointer: fine)'] });
    expect(change).toHaveBeenLastCalledWith(false);
    document.documentElement.dataset.motion = 'reduced';
    browser.dispatchEvent(new Event('habla:accessibility-change'));
    expect(change).toHaveBeenLastCalledWith(true);
    document.documentElement.dataset.motion = 'system';
    system.matches = true;
    system.dispatchEvent(new Event('change'));
    expect(change).toHaveBeenLastCalledWith(true);
    system.matches = false;
    system.dispatchEvent(new Event('change'));
    expect(change).toHaveBeenLastCalledWith(false);
    stop();
    change.mockClear();
    browser.dispatchEvent(new Event('habla:accessibility-change'));
    system.dispatchEvent(new Event('change'));
    pointer.dispatchEvent(new Event('change'));
    expect(change).not.toHaveBeenCalled();
  });
  it('skips route animation for the in-app reduced-motion preference', async () => {
    installMotionGlobals({ motion: 'reduced' });
    const root = { animate: vi.fn() };
    await pageEnter(root);
    expect(root.animate).not.toHaveBeenCalled();
  });

  it('skips route animation for the system reduced-motion preference', async () => {
    installMotionGlobals({ systemReduced: true });
    const root = { animate: vi.fn() };
    await pageEnter(root);
    expect(root.animate).not.toHaveBeenCalled();
  });

  it('uses Web Animations directly for route entry', async () => {
    installMotionGlobals();
    const root = { animate: vi.fn(() => ({})) };
    await pageEnter(root);
    expect(root.animate).toHaveBeenCalledOnce();
    expect(root.animate.mock.calls[0][1]).toMatchObject({ duration: 240, fill: 'backwards' });
  });

  it('cleans up an interrupted theme View Transition without rejecting', async () => {
    const applyTheme = vi.fn();
    const skipped = () => Promise.reject(new Error('Transition was skipped'));
    const startViewTransition = vi.fn((callback) => {
      callback();
      return { ready: skipped(), updateCallbackDone: skipped(), finished: skipped() };
    });
    const { classes, style } = installMotionGlobals({ startViewTransition });

    await expect(themeCrossfade(applyTheme)).resolves.toBeUndefined();
    expect(applyTheme).toHaveBeenCalledOnce();
    expect(classes.has('theme-sweep')).toBe(false);
    expect(style.removeProperty).toHaveBeenCalledWith('--theme-sweep-cx');
    expect(style.removeProperty).toHaveBeenCalledWith('--theme-sweep-cy');
  });

  it('does not load or animate celebrations when the user disabled them', async () => {
    const { documentElement } = installMotionGlobals();
    localStorage.getItem.mockReturnValue('0');
    await celebrate({ kind: 'levelup' });
    expect(documentElement.animate).not.toHaveBeenCalled();
  });
});
