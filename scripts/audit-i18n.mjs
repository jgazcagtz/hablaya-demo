import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { ACTIVITY_CATALOG } from '../lib/activity-catalog.js';
import { LANGUAGE_GOALS, UNIVERSAL_GOALS } from '../lib/languageGoals.js';
import { ALLOWED_LANGS } from '../lib/languages.js';
import { PERSONAS } from '../app/lib/personas.js';
import { STARTER_PACKS } from '../lib/starter-packs.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const LOCALE_DIR = path.join(ROOT, 'i18n');
const APP_SOURCE_DIRS = ['app', 'lib', 'api'];

// Streak milestone copy is keyed dynamically (`streak.milestone.${days}`), so
// source scanning cannot discover it. Pin the full family so no locale's
// celebration toasts ever fall back to English.
const STREAK_MILESTONE_DAYS = [3, 7, 14, 30, 60, 100, 200, 365];
const REQUIRED_KEY_FAMILIES = STREAK_MILESTONE_DAYS.map((days) => `streak.milestone.${days}`);

const REQUIRED_RECENT_KEYS = [
  'a11y.skipToContent',
  'a11y.home',
  'a11y.enterFullscreen',
  'a11y.exitFullscreen',
  'a11y.changeTheme',
  'a11y.primaryNavigation',
  'a11y.mobileNavigation',
  'a11y.collapseSidebar',
  'a11y.expandSidebar',
  'activity.audioEnhanced',
  'activity.reason.game',
  'activity.reason.practice',
  'activity.reason.scenario',
  'activity.reason.vocab',
  'home.next.pronRepairCta',
  'routes.announced',
  'reflection.prompt',
  'reflection.needsHelp',
  'reflection.almost',
  'reflection.canDo',
  'practice.mixed.grading',
  'practice.mixed.responsePlaceholder',
  'settings.accessibilityTitle',
  'settings.motionReduced',
  'settings.soundEffectsBody',
  'vocab.activities.body',
  'vocab.activities.eyebrow',
  'vocab.activities.title',
  'vocab.deckLabel',
  'vocab.deckPicker',
  'vocab.emptyBodyForLanguage',
  'vocab.emptyTitleForLanguage',
];

const NON_LOCALIZED_VALUE_PATTERNS = [
  /^(?:HablaYa!?|AI|CEFR|XP|SRS|TTS|RTL|FAQ|Google|Stripe|ElevenLabs|Cerebras|DeepSeek)$/i,
  /^(?:DELE|SIELE|IELTS|TOEFL|Cambridge|CELPE-Bras|CAPLE|DELF|DALF|TCF|CILS|CELI|PLIDA|TestDaF|JLPT|HSK|TOPIK|ALPT|CIMA|TÖMER)(?:\b|\s|\()/i,
  /^(?:K-pop|J-pop|K-drama|Bollywood|Nollywood|Anime|Manga|Voseo|Keigo|Oktoberfest|Ausbildung|Fado|Samba|Bossa nova|Pierogi)$/i,
  /^[\d\s+./%:&()–—-]+$/,
  // Placeholder-only strings ("{n}/{total}", "{n}/{total} - {source}") carry
  // no translatable words, so locales may share them verbatim.
  /^(?:\{[^}]+\}|[\s\d./%·•:()–—-])+$/,
];

const LEAK_GUARDED_PREFIXES = [
  'a11y.',
  'activity.',
  'chat.lesson.',
  'chat.prompts.',
  'games.',
  'support.',
  'vocab.activities.',
  'vocab.deck',
  'vocab.empty',
  'voice2.saveLastPhrase',
  'home.next.pronRepairCta',
  'routes.',
  'reflection.',
  'mastery.feedback.',
  'mastery.repair.',
  'settings.accessibility',
  'settings.motion',
  'settings.celebrations',
  'settings.haptics',
  'settings.soundEffects',
  'heroSubtitle2026',
  'how3Desc',
  'how6TreeTitle',
  'blogLeadFactLevels',
  'levels.',
  'placement.result',
];

const SCRIPT_RULES = {
  ar: /[\u0600-\u06ff]/u,
  hi: /[\u0900-\u097f]/u,
  ja: /[\u3040-\u30ff\u3400-\u9fff]/u,
  ko: /[\uac00-\ud7af]/u,
  ru: /[\u0400-\u04ff]/u,
  zh: /[\u3400-\u9fff]/u,
};

