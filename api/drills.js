// Node runtime - adaptive structured drills for Practice, Games, and Vocab.
//
// POST /api/drills
//   body { kind, language, nativeLanguage, level, mode, seedWords, count }
//   -> { items, provider, cached }

import { requireUser, corsHeaders, jsonResponse, handleError } from '../lib/auth-node.js';
import { db } from '../lib/firebase-admin.js';
import { FieldValue } from 'firebase-admin/firestore';
import { readBody } from '../lib/http.js';
import { consume, RateLimitError } from '../lib/ratelimit.js';
import { consumeIPSafe } from '../lib/ratelimit-ip.js';
import { planJSON } from '../lib/providers.js';
import { ALLOWED_LANGS, pickAllowed } from '../lib/languages.js';
import { logError, logWarn } from '../lib/logger.js';
import {
  DRILL_KINDS,
  DRILL_SCHEMA,
  drillSystemPrompt,
  drillUserMessage,
} from '../lib/drillPrompts.js';
import { ensureLanguageTrack } from '../lib/languageTracks.js';
import { DEFAULT_LEVEL, HABLAYA_LEVELS } from '../lib/levels.js';
import { CURRICULUM_SKILLS, normalizeCurriculumContext, topicById } from '../lib/curriculum.js';
import { trackCollectionPath, trackSubdocPath } from '../lib/languageTracks.js';
import {
  normalizeDrillText,
  promptRevealsDrillAnswer,
  sameDrillText,
  uniqueDrillOptions,
} from '../lib/drill-item-validation.js';
import { createHash, randomUUID } from 'node:crypto';
import {
  activityAttemptRef,
  assertOpenActivityAttempt,
  createActivityAttempt,
  publicActivityItem,
} from '../lib/activity-attempts.js';
import { awardProgressEvent, resolveTzOffset } from '../lib/progress-events.js';
import { recordOpsEvent } from '../lib/ops-telemetry.js';
import { recordActivitySummary } from '../lib/activity-summary.js';
import { resolveActivityCourseContext } from '../lib/course-context.js';
import { buildActivityCompletionResult } from '../lib/activity-result.js';
import { readPlanForTrack } from '../lib/learner-state.js';
import { buildCourseState } from '../lib/course-state.js';
import { authorizeTopicMasteryContext } from '../lib/mastery-authorization.js';
import {
  LEARNING_ITEM_OUTCOME_VERSION,
  learningOutcomesFromActivityAttempt,
  persistLearningItemOutcomes,
} from '../lib/learning-item-outcomes.js';

const ALLOWED_LEVELS = new Set(HABLAYA_LEVELS);
const MAX_SEED_WORDS = 12;
const MAX_SEED_CHARS = 40;
const MAX_MODE_CHARS = 40;
const DRILLS_DAILY_LIMIT = 300;
const MASTERY_ATTEMPT_TTL_MS = 2 * 60 * 60 * 1000;
const MASTERY_RESPONSE_TYPES = new Set(['choice', 'listen_choice', 'typed_recall', 'productive']);
const MASTERY_EVIDENCE_ROLES = new Set(['receptive', 'retrieval', 'productive', 'transfer']);
const MASTERY_SKILLS = new Set(CURRICULUM_SKILLS);
const LEVEL_CHECKPOINT_TOPIC_COUNT = 6;
const PRACTICE_CONTRACT_VERSION = 3;
const PRACTICE_RESPONSE_TYPES = new Set(['listen', 'choice', 'pronunciation', 'save']);
const PRACTICE_GRADED_RESPONSE_TYPES = new Set(['listen', 'choice']);
const PRACTICE_EVIDENCE_KINDS = new Set([
  'audio_played',
  'pronunciation_scored',
  'word_saved',
]);
const PRACTICE_ACTIVITY_CONTRACTS = {
  daily_warmup: {
    activityId: 'daily-warmup', skill: 'speaking', skillDelta: 2,
    pattern: ['listen', 'choice', 'pronunciation', 'save'],
    requires: { audio: 1, graded: 2, pronunciation: 1 },
  },
  pronunciation_tuneup: {
    activityId: 'pronunciation-tuneup', skill: 'pronunciation', skillDelta: 3,
    pattern: ['listen', 'pronunciation', 'pronunciation', 'choice'],
    requires: { audio: 1, graded: 2, pronunciation: 2 },
  },
  grammar_repair: {
    activityId: 'grammar-repair', skill: 'grammar', skillDelta: 2,
    pattern: ['choice', 'pronunciation', 'choice', 'save'],
    requires: { graded: 2 },
  },
  mistake_remix: {
    activityId: 'mistake-remix', skill: 'vocab', skillDelta: 2,
    pattern: ['choice', 'listen', 'choice', 'pronunciation'],
    requires: { audio: 1, graded: 3, pronunciation: 1 },
  },
  travel_survival: {
    activityId: 'travel-survival', skill: 'speaking', skillDelta: 2,
    pattern: ['listen', 'choice', 'pronunciation', 'save', 'choice'],
    requires: { audio: 1, graded: 3, pronunciation: 1 },
  },
  work_interview: {
    activityId: 'work-interview', skill: 'speaking', skillDelta: 3,
    pattern: ['choice', 'pronunciation', 'pronunciation', 'save', 'choice'],
    requires: { graded: 3, pronunciation: 2 },
  },
  listening_boost: {
    activityId: 'listening-boost', skill: 'listening', skillDelta: 3,
    pattern: ['listen', 'listen', 'choice', 'pronunciation'],
    requires: { audio: 2, graded: 3 },
  },
  shadow_studio: {
    activityId: 'shadow-studio', skill: 'pronunciation', skillDelta: 3,
    pattern: ['listen', 'pronunciation', 'listen', 'save'],
    requires: { audio: 2, graded: 2, pronunciation: 1 },
  },
  clip_coach: {
    activityId: 'clip-coach', skill: 'listening', skillDelta: 2,
    pattern: ['listen', 'choice', 'pronunciation', 'save'],
    requires: { media: 1, audio: 1, graded: 2, pronunciation: 1 },
  },
  music_memory: {
    activityId: 'music-memory', skill: 'listening', skillDelta: 2,
    pattern: ['listen', 'choice', 'listen', 'pronunciation'],
    requires: { audio: 2, graded: 3 },
  },
  song_builder: {
    activityId: 'song-builder', skill: 'listening', skillDelta: 2,
    pattern: ['listen', 'choice', 'listen', 'pronunciation'],
    requires: { audio: 2, graded: 3 },
  },
  practice_studio: {
    activityId: 'mixed', skill: 'speaking', skillDelta: 1,
    pattern: ['listen', 'choice', 'pronunciation', 'save'],
    requires: { audio: 1, graded: 2, pronunciation: 1 },
  },
};

function practiceContractFor(mode = '', activityId = '') {
  const normalizedMode = String(mode || '').trim().replace(/-/g, '_');
  const byMode = PRACTICE_ACTIVITY_CONTRACTS[normalizedMode];
  const byActivity = Object.values(PRACTICE_ACTIVITY_CONTRACTS)
    .find((contract) => contract.activityId === String(activityId || ''));
  const fallback = byMode || byActivity || PRACTICE_ACTIVITY_CONTRACTS.practice_studio;
  const pattern = [...fallback.pattern];
  const count = (type) => pattern.filter((step) => step === type).length;
  const requires = {
    ...fallback.requires,
    audio: count('listen'),
    graded: pattern.filter((step) => PRACTICE_GRADED_RESPONSE_TYPES.has(step)).length,
    pronunciation: count('pronunciation'),
    saved: count('save'),
  };
  for (const key of ['audio', 'graded', 'pronunciation', 'saved']) {
    if (!requires[key]) delete requires[key];
  }
  return { ...fallback, pattern, requires, version: PRACTICE_CONTRACT_VERSION };
}

