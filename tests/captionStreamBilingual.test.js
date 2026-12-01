import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../app/api.js', () => ({
  api: vi.fn(() => new Promise(() => {})),
}));

vi.mock('../app/components/wordPopover.js', () => ({
  showWordPopover: vi.fn(),
}));

import { api } from '../app/api.js';
import { createCaptionStream } from '../app/components/captionStream.js';

class FakeClassList {
  constructor() { this.values = new Set(); }
  add(value) { this.values.add(value); }
  remove(value) { this.values.delete(value); }
  contains(value) { return this.values.has(value); }
}

class FakeElement {
  constructor(slot = '') {
    this.slot = slot;
    this.dataset = {};
    this.attributes = new Map();
    this.classList = new FakeClassList();
    this.children = [];
    this.hidden = false;
    this._text = '';
    this._html = '';
    this.replaceCount = 0;
    this.ownerDocument = globalThis.document;
    this.parentNode = null;
  }
  set textContent(value) { this._text = String(value ?? ''); this.children = []; }
  get textContent() { return this.children.length ? this.children.map((child) => child.textContent).join('') : this._text; }
  set innerHTML(value) { this._html = String(value ?? ''); }
  get innerHTML() { return this._html; }
  setAttribute(name, value) { this.attributes.set(name, String(value)); }
  removeAttribute(name) { this.attributes.delete(name); }
  getAttribute(name) { return this.attributes.get(name) ?? null; }
  addEventListener() {}
  querySelectorAll() { return []; }
  get childNodes() { return this.children; }
  get lastChild() { return this.children.at(-1) || null; }
  insertBefore(node, reference) {
    node.parentNode?.removeChild(node);
    const index = reference ? this.children.indexOf(reference) : this.children.length;
    this.children.splice(index, 0, node); node.parentNode = this; this._text = '';
  }
  removeChild(node) { this.children.splice(this.children.indexOf(node), 1); node.parentNode = null; return node; }
  replaceChildren(...children) { this.children = children; this._text = ''; this.replaceCount += 1; }
}

class FakeHost extends FakeElement {
  constructor() {
    super('host');
    this.slots = new Map(['prev', 'now', 'translation', 'think', 'live'].map((slot) => [slot, new FakeElement(slot)]));
  }
  querySelector(selector) {
    const match = String(selector).match(/data-slot="([^"]+)"/);
    return match ? this.slots.get(match[1]) : null;
  }
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubGlobal('document', {
    createElement() { return new FakeElement(); },
    createTextNode(text) { const node = new FakeElement(); node.textContent = text; return node; },
  });
});

describe('keyed bilingual caption rendering', () => {
  it('keeps native-only mode nonblank and ignores a stale segment translation', () => {
    const host = new FakeHost();
    const captions = createCaptionStream(host);
    captions.setLanguages({ target: 'en', native: 'es', level: 'A0' });
    captions.setBilingual('native');

    captions.append({ role: 'assistant', text: 'How are you?', segmentId: 'segment-1', language: 'en' });
    const translation = host.slots.get('translation');
    expect(host.slots.get('now').hidden).toBe(true);
    expect(translation.hidden).toBe(false);
    expect(translation.textContent).toBe('Traduciendo…');
    expect(translation.dataset.status).toBe('pending');

    captions.append({ role: 'assistant', text: 'How are you?', segmentId: 'segment-2', language: 'en' });
    captions.setTranslation('segment-1', '¿Cómo estás?', { sourceText: 'How are you?' });
    expect(translation.textContent).toBe('Traduciendo…');

    captions.setTranslation('segment-2', '¿Cómo estás?', { sourceText: 'How are you?' });
    expect(translation.textContent).toBe('¿Cómo estás?');
    expect(translation.dataset.status).toBe('ready');
  });

  it('uses per-line language direction and one controlled live region', () => {
    const host = new FakeHost();
    const captions = createCaptionStream(host);
    captions.setLanguages({ target: 'en', native: 'ar' });
    captions.setBilingual('native');
    captions.append({ role: 'assistant', text: 'Welcome', segmentId: 'welcome', language: 'en' });

    const now = host.slots.get('now');
    const translation = host.slots.get('translation');
    expect(now.getAttribute('lang')).toBe('en');
    expect(now.getAttribute('dir')).toBe('ltr');
    expect(translation.getAttribute('lang')).toBe('ar');
    expect(translation.getAttribute('dir')).toBe('rtl');
    expect(translation.textContent).toBe('جارٍ الترجمة…');
    expect((host.innerHTML.match(/aria-live=/g) || [])).toHaveLength(1);
    expect(host.innerHTML).not.toMatch(/caption-now[^>]*aria-live/);
  });

  it('exposes prefetch and explicit translation integration APIs', () => {
    const host = new FakeHost();
    const captions = createCaptionStream(host);
    expect(captions.prefetchTranslation).toBeTypeOf('function');
    expect(captions.setTranslation).toBeTypeOf('function');
    expect(captions.getTranslation).toBeTypeOf('function');
    expect(captions.getCurrentSegment).toBeTypeOf('function');
  });

  it('does not announce a hidden prefetched native translation in target mode', async () => {
    api.mockResolvedValueOnce({ translation: 'Hola' });
    const host = new FakeHost();
    const captions = createCaptionStream(host);
    captions.setLanguages({ target: 'en', native: 'es' });
    captions.setBilingual('target');
    captions.append({ role: 'assistant', text: 'Hello', segmentId: 'target-only', language: 'en' });

    expect(host.slots.get('live').textContent).toBe('Hello');
    await captions.prefetchTranslation({
      segmentId: 'target-only',
      text: 'Hello',
      from: 'en',
      to: 'es',
    });
    expect(host.slots.get('live').textContent).toBe('Hello');
  });

  it('announces final learner text once through the external screen-reader region', () => {
    const host = new FakeHost();
    const screenReaderLive = new FakeElement('external-live');
    const captions = createCaptionStream(host, { liveRegion: screenReaderLive });
    captions.setLanguages({ target: 'es', native: 'en' });
    host.setAttribute('aria-hidden', 'true');

    captions.append({
      role: 'user', text: 'Yo fui…', segmentId: 'learner-1', language: 'es', announce: false,
    });
    expect(screenReaderLive.textContent).toBe('');

    captions.finalizeLearnerLine('Yo fui a casa.');
    const announcementCount = screenReaderLive.replaceCount;
    captions.finalizeLearnerLine('Yo fui a casa.');

    expect(screenReaderLive.textContent).toBe('Yo fui a casa.');
    expect(screenReaderLive.replaceCount).toBe(announcementCount);
    expect(host.getAttribute('aria-hidden')).toBe('true');
  });
});
