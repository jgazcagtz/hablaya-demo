// Authenticated game arcade state and run completion API.
//
// Ranking rows are intentionally pseudonymous. They never store email, display
// name, UID in row data, transcripts, prompts, or raw language content.

import { FieldValue, FieldPath } from 'firebase-admin/firestore';
import { createHash } from 'node:crypto';
import { requireUser, corsHeaders, jsonResponse, handleError } from '../lib/auth-node.js';
import { db } from '../lib/firebase-admin.js';
import { readBody as _readJson, SMALL_MAX_BODY_BYTES } from '../lib/http.js';
import { ALLOWED_LANGS } from '../lib/languages.js';
import { ensureLanguageTrack, trackCollectionPath, trackSubdocPath } from '../lib/languageTracks.js';
import { DEFAULT_LEVEL } from '../lib/levels.js';
import { awardProgressEvent, resolveTzOffset } from '../lib/progress-events.js';
import { normalizeCurriculumContext, topicById } from '../lib/curriculum.js';
import {
  arcadeLevel,
  buildDailyMissions,
  defaultPublicProfile,
  emptyDailyStats,
  gameLearningProfileForMode,
  gameRewardsEnabled,
  gameSkillDeltaForMode,
  gameSkillForMode,
  isBetaGameMode,
  isGameMode,
  mergeDailyStats,
  normalizeGameLanguage,
  normalizeGameMode,
  normalizePublicProfile,
  rankingBucketId,
  sanitizePublicHandle,
  sanitizeRankingRow,
  sortRankingRows,
  weekKeyForDate,
} from '../lib/game-arcade.js';
import {
  ACTIVITY_ATTEMPT_TTL_MS,
  activityAttemptRef,
  assertOpenActivityAttempt,
  attemptExpiryMs,
} from '../lib/activity-attempts.js';
import {
  externalRefDoc,
  listExternalRefs,
  recordExternalRefInTransaction,
} from '../lib/external-refs.js';
import { consume } from '../lib/ratelimit.js';
import { recordOpsEvent } from '../lib/ops-telemetry.js';
import { starterRowsForPair } from '../lib/starter-packs.js';
import { recordActivitySummary } from '../lib/activity-summary.js';
import { resolveActivityCourseContext } from '../lib/course-context.js';
import { buildActivityCompletionResult } from '../lib/activity-result.js';
import { readPlanForTrack } from '../lib/learner-state.js';
import { buildCourseState } from '../lib/course-state.js';
import { localDayKey } from '../lib/timezone.js';
import { buildCoursePackV3 } from '../lib/course-v3.js';
import {
  LEARNING_ITEM_OUTCOME_VERSION,
  learningOutcomesFromActivityAttempt,
  persistLearningItemOutcomes,
} from '../lib/learning-item-outcomes.js';

const readBody = (req) => _readJson(req, { maxBytes: SMALL_MAX_BODY_BYTES });
const VALID_SOURCES = new Set(['games', 'chat', 'voice']);
const RUN_ID_RE = /^[A-Za-z0-9._:-]{6,120}$/;
const GAME_ATTEMPT_MAX_SCORE = 5000;
const GAME_ATTEMPT_MIN_DURATION_MS = 750;
const GAME_CHALLENGE_VERSION = 5;
const GAME_SIGNALS_VERSION = 1;
const GAME_SERVER_TRACE_VERSION = 4;
const GAME_GENERATOR_VERSION = 'games-v5';
const GAME_SCORING_VERSION = 5;
const GAME_CHALLENGE_ITEM_COUNT = 5;
const GAME_CHALLENGE_DECK_SIZE = 24;
const GAME_STATE_DAILY_LIMIT = 500;
const GAME_MUTATION_DAILY_LIMITS = Object.freeze({
  start_run: 120,
  record_evidence: 800,
  answer: 1200,
  complete_run: 160,
  public_profile: 40,
});
const GAME_ANSWER_RECEIPT_LIMIT = GAME_MUTATION_DAILY_LIMITS.answer;
const GAME_PROVENANCE = new Set(['course', 'saved', 'due', 'conversation', 'curated', 'repair']);
const GAME_REQUIRED_ANSWERS = Object.freeze({
  'image-quest': 5,
  memory: 6,
  'sound-pop': 5,
  sprint: 8,
  sentence: 4,
  context: 5,
  listening: 5,
  'chat-quest': 5,
  'echo-rush': 5,
  'grammar-fix': 5,
  'cloze-rush': 5,
  'roleplay-replies': 5,
  'sound-check': 5,
  'dictation-dash': 5,
  'beat-builder': 5,
});
const RETRYABLE_GAME_MODES = new Set(['memory', 'sentence']);
const GAME_AUDIO_MODES = new Set([
  'sound-pop',
  'listening',
  'echo-rush',
  'sound-check',
  'dictation-dash',
  'beat-builder',
]);
const GENERATED_GAME_MODES = new Set([
  'context',
  'listening',
  'chat-quest',
  'echo-rush',
  'grammar-fix',
  'cloze-rush',
  'roleplay-replies',
  'sound-check',
  'dictation-dash',
  'beat-builder',
]);

function hasInvalidLanguage(value) {
  return value != null && value !== '' && !ALLOWED_LANGS.includes(String(value).slice(0, 5));
}

function clampInt(value, min, max) {
  const n = Number(value);
  if (!Number.isFinite(n)) return min;
  return Math.max(min, Math.min(max, Math.round(n)));
}

function optionalBool(value) {
  return value === true ? true : value === false ? false : null;
}

function cleanRun(body = {}) {
  const runId = String(body.runId || '').trim();
  if (!RUN_ID_RE.test(runId)) return { error: 'invalid_run_id' };

  const mode = normalizeGameMode(body.mode, '');
  if (!isGameMode(mode)) return { error: 'invalid_mode' };

  const source = VALID_SOURCES.has(String(body.source || '').toLowerCase())
    ? String(body.source).toLowerCase()
    : 'games';
  const score = clampInt(body.score, 0, 99999);
  const accuracy = clampInt(body.accuracy, 0, 100);
  const combo = clampInt(body.combo, 0, 999);
  const durationMs = clampInt(body.durationMs, 0, 30 * 60 * 1000);
  const perfect = body.perfect === true || accuracy >= 100;
  const playCount = clampInt(body.playCount, 0, 50);
  const firstTryCorrect = optionalBool(body.firstTryCorrect);
  const listenedBeforeAnswer = body.listenedBeforeAnswer === true || playCount > 0;
  const feedbackShown = body.feedbackShown === true;
  const trace = Array.isArray(body.trace) && body.trace.length <= 50
    ? body.trace.map((entry) => ({
        kind: String(entry?.kind || 'choice').slice(0, 20),
        itemId: String(entry?.itemId || '').slice(0, 120),
        response: String(entry?.response || '').slice(0, 500),
      }))
    : [];

  return {
    runId,
    mode,
    source,
    score,
    accuracy,
    combo,
    durationMs,
    perfect,
    playCount,
    firstTryCorrect,
    listenedBeforeAnswer,
    feedbackShown,
    trace,
  };
}

function normalizeAnswer(value) {
  return String(value || '').normalize('NFKC').trim().toLocaleLowerCase().replace(/\s+/g, ' ');
}

