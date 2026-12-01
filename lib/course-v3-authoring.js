import path from 'node:path';
import { getCoursePackV3 } from './course-v3.js';
import {
  COURSE_V3_LESSON_BLUEPRINTS,
  COURSE_V3_LESSON_KINDS,
} from '../content/course-v3/catalog-blueprints.js';

export const COURSE_V3_AUTHORING_ACKNOWLEDGEMENT =
  'I_ACKNOWLEDGE_AI_CONTENT_COSTS';

export const courseAuthoringStages = Object.freeze([
  'chapter',
  'vocabulary',
  'reading',
  'listening',
  'production',
  'assessment',
  'provenance',
]);

const VOCABULARY_MINIMUMS = Object.freeze({
  A0: 8,
  A1: 12,
  A2: 16,
  B1: 20,
  B2: 20,
  C1: 24,
  C2: 24,
});

const READING_BOUNDS = Object.freeze({
  A0: [15, 50],
  A1: [50, 100],
  A2: [100, 180],
  B1: [180, 350],
  B2: [300, 550],
  C1: [500, 900],
  C2: [800, 1400],
});

const LISTENING_BOUNDS = Object.freeze({
  A0: [10, 30],
  A1: [30, 60],
  A2: [60, 120],
  B1: [120, 180],
  B2: [180, 300],
  C1: [240, 420],
  C2: [360, 600],
});

const HUMAN_REVIEW_KEYS = new Set([
  'approval',
  'approvals',
  'approvedat',
  'approvedby',
  'leadeditor',
  'linguistreviewer',
  'nativereviewer',
  'publisher',
  'published',
  'publishedat',
  'publishedby',
  'publicationstatus',
  'review',
  'reviewstatus',
  'reviewedat',
  'reviewedby',
  'reviewer',
  'certified',
  'certifiedby',
]);

const RUNTIME_METADATA_KEYS = new Set([
  'model',
  'modelid',
  'provider',
  'providerid',
]);

const FORBIDDEN_EDITORIAL_STATES = new Set([
  'linguist_reviewed',
  'published',
]);

const isObject = (value) =>
  Boolean(value) && typeof value === 'object' && !Array.isArray(value);

const hasText = (value) =>
  typeof value === 'string' && value.trim().length > 0;

const hasArray = (value, minimum = 1) =>
  Array.isArray(value) && value.length >= minimum;

const stableId = (value) =>
  hasText(value) && /^[a-z0-9][a-z0-9._:-]*$/i.test(value.trim());

const clone = (value) => {
  if (typeof structuredClone === 'function') return structuredClone(value);
  return JSON.parse(JSON.stringify(value));
};

function cleanGeneratedValue(value) {
  if (Array.isArray(value)) {
    return value.map(cleanGeneratedValue);
  }

  if (!isObject(value)) return value;

  const output = {};
  for (const [key, child] of Object.entries(value)) {
    const normalizedKey = key.toLowerCase();
    if (
      HUMAN_REVIEW_KEYS.has(normalizedKey) ||
      RUNTIME_METADATA_KEYS.has(normalizedKey)
    ) {
      continue;
    }

    if (
      typeof child === 'string' &&
      FORBIDDEN_EDITORIAL_STATES.has(child.toLowerCase())
    ) {
      continue;
    }

    output[key] = cleanGeneratedValue(child);
  }
  return output;
}

function automatedReview(now, issues = [], status = 'automated_pass') {
  return {
    status,
    automatedAt: now,
    validationIssues: [...issues],
  };
}

function ordinal(value) {
  return String(value + 1).padStart(2, '0');
}

function compiledReview(now) {
  return {
    status: 'automated_pass',
    automatedAt: now,
    automatedChecks: [
      'authoring_schema',
      'strict_materialization',
      'catalog_override_compilation',
      'no_human_review_claims',
    ],
    linguistReviewedBy: null,
    publishedBy: null,
  };
}

function mergeDraft(base, patch) {
  if (!isObject(base) || !isObject(patch)) return clone(patch);
  const output = { ...base };
  for (const [key, value] of Object.entries(patch)) {
    output[key] =
      isObject(value) && isObject(output[key])
        ? mergeDraft(output[key], value)
        : clone(value);
  }
  return output;
}

function chapterIds(chapters) {
  if (!Array.isArray(chapters)) return [];
  return chapters
    .map((chapter) => (typeof chapter === 'string' ? chapter : chapter?.id))
    .filter(stableId);
}

function normalizeStateChapter(chapter = {}) {
  const normalized = {
    status:
      chapter.status === 'automated_pass' ? 'automated_pass' : 'draft',
    completedStages: Array.isArray(chapter.completedStages)
      ? chapter.completedStages.filter((stage) =>
          courseAuthoringStages.includes(stage),
        )
      : [],
    draft: isObject(chapter.draft) ? clone(chapter.draft) : {},
    validationIssues: Array.isArray(chapter.validationIssues)
      ? [...chapter.validationIssues]
      : [],
  };
  if (isObject(chapter.catalogOverride)) {
    normalized.catalogOverride = clone(chapter.catalogOverride);
  }
  return normalized;
}

