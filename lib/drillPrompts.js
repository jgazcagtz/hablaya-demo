import { nameOf } from './prompts.js';
import { DEFAULT_LEVEL, HABLAYA_LEVELS } from './levels.js';
import { CURRICULUM_SKILLS } from './curriculum.js';

export const DRILL_KINDS = ['game_round', 'vocab_enrichment', 'mixed_practice'];

export const DRILL_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  properties: {
    items: {
      type: 'array',
      minItems: 1,
      maxItems: 8,
      items: {
        type: 'object',
        additionalProperties: false,
        properties: {
          id: { type: 'string' },
          prompt: { type: 'string' },
          answer: { type: 'string' },
          acceptedAnswers: {
            type: 'array',
            maxItems: 8,
            items: { type: 'string' },
          },
          responseType: {
            type: 'string',
            enum: [
              'choice',
              'listen_choice',
              'typed_recall',
              'productive',
              'listen',
              'pronunciation',
              'save',
            ],
          },
          evidenceRole: {
            type: 'string',
            enum: ['receptive', 'retrieval', 'productive', 'transfer'],
          },
          topicId: { type: 'string' },
          skill: { type: 'string', enum: CURRICULUM_SKILLS },
          rubric: { type: 'string' },
          options: {
            type: 'array',
            minItems: 0,
            maxItems: 4,
            items: { type: 'string' },
          },
          sentence: { type: 'string' },
          nativeTranslation: { type: 'string' },
          explanation: { type: 'string' },
          audioText: { type: 'string' },
          difficulty: { type: 'string', enum: HABLAYA_LEVELS },
        },
        required: [
          'id',
          'prompt',
          'answer',
          'options',
          'sentence',
          'nativeTranslation',
          'explanation',
          'audioText',
          'difficulty',
        ],
      },
    },
  },
  required: ['items'],
};