function evidenceRoleForStep(step = 'choice') {
  if (step === 'listen') return 'receptive';
  if (step === 'choice') return 'retrieval';
  if (step === 'pronunciation') return 'productive';
  if (step === 'save') return 'transfer';
  return 'practice';
}

function applyPracticeContract(items = [], contract = practiceContractFor()) {
  return (Array.isArray(items) ? items : []).map((item) => {
    const step = PRACTICE_RESPONSE_TYPES.has(item?.responseType) ? item.responseType : '';
    const targetText = String(item.sentence || item.audioText || item.answer || '').trim().slice(0, 240);
    return {
      ...item,
      responseType: step,
      evidenceRole: evidenceRoleForStep(step),
      skill: contract.skill,
      // Listening targets remain private and are streamed only through the
      // authenticated attempt-bound audio route. Pronunciation/save steps
      // need visible target text to support production and transfer.
      publicTargetText: ['pronunciation', 'save'].includes(step) ? targetText : '',
      optionsPublic: step === 'listen',
      privateGradingTarget: step === 'choice',
    };
  });
}

function applyLegacyPracticeContract(items = [], contract = practiceContractFor()) {
  return (Array.isArray(items) ? items : []).map((item, index) => {
    const responseType = contract.pattern[index % contract.pattern.length] || 'choice';
    return applyPracticeContract([{ ...item, responseType }], contract)[0];
  });
}

function validPracticeComposition(items = [], contract = practiceContractFor()) {
  const expected = Array.isArray(contract?.pattern) ? contract.pattern : [];
  if (!expected.length || items.length !== expected.length) return false;
  return items.every((item, index) => item?.responseType === expected[index]);
}

function cacheKey({ kind, language, nativeLanguage, level, mode, seedWords, count, curriculum, practiceContract = null }) {
  return createHash('sha256')
    .update(JSON.stringify({
      kind,
      language,
      nativeLanguage,
      level,
      mode,
      seedWords,
      count,
      topicId: curriculum?.topicId || '',
      checkpointScope: curriculum?.checkpointScope || '',
      topicIds: curriculum?.topicIds || [],
      skillTargets: curriculum?.skillTargets || [],
      vocabDomains: curriculum?.vocabDomains || [],
      practiceContractVersion: practiceContract?.version || 0,
      responseSequence: practiceContract?.pattern || [],
    }))
    .digest('hex')
    .slice(0, 32);
}

function cleanSeedWords(value) {
  return (Array.isArray(value) ? value : [])
    .map((word) => String(word || '').trim().slice(0, MAX_SEED_CHARS))
    .filter(Boolean)
    .slice(0, MAX_SEED_WORDS);
}

function activitySummaryWeakItems(summary = {}, limit = MAX_SEED_WORDS) {
  const recent = Array.isArray(summary?.recent) ? summary.recent : [];
  const profiles = summary?.byActivity && typeof summary.byActivity === 'object'
    ? Object.values(summary.byActivity)
    : [];
  const seen = new Set();
  const items = [];
  for (const entry of [...recent, ...profiles]) {
    for (const value of Array.isArray(entry?.weakItems) ? entry.weakItems : []) {
      const item = String(value || '').replace(/\s+/g, ' ').trim().slice(0, MAX_SEED_CHARS);
      const key = normalizeDrillText(item);
      if (!item || !key || seen.has(key)) continue;
      seen.add(key);
      items.push(item);
      if (items.length >= limit) return items;
    }
  }
  return items;
}

function rotateAnswer(options, answer, index, language = 'en') {
  const withoutAnswer = options.filter((option) => !sameDrillText(option, answer, language));
  const targetLength = Math.min(4, withoutAnswer.length + 1);
  const answerIndex = targetLength > 1 ? index % targetLength : 0;
  const rotated = withoutAnswer.slice(0, Math.max(0, targetLength - 1));
  rotated.splice(answerIndex, 0, answer);
  return rotated;
}

function normalizeItem(item, index, level, {
  mastery = false,
  practiceContract = null,
  language = 'en',
  fallbackTopicId = '',
} = {}) {
  const answer = String(item?.answer || '').trim();
  let options = uniqueDrillOptions(item?.options, language, 4);
  const practice = Boolean(practiceContract);
  const responseType = mastery
    ? (MASTERY_RESPONSE_TYPES.has(item?.responseType) ? item.responseType : 'choice')
    : practice
      ? (PRACTICE_RESPONSE_TYPES.has(item?.responseType) ? item.responseType : '')
      : 'choice';
  if (mastery && (responseType === 'choice' || responseType === 'listen_choice')) {
    options = rotateAnswer(options, answer, index, language);
  } else if (mastery) {
    options = [];
  } else if (practice && PRACTICE_GRADED_RESPONSE_TYPES.has(responseType)) {
    options = rotateAnswer(options, answer, index, language);
  } else if (practice) {
    options = [];
  } else if (answer && !options.some((option) => sameDrillText(option, answer, language))) {
    options.unshift(answer);
  }
  const acceptedAnswers = uniqueDrillOptions([
    answer,
    ...(Array.isArray(item?.acceptedAnswers) ? item.acceptedAnswers : []),
  ], language, 8);
  return {
    id: String(item?.id || `drill-${index + 1}`).slice(0, 80),
    prompt: String(item?.prompt || '').trim().slice(0, 240),
    answer,
    options: options.slice(0, 4),
    sentence: String(item?.sentence || item?.audioText || answer).trim().slice(0, 240),
    nativeTranslation: String(item?.nativeTranslation || '').trim().slice(0, 240),
    explanation: String(item?.explanation || '').trim().slice(0, 240),
    audioText: String(item?.audioText || item?.sentence || answer).trim().slice(0, 240),
    difficulty: ALLOWED_LEVELS.has(item?.difficulty) ? item.difficulty : level,
    ...(mastery ? {
      responseType,
      evidenceRole: MASTERY_EVIDENCE_ROLES.has(item?.evidenceRole) ? item.evidenceRole : '',
      skill: MASTERY_SKILLS.has(item?.skill) ? item.skill : '',
      topicId: String(item?.topicId || fallbackTopicId || '').trim().slice(0, 120),
      acceptedAnswers,
      rubric: String(item?.rubric || '').trim().slice(0, 500),
    } : practice ? {
      responseType,
      evidenceRole: evidenceRoleForStep(responseType),
      skill: practiceContract.skill,
      acceptedAnswers,
      optionsPublic: responseType === 'listen',
      privateGradingTarget: responseType === 'choice',
      publicTargetText: ['pronunciation', 'save'].includes(responseType)
        ? String(item?.sentence || item?.audioText || answer).trim().slice(0, 240)
        : '',
    } : {}),
  };
}

function normalizeItems(items, {
  count,
  level,
  mastery = false,
  practiceContract = null,
  language = 'en',
  fallbackTopicId = '',
} = {}) {
  return (Array.isArray(items) ? items : [])
    .map((item, index) => normalizeItem(item, index, level, {
      mastery,
      practiceContract,
      language,
      fallbackTopicId,
    }))
    .filter((item) => {
      if (!item.prompt || !item.answer) return false;
      if (practiceContract) {
        if (!PRACTICE_RESPONSE_TYPES.has(item.responseType)) return false;
        if (PRACTICE_GRADED_RESPONSE_TYPES.has(item.responseType)) {
          return !promptRevealsDrillAnswer(item.prompt, item.answer, language)
            && item.options.length >= 2
            && item.options.filter((option) => sameDrillText(option, item.answer, language)).length === 1
            && (item.responseType !== 'listen' || Boolean(item.audioText));
        }
        return item.options.length === 0 && Boolean(item.sentence || item.audioText);
      }
      if (!mastery) {
        return item.options.length >= 2
          && item.options.filter((option) => sameDrillText(option, item.answer, language)).length === 1;
      }
      if (!item.evidenceRole || !item.skill || promptRevealsDrillAnswer(item.prompt, item.answer, language)) return false;
      if (item.responseType === 'choice' || item.responseType === 'listen_choice') {
        return item.options.length >= 3
          && item.options.filter((option) => sameDrillText(option, item.answer, language)).length === 1;
      }
      return item.options.length === 0
        && item.acceptedAnswers.length > 0
        && (item.responseType !== 'productive' || Boolean(item.rubric));
    })
    .slice(0, count);
}

