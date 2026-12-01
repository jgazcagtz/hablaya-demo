// Karaoke Mode prompt builder.
//
// The karaoke view (app/views/karaoke.js) ships static i18n phrase banks:
// each entry has `text` + `translation` + `difficulty`, but no IPA, no
// per-word gloss, no stress marks, no pace guidance. That's enough for a
// "tap to record" demo, but the pedagogical signal a learner needs to
// actually improve their pronunciation lives in those missing fields.
//
// This module produces a structured prompt + strict JSON schema that the
// existing planJSON path (lib/providers.js) can fulfil. The output is
// per-word ready-to-render karaoke metadata: IPA, stress, optional gloss,
// connected-speech notes, and a pace hint that a learner can read off
// the screen *while* the model audio plays.

import { nameOf } from './prompts.js';
import { DEFAULT_LEVEL } from './levels.js';

// Pace bands map to the wpm hint we surface in the UI: a learner can see
// "aim for natural" or "this one's brisk" without reading prose.
export const KARAOKE_PACE_BANDS = ['slow', 'natural', 'brisk'];

export function karaokeSystemPrompt({ targetLanguage, nativeLanguage, level = DEFAULT_LEVEL }) {
  const target = nameOf(targetLanguage, 'en');
  const native = nameOf(nativeLanguage, 'en');
  return [
    `You are a phonetics-focused language tutor preparing pronunciation karaoke for a ${level} learner of ${target} who natively speaks ${native}.`,
    `You will receive a single utterance in ${target}. Output structured per-word annotations a learner can read while they record themselves.`,
    `Annotation rules:`,
    `- Tokenize the utterance into words exactly as written (preserve apostrophes, drop sentence-final punctuation).`,
    `- For each word: provide IPA, mark the stressed syllable with CAPS within the IPA (e.g. /əˈLAR.dʒi/), and a 1-line plain-English (${native}) gloss only when the word is non-obvious for the learner's level. Skip gloss for obvious cognates.`,
    `- Surface ONE connected-speech tip per utterance ("link the /t/ in 'about it'", "elide the schwa in 'family'") in ${native} — set the \`connectedSpeech\` field. Empty string if nothing notable.`,
    `- Choose a pace band from ${JSON.stringify(KARAOKE_PACE_BANDS)} based on the utterance's tongue-twister difficulty + length, NOT the learner's level.`,
    `- Provide an overall mnemonic (1 short sentence in ${native}) that anchors the trickiest sound or rhythm in the utterance. Empty string if not useful.`,
    `Output ONLY a JSON object that strictly conforms to the provided schema. No markdown, no prose preamble.`,
  ].join('\n');
}

export const KARAOKE_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  properties: {
    text:           { type: 'string', description: 'Echo of the input utterance, normalized.' },
    targetLanguage: { type: 'string' },
    nativeLanguage: { type: 'string' },
    paceBand:       { type: 'string', enum: KARAOKE_PACE_BANDS },
    paceWpm:        { type: 'number', description: 'Suggested target words-per-minute for the learner (40–180).' },
    connectedSpeech:{ type: 'string', description: 'One linking/elision tip in the native language. Empty if none.' },
    mnemonic:       { type: 'string', description: 'One short anchor sentence in the native language. Empty if none.' },
    words: {
      type: 'array',
      minItems: 1,
      maxItems: 40,
      items: {
        type: 'object',
        additionalProperties: false,
        properties: {
          word:  { type: 'string', description: 'Word as written in target language' },
          ipa:   { type: 'string', description: 'IPA transcription with CAPS on stressed syllable' },
          stress:{ type: 'string', description: 'Short native-language stress cue; empty when IPA is sufficient' },
          gloss: { type: 'string', description: 'Native-language gloss; empty string when unnecessary' },
          // Optional hint that this word is the "trap" the karaoke trainer
          // should grade most strictly. Only one per utterance is typical.
          tricky: { type: 'boolean', description: 'true when this word is the hardest in the line' },
        },
        required: ['word', 'ipa', 'stress', 'gloss', 'tricky'],
      },
    },
  },
  required: ['text', 'targetLanguage', 'nativeLanguage', 'paceBand', 'paceWpm', 'connectedSpeech', 'mnemonic', 'words'],
};

// User-message helper. Keeps the user turn deterministic so prompt cache
// hits work — the model only sees the variable utterance text in the user
// message, not in the system prompt.
export function karaokeUserMessage({ text }) {
  return `Annotate this utterance: ${JSON.stringify(text)}`;
}
