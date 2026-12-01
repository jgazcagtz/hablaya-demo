// Node runtime — lesson progress tracking.
// Reads/writes /users/{uid}/lessonProgress/{lessonId} and computes
// the real "completion %" for the plan view + Home today's lesson card.

import { requireUser, corsHeaders, jsonResponse, handleError } from '../lib/auth-node.js';
import { logWarn } from '../lib/logger.js';
import { db } from '../lib/firebase-admin.js';
import { FieldValue } from 'firebase-admin/firestore';
import { readBody } from '../lib/http.js';
import { recordCorrectness } from '../lib/correctness.js';
import { ensureLanguageTrack, trackCollectionPath, trackSubdocPath } from '../lib/languageTracks.js';
import { awardProgressEvent, resolveTzOffset } from '../lib/progress-events.js';
import { planJSON } from '../lib/providers.js';
import { DEFAULT_LEVEL } from '../lib/levels.js';
import { attachCurriculumToPlan, normalizeCurriculumContext } from '../lib/curriculum.js';
import { buildCourseState } from '../lib/course-state.js';
import { readPlanForTrack } from '../lib/learner-state.js';
import {
  findCourseLessonV3,
  mapLegacyLessonProgress,
  progressAliasesForLesson,
  projectCoursePlanV3,
} from '../lib/course-v3-plan.js';
import {
  getCoursePackV3,
  publicReviewedCourseAudioAssetV3,
} from '../lib/course-v3.js';
import { courseV3AccessPolicy } from '../lib/course-v3-access.js';
import { applyA0ScaffoldingToPlan, a0RevisionReviewRequired } from '../lib/a0-scaffold.js';
import {
  courseV3RuntimePairAvailable,
  courseV3RuntimeReleaseEligible,
} from '../lib/course-v3-runtime.js';
import {
  activityAttemptRef,
  assertOpenActivityAttempt,
  createActivityAttempt,
  publicActivityItem,
} from '../lib/activity-attempts.js';
import { recordActivitySummary } from '../lib/activity-summary.js';
import { buildActivityCompletionResult } from '../lib/activity-result.js';

// Threshold above which a lesson score counts as "got it". Anything from
// 0–0.69 falls into the "didn't quite land" bucket so recalibration sees a
// negative signal instead of treating every completion as a 100%.
const LESSON_CORRECT_THRESHOLD = 0.7;

function coursePlanAvailable(plan = {}, resolvedTrack = {}) {
  const targetLanguage = String(
    plan.targetLanguage || resolvedTrack.targetLanguage || '',
  ).trim().toLowerCase();
  const nativeLanguage = String(
    plan.nativeLanguage || resolvedTrack.nativeLanguage || '',
  ).trim().toLowerCase();
  if (!targetLanguage || !nativeLanguage || targetLanguage === nativeLanguage) return false;
  const level = plan.level || resolvedTrack.level || DEFAULT_LEVEL;
  const pack = getCoursePackV3(targetLanguage, level);
  return Boolean(pack) && courseV3RuntimePairAvailable(
    courseV3AccessPolicy(),
    targetLanguage,
    nativeLanguage,
  );
}

function lessonModality(lesson = {}) {
  const kind = String(lesson.lessonKind || lesson.kind || '').toLowerCase();
  if (kind === 'reading') return 'reading';
  if (kind === 'listening') return 'listening';
  if (kind === 'production') return 'mixed_production';
  if (kind === 'vocabulary_form') return 'mixed_retrieval';
  if (kind === 'mastery') return 'mixed_assessment';
  if (kind === 'discover') return 'mixed_reception';
  const type = String(lesson.type || '').toLowerCase();
  if (type === 'pronunciation' || type === 'roleplay' || type === 'conversation') return 'speaking';
  if (type === 'vocab' || type === 'grammar') return 'text';
  return 'mixed';
}

function mergeLegacyExerciseContent(projected, legacyPlan) {
  if (!projected || Number(legacyPlan?.catalogVersion) === 3) return projected;
  return {
    ...projected,
    units: projected.units.map((unit, unitIndex) => ({
      ...unit,
      lessons: unit.lessons.map((lesson, lessonIndex) => {
        const legacy = legacyPlan?.units?.[unitIndex]?.lessons?.[lessonIndex];
        if (!legacy || !Array.isArray(legacy.exercises) || !legacy.exercises.length) return lesson;
        return {
          ...lesson,
          type: legacy.type || lesson.type,
          exercises: legacy.exercises,
          legacyContent: true,
          legacyContentVersion: Number(legacyPlan?.schemaVersion) || 1,
        };
      }),
    })),
  };
}

function authoritativeCoursePlan(plan, resolvedTrack = {}) {
  if (!plan) return null;
  const targetLanguage = String(plan.targetLanguage || resolvedTrack.targetLanguage || 'en').toLowerCase();
  const nativeLanguage = String(plan.nativeLanguage || resolvedTrack.nativeLanguage || 'es').toLowerCase();
  const level = plan.level || resolvedTrack.level || DEFAULT_LEVEL;
  const normalizedLegacy = {
    ...plan,
    targetLanguage,
    nativeLanguage,
    level,
  };
  const courseAccess = courseV3AccessPolicy();
  if (!coursePlanAvailable(normalizedLegacy, resolvedTrack)) {
    // Production-off must not silently replace a stored legacy plan with the
    // draft V3 topology. Stored V3 plans are returned only so the request
    // boundary below can reject them; legacy plans retain their own lessons
    // with the existing curriculum metadata adapter.
    return Number(normalizedLegacy.catalogVersion) === 3
      ? normalizedLegacy
      : applyA0ScaffoldingToPlan(attachCurriculumToPlan(normalizedLegacy, { level }));
  }
  const projected = projectCoursePlanV3({
    existingPlan: normalizedLegacy,
    targetLanguage,
    nativeLanguage,
    level,
    hoursPerWeek: plan.hoursPerWeek,
    goals: plan.goals,
    includePrivate: true,
    metadata: {
      ...(plan.review ? { review: plan.review } : {}),
      releaseEligible: courseV3RuntimeReleaseEligible(
        courseAccess,
        targetLanguage,
        nativeLanguage,
      ),
      releaseTier: courseAccess.mode === 'release'
        ? courseAccess.releaseTier || 'published'
        : null,
      ...(plan.preferencesSnapshot ? { preferencesSnapshot: plan.preferencesSnapshot } : {}),
      ...(plan.placementBridge ? { placementBridge: plan.placementBridge } : {}),
    },
  });
  return mergeLegacyExerciseContent(projected, normalizedLegacy);
}

async function readAuthoritativeCoursePlan({
  uid,
  language,
  resolvedTrack,
  allowUnscopedLegacy,
}) {
  const read = await readPlanForTrack({
    uid,
    language,
    level: resolvedTrack.level,
    profile: resolvedTrack.profile,
    allowUnscopedLegacy,
  });
  return {
    ...read,
    sourcePlan: read.plan,
    plan: authoritativeCoursePlan(read.plan, resolvedTrack),
  };
}

function courseV3RequestUnavailable(input, sourcePlan) {
  // A persisted catalogVersion=3 plan is unambiguously Course V3. contentId
  // is also a V3 mutation contract; legacy lesson clients submit lessonId.
  // Keeping both checks here preserves existing stored legacy plans while
  // denying direct draft-content calls before any attempt/progress/XP write.
  const courseRequest = Number(sourcePlan?.catalogVersion) === 3
    || Boolean(String(input?.contentId || '').trim());
  if (!courseRequest) return false;
  // A direct POST is checked again after the authenticated language track and
  // stored plan have been resolved. Do not reject a valid preview merely
  // because the initial body omits its native language or level.
  if (!sourcePlan && courseV3AccessPolicy().enabled) return false;
  const scope = {
    targetLanguage: input?.targetLanguage || input?.language || sourcePlan?.targetLanguage,
    nativeLanguage: input?.nativeLanguage || sourcePlan?.nativeLanguage,
    level: input?.level || sourcePlan?.level,
  };
  return !coursePlanAvailable(scope, scope);
}

function courseV3UnavailableResponse(req, res) {
  return jsonResponse(res, 404, { error: 'course_v3_unavailable' }, corsHeaders(req));
}

function courseV3MutationCreditBlocked(input, sourcePlan, projectedPlan) {
  const courseRequest = Number(sourcePlan?.catalogVersion) === 3
    || Boolean(String(input?.contentId || '').trim());
  if (!courseRequest) return false;
  if (input?.preview === true || String(input?.preview || '').toLowerCase() === 'true') return true;
  return projectedPlan?.releaseEligible !== true;
}

function courseV3PreviewNoCreditResponse(req, res) {
  return jsonResponse(res, 409, {
    error: 'course_v3_preview_no_credit',
    releaseEligible: false,
  }, corsHeaders(req));
}

function flattenLessons(plan) {
  const enriched = Number(plan?.catalogVersion) === 3
    ? plan
    : attachCurriculumToPlan(plan || {}, { level: plan?.level || DEFAULT_LEVEL });
  const list = [];
  (enriched?.units || []).forEach((unit, ui) => {
    (unit.lessons || []).forEach((lesson, li) => {
      list.push({
        id: lesson.id || `u${ui}l${li}`,
        unitIndex: ui,
        lessonIndex: li,
        unitTitle: unit.title || `Unit ${ui + 1}`,
        title: lesson.title || `Lesson ${li + 1}`,
        type: lesson.type || 'conversation',
        lessonKind: lesson.lessonKind || lesson.kind || null,
        contentId: lesson.contentId || lesson.id || null,
        contentVersion: lesson.contentVersion || enriched.contentVersion || null,
        contentRevision: lesson.contentRevision || null,
        scaffold: lesson.scaffold || null,
        catalogVersion: lesson.catalogVersion || enriched.catalogVersion || null,
        modality: lessonModality(lesson),
        topicId: lesson.topicId || lesson.curriculum?.topicId || null,
        canDo: lesson.canDo || lesson.curriculum?.canDo || [],
        skillTargets: lesson.skillTargets || lesson.curriculum?.skillTargets || [],
        vocabDomains: lesson.vocabDomains || lesson.curriculum?.vocabDomains || [],
        curriculum: lesson.curriculum || null,
      });
    });
  });
  return list;
}