const PRIVATE_MATERIAL_SCHEMA = Object.freeze({
  type: 'object',
  additionalProperties: false,
  properties: {
    answer: { type: 'string' },
    rubric: { type: 'string' },
    modelResponse: { type: 'string' },
    misconceptionFeedback: { type: 'string' },
  },
  required: [
    'answer',
    'rubric',
    'modelResponse',
    'misconceptionFeedback',
  ],
});

const AUTHORED_PROVENANCE_SCHEMA = Object.freeze({
  type: 'object',
  additionalProperties: false,
  properties: {
    owner: { type: 'string' },
    source: { type: 'string' },
    license: { type: 'string' },
    contentVersion: { type: 'string' },
    dialect: { type: 'string' },
    register: { type: 'string' },
  },
  required: [
    'owner',
    'source',
    'license',
    'contentVersion',
    'dialect',
    'register',
  ],
});

export const COURSE_V3_AUTHORING_SCHEMA = Object.freeze({
  type: 'object',
  additionalProperties: false,
  properties: {
    chapter: {
      type: 'object',
      additionalProperties: false,
      properties: {
        id: { type: 'string' },
        title: { type: 'string' },
        canDo: {
          type: 'array',
          items: { type: 'string' },
        },
        dialect: { type: 'string' },
        register: { type: 'string' },
        grammarFocus: {
          type: 'array',
          items: { type: 'string' },
        },
        vocabDomains: {
          type: 'array',
          items: { type: 'string' },
        },
        pronunciationFocus: {
          type: 'array',
          items: { type: 'string' },
        },
        cultureFocus: {
          type: 'array',
          items: { type: 'string' },
        },
        grammarInstruction: { type: 'string' },
        pronunciationInstruction: { type: 'string' },
        cultureInstruction: { type: 'string' },
      },
      required: [
        'id',
        'title',
        'canDo',
        'dialect',
        'register',
        'grammarFocus',
        'vocabDomains',
        'pronunciationFocus',
        'cultureFocus',
        'grammarInstruction',
        'pronunciationInstruction',
        'cultureInstruction',
      ],
    },
    vocabulary: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: [
          'id',
          'surface',
          'meaning',
          'example',
          'audioText',
          'partOfSpeech',
          'register',
          'variants',
          'firstSeen',
          'reuseIn',
          'provenance',
          'assessment',
        ],
        properties: {
          id: { type: 'string' },
          surface: { type: 'string' },
          meaning: { type: 'string' },
          example: { type: 'string' },
          audioText: { type: 'string' },
          partOfSpeech: { type: 'string' },
          register: { type: 'string' },
          variants: { type: 'array', items: { type: 'string' } },
          firstSeen: { type: 'string' },
          reuseIn: { type: 'array', items: { type: 'string' } },
          provenance: {
            type: 'object',
            additionalProperties: false,
            properties: {
              owner: { type: 'string' },
              source: { type: 'string' },
              license: { type: 'string' },
              contentVersion: { type: 'string' },
              dialect: { type: 'string' },
              register: { type: 'string' },
            },
            required: [
              'owner',
              'source',
              'license',
              'contentVersion',
              'dialect',
              'register',
            ],
          },
          assessment: {
            type: 'object',
            additionalProperties: false,
            properties: {
              answer: { type: 'string' },
              rubric: { type: 'string' },
              modelResponse: { type: 'string' },
              misconceptionFeedback: { type: 'string' },
            },
            required: [
              'answer',
              'rubric',
              'modelResponse',
              'misconceptionFeedback',
            ],
          },
        },
      },
    },
    readings: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: [
          'id',
          'title',
          'text',
          'register',
          'comprehension',
          'provenance',
        ],
        properties: {
          id: { type: 'string' },
          title: { type: 'string' },
          text: { type: 'string' },
          register: { type: 'string' },
          comprehension: {
            type: 'array',
            items: {
              type: 'object',
              additionalProperties: false,
              properties: {
                id: { type: 'string' },
                prompt: { type: 'string' },
                assessment: {
                  type: 'object',
                  additionalProperties: false,
                  properties: {
                    answer: { type: 'string' },
                    rubric: { type: 'string' },
                    modelResponse: { type: 'string' },
                    misconceptionFeedback: { type: 'string' },
                  },
                  required: [
                    'answer',
                    'rubric',
                    'modelResponse',
                    'misconceptionFeedback',
                  ],
                },
              },
              required: ['id', 'prompt', 'assessment'],
            },
          },
          provenance: {
            type: 'object',
            additionalProperties: false,
            properties: {
              owner: { type: 'string' },
              source: { type: 'string' },
              license: { type: 'string' },
              contentVersion: { type: 'string' },
              dialect: { type: 'string' },
              register: { type: 'string' },
            },
            required: [
              'owner',
              'source',
              'license',
              'contentVersion',
              'dialect',
              'register',
            ],
          },
        },
      },
    },
    listenings: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: [
          'id',
          'title',
          'transcript',
          'audioText',
          'durationSeconds',
          'dialect',
          'register',
          'transcriptReveal',
          'comprehension',
          'provenance',
        ],
        properties: {
          id: { type: 'string' },
          title: { type: 'string' },
          transcript: { type: 'string' },
          audioText: { type: 'string' },
          durationSeconds: { type: 'number' },
          dialect: { type: 'string' },
          register: { type: 'string' },
          transcriptReveal: { type: 'string' },
          comprehension: {
            type: 'array',
            items: {
              type: 'object',
              additionalProperties: false,
              properties: {
                id: { type: 'string' },
                prompt: { type: 'string' },
                assessment: {
                  type: 'object',
                  additionalProperties: false,
                  properties: {
                    answer: { type: 'string' },
                    rubric: { type: 'string' },
                    modelResponse: { type: 'string' },
                    misconceptionFeedback: { type: 'string' },
                  },
                  required: [
                    'answer',
                    'rubric',
                    'modelResponse',
                    'misconceptionFeedback',
                  ],
                },
              },
              required: ['id', 'prompt', 'assessment'],
            },
          },
          provenance: {
            type: 'object',
            additionalProperties: false,
            properties: {
              owner: { type: 'string' },
              source: { type: 'string' },
              license: { type: 'string' },
              contentVersion: { type: 'string' },
              dialect: { type: 'string' },
              register: { type: 'string' },
            },
            required: [
              'owner',
              'source',
              'license',
              'contentVersion',
              'dialect',
              'register',
            ],
          },
        },
      },
    },
    productionTask: {
      type: 'object',
      additionalProperties: false,
      properties: {
        speakingPrompt: { type: 'string' },
        writingPrompt: { type: 'string' },
        interactionPrompt: { type: 'string' },
        register: { type: 'string' },
        assessment: {
          type: 'object',
          additionalProperties: false,
          properties: {
            answer: { type: 'string' },
            rubric: { type: 'string' },
            modelResponse: { type: 'string' },
            misconceptionFeedback: { type: 'string' },
          },
          required: [
            'answer',
            'rubric',
            'modelResponse',
            'misconceptionFeedback',
          ],
        },
        provenance: {
          type: 'object',
          additionalProperties: false,
          properties: {
            owner: { type: 'string' },
            source: { type: 'string' },
            license: { type: 'string' },
            contentVersion: { type: 'string' },
            dialect: { type: 'string' },
            register: { type: 'string' },
          },
          required: [
            'owner',
            'source',
            'license',
            'contentVersion',
            'dialect',
            'register',
          ],
        },
      },
      required: [
        'speakingPrompt',
        'writingPrompt',
        'interactionPrompt',
        'register',
        'assessment',
        'provenance',
      ],
    },
    masteryCheck: {
      type: 'object',
      additionalProperties: false,
      properties: {
        register: { type: 'string' },
        provenance: AUTHORED_PROVENANCE_SCHEMA,
        assessment: PRIVATE_MATERIAL_SCHEMA,
      },
      required: ['register', 'provenance', 'assessment'],
    },
    lessons: {
      type: 'array',
      minItems: 6,
      maxItems: 6,
      items: {
        type: 'object',
        additionalProperties: false,
        properties: {
          kind: { type: 'string', enum: COURSE_V3_LESSON_KINDS },
          title: { type: 'string' },
          description: { type: 'string' },
          register: { type: 'string' },
          provenance: AUTHORED_PROVENANCE_SCHEMA,
          exercises: {
            type: 'array',
            minItems: 2,
            maxItems: 3,
            items: {
              type: 'object',
              additionalProperties: false,
              properties: {
                id: { type: 'string' },
                prompt: { type: 'string' },
                assessment: PRIVATE_MATERIAL_SCHEMA,
              },
              required: ['id', 'prompt', 'assessment'],
            },
          },
        },
        required: [
          'kind',
          'title',
          'description',
          'register',
          'provenance',
          'exercises',
        ],
      },
    },
    provenance: {
      type: 'object',
      additionalProperties: false,
      properties: {
        owner: { type: 'string' },
        contentVersion: { type: 'string' },
        source: { type: 'string' },
        license: { type: 'string' },
        dialect: { type: 'string' },
        register: { type: 'string' },
      },
      required: [
        'owner',
        'contentVersion',
        'source',
        'license',
        'dialect',
        'register',
      ],
    },
  },
});

