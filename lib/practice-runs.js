// Server-owned practice-run lifecycle. Client prompt cards identify a desired
// activity, but only this module may turn that ID into model instructions or
// canonical curriculum evidence.

import { randomUUID, createHash } from 'node:crypto';
import { getPublicPracticeIntent, publicPracticePrompt } from './public-practice-registry.js';
import { FieldValue } from 'firebase-admin/firestore';
import { db } from './firebase-admin.js';
import { trackDocPath, trackSubdocPath } from './languageTracks.js';
import { findPromptForTrack } from './prompt-service.js';
import { topicById } from './curriculum.js';
import { resolvePracticeContext } from './practice-context.js';
import { awardProgressEvent } from './progress-events.js';
import { resolveActivityCourseContext } from './course-context.js';
import { HABLAYA_LEVELS } from './levels.js';
import { isAllowedLang } from './languages.js';
import { beginnerTeaching, isSupportedBeginnerReply } from './beginner-teaching.js';

const CLOSED_STATUSES = new Set(['completed', 'abandoned', 'superseded']);

export function safePracticeRunId(value) {
  const id = String(value || '').trim();
  if (!id || id.length > 120 || !/^[a-zA-Z0-9._:-]+$/.test(id)) return '';
  return id;
}

function contextFromPrompt(prompt = {}, authorizedCourse = null) {
  const base = resolvePracticeContext({
    promptId: prompt.id || prompt.promptId,
    category: prompt.category,
    skill: prompt.skill,
    promptText: prompt.promptText,
    topic: prompt.topic,
    starterTurns: prompt.starterTurns,
    completionGoal: prompt.completionGoal,
    scaffoldLevel: prompt.scaffoldLevel,
    recommendedMode: prompt.recommendedMode,
    voiceMode: prompt.voiceMode,
    topicId: prompt.topicId || prompt.curriculum?.topicId,
    curriculum: prompt.curriculum,
  });
  // This function only receives catalog or stored server-owned run data.
  if (prompt.teaching) base.teaching = prompt.teaching;
  const {
    topicId: _untrustedTopicId,
    curriculum: _untrustedCurriculum,
    ...exploratory
  } = base;
  if (authorizedCourse?.creditAuthorized !== true || !authorizedCourse.curriculum) {
    return exploratory;
  }
  return {
    ...exploratory,
    topicId: authorizedCourse.topicId,
    lessonId: authorizedCourse.lessonId,
    canDoId: authorizedCourse.canDoId,
    courseRunId: authorizedCourse.courseRunId,
    source: authorizedCourse.source,
    questStep: authorizedCourse.questStep,
    creditAuthorized: true,
    curriculum: authorizedCourse.curriculum,
  };
}

function coursePrompt(promptId, topicId, level, courseRequest = {}) {
  const requestedTopicId = String(topicId || '').trim()
    || (String(promptId || '').startsWith('course-topic-') ? String(promptId).slice('course-topic-'.length) : '');
  const topic = requestedTopicId ? topicById(requestedTopicId) : null;
  if (!topic || (level && topic.level !== level)) return null;
  const canonicalPromptId = `course-topic-${topic.topicId}`;
  if (promptId && promptId !== canonicalPromptId) return null;
  const writtenGoal = level === 'A0' && /-(core|guided)$/.test(courseRequest.lessonId || '');
  return {
    id: canonicalPromptId,
    category: 'next_lesson',
    skill: writtenGoal ? 'writing' : topic.skillTargets?.[0] || 'speaking',
    promptText: `Practice the course can-do for ${topic.title}: ${topic.canDo?.[0] || topic.title}.`,
    topic: topic.title,
    starterTurns: [],
    completionGoal: topic.canDo?.[0] || '',
    scaffoldLevel: '',
    recommendedMode: 'voice',
    voiceMode: 'roleplay_quest',
    completionRule: level === 'A0'
      ? { kind: 'accepted_turns', minTurns: 2, requiredSurface: writtenGoal ? 'any' : 'voice' }
      : { kind: 'accepted_turns', minTurns: 2, requiredSurface: 'any' },
    curriculum: {
      ...topic,
      lessonId: String(courseRequest.lessonId || '').trim() || null,
    },
  };
}

