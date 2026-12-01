import { describe, expect, it, vi } from 'vitest';

import { createCaptionTranslationRegistry } from '../app/lib/captionTranslationState.js';

describe('caption translation segment registry', () => {
  it('rejects an out-of-order result for a reused segment ID', () => {
    const registry = createCaptionTranslationRegistry();
    const first = registry.begin({ segmentId: 'turn-1:sentence-1', sourceText: 'Hello', from: 'en', to: 'es' });
    const second = registry.begin({ segmentId: 'turn-1:sentence-1', sourceText: 'How are you?', from: 'en', to: 'es' });

    expect(registry.settle(first, { status: 'ready', translation: 'Hola', language: 'es' })).toBe(false);
    expect(registry.settle(second, { status: 'ready', translation: '¿Cómo estás?', language: 'es' })).toBe(true);
    expect(registry.get('turn-1:sentence-1')).toMatchObject({
      sourceText: 'How are you?',
      status: 'ready',
      translation: '¿Cómo estás?',
    });
  });

  it('makes an explicit translation invalidate an older pending request', () => {
    const onChange = vi.fn();
    const registry = createCaptionTranslationRegistry({ onChange });
    const token = registry.begin({ segmentId: 'segment-a', sourceText: 'Thanks', from: 'en', to: 'ar' });

    registry.set('segment-a', {
      sourceText: 'Thanks',
      from: 'en',
      to: 'ar',
      language: 'ar',
      status: 'ready',
      translation: 'شكرًا',
    });

    expect(registry.settle(token, { status: 'unavailable' })).toBe(false);
    expect(registry.get('segment-a')).toMatchObject({ status: 'ready', translation: 'شكرًا', language: 'ar' });
    expect(onChange).toHaveBeenCalledTimes(2);
  });

  it('bounds retained segment state', () => {
    const registry = createCaptionTranslationRegistry({ maxEntries: 2 });
    registry.set('a', { translation: 'A' });
    registry.set('b', { translation: 'B' });
    registry.set('c', { translation: 'C' });

    expect(registry.get('a')).toBeNull();
    expect(registry.size()).toBe(2);
  });
});