function validMasteryComposition(items, {
  scope = 'topic',
  topicIds = [],
  skillTargets = [],
} = {}) {
  if (!Array.isArray(items) || items.length < 4 || items.length > 6) return false;
  const roles = new Set(items.map((item) => item.evidenceRole));
  if (![...MASTERY_EVIDENCE_ROLES].every((role) => roles.has(role))
    || !items.some((item) => item.responseType === 'productive')) return false;
  if (scope !== 'level') return true;
  const allowedTopics = new Set(topicIds);
  const allowedSkills = new Set(skillTargets);
  if (allowedTopics.size !== LEVEL_CHECKPOINT_TOPIC_COUNT || items.length !== allowedTopics.size) return false;
  if (items.some((item) => !allowedTopics.has(item.topicId))) return false;
  if (new Set(items.map((item) => item.topicId)).size !== allowedTopics.size) return false;
  if (allowedSkills.size && items.some((item) => !allowedSkills.has(item.skill))) return false;
  return new Set(items.map((item) => item.skill)).size >= 3;
}

function uniqueValues(values = [], limit = 24) {
  return [...new Set(values
    .map((value) => String(value || '').trim())
    .filter(Boolean))]
    .slice(0, limit);
}

function levelCheckpointContext({
  plan = null,
  progressRows = [],
  level = DEFAULT_LEVEL,
  now = Date.now(),
} = {}) {
  const topics = (Array.isArray(plan?.curriculum?.topics) ? plan.curriculum.topics : [])
    .filter((topic) => topic?.level === level);
  if (plan?.level !== level || topics.length !== LEVEL_CHECKPOINT_TOPIC_COUNT) {
    return {
      ready: false,
      error: 'invalid_level_checkpoint_plan',
      masteredTopics: 0,
      requiredTopics: LEVEL_CHECKPOINT_TOPIC_COUNT,
    };
  }
  const courseState = buildCourseState({
    plan,
    curriculumProgress: progressRows,
    now,
  });
  const mastered = (courseState.topics || []).filter((topic) => topic.unlocked === true);
  const topicIds = topics.map((topic) => topic.topicId);
  if (mastered.length !== topics.length) {
    return {
      ready: false,
      error: 'level_checkpoint_locked',
      masteredTopics: mastered.length,
      requiredTopics: topics.length,
      topicIds,
    };
  }
  const compactTopics = topics.map((topic) => ({
    topicId: topic.topicId,
    title: topic.title,
    canDo: (topic.canDo || []).slice(0, 2),
    skillTargets: (topic.skillTargets || []).slice(0, 5),
  }));
  return {
    ready: true,
    scope: 'level',
    level,
    topicIds,
    skillTargets: uniqueValues(topics.flatMap((topic) => topic.skillTargets || []), CURRICULUM_SKILLS.length),
    curriculum: {
      topicId: `band-${String(level).toLowerCase()}-checkpoint`,
      topicTitle: `${level} band checkpoint`,
      level,
      checkpointScope: 'level',
      topicIds,
      topics: compactTopics,
      canDo: uniqueValues(topics.flatMap((topic) => topic.canDo || []), 12),
      skillTargets: uniqueValues(topics.flatMap((topic) => topic.skillTargets || []), CURRICULUM_SKILLS.length),
      grammarFocus: uniqueValues(topics.flatMap((topic) => topic.grammarFocus || []), 16),
      vocabDomains: uniqueValues(topics.flatMap((topic) => topic.vocabDomains || []), 16),
      lessonId: null,
    },
  };
}

async function authorizeLevelCheckpoint({
  uid,
  language,
  level,
  profile = null,
} = {}) {
  const { plan } = await readPlanForTrack({
    uid,
    language,
    level,
    profile,
    allowUnscopedLegacy: false,
  });
  if (!plan) {
    return {
      ready: false,
      error: 'invalid_level_checkpoint_plan',
      masteredTopics: 0,
      requiredTopics: LEVEL_CHECKPOINT_TOPIC_COUNT,
    };
  }
  const [progressSnap, checkpointSnap] = await Promise.all([
    db().collection(trackCollectionPath(uid, language, 'curriculumProgress')).get(),
    db().doc(trackSubdocPath(uid, language, 'levelCheckpoints', level)).get(),
  ]);
  const storedCheckpoint = checkpointSnap.exists ? (checkpointSnap.data() || {}) : null;
  if (storedCheckpoint?.passed === true
    && Number(storedCheckpoint.evidenceVersion || 0) >= 1
    && Number(storedCheckpoint.itemCount || 0) >= 4) {
    return {
      ready: false,
      error: 'level_checkpoint_already_passed',
      masteredTopics: LEVEL_CHECKPOINT_TOPIC_COUNT,
      requiredTopics: LEVEL_CHECKPOINT_TOPIC_COUNT,
    };
  }
  const progressRows = (progressSnap.docs || [])
    .map((doc) => ({ id: doc.id, topicId: doc.id, ...(doc.data() || {}) }));
  return levelCheckpointContext({ plan, progressRows, level });
}

function redactMasteryItem(item) {
  return {
    id: item.id,
    prompt: item.prompt,
    responseType: item.responseType,
    evidenceRole: item.evidenceRole,
    skill: item.skill,
    topicId: item.topicId,
    options: (item.responseType === 'choice' || item.responseType === 'listen_choice') ? item.options : [],
    audioText: '',
    nativeTranslation: '',
    audioAvailable: item.responseType === 'listen_choice',
    difficulty: item.difficulty,
  };
}

async function createMasteryAttempt({
  uid,
  language,
  nativeLanguage,
  level,
  curriculum,
  items,
  scope = 'topic',
  topicIds = [],
}) {
  const attemptId = randomUUID();
  const ref = db().doc(trackSubdocPath(uid, language, 'masteryAttempts', attemptId));
  await ref.set({
    attemptId,
    uid,
    language,
    nativeLanguage,
    level,
    scope,
    checkpointScope: scope,
    topicId: scope === 'topic' ? curriculum.topicId : null,
    topicIds: scope === 'level' ? topicIds : [curriculum.topicId].filter(Boolean),
    lessonId: scope === 'topic' ? (curriculum.lessonId || null) : null,
    curriculum,
    items,
    contractVersion: 2,
    requiredEvidence: {
      audioItemIds: items
        .filter((item) => item.responseType === 'listen_choice')
        .map((item) => item.id),
    },
    evidence: { audioItems: {} },
    status: 'open',
    createdAt: FieldValue.serverTimestamp(),
    expiresAt: new Date(Date.now() + MASTERY_ATTEMPT_TTL_MS),
  });
  return attemptId;
}

async function createPracticeAttempt({
  uid,
  language,
  nativeLanguage,
  level,
  curriculum,
  items,
  mode,
  activityId = '',
  courseContext = {},
  authorizedCourseContext = null,
  typedPractice = false,
}) {
  const contract = practiceContractFor(mode, activityId);
  const storedContract = typedPractice ? contract : { ...contract, version: 2 };
  const contractedItems = typedPractice
    ? applyPracticeContract(items, contract)
    : applyLegacyPracticeContract(items, storedContract);
  if (typedPractice && !validPracticeComposition(contractedItems, contract)) {
    throw Object.assign(new Error('invalid_practice_composition'), { status: 502 });
  }
  const verifiedCourseContext = authorizedCourseContext?.creditAuthorized === true
    ? authorizedCourseContext
    : await resolveActivityCourseContext({
        uid,
        language,
        trackLevel: level,
        input: { ...courseContext, curriculum },
        expectedQuestStep: 'retrieve',
        fallbackSource: 'practice',
      });
  const authorizedCurriculum = verifiedCourseContext.creditAuthorized
    ? verifiedCourseContext.curriculum
    : null;
  const attempt = await createActivityAttempt({
    uid,
    language,
    type: 'practice',
    sourceId: authorizedCurriculum?.topicId || mode,
    mode,
    items: contractedItems,
    curriculum: authorizedCurriculum,
    metadata: {
      nativeLanguage,
      level,
      activityId: contract.activityId,
      contract: storedContract,
      contractVersion: storedContract.version,
      courseContext: verifiedCourseContext,
    },
  });
  return { ...attempt, items: contractedItems, contract: storedContract };
}

