import { readFile } from 'node:fs/promises';
import { describe, expect, it } from 'vitest';

import { compactLandingDictionary, landingI18nKeys } from '../scripts/landing-i18n.mjs';

const LOCALES = ['en', 'es', 'pt', 'fr', 'it', 'de', 'ja', 'zh', 'ko', 'ar', 'hi', 'nl', 'pl', 'tr', 'id', 'ru'];
const DYNAMIC_KEYS = [
  'chat.lesson.check',
  'chat.lesson.checkPrompt',
  'chat.lesson.checkPassed',
  'progress.courseMissions',
  'home.next.repairCta',
  'activity.reason.practice',
];

function getPath(source, dotted) {
  return dotted.split('.').reduce((value, key) => value?.[key], source);
}

describe('landing and dynamic learner localization', () => {
  it('builds complete compact landing dictionaries for all 16 locales', async () => {
    const html = await readFile('index.html', 'utf8');
    const keys = landingI18nKeys(html);
    expect(keys.length).toBeGreaterThan(250);
    for (const locale of LOCALES) {
      const source = JSON.parse(await readFile(`i18n/${locale}.json`, 'utf8'));
      const compact = compactLandingDictionary(source, keys);
      for (const key of keys) expect(getPath(compact, key), `${locale}:${key}`).toEqual(expect.any(String));
    }
  });

  it('does not fall back to English for the dynamic checkpoint UI', async () => {
    const english = JSON.parse(await readFile('i18n/en.json', 'utf8'));
    for (const locale of LOCALES.filter((code) => code !== 'en')) {
      const source = JSON.parse(await readFile(`i18n/${locale}.json`, 'utf8'));
      for (const key of DYNAMIC_KEYS) {
        expect(getPath(source, key), `${locale}:${key}`).not.toBe(getPath(english, key));
      }
    }
  });
});
