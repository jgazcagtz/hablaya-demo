import { describe, expect, it } from 'vitest';

import {
  completePlacementPrompt,
  dismissPlacementPrompt,
  placementPromptStorageKey,
  shouldShowPlacementPrompt,
} from '../app/lib/placementPromptState.js';

const DAY_MS = 24 * 60 * 60 * 1000;
const NOW = Date.UTC(2026, 5, 26, 12, 0, 0);

class MemoryStorage {
  constructor() {
    this.map = new Map();
  }

  getItem(key) {
    return this.map.has(key) ? this.map.get(key) : null;
  }

  setItem(key, value) {
    this.map.set(key, String(value));
  }

  removeItem(key) {
    this.map.delete(key);
  }
}

function learner(overrides = {}) {
  return {
    uid: 'u-1',
    targetLanguage: 'en',
    nativeLanguage: 'es',
    cefrLevel: 'A2',
    cefrSource: 'self',
    ...overrides,
  };
}

describe('placement prompt cadence', () => {
  it('shows for self-rated existing users and stores state per user + language', () => {
    const storage = new MemoryStorage();
    const me = learner();

    expect(shouldShowPlacementPrompt(me, { now: NOW, storage })).toMatchObject({
      show: true,
      reason: 'needs_placement',
      targetLanguage: 'en',
    });
    expect(placementPromptStorageKey(me)).toContain('u-1');
    expect(placementPromptStorageKey(me)).toContain('en');
  });

  it('suppresses Not now for two days and then becomes eligible again', () => {
    const storage = new MemoryStorage();
    const me = learner();

    dismissPlacementPrompt(me, { now: NOW, storage });

    expect(shouldShowPlacementPrompt(me, { now: NOW + DAY_MS, storage })).toMatchObject({
      show: false,
      reason: 'dismissed_cooldown',
    });
    expect(shouldShowPlacementPrompt(me, { now: NOW + 3 * DAY_MS, storage })).toMatchObject({
      show: true,
      reason: 'needs_placement',
    });
  });

  it('uses a longer cooldown after a completed placement', () => {
    const storage = new MemoryStorage();
    const me = learner({ cefrSource: 'placement' });

    completePlacementPrompt(me, { now: NOW, storage });

    expect(shouldShowPlacementPrompt(me, { now: NOW + 7 * DAY_MS, storage })).toMatchObject({
      show: false,
      reason: 'completed_cooldown',
    });
    expect(shouldShowPlacementPrompt(me, { now: NOW + 22 * DAY_MS, storage })).toMatchObject({
      show: false,
      reason: 'current',
    });
  });

  it('treats placement and explicit A0 self-start as roadmap-ready levels', () => {
    const storage = new MemoryStorage();

    expect(shouldShowPlacementPrompt(learner({
      cefrSource: 'placement',
    }), { now: NOW, storage })).toMatchObject({
      show: false,
      reason: 'current',
    });

    expect(shouldShowPlacementPrompt(learner({
      cefrLevel: 'A0',
      cefrSource: 'a0_self_start',
      cefrAssessedAt: NOW - 180 * DAY_MS,
    }), { now: NOW, storage })).toMatchObject({
      show: false,
      reason: 'current',
    });

    expect(shouldShowPlacementPrompt(learner({
      cefrLevel: 'A1',
      cefrSource: 'self',
    }), { now: NOW, storage })).toMatchObject({
      show: true,
      reason: 'needs_placement',
    });
  });

  it('shows for promotion, demotion, provisional, and stale placement reasons', () => {
    const storage = new MemoryStorage();

    expect(shouldShowPlacementPrompt(learner({
      cefrSource: 'placement',
      cefrLevelSuggestion: 'B1',
    }), { now: NOW, storage })).toMatchObject({
      show: true,
      reason: 'promotion',
      suggestedLevel: 'B1',
    });

    expect(shouldShowPlacementPrompt(learner({
      cefrSource: 'placement',
      cefrLevel: 'B1',
      cefrLevelDemotionSuggestion: 'A2',
    }), { now: NOW, storage })).toMatchObject({
      show: true,
      reason: 'demotion',
      suggestedLevel: 'A2',
    });

    expect(shouldShowPlacementPrompt(learner({
      activeTrack: { targetLanguage: 'fr', cefrLevel: 'A2', cefrSource: 'provisional', isProvisional: true },
    }), { now: NOW, storage })).toMatchObject({
      show: true,
      reason: 'needs_placement',
      targetLanguage: 'fr',
    });

    expect(shouldShowPlacementPrompt(learner({
      cefrSource: 'placement',
      cefrAssessedAt: NOW - 31 * DAY_MS,
    }), { now: NOW, storage })).toMatchObject({
      show: true,
      reason: 'stale_placement',
    });
  });
});