export function publicPracticeRun(run = {}) {
  return {
    practiceRunId: run.practiceRunId || run.id || '',
    promptId: run.promptId || '',
    status: run.status || '',
    surface: run.surface || '',
    level: run.level || '',
    language: run.language || '',
    nativeLanguage: run.nativeLanguage || '',
    originPracticeId: run.originPracticeId || '',
    category: run.category || '',
    skill: run.skill || '',
    turnCount: Array.isArray(run.turnIds) ? run.turnIds.length : Math.max(0, Number(run.turnCount || 0)),
    completionRule: run.completionRule || null,
    ...(run.context?.teaching ? { teaching: run.context.teaching } : {}),
    completedAtMs: Number(run.completedAtMs || 0) || null,
  };
}

function restoreError(message, status = 409) {
  return Object.assign(new Error(message), { status });
}

function existingPublicRun(snapshot, { id, intent, language, nowMs }) {
  if (!snapshot.exists) throw restoreError('practice_run_not_found', 404);
  const run = snapshot.data() || {};
  if (run.practiceRunId !== id || run.originPracticeId !== intent.id || run.language !== language
    || !['text', 'voice'].includes(run.surface)) throw restoreError('practice_run_unavailable');
  // Firestore's immutable creation clock wins over mutable client-shaped data.
  // startedAt is the existing server-timestamp fallback for old snapshots.
  const stamp = snapshot.createTime || run.startedAt;
  const createdAt = typeof stamp?.toMillis === 'function' ? stamp.toMillis() : new Date(stamp).getTime();
  if (!Number.isFinite(createdAt) || createdAt > nowMs || nowMs - createdAt >= 24 * 60 * 60 * 1000) {
    throw restoreError('practice_run_expired', 410);
  }
  return run;
}

// Restores only server-owned existing work. Reading never starts a run,
// activates a track, updates placement, or replays completion rewards.
export async function readPublicPracticeRun({ uid, resolved, practiceRunId, publicPracticeId, surface, nowMs = Date.now() }) {
  const id = safePracticeRunId(practiceRunId);
  const intent = getPublicPracticeIntent(publicPracticeId);
  if (!id || id !== practiceRunId || !/^practice-/.test(id) || !intent || !['text', 'voice'].includes(surface)) {
    throw restoreError('invalid_public_practice', 400);
  }
  const language = resolved.targetLanguage;
  const activeTarget = resolved.profile?.activeTargetLanguage || resolved.profile?.targetLanguage || language;
  if (language !== intent.targetLanguage || activeTarget !== language) throw restoreError('practice_target_conflict');
  if (!isAllowedLang(resolved.nativeLanguage) || resolved.nativeLanguage === language || !HABLAYA_LEVELS.includes(resolved.level)) {
    throw restoreError('practice_language_conflict');
  }
  const anchor = await db().doc(trackSubdocPath(uid, language, 'practiceRuns', id)).get();
  let run = existingPublicRun(anchor, { id, intent, language, nowMs });
  if (!['started', 'active', 'completed', 'superseded'].includes(run.status)) throw restoreError('practice_run_unavailable');
  let restoredFromActiveMode = false;
  if (run.surface !== surface) {
    // An older consumed marker can still name the Voice run after a successful
    // explicit Text rebind. Only this learner's current matching mode can win.
    const track = await db().doc(trackDocPath(uid, language)).get();
    const activeId = safePracticeRunId(track.data()?.activePracticeRunId);
    if (!track.exists || !activeId || activeId === id) throw restoreError('practice_run_unavailable');
    const active = await db().doc(trackSubdocPath(uid, language, 'practiceRuns', activeId)).get();
    run = existingPublicRun(active, { id: activeId, intent, language, nowMs });
    if (run.surface !== surface) throw restoreError('practice_run_unavailable');
    restoredFromActiveMode = true;
  }
  if (!['started', 'active', 'completed'].includes(run.status)) throw restoreError('practice_run_unavailable');
  return { run: publicPracticeRun(run),
    context: { language, nativeLanguage: resolved.nativeLanguage, level: resolved.level },
    requestedPracticeRunId: id, restoredFromActiveMode };
}