function cleanEvidence(value = {}) {
  const source = value && typeof value === 'object' && !Array.isArray(value) ? value : {};
  const count = (key) => Math.max(0, Math.min(100, Math.round(Number(source[key]) || 0)));
  return {
    playCount: count('playCount'),
    recordCount: count('recordCount'),
    saveCount: count('saveCount'),
    choiceCount: count('choiceCount'),
    gradedCount: count('gradedCount'),
    correctCount: count('correctCount'),
    mediaTranscribed: source.mediaTranscribed === true,
  };
}

async function resolveAttemptTrack(user, body) {
  return await ensureLanguageTrack(user.uid, {
    targetLanguage: body.language || body.targetLanguage,
  }, {
    level: DEFAULT_LEVEL, targetLanguage: 'en', nativeLanguage: 'es',
  }, { create: false, activate: false });
}

function cleanEvidenceId(value = '') {
  return String(value || '')
    .replace(/[^A-Za-z0-9_:-]/g, '-')
    .slice(0, 120);
}

function evidenceState(raw = {}) {
  const source = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
  return {
    eventIds: source.eventIds && typeof source.eventIds === 'object' ? { ...source.eventIds } : {},
    audioIssuedItems: source.audioIssuedItems && typeof source.audioIssuedItems === 'object'
      ? { ...source.audioIssuedItems }
      : {},
    audioItems: source.audioItems && typeof source.audioItems === 'object' ? { ...source.audioItems } : {},
    pronunciationItems: source.pronunciationItems && typeof source.pronunciationItems === 'object'
      ? { ...source.pronunciationItems }
      : {},
    pronunciationRequests: source.pronunciationRequests && typeof source.pronunciationRequests === 'object'
      ? { ...source.pronunciationRequests }
      : {},
    savedItems: source.savedItems && typeof source.savedItems === 'object' ? { ...source.savedItems } : {},
    repairContexts: source.repairContexts && typeof source.repairContexts === 'object'
      ? { ...source.repairContexts }
      : {},
    mediaTranscriptionId: cleanEvidenceId(source.mediaTranscriptionId || ''),
    mediaTranscribed: source.mediaTranscribed === true,
    weakWords: Array.isArray(source.weakWords) ? source.weakWords.slice(0, 12) : [],
  };
}

function summarizeStoredPracticeEvidence(raw = {}, answers = {}) {
  const evidence = evidenceState(raw);
  const pronunciationScores = Object.values(evidence.pronunciationItems)
    .map((entry) => Number(entry?.score))
    .filter(Number.isFinite);
  return {
    playCount: Object.keys(evidence.audioItems).length,
    recordCount: Object.keys(evidence.pronunciationItems).length,
    saveCount: Object.keys(evidence.savedItems).length,
    choiceCount: Object.keys(answers || {}).length,
    gradedCount: Object.keys(answers || {}).length,
    correctCount: Object.values(answers || {}).filter((answer) => answer?.correct === true).length,
    mediaTranscribed: evidence.mediaTranscribed,
    pronunciationAverage: pronunciationScores.length
      ? pronunciationScores.reduce((sum, score) => sum + score, 0) / pronunciationScores.length
      : null,
    weakWords: evidence.weakWords,
  };
}

function missingPracticeEvidence(contract = practiceContractFor(), evidence = {}) {
  const required = contract.requires || {};
  const missing = [];
  if (Number(required.audio || 0) > Number(evidence.playCount || 0)) missing.push('audio');
  if (Number(required.graded || 0) > Number(evidence.gradedCount || 0)) missing.push('graded');
  if (Number(required.pronunciation || 0) > Number(evidence.recordCount || 0)) missing.push('pronunciation');
  if (Number(required.media || 0) > (evidence.mediaTranscribed ? 1 : 0)) missing.push('media');
  if (Number(required.saved || 0) > Number(evidence.saveCount || 0)) missing.push('saved');
  return missing;
}

async function handlePracticeEvidence(req, res, user, body) {
  const resolved = await resolveAttemptTrack(user, body);
  const language = resolved.targetLanguage;
  const attemptId = String(body.attemptId || '').slice(0, 120);
  const itemId = String(body.itemId || '').slice(0, 80);
  const kind = String(body.kind || '').slice(0, 40);
  const evidenceId = cleanEvidenceId(body.evidenceId || body.requestId || `${kind}:${itemId}`);
  if (!attemptId || !itemId || !PRACTICE_EVIDENCE_KINDS.has(kind) || !evidenceId) {
    return jsonResponse(res, 400, { error: 'invalid_practice_evidence' }, corsHeaders(req));
  }
  // Pronunciation evidence is provider-observed evidence. The pronunciation
  // route validates the attempt/item, derives the canonical target from the
  // private challenge, scores the uploaded audio, and writes the evidence
  // directly. Never accept a browser-supplied score or weak-word list here.
  if (kind === 'pronunciation_scored') {
    return jsonResponse(res, 400, {
      error: 'practice_pronunciation_must_be_server_scored',
    }, corsHeaders(req));
  }
  const ref = activityAttemptRef(user.uid, language, attemptId);
  const result = await db().runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    const attempt = assertOpenActivityAttempt(snap.exists ? snap.data() : null, {
      uid: user.uid, language, type: 'practice',
    });
    const item = (Array.isArray(attempt.items) ? attempt.items : [])
      .find((candidate) => candidate?.id === itemId);
    if (!item) throw Object.assign(new Error('invalid_practice_item'), { status: 400 });
    if (Number(attempt.metadata?.contractVersion || 0) >= PRACTICE_CONTRACT_VERSION) {
      const expectedType = kind === 'audio_played'
        ? 'listen'
        : kind === 'pronunciation_scored'
          ? 'pronunciation'
          : 'save';
      if (item.responseType !== expectedType) {
        throw Object.assign(new Error('invalid_practice_evidence_role'), { status: 400 });
      }
    }
    const evidence = evidenceState(attempt.evidence);
    if (kind === 'audio_played' && !evidence.audioIssuedItems[itemId]) {
      throw Object.assign(new Error('practice_audio_stream_required'), { status: 409 });
    }
    if (evidence.eventIds[evidenceId]) {
      return { replay: true, evidence: summarizeStoredPracticeEvidence(evidence, attempt.answers || {}) };
    }
    evidence.eventIds[evidenceId] = Date.now();
    if (kind === 'audio_played') evidence.audioItems[itemId] = Date.now();
    if (kind === 'word_saved') evidence.savedItems[itemId] = Date.now();
    tx.set(ref, { evidence, updatedAt: FieldValue.serverTimestamp() }, { merge: true });
    return { replay: false, evidence: summarizeStoredPracticeEvidence(evidence, attempt.answers || {}) };
  });
  return jsonResponse(res, 200, { ok: true, ...result }, corsHeaders(req));
}

