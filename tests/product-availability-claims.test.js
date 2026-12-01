import {
  existsSync,
  readFileSync,
  readdirSync,
  statSync,
} from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { ACCESS_POLICY } from '../lib/access-policy.js';
import { ALLOWED_LANGS } from '../lib/languages.js';
import {
  COURSE_UNAVAILABLE_COPY,
  REMOVED_COURSE_DISCLOSURES,
} from '../scripts/course-beta-copy.mjs';
import { SUPPORTER_PRACTICE_COPY } from '../scripts/scope-supporter-copy.mjs';

const ROOT = process.cwd();

function read(path) {
  return readFileSync(join(ROOT, path), 'utf8');
}

function textFilesUnder(relativePath) {
  const absolutePath = join(ROOT, relativePath);
  if (!existsSync(absolutePath)) return [];
  if (!statSync(absolutePath).isDirectory()) return [relativePath];
  return readdirSync(absolutePath, { withFileTypes: true }).flatMap((entry) => {
    const child = join(relativePath, entry.name);
    if (entry.isDirectory()) return textFilesUnder(child);
    return /\.(?:html?|js|json|txt|xml|webmanifest)$/i.test(entry.name) ? [child] : [];
  });
}

describe('staged course availability claims', () => {
  it('separates 16-language AI practice from structured-course availability', () => {
    const publicCopy = [
      read('index.html'),
      read('app.html'),
      read('about.html'),
      read('terms.html'),
      read('llms.txt'),
      read('manifest.json'),
      read('script.js'),
      read('lib/access-policy.js'),
      read('scripts/generate-seo-content.mjs'),
    ].join('\n');

    expect(publicCopy).toMatch(/AI (?:voice and text |voice, text, )?practice.{0,80}16 languages/is);
    expect(publicCopy).not.toMatch(/course betas?|beta courses?/i);
    expect(publicCopy).toContain('Structured course access is shown only after the build release manifest passes');
    expect(publicCopy).not.toMatch(/AI-authored.{0,120}CEFR-aligned/is);
    expect(publicCopy).not.toMatch(/not externally CEFR-certified/i);
    expect(publicCopy).not.toMatch(/human editorial review is ongoing/i);
    expect(publicCopy).not.toMatch(/Structured courses are in development, starting with English and Spanish/i);
    expect(publicCopy).not.toMatch(/(?:complete|full|structured|certified) courses?.{0,60}(?:all )?16 languages/i);
    expect(publicCopy).not.toMatch(/Every feature.{0,120}(?:all )?16/i);
    expect(publicCopy).not.toMatch(/Master 16 languages/i);
    expect(publicCopy).not.toMatch(/allFeaturesIncludedInFreeLanguage:\s*true/i);
    expect(publicCopy).not.toMatch(/One language free.{0,80}switch among all 16/i);
    expect(publicCopy).not.toMatch(/Switch among all 16 languages as a supporter/i);
  });

  it('keeps neutral course availability messages in all localized dictionaries', () => {
    const localizedPublicCopy = ALLOWED_LANGS
      .map((language) => read(`i18n/${language}.json`))
      .join('\n');
    expect(localizedPublicCopy).not.toMatch(/Recorre la ruta completa creada con IA.{0,180}certificación externa/is);
    for (const language of ALLOWED_LANGS) {
      const dictionary = JSON.parse(read(`i18n/${language}.json`));
      expect(dictionary.heroSubtitle2026, language).toContain('16');
      expect(dictionary.heroSubtitle2026.length, language).toBeGreaterThan(20);
      expect(dictionary.googleSignInPerk, language).not.toMatch(/Every feature/i);
      expect(dictionary.langPicker?.structuredCourse, language).toBeTruthy();
      expect(dictionary.langPicker?.coursePreview, language).toBeTruthy();
      expect(dictionary.langPicker?.aiPractice, language).toBeTruthy();
      expect(dictionary, language).not.toHaveProperty('courseBeta');
      for (const value of [
        dictionary.free?.body,
        dictionary.termsText,
        dictionary.emailTrialNote,
        dictionary.heroSubtitle2026,
        dictionary.faqCatchA,
        dictionary.faq4A,
      ]) {
        expect(value, language).toEqual(expect.any(String));
      }
      expect(dictionary.learn?.pairUnavailableBody, language).toBeTruthy();
      expect(dictionary.learn?.languageUnavailableBody, language).toBeTruthy();
      expect(dictionary.learn?.contentUnavailableBody, language).toBeTruthy();
      expect(dictionary.learn?.coursePreview, language).toBeTruthy();
      expect(dictionary.learn?.pairUnavailableBody, language)
        .toBe(COURSE_UNAVAILABLE_COPY[language].pair);
      expect(dictionary.learn?.languageUnavailableBody, language)
        .toBe(COURSE_UNAVAILABLE_COPY[language].language);
      expect(dictionary.learn?.contentUnavailableBody, language)
        .toBe(COURSE_UNAVAILABLE_COPY[language].preparing);
      expect(dictionary.learn?.pairUnavailableBody, language)
        .not.toBe(dictionary.learn?.languageUnavailableBody);
    }
  });

  it('removes the former disclosure family from all 16 runtime and distribution surfaces', () => {
    const sourceFiles = [
      'index.html',
      'app.html',
      'about.html',
      'terms.html',
      'manifest.json',
      'llms.txt',
      'script.js',
      ...textFilesUnder('app'),
      ...textFilesUnder('blog'),
      ...textFilesUnder('learn'),
      ...textFilesUnder('i18n'),
    ];
    const distributionFiles = textFilesUnder('dist');
    const runtimeFiles = [...new Set([...sourceFiles, ...distributionFiles])];
    const runtimeEntries = runtimeFiles.map((path) => {
      const text = read(path);
      return { path, text };
    });
    const joinedRuntime = runtimeEntries.map((entry) => entry.text).join('\n');

    for (const [language, disclosure] of Object.entries(REMOVED_COURSE_DISCLOSURES)) {
      expect(
        joinedRuntime,
        `${language}: former disclosure remains in a runtime or distribution surface`,
      ).not.toContain(disclosure);
      for (const dictionaryPath of [
        `i18n/${language}.json`,
        `dist/i18n/${language}.json`,
      ]) {
        if (!existsSync(join(ROOT, dictionaryPath))) continue;
        const dictionary = JSON.parse(read(dictionaryPath));
        expect(dictionary, dictionaryPath).not.toHaveProperty('courseBeta');
        expect(dictionary.learn, dictionaryPath).not.toHaveProperty('editorialPreview');
      }
    }

    expect(joinedRuntime).not.toMatch(/courseBeta\./);
    expect(joinedRuntime).not.toContain('data-i18n="courseBeta.');
    expect(joinedRuntime).not.toMatch(/course betas?|beta courses?/i);
    expect(joinedRuntime).not.toMatch(/Recorre la ruta completa creada con IA/i);
  });

  it('renders a truthful Learn fallback without disabling AI practice', () => {
    const learn = read('app/views/learn.js');
    expect(learn).toContain('course_v3_language_unavailable');
    expect(learn).toContain('course_v3_pair_unavailable');
    expect(learn).toContain('course_v3_content_unpublished');
    expect(learn).toContain("'learn.pairUnavailableBody'");
    expect(learn).toContain("'learn.languageUnavailableBody'");
    expect(learn).toContain('href="#talk?mode=text"');
    expect(learn).toContain('href="#talk?mode=voice"');
    expect(learn).toContain('href="#practice"');
  });

  it('labels synthesized pronunciation audio as a reference voice', () => {
    const mirror = read('app/views/mirror.js');
    expect(mirror).toContain('Reference voice');
    expect(mirror).not.toContain('Native voice');
    for (const language of ALLOWED_LANGS) {
      const dictionary = JSON.parse(read(`i18n/${language}.json`));
      expect(dictionary.mirror?.native, language).toBeTruthy();
      expect(dictionary.mirror?.native, language).not.toMatch(/native voice/i);
    }
  });

  it('scopes every supporter unlock to AI practice rather than structured courses', () => {
    expect(ACCESS_POLICY).toMatchObject({
      supporterUnlocksAllLanguages: false,
      supporterUnlocksAllAiPracticeLanguages: true,
      structuredCoursesIncludedInAllLanguages: false,
    });
    for (const [language, expected] of Object.entries(SUPPORTER_PRACTICE_COPY)) {
      const dictionary = JSON.parse(read(`i18n/${language}.json`));
      expect(dictionary.support?.claimMatched, language).toBe(expected.claim);
      expect(dictionary.support?.unlockLead, language).toBe(expected.lead);
      expect(dictionary.support?.unlockLanguagesToast, language).toBe(expected.lead);
      expect(dictionary.support?.settingsBody, language).toBe(expected.long);
      expect(dictionary.support?.progressBodyStripe, language).toBe(expected.progress);
      expect(dictionary.support?.signInToDonate, language).toBe(expected.signIn);
      expect(dictionary.support?.unlockLanguagesShort, language).toBe(expected.short);
    }
    expect(read('api/stripe/checkout-session.js')).toContain(
      "name: 'HablaYa: 16 AI practice languages + placement retakes'",
    );
  });
});
