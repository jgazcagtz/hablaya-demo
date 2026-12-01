import { describe, expect, it, vi } from 'vitest';

vi.mock('../app/api.js', () => ({ api: vi.fn(), apiBinary: vi.fn() }));

import {
  getMediaCapabilities,
  mediaCapabilityEnabled,
  mediaFailureCategory,
  mediaResponseMeta,
} from '../app/lib/mediaCapabilities.js';
import { buildClipCoachPrompt, suggestClipPhrases } from '../app/lib/clipCoach.js';
import { visualFallbackFor, visualGenerationState } from '../app/lib/visualMedia.js';

describe('client media capability contracts', () => {
  it('defaults every paid media capability off and never treats visual generation as enabled', () => {
    expect(getMediaCapabilities({})).toEqual({
      music: false,
      soundEffects: false,
      videoTranscription: false,
      visualGeneration: 'unavailable',
    });
    expect(mediaCapabilityEnabled('music', {})).toBe(false);
    expect(mediaCapabilityEnabled('visualGeneration', { media: { visualGeneration: 'disabled' } })).toBe(false);
    expect(mediaCapabilityEnabled('visualGeneration', { media: { visualGeneration: 'enabled' } })).toBe(true);
  });

  it('reads standardized provider telemetry without exposing provider ids', () => {
    const response = new Response('audio', {
      headers: {
        'X-Media-Provider': 'elevenlabs',
        'X-Media-Model': 'music_v2',
        'X-Media-Cache': 'hit',
        'X-Media-Fallback': 'none',
      },
    });
    expect(mediaResponseMeta(response)).toMatchObject({
      provider: 'elevenlabs',
      model: 'music_v2',
      cache_state: 'hit',
      fallback_reason: 'none',
    });
    expect(mediaFailureCategory({ status: 429 })).toBe('rate_limit');
    expect(mediaFailureCategory({ status: 503, body: { error: 'music_disabled' } })).toBe('capability');
  });

  it('extracts three editable Clip Coach phrases and builds a destination-ready prompt', () => {
    const result = {
      transcriptAvailable: true,
      wordCount: 13,
      phrases: ['Could you repeat that, please?', 'I would like a coffee.', 'Where is the station?'],
    };
    const phrases = suggestClipPhrases(result, 3);
    expect(phrases).toHaveLength(3);
    const prompt = buildClipCoachPrompt({ phrases, languageName: 'English', level: 'A2' });
    expect(prompt).toContain('Selected phrases: 1.');
    expect(prompt).toContain('Target language: English. Level: A2.');
    expect(prompt).not.toContain('Transcript:');
    expect(suggestClipPhrases({ text: 'private raw transcript' }, 3)).toEqual([]);
  });

  it('returns static visual states while the provider adapter is unavailable', () => {
    const state = visualGenerationState('story_scene', { media: { visualGeneration: 'unavailable' } });
    expect(state).toMatchObject({ status: 'fallback', provider: 'static', capability: 'unavailable' });
    expect(state.src).toBe(visualFallbackFor('story_scene'));
  });
});