const DIACRITIC_RULES = {
  de: /[äöüß]/iu,
  es: /[áéíóúñü]/iu,
  fr: /[àâçéèêëîïôûùüÿœ]/iu,
  it: /[àèéìòóù]/iu,
  pl: /[ąćęłńóśźż]/iu,
  pt: /[áéíóúâêôãõç]/iu,
  tr: /[çğıİöşü]/u,
};

function read(file) {
  return fs.readFileSync(path.join(ROOT, file), 'utf8');
}

function walk(dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const file = path.join(dir, entry.name);
    return entry.isDirectory() ? walk(file) : [file];
  });
}

function flatten(value, prefix = '', out = {}) {
  for (const [key, child] of Object.entries(value || {})) {
    const next = prefix ? `${prefix}.${key}` : key;
    if (child && typeof child === 'object' && !Array.isArray(child)) flatten(child, next, out);
    else if (typeof child === 'string') out[next] = child;
  }
  return out;
}

function placeholders(value = '') {
  return [...String(value).matchAll(/\{[^}]+\}/g)].map((match) => match[0]).sort();
}

function htmlTags(value = '') {
  return [...String(value).matchAll(/<\/?[^>]+>/g)].map((match) => match[0]);
}

function isAllowedSharedValue(value = '') {
  return NON_LOCALIZED_VALUE_PATTERNS.some((pattern) => pattern.test(String(value).trim()));
}

function hasReplacementPunctuation(value = '') {
  // Mojibake in localized UI often appears as a single missing diacritic
  // between letters ("Le?on") or a double placeholder ("??"). A standalone
  // sentence-ending question mark remains valid and is intentionally allowed.
  return /\?{2,}|[\p{L}\p{M}]\?[\p{L}\p{M}]/u.test(String(value));
}

