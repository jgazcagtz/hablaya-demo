import fs from 'node:fs';
import path from 'node:path';
import { ACCESS_POLICY } from '../lib/access-policy.js';
import { SUPPORTER_PRACTICE_COPY } from './scope-supporter-copy.mjs';

const ROOT = process.cwd();
const failures = [];
const forbiddenEnglish = /100% free|completely free|everything is free|full access|every feature is open|every feature is free|every feature free|free for everyone|master 16 languages/i;

for (const name of fs.readdirSync(path.join(ROOT, 'i18n')).filter((file) => file.endsWith('.json'))) {
  const locale = name.replace('.json', '');
  const json = JSON.parse(fs.readFileSync(path.join(ROOT, 'i18n', name), 'utf8'));
  const policy = String(json.faq4A || '');
  const emailPolicy = String(json.emailTrialNote || '');
  const supportNote = String(json.supportHablaYaNote || '');
  const visible = [json.introNote, json.googleSignInPerk, emailPolicy, supportNote, json.faq4A, json.finalCtaSubtitle, json.how7PrivateDesc, json.free?.title]
    .map((value) => String(value || ''));
  const supporter = json.support || {};
  const expectedSupporter = SUPPORTER_PRACTICE_COPY[locale];
  if (!policy.includes('16') || !policy.includes('1')) failures.push(`${locale}: faq4A must state one-time 1+ and 16-language policy`);
  if (!emailPolicy || !supportNote) failures.push(`${locale}: auth access and support notes are required`);
  if (emailPolicy === supportNote) failures.push(`${locale}: auth access and support notes must be distinct`);
  if (visible.some((value) => forbiddenEnglish.test(value))) failures.push(`${locale}: legacy all-free claim remains`);
  if (!expectedSupporter) {
    failures.push(`${locale}: scoped supporter copy is missing`);
  } else {
    const exactSupporterCopy = {
      claimMatched: expectedSupporter.claim,
      unlockLead: expectedSupporter.lead,
      unlockLanguagesToast: expectedSupporter.lead,
      settingsBody: expectedSupporter.long,
      modalBody: expectedSupporter.long,
      impactBody: expectedSupporter.long,
      progressBody: expectedSupporter.progress,
      homeBannerBody: expectedSupporter.long,
      homeBannerBodyStripe: expectedSupporter.long,
      modalBodyStripe: expectedSupporter.long,
      impactBodyStripe: expectedSupporter.long,
      progressBodyStripe: expectedSupporter.progress,
      signInToDonate: expectedSupporter.signIn,
      donateUnlock: expectedSupporter.cta,
      unlockLanguagesShort: expectedSupporter.short,
    };
    for (const [key, expected] of Object.entries(exactSupporterCopy)) {
      if (supporter[key] !== expected) failures.push(`${locale}: support.${key} is not scoped to AI practice`);
    }
  }
}

if (ACCESS_POLICY.supporterUnlocksAllLanguages !== false
  || ACCESS_POLICY.supporterUnlocksAllAiPracticeLanguages !== true
  || ACCESS_POLICY.structuredCoursesIncludedInAllLanguages !== false) {
  failures.push('lib/access-policy.js: supporter entitlement scope is ambiguous');
}

for (const file of ['index.html', 'privacy.html', 'terms.html', 'llms.txt']) {
  const source = fs.readFileSync(path.join(ROOT, file), 'utf8');
  if (forbiddenEnglish.test(source)) failures.push(`${file}: legacy all-free claim remains`);
}

const landingFallbackSource = fs.readFileSync(path.join(ROOT, 'script.js'), 'utf8');
for (const required of [
  'La práctica con IA es gratis en un idioma objetivo.',
  'AI practice is free in one selected target language.',
  'A prática com IA é grátis em um idioma escolhido.',
]) {
  if (!landingFallbackSource.includes(required)) failures.push('script.js: landing fallback access policy is incomplete');
}

for (const rootName of ['blog', 'learn']) {
  const queue = [path.join(ROOT, rootName)];
  while (queue.length) {
    const current = queue.pop();
    for (const entry of fs.readdirSync(current, { withFileTypes: true })) {
      const full = path.join(current, entry.name);
      if (entry.isDirectory()) queue.push(full);
      else if (entry.name.endsWith('.html') && forbiddenEnglish.test(fs.readFileSync(full, 'utf8'))) {
        failures.push(path.relative(ROOT, full).replaceAll('\\', '/'));
      }
    }
  }
}

console.log(JSON.stringify({ locales: 16, generatedSurfaces: true, pass: failures.length === 0, failures }, null, 2));
if (failures.length) process.exitCode = 1;