function normalizeDictationAnswer(value) {
  return normalizeAnswer(value)
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function gradeTrace(trace, attempt) {
  const items = new Map((Array.isArray(attempt?.items) ? attempt.items : []).map((item) => [String(item.id), item]));
  return trace.map((entry) => {
    const item = items.get(entry.itemId);
    if (!item) throw Object.assign(new Error('invalid_game_trace_item'), { status: 400 });
    if (entry.kind === 'pair') return normalizeAnswer(entry.response) === normalizeAnswer(entry.itemId);
    if (entry.kind === 'typed') {
      const response = normalizeDictationAnswer(entry.response);
      return [item.answer, item.sentence, ...(Array.isArray(item.acceptedAnswers) ? item.acceptedAnswers : [])]
        .some((answer) => response === normalizeDictationAnswer(answer));
    }
    if (entry.kind === 'sentence') {
      const response = normalizeAnswer(entry.response);
      return [item.answer, item.sentence, item.word, ...(Array.isArray(item.acceptedAnswers) ? item.acceptedAnswers : [])]
        .some((answer) => response === normalizeAnswer(answer));
    }
    return [item.answer, item.word, ...(Array.isArray(item.acceptedAnswers) ? item.acceptedAnswers : [])]
      .some((answer) => normalizeAnswer(entry.response) === normalizeAnswer(answer));
  });
}

function recomputeRun(run, correctness) {
  if (!run.trace.length) throw Object.assign(new Error('game_answer_trace_required'), { status: 400 });
  let score = 0;
  let streak = 0;
  let combo = 0;
  let correct = 0;
  for (const answer of correctness) {
    if (answer) {
      correct += 1;
      streak += 1;
      combo = Math.max(combo, streak);
      score += scoreForFirstTry(run.mode, streak);
    } else {
      // Memory keeps its small wrong-pair penalty; every other legacy mode
      // previously ADDED 4 points per wrong answer here, which V5 scoring
      // removed and legacy replays must not resurrect.
      if (run.mode === 'memory') score -= 2;
      streak = 0;
    }
  }
  return {
    ...run,
    score: Math.max(0, score),
    accuracy: Math.round((correct / correctness.length) * 100),
    combo,
    perfect: correct === correctness.length,
  };
}

function scoreForFirstTry(mode, streak) {
  if (mode === 'memory') return 20;
  if (mode === 'sentence') return 25;
  if (mode === 'sprint') return 10 + Math.min(10, streak * 2);
  return 14 + Math.min(16, streak * 3);
}

function recomputeRunV5(run, attempt, correctness) {
  if (!run.trace.length) throw Object.assign(new Error('game_answer_trace_required'), { status: 400 });
  const grouped = new Map();
  run.trace.forEach((entry, index) => {
    const itemId = String(entry.itemId || '');
    if (!itemId) return;
    if (!grouped.has(itemId)) grouped.set(itemId, []);
    grouped.get(itemId).push(correctness[index] === true);
  });
  let score = 0;
  let streak = 0;
  let combo = 0;
  let firstTryCorrectCount = 0;
  let finalCorrectCount = 0;
  let repairCount = 0;
  for (const attempts of grouped.values()) {
    if (attempts[0] === true) {
      firstTryCorrectCount += 1;
      finalCorrectCount += 1;
      streak += 1;
      combo = Math.max(combo, streak);
      score += scoreForFirstTry(run.mode, streak);
      continue;
    }
    streak = 0;
    const repaired = attempts.slice(1).some(Boolean);
    if (repaired) {
      finalCorrectCount += 1;
      repairCount += 1;
      score += Math.max(1, Math.floor(scoreForFirstTry(run.mode, 0) * 0.4));
    }
  }
  const attemptedItems = grouped.size;
  return {
    ...run,
    score: Math.max(0, score),
    accuracy: attemptedItems ? Math.round((firstTryCorrectCount / attemptedItems) * 100) : 0,
    finalAccuracy: attemptedItems ? Math.round((finalCorrectCount / attemptedItems) * 100) : 0,
    combo,
    perfect: attemptedItems > 0 && firstTryCorrectCount === attemptedItems,
    firstTryCorrect: attemptedItems > 0 ? firstTryCorrectCount === attemptedItems : null,
    repairCount,
    attemptedItems,
    scoringVersion: GAME_SCORING_VERSION,
    assessmentSkill: gameSkillForMode(attempt.mode || run.mode),
  };
}

function cleanText(value, max = 240) {
  return String(value || '').replace(/\s+/g, ' ').trim().slice(0, max);
}

function stableHash(value = '') {
  let hash = 2166136261;
  for (const char of String(value)) {
    hash ^= char.codePointAt(0);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0).toString(36);
}

function secureDigest(value = '') {
  return createHash('sha256').update(String(value)).digest('hex');
}

function gameAnswerRequestFingerprint({ itemId = '', kind = '', response = '' } = {}) {
  return secureDigest(JSON.stringify({
    itemId: String(itemId),
    kind: String(kind),
    response: normalizeAnswer(response),
  }));
}

function gameAttemptId(uid, language, runId) {
  return `game-${secureDigest(`${uid}\u0000${language}\u0000${runId}`).slice(0, 40)}`;
}

function gameStartRequestDigest({ mode, curriculum, input = {}, track = {} }) {
  return secureDigest(JSON.stringify({
    mode,
    curriculum: curriculum || null,
    courseSource: cleanText(input.courseSource || input.source, 40).toLowerCase(),
    courseRunId: cleanText(input.courseRunId, 160),
    questStep: cleanText(input.questStep, 40),
    canDoId: cleanText(input.canDoId, 120),
    targetLanguage: cleanText(track.targetLanguage, 8).toLowerCase(),
    nativeLanguage: cleanText(track.nativeLanguage, 8).toLowerCase(),
    level: cleanText(track.level, 8).toUpperCase(),
    contentContractVersion: GAME_CHALLENGE_VERSION,
    generatorVersion: GAME_GENERATOR_VERSION,
  }));
}

function gameStartRequestDigestV4({ mode, curriculum, input = {} }) {
  return secureDigest(JSON.stringify({
    mode,
    curriculum: curriculum || null,
    courseSource: cleanText(input.courseSource || input.source, 40).toLowerCase(),
    courseRunId: cleanText(input.courseRunId, 160),
    questStep: cleanText(input.questStep, 40),
    canDoId: cleanText(input.canDoId, 120),
    claimedLevel: cleanText(input.level || input.cefrLevel || input.curriculum?.level, 8).toUpperCase(),
    scoringVersion: 4,
  }));
}

// A stored attempt can only be replayed while it is still open and
// unexpired; anything else can never be completed by the learner.
function isLiveGameAttempt(attempt = {}) {
  return attempt.status === 'open' && attemptExpiryMs(attempt) > Date.now();
}

function assertMatchingGameStart(attempt, {
  uid, language, runId, mode, requestDigest, compatibleRequestDigests = [],
}) {
  const acceptedDigests = new Set([requestDigest, ...compatibleRequestDigests].filter(Boolean));
  if (
    !attempt
    || attempt.uid !== uid
    || attempt.language !== language
    || attempt.type !== 'game'
    || attempt.sourceId !== runId
    || attempt.mode !== mode
    || !acceptedDigests.has(attempt.metadata?.startRequestDigest)
    || !attempt.metadata?.publicChallenge
  ) {
    throw Object.assign(new Error('game_request_conflict'), { status: 409 });
  }
  return attempt;
}

function gameStartResponse(attempt, { replay = false } = {}) {
  return {
    ok: true,
    replay,
    attemptId: attempt.attemptId,
    runId: attempt.sourceId,
    mode: attempt.mode,
    language: attempt.language,
    challenge: attempt.metadata.publicChallenge,
  };
}

function deterministicShuffle(values = [], seed = '') {
  return [...values]
    .map((value, index) => ({
      value,
      order: stableHash(`${seed}:${index}:${value?.word || value?.sentence || value?.answer || ''}`),
    }))
    .sort((a, b) => a.order.localeCompare(b.order))
    .map((entry) => entry.value);
}

function provenanceForRow(value = {}, fallbackSource = 'starter') {
  const explicit = cleanText(value.provenance, 24).toLowerCase();
  if (GAME_PROVENANCE.has(explicit)) return explicit;
  const source = cleanText(value.source || fallbackSource, 24).toLowerCase();
  if (source === 'topic' || source === 'course') return 'course';
  if (source === 'due') return 'due';
  if (source === 'conversation') return 'conversation';
  if (source === 'error') return 'repair';
  if (source === 'vocab' || source === 'saved') return 'saved';
  return 'curated';
}

function normalizeChallengeRow(
  value = {},
  index = 0,
  language = 'en',
  fallbackSource = 'starter',
  context = {},
) {
  const word = cleanText(value.word || value.lemma || value.answer, 120);
  if (!word) return null;
  const authoredSentence = cleanText(value.sentence || value.exampleSentence || value.audioText, 240);
  const sentence = authoredSentence || word;
  const provenance = provenanceForRow(value, fallbackSource);
  const translationMatchesTrack = !value.nativeLanguage
    || !context.nativeLanguage
    || cleanText(value.nativeLanguage, 8).toLowerCase() === cleanText(context.nativeLanguage, 8).toLowerCase();
  const nativeTranslation = translationMatchesTrack
    ? cleanText(value.nativeTranslation || value.translation || value.gloss, 180)
    : '';
  return {
    id: `game-${language}-${index}-${stableHash(`${word}:${sentence}`)}`,
    word,
    lemma: cleanText(value.lemma || word, 120) || word,
    nativeTranslation,
    icon: cleanText(value.icon, 40),
    sentence,
    hasAuthoredSentence: Boolean(authoredSentence && (
      provenance === 'conversation' || normalizeAnswer(authoredSentence) !== normalizeAnswer(word)
    )),
    hasNativeTranslation: Boolean(nativeTranslation),
    source: ['vocab', 'due', 'topic', 'error', 'conversation', 'starter'].includes(value.source)
      ? value.source
      : fallbackSource,
    provenance,
    language,
    level: cleanText(value.level || context.level, 8).toUpperCase(),
    topicId: cleanText(value.topicId || (provenance === 'course' ? context.topicId : ''), 120),
    conversationPrompt: cleanText(value.conversationPrompt || value.contextPrompt, 240),
    conversationRole: cleanText(value.conversationRole, 24).toLowerCase(),
    conversationModality: ['chat', 'voice'].includes(cleanText(value.conversationModality, 16).toLowerCase())
      ? cleanText(value.conversationModality, 16).toLowerCase()
      : provenance === 'conversation'
        ? (value.voiceSessionId || value.sourceModality === 'voice' ? 'voice' : 'chat')
        : '',
    contentBinding: provenance === 'course' ? {
      kind: cleanText(value.contentBinding?.kind, 40),
      contentId: cleanText(value.contentBinding?.contentId, 120),
      conceptId: cleanText(value.contentBinding?.conceptId, 120),
      contentVersion: cleanText(value.contentBinding?.contentVersion, 40),
    } : null,
  };
}

function authoritativeRowsForMode(mode, signals = {}) {
  const due = Array.isArray(signals.dueItems) ? signals.dueItems : [];
  const topic = Array.isArray(signals.topicItems) ? signals.topicItems : [];
  const weak = Array.isArray(signals.weakItems) ? signals.weakItems : [];
  const conversations = Array.isArray(signals.conversationItems) ? signals.conversationItems : [];
  const saved = Array.isArray(signals.savedItems) ? signals.savedItems : [];
  if (['chat-quest', 'echo-rush', 'roleplay-replies'].includes(mode)) {
    return [...conversations, ...weak, ...topic, ...due, ...saved];
  }
  if (['sentence', 'grammar-fix', 'cloze-rush'].includes(mode)) {
    return [...weak, ...topic, ...due, ...saved, ...conversations];
  }
  if (GAME_AUDIO_MODES.has(mode)) {
    return [...due, ...conversations, ...weak, ...topic, ...saved];
  }
  return [...due, ...weak, ...topic, ...saved, ...conversations];
}

function challengeCandidates(
  language,
  signals = {},
  mode = 'image-quest',
  { nativeLanguage = 'es', level = DEFAULT_LEVEL, topicId = '' } = {},
) {
  const rows = authoritativeRowsForMode(mode, signals);
  for (const [word, nativeTranslation, icon, sentence] of starterRowsForPair(language, nativeLanguage)) {
    rows.push({
      word,
      nativeTranslation,
      icon,
      sentence,
      source: 'starter',
      provenance: 'curated',
      level: 'A0',
    });
  }

  return rows.map((row, index) => normalizeChallengeRow(
    row,
    index,
    language,
    row?.source || 'starter',
    {
      level,
      topicId,
      nativeLanguage,
    },
  )).filter(Boolean);
}

function selectionBucket(item = {}) {
  if (item.provenance === 'course') return 'course';
  if (item.provenance === 'saved') return 'saved';
  if (item.provenance === 'curated') return 'curated';
  return 'adaptive';
}

function selectionPriority(mode, item = {}) {
  const provenance = cleanText(item.provenance, 24).toLowerCase();
  const order = ['chat-quest', 'roleplay-replies'].includes(mode)
    ? ['conversation', 'course', 'repair', 'due', 'saved', 'curated']
    : ['course', 'repair', 'due', 'conversation', 'saved', 'curated'];
  const index = order.indexOf(provenance);
  return index >= 0 ? index : order.length;
}

function challengeIdentity(item = {}) {
  return normalizeAnswer(item.word || item.lemma || item.answer || item.sentence);
}

function preferEligibleDuplicate(mode, current, candidate) {
  if (!current) return candidate;
  return selectionPriority(mode, candidate) < selectionPriority(mode, current)
    ? candidate
    : current;
}

function stratifiedChallengeRows(rows = [], {
  mode = 'image-quest',
  seed = '',
  limit = GAME_CHALLENGE_DECK_SIZE,
} = {}) {
  const byIdentity = new Map();
  for (const item of rows) {
    const identity = challengeIdentity(item);
    if (!identity) continue;
    byIdentity.set(identity, preferEligibleDuplicate(mode, byIdentity.get(identity), item));
  }

  const buckets = new Map([
    ['course', []],
    ['adaptive', []],
    ['saved', []],
    ['curated', []],
  ]);
  for (const item of byIdentity.values()) {
    buckets.get(selectionBucket(item))?.push(item);
  }
  const order = ['chat-quest', 'roleplay-replies'].includes(mode)
    ? ['adaptive', 'course', 'saved', 'curated']
    : ['course', 'adaptive', 'saved', 'curated'];
  const shuffled = new Map(order.map((bucket) => [
    bucket,
    deterministicShuffle(buckets.get(bucket) || [], `${seed}:${mode}:${bucket}`),
  ]));
  const selected = [];
  while (selected.length < limit) {
    let added = false;
    for (const bucket of order) {
      const next = shuffled.get(bucket)?.shift();
      if (!next) continue;
      selected.push(next);
      added = true;
      if (selected.length >= limit) break;
    }
    if (!added) break;
  }
  return selected;
}

function challengeDeck(
  language,
  signals = {},
  mode = 'image-quest',
  context = {},
) {
  const candidates = challengeCandidates(language, signals, mode, context);
  return stratifiedChallengeRows(candidates, {
    mode,
    seed: `deck:${language}:${context.nativeLanguage || ''}:${context.level || ''}:${context.topicId || ''}`,
    limit: GAME_CHALLENGE_DECK_SIZE,
  });
}

function timestampMs(value) {
  return value?.toMillis?.()
    ?? value?.getTime?.()
    ?? (Number.isFinite(Number(value)) ? Number(value) : 0);
}

function snapshotRows(snapshot) {
  return (snapshot?.docs || []).map((doc) => ({
    id: doc.id,
    ...(doc.data?.() || {}),
  }));
}

function phrasesFromText(value = '', limit = 8) {
  const text = cleanText(value, 1200);
  if (!text) return [];
  const candidates = text
    .split(/[\r\n.!?。！？]+/u)
    .map((part) => cleanText(part, 160))
    .filter((part) => part.length >= 3);
  return (candidates.length ? candidates : [cleanText(text, 160)]).slice(0, limit);
}

function weakRowsFromSummary(summary = {}, savedItems = []) {
  const savedByWord = new Map(savedItems.map((item) => [normalizeAnswer(item.word || item.lemma), item]));
  const values = [];
  for (const entry of Array.isArray(summary?.recent) ? summary.recent : []) {
    for (const item of Array.isArray(entry?.weakItems) ? entry.weakItems : []) values.push(item);
  }
  const seen = new Set();
  return values.map((value) => {
    const word = cleanText(value, 120);
    const key = normalizeAnswer(word);
    if (!key || seen.has(key)) return null;
    seen.add(key);
    return { ...(savedByWord.get(key) || {}), word, source: 'error', provenance: 'repair' };
  }).filter(Boolean).slice(0, 12);
}

function matchesTargetScript(value = '', language = 'en') {
  const text = cleanText(value, 240);
  if (!text || !/\p{L}/u.test(text)) return false;
  if (language === 'ar') return /\p{Script=Arabic}/u.test(text);
  if (language === 'hi') return /\p{Script=Devanagari}/u.test(text);
  if (language === 'ru') return /\p{Script=Cyrillic}/u.test(text);
  if (language === 'ko') return /\p{Script=Hangul}/u.test(text);
  if (language === 'ja') return /[\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Han}]/u.test(text);
  if (language === 'zh') return /\p{Script=Han}/u.test(text);
  return /\p{Script=Latin}/u.test(text);
}

function isPracticeConversationText(value = '', language = 'en') {
  const text = cleanText(value, 240);
  if (text.length < 3 || text.length > 180 || !matchesTargetScript(text, language)) return false;
  if (/https?:\/\/|www\.|\b[\w.+-]+@[\w.-]+\.[a-z]{2,}\b/i.test(text)) return false;
  if (/^[\[{].*[\]}]$/s.test(text)) return false;
  if (/^(summary|feedback|correction|translation|system|assistant|user)\s*:/i.test(text)) return false;
  return true;
}

