import {
  COURSE_V3_CONTENT_VERSION,
  COURSE_V3_LESSON_BLUEPRINTS,
  COURSE_V3_LESSON_KINDS,
  COURSE_V3_LEXICAL_MINIMUMS,
  COURSE_V3_LISTENING_BOUNDS,
  COURSE_V3_READING_BOUNDS,
  automatedReviewRecord,
  courseV3TaskProfile,
} from '../content/course-v3/catalog-blueprints.js';
import {
  COURSE_V3_CONTENT_OVERRIDES,
  COURSE_V3_LOCALE_OVERRIDES,
} from '../content/course-v3/catalog-content.js';
import { COURSE_V3_AUDIO_MANIFEST } from '../content/course-v3/audio-manifest.js';
import { courseLanguageFocus, courseLanguageProfile } from './course-language-profiles.js';
import { CURRICULUM_VERSION, topicsForLevel } from './curriculum.js';
import { ALLOWED_LANGS, isAllowedLang } from './languages.js';
import { HABLAYA_LEVELS } from './levels.js';
import { createHash } from 'node:crypto';
import {
  buildCourseAudioPlan,
  planCourseAudioChunks,
  spokenTextFromTurns,
  structuredDialogueFromTranscript,
} from './course-audio.js';
import { publicCourseAudioReleaseEntry } from './course-audio-review.js';

export const COURSE_V3_CATALOG_VERSION = 3;
export const COURSE_V3_SCHEMA = 'CoursePackV3';

const LESSON_TITLES = Object.freeze({
  discover: 'Discover',
  vocabulary_form: 'Vocabulary and form',
  reading: 'Read',
  listening: 'Listen',
  production: 'Produce',
  mastery: 'Master',
});

const LEGACY_LESSON_TYPES = Object.freeze({
  discover: 'culture',
  vocabulary_form: 'vocab',
  reading: 'culture',
  listening: 'conversation',
  production: 'roleplay',
  mastery: 'conversation',
});

const PRIVATE_FIELD_NAMES = new Set([
  'assessment',
  'answer',
  'answers',
  'answerKey',
  'acceptedAnswers',
  'rubric',
  'rubricKey',
  'modelResponse',
  'modelResponseKey',
  'modelResponses',
  'misconceptionFeedback',
  'misconceptionFeedbackKey',
  'privateNotes',
  'audioProduction',
  'audioReview',
  'humanReview',
  'technicalQa',
  'localFile',
  'alignmentFile',
  'checkedBy',
  'reviewedBy',
  'reviewRole',
  'reviewEvidenceSha256',
  'technicalQaEvidenceSha256',
  'voiceId',
  'voiceIds',
  'voiceProfileKey',
  'voiceProfileKeys',
  'providerVoiceId',
  'providerVoiceIds',
  'providerMetadata',
]);

// Catalog payloads describe course structure; they are not lesson-attempt
// payloads. Keep answer-bearing interaction maps on the server and let
// /api/lessons issue independently redacted/shuffled controls for an attempt.
const PRIVATE_INTERACTION_MAPPING_FIELDS = new Set([
  'correctOrder',
  'pairOptions',
]);

const MODEL_HINT_PATTERN = /\b(?:after attempting|despu[eé]s del intento|compare with (?:this|the) model|compara con (?:este|el) modelo|model response|respuesta modelo)\b/iu;

function cleanCode(value) {
  return String(value || '').trim().toLowerCase();
}

function stableOrdinal(value) {
  return String(Math.max(0, Number(value) || 0)).padStart(2, '0');
}

function mergeReview(value) {
  return { ...automatedReviewRecord(), ...(value && typeof value === 'object' ? value : {}) };
}

function compactUnique(values, limit = 12) {
  return [...new Set((Array.isArray(values) ? values : [])
    .map((value) => String(value || '').trim())
    .filter(Boolean))].slice(0, limit);
}

function localizedList(value, fallback, limit = 12) {
  if (!Array.isArray(value)) return [...fallback];
  const localized = compactUnique(value, limit);
  return localized.length ? localized : [...fallback];
}

function materializedTopic(topic, chapterOverride = {}) {
  return {
    ...topic,
    title: String(chapterOverride.title || '').trim() || topic.title,
    canDo: localizedList(chapterOverride.canDo, topic.canDo),
    grammarFocus: localizedList(chapterOverride.grammarFocus, topic.grammarFocus),
    vocabDomains: localizedList(chapterOverride.vocabDomains, topic.vocabDomains),
    pronunciationFocus: localizedList(
      chapterOverride.pronunciationFocus,
      topic.pronunciationFocus,
    ),
    cultureFocus: localizedList(chapterOverride.cultureFocus, topic.cultureFocus),
    scenario: Array.isArray(chapterOverride.scenario)
      ? chapterOverride.scenario.slice(0, 5)
      : [],
    scenarioDomain: String(chapterOverride.scenarioDomain || '').trim(),
    scenarioVariants: Array.isArray(chapterOverride.scenarioVariants)
      ? chapterOverride.scenarioVariants
        .filter((item) => item && typeof item === 'object')
        .map((item) => ({
          id: String(item.id || '').trim(),
          domain: String(item.domain || '').trim(),
          scenario: Array.isArray(item.scenario) ? item.scenario.slice(0, 5) : [],
        }))
      : [],
  };
}

function resolvedPackOverride(language, level, contentSource) {
  return contentSource?.[language]?.[level]
    || contentSource?.[`${language}:${level}`]
    || null;
}

function materializedVocabularyFields(override = {}) {
  const out = {};
  for (const key of [
    'surface',
    'definition',
    'definitionLanguage',
    'definitionType',
    'definitionFrame',
    'meaning',
    'gloss',
    'example',
    'audioText',
    'exampleAudioText',
    'partOfSpeech',
    'register',
    'notes',
    'conceptId',
    'firstSeenIn',
    'recycledFrom',
    'introducedInChapterId',
    'recyclingPrompt',
  ]) {
    if (typeof override[key] === 'string' && override[key].trim()) out[key] = override[key].trim();
  }
  if (typeof override.isRecycled === 'boolean') out.isRecycled = override.isRecycled;
  if (override.recyclingEvidence && typeof override.recyclingEvidence === 'object') {
    out.recyclingEvidence = structuredClone(override.recyclingEvidence);
  }
  if (Array.isArray(override.variants)) out.variants = compactUnique(override.variants, 12);
  if (Array.isArray(override.collocations)) {
    out.collocations = compactUnique(override.collocations, 8);
  }
  return out;
}

function authoredProvenance(override = {}) {
  return {
    owner: 'HablaYa',
    source: 'course-v3-deterministic-catalog',
    license: 'proprietary',
    ...(override.provenance || {}),
  };
}

function preferredRegister(profile, override = {}) {
  const requested = String(override.register || '').trim();
  if (requested) return requested;
  return profile.registers.includes('neutral') ? 'neutral' : profile.registers[0];
}

