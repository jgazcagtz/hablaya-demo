import { afterEach, describe, expect, it } from 'vitest';
import { bindOverlay, loadUiPrimitives } from '../app/lib/uiPrimitives.js';

class FakeNode extends EventTarget {
  constructor(ownerDocument = null) {
    super();
    this.ownerDocument = ownerDocument;
    this.attributes = new Map();
    this.dataset = {};
    this.isConnected = true;
    this.open = false;
    this.focusCalls = 0;
    this.queries = new Map();
  }

  setAttribute(name, value) {
    this.attributes.set(name, String(value));
  }

  getAttribute(name) {
    return this.attributes.has(name) ? this.attributes.get(name) : null;
  }

  hasAttribute(name) {
    return this.attributes.has(name);
  }

  removeAttribute(name) {
    this.attributes.delete(name);
  }

  querySelector(selector) {
    return this.queries.get(selector) || null;
  }

  querySelectorAll() {
    return [];
  }

  focus() {
    this.focusCalls += 1;
    if (this.ownerDocument) this.ownerDocument.activeElement = this;
  }
}

function fixture() {
  const documentElement = new FakeNode();
  documentElement.setAttribute('lang', 'ar');
  documentElement.setAttribute('dir', 'rtl');
  const ownerDocument = { documentElement, activeElement: null, defaultView: {} };
  const element = new FakeNode(ownerDocument);
  const trigger = new FakeNode(ownerDocument);
  const alternateTrigger = new FakeNode(ownerDocument);
  const initialFocus = new FakeNode(ownerDocument);
  element.queries.set('[data-initial]', initialFocus);
  ownerDocument.activeElement = trigger;
  return { ownerDocument, element, trigger, alternateTrigger, initialFocus };
}

function waEvent(type, detail = undefined) {
  const event = new Event(type, { bubbles: true, cancelable: true });
  if (detail !== undefined) Object.defineProperty(event, 'detail', { value: detail });
  return event;
}

const originalCustomElements = Object.getOwnPropertyDescriptor(globalThis, 'customElements');

afterEach(() => {
  if (originalCustomElements) Object.defineProperty(globalThis, 'customElements', originalCustomElements);
  else delete globalThis.customElements;
});