async function recentConversationRows(uid, language, conversations = []) {
  const base = trackCollectionPath(uid, language, 'conversations');
  const selected = conversations.slice(0, 4);
  const messageSnapshots = await Promise.all(selected.map((conversation) => db()
    .collection(`${base}/${conversation.id}/messages`)
    .orderBy('ts', 'desc')
    .limit(6)
    .get()
    .catch(() => null)));
  const rows = [];
  for (const [index, conversation] of selected.entries()) {
    const messages = snapshotRows(messageSnapshots[index])
      .filter((message) => ['user', 'assistant'].includes(String(message.role || '').toLowerCase()))
      .filter((message) => message.deleted !== true && message.hidden !== true && message.moderated !== true)
      .filter((message) => {
        const declaredLanguage = cleanText(
          message.targetLanguage || message.language || message.lang,
          8,
        ).toLowerCase();
        return !declaredLanguage || declaredLanguage === language;
      })
      .map((message) => ({
        ...message,
        role: String(message.role || '').toLowerCase(),
        text: phrasesFromText(message.content, 1)[0] || '',
      }))
      .filter((message) => isPracticeConversationText(message.text, language))
      .sort((a, b) => timestampMs(a.ts || a.createdAt) - timestampMs(b.ts || b.createdAt));
    for (let messageIndex = 1; messageIndex < messages.length; messageIndex += 1) {
      const previous = messages[messageIndex - 1];
      const current = messages[messageIndex];
      if (previous.role === current.role) continue;
      rows.push({
        word: current.text,
        lemma: current.text,
        sentence: current.text,
        nativeTranslation: '',
        conversationPrompt: previous.text,
        conversationRole: current.role,
        conversationModality: (
          previous.source === 'voice' || previous.voiceSessionId
          || current.source === 'voice' || current.voiceSessionId
          || conversation.source === 'voice' || conversation.mode === 'voice'
        ) ? 'voice' : 'chat',
        conversationIdHash: stableHash(conversation.id || `conversation-${index}`),
        source: 'conversation',
        provenance: 'conversation',
      });
    }
  }
  const seen = new Set();
  return rows.map((row, index) => {
    const key = `${normalizeAnswer(row.conversationPrompt)}:${normalizeAnswer(row.sentence)}`;
    if (!key || seen.has(key)) return null;
    seen.add(key);
    return {
      ...row,
      conversationOrder: index,
    };
  }).filter(Boolean).slice(0, 12);
}

async function currentCourseTopicId({ uid, language, level, profile, courseContext, activitySummary }) {
  if (courseContext?.creditAuthorized === true && courseContext.topicId) return courseContext.topicId;
  try {
    const { plan } = await readPlanForTrack({
      uid,
      language,
      level,
      profile,
      allowUnscopedLegacy: false,
    });
    if (!plan) return '';
    const base = `users/${uid}/languageTracks/${language}`;
    // Document-id order keeps the bound deterministic without requiring an
    // updatedAt field on every row; any realistic course fits well below the
    // ceiling, and the cap stops a runaway collection from driving reads.
    const [lessonProgress, curriculumProgress] = await Promise.all([
      db().collection(`${base}/lessonProgress`).orderBy(FieldPath.documentId()).limit(250).get().catch(() => null),
      db().collection(`${base}/curriculumProgress`).orderBy(FieldPath.documentId()).limit(250).get().catch(() => null),
    ]);
    const courseState = buildCourseState({
      plan,
      lessonProgress: snapshotRows(lessonProgress),
      curriculumProgress: snapshotRows(curriculumProgress),
      activitySummary,
    });
    return topicById(courseState.currentTopicId)?.topicId || '';
  } catch {
    return '';
  }
}

function authoritativeCourseRows({ language, nativeLanguage, level, topicId } = {}) {
  if (!language || !nativeLanguage || !level || !topicId) return [];
  try {
    const targetPack = buildCoursePackV3({ language, level });
    const nativePack = buildCoursePackV3({ language: nativeLanguage, level });
    const targetChapter = targetPack.chapters?.find((chapter) => chapter.topicId === topicId);
    const nativeChapter = nativePack.chapters?.find((chapter) => chapter.topicId === topicId);
    if (!targetChapter || !nativeChapter) return [];
    const nativeByConcept = new Map((nativeChapter.vocabulary || [])
      .map((item) => [String(item.conceptId || ''), item])
      .filter(([conceptId]) => conceptId));
    return (targetChapter.vocabulary || []).map((item, index) => {
      const nativeItem = nativeByConcept.get(String(item.conceptId || ''))
        || nativeChapter.vocabulary?.[index]
        || null;
      const word = cleanText(item.surface, 120);
      const sentence = cleanText(item.example || item.audioText, 240);
      const nativeTranslation = cleanText(nativeItem?.surface, 180);
      if (!word || !sentence || !nativeTranslation) return null;
      return {
        word,
        lemma: word,
        sentence,
        nativeTranslation,
        nativeLanguage,
        source: 'topic',
        provenance: 'course',
        topicId,
        level,
        contentBinding: {
          kind: 'course_vocabulary',
          contentId: cleanText(item.id, 120),
          conceptId: cleanText(item.conceptId, 120),
          contentVersion: cleanText(targetPack.contentVersion, 40),
        },
      };
    }).filter(Boolean).slice(0, 12);
  } catch {
    return [];
  }
}

async function readAuthoritativeChallengeSignals({
  uid,
  language,
  nativeLanguage = 'es',
  level,
  profile,
  courseContext,
} = {}) {
  const vocabPath = trackCollectionPath(uid, language, 'vocab');
  const conversationPath = trackCollectionPath(uid, language, 'conversations');
  const [vocabSnapshot, activitySummarySnapshot, conversationSnapshot] = await Promise.all([
    db().collection(vocabPath).limit(200).get().catch(() => null),
    db().doc(trackSubdocPath(uid, language, 'activitySummary', 'current')).get().catch(() => null),
    db().collection(conversationPath).orderBy('updatedAt', 'desc').limit(8).get().catch(() => null),
  ]);
  const now = Date.now();
  const savedItems = snapshotRows(vocabSnapshot)
    .filter((item) => item.archived !== true)
    .map((item) => ({
      ...item,
      word: item.word || item.lemma,
      sentence: item.exampleSentence || item.sentence || item.word || item.lemma,
      source: 'vocab',
      provenance: 'saved',
    }))
    .filter((item) => cleanText(item.word, 120));
  const activitySummary = activitySummarySnapshot?.exists
    ? (activitySummarySnapshot.data?.() || {})
    : {};
  const topicId = await currentCourseTopicId({
    uid,
    language,
    level,
    profile,
    courseContext,
    activitySummary,
  });
  const topicItems = topicId
    ? [
        ...authoritativeCourseRows({ language, nativeLanguage, level, topicId }),
        ...savedItems.filter((item) => String(item.topicId || '') === topicId)
          .map((item) => ({ ...item, source: 'topic', provenance: 'course' })),
      ]
    : [];
  const dueItems = savedItems
    .filter((item) => {
      const dueAt = timestampMs(item.nextDueAt);
      return dueAt > 0 && dueAt <= now;
    })
    .sort((a, b) => timestampMs(a.nextDueAt) - timestampMs(b.nextDueAt))
    .map((item) => ({ ...item, source: 'due', provenance: 'due' }));
  const conversations = snapshotRows(conversationSnapshot);
  return {
    topicId,
    topicItems,
    dueItems,
    weakItems: weakRowsFromSummary(activitySummary, savedItems),
    conversationItems: await recentConversationRows(uid, language, conversations),
    savedItems,
  };
}

function targetSpan(sentence = '', word = '', language = 'en') {
  const source = cleanText(sentence, 240);
  const target = cleanText(word, 120);
  if (!source || !target) return null;
  if (['ja', 'zh', 'ko'].includes(language)) {
    const index = source.toLocaleLowerCase(language).indexOf(target.toLocaleLowerCase(language));
    return index < 0 ? null : { index, length: target.length };
  }
  const escaped = target.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const match = new RegExp(`(?<![\\p{L}\\p{N}])${escaped}(?![\\p{L}\\p{N}])`, 'iu').exec(source);
  return match ? { index: match.index, length: match[0].length } : null;
}

function clozeSentence(sentence = '', word = '', language = 'en') {
  const source = cleanText(sentence, 240);
  const span = targetSpan(source, word, language);
  if (!span) return `${source} ____`.trim();
  return `${source.slice(0, span.index)}____${source.slice(span.index + span.length)}`.trim();
}

function uniqueOptions(answer, candidates = [], seed = '') {
  const seen = new Set([normalizeAnswer(answer)]);
  const options = [answer];
  for (const candidate of deterministicShuffle(candidates, seed)) {
    const text = cleanText(candidate, 240);
    const key = normalizeAnswer(text);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    options.push(text);
    if (options.length >= 4) break;
  }
  return deterministicShuffle(options, `${seed}:options`);
}

function bridgeRows(phrases = [], language = 'en') {
  const seen = new Set();
  return (Array.isArray(phrases) ? phrases : [])
    .map((phrase, index) => {
      const text = cleanText(typeof phrase === 'string' ? phrase : phrase?.text, 160);
      const key = normalizeAnswer(text);
      if (!key || seen.has(key)) return null;
      seen.add(key);
      return normalizeChallengeRow({
        word: text,
        sentence: text,
        nativeTranslation: cleanText(phrase?.nativeTranslation, 180),
        source: 'conversation',
      }, index, language, 'conversation');
    })
    .filter(Boolean)
    .slice(0, 8);
}

function sentenceContainsWord(sentence = '', word = '', language = 'en') {
  const source = normalizeAnswer(sentence);
  const target = normalizeAnswer(word);
  return Boolean(source && target && source !== target && targetSpan(sentence, word, language));
}

function sentenceVariants(sentence = '', seed = '') {
  const source = cleanText(sentence, 240);
  if (!source) return [];
  const tokens = source.split(/\s+/u).filter(Boolean);
  const variants = [];
  if (tokens.length >= 3) {
    const index = Number.parseInt(stableHash(seed), 36) % (tokens.length - 1);
    const swapped = [...tokens];
    [swapped[index], swapped[index + 1]] = [swapped[index + 1], swapped[index]];
    variants.push(swapped.join(' '));
    variants.push(tokens.filter((_, tokenIndex) => tokenIndex !== index).join(' '));
    variants.push([...tokens.slice(0, index + 1), tokens[index], ...tokens.slice(index + 1)].join(' '));
  } else {
    const chars = [...source];
    if (chars.length >= 4) {
      const index = Number.parseInt(stableHash(seed), 36) % (chars.length - 1);
      const swapped = [...chars];
      [swapped[index], swapped[index + 1]] = [swapped[index + 1], swapped[index]];
      variants.push(swapped.join(''));
      variants.push(chars.filter((_, charIndex) => charIndex !== index).join(''));
      variants.push([...chars.slice(0, index + 1), chars[index], ...chars.slice(index + 1)].join(''));
    }
  }
  return [...new Set(variants.map((value) => cleanText(value, 240)))]
    .filter((value) => value && normalizeAnswer(value) !== normalizeAnswer(source));
}

function validateGeneratedChallengeItem(item = {}) {
  if (!item.id || !item.answer || !item.responseType || !item.provenance) return false;
  if (item.requiresAudio === true && !item.audioText) return false;
  if (item.responseType !== 'typed_recall') {
    const options = Array.isArray(item.options) ? item.options : [];
    if (options.length < 2) return false;
    if (options.filter((option) => normalizeAnswer(option) === normalizeAnswer(item.answer)).length !== 1) return false;
  }
  if (['context', 'cloze-rush'].includes(item.mode) && !String(item.prompt || '').includes('____')) return false;
  if (item.mode === 'grammar-fix'
    && (!item.prompt || normalizeAnswer(item.prompt) === normalizeAnswer(item.answer))) return false;
  if (['chat-quest', 'roleplay-replies'].includes(item.mode)
    && (item.provenance !== 'conversation' || !item.prompt)) return false;
  return true;
}

