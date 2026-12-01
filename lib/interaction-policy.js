import { normalizeLevel } from './levels.js';
import { ALLOWED_LANGS } from './languages.js';
import { normalizeVoicePreferences } from './voice-preferences.js';
export { normalizeVoicePreferences } from './voice-preferences.js';

export const VOICE_INTERACTION_VERSION = 1;
export const VOICE_ACTIONS = Object.freeze(['repeat', 'slower', 'help']);
const LANGUAGES = new Set(ALLOWED_LANGS);
const finite = (value, min, max) => typeof value === 'number' && Number.isFinite(value)
  && value >= min && value <= max ? value : null;

// These are interaction defaults, never an assessment or course-level change.
// Every supported language uses the same conservative policy; language-specific
// tuning must be supported by real-speaker evidence rather than script guesses.
export function resolveVoiceInteractionPolicy({ level, language = 'en', voicePreferences } = {}) {
  const effectiveLevel = normalizeLevel(level);
  const band = ['A0', 'A1'].includes(effectiveLevel) ? 0 : ['A2', 'B1'].includes(effectiveLevel) ? 1 : 2;
  const prefs = normalizeVoicePreferences(voicePreferences);
  const absoluteBeginner = effectiveLevel === 'A0';
  return {
    version: VOICE_INTERACTION_VERSION,
    language: LANGUAGES.has(language) ? language : 'en',
    effectiveLevel,
    endpointSilenceMs: Math.round(prefs.thinkingTimeMs ?? (absoluteBeginner ? 1800 : [1100, 800, 550][band])),
    speechSpeed: prefs.speechSpeed ?? (absoluteBeginner ? 0.75 : [0.85, 0.92, 1][band]),
    inputMode: prefs.inputMode,
  };
}

export function normalizeVoiceTurnEvidence(value) {
  if (!value || value.version !== VOICE_INTERACTION_VERSION) return null;
  const evidence = { version: VOICE_INTERACTION_VERSION };
  for (const [key, max] of [['utteranceDurationMs', 180000], ['pauseCount', 60], ['longPauseCount', 60]]) {
    const number = finite(value[key], 0, max);
    if (number !== null) evidence[key] = Math.round(number);
  }
  if (VOICE_ACTIONS.includes(value.action)) evidence.action = value.action;
  return evidence;
}

export function voiceInteractionPrompt(evidence) {
  const safe = normalizeVoiceTurnEvidence(evidence);
  if (!safe) return '';
  const action = {
    repeat: 'The learner tapped Repeat: repeat the last useful target phrase once, without adding a new task.',
    slower: 'The learner requested slower speech. Use a short clear phrase; the app controls actual audio speed.',
    help: 'The learner tapped Help me answer: model one short possible answer and offer two simple choices. Keep the same topic.',
  }[safe.action];
  const support = safe.longPauseCount >= 2
    ? 'The app observed repeated long pauses. Offer one concise scaffold and a shorter continuation. This timing is not a proficiency or pronunciation assessment.'
    : '';
  return [action, support].filter(Boolean).join('\n');
}