export async function resolvePromptForPractice({
  uid,
  resolved,
  effectiveLevel,
  promptId,
  topicId = '',
  courseRequest = {},
}) {
  if (String(promptId || '').startsWith('public-')) {
    return publicPracticePrompt(String(promptId).slice(7), resolved.targetLanguage);
  }
  const known = await findPromptForTrack({ uid, resolved, effectiveLevel, promptId });
  const prompt = known || coursePrompt(promptId, topicId, effectiveLevel, courseRequest);
  if (!prompt) return null;
  const teaching = beginnerTeaching({ level: effectiveLevel, language: resolved.targetLanguage,
    nativeLanguage: resolved.nativeLanguage, topicId: prompt.curriculum?.topicId,
    lessonId: courseRequest.lessonId || prompt.curriculum?.lessonId || '', lessonKind: prompt.teaching?.lessonKind || prompt.curriculum?.lessonKind });
  return teaching ? { ...prompt, teaching, promptText: teaching.instruction,
    targetPhrase: teaching.currentPhrase.target, completionGoal: teaching.objective,
    starterTurns: [teaching.currentPhrase.target], voiceMode: prompt.id.startsWith('course-topic-') ? 'a0_survival' : prompt.voiceMode } : prompt;
}

export async function startPracticeRun({
  uid,
  resolved,
  effectiveLevel,
  promptId,
  topicId = '',
  lessonId = '',
  canDoId = '',
  courseRunId = '',
  source = '',
  questStep = '',
  surface = 'text',
  publicPracticeId = '',
  launchKey = '',
}) {
  const publicIntent = getPublicPracticeIntent(publicPracticeId || (String(promptId || '').startsWith('public-') ? String(promptId).slice(7) : ''));
  if (publicPracticeId && (!publicIntent || !publicIntent.targets.includes(resolved.targetLanguage)
    || !/^[a-zA-Z0-9._:-]{8,100}$/.test(launchKey))) {
    const err = new Error('invalid_public_practice'); err.status = 400; throw err;
  }
  if (publicIntent) { promptId = `public-${publicIntent.id}`; effectiveLevel = resolved.level || effectiveLevel; }
  if (publicIntent && !publicIntent.targets.includes(resolved.targetLanguage)) {
    const err = new Error('practice_target_conflict'); err.status = 409; throw err;
  }
  if (publicIntent) { topicId = ''; lessonId = ''; canDoId = ''; courseRunId = ''; source = ''; questStep = ''; }
  const courseRequest = {
    topicId,
    lessonId,
    canDoId,
    courseRunId,
    source,
    questStep,
  };
  const prompt = publicIntent ? publicPracticePrompt(publicIntent.id, resolved.targetLanguage, surface) : await resolvePromptForPractice({
    uid,
    resolved,
    effectiveLevel,
    promptId,
    topicId,
    courseRequest,
  });
  if (!prompt) {
    const err = new Error('unknown_prompt');
    err.status = 404;
    throw err;
  }
  const language = resolved.targetLanguage;
  const practiceRunId = publicIntent && publicPracticeId
    ? `practice-${createHash('sha256').update(`${uid}|${language}|${publicIntent.id}|${launchKey}|${surface === 'voice' ? 'voice' : 'text'}`).digest('hex').slice(0, 48)}`
    : `practice-${randomUUID()}`;
  const runRef = db().doc(trackSubdocPath(uid, language, 'practiceRuns', practiceRunId));
  const trackRef = db().doc(trackDocPath(uid, language));
  const authorizedCourse = await resolveActivityCourseContext({
    uid,
    language,
    trackLevel: resolved.level || effectiveLevel,
    profile: resolved.profile,
    input: {
      ...courseRequest,
      level: effectiveLevel,
      topicId: topicId || prompt.curriculum?.topicId || '',
      lessonId: lessonId || prompt.curriculum?.lessonId || '',
      curriculum: prompt.curriculum || null,
    },
    expectedQuestStep: ['learn', 'produce'],
    fallbackSource: surface === 'voice' ? 'voice' : 'chat',
  });
  const context = contextFromPrompt(prompt, authorizedCourse);
  const completionRule = prompt.completionRule || null;
  const nowMs = Date.now();
  const run = {
    practiceRunId,
    promptId: prompt.id,
    ...(publicIntent ? { originPracticeId: publicIntent.id } : {}),
    language,
    nativeLanguage: resolved.nativeLanguage,
    level: effectiveLevel,
    surface: surface === 'voice' ? 'voice' : 'text',
    status: 'started',
    category: prompt.category || '',
    skill: prompt.skill || '',
    contextVersion: 2,
    context,
    completionRule,
    turnIds: [],
    turnCount: 0,
    startedAtMs: nowMs,
  };
  let result = run;
  await db().runTransaction(async (tx) => {
    if (publicIntent && publicPracticeId) {
      const existing = await tx.get(runRef);
      if (existing.exists) { result = existing.data(); return; }
    }
    const trackSnap = await tx.get(trackRef);
    const priorId = safePracticeRunId(trackSnap.exists ? trackSnap.data()?.activePracticeRunId : '');
    if (priorId && priorId !== practiceRunId) {
      tx.set(db().doc(trackSubdocPath(uid, language, 'practiceRuns', priorId)), {
        status: 'superseded',
        supersededAt: FieldValue.serverTimestamp(),
        updatedAt: FieldValue.serverTimestamp(),
      }, { merge: true });
    }
    tx.set(runRef, {
      ...run,
      startedAt: FieldValue.serverTimestamp(),
      updatedAt: FieldValue.serverTimestamp(),
    });
    tx.set(trackRef, {
      activePracticeRunId: practiceRunId,
      updatedAt: FieldValue.serverTimestamp(),
    }, { merge: true });
  });
  return { ...result, id: practiceRunId };
}