function buildClipPracticeItems(
  phrases = [],
  previousItems = [],
  contract = practiceContractFor('clip_coach'),
  count = 4,
  language = 'en',
) {
  const clean = [...new Set((Array.isArray(phrases) ? phrases : [])
    .map((phrase) => String(phrase || '').replace(/\s+/g, ' ').trim().slice(0, 240))
    .filter(Boolean))].slice(0, 6);
  if (!clean.length) return [];
  const oldAnswers = (Array.isArray(previousItems) ? previousItems : [])
    .map((item) => String(item?.answer || '').trim())
    .filter(Boolean);
  const rows = Array.from({ length: Math.max(1, Math.min(6, Number(count) || 4)) }, (_, index) => {
    const answer = clean[index % clean.length];
    const responseType = contract.pattern[index % contract.pattern.length];
    const options = uniqueDrillOptions([answer, ...clean, ...oldAnswers], language, 4);
    const graded = PRACTICE_GRADED_RESPONSE_TYPES.has(responseType);
    return {
      id: `clip-${index + 1}-${createHash('sha256').update(`${answer}:${index}`).digest('hex').slice(0, 10)}`,
      prompt: responseType === 'listen'
        ? 'Choose the phrase you heard.'
        : responseType === 'choice'
          ? 'Choose the useful phrase from your clip.'
          : 'Use this phrase from your clip.',
      answer,
      options: graded
        ? (options.length >= 2 ? options : [answer, oldAnswers[0] || `${answer} …`])
        : [],
      sentence: answer,
      nativeTranslation: '',
      explanation: '',
      audioText: answer,
      difficulty: previousItems[index]?.difficulty || DEFAULT_LEVEL,
      responseType,
    };
  });
  return applyPracticeContract(rows, contract);
}

async function handlePracticeClipItems(req, res, user, body) {
  const resolved = await resolveAttemptTrack(user, body);
  const language = resolved.targetLanguage;
  const attemptId = String(body.attemptId || '').slice(0, 120);
  const transcriptionId = cleanEvidenceId(body.transcriptionId || body.requestId || '');
  if (!attemptId || !transcriptionId) {
    return jsonResponse(res, 400, { error: 'invalid_clip_practice_items' }, corsHeaders(req));
  }
  const ref = activityAttemptRef(user.uid, language, attemptId);
  const result = await db().runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    const attempt = assertOpenActivityAttempt(snap.exists ? snap.data() : null, {
      uid: user.uid, language, type: 'practice',
    });
    const contract = attempt.metadata?.contract || practiceContractFor(attempt.mode, attempt.metadata?.activityId);
    if (contract.activityId !== 'clip-coach') {
      throw Object.assign(new Error('invalid_clip_practice_attempt'), { status: 400 });
    }
    const transcription = attempt.mediaTranscriptions?.[transcriptionId];
    const phrases = Array.isArray(transcription?.phrases) ? transcription.phrases : [];
    if (!phrases.length) {
      throw Object.assign(new Error('clip_transcription_not_found'), { status: 400 });
    }
    const previousEvidence = evidenceState(attempt.evidence);
    if (previousEvidence.mediaTranscriptionId === transcriptionId
      && (Array.isArray(attempt.items) ? attempt.items : []).some((item) => String(item?.id || '').startsWith('clip-'))) {
      return { items: attempt.items, contract, replay: true };
    }
    const items = buildClipPracticeItems(
      phrases,
      attempt.items,
      contract,
      contract.pattern?.length || 4,
      language,
    );
    if (!items.length) throw Object.assign(new Error('invalid_clip_practice_items'), { status: 400 });
    // A new transcript defines a new canonical exercise. Evidence from phrases
    // replaced by this upload must not satisfy the new response contract.
    const evidence = evidenceState();
    evidence.mediaTranscribed = true;
    evidence.mediaTranscriptionId = transcriptionId;
    evidence.eventIds[`media:${transcriptionId}`] = Date.now();
    tx.set(ref, {
      items,
      answers: {},
      evidence,
      metadata: {
        ...(attempt.metadata || {}),
        contract,
        contractVersion: PRACTICE_CONTRACT_VERSION,
      },
      updatedAt: FieldValue.serverTimestamp(),
    }, { merge: true });
    return { items, contract, replay: false };
  });
  return jsonResponse(res, 200, {
    ok: true,
    replay: result.replay,
    items: result.items.map(publicActivityItem),
    contract: result.contract,
  }, corsHeaders(req));
}

async function handlePracticeAnswer(req, res, user, body) {
  const resolved = await resolveAttemptTrack(user, body);
  const language = resolved.targetLanguage;
  const attemptId = String(body.attemptId || '');
  const itemId = String(body.itemId || '').slice(0, 80);
  const response = String(body.response || '').trim().slice(0, 1200);
  const requestId = cleanEvidenceId(body.requestId || `answer:${itemId}:${normalizeDrillText(response).slice(0, 60)}`);
  if (!attemptId || !itemId || !response) return jsonResponse(res, 400, { error: 'invalid_practice_answer' }, corsHeaders(req));
  const ref = activityAttemptRef(user.uid, language, attemptId);
  const result = await db().runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    const attempt = assertOpenActivityAttempt(snap.exists ? snap.data() : null, {
      uid: user.uid, language, type: 'practice',
    });
    const item = (Array.isArray(attempt.items) ? attempt.items : []).find((candidate) => candidate?.id === itemId);
    if (!item) throw Object.assign(new Error('invalid_practice_item'), { status: 400 });
    const contractVersion = Number(attempt.metadata?.contractVersion || 0);
    if (contractVersion >= PRACTICE_CONTRACT_VERSION
      && !PRACTICE_GRADED_RESPONSE_TYPES.has(item.responseType)) {
      throw Object.assign(new Error('invalid_practice_response_type'), { status: 400 });
    }
    const evidence = evidenceState(attempt.evidence);
    if (contractVersion >= PRACTICE_CONTRACT_VERSION
        && item.responseType === 'listen'
        && !evidence.audioItems[itemId]) {
      throw Object.assign(new Error('practice_listen_first'), { status: 409 });
    }
    const answers = { ...(attempt.answers || {}) };
    const prior = answers[itemId] || null;
    if (contractVersion < PRACTICE_CONTRACT_VERSION && prior) return { ...prior, replay: true };
    const history = Array.isArray(prior?.attempts) ? prior.attempts : [];
    const replayed = history.find((entry) => entry?.requestId === requestId);
    if (replayed) {
      if (!sameDrillText(replayed.response, response, language)) {
        throw Object.assign(new Error('practice_answer_request_conflict'), { status: 409 });
      }
      return {
        ...prior,
        correct: replayed.correct === true,
        repaired: prior?.repaired === true,
        replay: true,
        answer: item.answer,
        explanation: item.explanation || '',
      };
    }
    if (prior?.correct === true) {
      return { ...prior, correct: true, replay: true, answer: item.answer, explanation: item.explanation || '' };
    }
    const correct = sameDrillText(response, item.answer, language)
      || (Array.isArray(item.acceptedAnswers) && item.acceptedAnswers.some((answer) => sameDrillText(response, answer, language)));
    const answeredAtMs = Date.now();
    const firstTryCorrect = history.length ? prior?.firstTryCorrect === true : correct;
    const stored = contractVersion >= PRACTICE_CONTRACT_VERSION
      ? {
          correct,
          firstTryCorrect,
          repaired: history.length > 0 && correct,
          response: response.slice(0, 240),
          attempts: [...history, {
            requestId,
            response: response.slice(0, 240),
            correct,
            answeredAtMs,
          }].slice(-8),
          answeredAtMs,
        }
      : { correct, response: response.slice(0, 240), answeredAtMs };
    answers[itemId] = stored;
    const responseHistory = contractVersion >= PRACTICE_CONTRACT_VERSION
      ? [
          ...(Array.isArray(attempt.responseHistory) ? attempt.responseHistory : []),
          {
            itemId,
            requestId,
            response: response.slice(0, 240),
            correct,
            firstTryCorrect,
            repaired: history.length > 0 && correct,
            answeredAtMs,
          },
        ].slice(-48)
      : attempt.responseHistory;
    if (contractVersion >= PRACTICE_CONTRACT_VERSION && !firstTryCorrect) {
      evidence.repairContexts[itemId] = {
        itemId,
        prompt: String(item.prompt || '').slice(0, 240),
        learnerResponse: response.slice(0, 240),
        correctAnswer: String(item.answer || '').slice(0, 240),
        responseType: item.responseType,
        skill: String(item.skill || attempt.metadata?.contract?.skill || '').slice(0, 40),
        topicId: String(item.topicId || attempt.curriculum?.topicId || '').slice(0, 120),
        firstWrongAtMs: evidence.repairContexts[itemId]?.firstWrongAtMs || answeredAtMs,
        repairedAtMs: correct ? answeredAtMs : null,
      };
    }
    tx.set(ref, {
      answers,
      evidence,
      ...(contractVersion >= PRACTICE_CONTRACT_VERSION ? { responseHistory } : {}),
      updatedAt: FieldValue.serverTimestamp(),
    }, { merge: true });
    return { ...stored, replay: false, answer: item.answer, explanation: item.explanation || '' };
  });
  return jsonResponse(res, 200, result, corsHeaders(req));
}