function generatedChallengeItem(mode, row, pool, index, seed) {
  const authoredRows = pool.filter((entry) => entry.hasAuthoredSentence === true);
  const sentencePool = authoredRows.map((entry) => entry.sentence).filter(Boolean);
  const wordPool = pool.map((entry) => entry.word).filter(Boolean);
  const translationPool = pool.map((entry) => entry.nativeTranslation).filter(Boolean);
  let answer = row.word;
  let prompt = row.nativeTranslation;
  let candidates = wordPool;
  let promptKind = 'meaning_choice';
  let responseType = GAME_AUDIO_MODES.has(mode) ? 'listen_choice' : 'choice';

  if (mode === 'context' || mode === 'cloze-rush') {
    if (!row.hasAuthoredSentence || !sentenceContainsWord(row.sentence, row.word, row.language)) return null;
    prompt = clozeSentence(row.sentence, row.word, row.language);
    promptKind = mode === 'context' ? 'context_cloze' : 'sentence_cloze';
  } else if (mode === 'listening') {
    if (!row.hasAuthoredSentence || !row.hasNativeTranslation) return null;
    answer = row.nativeTranslation;
    prompt = '';
    candidates = translationPool;
    promptKind = 'audio_meaning';
  } else if (mode === 'chat-quest' || mode === 'roleplay-replies') {
    if (row.provenance !== 'conversation'
        || row.conversationModality !== 'chat'
        || !row.conversationPrompt
        || !row.hasAuthoredSentence) return null;
    answer = row.sentence;
    prompt = row.conversationPrompt;
    candidates = sentencePool;
    promptKind = mode === 'chat-quest' ? 'conversation_reply' : 'roleplay_reply';
  } else if (mode === 'grammar-fix') {
    if (!row.hasAuthoredSentence) return null;
    const variants = sentenceVariants(row.sentence, `${seed}:${index}`);
    if (variants.length < 2) return null;
    answer = row.sentence;
    prompt = variants[0];
    candidates = [...variants, ...sentencePool];
    promptKind = 'grammar_repair';
  } else if (['echo-rush', 'sound-check', 'beat-builder'].includes(mode)) {
    if (!row.hasAuthoredSentence) return null;
    if (mode === 'echo-rush' && row.provenance === 'conversation' && row.conversationModality !== 'voice') return null;
    answer = row.sentence;
    prompt = row.nativeTranslation || '';
    const variants = sentenceVariants(row.sentence, `${seed}:${mode}:${index}`);
    candidates = ['sound-check', 'beat-builder'].includes(mode)
      ? [...variants, ...sentencePool]
      : sentencePool;
    promptKind = mode === 'sound-check'
      ? 'audio_discrimination'
      : mode === 'beat-builder'
        ? 'rhythm_order'
        : 'audio_phrase_choice';
  } else if (mode === 'dictation-dash') {
    if (!row.hasAuthoredSentence) return null;
    answer = row.sentence;
    prompt = '';
    candidates = [];
    promptKind = 'audio_dictation';
    responseType = 'typed_recall';
  } else {
    return null;
  }
  const id = `round-${mode}-${index}-${stableHash(`${seed}:${answer}`)}`;
  const item = {
    id,
    mode,
    responseType,
    promptKind,
    prompt: cleanText(prompt, 240),
    answer: cleanText(answer, 240),
    acceptedAnswers: [cleanText(answer, 240)],
    options: responseType === 'typed_recall'
      ? []
      : uniqueOptions(answer, candidates, `${seed}:${mode}:${index}`),
    word: row.word,
    lemma: row.lemma || row.word,
    sentence: row.sentence,
    nativeTranslation: row.nativeTranslation,
    audioText: row.sentence || row.word,
    explanation: cleanText(mode === 'grammar-fix' ? row.sentence : (row.nativeTranslation || row.sentence), 240),
    source: row.source,
    provenance: row.provenance,
    level: row.level,
    topicId: row.topicId,
    contentBinding: row.contentBinding || null,
    assessmentSkill: gameSkillForMode(mode),
    evidenceRequired: gameLearningProfileForMode(mode).evidenceRequired,
    requiresAudio: GAME_AUDIO_MODES.has(mode),
  };
  return validateGeneratedChallengeItem(item) ? item : null;
}

function publicGameItem(item = {}) {
  return {
    id: item.id,
    mode: item.mode,
    responseType: item.responseType,
    prompt: item.prompt,
    options: item.options,
    nativeTranslation: normalizeAnswer(item.nativeTranslation) === normalizeAnswer(item.answer)
      ? ''
      : item.nativeTranslation,
    source: item.source,
    provenance: item.provenance,
    promptKind: item.promptKind,
    assessmentSkill: item.assessmentSkill,
    evidenceRequired: item.evidenceRequired,
    level: item.level,
    topicId: item.topicId || null,
    contentBinding: item.contentBinding || null,
    requiresAudio: item.requiresAudio === true,
    audioAvailable: item.requiresAudio === true,
  };
}

function canonicalRequiredAnswers(mode, itemCount = 0) {
  const configured = Number(GAME_REQUIRED_ANSWERS[mode] || GAME_CHALLENGE_ITEM_COUNT);
  return Math.max(1, Math.min(configured, Math.max(1, Number(itemCount) || 0)));
}

function buildGameChallenge({
  signals = {},
  language,
  nativeLanguage = 'es',
  level = DEFAULT_LEVEL,
  topicId = '',
  mode,
  curriculum,
  seed,
}) {
  const candidates = challengeCandidates(language, signals, mode, {
    nativeLanguage,
    level,
    topicId,
  });
  const sourcePool = deterministicShuffle(candidates, `${seed}:${mode}:candidate-pool`);
  const eligibleGeneratedItems = GENERATED_GAME_MODES.has(mode)
    ? sourcePool
      .map((row, index) => generatedChallengeItem(mode, row, sourcePool, index, seed))
      .filter(Boolean)
    : [];
  // Establish mode compatibility across the full authoritative pool before
  // applying a cap. Saved single-word rows must not hide usable course or
  // curated sentences that occur later in the source list.
  const privateItems = GENERATED_GAME_MODES.has(mode)
    ? stratifiedChallengeRows(eligibleGeneratedItems, {
      mode,
      seed: `${seed}:${mode}:eligible`,
      limit: GAME_CHALLENGE_ITEM_COUNT,
    })
    : stratifiedChallengeRows(candidates, {
      mode,
      seed: `${seed}:${mode}:deck`,
      limit: GAME_CHALLENGE_DECK_SIZE,
    }).map((row) => ({
        ...row,
        answer: row.word,
        acceptedAnswers: [row.word],
        responseType: mode === 'sentence' ? 'sentence' : (mode === 'memory' ? 'pair' : 'choice'),
        assessmentSkill: gameSkillForMode(mode),
        evidenceRequired: gameLearningProfileForMode(mode).evidenceRequired,
        requiresAudio: GAME_AUDIO_MODES.has(mode),
      }));
  const deck = GENERATED_GAME_MODES.has(mode) ? [] : privateItems;
  const selectedRows = privateItems.length ? privateItems : deck;
  const provenanceCounts = selectedRows.reduce((counts, item) => {
    const provenance = GAME_PROVENANCE.has(item.provenance) ? item.provenance : 'curated';
    counts[provenance] = (counts[provenance] || 0) + 1;
    return counts;
  }, {});
  const provenance = selectedRows.find((item) => GAME_PROVENANCE.has(item.provenance))?.provenance
    || 'curated';
  const hasConversation = selectedRows.some((item) => item.provenance === 'conversation');
  const source = hasConversation && ['chat-quest', 'roleplay-replies'].includes(mode)
    ? 'chat'
    : hasConversation && mode === 'echo-rush'
      ? 'voice'
      : 'games';
  return {
    privateItems,
    publicDeck: GENERATED_GAME_MODES.has(mode)
      ? []
      : deck.map(({ acceptedAnswers, answer, ...item }) => item),
    publicItems: GENERATED_GAME_MODES.has(mode) ? privateItems.map(publicGameItem) : [],
    source,
    provenance,
    provenanceCounts,
    requiredAnswers: canonicalRequiredAnswers(mode, GENERATED_GAME_MODES.has(mode)
      ? privateItems.length
      : deck.length),
  };
}

function summarizeGames(raw = {}) {
  const runs = clampInt(raw.runs, 0, 999999);
  const totalScore = clampInt(raw.totalScore, 0, Number.MAX_SAFE_INTEGER);
  const daily = raw.daily?.day ? raw.daily : emptyDailyStats();
  return {
    runs,
    totalScore,
    arcadeLevel: arcadeLevel(totalScore, runs),
    bestScores: raw.bestScores || {},
    modeRuns: raw.modeRuns || {},
    betaModeRuns: raw.betaModeRuns || {},
    betaRuns: clampInt(raw.betaRuns, 0, 999999),
    missionsCompleted: clampInt(raw.missionsCompleted, 0, 999999),
    perfectRuns: clampInt(raw.perfectRuns, 0, 999999),
    daily,
  };
}

async function readProfile(uid) {
  const snap = await db().doc(`users/${uid}/gameProfile/public`).get();
  return normalizePublicProfile(snap.exists ? snap.data() : defaultPublicProfile(uid), uid);
}

async function readRankingPreview({ language, mode = 'all', uid }) {
  const week = weekKeyForDate();
  const bucket = rankingBucketId({ week, language, mode });
  const snap = await db()
    .collection(`gameRankings/${bucket}/rows`)
    .where('publicRankingsEnabled', '==', true)
    .orderBy('score', 'desc')
    .limit(10)
    .get();
  let meRank = null;
  // Keep the row-level check as defense in depth. The query is already
  // bounded to opted-in rows, so this never fans out into profile reads.
  const consented = (snap.docs || [])
    .filter((doc) => doc.data()?.publicRankingsEnabled === true)
    .map((doc) => ({ id: doc.id, ...(doc.data() || {}) }));
  const items = sortRankingRows(consented).slice(0, 10).map((row, index) => {
    if (row.id === uid) meRank = index + 1;
    return sanitizeRankingRow(row, index + 1);
  });
  return { week, items, meRank };
}

async function writeRankingRows({ uid, profile, run, language }) {
  if (!profile.publicRankingsEnabled) return { skipped: true };
  const week = weekKeyForDate();
  const targets = ['all', run.mode];
  const results = await Promise.all(targets.map(async (mode) => {
    const bucket = rankingBucketId({ week, language, mode });
    const ref = db().doc(`gameRankings/${bucket}/rows/${uid}`);
    const markerId = `${uid}-${stableHash(run.runId)}`;
    const markerRef = db().doc(`gameRankings/${bucket}/processedRuns/${markerId}`);
    const result = await db().runTransaction(async (tx) => {
      // All reads occur before writes. Reading the current profile in the same
      // transaction makes an opt-out conflict retry and then fail closed.
      const [markerSnap, snap, profileSnap] = await Promise.all([
        tx.get(markerRef),
        tx.get(ref),
        tx.get(db().doc(`users/${uid}/gameProfile/public`)),
      ]);
      if (markerSnap.exists) return { replay: true };
      if (!profileSnap.exists || profileSnap.data()?.publicRankingsEnabled !== true) {
        return { replay: false, consentRevoked: true };
      }
      const currentProfile = normalizePublicProfile(profileSnap.data(), uid);
      const prev = snap.exists ? (snap.data() || {}) : {};
      const nextScore = Math.max(clampInt(prev.score, 0, 99999), run.score);
      tx.set(ref, {
        handle: currentProfile.handle,
        avatarKey: currentProfile.avatarKey,
        publicRankingsEnabled: true,
        score: nextScore,
        accuracy: run.score >= nextScore ? run.accuracy : clampInt(prev.accuracy, 0, 100),
        combo: Math.max(clampInt(prev.combo, 0, 999), run.combo),
        runCount: clampInt(prev.runCount, 0, 999999) + 1,
        language,
        mode,
        week,
        updatedAt: FieldValue.serverTimestamp(),
      }, { merge: true });
      tx.set(markerRef, {
        runIdHash: stableHash(run.runId),
        processedAt: FieldValue.serverTimestamp(),
      }, { merge: false });
      recordExternalRefInTransaction(tx, uid, {
        path: ref.path,
        kind: 'game_ranking',
        metadata: { bucket, mode, language },
      });
      return { replay: false };
    });
    return result;
  }));
  return { skipped: false, results };
}

async function handleState(req, res, user, url) {
  const requestedLanguage = url.searchParams.get('language') || url.searchParams.get('targetLanguage');
  if (hasInvalidLanguage(requestedLanguage)) {
    return jsonResponse(res, 400, { error: 'invalid_language' }, corsHeaders(req));
  }
  const resolvedTrack = await ensureLanguageTrack(user.uid, {
    targetLanguage: requestedLanguage || undefined,
  }, {
    level: DEFAULT_LEVEL, targetLanguage: 'en', nativeLanguage: 'es',
  }, { create: false, activate: false });
  const language = normalizeGameLanguage(resolvedTrack.targetLanguage);
  // No ranking read here: the client fetches /api/game-rankings itself, so a
  // leaderboard projection on state doubled the same Firestore query on every
  // arcade mount.
  const [summarySnap, profile] = await Promise.all([
    db().doc(trackSubdocPath(user.uid, language, 'games', 'summary')).get(),
    readProfile(user.uid),
  ]);
  const summary = summarizeGames(summarySnap.exists ? summarySnap.data() : {});
  // Missions must roll at the learner's local midnight — the same boundary
  // streaks use — not on the first run of the UTC day. Without this the
  // panel kept showing yesterday's completed missions after midnight.
  const tzOffset = await resolveTzOffset(user.uid);
  const today = localDayKey(tzOffset);
  if (summary.daily?.day !== today) {
    summary.daily = emptyDailyStats(today);
  }
  return jsonResponse(res, 200, {
    language,
    nativeLanguage: resolvedTrack.nativeLanguage,
    summary,
    missions: buildDailyMissions(summary.daily),
    publicProfile: profile,
  }, corsHeaders(req));
}