export async function abandonPracticeRun({ uid, language, practiceRunId, reason = 'dismissed' }) {
  const id = safePracticeRunId(practiceRunId);
  if (!id) {
    const err = new Error('practice_run_id_required');
    err.status = 400;
    throw err;
  }
  const runRef = db().doc(trackSubdocPath(uid, language, 'practiceRuns', id));
  const trackRef = db().doc(trackDocPath(uid, language));
  return db().runTransaction(async (tx) => {
    const [runSnap, trackSnap] = await Promise.all([tx.get(runRef), tx.get(trackRef)]);
    if (!runSnap.exists) {
      const err = new Error('practice_run_not_found');
      err.status = 404;
      throw err;
    }
    const current = runSnap.data() || {};
    if (!CLOSED_STATUSES.has(current.status)) {
      tx.set(runRef, {
        status: 'abandoned',
        abandonReason: String(reason || 'dismissed').slice(0, 40),
        abandonedAt: FieldValue.serverTimestamp(),
        updatedAt: FieldValue.serverTimestamp(),
      }, { merge: true });
    }
    if (trackSnap.exists && trackSnap.data()?.activePracticeRunId === id) {
      tx.set(trackRef, { activePracticeRunId: null, updatedAt: FieldValue.serverTimestamp() }, { merge: true });
    }
    return publicPracticeRun({ ...current, practiceRunId: id, status: CLOSED_STATUSES.has(current.status) ? current.status : 'abandoned' });
  });
}

export async function resolveTrustedPracticeContext({ uid, resolved, effectiveLevel, practiceRunId, promptId, topicId = '' }) {
  const id = safePracticeRunId(practiceRunId);
  if (id) {
    const snap = await db().doc(trackSubdocPath(uid, resolved.targetLanguage, 'practiceRuns', id)).get();
    if (snap.exists) {
      const run = snap.data() || {};
      const teaching = beginnerTeaching({ level: effectiveLevel, language: resolved.targetLanguage,
        nativeLanguage: resolved.nativeLanguage, topicId: run.context?.topicId || run.context?.teaching?.topicId,
        lessonId: run.context?.lessonId || run.context?.teaching?.lessonId || '', lessonKind: run.context?.teaching?.lessonKind,
        step: run.context?.teaching?.step || 'see' });
      const storedCourse = Number(run.contextVersion || 0) >= 2
        && run.context?.creditAuthorized === true
        ? run.context
        : null;
      return {
        context: {
          ...contextFromPrompt({ ...run.context, teaching }, storedCourse),
          practiceRunId: id,
          practiceStatus: run.status,
        },
        run: { ...run, practiceRunId: id },
      };
    }
  }
  const prompt = promptId
    ? await resolvePromptForPractice({ uid, resolved, effectiveLevel, promptId, topicId })
    : null;
  return {
    context: prompt ? { ...contextFromPrompt(prompt), practiceStatus: 'active' } : {},
    run: null,
  };
}