const MODE_GUIDANCE = {
  image_quest: [
    'Mode focus: visual vocabulary retrieval. Prompts should describe a concrete scene in the native language; answers and options should be compact target-language words or short phrases.',
    'Prefer high-frequency nouns, actions, places, and useful phrases that can be represented by a clear image or emoji clue.',
  ],
  sound_pop: [
    'Mode focus: audio recognition. audioText should be a short natural target-language sentence; the answer should be the exact target word or phrase the learner must identify.',
    'Options should be plausible by sound or meaning but visually compact for tap targets.',
  ],
  grammar_fix: [
    'Mode focus: grammar repair. Each prompt should show a learner-facing clue in the native language and the options should include one corrected target-language sentence plus plausible incorrect variants.',
    'Make the explanation name the grammar pattern in simple native-language terms.',
  ],
  cloze_rush: [
    'Mode focus: cloze recall. Each prompt should include a short target-language sentence with one missing word marked as ____.',
    'The answer must be the missing target-language word or phrase; options should be compact and visually distinct on mobile.',
  ],
  context_quest: [
    'Mode focus: context inference. Give a short native-language clue or target-language mini scene, then ask the learner to choose the phrase that best fits the situation.',
    'Prefer practical phrases, collocations, and meaning contrasts rather than isolated dictionary definitions.',
  ],
  listening_match: [
    'Mode focus: listen-first comprehension. audioText should be a natural short target-language sentence; prompt and nativeTranslation should help only after listening.',
    'Options should be meaning-level choices, not obvious spelling variants.',
  ],
  beat_builder: [
    'Mode focus: music-backed memory. Create short rhythmic phrases with clear word order and strong recall value.',
    'audioText should be singable or chant-like, while the answer remains the exact target-language phrase.',
  ],
  roleplay_replies: [
    'Mode focus: real-life replies. Each prompt should describe a situation or speaker line in the native language, and options should be natural target-language replies.',
    'Prefer travel, work, school, errands, friendship, and polite disagreement situations.',
  ],
  sound_check: [
    'Mode focus: listening discrimination. audioText should be the exact target-language phrase the learner hears.',
    'Options should be similar enough to train careful listening, but only one option may exactly match the answer.',
  ],
  daily_warmup: [
    'Mode focus: balanced warmup. Use one listening-comprehension item, one meaning choice, one speaking-ready sentence, and one useful save-worthy phrase.',
  ],
  pronunciation_tuneup: [
    'Mode focus: pronunciation tuneup. Prefer short target-language phrases with tricky sounds, rhythm, or stress.',
    'Explanations should give a practical speaking tip in the native language.',
  ],
  grammar_repair: [
    'Mode focus: grammar repair for practice studio. Include concise grammar contrast and a corrected sentence the learner can say aloud.',
  ],
  mistake_remix: [
    'Mode focus: repair real weak items. Treat every supplied seed word or phrase as a prior learning target, not as decorative vocabulary.',
    'Use a short contrast, retrieval check, and changed-context reuse. Do not repeat the exact same prompt or sentence across the set.',
    'Explanations should say what changed and why in simple native-language terms.',
  ],
  travel_survival: [
    'Mode focus: travel survival. Cover airport, hotel, food, transit, directions, help, and polite requests.',
  ],
  work_interview: [
    'Mode focus: work interview. Create professional but short answers for experience, strengths, schedule, teamwork, and follow-up questions.',
  ],
  listening_boost: [
    'Mode focus: listening boost. audioText should be natural short target-language speech; nativeTranslation should help the learner understand the meaning after listening.',
  ],
  shadow_studio: [
    'Mode focus: shadowing. Use short target-language phrases with clear rhythm, stress, and repeatable chunks.',
    'Explanations should coach timing, mouth position, or stress in simple native-language terms.',
  ],
  clip_coach: [
    'Mode focus: clip coaching. Treat each item like a phrase pulled from a short audio/video clip: identify the useful chunk, meaning, and one speaking reuse.',
  ],
  music_memory: [
    'Mode focus: music memory. Use short phrases that fit a beat and can be recalled after audio playback.',
    'Prefer useful everyday expressions over decorative lyrics.',
  ],
  song_builder: [
    'Mode focus: learner song. Create tiny sing-along phrase chunks that remain natural spoken language when the music is removed.',
  ],
  word_lab: [
    'Mode focus: vocabulary enrichment. Expand saved seed words into fresh examples, memory clues, and speakable target-language sentences.',
    'Answers should be compact words or phrases worth saving to a learner deck.',
  ],
  starter_pack: [
    'Mode focus: starter vocabulary. Build useful first-deck words and phrases when the learner has not saved enough vocabulary yet.',
    'Prioritize greetings, food, transit, home, people, time, help, and daily routine language.',
  ],
  mastery_check: [
    'Mode focus: genuine topic-bound multimodal mastery. Every item must directly assess the supplied course topic and can-do goal.',
    'Create 4-6 items and include all four evidence roles exactly or at least once: receptive, retrieval, productive, and transfer.',
    'Use responseType listen_choice or choice for receptive evidence, typed_recall for retrieval, and productive for open spoken or written production and transfer.',
    'Write learner-facing prompts in the native language. Target answers, acceptedAnswers, options, audioText, and productive examples must be in the target language.',
    'Never include, translate, quote, or visibly embed a private answer or accepted variant inside the prompt. The learner must retrieve or produce it.',
    'Choice items require 3-4 distinct plausible options with exactly one correct answer. typed_recall and productive items must use an empty options array.',
    'For typed_recall, provide the expected answer plus up to 8 acceptedAnswers that are genuinely equivalent target-language variants.',
    'For productive items, provide a concise private rubric describing communicative success, accuracy, and level fit; answer is a private model response, not text shown to the learner.',
    'A0-A1: supported listening, short recall, repeat/model, and one-word or short-phrase production. A2-B1: contextual listening, typed recall, and functional spoken or written responses. B2-C2: inference, register or mediation, synthesis, and open productive responses.',
    'Span supplied skill targets and never fall back to generic starter vocabulary.',
    'When checkpointScope is level, create exactly one item for each supplied canonical checkpoint topic. Set each item topicId to that exact topic ID and vary skills across the full band.',
  ],
};

function modeGuidance(mode) {
  const key = String(mode || '').trim().toLowerCase();
  return MODE_GUIDANCE[key]?.join('\n') || '';
}

function practiceSequenceGuidance(practiceContract) {
  const sequence = Array.isArray(practiceContract?.pattern)
    ? practiceContract.pattern.filter((type) => ['listen', 'choice', 'pronunciation', 'save'].includes(type))
    : [];
  if (!sequence.length) return '';
  return [
    `Required responseType sequence, in this exact order: ${JSON.stringify(sequence)}.`,
    'Set responseType on every item. Do not substitute one type for another.',
    'listen: create a listen-first comprehension check. audioText is private target-language audio; prompt, answer, and 2-4 meaning/detail options are in the learner native language, with exactly one answer.',
    'choice: create a native-language clue with 2-4 target-language options and exactly one answer.',
    'pronunciation: create one short visible target-language sentence to say. Put it in answer, sentence, and audioText; options must be empty.',
    'save: create one useful visible target-language phrase worth saving. Put it in answer and sentence; options must be empty.',
    'Each item must be independently coherent. Never create generic choice rows and relabel them as listening, pronunciation, or saving.',
    'Avoid exact phrase duplication across items. Reuse a learning target only when the later item changes the context or required production.',
  ].join('\n');
}

