export const COURSE_V3_CONTENT_VERSION = '3.3.0';

export const COURSE_V3_TASK_PROFILES = Object.freeze({
  A0: Object.freeze({
    id: 'foundation-pre-a1',
    band: 'foundation',
    maxPromptWords: 32,
    productionMode: 'supported_short_form',
    feedbackPriority: 'intelligibility_and_task_completion',
  }),
  A1: Object.freeze({
    id: 'foundation-a1',
    band: 'foundation',
    maxPromptWords: 40,
    productionMode: 'guided_personal_exchange',
    feedbackPriority: 'meaning_and_reusable_chunks',
  }),
  A2: Object.freeze({
    id: 'foundation-a2',
    band: 'foundation',
    maxPromptWords: 48,
    productionMode: 'connected_practical_exchange',
    feedbackPriority: 'task_completion_and_basic_form',
  }),
  B1: Object.freeze({
    id: 'independent-b1',
    band: 'independent',
    maxPromptWords: 58,
    productionMode: 'connected_problem_solving',
    feedbackPriority: 'cohesion_and_tense_control',
  }),
  B2: Object.freeze({
    id: 'independent-b2',
    band: 'independent',
    maxPromptWords: 66,
    productionMode: 'negotiation_and_explanation',
    feedbackPriority: 'register_and_collocation',
  }),
  C1: Object.freeze({
    id: 'proficient-c1',
    band: 'proficient',
    maxPromptWords: 78,
    productionMode: 'nuanced_synthesis',
    feedbackPriority: 'pragmatics_register_and_prosody',
  }),
  C2: Object.freeze({
    id: 'proficient-c2',
    band: 'proficient',
    maxPromptWords: 88,
    productionMode: 'expert_spontaneous_transfer',
    feedbackPriority: 'precision_nuance_and_discourse_control',
  }),
});

export function courseV3TaskProfile(level) {
  return COURSE_V3_TASK_PROFILES[String(level || '').trim().toUpperCase()] || null;
}

export const COURSE_V3_LESSON_KINDS = Object.freeze([
  'discover',
  'vocabulary_form',
  'reading',
  'listening',
  'production',
  'mastery',
]);

export const COURSE_V3_REVIEW_STATUSES = Object.freeze([
  'draft',
  'automated_pass',
  'linguist_reviewed',
  'published',
]);

export const COURSE_V3_LEXICAL_MINIMUMS = Object.freeze({
  A0: 28,
  A1: 28,
  A2: 28,
  B1: 18,
  B2: 18,
  C1: 20,
  C2: 20,
});

export const COURSE_V3_READING_BOUNDS = Object.freeze({
  A0: Object.freeze({ minWords: 1, maxWords: 24 }),
  A1: Object.freeze({ minWords: 70, maxWords: 130 }),
  A2: Object.freeze({ minWords: 120, maxWords: 200 }),
  B1: Object.freeze({ minWords: 180, maxWords: 300 }),
  B2: Object.freeze({ minWords: 260, maxWords: 420 }),
  C1: Object.freeze({ minWords: 350, maxWords: 550 }),
  C2: Object.freeze({ minWords: 450, maxWords: 700 }),
});

export const COURSE_V3_LISTENING_BOUNDS = Object.freeze({
  A0: Object.freeze({ minSeconds: 4, maxSeconds: 30 }),
  A1: Object.freeze({ minSeconds: 30, maxSeconds: 60 }),
  A2: Object.freeze({ minSeconds: 45, maxSeconds: 90 }),
  B1: Object.freeze({ minSeconds: 60, maxSeconds: 120 }),
  B2: Object.freeze({ minSeconds: 90, maxSeconds: 150 }),
  C1: Object.freeze({ minSeconds: 120, maxSeconds: 210 }),
  C2: Object.freeze({ minSeconds: 150, maxSeconds: 240 }),
});

export const COURSE_V3_LESSON_BLUEPRINTS = Object.freeze({
  discover: Object.freeze({
    titleKey: 'course.v3.lesson.discover',
    skills: ['reading', 'listening', 'culture'],
    exerciseKinds: ['listen', 'fill_blank'],
    estimatedMinutes: 12,
  }),
  vocabulary_form: Object.freeze({
    titleKey: 'course.v3.lesson.vocabulary_form',
    skills: ['vocab', 'grammar', 'pronunciation'],
    exerciseKinds: ['fill_blank', 'translate'],
    estimatedMinutes: 16,
  }),
  reading: Object.freeze({
    titleKey: 'course.v3.lesson.reading',
    skills: ['reading', 'vocab', 'mediation'],
    exerciseKinds: ['translate', 'fill_blank'],
    estimatedMinutes: 18,
  }),
  listening: Object.freeze({
    titleKey: 'course.v3.lesson.listening',
    skills: ['listening', 'pronunciation'],
    exerciseKinds: ['listen', 'fill_blank'],
    estimatedMinutes: 18,
  }),
  production: Object.freeze({
    titleKey: 'course.v3.lesson.production',
    skills: ['speaking', 'writing', 'interaction'],
    exerciseKinds: ['speak', 'roleplay'],
    estimatedMinutes: 22,
  }),
  mastery: Object.freeze({
    titleKey: 'course.v3.lesson.mastery',
    skills: ['listening', 'reading', 'speaking', 'writing'],
    exerciseKinds: ['listen', 'fill_blank', 'speak'],
    estimatedMinutes: 20,
  }),
});

// 672 chapters: the 288 foundation chapters carry 4 readings and 4 listenings
// each, the 384 upper chapters keep 2 of each.
export const COURSE_V3_EXPECTED_COUNTS = Object.freeze({
  packs: 112,
  chapters: 672,
  lessons: 4032,
  readings: 1920,
  listenings: 1920,
  localeOverlays: 240,
});

export function automatedReviewRecord() {
  return {
    schema: 'ContentReviewV3',
    status: 'automated_pass',
    automatedChecks: ['schema', 'stable_ids', 'required_modalities', 'minimum_lexical_anchors'],
    linguistReviewedBy: null,
    publishedBy: null,
  };
}