export function courseAuthoringSchemaForStage(stage) {
  const propertyByStage = {
    chapter: 'chapter',
    vocabulary: 'vocabulary',
    reading: 'readings',
    listening: 'listenings',
    production: 'productionTask',
    assessment: null,
    provenance: 'provenance',
  };
  const property = propertyByStage[stage];
  if (stage === 'assessment') {
    return {
      type: 'object',
      additionalProperties: false,
      properties: {
        lessons: COURSE_V3_AUTHORING_SCHEMA.properties.lessons,
        masteryCheck: COURSE_V3_AUTHORING_SCHEMA.properties.masteryCheck,
      },
      required: ['lessons', 'masteryCheck'],
    };
  }
  if (!property) throw new TypeError(`unknown authoring stage: ${stage}`);
  return {
    type: 'object',
    additionalProperties: false,
    properties: {
      [property]: COURSE_V3_AUTHORING_SCHEMA.properties[property],
    },
    required: [property],
  };
}

export function createCourseAuthoringState({
  contentVersion,
  language,
  level,
  chapters,
}) {
  if (!hasText(contentVersion)) {
    throw new TypeError('contentVersion is required');
  }
  if (!hasText(language)) throw new TypeError('language is required');
  if (!Object.hasOwn(VOCABULARY_MINIMUMS, level)) {
    throw new TypeError('level must be one of A0, A1, A2, B1, B2, C1, or C2');
  }

  const sourceChapters =
    Array.isArray(chapters) && chapters.length
      ? chapters
      : getCoursePackV3(language, level)?.chapters;
  const ids = chapterIds(sourceChapters);
  if (!ids.length) throw new TypeError('at least one chapter is required');
  if (new Set(ids).size !== ids.length) {
    throw new TypeError('chapter ids must be unique');
  }

  return {
    schema: 'hablaya-course-v3-authoring-state',
    schemaVersion: 1,
    contentVersion: contentVersion.trim(),
    language: language.trim(),
    level,
    chapters: Object.fromEntries(
      ids.map((id) => [id, normalizeStateChapter()]),
    ),
  };
}

