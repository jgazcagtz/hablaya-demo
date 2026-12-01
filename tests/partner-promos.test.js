import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import { ALLOWED_LANGS } from '../lib/languages.js';
const state = vi.hoisted(() => ({ dict: {} }));
vi.mock('/i18n/index.js', () => ({ t: (key) => key.split('.').reduce((value, part) => value?.[part], state.dict) }));
import { partnerPromosHTML } from '../app/components/partnerPromos.js';

describe('localized internal promotions', () => {
  it.each(ALLOWED_LANGS)('renders complete copy and safe direct links in %s', (locale) => {
    state.dict = JSON.parse(readFileSync(`i18n/${locale}.json`, 'utf8'));
    const html = partnerPromosHTML();
    for (const key of ['label', 'zentix', 'minitiendai', 'visit']) expect(state.dict.partners[key]).toBeTruthy();
    expect(html).toContain('href="https://zentixchatbot.cloud/"');
    expect(html).toContain('href="https://minitiendai.com/"');
    expect(html.match(/rel="sponsored noopener noreferrer"/g)).toHaveLength(2);
    expect(html).not.toMatch(/<script|<iframe|undefined/);
    expect(state.dict.support.accessOffer).toBeTruthy();
    expect(state.dict.support.firstPlacementFree).toBeTruthy();
    expect(state.dict.support.retakeDonate).toBeTruthy();
  });
});
