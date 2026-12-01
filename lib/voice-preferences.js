// Explicit learner controls, independent of assessed proficiency.
export const DEFAULT_VOICE_PREFERENCES = Object.freeze({
  speechSpeed: null,
  thinkingTimeMs: null,
  inputMode: 'auto',
});

export function normalizeVoicePreferences(value) {
  const source = value && typeof value === 'object' && !Array.isArray(value) ? value : {};
  return {
    speechSpeed: typeof source.speechSpeed === 'number' && Number.isFinite(source.speechSpeed)
      && source.speechSpeed >= 0.7 && source.speechSpeed <= 1.2 ? source.speechSpeed : null,
    thinkingTimeMs: typeof source.thinkingTimeMs === 'number' && Number.isFinite(source.thinkingTimeMs)
      && source.thinkingTimeMs >= 300 && source.thinkingTimeMs <= 3000 ? Math.round(source.thinkingTimeMs) : null,
    inputMode: source.inputMode === 'push-to-talk' ? 'push-to-talk' : 'auto',
  };
}

export function validateVoicePreferences(value) {
  if (value === null) return { value: { ...DEFAULT_VOICE_PREFERENCES } };
  if (!value || typeof value !== 'object' || Array.isArray(value)) return { error: 'voicePreferences_invalid' };
  if (Object.keys(value).some((key) => !Object.hasOwn(DEFAULT_VOICE_PREFERENCES, key))) return { error: 'voicePreferences_unknown_field' };
  const normalized = normalizeVoicePreferences(value);
  for (const key of ['speechSpeed', 'thinkingTimeMs']) {
    if (key in value && value[key] !== null && normalized[key] === null) return { error: `voicePreferences_${key}_out_of_range` };
  }
  if ('inputMode' in value && !['auto', 'push-to-talk'].includes(value.inputMode)) return { error: 'voicePreferences_inputMode_invalid' };
  // Return only submitted keys: a pace change must preserve thinking time.
  return { value: Object.fromEntries(Object.keys(value).map((key) => [key, normalized[key]])) };
}