export function sanitizeGeneratedCourseDraft(
  generated,
  { now = new Date().toISOString(), validationIssues = [] } = {},
) {
  if (!isObject(generated)) {
    throw new TypeError('generated course material must be an object');
  }

  const cleaned = cleanGeneratedValue(generated);
  return {
    ...cleaned,
    editorialStatus: 'automated_pass',
    review: automatedReview(now, validationIssues),
  };
}

function validateProvenance(provenance, prefix, issues) {
  if (!isObject(provenance)) {
    issues.push(`${prefix}.provenance is required`);
    return;
  }
  for (const field of [
    'owner',
    'contentVersion',
    'source',
    'license',
    'dialect',
    'register',
  ]) {
    if (!hasText(provenance[field])) {
      issues.push(`${prefix}.provenance.${field} is required`);
    }
  }
}

function validatePrivateMaterial(assessment, prefix, issues) {
  if (!isObject(assessment)) {
    issues.push(`${prefix}.assessment is required`);
    return;
  }
  if (
    !hasText(assessment.answer) &&
    !hasArray(assessment.acceptedAnswers)
  ) {
    issues.push(`${prefix}.assessment.answer is required`);
  }
  for (const field of [
    'rubric',
    'modelResponse',
    'misconceptionFeedback',
  ]) {
    if (!hasText(assessment[field])) {
      issues.push(`${prefix}.assessment.${field} is required`);
    }
  }
}

function countWords(text, language) {
  if (!hasText(text)) return 0;
  if (/^(zh|ja)(-|$)/i.test(language)) {
    return Array.from(text.replace(/\s+/g, '')).length;
  }
  return text.trim().split(/\s+/u).filter(Boolean).length;
}

