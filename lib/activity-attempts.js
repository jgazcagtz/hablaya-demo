import { randomUUID } from 'node:crypto';
import { FieldValue } from 'firebase-admin/firestore';
import { db } from './firebase-admin.js';
import { trackSubdocPath } from './languageTracks.js';

export const ACTIVITY_ATTEMPT_TTL_MS = 2 * 60 * 60 * 1000;

function cleanId(value, max = 120) {
  return String(value || '').trim().replace(/[^a-zA-Z0-9._:-]/g, '_').slice(0, max);
}

export function activityAttemptRef(uid, language, attemptId) {
  return db().doc(trackSubdocPath(uid, language, 'activityAttempts', cleanId(attemptId)));
}

export async function createActivityAttempt({
  uid,
  language,
  type,
  sourceId = '',
  mode = '',
  items = [],
  curriculum = null,
  metadata = {},
  ttlMs = ACTIVITY_ATTEMPT_TTL_MS,
} = {}) {
  if (!uid || !language || !type) throw Object.assign(new Error('invalid_activity_attempt'), { status: 400 });
  const attemptId = randomUUID();
  const ref = activityAttemptRef(uid, language, attemptId);
  await ref.set({
    attemptId,
    uid,
    language,
    type: cleanId(type, 60),
    sourceId: cleanId(sourceId, 160),
    mode: cleanId(mode, 60),
    items: Array.isArray(items) ? items : [],
    curriculum: curriculum || null,
    metadata: metadata && typeof metadata === 'object' && !Array.isArray(metadata) ? metadata : {},
    answers: {},
    status: 'open',
    createdAt: FieldValue.serverTimestamp(),
    expiresAt: new Date(Date.now() + Math.max(60_000, Number(ttlMs) || ACTIVITY_ATTEMPT_TTL_MS)),
  });
  return { attemptId, ref };
}

export function attemptExpiryMs(attempt = {}) {
  return attempt?.expiresAt?.toMillis?.()
    ?? attempt?.expiresAt?.getTime?.()
    ?? Number(attempt?.expiresAt || 0);
}

export function assertOpenActivityAttempt(attempt, { uid, language, type, mode } = {}) {
  if (!attempt || attempt.uid !== uid || attempt.language !== language) {
    throw Object.assign(new Error('invalid_activity_attempt'), { status: 400 });
  }
  if (type && attempt.type !== type) throw Object.assign(new Error('invalid_activity_attempt'), { status: 400 });
  if (mode && attempt.mode !== mode) throw Object.assign(new Error('invalid_activity_attempt'), { status: 400 });
  if (attempt.status === 'submitted') throw Object.assign(new Error('activity_attempt_already_submitted'), { status: 409 });
  if (attempt.status !== 'open' || attemptExpiryMs(attempt) <= Date.now()) {
    throw Object.assign(new Error('activity_attempt_expired'), { status: 410 });
  }
  return attempt;
}