function buildVocabulary(language, level, topic, profile, chapterOverride) {
  const count = COURSE_V3_LEXICAL_MINIMUMS[level];
  const source = chapterOverride?.vocabulary || {};
  const readingIds = [`${language}-${topic.topicId}-reading-01`, `${language}-${topic.topicId}-reading-02`];
  const listeningIds = [`${language}-${topic.topicId}-listening-01`, `${language}-${topic.topicId}-listening-02`];
  return Array.from({ length: count }, (_, index) => {
    const ordinal = stableOrdinal(index + 1);
    const id = `${language}-${topic.topicId}-vocab-${ordinal}`;
    const domain = topic.vocabDomains[index % topic.vocabDomains.length];
    const override = source[id] || source[ordinal] || {};
    return {
      schema: 'VocabularyItemV3',
      id,
      conceptId: `${topic.topicId}:${ordinal}`,
      language,
      level,
      chapterId: topic.topicId,
      contentVersion: COURSE_V3_CONTENT_VERSION,
      order: index + 1,
      domain,
      lexicalKind: index % 3 === 0 ? 'collocation' : 'lexeme',
      surfaceKey: `course.v3.${language}.${topic.topicId}.vocabulary.${ordinal}.surface`,
      meaningKey: `course.v3.${language}.${topic.topicId}.vocabulary.${ordinal}.meaning`,
      exampleKey: `course.v3.${language}.${topic.topicId}.vocabulary.${ordinal}.example`,
      audioTextKey: `course.v3.${language}.${topic.topicId}.vocabulary.${ordinal}.audio`,
      firstSeenIn: `${language}-${topic.topicId}-vocabulary_form`,
      recycledIn: [
        ...readingIds,
        ...listeningIds,
        `${language}-${topic.topicId}-production-task`,
        `${language}-${topic.topicId}-mastery`,
      ],
      review: mergeReview(override.review),
      register: preferredRegister(profile, override),
      provenance: authoredProvenance(override),
      ...materializedVocabularyFields(override),
      assessment: {
        meaningCheckKey: `course.v3.${language}.${topic.topicId}.vocabulary.${ordinal}.meaning_check`,
        acceptedMeaningKeys: [`course.v3.${language}.${topic.topicId}.vocabulary.${ordinal}.meaning`],
        ...(override.assessment || {}),
      },
    };
  });
}

function comprehensionItems(language, topicId, assetKind, ordinal, level, override = {}) {
  const lowLevel = level === 'A0' || level === 'A1';
  const kinds = lowLevel
    ? ['recognition', 'gist', 'detail', 'sequence', 'transfer']
    : ['prediction', 'gist', 'detail', 'inference', 'mediation'];
  return kinds.map((kind, index) => {
    const id = `${language}-${topicId}-${assetKind}-${ordinal}-q${index + 1}`;
    const itemOverride = override[id] || {};
    return {
      id,
      kind,
      promptKey: `course.v3.${language}.${topicId}.${assetKind}.${ordinal}.question.${kind}`,
      assessmentRef: id,
      ...('prompt' in itemOverride ? { prompt: itemOverride.prompt } : {}),
      ...(typeof itemOverride.responseType === 'string'
        ? { responseType: itemOverride.responseType }
        : {}),
      ...(Array.isArray(itemOverride.options) ? { options: [...itemOverride.options] } : {}),
      ...(typeof itemOverride.skill === 'string' ? { skill: itemOverride.skill } : {}),
      ...(typeof itemOverride.evidenceRole === 'string'
        ? { evidenceRole: itemOverride.evidenceRole }
        : {}),
      ...Object.fromEntries(['nativeInstruction', 'sourceText', 'publicTargetText', 'nativeTranslation'].filter((key) => typeof itemOverride[key] === 'string').map((key) => [key, itemOverride[key]])),
      assessment: {
        answerKey: `course.v3.${language}.${topicId}.${assetKind}.${ordinal}.answer.${kind}`,
        rubricKey: `course.v3.assessment.${level}.${kind}`,
        ...(itemOverride.assessment || {}),
      },
    };
  });
}

const FOUNDATION_ASSET_SPREAD = [0.15, 0.45, 0.7, 0.92];
const ASSET_KINDS_FOUNDATION = ['guided', 'library_extension', 'practice_extension', 'mastery_extension'];
const ASSET_KINDS_UPPER = ['guided', 'library_extension'];

function readingAssetKinds(level) {
  return ['A0', 'A1', 'A2'].includes(level) ? ASSET_KINDS_FOUNDATION : ASSET_KINDS_UPPER;
}

function buildReadings(language, level, topic, profile, chapterOverride) {
  const bounds = COURSE_V3_READING_BOUNDS[level];
  const kinds = readingAssetKinds(level);
  const source = chapterOverride?.readings || {};
  return kinds.map((kind, index) => {
    const ordinal = stableOrdinal(index + 1);
    const id = `${language}-${topic.topicId}-reading-${ordinal}`;
    const override = source[id] || source[ordinal] || {};
    const spread = kinds.length > 2 ? FOUNDATION_ASSET_SPREAD[index] : (index ? 0.72 : 0.35);
    const wordTarget = Math.round(bounds.minWords + (bounds.maxWords - bounds.minWords) * spread);
    return {
      schema: 'ReadingAssetV3',
      id,
      language,
      level,
      chapterId: topic.topicId,
      kind,
      contentVersion: COURSE_V3_CONTENT_VERSION,
      titleKey: `course.v3.${language}.${topic.topicId}.reading.${ordinal}.title`,
      textKey: `course.v3.${language}.${topic.topicId}.reading.${ordinal}.text`,
      wordBounds: { ...bounds },
      wordTarget,
      segmentation: ['zh', 'ja'].includes(language) ? 'unicode_word_boundary' : 'whitespace',
      estimatedMinutes: Math.max(1, Math.ceil(wordTarget / (level === 'A0' ? 45 : 130))),
      vocabularyRefs: [],
      review: mergeReview(override.review),
      register: preferredRegister(profile, override),
      provenance: authoredProvenance(override),
      ...(typeof override.title === 'string' ? { title: override.title } : {}),
      ...(typeof override.text === 'string' ? { text: override.text } : {}),
      comprehension: comprehensionItems(
        language,
        topic.topicId,
        'reading',
        ordinal,
        level,
        override.comprehension,
      ),
    };
  });
}

