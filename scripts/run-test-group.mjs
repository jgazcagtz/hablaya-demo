import { readdirSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { resolve } from 'node:path';

const group = process.argv[2];
const mountedBrowserFiles = new Set(['frontend-chat-runtime.test.js', 'frontend-voice-runtime.test.js', 'frontend-voice-resume.test.js', 'frontend-voice-alignment.test.js', 'frontend-placement-voice-runtime.test.js', 'lesson-runtime.test.js', 'learn-beginner-runtime.test.js', 'frontend-learning-accessibility.test.js', 'frontend-ux-polish.test.js', 'frontend-cafe-layout.test.js']);
const responsivePatterns = {
  'responsive-landing': 'landing|generated blog|Spanish desktop nav|mobile menu|public practice handoff',
  'responsive-dashboard': 'learner dashboard|You progress|placement prompt|config-gated|real Games route|no-auth dashboard|admin dashboard',
  'responsive-practice': 'Games arcade|Practice and Vocab|Leagues',
  'responsive-chat': 'shipped page families|full chat|production-split|ultra-minimal chat|chat language picker',
  'responsive-course': 'Course V3|Lesson V3|forced-colors',
};
const files = readdirSync(resolve('tests'))
  .filter((name) => name.endsWith('.test.js'))
  .sort();

const mediaPattern = /(elevenlabs|voice|audio|realtimeStt|lipsync|caption|pronunciation|chat-voice)/i;
const cssContracts = new Set([
  'chat-topbar-css.test.js',
  'contrast-tokens.test.js',
  'css-ownership.test.js',
  'frontend-visual-contracts.test.js',
  'public-mobile-header.test.js',
]);
const learnerPattern = /(activity-catalog|chat-view|conversationStore|curriculum|games-view|languageTracks|learner-dashboard|levels|onboarding|placement(?!-i18n)|practice|profilePrefs|progress|prompts|srs|view-lifecycle|vocab)/i;

function belongs(name) {
  if (group === 'non-browser') return name !== 'frontend-responsive-render.test.js' && !mountedBrowserFiles.has(name);
  if (group === 'responsive-browser') return name === 'frontend-responsive-render.test.js' || mountedBrowserFiles.has(name);
  if (responsivePatterns[group]) return name === 'frontend-responsive-render.test.js';
  if (group === 'css-contracts') return cssContracts.has(name) || name === 'placement-i18n.test.js';
  if (group === 'media-voice') return mediaPattern.test(name) && name !== 'frontend-responsive-render.test.js';
  if (group === 'learner-views') {
    return learnerPattern.test(name)
      && !name.startsWith('api.')
      && !mediaPattern.test(name)
      && !cssContracts.has(name);
  }
  if (group === 'core-api') {
    return !belongsForOtherGroup(name);
  }
  return false;
}

function belongsForOtherGroup(name) {
  if (mountedBrowserFiles.has(name)) return true;
  if (name === 'frontend-responsive-render.test.js') return true;
  if (cssContracts.has(name) || name === 'placement-i18n.test.js') return true;
  if (mediaPattern.test(name)) return true;
  return learnerPattern.test(name) && !name.startsWith('api.');
}

const selected = files.filter(belongs).map((name) => `tests/${name}`);
if (!selected.length) {
  console.error(`[test-group] unknown or empty group: ${group || '(missing)'}`);
  process.exit(2);
}

console.log(`[test-group] ${group}: ${selected.length} files`);
const vitestArgs = [resolve('node_modules/vitest/vitest.mjs'), 'run', ...selected];
// Allow npm test -- --maxWorkers=4 on constrained local machines without
// changing which files belong to the requested verification group.
vitestArgs.push(...process.argv.slice(3));
if (group === 'non-browser') vitestArgs.push('--testTimeout', '120000', '--hookTimeout', '120000');
if (responsivePatterns[group]) vitestArgs.push('-t', responsivePatterns[group]);
if (group === 'responsive-browser') vitestArgs.push('--testTimeout', '600000', '--hookTimeout', '600000');
const result = spawnSync(process.execPath, vitestArgs, {
  stdio: 'inherit',
  env: process.env,
});
process.exit(result.status ?? 1);