export function publicActivityItem(item = {}) {
  const responseType = String(item.responseType || 'choice');
  const isListening = responseType === 'listen';
  const audioRequired = isListening || item.audioRequired === true;
  const publicStimulus = item.publicStimulus === true;
  const privateAnswer = String(item.answer || '').trim();
  const sentence = String(item.sentence || item.audioText || '').slice(0, 240);
  const audioText = String(item.audioText || item.sentence || '').slice(0, 240);
  const audioUrl = String(item.audioUrl || '').trim().slice(0, 1000);
  const targetText = String(item.publicTargetText || '').trim().slice(0, 240);
  const targetVisible = ['pronunciation', 'save', 'shadow', 'media'].includes(responseType)
    && Boolean(targetText);
  const privateGradingTarget = item.privateGradingTarget === true;
  const normalizePrivateText = (value) => String(value || '')
    .normalize('NFKC')
    .trim()
    .toLocaleLowerCase();
  const privateTargets = [...new Set([
    privateAnswer,
    item.correctAnswer,
    item.privateAnswer,
    item.solution,
    item.targetText,
    ...(Array.isArray(item.acceptedAnswers) ? item.acceptedAnswers : []),
    sentence,
    audioText,
  ].map(normalizePrivateText).filter(Boolean))];
  const revealsPrivateTarget = (value) => {
    const normalized = normalizePrivateText(value);
    if (!normalized) return false;
    return privateTargets.some((target) => normalized === target
      || (target.length >= 8 && normalized.includes(target)));
  };
  const prompt = String(item.prompt || '').slice(0, 240);
  const nativeTranslation = String(item.nativeTranslation || '').slice(0, 240);
  const safeText = (value, max = 500) => String(value || '').trim().slice(0, max);
  const safeStrings = (values, maxItems = 12, maxLength = 240) => (
    Array.isArray(values)
      ? values.map((value) => safeText(value, maxLength)).filter(Boolean).slice(0, maxItems)
      : []
  );
  const pairs = Array.isArray(item.pairs)
    ? item.pairs.map((pair, index) => ({
        id: safeText(pair?.id || `pair-${index + 1}`, 80),
        left: safeText(pair?.left || pair?.prompt || pair?.term, 240),
        right: safeText(pair?.right || pair?.answer || pair?.match, 240),
      })).filter((pair) => pair.left && pair.right).slice(0, 8)
    : [];
  const pairPrompts = pairs.map(({ id, left }) => ({ id, left }));
  // Never preserve the authored pair order in public JSON. The right-hand
  // choices are independently sorted so inspecting the payload does not reveal
  // the answer mapping by array index.
  const pairOptions = [...new Set(pairs.map((pair) => pair.right))]
    .sort((left, right) => left.localeCompare(right))
    .slice(0, 8);
  const sourceText = safeText(item.sourceText || item.promptText, 500);
  const blankText = safeText(item.blankText || item.clozeText, 500);
  const options = Array.isArray(item.options)
    ? item.options.map((value) => safeText(value, 240)).filter(Boolean).slice(0, 8)
    : [];
  // The authored final hint may contain the model response. Keep it private;
  // the public lesson view receives only the first two scaffolded prompts.
  const hintSteps = safeStrings(item.hintSteps, 2, 300)
    .filter((value) => !revealsPrivateTarget(value));
  return {
    id: String(item.id || '').slice(0, 80),
    type: safeText(item.type || responseType, 40),
    prompt: audioRequired && revealsPrivateTarget(prompt) ? '' : prompt,
    responseType,
    options: audioRequired && item.optionsPublic !== true ? [] : options,
    sentence: audioRequired || privateGradingTarget ? '' : (targetVisible ? targetText : sentence),
    audioText: audioRequired || privateGradingTarget ? '' : (targetVisible ? targetText : audioText),
    targetText: audioRequired ? '' : targetText,
    publicTargetText: audioRequired ? '' : targetText,
    nativeTranslation: audioRequired || privateGradingTarget ? '' : nativeTranslation,
    nativeInstruction: safeText(item.nativeInstruction, 300),
    scaffoldStage: safeText(item.scaffoldStage, 30),
    initiallyHideModel: item.initiallyHideModel === true,
    sourceText: audioRequired && !publicStimulus ? '' : sourceText,
    blankText: audioRequired && !publicStimulus ? '' : blankText,
    assetRef: safeText(item.assetRef, 160),
    audioUrl: audioRequired ? audioUrl : '',
    audioAssetVersion: audioRequired ? safeText(item.audioAssetVersion, 160) : '',
    audioSha256: audioRequired ? safeText(item.audioSha256, 128) : '',
    audioAvailable: audioRequired && Boolean(audioUrl || audioText || sentence || privateAnswer),
    audioRequired,
    pairs: pairPrompts,
    pairOptions,
    bankWords: safeStrings(item.bankWords, 24, 80),
    sortGroups: (Array.isArray(item.sortGroups) ? item.sortGroups : [])
      .map((group) => ({
        id: safeText(group?.id, 40),
        label: safeText(group?.label, 120),
      })).filter((group) => group.id && group.label).slice(0, 6),
    sortItems: (Array.isArray(item.sortItems) ? item.sortItems : [])
      .map((entry) => safeText(entry?.text, 240))
      .filter(Boolean)
      .slice(0, 12),
    orderItems: safeStrings(item.orderItems || item.items, 10, 240),
    hintSteps,
    hintCount: hintSteps.length,
    difficulty: String(item.difficulty || '').slice(0, 8),
    evidenceRole: String(item.evidenceRole || '').slice(0, 40),
    skill: String(item.skill || '').slice(0, 40),
    masteryRequired: item.masteryRequired !== false,
  };
}