export async function recordPracticeRunTurn({
  uid,
  language,
  practiceRunId,
  turnId,
  source,
  learnerText,
  tzOffsetMinutes = 0,
  displayName = '',
} = {}) {
  const id = safePracticeRunId(practiceRunId);
  const safeTurnId = String(turnId || '').trim();
  if (!id || !safeTurnId) return null;
  const runRef = db().doc(trackSubdocPath(uid, language, 'practiceRuns', id));
  const trackRef = db().doc(trackDocPath(uid, language));
  const outcome = await db().runTransaction(async (tx) => {
    const [runSnap, trackSnap] = await Promise.all([tx.get(runRef), tx.get(trackRef)]);
    if (!runSnap.exists) return null;
    const run = runSnap.data() || {};
    if (CLOSED_STATUSES.has(run.status)) return { run, becameComplete: false, replay: true };
    const rule = run.completionRule || null;
    if (!rule || (rule.requiredSurface === 'voice' && source !== 'voice')) {
      return { run, becameComplete: false, replay: false };
    }
    if (run.context?.teaching && !isSupportedBeginnerReply(learnerText, run.context.teaching)) {
      return { run, becameComplete: false, replay: false };
    }
    const priorTurnIds = Array.isArray(run.turnIds) ? run.turnIds : [];
    if (priorTurnIds.includes(safeTurnId)) return { run, becameComplete: false, replay: true };
    const turnIds = [...priorTurnIds, safeTurnId].slice(-20);
    const complete = turnIds.length >= Math.max(1, Number(rule.minTurns || 1));
    const status = complete ? 'completed' : 'active';
    const teaching = run.context?.teaching ? beginnerTeaching({ level: run.level, language: run.language,
      nativeLanguage: run.nativeLanguage, topicId: run.context.teaching.topicId,
      lessonId: run.context.teaching.lessonId, lessonKind: run.context.teaching.lessonKind,
      step: complete ? 'recall' : 'copy' }) : null;
    const context = teaching ? { ...run.context, teaching } : run.context;
    const next = { ...run, context, turnIds, turnCount: turnIds.length, status };
    tx.set(runRef, {
      turnIds,
      turnCount: turnIds.length,
      ...(teaching ? { context } : {}),
      status,
      lastTurnAt: FieldValue.serverTimestamp(),
      ...(complete ? { completedAt: FieldValue.serverTimestamp(), completedAtMs: Date.now() } : {}),
      updatedAt: FieldValue.serverTimestamp(),
    }, { merge: true });
    if (complete && trackSnap.exists && trackSnap.data()?.activePracticeRunId === id) {
      tx.set(trackRef, { activePracticeRunId: null, updatedAt: FieldValue.serverTimestamp() }, { merge: true });
    }
    return { run: next, becameComplete: complete, replay: false };
  });
  if (!outcome) return null;
  let completionXp = Math.max(0, Number(outcome.run.completionXp || 0));
  const completionNeedsAward = outcome.becameComplete
    || (outcome.run.status === 'completed' && !Number.isFinite(Number(outcome.run.completionXp)));
  if (completionNeedsAward) {
    const storedCourse = Number(outcome.run.contextVersion || 0) >= 2
      && outcome.run.context?.creditAuthorized === true
      ? outcome.run.context
      : null;
    const context = {
      ...contextFromPrompt(outcome.run.context || {}, storedCourse),
      practiceRunId: id,
      practiceStatus: 'completed',
    };
    const progress = await awardProgressEvent({
      uid,
      event: 'practice_completed',
      payload: {
        source,
        surface: 'practice',
        promptId: outcome.run.promptId || '',
        practiceRunId: id,
        practiceContext: context,
        skill: outcome.run.skill || context.skill || 'speaking',
        curriculum: context.curriculum || null,
        topicId: context.topicId || '',
      },
      language,
      tzOffsetMinutes,
      displayName,
      eventId: `practice-run:${id}:completed`,
    });
    completionXp = Number(progress.replay ? progress.originalXpDelta : progress.xpDelta) || 0;
    await runRef.set({ completionXp, updatedAt: FieldValue.serverTimestamp() }, { merge: true });
  }
  return { ...publicPracticeRun(outcome.run), replay: outcome.replay, completionXp };
}