describe('bounded UI primitive adapter', () => {
  it('loads only requested, already-registered primitive definitions', async () => {
    const definitions = new Map([
      ['wa-drawer', class WaDrawer {}],
      ['wa-dialog', class WaDialog {}],
    ]);
    Object.defineProperty(globalThis, 'customElements', {
      configurable: true,
      value: {
        get: (name) => definitions.get(name),
        whenDefined: async (name) => definitions.get(name),
      },
    });

    const loaded = await loadUiPrimitives(['wa-drawer', 'dialog', 'drawer']);

    expect(Object.keys(loaded)).toEqual(['drawer', 'dialog']);
    expect(loaded.drawer).toBe(definitions.get('wa-drawer'));
    await expect(loadUiPrimitives(['toast'])).rejects.toThrow('Unknown UI primitive: toast');
  });

  it('synchronizes controlled state, locale, initial focus, and trigger restoration', () => {
    const { element, trigger, alternateTrigger, initialFocus } = fixture();
    const closed = [];
    const closeEvents = [];
    element.addEventListener('hablaya:overlay-close', (event) => closeEvents.push(event.detail));
    const overlay = bindOverlay({
      element,
      trigger: [trigger, alternateTrigger],
      initialFocus: '[data-initial]',
      onClose: (detail) => closed.push(detail),
    });

    expect(element.getAttribute('lang')).toBe('ar');
    expect(element.getAttribute('dir')).toBe('rtl');
    expect(element.dataset.overlayState).toBe('closed');

    overlay.open(trigger);
    expect(overlay.isOpen).toBe(true);
    expect(element.open).toBe(true);
    expect(element.dataset.overlayState).toBe('open');
    expect(trigger.getAttribute('aria-expanded')).toBe('true');
    expect(alternateTrigger.getAttribute('aria-expanded')).toBe('true');
    expect(initialFocus.hasAttribute('autofocus')).toBe(true);

    element.dispatchEvent(waEvent('wa-show'));
    element.dispatchEvent(waEvent('wa-after-show'));
    expect(initialFocus.focusCalls).toBe(1);

    const source = new FakeNode(element.ownerDocument);
    overlay.close({ reason: 'conversation-selection' });
    element.dispatchEvent(waEvent('wa-hide', { source }));
    element.dispatchEvent(waEvent('wa-after-hide'));

    expect(overlay.isOpen).toBe(false);
    expect(trigger.getAttribute('aria-expanded')).toBe('false');
    expect(initialFocus.hasAttribute('autofocus')).toBe(false);
    expect(trigger.focusCalls).toBe(1);
    expect(closed).toEqual([{ reason: 'conversation-selection', source }]);
    expect(closeEvents).toEqual([{ reason: 'conversation-selection', source }]);
  });

  it('captures and restores the trigger when a vendor component opens itself', () => {
    const { ownerDocument, element, trigger } = fixture();
    const overlay = bindOverlay({ element, trigger });

    ownerDocument.activeElement = trigger;
    element.open = true;
    element.dispatchEvent(waEvent('wa-show'));
    element.dispatchEvent(waEvent('wa-after-show'));
    element.open = false;
    element.dispatchEvent(waEvent('wa-hide'));
    element.dispatchEvent(waEvent('wa-after-hide'));

    expect(overlay.isOpen).toBe(false);
    expect(trigger.getAttribute('aria-expanded')).toBe('false');
    expect(trigger.focusCalls).toBe(1);
  });

  it('preserves focus in a newly opened overlay when trigger restoration is suppressed', async () => {
    const { ownerDocument, element, trigger } = fixture();
    const nextOverlayControl = new FakeNode(ownerDocument);
    const overlay = bindOverlay({ element, trigger });

    overlay.open(trigger);
    element.dispatchEvent(waEvent('wa-show'));
    ownerDocument.activeElement = nextOverlayControl;
    overlay.close({ reason: 'overlay-switch', restoreFocus: false });
    element.dispatchEvent(waEvent('wa-hide'));
    element.dispatchEvent(waEvent('wa-after-hide'));
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(trigger.focusCalls).toBe(0);
    expect(nextOverlayControl.focusCalls).toBe(1);
  });

  it('supports cancellable dismissals and cleanup without returning focus', () => {
    const { element, trigger } = fixture();
    const overlay = bindOverlay({
      element,
      trigger,
      canClose: () => false,
    });

    overlay.open(trigger);
    const hide = waEvent('wa-hide', { source: element });
    element.dispatchEvent(hide);

    expect(hide.defaultPrevented).toBe(true);
    expect(overlay.isOpen).toBe(true);
    expect(trigger.getAttribute('aria-expanded')).toBe('true');

    overlay.cleanup();
    expect(element.open).toBe(false);
    expect(element.dataset.overlayState).toBe('closed');
    expect(trigger.getAttribute('aria-expanded')).toBe('false');
    expect(trigger.focusCalls).toBe(0);
  });

  it('keeps overlay lang and direction synchronized with document changes', () => {
    const { ownerDocument, element, trigger } = fixture();
    let observer = null;
    ownerDocument.defaultView.MutationObserver = class {
      constructor(callback) {
        this.callback = callback;
        this.disconnected = false;
        observer = this;
      }
      observe() {}
      disconnect() { this.disconnected = true; }
    };
    const overlay = bindOverlay({ element, trigger });

    ownerDocument.documentElement.setAttribute('lang', 'es');
    ownerDocument.documentElement.setAttribute('dir', 'ltr');
    observer.callback();

    expect(element.getAttribute('lang')).toBe('es');
    expect(element.getAttribute('dir')).toBe('ltr');
    overlay.cleanup();
    expect(observer.disconnected).toBe(true);
  });

  it('normalizes Chinese, supports Korean, and falls back only for unsupported document locales', () => {
    const { ownerDocument, element, trigger } = fixture();
    let observer = null;
    ownerDocument.defaultView.MutationObserver = class {
      constructor(callback) { this.callback = callback; observer = this; }
      observe() {}
      disconnect() {}
    };
    const overlay = bindOverlay({ element, trigger });

    ownerDocument.documentElement.setAttribute('lang', 'zh');
    observer.callback();
    expect(element.getAttribute('lang')).toBe('zh-cn');

    ownerDocument.documentElement.setAttribute('lang', 'ko');
    observer.callback();
    expect(element.getAttribute('lang')).toBe('ko');

    ownerDocument.documentElement.setAttribute('lang', 'xx');
    observer.callback();
    expect(element.getAttribute('lang')).toBe('en');
    overlay.cleanup();
  });
});