function buildListenings(language, level, topic, profile, chapterOverride) {
  const bounds = COURSE_V3_LISTENING_BOUNDS[level];
  const kinds = readingAssetKinds(level);
  const source = chapterOverride?.listenings || {};
  return kinds.map((kind, index) => {
    const ordinal = stableOrdinal(index + 1);
    const id = `${language}-${topic.topicId}-listening-${ordinal}`;
    const override = source[id] || source[ordinal] || {};
    const spread = kinds.length > 2 ? FOUNDATION_ASSET_SPREAD[index] : (index ? 0.72 : 0.35);
    const durationTargetSeconds = Math.round(
      bounds.minSeconds + (bounds.maxSeconds - bounds.minSeconds) * spread,
    );
    const transcript = typeof override.transcript === 'string' ? override.transcript : '';
    const dialogue = override.dialogue && typeof override.dialogue === 'object'
      ? {
        mode: override.dialogue.mode === 'dialogue' ? 'dialogue' : 'narration',
        speakers: Array.isArray(override.dialogue.speakers)
          ? override.dialogue.speakers.map((speaker) => ({ ...speaker }))
          : [],
        turns: Array.isArray(override.dialogue.turns)
          ? override.dialogue.turns.map((turn) => ({ ...turn }))
          : [],
      }
      : structuredDialogueFromTranscript(transcript, { language });
    const spokenText = String(
      override.spokenText || spokenTextFromTurns(dialogue.turns) || override.audioText || '',
    ).trim();
    return {
      schema: 'ListeningAssetV3',
      id,
      language,
      level,
      chapterId: topic.topicId,
      kind,
      contentVersion: COURSE_V3_CONTENT_VERSION,
      titleKey: `course.v3.${language}.${topic.topicId}.listening.${ordinal}.title`,
      scriptKey: `course.v3.${language}.${topic.topicId}.listening.${ordinal}.script`,
      audioTextKey: `course.v3.${language}.${topic.topicId}.listening.${ordinal}.audio`,
      durationBoundsSeconds: { ...bounds },
      durationTargetSeconds,
      dialect: override.dialect || profile.defaultDialect,
      transcriptPolicy: {
        initial: 'hidden',
        revealAfterAttempts: level === 'A0' ? 1 : 2,
        learnerCanReveal: true,
      },
      ttsPolicy: {
        sentenceChunked: durationTargetSeconds > 60,
        continuityKey: id,
      },
      voicePolicy: {
        language,
        dialect: override.dialect || profile.defaultDialect,
        mode: dialogue.mode,
        selection: 'configured_course_voice_profiles',
        voiceProfileKeys: Array.isArray(override.audioProduction?.speakerProfiles)
          ? [...override.audioProduction.speakerProfiles]
          : Object.values(override.audioProduction?.speakerProfiles || {}),
      },
      vocabularyRefs: [],
      review: mergeReview(override.review),
      register: preferredRegister(profile, override),
      provenance: authoredProvenance(override),
      ...(typeof override.title === 'string' ? { title: override.title } : {}),
      ...(transcript ? { transcript } : {}),
      ...(dialogue.turns.length ? {
        mode: dialogue.mode,
        speakers: dialogue.speakers,
        turns: dialogue.turns,
      } : {}),
      ...(spokenText ? { spokenText, audioText: spokenText } : {}),
      ...(override.audioProduction && typeof override.audioProduction === 'object'
        ? { audioProduction: { ...override.audioProduction } }
        : (dialogue.turns.length ? {
          audioProduction: buildCourseAudioPlan({
            id,
            language,
            dialogue,
            transcriptHash: override.transcriptAlignment?.transcriptHash,
          }),
        } : {})),
      ...(override.audioReview && typeof override.audioReview === 'object'
        ? { audioReview: { ...override.audioReview } }
        : {}),
      ...(Number.isFinite(Number(override.durationSeconds))
        ? { durationSeconds: Number(override.durationSeconds) }
        : {}),
      ...(override.transcriptAlignment && typeof override.transcriptAlignment === 'object'
        ? { transcriptAlignment: { ...override.transcriptAlignment } }
        : {}),
      comprehension: comprehensionItems(
        language,
        topic.topicId,
        'listening',
        ordinal,
        level,
        override.comprehension,
      ),
    };
  });
}

function lessonAssetRefs(kind, vocabulary, readings, listenings, productionTask, masteryCheck) {
  if (kind === 'discover') return [readings[0].id, listenings[0].id];
  if (kind === 'vocabulary_form') return vocabulary.map((item) => item.id);
  if (kind === 'reading') return readings.map((asset) => asset.id);
  if (kind === 'listening') return listenings.map((asset) => asset.id);
  if (kind === 'production') return [productionTask.id];
  return [masteryCheck.id, readings[1].id, listenings[1].id];
}

function materializedExerciseFields(override = {}) {
  const fields = {};
  for (const key of [
    'responseType',
    'sourceText',
    'promptText',
    'blankText',
    'audioText',
    'assetRef',
    'publicTargetText',
    'nativeTranslation',
    'nativeInstruction',
    'scaffoldStage',
    'skill',
    'evidenceRole',
    'activityMode',
    'phase',
    'scenarioId',
    'scenarioDomain',
    'conceptId',
    'recycledFrom',
    'reviewPrompt',
  ]) {
    if (typeof override[key] === 'string' && override[key].trim()) {
      fields[key] = override[key].trim();
    }
  }
  for (const key of ['choices', 'options', 'pairs', 'pairOptions', 'sequence', 'orderItems', 'hintSteps']) {
    if (Array.isArray(override[key])) fields[key] = structuredClone(override[key]);
  }
  if (typeof override.masteryEligible === 'boolean') {
    fields.masteryEligible = override.masteryEligible;
  }
  if (override.initiallyHideModel === true) fields.initiallyHideModel = true;
  return fields;
}

function buildLessonExercises(language, level, topic, kind, blueprint, lessonOverride) {
  const source = lessonOverride?.exercises || {};
  const authoredKinds = Array.isArray(lessonOverride?.exerciseKinds)
    ? lessonOverride.exerciseKinds.filter((item) => typeof item === 'string' && item.trim())
    : [];
  const exerciseKinds = authoredKinds.length ? authoredKinds : blueprint.exerciseKinds;
  return exerciseKinds.map((type, index) => {
    const ordinal = stableOrdinal(index + 1);
    const id = `${language}-${topic.topicId}-${kind}-exercise-${ordinal}`;
    const override = source[id] || source[ordinal] || {};
    return {
      id,
      type: override.type || type,
      promptKey: `course.v3.${language}.${topic.topicId}.lesson.${kind}.exercise.${ordinal}`,
      prompt: override.prompt || topic.canDo[index % topic.canDo.length],
      assessmentRef: id,
      ...materializedExerciseFields(override),
      assessment: {
        answerKey: `course.v3.${language}.${topic.topicId}.lesson.${kind}.answer.${ordinal}`,
        rubricKey: kind === 'production'
          ? `course.v3.assessment.${level}.production`
          : `course.v3.assessment.${level}.${type}`,
        modelResponseKey: `course.v3.${language}.${topic.topicId}.lesson.${kind}.model.${ordinal}`,
        misconceptionFeedbackKey: `course.v3.${language}.${topic.topicId}.lesson.${kind}.feedback.${ordinal}`,
        ...(override.assessment || {}),
      },
    };
  });
}

