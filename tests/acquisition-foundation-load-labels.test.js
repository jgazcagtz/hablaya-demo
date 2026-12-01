import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { describe, expect, it } from 'vitest';

const landing = readFileSync('script.js', 'utf8');
const onboarding = readFileSync('app/views/onboarding.js', 'utf8');
const loadFunction = landing.slice(landing.indexOf('function shouldLoadPublicPracticeIntent()'), landing.indexOf('// Initialize the app when DOM is loaded'));
const labelsFunction = onboarding.slice(onboarding.indexOf('function onboardingPickerLabels()'), onboarding.indexOf('function renderStep1(host)'));

function shouldLoad(search, { pending = '', blocked = false } = {}) {
  const window = { location: { search } };
  Object.defineProperty(window, 'sessionStorage', {
    get() {
      if (blocked) throw new Error('storage_denied');
      return { getItem(key) { return key === 'habla.publicPracticeIntent.v1' ? pending : null; } };
    },
  });
  return vm.runInNewContext(`(${loadFunction})()`, { window, URLSearchParams });
}

function labels(dict = {}) {
  const t = key => key.split('.').reduce((value, part) => value?.[part], dict);
  return vm.runInNewContext(`(${labelsFunction})()`, { t });
}

describe('acquisition foundation loading and picker labels', () => {
  it.each(['', '?lang=fr', '?entry=onboarding&target=ko&lang=ko'])('avoids the intent module on ordinary landing %s', search => {
    expect(shouldLoad(search)).toBe(false);
  });

  it('loads for an explicit practice or existing pending intent, including cleanup of malformed pending data', () => {
    expect(shouldLoad('?entry=onboarding&practice=fr-cafe-v1')).toBe(true);
    expect(shouldLoad('?practice=')).toBe(true);
    expect(shouldLoad('', { pending: '{"id":"fr-cafe-v1"}' })).toBe(true);
    expect(shouldLoad('', { pending: 'malformed' })).toBe(true);
  });

  it('keeps explicit practice capture working when storage is unavailable', () => {
    expect(shouldLoad('', { blocked: true })).toBe(false);
    expect(shouldLoad('?practice=ko-restaurant-v1', { blocked: true })).toBe(true);
  });

  it('keeps capture before URL cleanup and post-auth cached intent recovery behind the load guard', () => {
    expect(landing).toMatch(/if \(shouldLoadPublicPracticeIntent\(\)\)\s*\{\s*import\('\/app\/lib\/publicPracticeIntent.js'\)/);
    expect(landing.indexOf('api.capturePublicPracticeIntent(window.location.href)')).toBeLessThan(landing.indexOf("url.searchParams.delete('practice')"));
    expect(landing).toContain('publicPracticeIntentApi.getPendingPublicPracticeIntent()?.id');
    expect(landing).toContain(': intent.practice;');
  });

  it.each(['en', 'fr', 'ko'])('uses existing %s translations in both onboarding pickers', locale => {
    const dict = JSON.parse(readFileSync(`i18n/${locale}.json`, 'utf8'));
    const result = labels(dict);
    for (const key of ['searchPlaceholder', 'searchLabel', 'noMatches', 'voiceReady', 'toneBeta', 'structuredCourse', 'coursePreview', 'aiPractice']) {
      expect(result[key]).toBe(dict.langPicker[key]);
    }
    expect(result.lockedUnlock).toBe(dict.support.unlockLanguagesShort);
    expect(onboarding.match(/labels: onboardingPickerLabels\(\)/g)).toHaveLength(2);
  });

  it('retains existing English fallback when a dictionary key has no reviewed translation', () => {
    const result = labels();
    expect(Object.keys(result)).toHaveLength(10);
    expect(result.searchLabel).toBe('Search languages');
    expect(result.chooseLanguage).toBe('Choose language');
    expect(result.lockedUnlock).toBe('Unlock all languages');
    expect(result.noMatches).toContain('{query}');
  });
});