async function handlePracticeComplete(req, res, user, body) {
  const resolved = await resolveAttemptTrack(user, body);
  const language = resolved.targetLanguage;
  const attemptId = String(body.attemptId || '');
  if (!attemptId) return jsonResponse(res, 400, { error: 'invalid_activity_attempt' }, corsHeaders(req));
  const ref = activityAttemptRef(user.uid, language, attemptId);
  const submitted = await db().runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    const raw = snap.exists ? snap.data() : null;
    if (raw?.status === 'submitted') return { replay: true, result: raw.result || null, attempt: raw };
    const attempt = assertOpenActivityAttempt(raw, { uid: user.uid, language, type: 'practice' });
    const answerMap = attempt.answers || {};
    const answers = Object.values(answerMap);
    const contractVersion = Number(attempt.metadata?.contractVersion || 0);
    const contract = contractVersion >= PRACTICE_CONTRACT_VERSION
      ? (attempt.metadata?.contract || practiceContractFor(attempt.mode, attempt.metadata?.activityId))
      : {
          activityId: attempt.metadata?.activityId || attempt.mode || 'mixed',
          skill: 'speaking',
          skillDelta: 1,
          requires: { graded: 1 },
          pattern: ['choice'],
          version: 1,
        };
    const storedEvidence = summarizeStoredPracticeEvidence(attempt.evidence, answerMap);
    const evidence = contractVersion >= PRACTICE_CONTRACT_VERSION
      ? storedEvidence
      : { ...storedEvidence, ...cleanEvidence(body.evidence) };
    if (contractVersion >= PRACTICE_CONTRACT_VERSION) {
      const requiredGradedItems = (Array.isArray(attempt.items) ? attempt.items : [])
        .filter((item) => PRACTICE_GRADED_RESPONSE_TYPES.has(item?.responseType));
      const unresolved = requiredGradedItems
        .filter((item) => answerMap[item.id]?.correct !== true)
        .map((item) => item.id);
      if (unresolved.length) {
        const error = Object.assign(new Error('practice_repairs_required'), { status: 409 });
        error.detail = { itemIds: unresolved };
        throw error;
      }
    }
    const missing = missingPracticeEvidence(contract, evidence);
    if (missing.length) {
      const error = Object.assign(new Error('practice_evidence_required'), { status: 409 });
      error.detail = { missing };
      throw error;
    }
    const correctCount = answers.filter((answer) => answer?.correct === true).length;
    const firstTryCorrectCount = answers.filter((answer) => answer?.firstTryCorrect !== false && answer?.correct === true).length;
    const incorrectCount = answers.filter((answer) => answer?.firstTryCorrect === false || answer?.correct === false).length;
    const repairedCount = answers.filter((answer) => answer?.repaired === true).length;
    const itemCount = Array.isArray(attempt.items) ? attempt.items.length : 0;
    const evidenceTargets = Object.values(contract.requires || {})
      .reduce((sum, value) => sum + Math.max(0, Number(value) || 0), 0);
    const evidenceDone = Math.min(Number(contract.requires?.audio || 0), evidence.playCount || 0)
      + Math.min(Number(contract.requires?.graded || 0), evidence.gradedCount || 0)
      + Math.min(Number(contract.requires?.pronunciation || 0), evidence.recordCount || 0)
      + Math.min(Number(contract.requires?.media || 0), evidence.mediaTranscribed ? 1 : 0)
      + Math.min(Number(contract.requires?.saved || 0), evidence.saveCount || 0);
    const evidenceScore = evidenceTargets ? evidenceDone / evidenceTargets : 1;
    const answerScore = answers.length ? firstTryCorrectCount / answers.length : null;
    const pronunciationScore = Number.isFinite(evidence.pronunciationAverage)
      ? evidence.pronunciationAverage
      : null;
    const performanceScores = [answerScore, pronunciationScore].filter(Number.isFinite);
    const performance = performanceScores.length
      ? performanceScores.reduce((sum, value) => sum + value, 0) / performanceScores.length
      : evidenceScore;
    const score = Math.max(0, Math.min(100, Math.round((performance * 0.8 + evidenceScore * 0.2) * 100)));
    const result = {
      score,
      correctCount,
      firstTryCorrectCount,
      incorrectCount,
      repairedCount,
      answeredCount: answers.length,
      itemCount,
      evidence,
      skill: contract.skill,
      skillDelta: contract.skillDelta,
      contract,
    };
    tx.set(ref, { status: 'submitted', result, completedAt: FieldValue.serverTimestamp() }, { merge: true });
    return { replay: false, result, attempt };
  });
  const attempt = submitted.attempt || {};
  const evidence = submitted.result?.evidence || {};
  const contract = submitted.result?.contract
    || attempt.metadata?.contract
    || practiceContractFor(attempt.mode, attempt.metadata?.activityId);
  const courseContext = attempt.metadata?.courseContext?.creditAuthorized === true
    ? attempt.metadata.courseContext
    : {
        topicId: null,
        lessonId: null,
        canDoId: null,
        courseRunId: '',
        source: 'practice',
        questStep: '',
        creditAuthorized: false,
        curriculum: null,
      };
  const completionCurriculum = courseContext.creditAuthorized
    ? (attempt.curriculum || courseContext.curriculum || null)
    : null;
  const tzOffset = await resolveTzOffset(user.uid, body.tzOffsetMinutes);
  const responseModality = Number(evidence.recordCount || 0) > 0 ? 'speaking' : 'mixed';
  const learningDrafts = learningOutcomesFromActivityAttempt({
    attempt,
    activityId: contract.activityId || attempt.mode || 'mixed',
    skill: contract.skill,
    modality: responseModality,
    topicId: courseContext.topicId,
    lessonId: courseContext.lessonId,
    canDoId: courseContext.canDoId,
    courseRunId: courseContext.courseRunId,
  });
  const learningPersistence = await persistLearningItemOutcomes({
    uid: user.uid,
    language,
    attemptId,
    outcomes: learningDrafts,
  });
  if (learningPersistence.ok !== true) {
    throw Object.assign(new Error('learning_outcome_persistence_incomplete'), { status: 503 });
  }
  const learningWeakItems = [...new Set([
    ...(learningPersistence.weakItems || []),
    ...(Array.isArray(evidence.weakWords) ? evidence.weakWords : []),
  ].map((item) => String(item || '').trim()).filter(Boolean))].slice(0, 12);
  const learning = {
    outcomeVersion: LEARNING_ITEM_OUTCOME_VERSION,
    persisted: true,
    replay: learningPersistence.replay === true,
    persistedCount: learningPersistence.persistedCount || 0,
    newCount: learningPersistence.newCount || 0,
    weakItems: learningWeakItems,
    nextDueAt: learningPersistence.nextDueAt ?? null,
    nextActionEligible: learningWeakItems.length > 0 || learningPersistence.nextActionEligible === true,
  };
  const summaryPersistence = await recordActivitySummary({
    uid: user.uid,
    language,
    activityId: contract.activityId || attempt.mode || 'mixed',
    mode: attempt.mode || 'mixed',
    skill: contract.skill,
    score: submitted.result?.score || 0,
    weakItems: learning.weakItems,
    responseModality,
    topicId: courseContext.topicId,
    lessonId: courseContext.lessonId,
    eventId: `practice:${language}:${attemptId}`,
    courseRunId: courseContext.courseRunId,
    source: courseContext.source,
    questStep: courseContext.questStep,
    canDoId: courseContext.canDoId,
    nextDueAtMs: learning.nextDueAt,
    learningOutcomeCount: learning.persistedCount,
    learningOutcomeVersion: learning.outcomeVersion,
    nextActionEligible: learning.nextActionEligible,
    tzOffsetMinutes: tzOffset,
  });
  if (summaryPersistence.ok !== true) {
    throw Object.assign(new Error('activity_persistence_incomplete'), { status: 503 });
  }
  const progress = await awardProgressEvent({
    uid: user.uid,
    event: 'practice_completed',
    payload: {
      kind: 'mixed',
      activity: attempt.mode || 'mixed',
      score: submitted.result?.score || 0,
      language,
      curriculum: completionCurriculum,
      topicId: completionCurriculum?.topicId || null,
      lessonId: completionCurriculum?.lessonId || null,
      evidence,
      skill: contract.skill,
      skillDelta: contract.skillDelta,
      weakWords: learning.weakItems,
      firstTryCorrect: (submitted.result?.firstTryCorrectCount || 0) === (submitted.result?.answeredCount || 0),
    },
    language,
    tzOffsetMinutes: tzOffset,
    displayName: resolved.profile?.displayName || '',
    eventId: `practice:${language}:${attemptId}`,
  });
  const completion = buildActivityCompletionResult({
    activityId: contract.activityId || attempt.mode || 'practice',
    attemptId,
    score: submitted.result?.score || 0,
    saved: true,
    replay: submitted.replay,
    progress,
    skill: contract.skill,
    ...courseContext,
  });
  return jsonResponse(res, 200, {
    ok: true,
    replay: submitted.replay,
    ...submitted.result,
    progress,
    learning,
    completion,
  }, corsHeaders(req));
}

