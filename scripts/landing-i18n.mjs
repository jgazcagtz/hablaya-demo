import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

const ATTR_RE = /\b(?:data-i18n|data-i18n-aria|data-i18n-alt|data-llm-prompt-i18n)="([^"]+)"/g;

function getPath(source, dotted) {
  return String(dotted).split('.').reduce((value, key) => value && value[key], source);
}

function setPath(target, dotted, value) {
  const parts = String(dotted).split('.');
  let cursor = target;
  parts.forEach((part, index) => {
    if (index === parts.length - 1) cursor[part] = value;
    else cursor = cursor[part] ||= {};
  });
}

export function landingI18nKeys(html = '') {
  return [...new Set([...String(html).matchAll(ATTR_RE)].map((match) => match[1]))].sort();
}

export function compactLandingDictionary(dictionary = {}, keys = []) {
  const output = {};
  for (const key of keys) {
    const value = getPath(dictionary, key);
    if (typeof value === 'string') setPath(output, key, value);
  }
  return output;
}

export async function emitLandingDictionaries({ root, outputRoot }) {
  const html = await readFile(join(root, 'index.html'), 'utf8');
  const keys = landingI18nKeys(html);
  const localeDir = join(root, 'i18n');
  const outputDir = join(outputRoot, 'i18n', 'landing');
  await mkdir(outputDir, { recursive: true });
  const locales = ['en', 'es', 'pt', 'fr', 'it', 'de', 'ja', 'zh', 'ko', 'ar', 'hi', 'nl', 'pl', 'tr', 'id', 'ru'];
  const coverage = {};
  for (const locale of locales) {
    const dictionary = JSON.parse(await readFile(join(localeDir, `${locale}.json`), 'utf8'));
    const compact = compactLandingDictionary(dictionary, keys);
    const compactKeys = landingI18nKeysFromObject(compact);
    const missing = keys.filter((key) => !compactKeys.has(key));
    if (missing.length) throw new Error(`landing_i18n_missing:${locale}:${missing.join(',')}`);
    await writeFile(join(outputDir, `${locale}.json`), JSON.stringify(compact));
    coverage[locale] = compactKeys.size;
  }
  return { keys: keys.length, coverage };
}

function landingI18nKeysFromObject(value, prefix = '', output = new Set()) {
  for (const [key, child] of Object.entries(value || {})) {
    const next = prefix ? `${prefix}.${key}` : key;
    if (child && typeof child === 'object' && !Array.isArray(child)) landingI18nKeysFromObject(child, next, output);
    else if (typeof child === 'string') output.add(next);
  }
  return output;
}