async function handleProfile(req, res, user) {
  const body = await readBody(req);
  if (body.publicRankingsEnabled !== true && body.publicRankingsEnabled !== false) {
    return jsonResponse(res, 400, { error: 'ranking_consent_required' }, corsHeaders(req));
  }
  const profile = normalizePublicProfile({
    handle: sanitizePublicHandle(body.handle),
    avatarKey: body.avatarKey,
    publicRankingsEnabled: body.publicRankingsEnabled === true,
  }, user.uid);
  await db().doc(`users/${user.uid}/gameProfile/public`).set({
    ...profile,
    updatedAt: FieldValue.serverTimestamp(),
  }, { merge: true });
  if (!profile.publicRankingsEnabled) {
    // The awaited false write is the concurrency barrier: ranking writers
    // transactionally read this profile, so an in-flight true read conflicts
    // and retries without recreating a public row. Atomic row/external-ref
    // writes make the following cleanup inventory complete for committed rows.
    const refs = (await listExternalRefs(user.uid))
      .filter((entry) => entry.kind === 'game_ranking' && /^gameRankings\/[^/]+\/rows\/[^/]+$/.test(entry.path));
    // Each tracked ranking consumes two batch deletes (row + external ref).
    // Stay below Firestore's 500-write batch ceiling with room for evolution.
    for (let index = 0; index < refs.length; index += 200) {
      const batch = db().batch();
      for (const entry of refs.slice(index, index + 200)) {
        batch.delete(db().doc(entry.path));
        batch.delete(externalRefDoc(user.uid, entry.path));
      }
      await batch.commit();
    }
  }
  return jsonResponse(res, 200, { ok: true, publicProfile: profile }, corsHeaders(req));
}

async function handleStartRun(req, res, user) {
  const body = await readBody(req);
  if (hasInvalidLanguage(body.language || body.targetLanguage)) {
    return jsonResponse(res, 400, { error: 'invalid_language' }, corsHeaders(req));
  }
  const runId = String(body.runId || '').trim();
  const mode = normalizeGameMode(body.mode, '');
  if (!RUN_ID_RE.test(runId) || !isGameMode(mode)) {
    return jsonResponse(res, 400, { error: 'invalid_game_attempt' }, corsHeaders(req));
  }
  const resolved = await ensureLanguageTrack(user.uid, {
    targetLanguage: body.language || body.targetLanguage,
  }, {
    level: DEFAULT_LEVEL, targetLanguage: 'en', nativeLanguage: 'es',
  }, { create: true, activate: false });
  const language = normalizeGameLanguage(resolved.targetLanguage);
  const requestedCurriculum = normalizeCurriculumContext(body.curriculum || {
    topicId: body.topicId,
    lessonId: body.lessonId,
  }, { fallbackLevel: resolved.level });
  const requestDigest = gameStartRequestDigest({
    mode,
    curriculum: requestedCurriculum,
    input: body,
    track: resolved,
  });
  const compatibleRequestDigests = [gameStartRequestDigestV4({
    mode,
    curriculum: requestedCurriculum,
    input: body,
  })];
  const attemptId = gameAttemptId(user.uid, language, runId);
  const attemptRef = activityAttemptRef(user.uid, language, attemptId);
  const existingSnap = await attemptRef.get();
  if (existingSnap.exists) {
    const existing = assertMatchingGameStart(existingSnap.data(), {
      uid: user.uid, language, runId, mode, requestDigest,
      compatibleRequestDigests,
    });
    if (isLiveGameAttempt(existing)) {
      return jsonResponse(res, 200, gameStartResponse(existing, { replay: true }), corsHeaders(req));
    }
    // A stored attempt that is expired or already submitted can never be
    // completed. Replaying its challenge would hand the learner an
    // unsavable round, so answer with a fresh-run signal; the client
    // regenerates its runId and retries.
    return jsonResponse(res, 409, { error: 'game_run_stale', freshRun: true }, corsHeaders(req));
  }
  const seed = secureDigest(`game-seed\u0000${GAME_CHALLENGE_VERSION}\u0000${user.uid}\u0000${language}\u0000${runId}\u0000${mode}`);
  const courseContext = await resolveActivityCourseContext({
    uid: user.uid,
    language,
    trackLevel: resolved.level,
    profile: resolved.profile,
    input: { ...body, curriculum: requestedCurriculum },
    expectedQuestStep: 'retrieve',
    fallbackSource: 'games',
  });
  const curriculum = courseContext.creditAuthorized ? courseContext.curriculum : null;
  // A per-day snapshot of the authoritative challenge signals turns the
  // ~250-read signals scan (vocab page, activity summary, conversation
  // pages, progress scans) into one doc read for every start after the
  // first of the day. Course-credit starts require a topic match so the
  // bound rows can never contradict the fresh course context.
  const tzOffset = await resolveTzOffset(user.uid);
  const signalsDay = localDayKey(tzOffset);
  const signalsRef = db().doc(trackSubdocPath(user.uid, language, 'games', 'challengeSignals'));
  let challengeSignals = null;
  try {
    const cachedSignalsSnap = await signalsRef.get();
    const cachedSignals = cachedSignalsSnap.exists ? (cachedSignalsSnap.data() || {}) : null;
    const topicMismatch = courseContext.creditAuthorized === true
      && courseContext.topicId
      && cleanText(cachedSignals?.topicId, 120) !== cleanText(courseContext.topicId, 120);
    if (
      cachedSignals
      && cachedSignals.day === signalsDay
      && Number(cachedSignals.signalsVersion) === GAME_SIGNALS_VERSION
      && !topicMismatch
      && Array.isArray(cachedSignals.signals?.dueItems)
      && Array.isArray(cachedSignals.signals?.topicItems)
    ) {
      const rows = cachedSignals.signals;
      challengeSignals = {
        topicId: cleanText(cachedSignals.topicId, 120),
        topicItems: rows.topicItems,
        dueItems: rows.dueItems,
        weakItems: Array.isArray(rows.weakItems) ? rows.weakItems : [],
        conversationItems: Array.isArray(rows.conversationItems) ? rows.conversationItems : [],
        savedItems: [],
      };
    }
  } catch {}
  if (!challengeSignals) {
    challengeSignals = await readAuthoritativeChallengeSignals({
      uid: user.uid,
      language,
      nativeLanguage: resolved.nativeLanguage,
      level: resolved.level,
      profile: resolved.profile,
      courseContext,
    });
    signalsRef.set({
      day: signalsDay,
      signalsVersion: GAME_SIGNALS_VERSION,
      topicId: challengeSignals.topicId || '',
      signals: {
        topicItems: (challengeSignals.topicItems || []).slice(0, 24),
        dueItems: (challengeSignals.dueItems || []).slice(0, 24),
        weakItems: challengeSignals.weakItems || [],
        conversationItems: challengeSignals.conversationItems || [],
      },
      computedAt: FieldValue.serverTimestamp(),
    }, { merge: true }).catch(() => {});
  }
  const challenge = buildGameChallenge({
    signals: challengeSignals,
    language,
    nativeLanguage: resolved.nativeLanguage,
    level: resolved.level,
    topicId: challengeSignals.topicId,
    mode,
    curriculum,
    seed,
  });
  if (!challenge.privateItems.length
    || (GENERATED_GAME_MODES.has(mode) && challenge.privateItems.length < 2)) {
    throw Object.assign(new Error('game_content_unavailable'), {
      status: 422,
      detail: { mode, retryable: true },
    });
  }
  const beta = isBetaGameMode(mode);
  const publicChallenge = {
    seed,
    maxAnswers: 50,
    version: GAME_CHALLENGE_VERSION,
    scoringVersion: GAME_SCORING_VERSION,
    contentContractVersion: GAME_CHALLENGE_VERSION,
    generatorVersion: GAME_GENERATOR_VERSION,
    targetLanguage: language,
    nativeLanguage: resolved.nativeLanguage,
    level: resolved.level,
    topicId: challengeSignals.topicId || null,
    source: challenge.source,
    provenance: challenge.provenance,
    provenanceCounts: challenge.provenanceCounts,
    beta,
    rewardsEnabled: gameRewardsEnabled(mode, GAME_CHALLENGE_VERSION),
    assessmentSkill: gameSkillForMode(mode),
    requiresAudio: GAME_AUDIO_MODES.has(mode),
    requiredAnswers: challenge.requiredAnswers,
    courseBinding: courseContext.creditAuthorized ? {
      topicId: courseContext.topicId,
      lessonId: courseContext.lessonId,
      canDoId: courseContext.canDoId,
      courseRunId: courseContext.courseRunId,
      source: courseContext.source,
      questStep: courseContext.questStep,
    } : null,
    deck: challenge.publicDeck,
    items: challenge.publicItems,
  };
  const startedAtMs = Date.now();
  const createdAttempt = {
    attemptId,
    uid: user.uid,
    language,
    type: 'game',
    sourceId: runId,
    mode,
    items: challenge.privateItems,
    curriculum,
    metadata: {
      startedAtMs,
      maxScore: GAME_ATTEMPT_MAX_SCORE,
      seed,
      maxAnswers: 50,
      scoringVersion: GAME_SCORING_VERSION,
      contentContractVersion: GAME_CHALLENGE_VERSION,
      generatorVersion: GAME_GENERATOR_VERSION,
      targetLanguage: language,
      nativeLanguage: resolved.nativeLanguage,
      level: resolved.level,
      challengeSource: challenge.source,
      challengeProvenance: challenge.provenance,
      challengeProvenanceCounts: challenge.provenanceCounts,
      challengeTopicId: challengeSignals.topicId || null,
      beta,
      rewardsEnabled: gameRewardsEnabled(mode, GAME_CHALLENGE_VERSION),
      requiresAudio: GAME_AUDIO_MODES.has(mode),
      requiredAnswers: challenge.requiredAnswers,
      courseContext,
      startRequestDigest: requestDigest,
      publicChallenge,
    },
    answers: {},
    answerEvidence: [],
    answerReceipts: [],
    status: 'open',
    createdAt: FieldValue.serverTimestamp(),
    expiresAt: new Date(startedAtMs + ACTIVITY_ATTEMPT_TTL_MS),
  };
  const startResult = await db().runTransaction(async (tx) => {
    const snap = await tx.get(attemptRef);
    if (snap.exists) {
      const attempt = assertMatchingGameStart(snap.data(), {
        uid: user.uid, language, runId, mode, requestDigest,
        compatibleRequestDigests,
      });
      return { attempt, replay: true, stale: !isLiveGameAttempt(attempt) };
    }
    tx.create(attemptRef, createdAttempt);
    return { attempt: createdAttempt, replay: false, stale: false };
  });
  if (startResult.stale) {
    return jsonResponse(res, 409, { error: 'game_run_stale', freshRun: true }, corsHeaders(req));
  }
  return jsonResponse(
    res,
    startResult.replay ? 200 : 201,
    gameStartResponse(startResult.attempt, { replay: startResult.replay }),
    corsHeaders(req),
  );
}

