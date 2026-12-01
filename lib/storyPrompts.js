// Story Mode — branching narrative prompts + strict JSON schema.
//
// Story shape (consumed by /app/views/story.js):
//   - 6–10 scenes, each with a backdrop palette + characters present
//   - dialogue lines (speaker + text + native-language gloss for hard words)
//   - 2–3 choice points where the learner picks the right phrase
//   - 8–14 highlighted vocab entries (lemma + translation + IPA)
//
// We use the existing planJSON path (GLM/DeepSeek failover), which adapts
// structured JSON requests to each provider's supported response_format.
// Stories are cached
// per (level, language, theme) tuple in Firestore so the LLM is only hit
// when a fresh combination shows up — see api/story.js.

import { nameOf } from './prompts.js';

export const STORY_THEMES = [
  'cafe', 'airport', 'market', 'first_day', 'family_dinner',
  'roommates', 'job_interview', 'doctor_visit', 'street_fair', 'rainy_day',
];

function promptLabel(value, max = 120) {
  return String(value || '')
    .replace(/[\u0000-\u001f\u007f"'`\\]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, max);
}

export function storySystemPrompt({
  targetLanguage,
  nativeLanguage,
  level,
  theme = 'cafe',
  topicId = '',
  dialect = '',
  script = '',
  contentVersion = '',
}) {
  const target = nameOf(targetLanguage, 'en');
  const native = nameOf(nativeLanguage, 'en');
  const curriculumFocus = promptLabel(topicId).replace(/[-_:]+/g, ' ');
  const dialectLabel = promptLabel(dialect, 80);
  const scriptLabel = promptLabel(script, 80);
  const contentVersionLabel = promptLabel(contentVersion, 80);
  return [
    `You are an expert language-learning storyteller.`,
    `Write a short interactive story in ${target} for a ${level} learner who speaks ${native}.`,
    `Theme: "${theme}". Tone: warm, slice-of-life, age-neutral. No violence, romance, or politics.`,
    curriculumFocus
      ? `Curriculum focus: "${curriculumFocus}". Make the setting, communicative goal, vocabulary, and choices practice that focus naturally. Never show the internal topic identifier to the learner.`
      : `Keep the story useful for everyday communication at the stated level.`,
    dialectLabel
      ? `Use the "${dialectLabel}" dialect/register consistently in dialogue and vocabulary.`
      : `Use a broadly understood standard variety of ${target}.`,
    scriptLabel
      ? `Use the "${scriptLabel}" writing-system preference consistently.`
      : `Use the standard writing system appropriate for this level.`,
    contentVersionLabel
      ? `Align to curriculum content version "${contentVersionLabel}"; this version is internal metadata and must not appear in learner-visible text.`
      : '',
    `Include 6–10 scenes. Each scene must have at least one dialogue line.`,
    `Use 2–3 named characters across the story (use ASCII names like "Sam", "Lina", "Kenji").`,
    `Sprinkle 2–3 choice points where the learner picks the most natural phrase to continue. One choice is correct; the other(s) are plausible-but-wrong.`,
    `Highlight 8–14 vocab words (lemma in ${target}, translation in ${native}, IPA, part of speech). Pick words a ${level} learner is likely to be unfamiliar with.`,
    `All UI labels (titles, descriptions) you generate should be in ${native}; the dialogue itself must be in ${target}. Each dialogue line may include a short ${native} gloss for difficult phrases when needed.`,
    `Output ONLY a JSON object that strictly conforms to the provided schema. No markdown, no commentary.`,
  ].filter(Boolean).join('\n');
}

export const STORY_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  properties: {
    title:    { type: 'string', description: 'Title in the learner\'s NATIVE language' },
    summary:  { type: 'string', description: 'One-sentence summary in the native language' },
    theme:    { type: 'string' },
    targetLanguage: { type: 'string' },
    nativeLanguage: { type: 'string' },
    level:    { type: 'string' },
    characters: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        properties: {
          id:    { type: 'string', description: 'short slug, e.g. "sam"' },
          name:  { type: 'string' },
          // We map character IDs to our existing tutor personas at render time
          // so they get distinct ElevenLabs voices.
          personaId: { type: 'string', enum: ['sophia', 'marco', 'yuki', 'lucas', 'nina'] },
          color: { type: 'string', description: 'CSS hex like "#4361ee"' },
          bio:   { type: 'string', description: '1-line in native language' },
        },
        required: ['id', 'name', 'personaId', 'color', 'bio'],
      },
      minItems: 2,
      maxItems: 4,
    },
    scenes: {
      type: 'array',
      minItems: 6,
      maxItems: 10,
      items: {
        type: 'object',
        additionalProperties: false,
        properties: {
          id:       { type: 'string' },
          title:    { type: 'string', description: 'Scene title in NATIVE language' },
          backdrop: {
            type: 'object',
            additionalProperties: false,
            properties: {
              palette: { type: 'string', enum: ['dawn', 'dusk', 'noon', 'rain', 'cafe', 'street', 'home', 'office'] },
              icon:    { type: 'string', description: 'Semantic icon key such as cafe, airport, market, first_day, family_dinner, roommates, job_interview, doctor_visit, street_fair, or rainy_day' },
              caption: { type: 'string', description: 'Setting caption in native language, ≤ 60 chars' },
            },
            required: ['palette', 'icon', 'caption'],
          },
          dialogue: {
            type: 'array',
            minItems: 2,
            maxItems: 8,
            items: {
              type: 'object',
              additionalProperties: false,
              properties: {
                characterId: { type: 'string', description: 'matches a characters[].id, or "narrator"' },
                text:        { type: 'string', description: 'In TARGET language' },
                gloss:       { type: 'string', description: 'Optional native-language gloss for hard parts (≤ 80 chars)' },
              },
              required: ['characterId', 'text'],
            },
          },
          choice: {
            type: 'object',
            additionalProperties: false,
            properties: {
              prompt:  { type: 'string', description: 'In NATIVE language' },
              options: {
                type: 'array',
                minItems: 2, maxItems: 3,
                items: {
                  type: 'object',
                  additionalProperties: false,
                  properties: {
                    text:    { type: 'string', description: 'Reply in TARGET language' },
                    correct: { type: 'boolean' },
                    feedback:{ type: 'string', description: 'Why right or wrong, in NATIVE language, ≤ 90 chars' },
                  },
                  required: ['text', 'correct', 'feedback'],
                },
              },
            },
            required: ['prompt', 'options'],
          },
        },
        required: ['id', 'title', 'backdrop', 'dialogue'],
      },
    },
    vocab: {
      type: 'array',
      minItems: 8,
      maxItems: 14,
      items: {
        type: 'object',
        additionalProperties: false,
        properties: {
          lemma:        { type: 'string' },
          translation:  { type: 'string' },
          ipa:          { type: 'string' },
          partOfSpeech: { type: 'string' },
          example:      { type: 'string' },
        },
        required: ['lemma', 'translation', 'partOfSpeech'],
      },
    },
  },
  required: ['title', 'summary', 'theme', 'targetLanguage', 'nativeLanguage', 'level', 'characters', 'scenes', 'vocab'],
};