function collectRequiredKeys() {
  const keys = new Set([...REQUIRED_RECENT_KEYS, ...REQUIRED_KEY_FAMILIES]);
  const add = (key) => {
    if (key && key.includes('.') && !/[${}`]/.test(key)) keys.add(key);
  };

  const sources = APP_SOURCE_DIRS
    .flatMap((dir) => walk(path.join(ROOT, dir)))
    .filter((file) => /\.(?:js|html)$/i.test(file));
  sources.push(path.join(ROOT, 'index.html'), path.join(ROOT, 'app.html'));

  for (const file of sources) {
    const source = fs.readFileSync(file, 'utf8');
    for (const match of source.matchAll(/\b(?:t|tr|tx)\(\s*['"]([^'"]+)['"]/g)) add(match[1]);
    for (const match of source.matchAll(/\b(?:title|body|sub|label|reason|description|aria|prompt|cta)Key\s*:\s*['"]([^'"]+)['"]/g)) add(match[1]);
    // Metadata-object keys (GAME_MODES, GENERATED_MODE_TEMPLATES, …) reference
    // locales through plain properties like `title: 'games.memory.title'` —
    // the *Key suffix scan never saw them, which is how the dictationDash
    // family stayed English-only in every locale. Only template-copy property
    // names count, so retry-loop labels and telemetry reasons stay out.
    for (const match of source.matchAll(/\b(?:title|sub|prompt|completeTitle|completeBody|play|playing|tag|imageAlt)\s*:\s*['"]([a-z][A-Za-z0-9]*(?:\.[A-Za-z0-9]+){1,6})['"]/g)) add(match[1]);
    for (const match of source.matchAll(/data-i18n(?:-aria|-attr|-alt)?=["']([^"']+)["']/g)) {
      const value = match[1];
      if (!value.includes(':')) add(value);
      else {
        for (const part of value.split(';')) add(part.split(':').slice(1).join(':').trim());
      }
    }
  }

  for (const activity of ACTIVITY_CATALOG) {
    add(activity.titleKey);
    add(activity.reasonKey);
  }

  return [...keys].sort();
}

function collectGoalKeysByLanguage() {
  const byLanguage = Object.fromEntries(ALLOWED_LANGS.map((language) => [language, []]));
  const all = [];
  const universal = UNIVERSAL_GOALS.map((goal) => `goals.universal.${goal.id}`);
  all.push(...universal);
  for (const [language, groups] of Object.entries(LANGUAGE_GOALS)) {
    const keys = [];
    for (const group of ['exams', 'cultural', 'regional']) {
      for (const goal of groups[group] || []) keys.push(`goals.${language}.${goal.id}`);
    }
    const dialect = groups.dialectChoice;
    if (dialect?.key) {
      for (const option of dialect.options || []) keys.push(`goals.${language}.${dialect.key}.${option}`);
    }
    if (byLanguage[language]) byLanguage[language].push(...keys);
    all.push(...keys);
  }
  return { all: [...new Set(all)].sort(), universal, byLanguage };
}

function auditStarterPacks(issues) {
  for (const language of ALLOWED_LANGS) {
    const rows = STARTER_PACKS[language];
    if (!Array.isArray(rows) || rows.length < 8) {
      issues.push(`${language}:starter-pack must contain at least 8 rows`);
      continue;
    }
    const targetText = rows.map(([word, , , sentence]) => `${word} ${sentence}`).join(' ');
    if (SCRIPT_RULES[language] && rows.some(([word, , , sentence]) => !SCRIPT_RULES[language].test(`${word} ${sentence}`))) {
      issues.push(`${language}:starter-pack contains transliterated target text`);
    }
    if (DIACRITIC_RULES[language] && !DIACRITIC_RULES[language].test(targetText)) {
      issues.push(`${language}:starter-pack is missing required native diacritics`);
    }
  }
}

function auditKaraoke(issues) {
  for (const language of ALLOWED_LANGS) {
    const file = path.join(LOCALE_DIR, 'karaoke', `${language}.json`);
    const data = JSON.parse(fs.readFileSync(file, 'utf8'));
    if (!Array.isArray(data.items) || data.items.length < 10) issues.push(`${language}:karaoke needs at least 10 items`);
    if (SCRIPT_RULES[language]) {
      for (const item of data.items || []) {
        if (!SCRIPT_RULES[language].test(String(item.text || ''))) issues.push(`${language}:karaoke:${item.id} is not in native script`);
      }
    }
    const targetText = (data.items || []).map((item) => item.text || '').join(' ');
    if (DIACRITIC_RULES[language] && !DIACRITIC_RULES[language].test(targetText)) {
      issues.push(`${language}:karaoke is missing required native diacritics`);
    }
  }
}

function auditPersonaBios(issues) {
  // Every tutor persona must describe itself in every UI locale; the picker
  // renders `bio[lang] || bio.en`, so a missing locale silently falls back.
  for (const persona of PERSONAS) {
    const bio = persona.bio || {};
    for (const language of ALLOWED_LANGS) {
      if (!bio[language] || !String(bio[language]).trim()) {
        issues.push(`persona:${persona.id} bio missing ${language}`);
      }
    }
  }
}

function auditFullParity(dictionaries, english, warnings) {
  // Informational class: reports drift between each locale's key tree and the
  // canonical English tree without failing the audit. Missing keys that are
  // also required are already covered by the hard failures above; this catches
  // everything else (and legacy extras that en.json does not carry).
  for (const language of ALLOWED_LANGS) {
    if (language === 'en') continue;
    const dictionary = dictionaries[language];
    const missing = Object.keys(english).filter((key) => !Object.prototype.hasOwnProperty.call(dictionary, key));
    const legacyExtras = Object.keys(dictionary).filter((key) => !Object.prototype.hasOwnProperty.call(english, key));
    if (missing.length) {
      const sample = missing.slice(0, 10).join(', ');
      warnings.push(`${language}: missing ${missing.length} key(s) vs en: ${sample}${missing.length > 10 ? ', …' : ''}`);
    }
    if (legacyExtras.length) {
      warnings.push(`${language}: ${legacyExtras.length} legacy extra key(s) not in en: ${legacyExtras.join(', ')}`);
    }
  }
}

function auditSeoOutput(issues) {
  const forbidden = {
    de: /\b(?:moechte|Koennen|Worter|Hore|Mueller)\b/i,
    hi: /\b(?:Kaccha papad|Kripya dheere|Mujhe ticket|Main Hindi)\b/i,
    pl: /\b(?:Chrzaszcz|Poprosze|Prosze mowic|Ucze sie|Powtorzmy)\b/i,
    pt: /\b(?:voce|nao|proxima|util)\b/i,
    ru: /\b(?:Na dvore|Pozhaluysta|Gde nahoditsya|Davaite)\b/i,
    tr: /\b(?:Lutfen|Turkce|Tanistigimiza|Bugun|cumleyi|gelistirmek)\b/i,
  };
  for (const language of ALLOWED_LANGS) {
    const files = [path.join(ROOT, 'learn', language, 'index.html')];
    const blogDir = path.join(ROOT, 'blog', language);
    if (fs.existsSync(blogDir)) files.push(...walk(blogDir).filter((file) => file.endsWith('.html')));
    for (const file of files) {
      const source = fs.readFileSync(file, 'utf8');
      if (/\uFFFD|\?{3,}|HABLASLOT|HABLA_SPLIT|HX\d+/.test(source)) issues.push(`${path.relative(ROOT, file)}:damaged generated copy`);
      if (forbidden[language]?.test(source.replace(/<[^>]+>/g, ' '))) issues.push(`${path.relative(ROOT, file)}:non-native spelling or transliteration`);
    }
  }
}

const requiredKeys = collectRequiredKeys();
const goalKeys = collectGoalKeysByLanguage();
const dictionaries = Object.fromEntries(ALLOWED_LANGS.map((language) => {
  const file = path.join(LOCALE_DIR, `${language}.json`);
  return [language, flatten(JSON.parse(fs.readFileSync(file, 'utf8')))];
}));
const english = dictionaries.en;
const issues = [];

for (const key of goalKeys.all) {
  if (!Object.prototype.hasOwnProperty.call(english, key)) issues.push(`en:${key} is missing from canonical goals`);
}

for (const language of ALLOWED_LANGS) {
  const dictionary = dictionaries[language];
  const languageRequiredKeys = new Set([
    ...requiredKeys,
    ...goalKeys.universal,
    ...(goalKeys.byLanguage[language] || []),
  ]);
  for (const key of [...languageRequiredKeys].sort()) {
    if (!Object.prototype.hasOwnProperty.call(dictionary, key)) {
      issues.push(`${language}:${key} is missing`);
      continue;
    }
    const value = dictionary[key];
    if (!value && !(key === 'heroLine2' && ['ja', 'ko'].includes(language))) issues.push(`${language}:${key} is empty`);
    if (english[key]) {
      if (JSON.stringify(placeholders(value)) !== JSON.stringify(placeholders(english[key]))) issues.push(`${language}:${key} placeholder mismatch`);
      if (JSON.stringify(htmlTags(value)) !== JSON.stringify(htmlTags(english[key]))) issues.push(`${language}:${key} HTML-tag mismatch`);
      const guarded = LEAK_GUARDED_PREFIXES.some((prefix) => key === prefix || key.startsWith(prefix))
        || key.startsWith('goals.universal.')
        || key.startsWith(`goals.${language}.`);
      if (language !== 'en' && guarded && value === english[key] && /[A-Za-z]{3}/.test(value) && !isAllowedSharedValue(value)) {
        issues.push(`${language}:${key} still mirrors English`);
      }
    }
  }
  const raw = fs.readFileSync(path.join(LOCALE_DIR, `${language}.json`), 'utf8');
  if (/\uFFFD|\?{3,}|HABLASLOT|HABLA_SPLIT|HX\d+/.test(raw)) issues.push(`${language}:locale contains damaged copy`);
  for (const [key, value] of Object.entries(dictionary)) {
    if (hasReplacementPunctuation(value)) issues.push(`${language}:${key} contains replacement punctuation`);
  }
}

auditStarterPacks(issues);
auditKaraoke(issues);
auditSeoOutput(issues);
auditPersonaBios(issues);

const warnings = [];
auditFullParity(dictionaries, english, warnings);

if (issues.length) {
  console.error(`[i18n-audit] ${issues.length} issue(s)`);
  for (const issue of issues) console.error(`- ${issue}`);
  if (warnings.length) {
    console.error(`[i18n-audit] ${warnings.length} parity warning(s) (informational, does not fail the audit):`);
    for (const warning of warnings) console.error(`- ${warning}`);
  }
  process.exitCode = 1;
} else if (warnings.length) {
  console.warn(`[i18n-audit] ${ALLOWED_LANGS.length} locales, ${requiredKeys.length} learner-visible keys, starter packs, Karaoke, personas, and generated SEO passed with ${warnings.length} parity warning(s):`);
  for (const warning of warnings) console.warn(`- ${warning}`);
} else {
  console.log(`[i18n-audit] ${ALLOWED_LANGS.length} locales, ${requiredKeys.length} learner-visible keys, starter packs, Karaoke, personas, and generated SEO passed`);
}