export function validateAuthoredChapterDraft(
  draft,
  { language, level, contentVersion, chapterId } = {},
) {
  const issues = [];
  if (!isObject(draft)) return ['chapter draft must be an object'];

  const chapter = isObject(draft.chapter) ? draft.chapter : draft;
  if (!stableId(chapter.id)) issues.push('chapter.id is required');
  if (hasText(chapterId) && chapter.id !== chapterId) {
    issues.push('chapter.id does not match the requested chapter');
  }
  if (!hasText(chapter.title)) issues.push('chapter.title is required');
  if (!hasArray(chapter.canDo)) {
    issues.push('chapter.canDo is required');
  }
  for (const field of [
    'dialect',
    'register',
  ]) {
    if (!hasText(chapter[field])) {
      issues.push(`chapter.${field} is required`);
    }
  }
  for (const field of [
    'grammarFocus',
    'vocabDomains',
    'pronunciationFocus',
    'cultureFocus',
  ]) {
    if (!hasArray(chapter[field])) {
      issues.push(`chapter.${field} must contain authored guidance`);
    }
  }
  for (const field of [
    'grammarInstruction',
    'pronunciationInstruction',
    'cultureInstruction',
  ]) {
    if (!hasText(chapter[field])) {
      issues.push(`chapter.${field} is required`);
    }
  }

  const minimumVocabulary = VOCABULARY_MINIMUMS[level] ?? 8;
  if (!Array.isArray(draft.vocabulary)
    || draft.vocabulary.length !== minimumVocabulary) {
    issues.push(
      `vocabulary must contain exactly ${minimumVocabulary} lexical anchors`,
    );
  }
  for (const [index, item] of (draft.vocabulary ?? []).entries()) {
    for (const field of [
      'id',
      'surface',
      'meaning',
      'example',
      'audioText',
      'partOfSpeech',
      'register',
      'firstSeen',
    ]) {
      if (!hasText(item?.[field])) {
        issues.push(`vocabulary[${index}].${field} is required`);
      }
    }
    if (!hasArray(item?.reuseIn)) {
      issues.push(`vocabulary[${index}].reuseIn is required`);
    }
    if (!Array.isArray(item?.variants)) {
      issues.push(`vocabulary[${index}].variants is required`);
    }
    validateProvenance(
      item?.provenance,
      `vocabulary[${index}]`,
      issues,
    );
    validatePrivateMaterial(
      item?.assessment,
      `vocabulary[${index}]`,
      issues,
    );
  }

  const readingBounds = READING_BOUNDS[level] ?? READING_BOUNDS.A0;
  if (!Array.isArray(draft.readings) || draft.readings.length !== 2) {
    issues.push('readings must contain guided and Library assets');
  }
  for (const [index, reading] of (draft.readings ?? []).entries()) {
    for (const field of ['id', 'title', 'text', 'register']) {
      if (!hasText(reading?.[field])) {
        issues.push(`readings[${index}].${field} is required`);
      }
    }
    if (!Array.isArray(reading?.comprehension)
      || reading.comprehension.length !== 3) {
      issues.push(`readings[${index}].comprehension must contain 3 checks`);
    }
    for (const [questionIndex, item] of (
      reading?.comprehension ?? []
    ).entries()) {
      if (!hasText(item?.prompt)) {
        issues.push(
          `readings[${index}].comprehension[${questionIndex}].prompt is required`,
        );
      }
      validatePrivateMaterial(
        item?.assessment,
        `readings[${index}].comprehension[${questionIndex}]`,
        issues,
      );
    }
    const words = countWords(reading?.text, language);
    if (words < readingBounds[0] || words > readingBounds[1]) {
      issues.push(
        `readings[${index}].text must be ${readingBounds[0]}-${readingBounds[1]} words or token equivalents`,
      );
    }
    validateProvenance(reading?.provenance, `readings[${index}]`, issues);
  }

  const listeningBounds =
    LISTENING_BOUNDS[level] ?? LISTENING_BOUNDS.A0;
  if (!Array.isArray(draft.listenings) || draft.listenings.length !== 2) {
    issues.push('listenings must contain two listen-first assets');
  }
  for (const [index, listening] of (draft.listenings ?? []).entries()) {
    for (const field of [
      'id',
      'title',
      'transcript',
      'audioText',
      'dialect',
      'register',
      'transcriptReveal',
    ]) {
      if (!hasText(listening?.[field])) {
        issues.push(`listenings[${index}].${field} is required`);
      }
    }
    if (!Array.isArray(listening?.comprehension)
      || listening.comprehension.length !== 3) {
      issues.push(`listenings[${index}].comprehension must contain 3 checks`);
    }
    for (const [questionIndex, item] of (
      listening?.comprehension ?? []
    ).entries()) {
      if (!hasText(item?.prompt)) {
        issues.push(
          `listenings[${index}].comprehension[${questionIndex}].prompt is required`,
        );
      }
      validatePrivateMaterial(
        item?.assessment,
        `listenings[${index}].comprehension[${questionIndex}]`,
        issues,
      );
    }
    const duration = Number(listening?.durationSeconds);
    if (
      !Number.isFinite(duration) ||
      duration < listeningBounds[0] ||
      duration > listeningBounds[1]
    ) {
      issues.push(
        `listenings[${index}].durationSeconds must be ${listeningBounds[0]}-${listeningBounds[1]}`,
      );
    }
    validateProvenance(
      listening?.provenance,
      `listenings[${index}]`,
      issues,
    );
  }

  const production = draft.productionTask;
  for (const field of [
    'speakingPrompt',
    'writingPrompt',
    'interactionPrompt',
  ]) {
    if (!hasText(production?.[field])) {
      issues.push(`productionTask.${field} is required`);
    }
  }
  if (!hasText(production?.register)) {
    issues.push('productionTask.register is required');
  }
  validateProvenance(
    production?.provenance,
    'productionTask',
    issues,
  );
  validatePrivateMaterial(
    production?.assessment,
    'productionTask',
    issues,
  );

  if (!Array.isArray(draft.lessons)
    || draft.lessons.length !== COURSE_V3_LESSON_KINDS.length) {
    issues.push('lessons must contain the six canonical lesson cards');
  }
  for (const [index, kind] of COURSE_V3_LESSON_KINDS.entries()) {
    const lesson = draft.lessons?.[index];
    const prefix = `lessons[${index}]`;
    if (lesson?.kind !== kind) {
      issues.push(`${prefix}.kind must be ${kind}`);
    }
    for (const field of ['title', 'description', 'register']) {
      if (!hasText(lesson?.[field])) issues.push(`${prefix}.${field} is required`);
    }
    validateProvenance(lesson?.provenance, prefix, issues);
    const expectedExercises = COURSE_V3_LESSON_BLUEPRINTS[kind]?.exerciseKinds?.length || 0;
    if (!Array.isArray(lesson?.exercises)
      || lesson.exercises.length !== expectedExercises) {
      issues.push(`${prefix}.exercises must contain ${expectedExercises} checks`);
    }
    for (const [exerciseIndex, exercise] of (lesson?.exercises || []).entries()) {
      const exercisePrefix = `${prefix}.exercises[${exerciseIndex}]`;
      if (!hasText(exercise?.prompt)) {
        issues.push(`${exercisePrefix}.prompt is required`);
      }
      validatePrivateMaterial(exercise?.assessment, exercisePrefix, issues);
    }
  }

  if (!hasText(draft.masteryCheck?.register)) {
    issues.push('masteryCheck.register is required');
  }
  validateProvenance(draft.masteryCheck?.provenance, 'masteryCheck', issues);
  validatePrivateMaterial(draft.masteryCheck?.assessment, 'masteryCheck', issues);

  validateProvenance(draft.provenance, 'chapter', issues);
  if (
    hasText(contentVersion) &&
    draft.provenance?.contentVersion !== contentVersion
  ) {
    issues.push('chapter.provenance.contentVersion does not match state');
  }

  return issues;
}

