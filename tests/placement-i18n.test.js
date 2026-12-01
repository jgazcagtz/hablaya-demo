import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

import { ALLOWED_LANGS } from '../lib/languages.js';

const REQUIRED_PLACEMENT_KEYS = [
  'resultA0',
  'resultA1',
  'resultA2',
  'resultB1',
  'resultB2',
  'resultC1',
  'resultC2',
  'skill_reading',
  'skill_grammar',
  'skill_vocab',
  'skill_listening',
  'skill_speaking',
  'speakingTitle',
  'speakingHelp',
  'skipSpeaking',
  'startSpeaking',
  'playPrompt',
  'recordAnswer',
  'stopRecording',
  'speakingUnsupported',
  'transcribing',
  'scoringSpeaking',
  'speakingRetry',
  'recording',
  'errorBadItem',
];

function readLocale(lang) {
  return JSON.parse(fs.readFileSync(path.join(process.cwd(), 'i18n', `${lang}.json`), 'utf8'));
}

describe('placement localization coverage', () => {
  it('has non-empty placement result, skill, and speaking labels for every supported UI language', () => {
    expect(ALLOWED_LANGS).toHaveLength(16);
    for (const lang of ALLOWED_LANGS) {
      const locale = readLocale(lang);
      const missing = REQUIRED_PLACEMENT_KEYS.filter((key) => !String(locale.placement?.[key] || '').trim());
      expect(missing, `${lang} missing placement keys`).toEqual([]);
    }
  });
});