async function handleGameEvidence(req, res, user) {
  const body = await readBody(req);
  if (hasInvalidLanguage(body.language || body.targetLanguage)) {
    return jsonResponse(res, 400, { error: 'invalid_language' }, corsHeaders(req));
  }
  const attemptId = cleanText(body.attemptId, 120);
  const itemId = cleanText(body.itemId, 120);
  const kind = cleanText(body.kind, 40);
  if (!attemptId || !itemId || kind !== 'audio_played') {
    return jsonResponse(res, 400, { error: 'invalid_game_evidence' }, corsHeaders(req));
  }
  const resolved = await ensureLanguageTrack(user.uid, {
    targetLanguage: body.language || body.targetLanguage,
  }, {
    level: DEFAULT_LEVEL, targetLanguage: 'en', nativeLanguage: 'es',
  }, { create: false, activate: false });
  const language = normalizeGameLanguage(resolved.targetLanguage);
  const ref = activityAttemptRef(user.uid, language, attemptId);
  const result = await db().runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    const attempt = assertOpenActivityAttempt(snap.exists ? snap.data() : null, {
      uid: user.uid, language, type: 'game',
    });
    const item = (Array.isArray(attempt.items) ? attempt.items : [])
      .find((candidate) => String(candidate?.id) === itemId);
    if (!item) throw Object.assign(new Error('invalid_game_trace_item'), { status: 400 });
    if (!GAME_AUDIO_MODES.has(attempt.mode)) {
      throw Object.assign(new Error('invalid_game_evidence'), { status: 400 });
    }
    if (Number(attempt.metadata?.scoringVersion || 0) >= 3
      && item.requiresAudio !== true) {
      throw Object.assign(new Error('invalid_game_evidence'), { status: 400 });
    }
    const evidence = attempt.evidence && typeof attempt.evidence === 'object'
      ? { ...attempt.evidence }
      : {};
    if (Number(attempt.metadata?.scoringVersion || 0) >= GAME_SERVER_TRACE_VERSION) {
      const issued = evidence.audioIssuedItems && typeof evidence.audioIssuedItems === 'object'
        ? evidence.audioIssuedItems
        : {};
      if (!issued[itemId]) {
        throw Object.assign(new Error('game_audio_route_required'), { status: 409 });
      }
    }
    const audioItems = evidence.audioItems && typeof evidence.audioItems === 'object'
      ? { ...evidence.audioItems }
      : {};
    if (audioItems[itemId]) {
      return { replay: true, playCount: Object.keys(audioItems).length };
    }
    audioItems[itemId] = Date.now();
    const next = {
      ...evidence,
      audioItems,
      audioPlayCount: Object.keys(audioItems).length,
      lastAudioAtMs: Date.now(),
      evidenceAuthority: Number(attempt.metadata?.scoringVersion || 0) >= GAME_SERVER_TRACE_VERSION
        ? 'playback_completed_after_game_audio_route'
        : (evidence.evidenceAuthority || 'client_playback_completed'),
    };
    tx.set(ref, { evidence: next, updatedAt: FieldValue.serverTimestamp() }, { merge: true });
    return { replay: false, playCount: next.audioPlayCount };
  });
  return jsonResponse(res, 200, { ok: true, ...result }, corsHeaders(req));
}

function expectedAnswerKind(attempt = {}, item = {}) {
  if (attempt.mode === 'memory' || item.responseType === 'pair') return 'pair';
  if (attempt.mode === 'sentence' || item.responseType === 'sentence') return 'sentence';
  if (item.responseType === 'typed_recall') return 'typed';
  return 'choice';
}

function compactAnswerEvidence(attempt = {}) {
  const items = Array.isArray(attempt.items) ? attempt.items : [];
  const itemIds = new Set(items.map((item) => String(item?.id || '')).filter(Boolean));
  const evidence = [];
  const seen = new Set();
  const append = (raw = {}) => {
    const itemId = String(raw.itemId || '');
    if (!itemIds.has(itemId) || seen.has(itemId)) return;
    const item = items.find((candidate) => String(candidate?.id || '') === itemId) || {};
    evidence.push({
      itemId,
      kind: cleanText(raw.kind || expectedAnswerKind(attempt, item), 20),
      attempts: clampInt(raw.attempts, 1, 9999),
      firstCorrect: raw.firstCorrect === true,
      finalCorrect: raw.finalCorrect === true,
      firstAnsweredAtMs: Math.max(0, Number(raw.firstAnsweredAtMs || 0)),
      lastAnsweredAtMs: Math.max(0, Number(raw.lastAnsweredAtMs || 0)),
    });
    seen.add(itemId);
  };

  for (const raw of Array.isArray(attempt.answerEvidence) ? attempt.answerEvidence : []) append(raw);

  // Backfill attempts created before compact evidence existed. Raw responses
  // remain capped, while this per-item summary is bounded by the challenge.
  const historyByItem = new Map();
  for (const row of Array.isArray(attempt.responseHistory) ? attempt.responseHistory : []) {
    const itemId = String(row?.itemId || '');
    if (!itemIds.has(itemId) || seen.has(itemId)) continue;
    const current = historyByItem.get(itemId) || {
      itemId,
      kind: row?.kind,
      attempts: 0,
      firstCorrect: row?.correct === true,
      finalCorrect: false,
      firstAnsweredAtMs: Number(row?.answeredAtMs || 0),
      lastAnsweredAtMs: 0,
    };
    current.attempts += 1;
    current.finalCorrect = current.finalCorrect || row?.correct === true;
    current.lastAnsweredAtMs = Number(row?.answeredAtMs || current.lastAnsweredAtMs || 0);
    historyByItem.set(itemId, current);
  }
  for (const row of historyByItem.values()) append(row);

  // The latest per-item answer is also challenge-bounded and keeps old V5
  // attempts completable when their earliest raw history rows were evicted.
  for (const [itemId, answer] of Object.entries(attempt.answers || {})) {
    if (seen.has(itemId)) continue;
    append({
      itemId,
      kind: answer?.kind,
      attempts: 1,
      firstCorrect: answer?.correct === true,
      finalCorrect: answer?.correct === true,
      firstAnsweredAtMs: answer?.answeredAtMs,
      lastAnsweredAtMs: answer?.answeredAtMs,
    });
  }
  return evidence.slice(0, itemIds.size);
}

function compactAnswerReceipts(attempt = {}) {
  const receipts = [];
  const seen = new Set();
  const append = (raw = {}) => {
    const requestIdDigest = /^[a-f0-9]{64}$/.test(String(raw?.requestIdDigest || ''))
      ? String(raw.requestIdDigest)
      : '';
    const fingerprint = /^[a-f0-9]{64}$/.test(String(raw?.fingerprint || ''))
      ? String(raw.fingerprint)
      : '';
    if (!requestIdDigest || !fingerprint || seen.has(requestIdDigest)) return;
    receipts.push({ requestIdDigest, fingerprint, correct: raw?.correct === true });
    seen.add(requestIdDigest);
  };
  for (const raw of Array.isArray(attempt.answerReceipts) ? attempt.answerReceipts : []) {
    append(raw);
    if (receipts.length >= GAME_ANSWER_RECEIPT_LIMIT) return receipts;
  }
  // Upgrade still-retained legacy history to compact receipts on the next
  // accepted answer without copying raw learner responses.
  for (const row of Array.isArray(attempt.responseHistory) ? attempt.responseHistory : []) {
    const requestId = cleanText(row?.requestId, 120);
    if (!requestId) continue;
    append({
      requestIdDigest: secureDigest(requestId),
      fingerprint: gameAnswerRequestFingerprint({
        itemId: row?.itemId,
        kind: row?.kind,
        response: row?.response,
      }),
      correct: row?.correct === true,
    });
    if (receipts.length >= GAME_ANSWER_RECEIPT_LIMIT) break;
  }
  return receipts;
}

async function handleGameAnswer(req, res, user) {
  const body = await readBody(req);
  if (hasInvalidLanguage(body.language || body.targetLanguage)) {
    return jsonResponse(res, 400, { error: 'invalid_language' }, corsHeaders(req));
  }
  const attemptId = cleanText(body.attemptId, 120);
  const itemId = cleanText(body.itemId, 120);
  const requestId = cleanText(body.requestId, 120);
  const kind = cleanText(body.kind || 'choice', 20);
  const response = cleanText(body.response, 500);
  if (!attemptId || !itemId || !RUN_ID_RE.test(requestId) || !response) {
    return jsonResponse(res, 400, { error: 'invalid_game_answer' }, corsHeaders(req));
  }
  const resolved = await ensureLanguageTrack(user.uid, {
    targetLanguage: body.language || body.targetLanguage,
  }, {
    level: DEFAULT_LEVEL, targetLanguage: 'en', nativeLanguage: 'es',
  }, { create: false, activate: false });
  const language = normalizeGameLanguage(resolved.targetLanguage);
  const ref = activityAttemptRef(user.uid, language, attemptId);
  const result = await db().runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    const attempt = assertOpenActivityAttempt(snap.exists ? snap.data() : null, {
      uid: user.uid, language, type: 'game',
    });
    const item = (Array.isArray(attempt.items) ? attempt.items : [])
      .find((candidate) => String(candidate?.id || '') === itemId);
    if (!item) throw Object.assign(new Error('invalid_game_trace_item'), { status: 400 });
    const expectedKind = expectedAnswerKind(attempt, item);
    if (kind !== expectedKind) {
      throw Object.assign(new Error('invalid_game_answer_kind'), { status: 400 });
    }
    const answers = attempt.answers && typeof attempt.answers === 'object'
      ? { ...attempt.answers }
      : {};
    const responseHistory = Array.isArray(attempt.responseHistory)
      ? [...attempt.responseHistory]
      : [];
    const answerReceipts = compactAnswerReceipts(attempt);
    const requestIdDigest = secureDigest(requestId);
    const requestFingerprint = gameAnswerRequestFingerprint({ itemId, kind, response });
    const priorReceipt = answerReceipts.find((entry) => entry.requestIdDigest === requestIdDigest);
    if (priorReceipt) {
      if (priorReceipt.fingerprint !== requestFingerprint) {
        throw Object.assign(new Error('game_answer_idempotency_conflict'), { status: 409 });
      }
      return {
        replay: true,
        correct: priorReceipt.correct === true,
        correctAnswer: String(item.answer || item.word || ''),
        explanation: String(item.explanation || item.nativeTranslation || ''),
      };
    }
    const priorRequest = responseHistory.find((entry) => entry?.requestId === requestId);
    if (priorRequest) {
      if (String(priorRequest.itemId || '') !== itemId
        || String(priorRequest.kind || '') !== kind
        || normalizeAnswer(priorRequest.response) !== normalizeAnswer(response)) {
        throw Object.assign(new Error('game_answer_idempotency_conflict'), { status: 409 });
      }
      return {
        replay: true,
        correct: priorRequest.correct === true,
        correctAnswer: String(item.answer || item.word || ''),
        explanation: String(item.explanation || item.nativeTranslation || ''),
      };
    }
    const prior = answers[itemId];
    const itemAttemptCount = responseHistory
      .filter((entry) => String(entry?.itemId || '') === itemId)
      .length;
    const generatedCorrectiveRetryAvailable = GENERATED_GAME_MODES.has(attempt.mode)
      && itemAttemptCount < 2;
    if (prior?.correct === true || (prior
      && !RETRYABLE_GAME_MODES.has(attempt.mode)
      && !generatedCorrectiveRetryAvailable)) {
      return {
        replay: true,
        correct: prior.correct === true,
        correctAnswer: String(item.answer || item.word || ''),
        explanation: String(item.explanation || item.nativeTranslation || ''),
      };
    }
    if (item.requiresAudio === true) {
      const audioItems = attempt.evidence?.audioItems || {};
      if (!audioItems[itemId]) {
        throw Object.assign(new Error('game_audio_evidence_required'), { status: 409 });
      }
    }
    if (answerReceipts.length >= GAME_ANSWER_RECEIPT_LIMIT) {
      throw Object.assign(new Error('game_answer_limit_reached'), { status: 429 });
    }
    const correct = gradeTrace([{ kind, itemId, response }], attempt)[0] === true;
    const answeredAtMs = Date.now();
    const answerRow = {
      requestId,
      kind,
      response,
      correct,
      answeredAtMs,
    };
    answers[itemId] = answerRow;
    const answerEvidence = compactAnswerEvidence(attempt);
    const evidenceIndex = answerEvidence.findIndex((entry) => entry.itemId === itemId);
    if (evidenceIndex >= 0) {
      const evidence = answerEvidence[evidenceIndex];
      answerEvidence[evidenceIndex] = {
        ...evidence,
        kind,
        attempts: clampInt(Number(evidence.attempts || 0) + 1, 1, 9999),
        finalCorrect: evidence.finalCorrect === true || correct,
        lastAnsweredAtMs: answeredAtMs,
      };
    } else {
      answerEvidence.push({
        itemId,
        kind,
        attempts: 1,
        firstCorrect: correct,
        finalCorrect: correct,
        firstAnsweredAtMs: answeredAtMs,
        lastAnsweredAtMs: answeredAtMs,
      });
    }
    tx.set(ref, {
      answers,
      answerEvidence,
      answerReceipts: [
        ...answerReceipts,
        { requestIdDigest, fingerprint: requestFingerprint, correct },
      ],
      responseHistory: [
        ...responseHistory,
        { ...answerRow, itemId },
      ].slice(-50),
      updatedAt: FieldValue.serverTimestamp(),
    }, { merge: true });
    return {
      replay: false,
      correct,
      correctAnswer: String(item.answer || item.word || ''),
      explanation: String(item.explanation || item.nativeTranslation || ''),
    };
  });
  return jsonResponse(res, 200, {
    ok: true,
    itemId,
    requestId,
    saved: true,
    ...result,
  }, corsHeaders(req));
}