function buildLessons(language, level, topic, profile, chapterAssets, chapterOverride) {
  const source = chapterOverride?.lessons || {};
  const taskProfile = courseV3TaskProfile(level);
  const outcomeId = `${language}-${topic.topicId}-outcome`;
  const missionId = `${language}-${topic.topicId}-voice-mission`;
  const chapterSuccessCriteria = compactUnique([
    topic.canDo?.[0],
    language === 'es'
      ? `Alcanza el propósito comunicativo: ${topic.scenario?.[2] || topic.title}.`
      : `Achieve the communicative goal: ${topic.scenario?.[2] || topic.title}.`,
    language === 'es'
      ? `Responde a la dificultad y confirma un siguiente paso adecuado para ${level}.`
      : `Respond to the complication and confirm a next step appropriate for ${level}.`,
  ], 4);
  return COURSE_V3_LESSON_KINDS.map((kind, index) => {
    const id = `${language}-${topic.topicId}-${kind}`;
    const blueprint = COURSE_V3_LESSON_BLUEPRINTS[kind];
    const override = source[id] || source[kind] || {};
    const combinedSkills = compactUnique([...blueprint.skills, ...topic.skillTargets], 8);
    const defaultInstruction = {
      discover: chapterOverride.grammarInstruction,
      vocabulary_form: chapterOverride.grammarInstruction,
      reading: chapterOverride.cultureInstruction,
      listening: chapterOverride.pronunciationInstruction,
      production: chapterOverride.productionTask?.interactionPrompt,
      mastery: topic.canDo?.[0],
    }[kind];
    const successCriteria = compactUnique(
      override.successCriteria || chapterSuccessCriteria,
      4,
    );
    const exercises = buildLessonExercises(language, level, topic, kind, blueprint, override);
    const lesson = {
      schema: 'LessonV3',
      id,
      contentId: id,
      contentVersion: COURSE_V3_CONTENT_VERSION,
      language,
      level,
      chapterId: topic.topicId,
      topicId: topic.topicId,
      order: index + 1,
      kind,
      title: override.title || LESSON_TITLES[kind],
      titleKey: blueprint.titleKey,
      description: override.description || `${topic.title}: ${LESSON_TITLES[kind]}`,
      descriptionKey: `course.v3.${language}.${topic.topicId}.lesson.${kind}.description`,
      estimatedMinutes: Number(override.estimatedMinutes) || blueprint.estimatedMinutes,
      ...(override.contentRevision ? { contentRevision: override.contentRevision } : {}),
      ...(override.scaffold ? { scaffold: structuredClone(override.scaffold) } : {}),
      skills: combinedSkills,
      canDo: [...topic.canDo],
      outcomeId,
      missionId,
      successCriteria,
      learningSequence: ['teach', 'notice', 'practise', 'transfer', 'retrieve'],
      taskProfileId: taskProfile?.id || '',
      taskProfile: taskProfile ? { ...taskProfile } : null,
      instruction: String(override.instruction || override.instructions || defaultInstruction || '').trim(),
      grammarInstruction: String(chapterOverride.grammarInstruction || '').trim(),
      pronunciationInstruction: String(chapterOverride.pronunciationInstruction || '').trim(),
      cultureInstruction: String(chapterOverride.cultureInstruction || '').trim(),
      assetRefs: lessonAssetRefs(
        kind,
        chapterAssets.vocabulary,
        chapterAssets.readings,
        chapterAssets.listenings,
        chapterAssets.productionTask,
        chapterAssets.masteryCheck,
      ),
      returnRoute: `#learn?level=${level}&chapter=${topic.topicId}`,
      review: mergeReview(override.review),
      register: preferredRegister(profile, override),
      provenance: authoredProvenance(override),
      exercises,
      assessment: {
        completionRubricKey: `course.v3.assessment.${level}.${kind}.completion`,
        masteryEvidence: kind === 'mastery'
          ? ['reading', 'listening', 'speaking', 'writing']
          : combinedSkills,
        excludedEvidence: kind === 'production'
          ? [...profile.pronunciationScoring.excludedEvidence]
          : [],
      },
    };
    if (kind === 'production' && level === 'A0') {
      lesson.productionAdaptation = ['script_recognition', 'copying', 'labeling', 'short_form_production'];
    }
    return lesson;
  });
}