export function drillSystemPrompt({
  kind,
  mode,
  targetLanguage,
  nativeLanguage,
  level = DEFAULT_LEVEL,
  count = 5,
  curriculum = null,
  practiceContract = null,
}) {
  const target = nameOf(targetLanguage, 'en');
  const native = nameOf(nativeLanguage, 'en');
  const focus = String(mode || kind || 'mixed').replace(/[_-]+/g, ' ');
  const guidance = modeGuidance(mode);
  const practiceGuidance = practiceSequenceGuidance(practiceContract);
  const curriculumLines = curriculum?.topicId ? [
    `Course topic: ${curriculum.topicTitle || curriculum.topicId} (${curriculum.topicId}).`,
    curriculum.canDo?.length ? `Can-do goal: ${curriculum.canDo[0]}.` : '',
    curriculum.skillTargets?.length ? `Target skills: ${curriculum.skillTargets.join(', ')}.` : '',
    curriculum.grammarFocus?.length ? `Grammar focus: ${curriculum.grammarFocus.join(', ')}.` : '',
    curriculum.vocabDomains?.length ? `Vocabulary domains: ${curriculum.vocabDomains.join(', ')}.` : '',
    'Every item must clearly practice this course topic before using generic saved words.',
  ].filter(Boolean).join('\n') : '';
  const checkpointLines = curriculum?.checkpointScope === 'level'
    ? [
        `Checkpoint scope: full ${curriculum.level || level} CEFR band.`,
        `Canonical checkpoint topics: ${JSON.stringify((curriculum.topics || []).map((topic) => ({
          topicId: topic.topicId,
          title: topic.title,
          canDo: (topic.canDo || []).slice(0, 2),
          skillTargets: (topic.skillTargets || []).slice(0, 5),
        })))}.`,
        'Return exactly one item per canonical topic, using the exact topicId on each item. Interleave at least three distinct supplied skills across the items.',
      ].join('\n')
    : '';
  return [
    'You are HablaYa, an expert adaptive language-practice designer.',
    `Create ${count} short ${focus} drills for a ${level} learner of ${target} who speaks ${native}.`,
    `Drill kind: ${kind}.`,
    guidance,
    practiceGuidance,
    curriculumLines,
    checkpointLines,
    'Use modern language-learning practice: retrieval, interleaving, contextual clues, short feedback, and active production.',
    `Write prompts, explanations, and translations in ${native}.`,
    practiceGuidance
      ? `For choice, pronunciation, and save items, write answers, sentences, options, and audioText in ${target}. For listen items only, write answer and options in ${native} while audioText remains in ${target}.`
      : `Write target answers, sentences, options, and audioText in ${target}.`,
    `Use standard native spelling, diacritics, and the normal writing system for ${target}; do not romanize Hindi, Russian, Japanese, Mandarin, Korean, or Arabic unless the learner explicitly asks for transliteration.`,
    mode === 'mastery_check'
      ? 'For mastery, follow the responseType-specific option rules above; only choice items expose options.'
      : practiceGuidance
        ? 'Follow the responseType-specific option rules above. Only listen and choice items expose options.'
        : 'Each item must have 2-4 options and exactly one option must equal the answer.',
    'For listening drills, audioText should be the sentence or answer the learner should hear.',
    'For vocab enrichment, sentence must show the word in a natural context.',
    'For mixed practice, vary item style across listening, choice, speaking, and save-worthy vocabulary.',
    'Keep every field concise enough for a mobile card.',
    'Output ONLY JSON matching the provided schema. No markdown.',
  ].join('\n');
}

export function drillUserMessage({ kind, mode, seedWords = [], count = 5, curriculum = null, practiceContract = null }) {
  const cleanSeedWords = seedWords
    .map((word) => String(word || '').trim())
    .filter(Boolean)
    .slice(0, 12);
  return [
    `kind: ${kind}`,
    `mode: ${mode || 'mixed'}`,
    `count: ${count}`,
    Array.isArray(practiceContract?.pattern)
      ? `responseSequence: ${JSON.stringify(practiceContract.pattern)}`
      : '',
    curriculum?.topicId ? `topicId: ${curriculum.topicId}` : '',
    curriculum?.checkpointScope ? `checkpointScope: ${curriculum.checkpointScope}` : '',
    curriculum?.topics?.length ? `checkpointTopics: ${JSON.stringify(curriculum.topics.map((topic) => ({
      topicId: topic.topicId,
      title: topic.title,
      canDo: (topic.canDo || []).slice(0, 2),
      skillTargets: (topic.skillTargets || []).slice(0, 5),
    })))}` : '',
    curriculum?.topicTitle ? `topicTitle: ${curriculum.topicTitle}` : '',
    curriculum?.canDo?.length ? `canDo: ${JSON.stringify(curriculum.canDo.slice(0, 3))}` : '',
    curriculum?.skillTargets?.length ? `skillTargets: ${JSON.stringify(curriculum.skillTargets.slice(0, 5))}` : '',
    curriculum?.vocabDomains?.length ? `vocabDomains: ${JSON.stringify(curriculum.vocabDomains.slice(0, 6))}` : '',
    `seedWords: ${JSON.stringify(cleanSeedWords)}`,
    'Return JSON now.',
  ].filter(Boolean).join('\n');
}
