import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ today: { mount: vi.fn(), unmount: vi.fn() }, talk: { mount: vi.fn(), unmount: vi.fn() }, plan: { mount: vi.fn(), unmount: vi.fn() }, learn: { mount: vi.fn(), unmount: vi.fn() } }));
vi.mock('../app/views/today.js', () => mocks.today);
vi.mock('../app/views/talk.js', () => mocks.talk);
vi.mock('../app/views/plan.js', () => mocks.plan);
vi.mock('../app/views/learn.js', () => mocks.learn);
vi.mock('../app/components/errorBoundary.js', () => ({ renderRouterError: vi.fn() }));
vi.mock('../app/components/toast.js', () => ({ showToast: vi.fn() }));
vi.mock('../app/state/conversation.js', () => ({ setViewScope: vi.fn(), clearViewScope: vi.fn() }));
vi.mock('/i18n/index.js', () => ({ t: (key) => key }));

function node() {
  return {
    children: [], attrs: new Map(), dataset: {}, isConnected: true,
    replaceChildren() { this.children = []; },
    appendChild(child) { this.children.push(child); },
    setAttribute(key, value) { this.attrs.set(key, value); },
    removeAttribute(key) { this.attrs.delete(key); },
    querySelector() { return null; },
  };
}
const flush = () => new Promise((resolve) => setTimeout(resolve, 20));

beforeEach(() => { vi.resetModules(); vi.clearAllMocks(); });

describe('navigation remains responsive during delayed hydration', () => {
  it.each([
    [false, '#learn?level=A0', 'plan', '#plan?level=A0'],
    [false, '#plan?level=A0', 'plan', '#plan?level=A0'],
    [false, '#lesson?lessonId=en-a0-greetings-discover', 'today', '#today'],
    [true, '#plan?level=A0', 'learn', '#learn?level=A0&tab=course'],
    [true, '#learn?level=A0', 'learn', '#learn?level=A0'],
  ])('resolves %s gate and %s to the available course surface', async (enabled, initialHash, target, finalHash) => {
    for (const mock of Object.values(mocks)) mock.mount.mockResolvedValue(undefined);
    const roots = { plan: node(), learn: node(), today: node() }; const main = node();
    const doc = new EventTarget(); doc.querySelectorAll = () => [];
    doc.querySelector = (selector) => selector === '.app-main' ? main : roots[selector.match(/data-view="([^"]+)"/)?.[1]] || null;
    doc.createElement = node;
    const win = new EventTarget(); win.__habla = { courseV3Enabled: enabled };
    vi.stubGlobal('document', doc); vi.stubGlobal('window', win);
    vi.stubGlobal('HashChangeEvent', Event);
    vi.stubGlobal('location', { hash: initialHash });
    vi.stubGlobal('history', { replaceState: (_state, _unused, hash) => { location.hash = hash; } });
    const { initRouter } = await import('../app/router.js');
    const show = vi.fn(); initRouter(show); win.dispatchEvent(new Event('hashchange'));
    await flush();
    expect(location.hash).toBe(finalHash);
    expect(show).toHaveBeenLastCalledWith(target);
    expect(mocks[target].mount).toHaveBeenCalledTimes(1);
    if (!enabled) expect(mocks.learn.mount).not.toHaveBeenCalled();
    vi.unstubAllGlobals();
  });
  it('paints immediately, releases a mounting route and ignores its late completion', async () => {
    let finishToday;
    mocks.today.mount.mockImplementation(() => new Promise((resolve) => { finishToday = resolve; }));
    mocks.talk.mount.mockResolvedValue(undefined);
    const today = node(); const talk = node(); const main = node();
    const doc = new EventTarget();
    doc.querySelectorAll = () => [];
    doc.querySelector = (selector) => selector === '.app-main' ? main : selector.includes('data-view="today"') ? today : selector.includes('data-view="talk"') ? talk : null;
    doc.createElement = node;
    const win = new EventTarget(); win.__habla = {};
    vi.stubGlobal('document', doc);
    vi.stubGlobal('window', win);
    vi.stubGlobal('location', { hash: '#today' });
    const { initRouter } = await import('../app/router.js');
    const show = vi.fn();
    initRouter(show);
    win.dispatchEvent(new Event('hashchange'));
    expect(show).toHaveBeenLastCalledWith('today');
    expect(today.children[0].textContent).toBe('common.loading');
    await flush();
    expect(mocks.today.mount).toHaveBeenCalledTimes(1);
    location.hash = '#talk?mode=voice';
    win.dispatchEvent(new Event('hashchange'));
    expect(show).toHaveBeenLastCalledWith('talk');
    expect(mocks.today.unmount).toHaveBeenCalledTimes(1);
    await flush();
    expect(mocks.talk.mount).toHaveBeenCalledTimes(1);
    finishToday();
    await flush();
    expect(main.dataset.activeView).toBe('talk');
    expect(mocks.talk.unmount).not.toHaveBeenCalled();
    expect(talk.attrs.has('aria-busy')).toBe(false);
    vi.unstubAllGlobals();
  });
});
