import { describe, expect, it } from 'vitest';

import {
  ABSOLUTE_BEGINNER_LEVEL,
  DEFAULT_LEVEL,
  HABLAYA_LEVELS,
  friendlyCefrLevelLabel,
  friendlyCefrRangeLabel,
  friendlyLevelKey,
  friendlyLevelName,
  isOfficialCefrLevel,
  isValidLevel,
  levelBand,
  nextLevel,
  normalizeLevel,
  previousLevel,
  validLevelOrNull,
} from '../lib/levels.js';

describe('HablaYa level helper', () => {
  it('treats A0 as the first HablaYa level without making it official CEFR', () => {
    expect(HABLAYA_LEVELS[0]).toBe(ABSOLUTE_BEGINNER_LEVEL);
    expect(isValidLevel('a0')).toBe(true);
    expect(isOfficialCefrLevel('A0')).toBe(false);
    expect(isOfficialCefrLevel('A1')).toBe(true);
    expect(levelBand('A0')).toBe('beginner');
  });

  it('normalizes, rejects, and steps levels predictably', () => {
    expect(normalizeLevel(' b1 ')).toBe('B1');
    expect(normalizeLevel('nope')).toBe(DEFAULT_LEVEL);
    expect(validLevelOrNull('nope')).toBeNull();
    expect(nextLevel('A0')).toBe('A1');
    expect(previousLevel('A1')).toBe('A0');
    expect(previousLevel('A0')).toBeNull();
  });

  it('adds friendly HablaYa labels without hiding CEFR codes', () => {
    expect(friendlyLevelKey('A0')).toBe('intro');
    expect(friendlyLevelName('A0')).toBe('Intro');
    expect(friendlyCefrLevelLabel('A0')).toBe('Intro - CEFR A0');
    expect(friendlyCefrLevelLabel('A1')).toBe('Basic - CEFR A1');
    expect(friendlyCefrLevelLabel('B2')).toBe('Intermediate - CEFR B2');
    expect(friendlyCefrLevelLabel('C2')).toBe('Advanced - CEFR C2');
    expect(friendlyCefrRangeLabel('basic')).toBe('Basic - CEFR A1/A2');
  });
});