export function compileCourseAuthoringDraft(
  draft,
  {
    language,
    level,
    contentVersion,
    chapterId,
    now = new Date().toISOString(),
  } = {},
) {
  const issues = validateAuthoredChapterDraft(draft, {
    language,
    level,
    contentVersion,
    chapterId,
  });
  if (issues.length) return { ok: false, issues, catalogOverride: null };

  const chapter = draft.chapter;
  const review = compiledReview(now);
  const comprehension = (items, assetKind, assetOrdinal) => Object.fromEntries(
    items.map((item, index) => [
      `${language}-${chapterId}-${assetKind}-${assetOrdinal}-q${index + 1}`,
      {
        prompt: item.prompt,
        assessment: clone(item.assessment),
      },
    ]),
  );
  const vocabulary = Object.fromEntries(draft.vocabulary.map((item, index) => [
    ordinal(index),
    {
      surface: item.surface,
      meaning: item.meaning,
      example: item.example,
      audioText: item.audioText,
      partOfSpeech: item.partOfSpeech,
      register: item.register,
      variants: clone(item.variants),
      notes: item.notes || '',
      provenance: clone(item.provenance),
      assessment: clone(item.assessment),
      review: clone(review),
    },
  ]));
  const readings = Object.fromEntries(draft.readings.map((item, index) => {
    const key = ordinal(index);
    return [key, {
      title: item.title,
      text: item.text,
      register: item.register,
      provenance: clone(item.provenance),
      comprehension: comprehension(item.comprehension, 'reading', key),
      review: clone(review),
    }];
  }));
  const listenings = Object.fromEntries(draft.listenings.map((item, index) => {
    const key = ordinal(index);
    return [key, {
      title: item.title,
      transcript: item.transcript,
      audioText: item.audioText,
      durationSeconds: item.durationSeconds,
      dialect: item.dialect,
      register: item.register,
      provenance: clone(item.provenance),
      comprehension: comprehension(item.comprehension, 'listening', key),
      review: clone(review),
    }];
  }));
  const lessons = Object.fromEntries(draft.lessons.map((lesson) => [
    lesson.kind,
    {
      title: lesson.title,
      description: lesson.description,
      register: lesson.register,
      provenance: clone(lesson.provenance),
      exercises: Object.fromEntries(lesson.exercises.map((exercise, index) => [
        ordinal(index),
        {
          prompt: exercise.prompt,
          assessment: clone(exercise.assessment),
        },
      ])),
      review: clone(review),
    },
  ]));

  return {
    ok: true,
    issues: [],
    catalogOverride: {
      title: chapter.title,
      canDo: clone(chapter.canDo),
      grammarFocus: clone(chapter.grammarFocus),
      vocabDomains: clone(chapter.vocabDomains),
      pronunciationFocus: clone(chapter.pronunciationFocus),
      cultureFocus: clone(chapter.cultureFocus),
      grammarInstruction: chapter.grammarInstruction,
      pronunciationInstruction: chapter.pronunciationInstruction,
      cultureInstruction: chapter.cultureInstruction,
      provenance: clone(draft.provenance),
      review: clone(review),
      vocabulary,
      readings,
      listenings,
      productionTask: {
        ...clone(draft.productionTask),
        review: clone(review),
      },
      masteryCheck: {
        ...clone(draft.masteryCheck),
        review: clone(review),
      },
      lessons,
    },
  };
}