function buildChapter(language, level, topic, profile, packOverride) {
  const chapterOverride = packOverride?.chapters?.[topic.topicId] || {};
  const localizedTopic = materializedTopic(topic, chapterOverride);
  const vocabulary = buildVocabulary(
    language,
    level,
    localizedTopic,
    profile,
    chapterOverride,
  );
  const readings = buildReadings(
    language,
    level,
    localizedTopic,
    profile,
    chapterOverride,
  );
  const listenings = buildListenings(
    language,
    level,
    localizedTopic,
    profile,
    chapterOverride,
  );
  const vocabularyRefs = vocabulary.map((item) => item.id);
  readings.forEach((asset) => {
    asset.vocabularyRefs = [...vocabularyRefs];
  });
  listenings.forEach((asset) => {
    asset.vocabularyRefs = [...vocabularyRefs];
  });
  const productionOverride = chapterOverride.productionTask || {};
  const productionTask = {
    id: `${language}-${topic.topicId}-production-task`,
    contentVersion: COURSE_V3_CONTENT_VERSION,
    register: preferredRegister(profile, productionOverride),
    provenance: authoredProvenance(productionOverride),
    speakingPromptKey: `course.v3.${language}.${topic.topicId}.production.speaking`,
    writingPromptKey: `course.v3.${language}.${topic.topicId}.production.writing`,
    interactionPromptKey: `course.v3.${language}.${topic.topicId}.production.interaction`,
    ...(typeof productionOverride.speakingPrompt === 'string'
      && productionOverride.speakingPrompt.trim()
      ? { speakingPrompt: productionOverride.speakingPrompt.trim() }
      : {}),
    ...(typeof productionOverride.writingPrompt === 'string'
      && productionOverride.writingPrompt.trim()
      ? { writingPrompt: productionOverride.writingPrompt.trim() }
      : {}),
    ...(typeof productionOverride.interactionPrompt === 'string'
      && productionOverride.interactionPrompt.trim()
      ? { interactionPrompt: productionOverride.interactionPrompt.trim() }
      : {}),
    assessment: {
      rubricKey: `course.v3.assessment.${level}.production`,
      modelResponseKey: `course.v3.${language}.${topic.topicId}.production.model`,
      ...(productionOverride.assessment || {}),
    },
  };
  const masteryOverride = chapterOverride.masteryCheck || {};
  const masteryCheck = {
    id: `${language}-${topic.topicId}-mastery-check`,
    contentVersion: COURSE_V3_CONTENT_VERSION,
    register: preferredRegister(profile, masteryOverride),
    provenance: authoredProvenance(masteryOverride),
    threshold: topic.masteryCriteria?.masteryCheckScore || 0.8,
    requiredModalities: ['reading', 'listening', 'speaking', 'writing'],
    assessment: {
      rubricKey: `course.v3.assessment.${level}.mastery`,
      privateNotes: 'Server-only mastery composition and accepted evidence.',
      ...(masteryOverride.assessment || {}),
    },
  };
  const stimulusAudio = (Array.isArray(chapterOverride?.stimulusAudio)
    ? chapterOverride.stimulusAudio
    : []
  ).map((asset) => {
    const id = String(asset?.id || '');
    const audioText = String(asset?.audioText || '').trim();
    if (!id || !audioText) return null;
    const dialogue = structuredDialogueFromTranscript(audioText, { language });
    const transcriptHash = createHash('sha256').update(`stimulus:${id}:${audioText}`, 'utf8').digest('hex');
    return {
      schema: 'CourseAudioAssetV3',
      id,
      language,
      level,
      chapterId: topic.topicId,
      kind: 'stimulus',
      contentVersion: COURSE_V3_CONTENT_VERSION,
      audioText,
      ...(dialogue.turns.length ? {
        mode: dialogue.mode,
        speakers: dialogue.speakers,
        turns: dialogue.turns,
        voicePolicy: {
          language,
          mode: dialogue.mode,
          selection: 'configured_course_voice_profiles',
          voiceProfileKeys: [`course_${language}_a`],
        },
      } : {}),
      audioProduction: buildCourseAudioPlan({
        id,
        language,
        dialogue,
        transcriptHash,
      }),
      transcriptAlignment: {
        schema: 'TranscriptPreparationV3',
        status: 'script_parsed',
        contentVersion: COURSE_V3_CONTENT_VERSION,
        checkedBy: 'HablaYa automated dialogue parser; generated audio not yet verified',
        transcriptHash,
        audioTextHash: transcriptHash,
        chunkCount: planCourseAudioChunks(dialogue).chunks.length,
      },
      audioReview: asset.audioReview && typeof asset.audioReview === 'object'
        ? { ...asset.audioReview }
        : {},
      provenance: authoredProvenance(asset),
    };
  }).filter(Boolean);
  const chapterAssets = { vocabulary, readings, listenings, productionTask, masteryCheck };
  const lessons = buildLessons(
    language,
    level,
    localizedTopic,
    profile,
    chapterAssets,
    chapterOverride,
  );
  const outcomeId = `${language}-${topic.topicId}-outcome`;
  const missionId = `${language}-${topic.topicId}-voice-mission`;
  const successCriteria = compactUnique(
    lessons.find((lesson) => lesson.kind === 'production')?.successCriteria
      || lessons[0]?.successCriteria
      || topic.canDo,
    4,
  );
  const voiceScenario = localizedTopic.scenarioVariants.find((item) => (
    item.id === `${topic.topicId}:everyday-transfer`
  )) || localizedTopic.scenarioVariants[0];
  const communicativeGoal = voiceScenario?.scenario?.[2] || localizedTopic.scenario[2];
  return {
    schema: 'ChapterV3',
    id: topic.topicId,
    chapterId: topic.topicId,
    topicId: topic.topicId,
    language,
    level,
    contentVersion: COURSE_V3_CONTENT_VERSION,
    register: preferredRegister(profile, chapterOverride),
    ...(chapterOverride.contentRevision ? { contentRevision: chapterOverride.contentRevision } : {}),
    ...(chapterOverride.registerPolicy && typeof chapterOverride.registerPolicy === 'object'
      ? {
        registerPolicy: {
          default: String(chapterOverride.registerPolicy.default || '').trim(),
          contrasts: compactUnique(chapterOverride.registerPolicy.contrasts || [], 12),
          rationale: String(chapterOverride.registerPolicy.rationale || '').trim(),
        },
      }
      : {}),
    order: topic.order,
    globalOrder: topic.globalOrder,
    title: localizedTopic.title,
    scenario: [...localizedTopic.scenario],
    scenarioDomain: localizedTopic.scenarioDomain,
    scenarioVariants: localizedTopic.scenarioVariants.map((item) => ({
      ...item,
      scenario: [...item.scenario],
    })),
    outcomeId,
    missionId,
    successCriteria,
    voiceMission: {
      id: missionId,
      outcomeId,
      scenarioId: voiceScenario?.id || `${topic.topicId}:core`,
      scenario: [...(voiceScenario?.scenario || localizedTopic.scenario)],
      // Scaffolded preview chapters can lack an authored scenario. Keep that
      // missing goal absent; do not fabricate one or weaken release auditing.
      ...(communicativeGoal === undefined ? {} : { communicativeGoal }),
      successCriteria: [...successCriteria],
      retryPath: `#lesson?lang=${language}&level=${level}&chapterId=${topic.topicId}&lessonId=${language}-${topic.topicId}-production`,
      returnRoute: `#lesson?lang=${language}&level=${level}&chapterId=${topic.topicId}&lessonId=${language}-${topic.topicId}-production`,
    },
    titleKey: `course.v3.${language}.${topic.topicId}.title`,
    canDo: [...localizedTopic.canDo],
    skillTargets: compactUnique([
      ...topic.skillTargets,
      'reading',
      'listening',
      'speaking',
      'writing',
      'vocab',
    ], 12),
    grammarFocus: [...localizedTopic.grammarFocus],
    vocabDomains: [...localizedTopic.vocabDomains],
    pronunciationFocus: [...localizedTopic.pronunciationFocus],
    cultureFocus: [...localizedTopic.cultureFocus],
    grammarInstruction: String(chapterOverride.grammarInstruction || '').trim(),
    pronunciationInstruction: String(chapterOverride.pronunciationInstruction || '').trim(),
    cultureInstruction: String(chapterOverride.cultureInstruction || '').trim(),
    lexicalRecycling: chapterOverride.lexicalRecycling
      && typeof chapterOverride.lexicalRecycling === 'object'
      ? structuredClone(chapterOverride.lexicalRecycling)
      : null,
    languageFocus: courseLanguageFocus(language, level),
    activityBindings: [...topic.activityBindings],
    missionRequirements: { ...topic.missionRequirements },
    masteryCriteria: { ...topic.masteryCriteria },
    prerequisites: [...topic.prerequisites],
    review: mergeReview(chapterOverride.review),
    provenance: {
      owner: 'HablaYa',
      source: 'course-v3-deterministic-catalog',
      license: 'proprietary',
      ...(chapterOverride.provenance || {}),
    },
    vocabulary,
    readings,
    listenings,
    stimulusAudio,
    productionTask,
    masteryCheck,
    lessons,
  };
}

/**
 * Builds one deterministic source pack. Generated source packs are structurally
 * complete but deliberately remain `automated_pass` until editorial overrides
 * provide reviewed target-language material.
 */
export function buildCoursePackV3({
  language = 'en',
  level = 'A0',
  contentSource = COURSE_V3_CONTENT_OVERRIDES,
} = {}) {
  const targetLanguage = cleanCode(language);
  if (!isAllowedLang(targetLanguage)) throw new TypeError(`Unsupported course language: ${targetLanguage || '(empty)'}`);
  const normalizedLevel = String(level || '').trim().toUpperCase();
  if (!HABLAYA_LEVELS.includes(normalizedLevel)) throw new TypeError(`Unsupported course level: ${level || '(empty)'}`);
  const profile = courseLanguageProfile(targetLanguage);
  const packOverride = resolvedPackOverride(targetLanguage, normalizedLevel, contentSource) || {};
  const topics = topicsForLevel(normalizedLevel);
  if (topics.length !== 6) {
    throw new Error(`Course V3 requires exactly six canonical topics for ${normalizedLevel}; found ${topics.length}`);
  }
  const chapters = topics.map((topic) => buildChapter(
    targetLanguage,
    normalizedLevel,
    topic,
    profile,
    packOverride,
  ));
  return {
    schema: COURSE_V3_SCHEMA,
    catalogVersion: COURSE_V3_CATALOG_VERSION,
    curriculumVersion: CURRICULUM_VERSION,
    contentVersion: COURSE_V3_CONTENT_VERSION,
    id: `course-v3-${targetLanguage}-${normalizedLevel.toLowerCase()}`,
    language: targetLanguage,
    level: normalizedLevel,
    alignment: normalizedLevel === 'A0' ? 'CEFR Pre-A1' : `CEFR ${normalizedLevel}`,
    externallyCertified: false,
    audience: '16+',
    profileId: `${targetLanguage}@${profile.version}`,
    defaultDialect: profile.defaultDialect,
    scripts: profile.scripts.map((script) => ({ ...script })),
    languageFocus: courseLanguageFocus(targetLanguage, normalizedLevel),
    review: mergeReview(packOverride.review),
    provenance: {
      owner: 'HablaYa',
      source: 'course-v3-deterministic-catalog',
      license: 'proprietary',
      ...(packOverride.provenance || {}),
    },
    chapters,
  };
}