function storyAttemptHistoryExportProjection(entry) {
  if (!entry || typeof entry !== 'object' || Array.isArray(entry)) return null;
  const projected = {};
  if (typeof entry.requestId === 'string') projected.requestId = entry.requestId;
  if (typeof entry.correct === 'boolean') projected.correct = entry.correct;
  if (Number.isInteger(entry.choiceIndex) && entry.choiceIndex >= 0) projected.choiceIndex = entry.choiceIndex;
  if (Number.isFinite(entry.answeredAtMs)) projected.answeredAtMs = entry.answeredAtMs;
  return projected;
}

function storyAnswersExportProjection(answers) {
  if (!answers || typeof answers !== 'object' || Array.isArray(answers)) return {};
  return Object.fromEntries(Object.entries(answers).flatMap(([sceneIndex, answer]) => {
    if (!answer || typeof answer !== 'object' || Array.isArray(answer)) return [];
    const projected = {};
    if (typeof answer.correct === 'boolean') projected.correct = answer.correct;
    if (typeof answer.firstTryCorrect === 'boolean') projected.firstTryCorrect = answer.firstTryCorrect;
    if (Number.isInteger(answer.choiceIndex) && answer.choiceIndex >= 0) projected.choiceIndex = answer.choiceIndex;
    if (Number.isFinite(answer.answeredAtMs)) projected.answeredAtMs = answer.answeredAtMs;
    if (Array.isArray(answer.attempts)) {
      projected.attempts = answer.attempts
        .map(storyAttemptHistoryExportProjection)
        .filter(Boolean);
    }
    return [[sceneIndex, projected]];
  }));
}

/**
 * Privacy exports keep learner-owned attempt state and evidence, but answer
 * rows may co-locate private grading metadata. Story answers therefore use an
 * explicit learner-safe schema, and authored items reuse the public boundary.
 * The export must not become an alternate route to the raw item catalog.
 * Reuse the client-safe item projection so new private item fields fail closed
 * instead of relying on a denylist that must be updated for every item shape.
 */
export function activityAttemptExportProjection(data = {}) {
  const source = data && typeof data === 'object' && !Array.isArray(data) ? data : {};
  const isStoryAttempt = String(source.type || '').toLowerCase() === 'story';
  const items = Array.isArray(source.items)
    ? source.items.map((item) => {
        const sourceItem = item && typeof item === 'object' && !Array.isArray(item) ? item : {};
        const projected = publicActivityItem(
          sourceItem,
        );
        // Authored ordering is itself an answer key even though interactive
        // clients may use it to render an ordering exercise.
        const { orderItems: _privateAuthoredOrder, ...safeItem } = projected;
        const responseType = String(sourceItem.responseType || 'choice');
        const explicitlyPublicTarget = ['pronunciation', 'save', 'shadow', 'media'].includes(responseType)
          && Boolean(String(sourceItem.publicTargetText || '').trim());
        const hasPrivateAuthoredAudioTarget = !explicitlyPublicTarget
          && Boolean(String(sourceItem.audioText || sourceItem.targetText || '').trim());
        const promptKey = cleanId(sourceItem.promptKey, 160);
        return {
          ...safeItem,
          // Legacy attempts may contain audioText without responseType=listen;
          // keep those authored targets private instead of treating them as a
          // display sentence through the public helper's compatibility fallback.
          ...(hasPrivateAuthoredAudioTarget ? { sentence: '' } : {}),
          ...(!explicitlyPublicTarget ? { audioText: '' } : {}),
          ...(promptKey ? { promptKey } : {}),
        };
      })
    : [];
  return {
    ...source,
    ...(Object.hasOwn(source, 'items') ? { items } : {}),
    ...(isStoryAttempt && Object.hasOwn(source, 'answers')
      ? { answers: storyAnswersExportProjection(source.answers) }
      : {}),
    serverAuthoredAnswerKeysRedacted: true,
  };
}

export const __activityAttemptTest = { cleanId };