export function applyCourseAuthoringStage(
  state,
  {
    chapterId,
    stage,
    generated,
    now = new Date().toISOString(),
  },
) {
  if (!isObject(state?.chapters?.[chapterId])) {
    throw new TypeError(`unknown chapter: ${chapterId}`);
  }
  if (!courseAuthoringStages.includes(stage)) {
    throw new TypeError(`unknown authoring stage: ${stage}`);
  }

  const sanitized = sanitizeGeneratedCourseDraft(generated, { now });
  const stageSchema = courseAuthoringSchemaForStage(stage);
  const missingProperty = stageSchema.required.find(
    (property) => !Object.hasOwn(sanitized, property),
  );
  if (missingProperty) {
    throw new TypeError(
      `generation returned no ${missingProperty} for ${chapterId}/${stage}`,
    );
  }
  const stagePatch = Object.fromEntries(
    stageSchema.required.map((property) => [
      property,
      clone(sanitized[property]),
    ]),
  );
  const current = normalizeStateChapter(state.chapters[chapterId]);
  const draft = mergeDraft(current.draft, stagePatch);
  const validationIssues = validateAuthoredChapterDraft(draft, {
    language: state.language,
    level: state.level,
    contentVersion: state.contentVersion,
    chapterId,
  });
  const issueBelongsToStage = (issue) => {
    if (stage === 'chapter') {
      return issue.startsWith('chapter.')
        && !issue.startsWith('chapter.provenance');
    }
    if (stage === 'vocabulary') return issue.startsWith('vocabulary');
    if (stage === 'reading') return issue.startsWith('readings');
    if (stage === 'listening') return issue.startsWith('listenings');
    if (stage === 'production') return issue.startsWith('productionTask');
    if (stage === 'assessment') {
      return issue.startsWith('lessons') || issue.startsWith('masteryCheck');
    }
    return issue.startsWith('chapter.provenance');
  };
  const stageIsValid = !validationIssues.some(issueBelongsToStage);
  const completedStages = stageIsValid
    ? Array.from(new Set([...current.completedStages, stage]))
    : current.completedStages.filter((candidate) => candidate !== stage);
  const allStagesComplete = courseAuthoringStages.every((candidate) =>
    completedStages.includes(candidate),
  );
  const status =
    allStagesComplete && validationIssues.length === 0
      ? 'automated_pass'
      : 'draft';

  draft.editorialStatus = status;
  draft.review = automatedReview(now, validationIssues, status);
  const compilation = status === 'automated_pass'
    ? compileCourseAuthoringDraft(draft, {
        language: state.language,
        level: state.level,
        contentVersion: state.contentVersion,
        chapterId,
        now,
      })
    : null;

  return {
    ...state,
    chapters: {
      ...state.chapters,
      [chapterId]: {
        status,
        completedStages,
        draft,
        validationIssues,
        ...(compilation?.ok
          ? { catalogOverride: compilation.catalogOverride }
          : {}),
      },
    },
  };
}

export function assertCourseAuthoringSpendGuard({
  dryRun,
  apply,
  acknowledgement,
  maxChapters,
} = {}) {
  const isDryRun =
    typeof dryRun === 'boolean' ? dryRun : apply !== true;
  if (isDryRun) return true;
  if (acknowledgement !== COURSE_V3_AUTHORING_ACKNOWLEDGEMENT) {
    throw new Error(
      `Paid generation requires --ack=${COURSE_V3_AUTHORING_ACKNOWLEDGEMENT}`,
    );
  }
  if (
    !Number.isInteger(maxChapters) ||
    maxChapters < 1 ||
    maxChapters > 6
  ) {
    throw new Error(
      'Paid generation requires an explicit --max-chapters between 1 and 6',
    );
  }
  return true;
}

export function courseAuthoringPrompt({
  state,
  chapterId,
  stage,
  blueprint = {},
}) {
  if (!courseAuthoringStages.includes(stage)) {
    throw new TypeError(`unknown authoring stage: ${stage}`);
  }
  const existingDraft = state?.chapters?.[chapterId]?.draft ?? {};
  return [
    {
      role: 'system',
      content:
        'You are drafting CEFR-aligned language-learning material for expert editorial review. Return only the requested JSON object. Write learner content in the target language. Preserve the supplied chapter identity, can-dos, dialect, register, lexical targets, and level constraints. Never claim publication, certification, native-linguist review, or publisher approval. Never include provider or model metadata. Include concrete instruction, prompts, private server-only assessment material, provenance, licensing, dialect, and register metadata where the schema permits.',
    },
    {
      role: 'user',
      content: JSON.stringify({
        task: 'course_v3_editorial_draft',
        stage,
        language: state.language,
        level: state.level,
        contentVersion: state.contentVersion,
        chapterId,
        blueprint,
        existingDraft,
        requirements: {
          vocabularyMinimum: VOCABULARY_MINIMUMS[state.level],
          readingBounds: READING_BOUNDS[state.level],
          listeningSeconds: LISTENING_BOUNDS[state.level],
          readingAssets: 2,
          listeningAssets: 2,
          lessonKinds: COURSE_V3_LESSON_KINDS,
          lessonBlueprints: COURSE_V3_LESSON_BLUEPRINTS,
          editorialCeiling: 'automated_pass',
          humanApprovalFieldsForbidden: true,
        },
      }),
    },
  ];
}