export function buildCourseCatalogV3(options = {}) {
  return ALLOWED_LANGS.flatMap((language) => HABLAYA_LEVELS.map((level) => (
    buildCoursePackV3({ language, level, contentSource: options.contentSource || COURSE_V3_CONTENT_OVERRIDES })
  )));
}

let catalogCache = null;

export function getCourseCatalogV3() {
  if (!catalogCache) catalogCache = buildCourseCatalogV3();
  return catalogCache;
}

export function getCoursePackV3(language, level, { publicOnly = false } = {}) {
  const targetLanguage = cleanCode(language);
  const normalizedLevel = String(level || '').trim().toUpperCase();
  if (!isAllowedLang(targetLanguage) || !HABLAYA_LEVELS.includes(normalizedLevel)) return null;
  const pack = getCourseCatalogV3().find((item) => (
    item.language === targetLanguage && item.level === normalizedLevel
  )) || null;
  return pack && publicOnly ? publicCoursePackV3(pack) : pack;
}

export function buildLocaleOverlayV3({
  targetLanguage,
  nativeLanguage,
  review,
  materialized = {},
} = {}) {
  const target = cleanCode(targetLanguage);
  const native = cleanCode(nativeLanguage);
  if (!isAllowedLang(target) || !isAllowedLang(native) || target === native) {
    throw new TypeError('LocaleOverlayV3 requires two different supported languages');
  }
  const chapters = HABLAYA_LEVELS.flatMap((level) => topicsForLevel(level).map((topic) => {
    const override = materialized.chapters?.[topic.topicId] || {};
    return {
      chapterId: topic.topicId,
      titleKey: `course.v3.overlay.${target}.${native}.${topic.topicId}.title`,
      instructionKey: `course.v3.overlay.${target}.${native}.${topic.topicId}.instruction`,
      glossaryKey: `course.v3.overlay.${target}.${native}.${topic.topicId}.glossary`,
      ...(typeof override.title === 'string' ? { title: override.title } : {}),
      ...(typeof override.instruction === 'string' ? { instruction: override.instruction } : {}),
      ...(override.glossary && typeof override.glossary === 'object'
        ? { glossary: { ...override.glossary } }
        : {}),
      ...(override.questions && typeof override.questions === 'object'
        ? { questions: { ...override.questions } }
        : {}),
      ...(override.explanations && typeof override.explanations === 'object'
        ? { explanations: { ...override.explanations } }
        : {}),
      review: mergeReview(override.review),
    };
  }));
  return {
    schema: 'LocaleOverlayV3',
    catalogVersion: COURSE_V3_CATALOG_VERSION,
    contentVersion: COURSE_V3_CONTENT_VERSION,
    id: `course-v3-overlay-${target}-${native}`,
    targetLanguage: target,
    nativeLanguage: native,
    review: mergeReview(review),
    chapters,
  };
}

export function buildLocaleOverlaysV3({ contentSource = COURSE_V3_LOCALE_OVERRIDES } = {}) {
  return ALLOWED_LANGS.flatMap((targetLanguage) => ALLOWED_LANGS
    .filter((nativeLanguage) => nativeLanguage !== targetLanguage)
    .map((nativeLanguage) => {
      const materialized = contentSource?.[targetLanguage]?.[nativeLanguage]
        || contentSource?.[`${targetLanguage}:${nativeLanguage}`]
        || {};
      return buildLocaleOverlayV3({
        targetLanguage,
        nativeLanguage,
        materialized,
        review: materialized.review,
      });
    }));
}

function publicHintSteps(value) {
  if (!Array.isArray(value)) return [];
  // The learner-facing ladder is strategic hint + partial cue (max two steps).
  // The authored third step is either the post-attempt model (A0, advanced
  // production) or after-attempt guidance; either way it stays private.
  return value
    .map((hint) => String(hint || '').trim())
    .filter((hint) => hint && !MODEL_HINT_PATTERN.test(hint))
    .slice(0, 2);
}