function normalizeAnswer(value) {
  return String(value || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[¿¡!?.,;:"'()[\]{}]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function similarity(a, b) {
  const left = normalizeAnswer(a);
  const right = normalizeAnswer(b);
  if (!left || !right) return 0;
  if (left === right) return 1;
  const m = left.length;
  const n = right.length;
  const row = new Array(n + 1);
  for (let j = 0; j <= n; j++) row[j] = j;
  for (let i = 1; i <= m; i++) {
    let prev = row[0];
    row[0] = i;
    for (let j = 1; j <= n; j++) {
      const tmp = row[j];
      const cost = left[i - 1] === right[j - 1] ? 0 : 1;
      row[j] = Math.min(row[j] + 1, row[j - 1] + 1, prev + cost);
      prev = tmp;
    }
  }
  const distance = row[n];
  return Math.max(0, 1 - distance / Math.max(m, n));
}

const AUDIO_EXERCISE_TYPES = new Set([
  'listen', 'dictation', 'shadow', 'listen_then_choose', 'listen_then_tap',
]);

function normalizedAudioStimulus(value) {
  return String(value || '')
    .normalize('NFKC')
    .replace(/\s+/g, ' ')
    .trim()
    .toLocaleLowerCase();
}

function lessonWithPrivateAudio(plan = {}, lesson = {}) {
  if (Number(plan?.catalogVersion) !== 3) return lesson;
  const pack = getCoursePackV3(plan.targetLanguage, plan.level);
  const chapter = pack?.chapters?.find((item) => item.topicId === lesson.topicId);
  const listeningAssets = Array.isArray(chapter?.listenings) ? chapter.listenings : [];
  const stimulusAssets = Array.isArray(chapter?.stimulusAudio) ? chapter.stimulusAudio : [];
  const audioById = new Map([...listeningAssets, ...stimulusAssets].map((asset) => {
    const id = String(asset?.id || '');
    const text = String(asset?.audioText || asset?.transcript || '').trim();
    return [id, {
      text,
      reviewed: publicReviewedCourseAudioAssetV3(asset),
    }];
  }).filter(([id, audio]) => id && audio.text));
  const defaultListeningId = listeningAssets[0]?.id || '';
  const lessonKind = String(lesson.lessonKind || lesson.kind || '').toLowerCase();
  return {
    ...lesson,
    exercises: (Array.isArray(lesson.exercises) ? lesson.exercises : []).slice(0, 12).map((exercise) => {
      const type = String(exercise?.type || '').trim().toLowerCase();
      const requestedAssetRef = String(exercise?.assetRef || '').trim();
      const audioRequired = exercise?.audioRequired === true
        || AUDIO_EXERCISE_TYPES.has(type)
        || audioById.has(requestedAssetRef)
        || (lessonKind === 'listening' && ['listening', 'mediation'].includes(String(exercise?.skill || '')));
      if (!audioRequired) return exercise;
      const exerciseStimulus = String(exercise?.audioText || '').trim();
      // A pre-generated file may only back an exercise whose audioText is the
      // text that was actually generated. Unknown or dangling refs fall back
      // to the live practice-audio renderer instead of borrowing chapter audio.
      const referenced = audioById.get(requestedAssetRef) || null;
      const stimulusMatchesReferenced = Boolean(referenced)
        && (
          !exerciseStimulus
          || normalizedAudioStimulus(exerciseStimulus)
            === normalizedAudioStimulus(referenced.text)
        );
      const audio = stimulusMatchesReferenced ? referenced : null;
      const assetRef = stimulusMatchesReferenced
        ? requestedAssetRef
        : (!requestedAssetRef && !exerciseStimulus && defaultListeningId
          ? defaultListeningId
          : '');
      const audioText = String(
        exerciseStimulus
        || audio?.text
        || '',
      ).trim();
      return {
        ...exercise,
        assetRef,
        audioRequired: true,
        audioText,
        ...(assetRef ? {} : { audioRefUnresolved: true }),
        ...(audio?.reviewed?.url ? {
          audioUrl: audio.reviewed.url,
          audioAssetVersion: audio.reviewed.assetVersion,
          audioSha256: audio.reviewed.sha256,
        } : {}),
      };
    }),
  };
}

function findLesson(plan, lessonId) {
  const enriched = Number(plan?.catalogVersion) === 3
    ? plan
    : attachCurriculumToPlan(plan || {}, { level: plan?.level || DEFAULT_LEVEL });
  if (Number(enriched?.catalogVersion) === 3) {
    const found = findCourseLessonV3(enriched, lessonId);
    if (!found) return null;
    const lesson = lessonWithPrivateAudio(enriched, found);
    return {
      ...lesson,
      contentId: lesson.contentId || lesson.id,
      contentVersion: lesson.contentVersion || enriched.contentVersion || null,
      catalogVersion: lesson.catalogVersion || enriched.catalogVersion || null,
      chapterId: lesson.chapterId || lesson.topicId || null,
      lessonKind: lesson.lessonKind || lesson.kind || null,
      modality: lessonModality(lesson),
      description: lesson.description || '',
      exercises: Array.isArray(lesson.exercises) ? lesson.exercises.slice(0, 12) : [],
      topicId: lesson.topicId || lesson.curriculum?.topicId || null,
      canDo: lesson.canDo || lesson.curriculum?.canDo || [],
      skillTargets: lesson.skillTargets || lesson.curriculum?.skillTargets || [],
      grammarFocus: lesson.grammarFocus || lesson.curriculum?.grammarFocus || [],
      vocabDomains: lesson.vocabDomains || lesson.curriculum?.vocabDomains || [],
      activityBindings: lesson.activityBindings || lesson.curriculum?.activityBindings || [],
      missionRequirements: lesson.missionRequirements || lesson.curriculum?.missionRequirements || {},
      masteryCriteria: lesson.masteryCriteria || lesson.curriculum?.masteryCriteria || {},
      prerequisites: lesson.prerequisites || lesson.curriculum?.prerequisites || [],
      curriculum: lesson.curriculum || null,
    };
  }
  let found = null;
  (enriched?.units || []).forEach((unit, ui) => {
    (unit.lessons || []).forEach((lesson, li) => {
      const id = lesson.id || `u${ui}l${li}`;
      if (id === lessonId && !found) {
        found = {
          id,
          unitIndex: ui,
          lessonIndex: li,
          unitTitle: unit.title || `Unit ${ui + 1}`,
          title: lesson.title || `Lesson ${li + 1}`,
          type: lesson.type || 'conversation',
          lessonKind: lesson.lessonKind || lesson.kind || null,
          contentId: lesson.contentId || id,
          contentVersion: lesson.contentVersion || enriched.contentVersion || null,
          contentRevision: lesson.contentRevision || null,
          scaffold: lesson.scaffold || null,
          estimatedMinutes: lesson.estimatedMinutes || null,
          learnerCopy: lesson.learnerCopy || null,
          catalogVersion: lesson.catalogVersion || enriched.catalogVersion || null,
          chapterId: lesson.chapterId || lesson.topicId || null,
          modality: lessonModality(lesson),
          description: lesson.description || lesson.summary || '',
          exercises: Array.isArray(lesson.exercises) ? lesson.exercises.slice(0, 12) : [],
          topicId: lesson.topicId || lesson.curriculum?.topicId || null,
          canDo: lesson.canDo || lesson.curriculum?.canDo || [],
          skillTargets: lesson.skillTargets || lesson.curriculum?.skillTargets || [],
          grammarFocus: lesson.grammarFocus || lesson.curriculum?.grammarFocus || [],
          vocabDomains: lesson.vocabDomains || lesson.curriculum?.vocabDomains || [],
          activityBindings: lesson.activityBindings || lesson.curriculum?.activityBindings || [],
          missionRequirements: lesson.missionRequirements || lesson.curriculum?.missionRequirements || {},
          masteryCriteria: lesson.masteryCriteria || lesson.curriculum?.masteryCriteria || {},
          prerequisites: lesson.prerequisites || lesson.curriculum?.prerequisites || [],
          curriculum: lesson.curriculum || normalizeCurriculumContext(lesson, { fallbackLevel: enriched.level || DEFAULT_LEVEL }),
        };
      }
    });
  });
  return found;
}

function cleanRequestId(value) {
  const id = String(value || '').trim();
  return /^[a-zA-Z0-9._:-]{8,120}$/.test(id) ? id : '';
}

const OPEN_RESPONSE_TYPES = new Set([
  'speak',
  'speaking',
  'audio_recording',
  'roleplay',
  'writing',
  'long_text',
  'open_text',
  'text_or_speech',
  'pronunciation',
  'record',
]);

const VOICE_RESPONSE_TYPES = new Set([
  'speak',
  'speaking',
  'audio_recording',
  'roleplay',
  'text_or_speech',
  'pronunciation',
  'record',
]);

function isProductionLesson(lesson = {}) {
  return ['produce', 'production'].includes(
    String(lesson.lessonKind || lesson.kind || '').trim().toLowerCase(),
  );
}

function productionModalityAlternative({
  lesson = {},
  exercise = {},
  evidence = null,
  modality = '',
  allowed = false,
} = {}) {
  if (!allowed || !isProductionLesson(lesson)) return '';
  const responseType = normalizedResponseType(exercise, lesson);
  const requestedModality = String(modality || '').trim().toLowerCase();
  if (
    requestedModality === 'text'
    && !evidence
    && VOICE_RESPONSE_TYPES.has(responseType)
  ) {
    return 'text_for_voice';
  }
  if (
    requestedModality === 'voice'
    && evidence
    && OPEN_RESPONSE_TYPES.has(responseType)
    && !VOICE_RESPONSE_TYPES.has(responseType)
  ) {
    return 'voice_for_text';
  }
  return '';
}

function normalizedResponseType(exercise = {}, lesson = {}) {
  const raw = String(
    exercise.responseType
    || exercise.type
    || lesson.responseType
    || lesson.type
    || 'text',
  ).trim().toLowerCase().replace(/[\s-]+/g, '_');
  if (['multiple_choice', 'single_choice', 'select'].includes(raw)) return 'choice';
  if (['cloze', 'gap_fill'].includes(raw)) return 'fill_blank';
  if (['matching', 'pair_match'].includes(raw)) return 'match';
  if (['sequence', 'ordering', 'word_bank'].includes(raw)) return 'order';
  if (['audio', 'listening', 'dictation'].includes(raw)) return 'listen';
  if (['audio_recording', 'voice_recording'].includes(raw)) return 'speak';
  return raw || 'text';
}

function safeFeedbackTemplate(exercise = {}) {
  const source = exercise?.feedbackTemplate
    || exercise?.assessment?.feedbackTemplate
    || {};
  return {
    summary: String(source?.summary || '').slice(0, 500),
    strengths: String(source?.strengths || '').slice(0, 500),
    correction: String(source?.correction || '').slice(0, 500),
    nextStep: String(source?.nextStep || '').slice(0, 300),
  };
}

function safeExercisePairs(value) {
  return (Array.isArray(value) ? value : [])
    .map((pair, index) => ({
      id: String(pair?.id || `pair-${index + 1}`).slice(0, 80),
      left: String(pair?.left || pair?.prompt || pair?.term || '').slice(0, 240),
      right: String(pair?.right || pair?.answer || pair?.match || '').slice(0, 240),
    }))
    .filter((pair) => pair.left && pair.right)
    .slice(0, 8);
}

function stableOptionHash(value) {
  let hash = 2166136261;
  for (const char of String(value || '')) {
    hash ^= char.codePointAt(0);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

function shuffledExerciseOptions(exercise = {}, lesson = {}, answer = '') {
  const options = (Array.isArray(exercise?.options) ? exercise.options : [])
    .map((value) => String(value || '').slice(0, 240))
    .filter(Boolean)
    .slice(0, 8);
  if (options.length < 2) return options;
  const seed = `${lesson.contentId || lesson.id}:${lesson.contentVersion || ''}:${exercise.id || ''}`;
  const shuffled = options
    .map((value, index) => ({
      value,
      index,
      rank: stableOptionHash(`${seed}:${value}`),
    }))
    .sort((left, right) => left.rank - right.rank || left.index - right.index)
    .map((item) => item.value);
  if (normalizeAnswer(shuffled[0]) === normalizeAnswer(answer)) {
    shuffled.push(shuffled.shift());
  }
  return shuffled;
}

function privateExerciseAssessment(exercise = {}) {
  const authored = exercise?.assessment && typeof exercise.assessment === 'object'
    && !Array.isArray(exercise.assessment)
    ? exercise.assessment
    : {};
  const acceptedAnswers = [
    ...(Array.isArray(authored.acceptedAnswers) ? authored.acceptedAnswers : []),
    ...(Array.isArray(exercise.acceptedAnswers) ? exercise.acceptedAnswers : []),
  ]
    .map((value) => String(value || '').trim().slice(0, 500))
    .filter(Boolean)
    .filter((value, index, values) => values.indexOf(value) === index)
    .slice(0, 12);
  const rubric = String(authored.rubric || exercise.rubric || '').trim().slice(0, 1600);
  const modelResponse = String(
    authored.modelResponse || exercise.modelResponse || '',
  ).trim().slice(0, 1200);
  if (!acceptedAnswers.length && !rubric && !modelResponse) return null;
  return {
    acceptedAnswers,
    rubric,
    modelResponse,
  };
}

function lessonAttemptItems(lesson) {
  return (Array.isArray(lesson?.exercises) ? lesson.exercises : [])
    .slice(0, 12)
    .map((exercise, index) => {
      const responseType = normalizedResponseType(exercise, lesson);
      const privateAssessment = privateExerciseAssessment(exercise);
      const answer = String(
        Array.isArray(exercise?.answer) ? '' : exercise?.answer || exercise?.correctAnswer || '',
      ).slice(0, 500);
      const pairs = safeExercisePairs(exercise?.pairs || exercise?.matches);
      const orderItems = (
        Array.isArray(exercise?.orderItems)
          ? exercise.orderItems
          : Array.isArray(exercise?.items)
            ? exercise.items
            : Array.isArray(exercise?.sequence)
              ? exercise.sequence
              : []
      ).map((value) => String(value || '').slice(0, 240)).filter(Boolean).slice(0, 10);
      const correctOrder = (
        Array.isArray(exercise?.correctOrder)
          ? exercise.correctOrder
          : Array.isArray(exercise?.answer)
            ? exercise.answer
            : []
      ).map((value) => String(value || '').slice(0, 240)).filter(Boolean).slice(0, 10);
      const acceptedAnswers = (
        Array.isArray(exercise?.acceptedAnswers)
          ? exercise.acceptedAnswers
          : Array.isArray(exercise?.answers)
            ? exercise.answers
            : privateAssessment?.acceptedAnswers || []
      ).map((value) => String(value || '').slice(0, 500)).filter(Boolean).slice(0, 12);
      return {
        id: String(exercise?.id || `${lesson.id}:exercise:${index + 1}`).slice(0, 80),
        type: String(exercise?.type || responseType || lesson?.type || 'short_answer').slice(0, 40),
        prompt: String(
          exercise?.prompt
          || exercise?.instruction
          || lesson?.description
          || lesson?.title
          || '',
        ).slice(0, 500),
        responseType: String(responseType).slice(0, 40),
        sourceText: String(
          exercise?.sourceText
          || exercise?.promptText
          || exercise?.source
          || '',
        ).slice(0, 500),
        blankText: String(
          exercise?.blankText
          || exercise?.clozeText
          || exercise?.sentenceWithBlank
          || '',
        ).slice(0, 500),
        audioText: String(
          exercise?.audioText
          || exercise?.ttsText
          || exercise?.spokenText
          || '',
        ).slice(0, 1200),
        audioRequired: exercise?.audioRequired === true,
        assetRef: String(exercise?.assetRef || exercise?.audioAssetId || '').slice(0, 160),
        options: shuffledExerciseOptions(exercise, lesson, answer),
        optionsPublic: true,
        publicStimulus: responseType !== 'listen',
        pairs,
        bankWords: (Array.isArray(exercise?.bankWords) ? exercise.bankWords : [])
          .map((value) => String(value || '').slice(0, 80)).filter(Boolean).slice(0, 24),
        sortGroups: (Array.isArray(exercise?.sortGroups) ? exercise.sortGroups : [])
          .map((group) => ({
            id: String(group?.id || '').slice(0, 40),
            label: String(group?.label || '').slice(0, 120),
          })).filter((group) => group.id && group.label).slice(0, 6),
        sortItems: (Array.isArray(exercise?.sortItems) ? exercise.sortItems : [])
          .map((item) => ({
            text: String(item?.text || '').slice(0, 240),
            groupId: String(item?.groupId || '').slice(0, 40),
          })).filter((item) => item.text && item.groupId).slice(0, 12),
        orderItems,
        correctOrder,
        acceptedAnswers,
        answer,
        hintSteps: (Array.isArray(exercise?.hintSteps) ? exercise.hintSteps : [])
          .map((value) => String(value || '').slice(0, 300))
          .filter(Boolean)
          .slice(0, 4),
        publicTargetText: String(
          exercise?.publicTargetText
          || exercise?.targetText
          || '',
        ).slice(0, 240),
        nativeTranslation: String(
          exercise?.nativeTranslation
          || exercise?.gloss
          || '',
        ).slice(0, 240),
        nativeInstruction: String(exercise?.nativeInstruction || '').slice(0, 300),
        scaffoldStage: String(exercise?.scaffoldStage || '').slice(0, 30),
        initiallyHideModel: exercise?.initiallyHideModel === true,
        skill: String(exercise?.skill || lesson?.type || 'lesson').slice(0, 40),
        evidenceRole: String(exercise?.evidenceRole || 'lesson_check').slice(0, 40),
        masteryRequired: exercise?.masteryRequired !== false,
        feedbackTemplate: safeFeedbackTemplate(exercise),
        contentId: String(lesson?.contentId || lesson?.id || '').slice(0, 160),
        contentVersion: String(lesson?.contentVersion || '').slice(0, 80),
        modality: lessonModality(lesson),
        ...(privateAssessment ? { assessment: privateAssessment } : {}),
      };
    });
}

function attemptContentCompatible(attempt = {}, lesson = {}) {
  const expectedContentId = String(lesson?.contentId || lesson?.id || '').trim();
  const expectedVersion = String(lesson?.contentVersion || '').trim();
  const storedContentId = String(
    attempt?.metadata?.contentId
    || attempt?.curriculum?.contentId
    || attempt?.items?.[0]?.contentId
    || '',
  ).trim();
  const storedVersion = String(
    attempt?.metadata?.contentVersion
    || attempt?.curriculum?.contentVersion
    || attempt?.items?.[0]?.contentVersion
    || '',
  ).trim();
  const versionCompatible = expectedVersion
    ? storedVersion === expectedVersion
    : true;
  const idCompatible = Number(lesson?.catalogVersion) === 3
    ? Boolean(storedContentId) && expectedContentId === storedContentId
    : (!expectedContentId || !storedContentId || expectedContentId === storedContentId);
  const revisionCompatible = !lesson.contentRevision || attempt.metadata?.contentRevision === lesson.contentRevision;
  return idCompatible && versionCompatible && revisionCompatible;
}

function lessonReferenceIds(lesson = {}, requestedLessonId = '') {
  return [...new Set([
    lesson.id,
    lesson.contentId,
    lesson.requestedLessonId,
    requestedLessonId,
    ...progressAliasesForLesson(lesson),
  ].map((value) => String(value || '').trim()).filter(Boolean))];
}

function assertContentReference(lesson, requested = {}) {
  const requestedContentId = String(requested?.contentId || '').trim();
  const requestedVersion = String(requested?.contentVersion || '').trim();
  const expectedContentId = String(lesson?.contentId || lesson?.id || '').trim();
  const expectedVersion = String(lesson?.contentVersion || '').trim();
  if (requestedContentId && requestedContentId !== expectedContentId) {
    throw Object.assign(new Error('lesson_content_mismatch'), { status: 409 });
  }
  if (requestedVersion && expectedVersion && requestedVersion !== expectedVersion) {
    throw Object.assign(new Error('lesson_content_version_mismatch'), { status: 409 });
  }
}

function lessonCourseContext(
  lesson,
  curriculum,
  level,
  requested = null,
  language = '',
  nativeLanguage = '',
) {
  const topicId = curriculum?.topicId || lesson?.topicId || null;
  const lessonId = lesson?.id || null;
  const contentId = lesson?.contentId || lessonId;
  const contentVersion = lesson?.contentVersion || null;
  const expectedCanDoId = curriculum?.canDoId || (topicId ? `${topicId}:can-do:1` : null);
  const expectedQuestRunId = topicId && lessonId ? `topic-quest:${topicId}:${lessonId}` : null;
  const acceptedQuestRunIds = topicId
    ? lessonReferenceIds(lesson).map((id) => `topic-quest:${topicId}:${id}`)
    : [];
  const request = requested && typeof requested === 'object' && !Array.isArray(requested)
    ? requested
    : {};
  const requestedLessonMatches = !request.lessonId
    || lessonReferenceIds(lesson).includes(String(request.lessonId));
  const requestedContentMatches = !request.contentId || request.contentId === contentId;
  const validQuestContext = expectedQuestRunId
    && request.topicId === topicId
    && requestedLessonMatches
    && requestedContentMatches
    && acceptedQuestRunIds.includes(request.courseRunId)
    && request.source === 'topic_quest'
    && request.questStep === 'learn'
    && (!request.canDoId || request.canDoId === expectedCanDoId);
  return {
    topicId,
    lessonId,
    chapterId: lesson?.chapterId || topicId,
    contentId,
    contentVersion,
    catalogVersion: Number(lesson?.catalogVersion) || null,
    lessonKind: lesson?.lessonKind || null,
    modality: lesson?.modality || lessonModality(lesson),
    targetLanguage: language || null,
    nativeLanguage: nativeLanguage || null,
    canDoId: validQuestContext ? (request.canDoId || expectedCanDoId) : expectedCanDoId,
    courseRunId: validQuestContext ? request.courseRunId : `lesson:${lessonId || 'unknown'}`,
    source: validQuestContext ? 'topic_quest' : 'lesson',
    questStep: validQuestContext ? 'learn' : '',
    level: curriculum?.level || level || null,
    unitIndex: Number.isInteger(lesson?.unitIndex) ? lesson.unitIndex : null,
    lessonIndex: Number.isInteger(lesson?.lessonIndex) ? lesson.lessonIndex : null,
    skillTargets: Array.isArray(curriculum?.skillTargets) ? curriculum.skillTargets : [],
  };
}

function publicLesson(lesson) {
  const items = lessonAttemptItems(lesson);
  return {
    ...lesson,
    exercises: items.map(publicActivityItem),
    exerciseCount: items.length,
  };
}

function assertLessonAttempt(raw, {
  uid,
  language,
  lessonId,
  lesson = null,
  allowSubmitted = false,
}) {
  if (lesson?.contentRevision && raw?.metadata?.contentRevision !== lesson.contentRevision) {
    throw Object.assign(new Error('lesson_content_updated'), { status: 409 });
  }
  const validSourceIds = lessonReferenceIds(lesson || {}, lessonId);
  if (allowSubmitted && raw?.status === 'submitted') {
    if (
      raw.uid === uid
      && raw.language === language
      && raw.type === 'lesson'
      && validSourceIds.includes(String(raw.sourceId || ''))
    ) {
      return raw;
    }
  }
  const attempt = assertOpenActivityAttempt(raw, { uid, language, type: 'lesson', mode: 'guided' });
  if (!validSourceIds.includes(String(attempt.sourceId || ''))) {
    throw Object.assign(new Error('invalid_activity_attempt'), { status: 400 });
  }
  return attempt;
}

function masteryOutcome(evidence = []) {
  const required = evidence.filter((entry) => entry.masteryRequired !== false);
  const authoredMasteryChecks = required
    .filter((entry) => entry.evidenceRole === 'mastery')
    .slice(0, 5);
  if (authoredMasteryChecks.length === 5) {
    const correctCount = authoredMasteryChecks.filter((entry) => entry.correct).length;
    const settledCount = authoredMasteryChecks.filter((entry) => entry.settled).length;
    const score = correctCount / 5;
    const productionChecks = authoredMasteryChecks.filter((entry) => (
      VOICE_RESPONSE_TYPES.has(entry.responseType)
      || ['speaking', 'interaction'].includes(entry.skill)
    ));
    const productionEvidenceValid = productionChecks.length > 0
      && productionChecks.every((entry) => entry.verifiedProductionEvidence === true);
    return {
      kind: 'five_check',
      requiredChecks: 5,
      checkCount: authoredMasteryChecks.length,
      correctCount,
      settledCount,
      score: Number(score.toFixed(3)),
      threshold: 0.8,
      productionEvidenceRequired: true,
      productionEvidenceValid,
      eligible: settledCount === 5 && score >= 0.8 && productionEvidenceValid,
    };
  }
  return {
    kind: 'lesson_checks',
    requiredChecks: required.length,
    checkCount: required.length,
    correctCount: required.filter((entry) => entry.masteryEligible).length,
    score: required.length
      ? Number((required.filter((entry) => entry.masteryEligible).length / required.length).toFixed(3))
      : 0,
    threshold: 1,
    productionEvidenceRequired: false,
    productionEvidenceValid: true,
    eligible: required.length > 0 && required.every((entry) => entry.masteryEligible),
  };
}

function publicAttemptState(attempt = {}, lesson = null) {
  const items = Array.isArray(attempt.items) ? attempt.items : [];
  const answers = attempt.answers && typeof attempt.answers === 'object' ? attempt.answers : {};
  const exerciseProgress = items.map((item) => {
    const state = answers[item.id] || {};
    const attempts = Array.isArray(state.attempts) ? state.attempts : [];
    const settled = state.correct === true
      || state.settledByAlternative === true
      || attempts.length >= 2;
    const masteryEligible = state.masteryEligible === true
      || (
        state.correct === true
        && state.alternativeModalityUsed !== true
      );
    return {
      id: item.id,
      attemptCount: attempts.length,
      complete: settled,
      settled,
      correctness: attempts.length ? state.correct === true : null,
      retryRemaining: state.correct === true ? 0 : Math.max(0, 2 - attempts.length),
      masteryEligible,
      settledWithoutMastery: settled && !masteryEligible,
      alternativeModality: String(state.alternativeModality || ''),
    };
  });
  const attemptedCount = exerciseProgress.filter((item) => item.attemptCount > 0).length;
  const settledCount = exerciseProgress.filter((item) => item.complete).length;
  const completion = completionFromAttempt(attempt);
  const masteryEligible = completion.masteryEligible;
  const failedProgress = !masteryEligible
    ? exerciseProgress.find((item) => item.settledWithoutMastery) || null
    : null;
  const repairExercise = failedProgress
    ? items.find((item) => item.id === failedProgress.id)
    : null;
  const courseContext = attempt.curriculum || attempt.metadata?.courseContext || null;
  return {
    attemptId: attempt.attemptId,
    status: attempt.status || 'open',
    exerciseCount: items.length,
    attemptedCount,
    settledCount,
    remainingCount: Math.max(0, items.length - settledCount),
    exercises: items.map(publicActivityItem),
    exerciseProgress,
    nextExerciseId: exerciseProgress.find((item) => !item.complete)?.id || null,
    nextUnattemptedExerciseId: exerciseProgress.find((item) => item.attemptCount === 0)?.id || null,
    masteryEligible,
    needsRepair: completion.needsRepair,
    mastery: completion.mastery,
    repairActivity: repairExercise
      ? repairActivityFor({
          lesson: lesson || {},
          exercise: repairExercise,
          courseContext: courseContext || {},
          language: courseContext?.targetLanguage,
          level: courseContext?.level,
          required: true,
        })
      : null,
    courseContext,
  };
}

function repairActivityFor({
  lesson = {},
  exercise = {},
  courseContext = {},
  language = '',
  level = '',
  required = true,
} = {}) {
  const responseType = normalizedResponseType(exercise, lesson);
  const activity = responseType === 'listen'
    ? 'listening-boost'
    : VOICE_RESPONSE_TYPES.has(responseType)
      ? 'pronunciation-tuneup'
      : ['fill_blank', 'translate', 'match', 'order'].includes(responseType)
        ? 'grammar-repair'
        : 'mistake-remix';
  const params = new URLSearchParams({
    scenario: 'mixed',
    activity,
    reason: 'lesson-repair',
  });
  const context = {
    language: language || courseContext.targetLanguage || '',
    level: level || courseContext.level || '',
    topicId: courseContext.topicId || lesson.topicId || '',
    lessonId: courseContext.lessonId || lesson.id || '',
    contentId: courseContext.contentId || lesson.contentId || lesson.id || '',
    contentVersion: courseContext.contentVersion || lesson.contentVersion || '',
    canDoId: courseContext.canDoId || '',
    courseRunId: courseContext.courseRunId || `lesson:${lesson.id || 'unknown'}`,
    source: 'lesson_repair',
    questStep: 'repair',
  };
  for (const [key, value] of Object.entries(context)) {
    if (value) params.set(key, String(value));
  }
  return {
    required,
    activityId: activity,
    surface: 'practice',
    skill: String(exercise.skill || lesson.type || responseType || 'lesson').slice(0, 40),
    reason: 'lesson_mastery_repair',
    reasonKey: 'lesson.feedback.repairRequired',
    href: `#practice?${params.toString()}`,
    courseContext: context,
  };
}

async function recordLessonLifecycle({
  uid,
  language,
  activityId,
  eventId,
  status,
  lesson = {},
  courseContext = {},
  exercise = {},
  score = null,
  mode = '',
  source = '',
  questStep = '',
}) {
  try {
    return await recordActivitySummary({
      uid,
      language,
      activityId,
      eventId,
      status,
      mode: mode || lesson.lessonKind || lesson.type || 'guided',
      skill: exercise.skill || lesson.type || 'lesson',
      score,
      responseModality: VOICE_RESPONSE_TYPES.has(normalizedResponseType(exercise, lesson))
        ? 'voice'
        : lesson.modality || lessonModality(lesson),
      topicId: courseContext.topicId || lesson.topicId || '',
      lessonId: lesson.id || courseContext.lessonId || '',
      canDoId: courseContext.canDoId || '',
      courseRunId: courseContext.courseRunId || `lesson:${lesson.id || 'unknown'}`,
      source: source || courseContext.source || 'lesson',
      questStep: questStep || courseContext.questStep || '',
    });
  } catch (error) {
    logWarn('lessons', 'lesson_lifecycle_summary_failed', {
      uid,
      language,
      activityId,
      lessonId: lesson.id || null,
      err: error?.message || error,
    });
    return { ok: false, reason: 'activity_summary_unavailable' };
  }
}

function gradeResponse({
  lessonId,
  lesson = null,
  attemptId,
  requestId,
  exercise,
  submitted,
  answerState,
  courseContext = null,
  replay = false,
}) {
  const attempts = Array.isArray(answerState?.attempts) ? answerState.attempts : [];
  const correctness = submitted?.correctness === true;
  const feedbackKey = String(
    submitted?.feedbackKey
    || (correctness ? 'lesson.feedback.correct' : 'lesson.feedback.retry'),
  );
  const nextStepKey = String(
    submitted?.nextStepKey
    || (correctness ? 'lesson.feedback.nextComplete' : 'lesson.feedback.nextRetry'),
  );
  const settled = answerState?.correct === true
    || answerState?.settledByAlternative === true
    || attempts.length >= 2;
  const exerciseMasteryEligible = answerState?.masteryEligible === true
    || (
      answerState?.correct === true
      && answerState?.alternativeModalityUsed !== true
    );
  const remainingRetries = settled ? 0 : Math.max(0, 2 - attempts.length);
  const resolvedCourseContext = courseContext && typeof courseContext === 'object'
    ? courseContext
    : {};
  const template = safeFeedbackTemplate(exercise);
  const feedbackLanguage = String(
    submitted?.feedbackLanguage
    || resolvedCourseContext.nativeLanguage
    || resolvedCourseContext.targetLanguage
    || '',
  ).slice(0, 16);
  const spanishFeedback = feedbackLanguage.toLowerCase().startsWith('es');
  const templateLanguage = String(
    resolvedCourseContext.targetLanguage
    || feedbackLanguage,
  ).slice(0, 16).toLowerCase();
  const localizedTemplate = !feedbackLanguage
    || templateLanguage === feedbackLanguage.toLowerCase()
    ? template
    : {};
  const fallback = correctness
    ? (spanishFeedback
        ? {
            summary: 'Tu respuesta cumple el objetivo de la tarea.',
            strengths: 'La idea principal se entiende con claridad.',
            correction: 'No hace falta una correcci\u00f3n esencial.',
            nextStep: exerciseMasteryEligible
              ? 'Contin\u00faa con la siguiente actividad.'
              : 'Practica ahora en la modalidad indicada para que cuente para dominio.',
          }
        : {
            summary: 'Your response meets the task goal.',
            strengths: 'The main idea is clear.',
            correction: 'No essential correction is needed.',
            nextStep: exerciseMasteryEligible
              ? 'Continue to the next activity.'
              : 'Now practise in the requested modality for mastery credit.',
          })
    : (spanishFeedback
        ? {
            summary: 'Tu respuesta fue revisada seg\u00fan el objetivo de la tarea.',
            strengths: 'El intento comunica parte de la intenci\u00f3n.',
            correction: 'Revisa la forma que m\u00e1s afecta la claridad.',
            nextStep: settled
              ? 'Contin\u00faa y vuelve a esta habilidad en la pr\u00e1ctica de reparaci\u00f3n.'
              : 'Usa la pista parcial y vuelve a intentarlo.',
          }
        : {
            summary: 'Your response was checked against the task goal.',
            strengths: 'The attempt communicates part of the intention.',
            correction: 'Review the form that most affects clarity.',
            nextStep: settled
              ? 'Continue, then revisit this skill in focused repair.'
              : 'Use the partial cue and try again.',
          });
  const summary = String(
    submitted?.summary
    || submitted?.feedback
    || localizedTemplate.summary
    || fallback.summary,
  ).slice(0, 500);
  const strengths = String(
    submitted?.strengths
    || localizedTemplate.strengths
    || (correctness ? submitted?.feedback : '')
    || fallback.strengths,
  ).slice(0, 500);
  const correction = String(
    submitted?.correction
    || localizedTemplate.correction
    || (!correctness ? submitted?.feedback : '')
    || fallback.correction,
  ).slice(0, 500);
  const nextStep = String(
    submitted?.nextStep
    || localizedTemplate.nextStep
    || fallback.nextStep,
  ).slice(0, 300);
  const authoredHints = Array.isArray(exercise?.hintSteps) ? exercise.hintSteps : [];
  const modelResponse = String(
    (authoredHints[2]
      ? exercise?.assessment?.modelResponse || exercise?.modelResponse || authoredHints[2]
      : exercise?.modelResponse)
    || '',
  ).slice(0, 1200);
  const canRevealModel = attempts.length > 0
    && (
      String(exercise?.evidenceRole || '').toLowerCase() !== 'mastery'
      || settled
    );
  const repairActivity = !exerciseMasteryEligible
    ? repairActivityFor({
        lesson: lesson || {},
        exercise,
        courseContext: resolvedCourseContext,
        language: resolvedCourseContext.targetLanguage,
        level: resolvedCourseContext.level,
        required: settled && exercise?.evidenceRole !== 'mastery',
      })
    : null;
  return {
    ok: true,
    lessonId,
    ...(lesson ? {
      canonicalLessonId: lesson.id,
      contentId: lesson.contentId || lesson.id,
      contentVersion: lesson.contentVersion || null,
      catalogVersion: Number(lesson.catalogVersion) || null,
      modality: lesson.modality || lessonModality(lesson),
    } : {}),
    attemptId,
    requestId,
    replay,
    exercise: publicActivityItem(exercise),
    score: Number(submitted?.score) || 0,
    correct: correctness,
    correctness,
    settled,
    feedbackKey,
    feedbackVars: submitted?.feedbackVars || {},
    nextStepKey,
    nextStepVars: submitted?.nextStepVars || {},
    feedback: {
      status: exerciseMasteryEligible ? 'correct' : settled ? 'repair' : 'retry',
      messageKey: feedbackKey,
      messageVars: submitted?.feedbackVars || {},
      nextStepKey,
      nextStepVars: submitted?.nextStepVars || {},
      message: String(submitted?.feedback || '').slice(0, 500),
      summary,
      strengths,
      correction,
      nextStep,
      ...(canRevealModel && modelResponse ? { postAttemptModel: modelResponse } : {}),
      language: feedbackLanguage,
      learnerLocaleSafe: submitted?.learnerLocaleSafe === true || Boolean(feedbackLanguage),
    },
    gradedBy: submitted?.gradedBy || 'rubric',
    masteryEligible: exerciseMasteryEligible,
    repairActivity,
    retry: {
      allowed: !settled && !correctness && remainingRetries > 0,
      remaining: settled || correctness ? 0 : remainingRetries,
      exerciseId: exercise?.id || null,
      promptKey: correctness ? '' : nextStepKey,
      promptVars: correctness ? {} : (submitted?.nextStepVars || {}),
    },
    exerciseProgress: {
      attemptCount: attempts.length,
      complete: settled,
      settled,
      masteryEligible: exerciseMasteryEligible,
      settledWithoutMastery: settled && !exerciseMasteryEligible,
      firstTryCorrect: answerState?.firstTryCorrect === true,
      alternativeModality: String(answerState?.alternativeModality || ''),
    },
  };
}

function completionFromAttempt(attempt = {}) {
  const items = Array.isArray(attempt.items) ? attempt.items : [];
  const answers = attempt.answers && typeof attempt.answers === 'object' ? attempt.answers : {};
  const evidence = items.map((item) => {
    const answer = answers[item.id] || {};
    const history = Array.isArray(answer.attempts) ? answer.attempts : [];
    const first = history[0] || null;
    const bestScore = history.reduce((best, entry) => Math.max(best, Number(entry?.score) || 0), 0);
    const responseType = normalizedResponseType(item);
    const verifiedProductionEvidence = history.some((entry) => (
      entry?.gradedBy === 'verified_voice_rubric'
      && entry?.evidence?.type === 'voice_session'
      && entry?.evidence?.authority === 'voice_session'
      && Boolean(entry?.evidence?.id)
      && entry?.evidence?.pronunciation?.authority === 'pronunciation_api'
      && Boolean(entry?.evidence?.pronunciation?.id)
      && typeof entry?.evidence?.pronunciation?.score === 'number'
    ));
    const settled = answer.correct === true
      || answer.settledByAlternative === true
      || history.length >= 2;
    const masteryEligible = item.masteryRequired === false
      || answer.masteryEligible === true
      || (
        answer.correct === true
        && answer.alternativeModalityUsed !== true
      );
    return {
      exerciseId: item.id,
      responseType,
      skill: String(item.skill || '').slice(0, 40),
      evidenceRole: String(item.evidenceRole || '').slice(0, 40),
      attempted: history.length > 0,
      settled,
      correct: answer.correct === true,
      masteryRequired: item.masteryRequired !== false,
      masteryEligible,
      verifiedProductionEvidence,
      alternativeModality: String(answer.alternativeModality || ''),
      attemptCount: history.length,
      firstTryCorrect: answer.firstTryCorrect === true,
      firstScore: first ? Math.max(0, Math.min(1, Number(first.score) || 0)) : 0,
      bestScore: Math.max(0, Math.min(1, bestScore)),
    };
  });
  const attemptedCount = evidence.filter((entry) => entry.attempted).length;
  const settledCount = evidence.filter((entry) => entry.settled).length;
  const mastery = masteryOutcome(evidence);
  const masteryEligible = mastery.eligible;
  const score = evidence.length
    ? evidence.reduce((sum, entry) => sum + entry.bestScore, 0) / evidence.length
    : 0;
  return {
    score: Number(score.toFixed(3)),
    correctness: evidence.length > 0 && score >= LESSON_CORRECT_THRESHOLD,
    exerciseCount: evidence.length,
    attemptedCount,
    settledCount,
    remainingCount: Math.max(0, evidence.length - settledCount),
    allAttempted: evidence.length > 0 && attemptedCount === evidence.length,
    allSettled: evidence.length > 0 && settledCount === evidence.length,
    masteryEligible,
    needsRepair: !masteryEligible
      && evidence.length > 0
      && settledCount === evidence.length
      && evidence.some((entry) => !entry.masteryEligible),
    masteryCheckScore: mastery.kind === 'five_check' ? mastery.score : null,
    productionEvidenceValid: mastery.kind === 'five_check'
      ? mastery.productionEvidenceValid
      : null,
    mastery,
    evidence,
  };
}

async function readCollectionRows(uid, language, collection) {
  const snap = await db().collection(trackCollectionPath(uid, language, collection)).get();
  return (snap.docs || []).map((doc) => ({ id: doc.id, ...(doc.data() || {}) }));
}

async function lessonAccessState({ uid, language, plan, lesson, now = Date.now() }) {
  const progressRef = db().doc(trackSubdocPath(uid, language, 'lessonProgress', lesson?.id));
  const [lessonRows, curriculumRows, progressSnap] = await Promise.all([
    readCollectionRows(uid, language, 'lessonProgress'),
    readCollectionRows(uid, language, 'curriculumProgress').catch(() => []),
    progressRef.get(),
  ]);
  const rawProgress = Object.fromEntries(lessonRows.map((row) => [row.id, row]));
  if (progressSnap.exists) rawProgress[lesson.id] = { id: lesson.id, ...(progressSnap.data() || {}) };
  const lessonProgress = mapLegacyLessonProgress(rawProgress, plan).progress;
  const courseState = buildCourseState({
    plan,
    lessonProgress,
    curriculumProgress: curriculumRows,
    now,
  });
  const topic = (courseState.topics || []).find((item) => item.topicId === lesson?.topicId);
  const stored = lessonProgress[lesson?.id] || {};
  return {
    courseState,
    stored,
    reviewRequired: a0RevisionReviewRequired(lesson, stored),
    available: stored.status === 'in_progress'
      || stored.status === 'completed'
      || topic?.prerequisiteMet === true,
  };
}

async function persistLessonProgress({
  uid,
  language,
  lesson,
  requestedLessonId,
  data,
}) {
  const canonicalLessonId = String(lesson?.id || lesson?.contentId || '').trim();
  if (!canonicalLessonId) throw Object.assign(new Error('invalid_lesson'), { status: 400 });
  const identity = {
    lessonId: canonicalLessonId,
    contentId: lesson?.contentId || canonicalLessonId,
    contentVersion: lesson?.contentVersion || null,
    contentRevision: lesson?.contentRevision || null,
    catalogVersion: Number(lesson?.catalogVersion) || null,
    chapterId: lesson?.chapterId || lesson?.topicId || null,
    topicId: lesson?.topicId || null,
    lessonKind: lesson?.lessonKind || null,
    modality: lesson?.modality || lessonModality(lesson),
  };
  await db().doc(trackSubdocPath(uid, language, 'lessonProgress', canonicalLessonId)).set({
    ...data,
    ...identity,
  }, { merge: true });

  const requested = String(requestedLessonId || '').trim();
  if (requested && requested !== canonicalLessonId && lessonReferenceIds(lesson).includes(requested)) {
    await db().doc(trackSubdocPath(uid, language, 'lessonProgress', requested)).set({
      ...data,
      ...identity,
      lessonId: requested,
      canonicalLessonId,
      migratedToLessonId: canonicalLessonId,
    }, { merge: true });
  }
}

function pickExercise(lesson, body = {}) {
  const exercises = Array.isArray(lesson?.exercises) ? lesson.exercises : [];
  const explicitId = body.exerciseId || body.exercise?.id;
  if (explicitId) {
    const match = exercises.find((ex) => ex?.id === explicitId);
    if (match) return match;
  }
  const explicitIndex = Number(body.exerciseIndex);
  if (Number.isInteger(explicitIndex) && exercises[explicitIndex]) return exercises[explicitIndex];
  return exercises[0] || null;
}

function parsedStructuredAnswer(value) {
  if (value && typeof value === 'object') return value;
  const raw = String(value || '').trim();
  if (!raw || !['[', '{'].includes(raw[0])) return null;
  try {
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

function requiresRubricGrade(exercise = {}) {
  const responseType = normalizedResponseType(exercise);
  const type = String(exercise?.type || '').trim().toLowerCase().replace(/[\s-]+/g, '_');
  const skill = String(exercise?.skill || '').trim().toLowerCase();
  const evidenceRole = String(exercise?.evidenceRole || '').trim().toLowerCase();
  if (type === 'dictation' || evidenceRole === 'dictation') return false;
  if (OPEN_RESPONSE_TYPES.has(responseType)) return true;
  if (responseType !== 'short_text') return false;
  return type === 'translate'
    || ['mediation', 'writing'].includes(skill)
    || ['personalization', 'transfer', 'mediation', 'repair'].includes(evidenceRole);
}

function parsedAcceptedSets(value) {
  const parsed = parsedStructuredAnswer(value);
  if (Array.isArray(parsed)) return parsed.map((item) => normalizeAnswer(item));
  return [];
}

function deterministicLessonGrade(exercise = {}, answer = '') {
  const responseType = normalizedResponseType(exercise);

  if (String(exercise?.type || '').toLowerCase() === 'multi_choice') {
    const submitted = parsedStructuredAnswer(answer);
    const expected = parsedAcceptedSets(
      (exercise.acceptedAnswers || [exercise.answer])[0],
    );
    if (!Array.isArray(submitted) || !expected.length) return null;
    const submittedSet = submitted.map((item) => normalizeAnswer(item));
    const correct = expected.filter((item) => submittedSet.includes(item)).length;
    const score = submittedSet.length === expected.length && correct === expected.length
      ? 1
      : Math.max(0, (correct - (submittedSet.length - correct)) / expected.length);
    return {
      score: Number(score.toFixed(3)),
      correctness: score >= LESSON_CORRECT_THRESHOLD,
      feedbackKey: score >= LESSON_CORRECT_THRESHOLD
        ? 'lesson.feedback.correct'
        : 'lesson.feedback.retry',
      nextStepKey: score >= LESSON_CORRECT_THRESHOLD
        ? 'lesson.feedback.nextComplete'
        : 'lesson.feedback.nextRetry',
      feedbackVars: {},
      nextStepVars: {},
      gradedBy: 'answer_key',
    };
  }

  if (String(exercise?.type || '').toLowerCase() === 'sorting') {
    const submitted = parsedStructuredAnswer(answer);
    const expected = parsedStructuredAnswer(
      (exercise.acceptedAnswers || [exercise.answer])[0],
    );
    if (!submitted || Array.isArray(submitted) || typeof submitted !== 'object') return null;
    if (!expected || Array.isArray(expected) || typeof expected !== 'object') return null;
    let total = 0;
    let correct = 0;
    for (const [group, items] of Object.entries(expected)) {
      const expectedItems = (Array.isArray(items) ? items : []).map((item) => normalizeAnswer(item));
      const submittedItems = (Array.isArray(submitted[group]) ? submitted[group] : [])
        .map((item) => normalizeAnswer(item));
      total += expectedItems.length;
      correct += expectedItems.filter((item) => submittedItems.includes(item)).length;
    }
    if (!total) return null;
    const score = correct / total;
    return {
      score: Number(score.toFixed(3)),
      correctness: score >= LESSON_CORRECT_THRESHOLD,
      feedbackKey: score >= LESSON_CORRECT_THRESHOLD
        ? 'lesson.feedback.correct'
        : 'lesson.feedback.retry',
      nextStepKey: score >= LESSON_CORRECT_THRESHOLD
        ? 'lesson.feedback.nextComplete'
        : 'lesson.feedback.nextRetry',
      feedbackVars: { correct, total },
      nextStepVars: {},
      gradedBy: 'answer_key',
    };
  }

  if (requiresRubricGrade(exercise)) return null;

  if (responseType === 'match') {
    const submitted = parsedStructuredAnswer(answer);
    const expected = Object.fromEntries(
      safeExercisePairs(exercise.pairs).map((pair) => [pair.id, pair.right]),
    );
    if (!submitted || Array.isArray(submitted) || !Object.keys(expected).length) return null;
    const keys = Object.keys(expected);
    const correct = keys.filter((key) => (
      normalizeAnswer(submitted[key]) === normalizeAnswer(expected[key])
    )).length;
    const score = correct / keys.length;
    return {
      score: Number(score.toFixed(3)),
      correctness: score >= 1,
      feedbackKey: score >= 1 ? 'lesson.feedback.correct' : 'lesson.feedback.retry',
      nextStepKey: score >= 1 ? 'lesson.feedback.nextComplete' : 'lesson.feedback.nextRetry',
      feedbackVars: { correct, total: keys.length },
      nextStepVars: {},
      gradedBy: 'answer_key',
    };
  }

  if (responseType === 'order') {
    const submitted = parsedStructuredAnswer(answer);
    const expected = (Array.isArray(exercise.correctOrder) && exercise.correctOrder.length
      ? exercise.correctOrder
      : parsedStructuredAnswer(exercise.answer));
    if (!Array.isArray(submitted) || !Array.isArray(expected) || !expected.length) return null;
    const total = expected.length;
    const correct = expected.filter((value, index) => (
      normalizeAnswer(submitted[index]) === normalizeAnswer(value)
    )).length;
    const score = correct / total;
    return {
      score: Number(score.toFixed(3)),
      correctness: score >= 1,
      feedbackKey: score >= 1 ? 'lesson.feedback.correct' : 'lesson.feedback.retry',
      nextStepKey: score >= 1 ? 'lesson.feedback.nextComplete' : 'lesson.feedback.nextRetry',
      feedbackVars: { correct, total },
      nextStepVars: {},
      gradedBy: 'answer_key',
    };
  }

  const accepted = [
    exercise.answer,
    ...(Array.isArray(exercise.acceptedAnswers) ? exercise.acceptedAnswers : []),
  ].map((value) => String(value || '').trim()).filter(Boolean);
  if (!accepted.length) return null;
  const exactTypes = new Set(['choice', 'multiple_choice', 'select']);
  const score = exactTypes.has(responseType)
    ? (accepted.some((candidate) => normalizeAnswer(answer) === normalizeAnswer(candidate)) ? 1 : 0)
    : Math.max(...accepted.map((candidate) => similarity(answer, candidate)));
  return {
    score: Number(score.toFixed(3)),
    correctness: score >= LESSON_CORRECT_THRESHOLD,
    feedbackKey: score >= LESSON_CORRECT_THRESHOLD
      ? 'lesson.feedback.correct'
      : 'lesson.feedback.retry',
    nextStepKey: score >= LESSON_CORRECT_THRESHOLD
      ? 'lesson.feedback.nextComplete'
      : 'lesson.feedback.nextRetry',
    feedbackVars: {},
    nextStepVars: {},
    gradedBy: 'answer_key',
  };
}

function safeEvidenceId(value) {
  const id = String(value || '').trim();
  return /^[a-zA-Z0-9._:-]{8,160}$/.test(id) ? id : '';
}

function requiresVoicePronunciationEvidence(exercise = {}, lesson = {}) {
  return VOICE_RESPONSE_TYPES.has(normalizedResponseType(exercise, lesson));
}

async function verifiedVoiceLessonEvidence({
  uid,
  language,
  lesson,
  exercise,
  attemptId,
  requestId,
  modality,
  evidence,
} = {}) {
  const kind = String(evidence?.type || evidence?.kind || '').trim().toLowerCase();
  const voiceSessionId = safeEvidenceId(
    evidence?.id || evidence?.voiceSessionId || evidence?.evidenceId,
  );
  if (kind !== 'voice_session' || !voiceSessionId) {
    throw Object.assign(new Error('invalid_lesson_voice_evidence'), { status: 400 });
  }
  const sessionRef = db().doc(trackSubdocPath(
    uid,
    language,
    'voiceSessions',
    voiceSessionId,
  ));
  const sessionSnap = await sessionRef.get();
  const session = sessionSnap.exists ? (sessionSnap.data() || {}) : null;
  const courseContext = session?.courseContext?.creditAuthorized === true
    ? session.courseContext
    : null;
  const sessionLessonId = String(courseContext?.lessonId || session?.lessonId || '').trim();
  const contentId = String(courseContext?.contentId || session?.contentId || '').trim();
  const contentVersion = String(courseContext?.contentVersion || session?.contentVersion || '').trim();
  if (
    !session
    || session.qualified !== true
    || session.status !== 'ended'
    || !courseContext
    || !lessonReferenceIds(lesson).includes(sessionLessonId)
    || (contentId && contentId !== String(lesson?.contentId || lesson?.id || ''))
    || (contentVersion && lesson?.contentVersion && contentVersion !== String(lesson.contentVersion))
  ) {
    throw Object.assign(new Error('lesson_voice_evidence_not_verified'), { status: 409 });
  }
  const conversationId = safeEvidenceId(session.conversationId);
  const turnIds = (Array.isArray(session.turnIds) ? session.turnIds : [])
    .map((value) => safeEvidenceId(value))
    .filter(Boolean)
    .slice(0, 12);
  if (!conversationId || !turnIds.length) {
    throw Object.assign(new Error('lesson_voice_evidence_incomplete'), { status: 409 });
  }
  const conversationRef = db().doc(trackSubdocPath(
    uid,
    language,
    'conversations',
    conversationId,
  ));
  const userMessages = await Promise.all(turnIds.map(async (turnId) => {
    const snap = await conversationRef.collection('messages').doc(`${turnId}:user`).get();
    return snap.exists ? String(snap.data()?.content || '').trim() : '';
  }));
  const transcript = userMessages.filter(Boolean).join('\n').slice(0, 1200);
  if (!transcript) {
    throw Object.assign(new Error('lesson_voice_evidence_incomplete'), { status: 409 });
  }
  let pronunciation = null;
  if (requiresVoicePronunciationEvidence(exercise, lesson)) {
    const pronunciationEvidenceIds = [...new Set([
      ...(Array.isArray(evidence?.pronunciationEvidenceIds)
        ? evidence.pronunciationEvidenceIds
        : []),
      evidence?.pronunciationEvidenceId,
    ].map((value) => safeEvidenceId(value)).filter(Boolean))].slice(0, 12);
    if (!pronunciationEvidenceIds.length) {
      throw Object.assign(
        new Error('lesson_voice_pronunciation_evidence_required'),
        { status: 409 },
      );
    }
    const receipts = await Promise.all(pronunciationEvidenceIds.map(async (evidenceId) => {
      const snap = await sessionRef
        .collection('pronunciationEvidence')
        .doc(evidenceId)
        .get();
      return {
        evidenceId,
        data: snap.exists ? (snap.data() || {}) : null,
      };
    }));
    const verifiedReceipt = receipts
      .filter(({ evidenceId, data }) => (
        data
        && data.serverScored === true
        && data.authority === 'pronunciation_api'
        && data.evidenceId === evidenceId
        && data.requestId === evidenceId
        && data.voiceSessionId === voiceSessionId
        && data.language === language
        && typeof data.score === 'number'
        && Number.isFinite(data.score)
        && data.score >= 0
        && data.score <= 1
      ))
      .sort((left, right) => right.data.score - left.data.score)[0];
    if (!verifiedReceipt) {
      throw Object.assign(
        new Error('lesson_voice_pronunciation_evidence_not_verified'),
        { status: 409 },
      );
    }
    pronunciation = {
      id: verifiedReceipt.evidenceId,
      score: verifiedReceipt.data.score,
      authority: 'pronunciation_api',
      attemptId: String(attemptId || '').slice(0, 120),
      exerciseId: String(exercise?.id || '').slice(0, 80),
      requestId: String(requestId || '').slice(0, 120),
      modality: String(modality || 'voice').slice(0, 20),
    };
  }
  return {
    type: 'voice_session',
    id: voiceSessionId,
    transcript,
    courseContext,
    pronunciation,
  };
}

const LESSON_GRADE_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  properties: {
    score: { type: 'number', minimum: 0, maximum: 1 },
    correctness: { type: 'boolean' },
    summary: { type: 'string' },
    strengths: { type: 'string' },
    correction: { type: 'string' },
    nextStep: { type: 'string' },
  },
  required: ['score', 'correctness', 'summary', 'strengths', 'correction', 'nextStep'],
};

function compactGradeContext(values, maxItems = 8, maxLength = 300) {
  return (Array.isArray(values) ? values : [])
    .map((value) => String(value || '').trim().slice(0, maxLength))
    .filter(Boolean)
    .slice(0, maxItems);
}

async function gradeOpenLessonAnswer({ lesson, exercise, answer, language, nativeLanguage, level }) {
  const authoredAssessment = privateExerciseAssessment(exercise) || {
    acceptedAnswers: [],
    rubric: '',
    modelResponse: '',
  };
  const acceptedAnswers = [
    ...authoredAssessment.acceptedAnswers,
    exercise?.answer,
  ]
    .map((value) => String(value || '').trim().slice(0, 500))
    .filter(Boolean)
    .filter((value, index, values) => values.indexOf(value) === index)
    .slice(0, 12);
  const curriculum = lesson?.curriculum && typeof lesson.curriculum === 'object'
    ? lesson.curriculum
    : {};
  const result = await planJSON({
    schema: LESSON_GRADE_SCHEMA,
    temperature: 0.1,
    maxTokens: 500,
    messages: [
      {
        role: 'system',
        content: [
          'You are grading a short language-learning lesson check.',
          'Return strict JSON only.',
          'Score from 0 to 1 for whether the learner met the exercise goal.',
          'Use CEFR expectations for the learner level; be encouraging but honest.',
          'Apply the authored rubric as the primary scoring contract.',
          'Accepted answers and the model response are valid references, not an exhaustive list; accept other responses that meet the rubric.',
          'Do not quote or reveal the accepted answers, model response, or rubric in feedback.',
          'Give a concise summary, one genuine strength, one specific correction, and one next step.',
          `Write all four feedback fields in ${nativeLanguage || language}.`,
        ].join('\n'),
      },
      {
        role: 'user',
        content: JSON.stringify({
          targetLanguage: language,
          nativeLanguage,
          level,
          lesson: {
             title: lesson?.title || '',
             type: lesson?.type || '',
             description: lesson?.description || '',
             canDo: compactGradeContext(lesson?.canDo || curriculum.canDo),
             scenario: compactGradeContext(curriculum.scenario),
             skillTargets: compactGradeContext(lesson?.skillTargets || curriculum.skillTargets),
             grammarFocus: compactGradeContext(lesson?.grammarFocus || curriculum.grammarFocus),
           },
           exercise: {
             type: exercise?.type || lesson?.type || 'conversation',
             responseType: normalizedResponseType(exercise, lesson),
             prompt: exercise?.prompt || lesson?.seedPrompt || lesson?.description || lesson?.title || '',
             sourceText: String(exercise?.sourceText || '').slice(0, 800),
             blankText: String(exercise?.blankText || '').slice(0, 800),
             skill: String(exercise?.skill || '').slice(0, 80),
             evidenceRole: String(exercise?.evidenceRole || '').slice(0, 80),
             assessment: {
               rubric: authoredAssessment.rubric,
               acceptedAnswers,
               modelResponse: authoredAssessment.modelResponse,
             },
           },
           learnerAnswer: String(answer || '').slice(0, 1200),
         }),
      },
    ],
  });
  const plan = result.plan || {};
  const score = Math.max(0, Math.min(1, Number(plan.score) || 0));
  const summary = String(plan.summary || plan.feedback || '').slice(0, 500)
    || 'Your response was reviewed against the task.';
  return {
    score,
    correctness: typeof plan.correctness === 'boolean' ? plan.correctness : score >= LESSON_CORRECT_THRESHOLD,
    feedback: summary,
    summary,
    strengths: String(plan.strengths || '').slice(0, 500) || 'You made a clear attempt to communicate the main idea.',
    correction: String(plan.correction || '').slice(0, 500) || 'Check the form that most affects clarity.',
    nextStep: String(plan.nextStep || '').slice(0, 300) || 'Try one more sentence using the same pattern.',
    feedbackLanguage: String(nativeLanguage || language || '').slice(0, 16),
    learnerLocaleSafe: true,
    gradedBy: 'rubric',
  };
}

export default async function handler(req, res) {
  if (req.method === 'OPTIONS') {
    res.statusCode = 204;
    for (const [k, v] of Object.entries(corsHeaders(req))) res.setHeader(k, v);
    return res.end();
  }

  try {
    const user = await requireUser(req);
    const url = new URL(req.url, 'http://x');
    const action = url.searchParams.get('action');
    const requestedLanguage = url.searchParams.get('language') || url.searchParams.get('targetLanguage') || undefined;

    if (req.method === 'GET') {
      const resolvedTrack = await ensureLanguageTrack(user.uid, { targetLanguage: requestedLanguage }, {
        level: DEFAULT_LEVEL, targetLanguage: 'en', nativeLanguage: 'es',
      }, { create: false, activate: false });
      const language = resolvedTrack.targetLanguage;
      // GET /api/lessons?id=<lessonId> — return one lesson record + metadata
      // for the talk view to seed a guided opening prompt. Pulls the lesson
      // from the user's plan; the lesson record holds the unit title, lesson
      // title, type (conversation/grammar/vocab/roleplay/pronunciation/culture),
      // optional description and exercises array — exactly the context needed
      // for the tutor to open the session in-character.
      const lessonId = url.searchParams.get('id') || url.searchParams.get('contentId');
      if (lessonId) {
        const planRead = await readAuthoritativeCoursePlan({
          uid: user.uid,
          language,
          resolvedTrack,
          allowUnscopedLegacy: !requestedLanguage && !resolvedTrack.trackExists,
        });
        if (courseV3RequestUnavailable(
          { contentId: url.searchParams.get('contentId') },
          planRead.sourcePlan,
        )) {
          return courseV3UnavailableResponse(req, res);
        }
        const { plan } = planRead;
        if (!plan) return jsonResponse(res, 404, { error: 'plan_not_found' }, corsHeaders(req));
        const found = findLesson(plan, lessonId);
        if (!found) return jsonResponse(res, 404, { error: 'lesson_not_found' }, corsHeaders(req));
        assertContentReference(found, {
          contentId: url.searchParams.get('contentId'),
          contentVersion: url.searchParams.get('contentVersion'),
        });
        return jsonResponse(res, 200, {
          lesson: publicLesson(found),
          plan: {
            targetLanguage: plan.targetLanguage,
            nativeLanguage: plan.nativeLanguage,
            level: plan.level,
            catalogVersion: plan.catalogVersion,
            contentVersion: plan.contentVersion,
            review: plan.review || null,
            releaseEligible: plan.releaseEligible === true,
          },
        }, corsHeaders(req));
      }

      // Returns: progress map + completionPct + nextLesson
      const [planRead, progressSnap] = await Promise.all([
        readAuthoritativeCoursePlan({
          uid: user.uid,
          language,
          resolvedTrack,
          allowUnscopedLegacy: !requestedLanguage && !resolvedTrack.trackExists,
        }),
        db().collection(trackCollectionPath(user.uid, language, 'lessonProgress')).get(),
      ]);
      if (courseV3RequestUnavailable({}, planRead.sourcePlan)) {
        return courseV3UnavailableResponse(req, res);
      }
      const plan = planRead.plan;
      const rawProgress = {};
      progressSnap.docs.forEach((d) => { rawProgress[d.id] = d.data(); });
      const progress = mapLegacyLessonProgress(rawProgress, plan).progress;
      const all = flattenLessons(plan);
      const completedCount = all.filter((l) => progress[l.id]?.status === 'completed').length;
      const completionPct = all.length ? completedCount / all.length : 0;
      const nextLesson = all.find((l) => progress[l.id]?.status !== 'completed') || null;
      return jsonResponse(res, 200, {
        progress, completionPct, completedCount, total: all.length, nextLesson,
      }, corsHeaders(req));
    }

    if (req.method === 'POST') {
      const body = await readBody(req);
      if (courseV3RequestUnavailable(body, null)) {
        return courseV3UnavailableResponse(req, res);
      }
      const resolvedTrack = await ensureLanguageTrack(user.uid, {
        targetLanguage: body.language || body.targetLanguage || requestedLanguage,
      }, {
        level: DEFAULT_LEVEL, targetLanguage: 'en', nativeLanguage: 'es',
      }, { create: false, activate: false });
      const language = resolvedTrack.targetLanguage;
      const explicitLanguage = body.language || body.targetLanguage || requestedLanguage;

      // POST /api/lessons?action=start  body: { lessonId, unitIndex, lessonIndex }
      if (action === 'start') {
        const requestedLessonId = String(body.lessonId || body.contentId || '').trim();
        if (!requestedLessonId) return jsonResponse(res, 400, { error: 'invalid_lesson' }, corsHeaders(req));
        const planRead = await readAuthoritativeCoursePlan({
          uid: user.uid,
          language,
          resolvedTrack,
          allowUnscopedLegacy: !explicitLanguage && !resolvedTrack.trackExists,
        });
        if (courseV3RequestUnavailable(body, planRead.sourcePlan)) {
          return courseV3UnavailableResponse(req, res);
        }
        const { plan } = planRead;
        if (!plan) return jsonResponse(res, 404, { error: 'plan_not_found' }, corsHeaders(req));
        if (courseV3MutationCreditBlocked(body, planRead.sourcePlan, plan)) {
          return courseV3PreviewNoCreditResponse(req, res);
        }
        const lesson = findLesson(plan, requestedLessonId);
        if (!lesson) return jsonResponse(res, 404, { error: 'lesson_not_found' }, corsHeaders(req));
        assertContentReference(lesson, body);
        const lessonId = lesson.id;
        const access = await lessonAccessState({ uid: user.uid, language, plan, lesson });
        if (!access.available) {
          return jsonResponse(res, 409, {
            error: 'lesson_locked',
            lessonId: requestedLessonId,
            canonicalLessonId: lessonId,
            contentId: lesson.contentId,
            topicId: lesson.topicId,
          }, corsHeaders(req));
        }
        if (access.stored.status === 'completed' && !access.reviewRequired) {
          return jsonResponse(res, 200, {
            ok: true,
            lessonId: requestedLessonId,
            canonicalLessonId: lessonId,
            contentId: lesson.contentId,
            contentVersion: lesson.contentVersion,
            replay: true,
            masteryEligible: access.stored.masteryEligible === true,
            needsRepair: access.stored.needsRepair === true,
            repairActivity: access.stored.repairActivity || null,
          }, corsHeaders(req));
        }
        const curriculum = normalizeCurriculumContext(lesson.curriculum || lesson, {
          fallbackLevel: resolvedTrack.level,
        });
        const courseContext = lessonCourseContext(
          lesson,
          curriculum,
          resolvedTrack.level,
          body.courseContext || body,
          language,
          resolvedTrack.nativeLanguage,
        );
        let attempt = null;
        let resumed = false;
        let supersededAttemptId = '';
        let supersededAttemptRef = null;
        const activeAttemptId = String(access.stored.activeAttemptId || '').trim();
        if (activeAttemptId) {
          try {
            const activeRef = activityAttemptRef(user.uid, language, activeAttemptId);
            const activeSnap = await activeRef.get();
            attempt = assertLessonAttempt(activeSnap.exists ? activeSnap.data() : null, {
              uid: user.uid,
              language,
              lessonId,
              lesson,
            });
            if (attemptContentCompatible(attempt, lesson)) {
              resumed = true;
            } else {
              supersededAttemptId = activeAttemptId;
              supersededAttemptRef = activeRef;
              attempt = null;
            }
          } catch {
            attempt = null;
          }
        }
        if (!attempt) {
          const created = await createActivityAttempt({
            uid: user.uid,
            language,
            type: 'lesson',
            sourceId: lessonId,
            mode: 'guided',
            items: lessonAttemptItems(lesson),
            curriculum: courseContext,
            metadata: {
              courseContext,
              lessonTitle: lesson.title,
              unitTitle: lesson.unitTitle,
              contentId: lesson.contentId,
              contentVersion: lesson.contentVersion,
              contentRevision: lesson.contentRevision || null,
              catalogVersion: lesson.catalogVersion,
              modality: lesson.modality,
            },
          });
          const createdSnap = await created.ref.get();
          attempt = createdSnap.exists
            ? createdSnap.data()
            : {
                attemptId: created.attemptId,
                uid: user.uid,
                language,
                type: 'lesson',
                sourceId: lessonId,
                mode: 'guided',
                items: lessonAttemptItems(lesson),
                answers: {},
                curriculum: courseContext,
                status: 'open',
              };
          if (supersededAttemptRef) {
            await supersededAttemptRef.set({
              status: 'superseded',
              supersededAt: FieldValue.serverTimestamp(),
              supersededByAttemptId: attempt.attemptId,
              supersededByContentId: lesson.contentId || lesson.id,
              supersededByContentVersion: lesson.contentVersion || null,
              updatedAt: FieldValue.serverTimestamp(),
            }, { merge: true });
          }
        }
        await persistLessonProgress({
          uid: user.uid,
          language,
          lesson,
          requestedLessonId,
          data: {
          unitIndex: lesson.unitIndex,
          lessonIndex: lesson.lessonIndex,
          ...(curriculum ? { topicId: curriculum.topicId, curriculum } : {}),
          status: access.reviewRequired ? 'completed' : 'in_progress',
          ...(access.reviewRequired ? {
            reviewInProgress: true,
            priorAchievement: access.stored.priorAchievement || {
              contentRevision: access.stored.completedContentRevision || access.stored.contentRevision || null,
              score: access.stored.score ?? null,
              completedAt: access.stored.completedAt || null,
              masteryEligible: access.stored.masteryEligible === true,
            },
          } : {}),
          startedAt: FieldValue.serverTimestamp(),
          activeAttemptId: attempt.attemptId,
          },
        });
        await recordLessonLifecycle({
          uid: user.uid,
          language,
          activityId: 'lesson',
          eventId: `lesson:${language}:${attempt.attemptId}:start`,
          status: 'started',
          lesson,
          courseContext,
          source: courseContext.source || 'lesson',
        });
        return jsonResponse(res, 200, {
          ok: true,
          lessonId: requestedLessonId,
          canonicalLessonId: lessonId,
          contentId: lesson.contentId,
          contentVersion: lesson.contentVersion,
          catalogVersion: lesson.catalogVersion,
          modality: lesson.modality,
          resumed,
          reviewRequired: access.reviewRequired,
          superseded: Boolean(supersededAttemptId),
          ...(supersededAttemptId ? { supersededAttemptId } : {}),
          verified: true,
          ...publicAttemptState(attempt, lesson),
        }, corsHeaders(req));
      }

      // POST /api/lessons?action=repair
      // Records only metadata when the learner opens an earned repair route.
      if (action === 'repair') {
        const requestedLessonId = String(body.lessonId || body.contentId || '').trim();
        const attemptId = String(body.attemptId || '').trim();
        const exerciseId = String(body.exerciseId || '').trim();
        if (!requestedLessonId) return jsonResponse(res, 400, { error: 'invalid_lesson' }, corsHeaders(req));
        if (!attemptId) return jsonResponse(res, 400, { error: 'lesson_attempt_required' }, corsHeaders(req));
        const planRead = await readAuthoritativeCoursePlan({
          uid: user.uid,
          language,
          resolvedTrack,
          allowUnscopedLegacy: !explicitLanguage && !resolvedTrack.trackExists,
        });
        if (courseV3RequestUnavailable(body, planRead.sourcePlan)) {
          return courseV3UnavailableResponse(req, res);
        }
        const { plan } = planRead;
        if (!plan) return jsonResponse(res, 404, { error: 'plan_not_found' }, corsHeaders(req));
        if (courseV3MutationCreditBlocked(body, planRead.sourcePlan, plan)) {
          return courseV3PreviewNoCreditResponse(req, res);
        }
        const lesson = findLesson(plan, requestedLessonId);
        if (!lesson) return jsonResponse(res, 404, { error: 'lesson_not_found' }, corsHeaders(req));
        assertContentReference(lesson, body);
        const attemptRef = activityAttemptRef(user.uid, language, attemptId);
        const attemptSnap = await attemptRef.get();
        const attempt = assertLessonAttempt(attemptSnap.exists ? attemptSnap.data() : null, {
          uid: user.uid,
          language,
          lessonId: lesson.id,
          lesson,
          allowSubmitted: true,
        });
        const failedExercise = (attempt.items || []).find((item) => {
          const answer = attempt.answers?.[item.id] || {};
          const history = Array.isArray(answer.attempts) ? answer.attempts : [];
          return (!exerciseId || item.id === exerciseId)
            && answer.correct !== true
            && history.length >= 2;
        }) || null;
        if (!failedExercise) {
          return jsonResponse(res, 409, {
            error: 'lesson_repair_not_ready',
            lessonId: requestedLessonId,
            attemptId,
          }, corsHeaders(req));
        }
        const courseContext = attempt.curriculum || attempt.metadata?.courseContext || {};
        const repairActivity = repairActivityFor({
          lesson,
          exercise: failedExercise,
          courseContext,
          language,
          level: resolvedTrack.level,
          required: true,
        });
        await recordLessonLifecycle({
          uid: user.uid,
          language,
          activityId: 'lesson-repair',
          eventId: `lesson:${language}:${attemptId}:repair:${failedExercise.id}`,
          status: 'started',
          lesson,
          exercise: failedExercise,
          courseContext,
          mode: repairActivity.activityId,
          source: 'lesson_repair',
          questStep: 'repair',
        });
        return jsonResponse(res, 200, {
          ok: true,
          lessonId: requestedLessonId,
          canonicalLessonId: lesson.id,
          contentId: lesson.contentId || lesson.id,
          contentVersion: lesson.contentVersion || null,
          attemptId,
          exerciseId: failedExercise.id,
          repairActivity,
        }, corsHeaders(req));
      }

      // POST /api/lessons?action=grade
      //   body: { lessonId, answer, exerciseId?|exerciseIndex?|exercise? }
      //
      // Grades a short lesson check before the current UI offers the normal
      // completion path. Deterministic answer-key checks cover exact-response
      // work such as choice, fill-in, ordering, and true dictation. Semantic
      // translation, mediation, writing, speaking, and roleplay checks use the
      // existing structured-output model router.
      if (action === 'grade') {
        const requestedLessonId = String(body.lessonId || body.contentId || '').trim();
        const attemptId = String(body.attemptId || '').trim();
        const requestId = cleanRequestId(body.requestId);
        const clientAnswer = String(body.answer || '').trim();
        const evidenceInput = body.evidence && typeof body.evidence === 'object'
          ? body.evidence
          : null;
        if (!requestedLessonId) return jsonResponse(res, 400, { error: 'invalid_lesson' }, corsHeaders(req));
        if (!attemptId) return jsonResponse(res, 400, { error: 'lesson_attempt_required' }, corsHeaders(req));
        if (!requestId) return jsonResponse(res, 400, { error: 'lesson_request_id_required' }, corsHeaders(req));
        if (!clientAnswer && !evidenceInput) {
          return jsonResponse(res, 400, { error: 'missing_answer' }, corsHeaders(req));
        }
        const planRead = await readAuthoritativeCoursePlan({
          uid: user.uid,
          language,
          resolvedTrack,
          allowUnscopedLegacy: !explicitLanguage && !resolvedTrack.trackExists,
        });
        if (courseV3RequestUnavailable(body, planRead.sourcePlan)) {
          return courseV3UnavailableResponse(req, res);
        }
        const { plan } = planRead;
        if (!plan) return jsonResponse(res, 404, { error: 'plan_not_found' }, corsHeaders(req));
        if (courseV3MutationCreditBlocked(body, planRead.sourcePlan, plan)) {
          return courseV3PreviewNoCreditResponse(req, res);
        }
        const lesson = findLesson(plan, requestedLessonId);
        if (!lesson) return jsonResponse(res, 404, { error: 'lesson_not_found' }, corsHeaders(req));
        assertContentReference(lesson, body);
        const lessonId = lesson.id;
        const access = await lessonAccessState({ uid: user.uid, language, plan, lesson });
        if (!access.available) {
          return jsonResponse(res, 409, {
            error: 'lesson_locked',
            lessonId: requestedLessonId,
            canonicalLessonId: lessonId,
            contentId: lesson.contentId,
            topicId: lesson.topicId,
          }, corsHeaders(req));
        }
        const attemptRef = activityAttemptRef(user.uid, language, attemptId);
        const attemptSnap = await attemptRef.get();
        const attempt = assertLessonAttempt(attemptSnap.exists ? attemptSnap.data() : null, {
          uid: user.uid,
          language,
          lessonId,
          lesson,
        });
        const exercise = pickExercise({ exercises: attempt.items || [] }, body);
        if (!exercise) {
          return jsonResponse(res, 404, { error: 'lesson_exercise_not_found' }, corsHeaders(req));
        }
        const modalityAlternative = productionModalityAlternative({
          lesson,
          exercise,
          evidence: evidenceInput,
          modality: body.modality,
          allowed: body.allowModalityAlternative === true,
        });
        const prior = attempt.answers?.[exercise.id] || {};
        const priorHistory = Array.isArray(prior.attempts) ? prior.attempts : [];
        const replayed = priorHistory.find((entry) => entry.requestId === requestId);
        if (replayed) {
          if (
            replayed?.gradedBy === 'verified_voice_rubric'
            && replayed?.evidence?.type === 'voice_session'
            && replayed?.evidence?.authority === 'voice_session'
            && replayed?.evidence?.pronunciation?.authority === 'pronunciation_api'
          ) {
            await recordLessonLifecycle({
              uid: user.uid,
              language,
              activityId: 'lesson-voice-evidence',
              eventId: `lesson:${language}:${attemptId}:voice:${exercise.id}:${replayed.evidence.id}`,
              status: 'completed',
              lesson,
              exercise,
              courseContext: attempt.curriculum || attempt.metadata?.courseContext || {},
              score: replayed.score,
              mode: 'voice_evidence',
              source: 'lesson_voice',
              questStep: 'voice_evidence',
            });
          }
          return jsonResponse(res, 200, gradeResponse({
            lessonId: requestedLessonId,
            lesson,
            attemptId,
            requestId,
            exercise,
            submitted: replayed,
            answerState: prior,
            courseContext: attempt.curriculum || attempt.metadata?.courseContext || {},
            replay: true,
          }), corsHeaders(req));
        }
        if (
          prior.correct === true
          || prior.settledByAlternative === true
          || priorHistory.length >= 2
        ) {
          return jsonResponse(res, 409, {
            error: 'lesson_retry_exhausted',
            lessonId: requestedLessonId,
            canonicalLessonId: lessonId,
            contentId: lesson.contentId,
            attemptId,
            exerciseId: exercise.id,
            retry: { allowed: false, remaining: 0 },
          }, corsHeaders(req));
        }
        if (
          VOICE_RESPONSE_TYPES.has(normalizedResponseType(exercise, lesson))
          && !evidenceInput
          && modalityAlternative !== 'text_for_voice'
        ) {
          return jsonResponse(res, 409, {
            error: 'lesson_voice_evidence_required',
            attemptId,
            exerciseId: exercise.id,
            retryable: true,
          }, corsHeaders(req));
        }
        let verifiedEvidence = null;
        let answer = clientAnswer;
        if (evidenceInput) {
          if (
            !VOICE_RESPONSE_TYPES.has(normalizedResponseType(exercise, lesson))
            && modalityAlternative !== 'voice_for_text'
          ) {
            return jsonResponse(res, 409, {
              error: 'lesson_evidence_type_mismatch',
              attemptId,
              exerciseId: exercise.id,
            }, corsHeaders(req));
          }
          verifiedEvidence = await verifiedVoiceLessonEvidence({
            uid: user.uid,
            language,
            lesson,
            exercise,
            attemptId,
            requestId,
            modality: body.modality,
            evidence: evidenceInput,
          });
          answer = verifiedEvidence.transcript;
        }

        let grade = deterministicLessonGrade(exercise, answer);
        if (!grade) {
          try {
            grade = await gradeOpenLessonAnswer({
              lesson,
              exercise,
              answer,
              language,
              nativeLanguage: resolvedTrack.nativeLanguage,
              level: resolvedTrack.level,
            });
            if (verifiedEvidence) grade.gradedBy = 'verified_voice_rubric';
          } catch (e) {
            logWarn('lessons', 'grade_model_failed', {
              uid: user.uid,
              lessonId,
              language,
              contentId: lesson.contentId,
              contentVersion: lesson.contentVersion,
              err: e?.message || e,
            });
            return jsonResponse(res, 502, { error: 'lesson_grade_unavailable', retryable: true }, corsHeaders(req));
          }
        }
        if (verifiedEvidence?.pronunciation) {
          const contentScore = Math.max(0, Math.min(1, Number(grade.score) || 0));
          const pronunciationScore = verifiedEvidence.pronunciation.score;
          const combinedScore = Number((
            contentScore * 0.65
            + pronunciationScore * 0.35
          ).toFixed(3));
          grade = {
            ...grade,
            score: combinedScore,
            correctness: grade.correctness === true
              && pronunciationScore >= 0.6
              && combinedScore >= LESSON_CORRECT_THRESHOLD,
          };
        }
        const stored = await db().runTransaction(async (tx) => {
          const freshSnap = await tx.get(attemptRef);
          const fresh = assertLessonAttempt(freshSnap.exists ? freshSnap.data() : null, {
            uid: user.uid,
            language,
            lessonId,
            lesson,
          });
          const answers = { ...(fresh.answers || {}) };
          const current = answers[exercise.id] || {};
          const history = Array.isArray(current.attempts) ? current.attempts : [];
          const duplicate = history.find((entry) => entry.requestId === requestId);
          if (duplicate) {
            return { submitted: duplicate, answerState: current, replay: true };
          }
          if (
            current.correct === true
            || current.settledByAlternative === true
            || history.length >= 2
          ) {
            throw Object.assign(new Error('lesson_retry_exhausted'), { status: 409 });
          }
          const submitted = {
            requestId,
            response: answer.slice(0, 1200),
            score: grade.score,
            correctness: grade.correctness === true,
            feedbackKey: grade.feedbackKey || (
              grade.correctness ? 'lesson.feedback.correct' : 'lesson.feedback.retry'
            ),
            feedbackVars: grade.feedbackVars || {},
            nextStepKey: grade.nextStepKey || (
              grade.correctness ? 'lesson.feedback.nextComplete' : 'lesson.feedback.nextRetry'
            ),
            nextStepVars: grade.nextStepVars || {},
            feedback: String(grade.feedback || '').slice(0, 500),
            summary: String(grade.summary || grade.feedback || '').slice(0, 500),
            strengths: String(grade.strengths || '').slice(0, 500),
            correction: String(grade.correction || '').slice(0, 500),
            nextStep: String(grade.nextStep || '').slice(0, 300),
            feedbackLanguage: String(grade.feedbackLanguage || '').slice(0, 16),
            learnerLocaleSafe: grade.learnerLocaleSafe === true,
            gradedBy: grade.gradedBy,
            ...(modalityAlternative ? {
              alternativeModality: modalityAlternative,
              masteryEligible: false,
            } : {
              masteryEligible: grade.correctness === true,
            }),
            ...(verifiedEvidence ? {
              evidence: {
                type: verifiedEvidence.type,
                id: verifiedEvidence.id,
                authority: 'voice_session',
                ...(verifiedEvidence.pronunciation
                  ? { pronunciation: verifiedEvidence.pronunciation }
                  : {}),
              },
            } : {}),
            answeredAtMs: Date.now(),
          };
          const nextHistory = [...history, submitted];
          const answerState = {
            correct: current.correct === true || submitted.correctness,
            firstTryCorrect: history.length ? current.firstTryCorrect === true : submitted.correctness,
            bestScore: Math.max(Number(current.bestScore) || 0, Number(submitted.score) || 0),
            masteryEligible: current.masteryEligible === true
              || (
                submitted.correctness === true
                && !modalityAlternative
              ),
            alternativeModalityUsed: current.alternativeModalityUsed === true
              || Boolean(modalityAlternative),
            settledByAlternative: current.settledByAlternative === true
              || Boolean(modalityAlternative),
            alternativeModality: String(
              current.alternativeModality
              || modalityAlternative
              || '',
            ),
            attempts: nextHistory,
            answeredAtMs: submitted.answeredAtMs,
          };
          answers[exercise.id] = answerState;
          tx.set(attemptRef, {
            answers,
            updatedAt: FieldValue.serverTimestamp(),
          }, { merge: true });
          return { submitted, answerState, replay: false };
        });

        await persistLessonProgress({
          uid: user.uid,
          language,
          lesson,
          requestedLessonId,
          data: {
          status: 'in_progress',
          activeAttemptId: attemptId,
          lastGrade: {
            score: stored.submitted.score,
            correctness: stored.submitted.correctness,
            feedbackKey: stored.submitted.feedbackKey,
            feedbackVars: stored.submitted.feedbackVars || {},
            nextStepKey: stored.submitted.nextStepKey,
            nextStepVars: stored.submitted.nextStepVars || {},
            gradedBy: stored.submitted.gradedBy,
            masteryEligible: stored.answerState.masteryEligible === true,
            repairActivity: stored.answerState.masteryEligible === true
              ? null
              : repairActivityFor({
                  lesson,
                  exercise,
                  courseContext: attempt.curriculum || attempt.metadata?.courseContext || {},
                  language,
                  level: resolvedTrack.level,
                  required: (
                    stored.answerState.settledByAlternative === true
                    || (
                      stored.answerState.correct !== true
                      && stored.answerState.attempts?.length >= 2
                    )
                  )
                    && exercise?.evidenceRole !== 'mastery',
                }),
            exerciseId: exercise?.id || null,
            requestId,
            attemptId,
            gradedAt: FieldValue.serverTimestamp(),
          },
          },
        });

        if (
          stored.submitted?.gradedBy === 'verified_voice_rubric'
          && stored.submitted?.evidence?.type === 'voice_session'
          && stored.submitted?.evidence?.authority === 'voice_session'
          && stored.submitted?.evidence?.pronunciation?.authority === 'pronunciation_api'
        ) {
          await recordLessonLifecycle({
            uid: user.uid,
            language,
            activityId: 'lesson-voice-evidence',
            eventId: `lesson:${language}:${attemptId}:voice:${exercise.id}:${stored.submitted.evidence.id}`,
            status: 'completed',
            lesson,
            exercise,
            courseContext: attempt.curriculum || attempt.metadata?.courseContext || {},
            score: stored.submitted.score,
            mode: 'voice_evidence',
            source: 'lesson_voice',
            questStep: 'voice_evidence',
          });
        }

        if (!stored.replay) {
          recordCorrectness(user.uid, {
            source: 'lesson',
            correct: stored.submitted.correctness === true,
            score: stored.submitted.score,
            language,
            skill: lesson.type || exercise?.type || 'lesson',
            lessonId,
            contentId: lesson.contentId,
            contentVersion: lesson.contentVersion,
            modality: lesson.modality,
            topicId: lesson.topicId || lesson.curriculum?.topicId || null,
          }).catch((e) => logWarn('lessons', 'grade_correctness_record_failed', { err: e?.message || e }));
        }

        return jsonResponse(res, 200, gradeResponse({
          lessonId: requestedLessonId,
          lesson,
          attemptId,
          requestId,
          exercise,
          submitted: stored.submitted,
          answerState: stored.answerState,
          courseContext: attempt.curriculum || attempt.metadata?.courseContext || {},
          replay: stored.replay,
        }), corsHeaders(req));
      }

      // POST /api/lessons?action=complete
      // Requires a server-owned activity attempt with evidence for every
      // configured exercise. Client-supplied scores never grant completion.
      if (action === 'complete') {
        const requestedLessonId = String(body.lessonId || body.contentId || '').trim();
        const { durationSec = 0 } = body;
        const attemptId = String(body.attemptId || '').trim();
        if (!requestedLessonId) return jsonResponse(res, 400, { error: 'invalid_lesson' }, corsHeaders(req));
        const planRead = await readAuthoritativeCoursePlan({
          uid: user.uid,
          language,
          resolvedTrack,
          allowUnscopedLegacy: !explicitLanguage && !resolvedTrack.trackExists,
        });
        if (courseV3RequestUnavailable(body, planRead.sourcePlan)) {
          return courseV3UnavailableResponse(req, res);
        }
        const { plan } = planRead;
        if (!plan) return jsonResponse(res, 404, { error: 'plan_not_found' }, corsHeaders(req));
        if (courseV3MutationCreditBlocked(body, planRead.sourcePlan, plan)) {
          return courseV3PreviewNoCreditResponse(req, res);
        }
        const lesson = findLesson(plan, requestedLessonId);
        if (!lesson) return jsonResponse(res, 404, { error: 'lesson_not_found' }, corsHeaders(req));
        assertContentReference(lesson, body);
        const lessonId = lesson.id;
        const access = await lessonAccessState({ uid: user.uid, language, plan, lesson });
        // A retry with the original server attempt must continue through the
        // idempotent side-effect sinks. This repairs partial failures after
        // lessonProgress committed but XP or activity evidence did not.
        if (access.stored.status === 'completed' && !attemptId && !access.reviewRequired) {
          return jsonResponse(res, 200, {
            ok: true,
            lessonId: requestedLessonId,
            canonicalLessonId: lessonId,
            contentId: lesson.contentId,
            contentVersion: lesson.contentVersion,
            replay: true,
            score: Number.isFinite(Number(access.stored.score)) ? Number(access.stored.score) : null,
            verified: access.stored.gradeEvidence?.verified === true,
            legacyEvidence: access.stored.gradeEvidence?.verified !== true,
            masteryEligible: access.stored.masteryEligible === true,
            needsRepair: access.stored.needsRepair === true,
            repairActivity: access.stored.repairActivity || null,
          }, corsHeaders(req));
        }
        if (!access.available) {
          return jsonResponse(res, 409, {
            error: 'lesson_locked',
            lessonId: requestedLessonId,
            canonicalLessonId: lessonId,
            contentId: lesson.contentId,
            topicId: lesson.topicId,
          }, corsHeaders(req));
        }
        if (!attemptId) {
          return jsonResponse(res, 409, {
            error: 'lesson_attempt_required',
            lessonId: requestedLessonId,
            canonicalLessonId: lessonId,
            contentId: lesson.contentId,
            verified: false,
            compatibility: 'restart_lesson',
          }, corsHeaders(req));
        }
        const attemptRef = activityAttemptRef(user.uid, language, attemptId);
        const completion = await db().runTransaction(async (tx) => {
          const attemptSnap = await tx.get(attemptRef);
          const attempt = assertLessonAttempt(attemptSnap.exists ? attemptSnap.data() : null, {
            uid: user.uid,
            language,
            lessonId,
            lesson,
            allowSubmitted: true,
          });
          if (attempt.status === 'submitted') {
            return {
              replay: true,
              result: attempt.result || completionFromAttempt(attempt),
              courseContext: attempt.curriculum || attempt.metadata?.courseContext || {},
            };
          }
          const result = completionFromAttempt(attempt);
          if (!result.exerciseCount) {
            return {
              error: 'lesson_no_verifiable_exercises',
              result,
              courseContext: attempt.curriculum || attempt.metadata?.courseContext || {},
            };
          }
          if (!result.allSettled) {
            return {
              error: 'lesson_exercises_incomplete',
              result,
              courseContext: attempt.curriculum || attempt.metadata?.courseContext || {},
            };
          }
          tx.set(attemptRef, {
            status: 'submitted',
            result,
            completionScore: result.score,
            completedAt: FieldValue.serverTimestamp(),
          }, { merge: true });
          return {
            replay: false,
            result,
            courseContext: attempt.curriculum || attempt.metadata?.courseContext || {},
          };
        });
        if (completion.error) {
          return jsonResponse(res, 409, {
            error: completion.error,
            lessonId: requestedLessonId,
            canonicalLessonId: lessonId,
            contentId: lesson.contentId,
            attemptId,
            verified: false,
            exerciseCount: completion.result.exerciseCount,
            attemptedCount: completion.result.attemptedCount,
            settledCount: completion.result.settledCount,
            remainingCount: completion.result.remainingCount,
          }, corsHeaders(req));
        }
        const safeScore = Math.max(0, Math.min(1, Number(completion.result.score) || 0));
        const failedEvidence = completion.result.evidence?.find((entry) => (
          entry.masteryRequired !== false && entry.masteryEligible !== true
        )) || null;
        const repairExercise = failedEvidence
          ? lessonAttemptItems(lesson).find((item) => item.id === failedEvidence.exerciseId)
          : null;
        const completionRepair = completion.result.masteryEligible === true
          ? null
          : repairActivityFor({
              lesson,
              exercise: repairExercise || lessonAttemptItems(lesson)[0] || {},
              courseContext: completion.courseContext || {},
              language,
              level: resolvedTrack.level,
              required: true,
            });
        const curriculum = normalizeCurriculumContext(lesson.curriculum || {
          topicId: lesson.topicId,
          lessonId,
          skillTargets: lesson.skillTargets,
          vocabDomains: lesson.vocabDomains,
          canDo: lesson.canDo,
        }, { fallbackLevel: resolvedTrack.level });
        const isMasteryCheckpoint = lesson.lessonKind === 'mastery'
          || completion.result.mastery?.kind === 'five_check';
        const masterySkillScores = Object.fromEntries(
          (completion.result.evidence || [])
            .filter((entry) => entry.skill)
            .map((entry) => [entry.skill, entry.bestScore]),
        );
        const checkpointScore = completion.result.productionEvidenceValid === true
          ? Number(completion.result.masteryCheckScore) || 0
          : 0;
        await persistLessonProgress({
          uid: user.uid,
          language,
          lesson,
          requestedLessonId,
          data: {
          status: 'completed',
          completedContentRevision: lesson.contentRevision || null,
          reviewInProgress: false,
          ...(curriculum ? { topicId: curriculum.topicId, curriculum } : {}),
          completedAt: FieldValue.serverTimestamp(),
          score: safeScore,
          correctness: completion.result.correctness === true,
          masteryEligible: completion.result.masteryEligible === true,
          needsRepair: completion.result.masteryEligible !== true,
          repairActivity: completionRepair,
          activeAttemptId: attemptId,
          gradeEvidence: {
            verified: true,
            attemptId,
            exerciseCount: completion.result.exerciseCount,
            attemptedCount: completion.result.attemptedCount,
            settledCount: completion.result.settledCount,
            masteryEligible: completion.result.masteryEligible === true,
            needsRepair: completion.result.masteryEligible !== true,
            ...(isMasteryCheckpoint ? {
              masteryCheckScore: Number(completion.result.masteryCheckScore) || 0,
              productionEvidenceValid: completion.result.productionEvidenceValid === true,
            } : {}),
            evidence: completion.result.evidence,
          },
          durationSec,
          },
        });

        const tzOffset = await resolveTzOffset(user.uid, body.tzOffsetMinutes);
        const progress = await awardProgressEvent({
          uid: user.uid,
          event: isMasteryCheckpoint ? 'mastery_check_completed' : 'lesson_completed',
          payload: {
            lessonId,
            contentId: lesson.contentId,
            contentVersion: lesson.contentVersion,
            catalogVersion: lesson.catalogVersion,
            lessonKind: lesson.lessonKind,
            modality: lesson.modality,
            score: isMasteryCheckpoint ? checkpointScore : safeScore,
            ...(!isMasteryCheckpoint ? {
              correctness: completion.result.correctness === true,
            } : {
              itemCount: completion.result.mastery?.checkCount || completion.result.exerciseCount,
              skillScores: masterySkillScores,
            }),
            masteryEligible: completion.result.masteryEligible === true,
            needsRepair: completion.result.masteryEligible !== true,
            ...(isMasteryCheckpoint ? {
              masteryCheckScore: Number(completion.result.masteryCheckScore) || 0,
              productionEvidenceValid: completion.result.productionEvidenceValid === true,
            } : {}),
            durationSec,
            skill: lesson?.type || curriculum?.skillTargets?.[0] || 'grammar',
            ...(curriculum ? {
              curriculum,
              topicId: curriculum.topicId,
              skillTargets: curriculum.skillTargets,
              vocabDomains: curriculum.vocabDomains,
            } : {}),
          },
          language,
          tzOffsetMinutes: tzOffset,
          displayName: resolvedTrack.profile?.displayName || '',
          eventId: `lesson:${language}:${attemptId}:complete`,
        });
        const courseContext = completion.courseContext || {};
        await recordActivitySummary({
          uid: user.uid,
          language,
          activityId: 'lesson',
          mode: lesson.type || 'guided',
          skill: curriculum?.skillTargets?.[0] || lesson.type || 'lesson',
          score: safeScore,
          responseModality: lesson.modality || 'mixed',
          topicId: courseContext.topicId || curriculum?.topicId || lesson.topicId,
          lessonId,
          canDoId: courseContext.canDoId || '',
          courseRunId: courseContext.courseRunId || `lesson:${lessonId}`,
          source: courseContext.source || 'lesson',
          questStep: courseContext.questStep || '',
          eventId: `lesson:${language}:${attemptId}:complete`,
        });
        await attemptRef.set({
          sideEffects: {
            lessonProgressSaved: true,
            progressSaved: true,
            activitySummarySaved: true,
            reconciledAt: FieldValue.serverTimestamp(),
          },
        }, { merge: true });
        const completionEnvelope = buildActivityCompletionResult({
          activityId: 'lesson',
          attemptId,
          score: safeScore,
          saved: true,
          replay: completion.replay,
          progress,
          skill: curriculum?.skillTargets?.[0] || lesson.type || 'lesson',
          topicId: courseContext.topicId || curriculum?.topicId || lesson.topicId,
          lessonId,
          canDoId: courseContext.canDoId || '',
          courseRunId: courseContext.courseRunId || `lesson:${lessonId}`,
          source: courseContext.source || 'lesson',
          questStep: courseContext.questStep || '',
        });
        return jsonResponse(res, 200, {
          ok: true,
          lessonId: requestedLessonId,
          canonicalLessonId: lessonId,
          contentId: lesson.contentId,
          contentVersion: lesson.contentVersion,
          catalogVersion: lesson.catalogVersion,
          modality: lesson.modality,
          attemptId,
          replay: completion.replay,
          verified: true,
          score: safeScore,
          correctness: completion.result.correctness === true,
          masteryEligible: completion.result.masteryEligible === true,
          needsRepair: completion.result.masteryEligible !== true,
          repairActivity: completionRepair,
          result: completion.result,
          progress,
          completion: completionEnvelope,
        }, corsHeaders(req));
      }

      return jsonResponse(res, 400, { error: 'invalid_action' }, corsHeaders(req));
    }

    return jsonResponse(res, 405, { error: 'method_not_allowed' }, corsHeaders(req));
  } catch (err) {
    return handleError(err, req, res);
  }
}