export async function runCourseAuthoringJob({
  state,
  chapterIds: requestedChapterIds,
  blueprints = {},
  generate,
  dryRun,
  apply,
  acknowledgement,
  maxChapters,
  stages = courseAuthoringStages,
  onCheckpoint,
  persist,
}) {
  if (!isObject(state?.chapters)) {
    throw new TypeError('a valid authoring state is required');
  }
  const invalidStage = stages.find(
    (stage) => !courseAuthoringStages.includes(stage),
  );
  if (invalidStage) throw new TypeError(`unknown authoring stage: ${invalidStage}`);

  const isDryRun =
    typeof dryRun === 'boolean' ? dryRun : apply !== true;
  assertCourseAuthoringSpendGuard({
    dryRun: isDryRun,
    acknowledgement,
    maxChapters,
  });

  const requested = Array.isArray(requestedChapterIds)
    ? requestedChapterIds
    : Object.keys(state.chapters);
  const unknown = requested.find((id) => !state.chapters[id]);
  if (unknown) throw new TypeError(`unknown chapter: ${unknown}`);

  const resumable = requested.filter((id) =>
    stages.some(
      (stage) => !state.chapters[id].completedStages?.includes(stage),
    ),
  );
  const selected = isDryRun
    ? resumable.slice(0, Number.isInteger(maxChapters) ? maxChapters : undefined)
    : resumable.slice(0, maxChapters);
  const pending = selected.flatMap((chapterId) =>
    stages
      .filter(
        (stage) =>
          !state.chapters[chapterId].completedStages?.includes(stage),
      )
      .map((stage) => ({ chapterId, stage })),
  );

  if (isDryRun) {
    return {
      dryRun: true,
      state,
      selectedChapterIds: selected,
      pending,
      planned: pending,
      generationCalls: 0,
      providerCalls: 0,
    };
  }
  if (typeof generate !== 'function') {
    throw new TypeError('generate must be provided for paid execution');
  }

  let nextState = state;
  let generationCalls = 0;
  for (const { chapterId, stage } of pending) {
    const generated = await generate({
      schema: courseAuthoringSchemaForStage(stage),
      messages: courseAuthoringPrompt({
        state: nextState,
        chapterId,
        stage,
        blueprint: blueprints[chapterId] ?? {},
      }),
      prompt: courseAuthoringPrompt({
        state: nextState,
        chapterId,
        stage,
        blueprint: blueprints[chapterId] ?? {},
      })
        .map((message) => message.content)
        .join('\n\n'),
      chapterId,
      stage,
    });
    if (!isObject(generated)) {
      throw new TypeError(
        `generation returned no JSON plan for ${chapterId}/${stage}`,
      );
    }
    nextState = applyCourseAuthoringStage(nextState, {
      chapterId,
      stage,
      generated,
    });
    generationCalls += 1;
    const checkpoint = onCheckpoint || persist;
    if (typeof checkpoint === 'function') {
      await checkpoint(nextState, { chapterId, stage, generationCalls });
    }
  }

  return {
    dryRun: false,
    state: nextState,
    selectedChapterIds: selected,
    pending,
    generationCalls,
    providerCalls: generationCalls,
  };
}

export function serializeCourseAuthoringState(state) {
  const safeState = {
    schema: 'hablaya-course-v3-authoring-state',
    schemaVersion: 1,
    contentVersion: state.contentVersion,
    language: state.language,
    level: state.level,
    chapters: Object.fromEntries(
      Object.entries(state.chapters || {}).map(([id, value]) => {
        const chapter = normalizeStateChapter(value);
        const cleanedDraft = cleanGeneratedValue(chapter.draft);
        cleanedDraft.editorialStatus = chapter.status;
        cleanedDraft.review = automatedReview(
          hasText(value?.draft?.review?.automatedAt)
            ? value.draft.review.automatedAt
            : new Date().toISOString(),
          chapter.validationIssues,
          chapter.status,
        );
        return [
          id,
          {
            ...chapter,
            draft: cleanedDraft,
          },
        ];
      }),
    ),
  };
  return `${JSON.stringify(safeState, null, 2)}\n`;
}

export function resolveCourseAuthoringOutputPath(
  repositoryRoot,
  requestedPath,
  { language, level } = {},
) {
  const draftRoot = path.resolve(
    repositoryRoot,
    'content',
    'course-v3',
    'drafts',
  );
  const fallback = path.join(
    draftRoot,
    `${String(language || 'course')}-${String(level || 'draft')}.json`,
  );
  const resolved = path.resolve(repositoryRoot, requestedPath || fallback);
  const relative = path.relative(draftRoot, resolved);
  if (
    !relative ||
    relative.startsWith('..') ||
    path.isAbsolute(relative) ||
    path.extname(resolved).toLowerCase() !== '.json'
  ) {
    throw new Error(
      'Authoring output must be a JSON file inside content/course-v3/drafts',
    );
  }
  return resolved;
}
