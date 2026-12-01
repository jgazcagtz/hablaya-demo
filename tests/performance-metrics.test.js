import { describe, expect, it } from 'vitest';
import { webVitalMeta } from '../app/lib/vitals.js';
import { isAllowedAnalyticsEvent, sanitizeAnalyticsMeta } from '../lib/analytics-events.js';

describe('performance measurements survive the privacy boundary', () => {
  it('retains CLS precision and metric identity through first-party and GA4 sanitization', () => {
    const metric = webVitalMeta({ name: 'CLS', value: 0.182345, rating: 'needs-improvement', id: 'private-id' });
    for (const forGa4 of [false, true]) {
      const result = sanitizeAnalyticsMeta(metric, { forGa4 });
      expect(result).toMatchObject({ metric: 'CLS', value: '0.1823', unit: 'score' });
      expect(result).not.toHaveProperty('id');
      expect(result).not.toHaveProperty('name');
    }
  });
  it('rejects unknown metrics and nonfinite values without weakening personal-data filters', () => {
    expect(webVitalMeta({ name: 'email', value: 5 })).toBeNull();
    expect(webVitalMeta({ name: 'LCP', value: Infinity })).toBeNull();
    expect(sanitizeAnalyticsMeta({ metric: 'INP', value: 153, email: 'private', transcript: 'private', name: 'private' }))
      .toEqual({ metric: 'INP', value: '153' });
  });
  it('accepts speech interruption and bounded stage timings', () => {
    expect(isAllowedAnalyticsEvent('voice2_speech_interrupt')).toBe(true);
    expect(sanitizeAnalyticsMeta({ provider_first_token_ms: 125, tts_first_byte_ms: 202, audio_base64: 'private' }, { forGa4: true }))
      .toEqual({ provider_first_token_ms: '125', tts_first_byte_ms: '202' });
  });
});