function runFromStored(runId, raw = {}) {
  return {
    runId,
    mode: normalizeGameMode(raw.mode, 'image-quest'),
    source: VALID_SOURCES.has(raw.source) ? raw.source : 'games',
    score: clampInt(raw.score, 0, 99999),
    accuracy: clampInt(raw.accuracy, 0, 100),
    finalAccuracy: clampInt(raw.finalAccuracy ?? raw.accuracy, 0, 100),
    combo: clampInt(raw.combo, 0, 999),
    durationMs: clampInt(raw.durationMs, 0, 30 * 60 * 1000),
    perfect: raw.perfect === true,
    playCount: clampInt(raw.playCount, 0, 50),
    firstTryCorrect: optionalBool(raw.firstTryCorrect),
    listenedBeforeAnswer: raw.listenedBeforeAnswer === true,
    feedbackShown: raw.feedbackShown === true,
    repairCount: clampInt(raw.repairCount, 0, 50),
    scoringVersion: clampInt(raw.scoringVersion, 0, 20),
    beta: raw.beta === true,
    rewardsEnabled: raw.rewardsEnabled !== false,
    assessmentSkill: cleanText(raw.assessmentSkill, 24),
    trace: [],
  };
}

function serverAudioEvidence(attempt = {}, trace = []) {
  const evidence = attempt.evidence && typeof attempt.evidence === 'object' ? attempt.evidence : {};
  const audioItems = evidence.audioItems && typeof evidence.audioItems === 'object' ? evidence.audioItems : {};
  const tracedIds = [...new Set((Array.isArray(trace) ? trace : []).map((entry) => String(entry?.itemId || '')).filter(Boolean))];
  const firstAnswerAt = new Map();
  for (const row of compactAnswerEvidence(attempt)) {
    const answeredAtMs = Number(row.firstAnsweredAtMs || 0);
    if (row.itemId && answeredAtMs > 0) firstAnswerAt.set(row.itemId, answeredAtMs);
  }
  for (const row of Array.isArray(attempt.responseHistory) ? attempt.responseHistory : []) {
    const itemId = String(row?.itemId || '');
    const answeredAtMs = Number(row?.answeredAtMs || 0);
    if (itemId && answeredAtMs > 0 && !firstAnswerAt.has(itemId)) firstAnswerAt.set(itemId, answeredAtMs);
  }
  return {
    audioItems,
    playCount: Object.keys(audioItems).length,
    complete: tracedIds.length > 0 && tracedIds.every((itemId) => Boolean(audioItems[itemId])),
    listenedBeforeAnswer: tracedIds.length > 0 && tracedIds.every((itemId) => {
      const playedAtMs = Number(audioItems[itemId] || 0);
      const answeredAtMs = firstAnswerAt.get(itemId) || Number.POSITIVE_INFINITY;
      return playedAtMs > 0 && playedAtMs <= answeredAtMs;
    }),
  };
}

function serverAttemptSignals(attempt = {}, audioEvidence = {}) {
  const evidence = compactAnswerEvidence(attempt);
  if (Number(attempt.metadata?.scoringVersion || 0) >= GAME_SCORING_VERSION && evidence.length) {
    return {
      firstTryCorrect: evidence.every((row) => row.firstCorrect === true),
      listenedBeforeAnswer: audioEvidence.listenedBeforeAnswer === true,
      feedbackShown: false,
    };
  }
  const history = Array.isArray(attempt.responseHistory) ? attempt.responseHistory : [];
  const firstByItem = new Map();
  for (const row of history) {
    const itemId = String(row?.itemId || '');
    if (itemId && !firstByItem.has(itemId)) firstByItem.set(itemId, row?.correct === true);
  }
  return {
    firstTryCorrect: firstByItem.size ? [...firstByItem.values()].every(Boolean) : null,
    listenedBeforeAnswer: audioEvidence.listenedBeforeAnswer === true,
    // The answer endpoint proves that corrective feedback was issued, not
    // that arbitrary client UI was rendered. Keep the legacy field false
    // until an explicit server-acknowledged feedback event exists.
    feedbackShown: false,
  };
}

function canonicalAttemptTrace(attempt = {}, submittedTrace = []) {
  const scoringVersion = Number(attempt.metadata?.scoringVersion || 0);
  if (scoringVersion < 3) return submittedTrace;
  if (scoringVersion >= GAME_SCORING_VERSION) {
    const evidence = compactAnswerEvidence(attempt);
    if (!evidence.length) {
      throw Object.assign(new Error('game_answer_evidence_required'), { status: 409 });
    }
    return evidence.flatMap((row) => {
      const base = {
        kind: String(row.kind || 'choice'),
        itemId: String(row.itemId || ''),
        response: '',
      };
      return row.firstCorrect === true
        ? [{ ...base, serverCorrect: true }]
        : [
            { ...base, serverCorrect: false },
            ...(row.finalCorrect === true ? [{ ...base, serverCorrect: true }] : []),
          ];
    });
  }
  const history = Array.isArray(attempt.responseHistory) ? attempt.responseHistory : [];
  if (!history.length) {
    throw Object.assign(new Error('game_answer_evidence_required'), { status: 409 });
  }
  if (scoringVersion >= GAME_SERVER_TRACE_VERSION) {
    return history.map((saved) => ({
      kind: String(saved.kind || 'choice'),
      itemId: String(saved.itemId || ''),
      response: String(saved.response || ''),
    }));
  }
  if (history.length !== submittedTrace.length) {
    throw Object.assign(new Error('game_answer_evidence_required'), { status: 409 });
  }
  return history.map((saved, index) => {
    const submitted = submittedTrace[index] || {};
    if (
      String(saved.itemId || '') !== String(submitted.itemId || '')
      || String(saved.kind || '') !== String(submitted.kind || '')
      || normalizeAnswer(saved.response) !== normalizeAnswer(submitted.response)
    ) {
      throw Object.assign(new Error('game_answer_evidence_required'), { status: 409 });
    }
    return {
      kind: String(saved.kind || 'choice'),
      itemId: String(saved.itemId || ''),
      response: String(saved.response || ''),
    };
  });
}

function completedAnswerIds(attempt = {}) {
  if (Number(attempt.metadata?.scoringVersion || 0) >= GAME_SCORING_VERSION) {
    return new Set(compactAnswerEvidence(attempt).map((entry) => entry.itemId));
  }
  return new Set((Array.isArray(attempt.responseHistory) ? attempt.responseHistory : [])
    .filter((entry) => entry?.correct === true || GENERATED_GAME_MODES.has(attempt.mode))
    .map((entry) => String(entry.itemId || ''))
    .filter(Boolean));
}

