#!/usr/bin/env node
import fs from 'node:fs';

const ENDPOINT = 'https://api.elevenlabs.io/v1/pronunciation-dictionaries/add-from-rules';

function arg(name, fallback = '') {
  const prefix = `--${name}=`;
  const found = process.argv.find((item) => item.startsWith(prefix));
  return found ? found.slice(prefix.length) : fallback;
}

function hasFlag(name) {
  return process.argv.includes(`--${name}`);
}

function normalizeLang(raw) {
  const code = String(raw || 'en').trim().toLowerCase();
  return /^[a-z]{2}$/.test(code) ? code : 'en';
}

function loadWordsFile(file) {
  if (!file) return [];
  const text = fs.readFileSync(file, 'utf8');
  if (file.endsWith('.json')) {
    const data = JSON.parse(text);
    const items = Array.isArray(data) ? data : data.words;
    return (items || []).map((item) => {
      if (typeof item === 'string') return { string_to_replace: item, type: 'alias', alias: item };
      return item;
    });
  }
  return text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line && !line.startsWith('#'))
    .map((line) => {
      const [source, alias = source] = line.split(/\s*=>\s*/);
      return { string_to_replace: source.trim(), type: 'alias', alias: alias.trim() };
    });
}

const language = normalizeLang(arg('language', 'en'));
const name = arg('name', `HablaYa ${language.toUpperCase()} pronunciation rules`);
const description = arg(
  'description',
  'HablaYa tutor names, app names, learner saved words, and high-friction proper nouns.',
);
const apply = hasFlag('apply');
const wordsFile = arg('words-file', '');

const rules = [
  { string_to_replace: 'HablaYa', type: 'alias', alias: 'abla ya' },
  { string_to_replace: 'Sophia', type: 'alias', alias: 'so fee uh' },
  { string_to_replace: 'Marco', type: 'alias', alias: 'mar koh' },
  { string_to_replace: 'Yuki', type: 'alias', alias: 'you key' },
  { string_to_replace: 'Lucas', type: 'alias', alias: 'loo kus' },
  { string_to_replace: 'Nina', type: 'alias', alias: 'nee nuh' },
  { string_to_replace: 'Buy Me a Coffee', type: 'alias', alias: 'buy me a coffee' },
  ...loadWordsFile(wordsFile),
].filter((rule) => rule?.string_to_replace && rule?.type);

const payload = {
  name,
  description,
  rules,
  workspace_access: 'admin',
};

if (!apply) {
  console.log(JSON.stringify({
    dryRun: true,
    endpoint: ENDPOINT,
    language,
    envVar: `ELEVENLABS_PRON_DICT_${language.toUpperCase()}`,
    payload,
  }, null, 2));
  console.log('\nRun again with --apply to create the dictionary in ElevenLabs.');
  process.exit(0);
}

const apiKey = process.env.ELEVENLABS_API_KEY;
if (!apiKey) {
  console.error('ELEVENLABS_API_KEY is required for --apply.');
  process.exit(1);
}

const res = await fetch(ENDPOINT, {
  method: 'POST',
  headers: {
    'xi-api-key': apiKey,
    'Content-Type': 'application/json',
  },
  body: JSON.stringify(payload),
});

const text = await res.text();
if (!res.ok) {
  console.error(`ElevenLabs returned ${res.status}: ${text.slice(0, 500)}`);
  process.exit(1);
}

const data = JSON.parse(text);
console.log(JSON.stringify(data, null, 2));
if (data?.id) {
  const value = data.version_id ? `${data.id}:${data.version_id}` : data.id;
  console.log(`\nSet ${`ELEVENLABS_PRON_DICT_${language.toUpperCase()}`}=${value}`);
}
