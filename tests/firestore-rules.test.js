import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const rules = () => readFileSync('firestore.rules', 'utf8');

function javascriptFiles(dir) {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return javascriptFiles(path);
    return entry.isFile() && entry.name.endsWith('.js') ? [path] : [];
  });
}

describe('Firestore security rules', () => {
  it('keeps client writes closed everywhere', () => {
    const writeConditions = [...rules().matchAll(/allow\s+(?:create|update|delete|write)[^:]*:\s*if\s*([^;]+);/g)]
      .map((match) => match[1].trim());

    expect(writeConditions.length).toBeGreaterThan(0);
    expect(new Set(writeConditions)).toEqual(new Set(['false']));
  });

  it('does not allow recursive owner reads over arbitrary future collections', () => {
    const source = rules();

    expect(source).toContain('match /{document=**}');
    expect(source).toMatch(/match\s+\/\{document=\*\*\}\s*\{[\s\S]*?allow read:\s*if false;/);
    expect(source).not.toMatch(/match\s+\/\{document=\*\*\}\s*\{[\s\S]*?allow read:\s*if isOwner\(uid\);/);
  });

  it('enumerates known learner-owned read surfaces only', () => {
    const source = rules();

    for (const fragment of [
      'match /events/{eid}',
      'match /progress/{doc}',
      'match /newsletter/{doc}',
      'match /newsletterEvents/{doc}',
      'match /plan/{doc}',
      'match /lessonProgress/{doc}',
      'match /vocab/{doc}',
      'match /wordsLearned/{doc}',
      'match /dailyXp/{doc}',
      'match /badges/{doc}',
      'match /correctness/{doc}',
      'match /placementSessions/{doc}',
      'match /placements/{doc}',
      'match /voice2Sessions/{doc}',
      'match /games/{doc}',
      'match /gameRuns/{doc}',
      'match /gameProfile/{doc}',
      'match /conversations/{cid}',
      'match /messages/{mid}',
      'match /savedPhrases/{pid}',
      'match /languageTracks/{lang}',
    ]) {
      expect(source).toContain(fragment);
    }

    expect(source).not.toContain('match /devices/');
    expect(source).not.toContain('match /limits/');
  });

  it('keeps raw answer-bearing plan documents server-only', () => {
    const source = rules();
    const planRules = [...source.matchAll(
      /match\s+\/plan\/\{doc\}\s*\{([\s\S]*?)\}/g,
    )].map((match) => match[1]);

    expect(planRules).toHaveLength(2);
    expect(planRules.every((block) => /allow read:\s*if false;/.test(block))).toBe(true);
  });

  it('keeps newsletter consent and event internals server-only', () => {
    const source = rules();
    for (const collection of ['newsletter', 'newsletterEvents']) {
      const blocks = [...source.matchAll(
        new RegExp(`match\\s+\\/${collection}\\/\\{doc\\}\\s*\\{([\\s\\S]*?)\\}`, 'g'),
      )].map((match) => match[1]);

      expect(blocks).toHaveLength(1);
      expect(blocks.every((block) => /allow read:\s*if false;/.test(block))).toBe(true);
      expect(blocks.some((block) => /allow read:\s*if isOwner\(uid\);/.test(block))).toBe(false);
    }
  });

  it('keeps account verification action URLs and token hashes server-only', () => {
    const source = rules();
    const blocks = [...source.matchAll(
      /match\s+\/accountEmailVerificationTokens\/\{tokenHash\}\s*\{([\s\S]*?)\}/g,
    )].map((match) => match[1]);

    expect(blocks).toHaveLength(1);
    expect(blocks[0]).toMatch(/allow read:\s*if false;/);
    expect(blocks[0]).toMatch(/allow write:\s*if false;/);
  });

  it('keeps Smart Learning Reminder consent internals, schedules, tokens, and provider mappings server-only', () => {
    const source = rules();
    expect(source).toContain("doc != 'learningReminders'");
    for (const collection of [
      'learningReminderSchedules',
      'learningReminderDeliveries',
      'learningReminderUnsubscribeTokens',
      'learningReminderProviderDeliveries',
    ]) {
      const blocks = [...source.matchAll(
        new RegExp(`match\\s+\\/${collection}\\/\\{doc\\}\\s*\\{([\\s\\S]*?)\\}`, 'g'),
      )].map((match) => match[1]);
      expect(blocks).toHaveLength(1);
      expect(blocks[0]).toMatch(/allow read, write:\s*if false;/);
    }
  });

  it('keeps raw placement sessions and placement audit records server-only', () => {
    const source = rules();
    for (const collection of ['placementSessions', 'placements']) {
      const blocks = [...source.matchAll(
        new RegExp(`match\\s+\\/${collection}\\/\\{doc\\}\\s*\\{([\\s\\S]*?)\\}`, 'g'),
      )].map((match) => match[1]);

      expect(blocks).toHaveLength(2);
      expect(blocks.every((block) => /allow read:\s*if false;/.test(block))).toBe(true);
      expect(blocks.some((block) => /allow read:\s*if isOwner\(uid\);/.test(block))).toBe(false);
    }
  });

  it('does not read raw placement collections from the learner client', () => {
    const references = javascriptFiles('app').flatMap((path) => {
      const source = readFileSync(path, 'utf8');
      return /\b(?:placementSessions|placements)\b/.test(source) ? [path] : [];
    });

    expect(references).toEqual([]);
  });
});