async function handleCompleteRun(req, res, user) {
  const body = await readBody(req);
  if (hasInvalidLanguage(body.language || body.targetLanguage)) {
    return jsonResponse(res, 400, { error: 'invalid_language' }, corsHeaders(req));
  }
  const submittedRun = cleanRun(body);
  if (submittedRun.error) return jsonResponse(res, 400, { error: submittedRun.error }, corsHeaders(req));
  const attemptId = String(body.attemptId || '').trim();
  if (!attemptId) return jsonResponse(res, 400, { error: 'game_attempt_required' }, corsHeaders(req));

  const resolvedTrack = await ensureLanguageTrack(user.uid, {
    targetLanguage: body.language || body.targetLanguage,
  }, {
    level: DEFAULT_LEVEL, targetLanguage: 'en', nativeLanguage: 'es',
  }, { create: true, activate: false });
  const language = normalizeGameLanguage(resolvedTrack.targetLanguage);
  const summaryRef = db().doc(trackSubdocPath(user.uid, language, 'games', 'summary'));
  const runRef = db().doc(trackSubdocPath(user.uid, language, 'gameRuns', submittedRun.runId));
  const attemptRef = activityAttemptRef(user.uid, language, attemptId);
  const tzOffset = await resolveTzOffset(user.uid, body.tzOffsetMinutes);
  const day = localDayKey(tzOffset);

  const txResult = await db().runTransaction(async (tx) => {
    const runSnap = await tx.get(runRef);
    const attemptSnap = await tx.get(attemptRef);
    const summarySnap = await tx.get(summaryRef);
    const prevSummary = summarySnap.exists ? (summarySnap.data() || {}) : {};
    const attempt = attemptSnap.exists ? (attemptSnap.data() || null) : null;
    if (
      !attempt
      || attempt.uid !== user.uid
      || attempt.language !== language
      || attempt.type !== 'game'
      || String(attempt.attemptId || '') !== attemptId
      || attempt.mode !== submittedRun.mode
      || attempt.sourceId !== submittedRun.runId
    ) {
      throw Object.assign(new Error('invalid_game_attempt'), { status: 400 });
    }
    if (runSnap.exists) {
      const summary = summarizeGames(prevSummary);
      const stored = runSnap.data() || {};
      const storedAttemptId = String(stored.attemptId || '');
      if (
        stored.mode !== submittedRun.mode
        || stored.language !== language
        || !storedAttemptId
        || storedAttemptId !== attemptId
      ) {
        throw Object.assign(new Error('invalid_game_attempt'), { status: 400 });
      }
      return {
        replay: true,
        run: runFromStored(submittedRun.runId, stored),
        curriculum: stored.curriculum || null,
        courseContext: stored.courseContext || null,
        attempt,
        summary,
        missions: buildDailyMissions(summary.daily),
        newlyCompleted: [],
        scoringVersion: Number(stored.scoringVersion || attempt.metadata?.scoringVersion || 0),
        rewardsEnabled: stored.rewardsEnabled !== false,
        beta: stored.beta === true,
      };
    }
    assertOpenActivityAttempt(attempt, {
      uid: user.uid, language, type: 'game', mode: submittedRun.mode,
    });
    const scoringVersion = Number(attempt.metadata?.scoringVersion || 0);
    const beta = scoringVersion >= GAME_SCORING_VERSION && isBetaGameMode(attempt.mode);
    const rewardsEnabled = gameRewardsEnabled(attempt.mode, scoringVersion);
    const canonicalTrace = canonicalAttemptTrace(attempt, submittedRun.trace);
    const requiredAnswers = Math.max(0, Number(attempt.metadata?.requiredAnswers) || 0);
    const completedItems = Number(attempt.metadata?.scoringVersion || 0) >= 3
      ? completedAnswerIds(attempt)
      : new Set(canonicalTrace.map((entry) => entry.itemId).filter(Boolean));
    if (requiredAnswers && completedItems.size < requiredAnswers) {
      throw Object.assign(new Error('game_answer_trace_required'), { status: 400 });
    }
    const audioEvidence = serverAudioEvidence(attempt, canonicalTrace);
    if (GAME_AUDIO_MODES.has(submittedRun.mode) && !audioEvidence.complete) {
      throw Object.assign(new Error('game_audio_evidence_required'), { status: 409 });
    }
    const canonicalSignals = serverAttemptSignals(attempt, audioEvidence);
    const startedAtMs = Number(attempt.metadata?.startedAtMs || 0);
    const elapsedMs = Date.now() - startedAtMs;
    const authoritativeSource = VALID_SOURCES.has(attempt.metadata?.challengeSource)
      ? attempt.metadata.challengeSource
      : 'games';
    const canonicalSubmission = {
      ...submittedRun,
      trace: canonicalTrace,
      playCount: audioEvidence.playCount,
      ...canonicalSignals,
      ...(scoringVersion >= GAME_SCORING_VERSION ? {
        source: authoritativeSource,
        durationMs: clampInt(elapsedMs, 0, 30 * 60 * 1000),
      } : {}),
    };
    const correctness = scoringVersion >= GAME_SCORING_VERSION
      ? canonicalSubmission.trace.map((entry) => entry.serverCorrect === true)
      : gradeTrace(canonicalSubmission.trace, attempt);
    const run = scoringVersion >= GAME_SCORING_VERSION
      ? recomputeRunV5(canonicalSubmission, attempt, correctness)
      : recomputeRun(canonicalSubmission, correctness);
    if (Number(attempt.metadata?.scoringVersion || 0) < GAME_SERVER_TRACE_VERSION
      && (run.score !== submittedRun.score || run.accuracy !== submittedRun.accuracy || run.combo !== submittedRun.combo)) {
      throw Object.assign(new Error('game_score_mismatch'), {
        status: 409,
        detail: { retryable: false, verified: { score: run.score, accuracy: run.accuracy, combo: run.combo } },
      });
    }
    const maxScore = Math.max(100, Math.min(GAME_ATTEMPT_MAX_SCORE, Number(attempt.metadata?.maxScore) || GAME_ATTEMPT_MAX_SCORE));
    if (!Number.isFinite(elapsedMs) || elapsedMs < GAME_ATTEMPT_MIN_DURATION_MS || run.score > maxScore) {
      throw Object.assign(new Error('game_score_mismatch'), { status: 409 });
    }

    const { daily, newlyCompleted } = rewardsEnabled
      ? mergeDailyStats(prevSummary.daily, run, day)
      : { daily: prevSummary.daily || emptyDailyStats(day), newlyCompleted: [] };
    const bestScores = { ...(prevSummary.bestScores || {}) };
    if (rewardsEnabled) {
      bestScores[run.mode] = Math.max(clampInt(bestScores[run.mode], 0, 99999), run.score);
    }
    const modeRuns = { ...(prevSummary.modeRuns || {}) };
    const betaModeRuns = { ...(prevSummary.betaModeRuns || {}) };
    if (rewardsEnabled) modeRuns[run.mode] = clampInt(modeRuns[run.mode], 0, 999999) + 1;
    else betaModeRuns[run.mode] = clampInt(betaModeRuns[run.mode], 0, 999999) + 1;

    const nextSummary = {
      runs: clampInt(prevSummary.runs, 0, 999999) + (rewardsEnabled ? 1 : 0),
      betaRuns: clampInt(prevSummary.betaRuns, 0, 999999) + (beta ? 1 : 0),
      totalScore: clampInt(prevSummary.totalScore, 0, Number.MAX_SAFE_INTEGER) + (rewardsEnabled ? run.score : 0),
      bestScores,
      modeRuns,
      betaModeRuns,
      daily,
      missionsCompleted: clampInt(prevSummary.missionsCompleted, 0, 999999) + (rewardsEnabled ? newlyCompleted.length : 0),
      perfectRuns: clampInt(prevSummary.perfectRuns, 0, 999999) + (rewardsEnabled && run.perfect ? 1 : 0),
      lastRunAt: FieldValue.serverTimestamp(),
      updatedAt: FieldValue.serverTimestamp(),
    };

    tx.set(runRef, {
      attemptId: attempt.attemptId,
      mode: run.mode,
      source: run.source,
      score: run.score,
      accuracy: run.accuracy,
      finalAccuracy: run.finalAccuracy ?? run.accuracy,
      combo: run.combo,
      durationMs: run.durationMs,
      perfect: run.perfect,
      playCount: run.playCount,
      firstTryCorrect: run.firstTryCorrect,
      listenedBeforeAnswer: run.listenedBeforeAnswer,
      feedbackShown: run.feedbackShown,
      repairCount: run.repairCount || 0,
      scoringVersion,
      contentContractVersion: Number(attempt.metadata?.contentContractVersion || 0),
      generatorVersion: cleanText(attempt.metadata?.generatorVersion, 40),
      assessmentSkill: gameSkillForMode(run.mode),
      beta,
      rewardsEnabled,
      provenance: cleanText(attempt.metadata?.challengeProvenance, 24) || 'curated',
      learningProfile: gameLearningProfileForMode(run.mode).id,
      ...(attempt.curriculum ? { topicId: attempt.curriculum.topicId, curriculum: attempt.curriculum } : {}),
      courseContext: attempt.metadata?.courseContext || null,
      language,
      createdAt: FieldValue.serverTimestamp(),
    }, { merge: false });
    tx.set(summaryRef, nextSummary, { merge: true });
    tx.set(attemptRef, {
      status: 'submitted',
      result: {
        score: run.score,
        accuracy: run.accuracy,
        finalAccuracy: run.finalAccuracy ?? run.accuracy,
        combo: run.combo,
        durationMs: run.durationMs,
        elapsedMs,
        repairCount: run.repairCount || 0,
        rewardsEnabled,
      },
      completedAt: FieldValue.serverTimestamp(),
    }, { merge: true });
    const summary = summarizeGames(nextSummary);
    return {
      replay: false,
      run,
      curriculum: attempt.curriculum || null,
      courseContext: attempt.metadata?.courseContext || null,
      attempt,
      summary,
      missions: buildDailyMissions(summary.daily),
      newlyCompleted,
      scoringVersion,
      rewardsEnabled,
      beta,
    };
  });

  // Both transaction outcomes set run; the previous `|| submittedRun`
  // fallback would have silently accepted a client score if that ever
  // changed. Fail loud instead.
  const run = txResult.run;
  const profile = await readProfile(user.uid);
  const learningProfile = gameLearningProfileForMode(run.mode);
  const rewardsEnabled = txResult.rewardsEnabled !== false;
  const skillDelta = rewardsEnabled ? gameSkillDeltaForMode(run.mode, run) : 0;
  const courseContext = txResult.courseContext?.creditAuthorized === true
    ? txResult.courseContext
    : {
        topicId: null,
        lessonId: null,
        canDoId: null,
        courseRunId: '',
        source: 'games',
        questStep: '',
        creditAuthorized: false,
        curriculum: null,
      };
  const completionCurriculum = courseContext.creditAuthorized
    ? (txResult.curriculum || courseContext.curriculum || null)
    : null;
  const responseModality = run.mode === 'dictation-dash'
    ? 'writing'
    : GAME_AUDIO_MODES.has(run.mode) ? 'listening' : 'choice';
  let learning = {
    outcomeVersion: LEARNING_ITEM_OUTCOME_VERSION,
    persisted: false,
    replay: txResult.replay,
    persistedCount: 0,
    newCount: 0,
    weakItems: [],
    nextDueAt: null,
    nextActionEligible: false,
    creditEligible: false,
  };
  let progress = {
    replay: txResult.replay,
    xpDelta: 0,
    awardedBadges: [],
    summary: null,
  };
  if (rewardsEnabled && !txResult.replay) {
    const learningAttempt = Number(txResult.attempt?.metadata?.scoringVersion || 0) >= GAME_SCORING_VERSION
      ? {
          ...txResult.attempt,
          responseHistory: compactAnswerEvidence(txResult.attempt).flatMap((row) => [
            { itemId: row.itemId, kind: row.kind, correct: row.firstCorrect === true },
            ...(
              row.firstCorrect !== true && row.finalCorrect === true
                ? [{ itemId: row.itemId, kind: row.kind, correct: true }]
                : []
            ),
          ]),
        }
      : (txResult.attempt || {});
    const learningDrafts = learningOutcomesFromActivityAttempt({
      attempt: learningAttempt,
      activityId: `game:${run.mode}`,
      skill: gameSkillForMode(run.mode),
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
    learning = {
      outcomeVersion: LEARNING_ITEM_OUTCOME_VERSION,
      persisted: true,
      replay: learningPersistence.replay === true,
      persistedCount: learningPersistence.persistedCount || 0,
      newCount: learningPersistence.newCount || 0,
      weakItems: learningPersistence.weakItems || [],
      nextDueAt: learningPersistence.nextDueAt ?? null,
      nextActionEligible: learningPersistence.nextActionEligible === true,
      creditEligible: true,
    };
    const summaryPersistence = await recordActivitySummary({
      uid: user.uid,
      language,
      activityId: `game:${run.mode}`,
      mode: run.mode,
      skill: gameSkillForMode(run.mode),
      score: run.accuracy,
      weakItems: learning.weakItems,
      responseModality,
      topicId: courseContext.topicId,
      lessonId: courseContext.lessonId,
      eventId: `game:${language}:${run.runId}`,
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
  }
  // XP and ranking writes stay inside the rewards gate but also run on
  // replays: both are idempotent (eventId / processed-run markers keep them
  // single-shot), so a retry after a post-commit failure still reconciles
  // the learner's award instead of losing it. The two persistence steps
  // above are the only ones that can return 503 — re-running them was what
  // turned a transient failure into an endless complete_run retry loop.
  if (rewardsEnabled) {
    // XP is derived from server-verified first-try accuracy. No client score
    // or reward value can reach this writer.
    if (run.accuracy > 0) {
      progress = await awardProgressEvent({
        uid: user.uid,
        event: 'game_completed',
        payload: {
          kind: `game_${run.mode}`,
          mode: run.mode,
          gameMode: run.mode,
          source: run.source,
          score: run.score,
          accuracy: run.accuracy,
          finalAccuracy: run.finalAccuracy ?? run.accuracy,
          combo: run.combo,
          perfect: run.perfect,
          skill: gameSkillForMode(run.mode),
          skillDelta,
          playCount: run.playCount,
          firstTryCorrect: run.firstTryCorrect,
          listenedBeforeAnswer: run.listenedBeforeAnswer,
          feedbackShown: run.feedbackShown,
          learningProfile,
          missionCompleted: txResult.newlyCompleted.length > 0,
          ...(completionCurriculum ? {
            curriculum: completionCurriculum,
            topicId: completionCurriculum.topicId,
            lessonId: completionCurriculum.lessonId || null,
            skillTargets: completionCurriculum.skillTargets,
            vocabDomains: completionCurriculum.vocabDomains,
          } : {}),
          beta: false,
          rewardsEnabled: true,
          language,
        },
        language,
        tzOffsetMinutes: tzOffset,
        displayName: resolvedTrack.profile?.displayName || '',
        eventId: `game:${language}:${run.runId}`,
      });
    }
    await writeRankingRows({ uid: user.uid, profile, run, language });
  }
  const rankings = await readRankingPreview({ language, mode: 'all', uid: user.uid });
  const completionCourseContext = rewardsEnabled
    ? courseContext
    : { ...courseContext, creditAuthorized: false, curriculum: null };
  const completion = buildActivityCompletionResult({
    activityId: `game:${run.mode}`,
    attemptId,
    score: run.accuracy,
    saved: true,
    replay: txResult.replay,
    progress,
    skill: gameSkillForMode(run.mode),
    ...completionCourseContext,
  });
  return jsonResponse(res, 200, {
    ok: true,
    replay: txResult.replay,
    language,
    beta: txResult.beta === true,
    rewardsEnabled,
    verifiedRun: {
      score: run.score,
      accuracy: run.accuracy,
      finalAccuracy: run.finalAccuracy ?? run.accuracy,
      combo: run.combo,
      repairCount: run.repairCount || 0,
      source: run.source,
      skill: gameSkillForMode(run.mode),
      scoringVersion: txResult.scoringVersion || 0,
    },
    summary: txResult.summary,
    missions: txResult.missions,
    newlyCompletedMissions: txResult.newlyCompleted,
    awardedBadges: progress.awardedBadges || [],
    // XP actually awarded for this run (server-derived from verified
    // accuracy). Zero when rewards are disabled (beta modes / replay).
    xpDelta: rewardsEnabled ? Math.max(0, Math.round(progress.xpDelta || 0)) : 0,
    progressSummary: progress.summary || null,
    learning,
    publicProfile: profile,
    leaderboard: rewardsEnabled ? rankings.items : [],
    rank: rewardsEnabled ? rankings.meRank : null,
    week: rankings.week,
    completion,
  }, corsHeaders(req));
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
    const action = url.searchParams.get('action') || (req.method === 'GET' ? 'state' : '');

    if (req.method === 'POST' && GAME_MUTATION_DAILY_LIMITS[action]) {
      await consume({
        uid: user.uid,
        bucket: `games_${action}_daily`,
        limit: GAME_MUTATION_DAILY_LIMITS[action],
        units: 1,
      });
    }

    if (req.method === 'GET' && action === 'state') {
      await consume({
        uid: user.uid,
        bucket: 'games_state_daily',
        limit: GAME_STATE_DAILY_LIMIT,
        units: 1,
      });
      return await handleState(req, res, user, url);
    }
    if (req.method === 'POST' && action === 'start_run') {
      return await handleStartRun(req, res, user);
    }
    if (req.method === 'POST' && action === 'record_evidence') {
      return await handleGameEvidence(req, res, user);
    }
    if (req.method === 'POST' && action === 'answer') {
      return await handleGameAnswer(req, res, user);
    }
    if (req.method === 'POST' && action === 'complete_run') {
      return await handleCompleteRun(req, res, user);
    }
    if (req.method === 'POST' && action === 'public_profile') {
      return await handleProfile(req, res, user);
    }
    return jsonResponse(res, 405, { error: 'method_not_allowed' }, corsHeaders(req));
  } catch (err) {
    if (/attempt|score_mismatch|replay/i.test(String(err?.message || ''))) {
      recordOpsEvent('invalid_activity_attempt', { code: err?.message, route: '/api/games' }).catch(() => {});
    }
    return handleError(err, req, res);
  }
}

export const __gamesTest = {
  cleanRun,
  recomputeRun,
  recomputeRunV5,
  gradeTrace,
  challengeCandidates,
  challengeDeck,
  stratifiedChallengeRows,
  buildGameChallenge,
  validateGeneratedChallengeItem,
  targetSpan,
  clozeSentence,
  sentenceContainsWord,
  isPracticeConversationText,
  gameStartRequestDigestV4,
  serverAudioEvidence,
  canonicalRequiredAnswers,
  canonicalAttemptTrace,
  expectedAnswerKind,
  authoritativeRowsForMode,
  readAuthoritativeChallengeSignals,
  authoritativeCourseRows,
  readRankingPreview,
  writeRankingRows,
};