export const __drillsTest = {
  comparableText: normalizeDrillText,
  normalizeItems,
  validMasteryComposition,
  redactMasteryItem,
  promptRevealsAnswer: promptRevealsDrillAnswer,
  rotateAnswer,
  practiceContractFor,
  applyPracticeContract,
  validPracticeComposition,
  summarizeStoredPracticeEvidence,
  missingPracticeEvidence,
  buildClipPracticeItems,
  activitySummaryWeakItems,
  levelCheckpointContext,
};

export default async function handler(req, res) {
  if (req.method === 'OPTIONS') {
    res.statusCode = 204;
    for (const [k, v] of Object.entries(corsHeaders(req))) res.setHeader(k, v);
    return res.end();
  }
  if (req.method !== 'POST') {
    return jsonResponse(res, 405, { error: 'method_not_allowed' }, corsHeaders(req));
  }

  try {
    const user = await requireUser(req);
    await consumeIPSafe(req, { bucket: 'drills', limit: 40, windowSec: 60 });
    const body = await readBody(req);

    if (body.action === 'answer') return await handlePracticeAnswer(req, res, user, body);
    if (body.action === 'evidence') return await handlePracticeEvidence(req, res, user, body);
    if (body.action === 'clip_items') return await handlePracticeClipItems(req, res, user, body);
    if (body.action === 'complete') return await handlePracticeComplete(req, res, user, body);

    const kind = DRILL_KINDS.includes(body.kind) ? body.kind : null;
    if (!kind) return jsonResponse(res, 400, { error: 'invalid_kind' }, corsHeaders(req));

    let language = pickAllowed(String(body.language || body.targetLanguage || '').slice(0, 5), 'en');
    let nativeLanguage = pickAllowed(String(body.nativeLanguage || '').slice(0, 5), 'es');
    let level = ALLOWED_LEVELS.has(body.level) ? body.level : DEFAULT_LEVEL;
    const mode = String(body.mode || kind).trim().slice(0, MAX_MODE_CHARS) || kind;
    const activityId = String(body.activityId || '').trim().slice(0, MAX_MODE_CHARS);
    let count = Math.max(1, Math.min(8, Number(body.count) || 5));
    let seedWords = cleanSeedWords(body.seedWords);
    const practiceContract = kind === 'mixed_practice' && mode !== 'mastery_check'
      ? practiceContractFor(mode, activityId)
      : null;
    if (practiceContract) count = practiceContract.pattern.length;

    if (!ALLOWED_LANGS.includes(language) || !ALLOWED_LANGS.includes(nativeLanguage)) {
      return jsonResponse(res, 400, { error: 'invalid_language' }, corsHeaders(req));
    }
    const resolvedTrack = await ensureLanguageTrack(user.uid, { targetLanguage: language, nativeLanguage, level }, {
      level: DEFAULT_LEVEL, targetLanguage: 'en', nativeLanguage: 'es',
    }, { entitlementSource: 'drills' });
    language = resolvedTrack.targetLanguage;
    nativeLanguage = resolvedTrack.nativeLanguage;
    level = resolvedTrack.level;
    let adaptation = null;
    if (mode === 'mistake_remix') {
      const activitySummarySnap = await db()
        .doc(trackSubdocPath(user.uid, language, 'activitySummary', 'current'))
        .get()
        .catch(() => null);
      const weakItems = activitySummarySnap?.exists
        ? activitySummaryWeakItems(activitySummarySnap.data() || {})
        : [];
      if (weakItems.length) seedWords = weakItems;
      adaptation = {
        source: weakItems.length ? 'activity_summary' : 'starter',
        weakItemCount: weakItems.length,
      };
    }
    const curriculum = normalizeCurriculumContext({
      ...(body.curriculum && typeof body.curriculum === 'object' ? body.curriculum : {}),
      topicId: body.topicId || body.curriculum?.topicId,
      lessonId: body.lessonId || body.curriculum?.lessonId,
      skillTargets: body.skillTargets || body.curriculum?.skillTargets,
      vocabDomains: body.vocabDomains || body.curriculum?.vocabDomains,
      grammarFocus: body.grammarFocus || body.curriculum?.grammarFocus,
      canDo: body.canDo || body.curriculum?.canDo,
    }, { fallbackLevel: level });
    const mastery = mode === 'mastery_check';
    const masteryScope = mastery && body.scope === 'level' ? 'level' : 'topic';
    if (mastery) count = masteryScope === 'level' ? LEVEL_CHECKPOINT_TOPIC_COUNT : Math.max(4, Math.min(6, count));
    const masteryTopic = mastery && masteryScope === 'topic' && curriculum?.topicId
      ? topicById(curriculum.topicId)
      : null;
    if (mastery && masteryScope === 'topic' && !masteryTopic) {
      return jsonResponse(res, 400, { error: 'invalid_mastery_context' }, corsHeaders(req));
    }
    const levelAuthorization = masteryScope === 'level'
      ? await authorizeLevelCheckpoint({
          uid: user.uid,
          language,
          level,
          profile: resolvedTrack.profile,
        })
      : null;
    if (levelAuthorization && !levelAuthorization.ready) {
      return jsonResponse(res, 409, {
        error: levelAuthorization.error || 'level_checkpoint_locked',
        masteredTopics: levelAuthorization.masteredTopics || 0,
        requiredTopics: levelAuthorization.requiredTopics || LEVEL_CHECKPOINT_TOPIC_COUNT,
      }, corsHeaders(req));
    }
    const topicAuthorization = mastery && masteryScope === 'topic'
      ? await authorizeTopicMasteryContext({
          uid: user.uid,
          language,
          trackLevel: level,
          profile: resolvedTrack.profile,
          input: { ...body, curriculum },
        })
      : null;
    if (topicAuthorization && !topicAuthorization.authorized) {
      return jsonResponse(res, 409, {
        error: 'mastery_checkpoint_locked',
        reason: topicAuthorization.error || 'mastery_checkpoint_locked',
      }, corsHeaders(req));
    }
    const courseAuthorization = mastery
      ? null
      : await resolveActivityCourseContext({
          uid: user.uid,
          language,
          trackLevel: level,
          profile: resolvedTrack.profile,
          input: { ...body, curriculum },
          expectedQuestStep: 'retrieve',
          fallbackSource: 'practice',
        });
    const effectiveCurriculum = levelAuthorization?.curriculum
      || topicAuthorization?.curriculum
      || (courseAuthorization?.creditAuthorized ? courseAuthorization.curriculum : curriculum);
    const masteryValidation = {
      scope: masteryScope,
      topicIds: levelAuthorization?.topicIds || [],
      skillTargets: levelAuthorization?.skillTargets || [],
    };

    const key = cacheKey({
      kind,
      language,
      nativeLanguage,
      level,
      mode,
      seedWords,
      count,
      curriculum: effectiveCurriculum,
      practiceContract,
    });
    const cacheRef = db().doc(`drillGenerations/${key}`);
    const cachedSnap = await cacheRef.get().catch(() => null);
    if (cachedSnap?.exists) {
      const cached = cachedSnap.data();
      const cachedItems = normalizeItems(cached.items, {
        count,
        level,
        mastery,
        practiceContract,
        language,
        fallbackTopicId: masteryScope === 'topic' ? effectiveCurriculum?.topicId : '',
      });
      if ((!mastery || validMasteryComposition(cachedItems, masteryValidation))
          && (!practiceContract || validPracticeComposition(cachedItems, practiceContract))) {
        const attempt = mastery ? { attemptId: await createMasteryAttempt({
          uid: user.uid, language, nativeLanguage, level,
          curriculum: effectiveCurriculum,
          items: cachedItems,
          scope: masteryScope,
          topicIds: levelAuthorization?.topicIds || [],
        }) } : await createPracticeAttempt({
          uid: user.uid, language, nativeLanguage, level,
          curriculum: effectiveCurriculum,
           items: cachedItems,
           mode,
           activityId,
           courseContext: body,
           authorizedCourseContext: courseAuthorization,
           typedPractice: Boolean(practiceContract),
         });
        return jsonResponse(res, 200, {
          items: mastery ? cachedItems.map(redactMasteryItem) : attempt.items.map(publicActivityItem),
          attemptId: attempt.attemptId,
          ...(!mastery && attempt.contract ? { contract: attempt.contract } : {}),
          provider: cached.provider || 'cache',
          cached: true,
          ...(mastery ? { scope: masteryScope, level } : {}),
          ...(adaptation ? { adaptation } : {}),
          ...(effectiveCurriculum ? { curriculum: effectiveCurriculum } : {}),
        }, corsHeaders(req));
      }
    }

    try {
      await consume({ uid: user.uid, bucket: 'drills_daily', limit: DRILLS_DAILY_LIMIT });
    } catch (e) {
      if (e instanceof RateLimitError) {
        return jsonResponse(res, 429, { error: 'rate_limited', bucket: 'drills_daily' }, corsHeaders(req));
      }
      throw e;
    }

    // Providers ignore the response-order contract more often than any other
    // constraint; a single retry that restates the expected sequence recovers
    // most of them (2026-09-13: 3× empty_generation on mistake_remix).
    let result;
    try {
      result = await planJSON({
        schema: DRILL_SCHEMA,
        messages: [
          {
            role: 'system',
            content: drillSystemPrompt({
              kind,
              mode,
              targetLanguage: language,
              nativeLanguage,
              level,
              count,
              curriculum: effectiveCurriculum,
              practiceContract,
            }),
          },
          {
            role: 'user',
            content: drillUserMessage({
              kind,
              mode,
              seedWords,
              count,
              curriculum: effectiveCurriculum,
              practiceContract,
            }),
          },
        ],
        requested: 'glm',
        temperature: 0.35,
        maxTokens: 2200,
        timeoutMs: 30000,
      });
      if (practiceContract) {
        let items = normalizeItems(result.plan?.items, {
          count, level, practiceContract, language,
          fallbackTopicId: masteryScope === 'topic' ? effectiveCurriculum?.topicId : '',
        });
        if (!validPracticeComposition(items, practiceContract)) {
          logWarn('drills', 'composition_retry', {
            uid: user.uid, kind, mode, language, level, attempt: 1,
          });
          result = await planJSON({
            schema: DRILL_SCHEMA,
            messages: [
              {
                role: 'system',
                content: `${drillSystemPrompt({
                  kind, mode, targetLanguage: language, nativeLanguage, level,
                  count, curriculum: effectiveCurriculum, practiceContract,
                })}\n\nSTRICT: item order must be exactly ${practiceContract.pattern.join(', ')} — one item per position, no substitutions.`,
              },
              {
                role: 'user',
                content: drillUserMessage({
                  kind, mode, seedWords, count,
                  curriculum: effectiveCurriculum, practiceContract,
                }),
              },
            ],
            requested: 'glm',
            temperature: 0.2,
            maxTokens: 2200,
            timeoutMs: 30000,
          });
        }
      }
    } catch (e) {
      logError('drills', 'generation_failed', {
        uid: user.uid,
        kind,
        mode,
        language,
        nativeLanguage,
        level,
        err: e?.message || e,
      });
      return jsonResponse(res, 502, { error: 'drills_unavailable', retryable: true }, corsHeaders(req));
    }
    const items = normalizeItems(result.plan?.items, {
      count,
      level,
      mastery,
      practiceContract,
      language,
      fallbackTopicId: masteryScope === 'topic' ? effectiveCurriculum?.topicId : '',
    });
    if (!items.length
        || (mastery && !validMasteryComposition(items, masteryValidation))
        || (practiceContract && !validPracticeComposition(items, practiceContract))) {
      logWarn('drills', 'empty_generation', {
        uid: user.uid, kind, mode, language, level,
        attempts: practiceContract ? 2 : 1,
      });
      return jsonResponse(res, 502, { error: 'drills_unavailable', retryable: true }, corsHeaders(req));
    }

    cacheRef.set({
      items,
      provider: result.provider,
      model: result.model,
      kind,
      mode,
      language,
      nativeLanguage,
      level,
      curriculum: effectiveCurriculum || null,
      topicId: effectiveCurriculum?.topicId || null,
      checkpointScope: mastery ? masteryScope : null,
      topicIds: levelAuthorization?.topicIds || [],
      seedWords,
      count,
      generatedAt: FieldValue.serverTimestamp(),
    }, { merge: true }).catch((e) =>
      logWarn('drills', 'cache_write_failed', { err: e?.message || e }));

    const attempt = mastery ? { attemptId: await createMasteryAttempt({
      uid: user.uid, language, nativeLanguage, level, curriculum: effectiveCurriculum, items,
      scope: masteryScope,
      topicIds: levelAuthorization?.topicIds || [],
    }) } : await createPracticeAttempt({
      uid: user.uid, language, nativeLanguage, level, curriculum: effectiveCurriculum, items, mode, activityId,
      courseContext: body,
      authorizedCourseContext: courseAuthorization,
      typedPractice: Boolean(practiceContract),
    });
    return jsonResponse(res, 200, {
      items: mastery ? items.map(redactMasteryItem) : attempt.items.map(publicActivityItem),
      attemptId: attempt.attemptId,
      ...(!mastery && attempt.contract ? { contract: attempt.contract } : {}),
      provider: result.provider,
      cached: false,
      ...(mastery ? { scope: masteryScope, level } : {}),
      ...(adaptation ? { adaptation } : {}),
      ...(effectiveCurriculum ? { curriculum: effectiveCurriculum } : {}),
    }, corsHeaders(req));
  } catch (err) {
    if (/attempt|answer_replayed/i.test(String(err?.message || ''))) {
      recordOpsEvent('invalid_activity_attempt', { code: err?.message, route: '/api/drills' }).catch(() => {});
    }
    return handleError(err, req, res);
  }
}