function stablePublicRank(value) {
  let hash = 2166136261;
  for (const character of String(value || '')) {
    hash ^= character.codePointAt(0);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

function publicPairControls(value) {
  const source = Array.isArray(value) ? value : [];
  const pairs = source.map((pair, index) => {
    const left = Array.isArray(pair)
      ? pair[0]
      : pair?.left ?? pair?.prompt ?? pair?.term;
    const right = Array.isArray(pair)
      ? pair[1]
      : pair?.right ?? pair?.answer ?? pair?.match;
    return {
      id: String(pair?.id || `pair-${index + 1}`).slice(0, 80),
      left: stripPrivateFields(left),
      right: stripPrivateFields(right),
    };
  }).filter((pair) => String(pair.left || '').trim() && String(pair.right || '').trim());
  const authoredRightOrder = [...new Set(pairs.map(({ right }) => right))];
  const pairOptions = [...authoredRightOrder].sort((left, right) => (
    stablePublicRank(JSON.stringify(left)) - stablePublicRank(JSON.stringify(right))
  ));
  if (
    pairOptions.length > 1
    && JSON.stringify(pairOptions) === JSON.stringify(authoredRightOrder)
  ) {
    pairOptions.push(pairOptions.shift());
  }
  return {
    pairs: pairs.map(({ id, left }) => ({ id, left })),
    pairOptions,
  };
}

function publicSequenceItems(value, assessment = null) {
  const source = Array.isArray(value) ? value.map(stripPrivateFields) : [];
  const shuffled = [...source].sort((left, right) => (
    stablePublicRank(JSON.stringify(left)) - stablePublicRank(JSON.stringify(right))
  ));
  let canonical = [];
  try {
    canonical = Array.isArray(assessment?.answer)
      ? assessment.answer
      : JSON.parse(String(assessment?.answer || '[]'));
  } catch {
    canonical = [];
  }
  if (
    shuffled.length > 1
    && Array.isArray(canonical)
    && JSON.stringify(shuffled) === JSON.stringify(canonical)
  ) {
    shuffled.push(shuffled.shift());
  }
  return shuffled;
}

function stripPrivateFields(value) {
  if (Array.isArray(value)) return value.map(stripPrivateFields);
  if (!value || typeof value !== 'object') return value;
  const out = {};
  for (const [key, item] of Object.entries(value)) {
    if (PRIVATE_FIELD_NAMES.has(key)) continue;
    if (PRIVATE_INTERACTION_MAPPING_FIELDS.has(key)) continue;
    if (key === 'pairs' || key === 'matches') {
      const controls = publicPairControls(item);
      out.pairs = controls.pairs;
      out.pairOptions = controls.pairOptions;
      continue;
    }
    if (key === 'sortItems' && Array.isArray(item)) {
      // The group assignment is the answer key; publish chip texts only.
      out.sortItems = item
        .map((entry) => (entry && typeof entry === 'object' ? entry.text : entry))
        .filter((entry) => String(entry || '').trim());
      continue;
    }
    if (key === 'sequence' || key === 'orderItems') {
      const canonicalAssessment = Array.isArray(value.correctOrder)
        ? { answer: value.correctOrder }
        : value.assessment;
      out[key] = publicSequenceItems(item, canonicalAssessment);
      continue;
    }
    if (key === 'hintSteps') {
      out[key] = publicHintSteps(item);
      continue;
    }
    out[key] = stripPrivateFields(item);
  }
  return out;
}

function collectAssessments(value, items, path = []) {
  if (Array.isArray(value)) {
    value.forEach((item, index) => collectAssessments(item, items, [...path, index]));
    return;
  }
  if (!value || typeof value !== 'object') return;
  if (value.assessment && typeof value.assessment === 'object') {
    const id = String(value.id || path.join('.') || `assessment-${items.length + 1}`);
    items[id] = {
      contentId: id,
      path: path.join('.'),
      ...value.assessment,
    };
  }
  for (const [key, item] of Object.entries(value)) {
    if (key !== 'assessment') collectAssessments(item, items, [...path, key]);
  }
}

export function publicReviewedCourseAudioAssetV3(
  asset,
  audioManifest = COURSE_V3_AUDIO_MANIFEST,
) {
  const entry = audioManifest?.assets?.[asset?.id];
  if (!entry || !asset?.id) {
    return null;
  }
  let released;
  try {
    released = publicCourseAudioReleaseEntry({
      assetId: asset.id,
      entry,
      expectedAsset: asset,
    });
  } catch {
    return null;
  }
  return {
    schema: 'CourseAudioAssetPublicV1',
    assetVersion: released.assetVersion,
    url: released.url,
    ...(String(released.alignment?.url || '').trim()
      ? { alignmentUrl: String(released.alignment.url).trim() }
      : {}),
    sha256: released.sha256,
    durationMs: released.durationMs,
    ...(String(released.outputFormat || '').trim()
      ? { outputFormat: String(released.outputFormat).trim() }
      : {}),
  };
}

function attachReviewedAudioAssets(publicPack, sourcePack, audioManifest) {
  if (!publicPack?.chapters || !sourcePack?.chapters) return publicPack;
  publicPack.chapters.forEach((chapter, chapterIndex) => {
    const sourceChapter = sourcePack.chapters[chapterIndex];
    if (!Array.isArray(chapter?.listenings) || !Array.isArray(sourceChapter?.listenings)) return;
    chapter.listenings.forEach((asset, assetIndex) => {
      const reviewedAudio = publicReviewedCourseAudioAssetV3(
        sourceChapter.listenings[assetIndex],
        audioManifest,
      );
      if (reviewedAudio) asset.audio = reviewedAudio;
    });
  });
  return publicPack;
}

export function publicCoursePackV3(pack, {
  audioManifest = COURSE_V3_AUDIO_MANIFEST,
} = {}) {
  if (!pack || pack.schema !== COURSE_V3_SCHEMA) throw new TypeError('Expected a CoursePackV3 source pack');
  return attachReviewedAudioAssets(stripPrivateFields(pack), pack, audioManifest);
}

export function privateAssessmentBundleV3(pack) {
  if (!pack || pack.schema !== COURSE_V3_SCHEMA) throw new TypeError('Expected a CoursePackV3 source pack');
  const items = {};
  collectAssessments(pack, items);
  return {
    schema: 'CourseAssessmentBundleV3',
    catalogVersion: pack.catalogVersion,
    contentVersion: pack.contentVersion,
    id: `${pack.id}-assessments`,
    packId: pack.id,
    language: pack.language,
    level: pack.level,
    items,
  };
}

export function splitCoursePackV3(pack) {
  return {
    publicPack: publicCoursePackV3(pack),
    assessmentBundle: privateAssessmentBundleV3(pack),
  };
}

function resolveText(localize, key, fallback, vars = {}) {
  if (typeof localize !== 'function') return fallback;
  const resolved = localize(key, vars);
  return typeof resolved === 'string' && resolved.trim() && resolved !== key ? resolved : fallback;
}

/**
 * Projects CoursePackV3 onto the existing six-unit plan contract. The default
 * projection is public-safe. Server code may request private assessment
 * metadata with `includePrivate: true`; no provider/model identifier is added.
 */
export function coursePackToPlan(pack, {
  nativeLanguage = 'en',
  hoursPerWeek = 5,
  goals = [],
  localize,
  includePrivate = false,
} = {}) {
  if (!pack || pack.schema !== COURSE_V3_SCHEMA) throw new TypeError('Expected a CoursePackV3 source pack');
  const source = includePrivate ? pack : publicCoursePackV3(pack);
  const safeHours = Math.max(1, Math.min(20, Number(hoursPerWeek) || 5));
  const units = source.chapters.map((chapter) => ({
    id: `${chapter.topicId}-unit`,
    title: chapter.title,
    description: resolveText(
      localize,
      `course.v3.${source.language}.${chapter.topicId}.description`,
      chapter.canDo.join(' '),
      { topic: chapter.title, level: source.level },
    ),
    estimatedHours: Math.round(
      chapter.lessons.reduce((sum, lesson) => sum + lesson.estimatedMinutes, 0) / 60 * 10,
    ) / 10,
    catalogVersion: source.catalogVersion,
    contentVersion: source.contentVersion,
    curriculumVersion: source.curriculumVersion,
    topicId: chapter.topicId,
    topicIds: [chapter.topicId],
    scenario: Array.isArray(chapter.scenario) ? [...chapter.scenario] : [],
    scenarioDomain: chapter.scenarioDomain || '',
    scenarioVariants: structuredClone(chapter.scenarioVariants || []),
    canDo: [...chapter.canDo],
    outcomeId: chapter.outcomeId,
    missionId: chapter.missionId,
    successCriteria: [...(chapter.successCriteria || [])],
    voiceMission: structuredClone(chapter.voiceMission || {}),
    skillTargets: [...chapter.skillTargets],
    grammarFocus: [...chapter.grammarFocus],
    vocabDomains: [...chapter.vocabDomains],
    pronunciationFocus: [...chapter.pronunciationFocus],
    cultureFocus: [...chapter.cultureFocus],
    grammarInstruction: chapter.grammarInstruction || '',
    pronunciationInstruction: chapter.pronunciationInstruction || '',
    cultureInstruction: chapter.cultureInstruction || '',
    register: chapter.register || '',
    registerPolicy: structuredClone(chapter.registerPolicy || {}),
    lexicalRecycling: structuredClone(chapter.lexicalRecycling || {}),
    activityBindings: [...chapter.activityBindings],
    missionRequirements: { ...chapter.missionRequirements },
    masteryCriteria: { ...chapter.masteryCriteria },
    prerequisites: [...chapter.prerequisites],
    lessons: chapter.lessons.map((lesson) => ({
      id: lesson.id,
      contentId: lesson.contentId,
      contentVersion: source.contentVersion,
      catalogVersion: source.catalogVersion,
      ...(lesson.contentRevision ? { contentRevision: lesson.contentRevision } : {}),
      ...(lesson.scaffold ? { scaffold: structuredClone(lesson.scaffold) } : {}),
      title: resolveText(localize, lesson.titleKey, lesson.title, {
        topic: chapter.title,
        level: source.level,
      }),
      type: LEGACY_LESSON_TYPES[lesson.kind],
      lessonKind: lesson.kind,
      estimatedMinutes: lesson.estimatedMinutes,
      description: lesson.description,
      seedPrompt: chapter.canDo[0],
      curriculumVersion: source.curriculumVersion,
      topicId: chapter.topicId,
      chapterId: chapter.topicId,
      canDo: [...chapter.canDo],
      outcomeId: lesson.outcomeId || chapter.outcomeId,
      missionId: lesson.missionId || chapter.missionId,
      successCriteria: [...(lesson.successCriteria || chapter.successCriteria || [])],
      learningSequence: [...(lesson.learningSequence || [])],
      taskProfileId: lesson.taskProfileId || '',
      taskProfile: structuredClone(lesson.taskProfile || {}),
      instruction: lesson.instruction || '',
      skillTargets: [...lesson.skills],
      grammarFocus: [...chapter.grammarFocus],
      vocabDomains: [...chapter.vocabDomains],
      pronunciationFocus: [...chapter.pronunciationFocus],
      cultureFocus: [...chapter.cultureFocus],
      grammarInstruction: lesson.grammarInstruction || chapter.grammarInstruction || '',
      pronunciationInstruction: lesson.pronunciationInstruction || chapter.pronunciationInstruction || '',
      cultureInstruction: lesson.cultureInstruction || chapter.cultureInstruction || '',
      register: lesson.register || chapter.register || '',
      assetRefs: [...(lesson.assetRefs || [])],
      activityBindings: [...chapter.activityBindings],
      missionRequirements: { ...chapter.missionRequirements },
      masteryCriteria: { ...chapter.masteryCriteria },
      prerequisites: [...chapter.prerequisites],
      returnRoute: lesson.returnRoute,
      curriculum: {
        curriculumVersion: source.curriculumVersion,
        catalogVersion: source.catalogVersion,
        contentVersion: source.contentVersion,
        topicId: chapter.topicId,
        topicTitle: chapter.title,
        scenario: Array.isArray(chapter.scenario) ? [...chapter.scenario] : [],
        scenarioDomain: chapter.scenarioDomain || '',
        scenarioVariants: structuredClone(chapter.scenarioVariants || []),
        level: source.level,
        canDo: [...chapter.canDo],
        outcomeId: lesson.outcomeId || chapter.outcomeId,
        missionId: lesson.missionId || chapter.missionId,
        successCriteria: [...(lesson.successCriteria || chapter.successCriteria || [])],
        voiceMission: structuredClone(chapter.voiceMission || {}),
        learningSequence: [...(lesson.learningSequence || [])],
        skillTargets: [...lesson.skills],
        grammarFocus: [...chapter.grammarFocus],
        vocabDomains: [...chapter.vocabDomains],
        pronunciationFocus: [...chapter.pronunciationFocus],
        cultureFocus: [...chapter.cultureFocus],
        grammarInstruction: lesson.grammarInstruction || chapter.grammarInstruction || '',
        pronunciationInstruction: lesson.pronunciationInstruction || chapter.pronunciationInstruction || '',
        cultureInstruction: lesson.cultureInstruction || chapter.cultureInstruction || '',
        register: lesson.register || chapter.register || '',
        registerPolicy: structuredClone(chapter.registerPolicy || {}),
        lexicalRecycling: structuredClone(chapter.lexicalRecycling || {}),
        activityBindings: [...chapter.activityBindings],
        missionRequirements: { ...chapter.missionRequirements },
        masteryCriteria: { ...chapter.masteryCriteria },
        prerequisites: [...chapter.prerequisites],
      },
      exercises: lesson.exercises.map((exercise) => ({
        id: exercise.id,
        type: exercise.type,
        prompt: resolveText(localize, exercise.promptKey, exercise.prompt, {
          topic: chapter.title,
          level: source.level,
        }),
        promptKey: exercise.promptKey,
        assessmentRef: exercise.assessmentRef,
        ...materializedExerciseFields(exercise),
        ...(includePrivate && exercise.assessment
          ? {
            assessment: { ...exercise.assessment },
            answer: exercise.assessment.answer || null,
          }
          : {}),
      })),
    })),
  }));
  return {
    title: `${courseLanguageProfile(source.language).englishName} ${source.level} course`,
    summary: units.map((unit) => unit.title).join(' · '),
    targetLanguage: source.language,
    nativeLanguage: isAllowedLang(cleanCode(nativeLanguage)) ? cleanCode(nativeLanguage) : 'en',
    level: source.level,
    hoursPerWeek: safeHours,
    goals: compactUnique(goals, 8),
    source: 'course_catalog',
    catalogVersion: source.catalogVersion,
    contentVersion: source.contentVersion,
    curriculumVersion: source.curriculumVersion,
    packId: source.id,
    curriculum: {
      version: source.curriculumVersion,
      catalogVersion: source.catalogVersion,
      contentVersion: source.contentVersion,
      topics: source.chapters.map((chapter) => ({
        topicId: chapter.topicId,
        level: chapter.level,
        order: chapter.order,
        title: chapter.title,
        canDo: [...chapter.canDo],
        outcomeId: chapter.outcomeId,
        missionId: chapter.missionId,
        successCriteria: [...(chapter.successCriteria || [])],
        voiceMission: structuredClone(chapter.voiceMission || {}),
        skillTargets: [...chapter.skillTargets],
        grammarFocus: [...chapter.grammarFocus],
        vocabDomains: [...chapter.vocabDomains],
        pronunciationFocus: [...chapter.pronunciationFocus],
        cultureFocus: [...chapter.cultureFocus],
        grammarInstruction: chapter.grammarInstruction || '',
        pronunciationInstruction: chapter.pronunciationInstruction || '',
        cultureInstruction: chapter.cultureInstruction || '',
        register: chapter.register || '',
        registerPolicy: structuredClone(chapter.registerPolicy || {}),
        lexicalRecycling: structuredClone(chapter.lexicalRecycling || {}),
        activityBindings: [...chapter.activityBindings],
        missionRequirements: { ...chapter.missionRequirements },
        masteryCriteria: { ...chapter.masteryCriteria },
        prerequisites: [...chapter.prerequisites],
      })),
    },
    units,
  };
}
