import { describe, expect, it } from 'vitest';
import {
  LEGACY_PLAY_ALIASES,
  PLAY_COLLECTIONS,
  playCollection,
  playCollectionsForSection,
  resolvePlayAlias,
} from '../lib/play-catalog.js';

describe('consolidated Play catalog', () => {
  it('maps legacy activity IDs into a smaller learner-facing catalog', () => {
    expect(resolvePlayAlias('sound-pop')).toBe('word-quest');
    expect(resolvePlayAlias('grammar-fix')).toBe('phrase-forge');
    expect(resolvePlayAlias('dictation-dash')).toBe('listening-lab');
    expect(resolvePlayAlias('travel-survival')).toBe('mission-rooms');
    expect(resolvePlayAlias('music-memory')).toBe('rhythm-lab');
    expect(Object.keys(LEGACY_PLAY_ALIASES).length).toBeGreaterThanOrEqual(30);
  });

  it('keeps experimental rhythm modes hidden and mastery protected by default', () => {
    expect(PLAY_COLLECTIONS).toHaveLength(14);
    expect(playCollectionsForSection('experimental')).toEqual([]);
    expect(playCollectionsForSection('protected')).toEqual([]);
    expect(playCollection('mastery-check')?.status).toBe('protected');
    expect(playCollection('beat-builder')?.status).toBe('experimental-hidden');
  });
});
