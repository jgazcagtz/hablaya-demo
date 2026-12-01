// Pure learner next-action policy shared by the server route and Today view.
// Keep this module free of Firebase/DOM dependencies so the same evidence
// always produces the same recommendation in both runtimes.

import { DEFAULT_LEVEL } from './levels.js';
import { getPublicPracticeIntent } from './public-practice-registry.js';
import { courseContextParamsV3 } from '../app/lib/courseContextV3.js';
import { A0_CONTENT_REVISION, A0_TOPIC_ORDER } from './a0-scaffold.js';

function actionWithDefaults(action) {
  const normalized = {
    primary: { label: 'Speak', labelKey: 'home.next.speak', icon: 'fa-microphone', href: '#talk?mode=voice' },
    secondary: { label: 'Type', labelKey: 'home.next.type', icon: 'fa-keyboard', href: '#talk?mode=text' },
    ...action,
    analytics: action.analytics || { kind: action.kind },
  };
  return {
    ...normalized,
    href: action.href || normalized.primary?.href || '#today',
    reasonKey: action.reasonKey || action.subKey || 'home.next.firstTalkSub',
    reasonVars: action.reasonVars || action.subVars || {},
  };
}

function hrefForPrompt(prompt, mode) {
  const params = new URLSearchParams();
  if (prompt?.id) params.set('promptId', prompt.id);
  if (prompt?.topic || prompt?.title) params.set('topic', prompt.topic || prompt.title);
  if (prompt?.curriculum?.topicId || prompt?.topicId) params.set('topicId', prompt.curriculum?.topicId || prompt.topicId);
  if (prompt?.curriculum?.lessonId || prompt?.lessonId) params.set('lessonId', prompt.curriculum?.lessonId || prompt.lessonId);
  return `#talk?mode=${mode}${params.toString() ? `&${params.toString()}` : ''}`;
}

function promptDisplaySub(prompt) {
  return prompt?.nativeHint || prompt?.promptText || 'Use a guided prompt matched to your level.';
}

function publicPracticeReturnAction(conversation, track, now) {
  const intent = getPublicPracticeIntent(conversation?.originPracticeId);
  const id = String(conversation?.id || '');
  const created = conversation?.createdAt;
  const createdAt = typeof created?.toMillis === 'function' ? created.toMillis()
    : created?.seconds != null ? Number(created.seconds) * 1000
      : new Date(created || 0).getTime();
  if (!intent || !intent.targets.includes(track.targetLanguage)
    || conversation.language !== track.targetLanguage || !/^[A-Za-z0-9._:-]{1,160}$/.test(id)
    || !Number.isFinite(createdAt) || createdAt <= 0 || createdAt > now
    || now - createdAt >= 8 * 24 * 60 * 60 * 1000 || Number(conversation.messageCount || 0) < 2) return null;
  return actionWithDefaults({
    kind: 'public-practice-return',
    title: 'Pick up where you left off', titleKey: 'home.next.continueTitle',
    sub: 'Voice or text - your tutor is ready when you are.', subKey: 'home.next.firstTalkSub',
    primary: {
      label: 'Type', labelKey: 'home.next.type', icon: 'fa-keyboard',
      href: `#talk?${new URLSearchParams({ mode: 'text', cid: id, promptId: `public-${intent.id}` })}`,
    },
    secondary: {
      label: 'Speak', labelKey: 'home.next.speak', icon: 'fa-microphone',
      href: `#talk?${new URLSearchParams({ mode: 'voice', cid: id, promptId: `public-${intent.id}` })}`,
    },
    analytics: { kind: 'public-practice-return', language: track.targetLanguage, originPracticeId: intent.id },
  });
}

function pronunciationWeakness(correctness) {
  const pronunciation = correctness?.pronunciation || {};
  const tone = correctness?.tone || {};
  const weakItem = pronunciation?.weakItems?.[0]?.item
    || tone?.weakItems?.[0]?.item
    || correctness?.weakItems?.[0]?.item
    || '';
  const focusType = pronunciation?.focusTypes?.[0]?.type
    || (tone?.total ? 'tone' : '')
    || 'sound';
  const pronunciationScore = Number(pronunciation?.averageScore);
  const toneScore = Number(tone?.averageScore);
  const hasSignal = Number(pronunciation?.total || 0) > 0
    && (weakItem
      || (Number.isFinite(pronunciationScore) && pronunciationScore < 0.75)
      || (Number.isFinite(toneScore) && toneScore < 0.78));
  if (!hasSignal) return null;
  return {
    weakItem: String(weakItem || (focusType === 'tone' ? 'tone contour' : 'target sound')).slice(0, 80),
    focusType: String(focusType || 'sound').slice(0, 40),
    pronunciationScore: Number.isFinite(pronunciationScore) ? pronunciationScore : null,
    toneScore: Number.isFinite(toneScore) ? toneScore : null,
  };
}

function pronunciationRepairAction({ weakness, track }) {
  const promptId = `pronunciation-${track.targetLanguage}-${track.level || DEFAULT_LEVEL}`;
  const params = new URLSearchParams({ mode: 'voice', promptId, topic: weakness.weakItem });
  const isTone = weakness.focusType === 'tone';
  return actionWithDefaults({
    kind: 'pronunciation-repair',
    title: isTone ? `Repair tone: ${weakness.weakItem}` : `Repair pronunciation: ${weakness.weakItem}`,
    titleKey: isTone ? 'home.next.toneRepairTitle' : 'home.next.pronRepairTitle',
    titleVars: { item: weakness.weakItem },
    sub: isTone ? 'Repeat one short phrase and match the pitch contour.' : 'Repeat one short phrase and fix one sound.',
    subKey: isTone ? 'home.next.toneRepairSub' : 'home.next.pronRepairSub',
    primary: {
      label: 'Practice aloud',
      labelKey: 'home.next.pronRepairCta',
      icon: 'fa-volume-high',
      href: `#talk?${params.toString()}`,
    },
    secondary: {
      label: 'Open practice',
      labelKey: 'home.next.repairCta',
      icon: 'fa-screwdriver-wrench',
      href: '#practice?scenario=mixed&activity=pronunciation-tuneup',
    },
    targetPhrase: weakness.weakItem,
    weakItem: weakness.weakItem,
    focusType: weakness.focusType,
    recommendedMode: 'voice',
    analytics: {
      kind: 'pronunciation-repair',
      weakItem: weakness.weakItem,
      focusType: weakness.focusType,
      pronunciationScore: weakness.pronunciationScore,
      toneScore: weakness.toneScore,
      language: track.targetLanguage,
      level: track.level,
    },
  });
}

function voiceModeForCurriculum(curriculum = {}, level = DEFAULT_LEVEL) {
  const skills = Array.isArray(curriculum.skillTargets) ? curriculum.skillTargets : [];
  if (level === 'A0') return 'a0_survival';
  if (skills.includes('pronunciation')) return 'shadow_sprint';
  if (skills.includes('listening')) return 'listen_answer';
  if (skills.includes('grammar') || skills.includes('writing')) return 'repair_replay';
  return 'roleplay_quest';
}

function learnerCopyForLesson(nextLesson = {}, curriculum = {}) {
  const existing = nextLesson.learnerCopy && typeof nextLesson.learnerCopy === 'object'
    ? nextLesson.learnerCopy
    : {};
  return {
    title: existing.title || nextLesson.title || curriculum.topicTitle || '',
    canDo: existing.canDo || nextLesson.generatedCanDo || nextLesson.description || curriculum.canDo?.[0] || '',
  };
}

export function beginnerLessonAction({ nextLesson, track = {} } = {}) {
  const legacyMatch = String(nextLesson?.id || '').match(/^(a0-[a-z-]+)-(core|guided|mission|transfer)$/);
  const supportedLegacy = legacyMatch && A0_TOPIC_ORDER.includes(legacyMatch[1])
    && nextLesson.contentRevision === A0_CONTENT_REVISION;
  const structured = nextLesson?.lessonKind && nextLesson.contentVersion && nextLesson.contentId && nextLesson.chapterId;
  // Only server-known, supported lessons receive this primary. The legacy
  // course opens its existing text lesson, while V3 uses its gated player.
  if (track.level !== 'A0' || (!structured && !supportedLegacy) || !nextLesson?.id
    || nextLesson.locked || ['locked', 'completed', 'mastered'].includes(nextLesson.status)) return null;
  const curriculum = nextLesson.curriculum || {};
  const learnerCopy = learnerCopyForLesson(nextLesson, curriculum);
  const context = {
    ...curriculum,
    targetLanguage: track.targetLanguage,
    nativeLanguage: track.nativeLanguage,
    level: 'A0',
    chapterId: nextLesson.chapterId || legacyMatch?.[1],
    topicId: nextLesson.topicId || curriculum.topicId || nextLesson.chapterId || legacyMatch?.[1],
    lessonId: nextLesson.id,
    contentId: nextLesson.contentId,
    contentVersion: nextLesson.contentVersion,
    source: 'next_action',
  };
  const href = structured
    ? `#lesson?${new URLSearchParams(courseContextParamsV3(context))}`
    : `#talk?${new URLSearchParams(courseContextParamsV3(context, { mode: 'text' }))}`;
  const continuing = nextLesson.status === 'in_progress';
  const first = nextLesson.unitIndex === 0 && nextLesson.lessonIndex === 0;
  const minutes = Number(nextLesson.estimatedMinutes);
  return actionWithDefaults({
    kind: 'course-lesson',
    title: learnerCopy.title || 'Your first steps',
    ...(learnerCopy.title ? {} : { titleKey: 'learn.beginnerTitle' }),
    sub: learnerCopy.canDo || 'A few words at a time. Listen first, then try with help.',
    ...(learnerCopy.canDo ? {} : { subKey: 'home.next.beginnerSupport' }),
    reasonKey: 'course.next_lesson',
    primary: {
      label: continuing ? 'Continue' : first ? 'Start my first lesson' : 'Start',
      labelKey: continuing ? 'learn.continueLesson' : first ? 'learn.beginnerStart' : 'learn.startLesson',
      icon: 'fa-book-open', href,
    },
    secondary: { label: 'Speak', labelKey: 'home.next.speak', icon: 'fa-microphone',
      href: `#talk?${new URLSearchParams(courseContextParamsV3(context, { mode: 'voice' }))}` },
    ...(Number.isFinite(minutes) && minutes > 0 ? { estimatedMinutes: Math.ceil(minutes) } : {}),
    curriculum: context,
    learnerCopy,
    lessonId: nextLesson.id,
    analytics: { kind: 'course-lesson', language: track.targetLanguage, level: 'A0', lessonId: nextLesson.id },
  });
}

function curriculumTopicAction({ nextLesson, track }) {
  const curriculum = nextLesson?.curriculum;
  if (!curriculum?.topicId) return null;
  const learnerCopy = learnerCopyForLesson(nextLesson, curriculum);
  const curriculumContext = {
    ...curriculum,
    topicId: curriculum.topicId,
    lessonId: curriculum.lessonId || nextLesson.id,
    skillTargets: Array.isArray(curriculum.skillTargets) ? curriculum.skillTargets.slice(0, 6) : [],
  };
  const params = new URLSearchParams({
    mode: 'voice',
    lessonId: nextLesson.id,
    topicId: curriculum.topicId,
    voiceMode: voiceModeForCurriculum(curriculum, track.level),
  });
  const practiceParams = new URLSearchParams({
    scenario: 'mixed',
    activity: 'daily-warmup',
    lessonId: nextLesson.id,
    topicId: curriculum.topicId,
  });
  return actionWithDefaults({
    kind: 'curriculum-topic',
    title: learnerCopy.title || 'Continue your course topic',
    sub: learnerCopy.canDo || 'Follow the roadmap topic with a guided mission.',
    primary: { label: 'Start voice mission', labelKey: 'home.next.speak', icon: 'fa-route', href: `#talk?${params.toString()}` },
    secondary: { label: 'Practice topic', labelKey: 'home.next.altPractice', icon: 'fa-puzzle-piece', href: `#practice?${practiceParams.toString()}` },
    curriculum: curriculumContext,
    learnerCopy,
    lessonId: nextLesson.id,
    analytics: {
      kind: 'curriculum-topic',
      topicId: curriculum.topicId,
      lessonId: nextLesson.id,
      language: track.targetLanguage,
      level: track.level,
    },
  });
}

/**
 * Select one prescriptive action from normalized learner evidence.
 * Priority: activation handoff, pronunciation repair, correctness repair,
 * due vocabulary, public practice return, curriculum, guided prompt,
 * recent conversation, cold start.
 */
export function chooseNextAction({
  activationPlanReady = null,
  progress = {},
  vocab = {},
  prompt = null,
  lastConversation = null,
  correctness = null,
  track = {},
  nextLesson = null,
  now = Date.now(),
} = {}) {
  const safeTrack = {
    targetLanguage: track?.targetLanguage || 'en',
    nativeLanguage: track?.nativeLanguage || 'es',
    level: track?.level || DEFAULT_LEVEL,
  };
  if (activationPlanReady) {
    return actionWithDefaults({
      kind: 'plan-ready',
      title: 'Plan ready. Start your first conversation',
      titleKey: 'onboarding.generatingSuccess',
      sub: 'Voice or text - your tutor is ready when you are.',
      subKey: 'home.next.firstTalkSub',
      analytics: { kind: 'plan-ready', ...activationPlanReady },
    });
  }

  const dailyXp = Number(progress?.dailyXp || 0);
  const dailyGoalXp = Number(progress?.dailyGoalXp || 50);
  const weak = correctness?.weakItems?.[0]?.item || '';
  const pronWeakness = pronunciationWeakness(correctness);

  if (pronWeakness && (correctness?.total30 >= 1 || pronWeakness.toneScore != null)) {
    return pronunciationRepairAction({ weakness: pronWeakness, track: safeTrack });
  }
  if (correctness?.total30 >= 5 && correctness?.rate30 != null && correctness.rate30 < 0.55) {
    return actionWithDefaults({
      kind: 'correctness',
      title: weak ? `Repair: ${weak}` : 'Repair your trickiest pattern',
      titleKey: weak ? 'home.next.repairWeakTitle' : 'home.next.repairTitle',
      titleVars: weak ? { item: weak } : {},
      sub: 'A short targeted check will help your level stay honest.',
      subKey: 'home.next.repairSub',
      primary: { label: 'Practice repair', labelKey: 'home.next.repairCta', icon: 'fa-screwdriver-wrench', href: '#practice' },
      secondary: { label: 'Talk it out', labelKey: 'home.next.speak', icon: 'fa-microphone', href: '#talk?mode=voice' },
      analytics: { kind: 'correctness', rate30: correctness.rate30, language: safeTrack.targetLanguage },
    });
  }
  if ((vocab?.due || 0) >= 5) {
    return actionWithDefaults({
      kind: 'vocab',
      title: `Review ${vocab.due} words`,
      titleKey: 'home.next.vocabTitle',
      titleVars: { n: vocab.due },
      sub: 'Spaced repetition keeps them sticky.',
      subKey: 'home.next.vocabSub',
      primary: { label: 'Open vocabulary review', labelKey: 'home.next.openVocab', icon: 'fa-brain', href: '#vocab' },
      secondary: { label: 'Speak instead', labelKey: 'home.next.speak', icon: 'fa-microphone', href: '#talk?mode=voice' },
      analytics: { kind: 'vocab', due: vocab.due, language: safeTrack.targetLanguage },
    });
  }

  const returnAction = publicPracticeReturnAction(lastConversation, safeTrack, now);
  if (returnAction) return returnAction;
  const beginnerLesson = beginnerLessonAction({ nextLesson, track: safeTrack });
  if (beginnerLesson && dailyXp < dailyGoalXp) return beginnerLesson;
  const topicAction = curriculumTopicAction({ nextLesson, track: safeTrack });
  if (topicAction && dailyXp < dailyGoalXp) return topicAction;

  if (prompt && dailyXp < dailyGoalXp) {
    return actionWithDefaults({
      kind: 'prompt',
      title: prompt.title || "Today's prompt",
      sub: promptDisplaySub(prompt),
      subKey: prompt.nativeHintKey || undefined,
      subVars: prompt.nativeHintVars || {},
      primary: { label: 'Speak', labelKey: 'home.next.speak', icon: 'fa-microphone', href: hrefForPrompt(prompt, 'voice') },
      secondary: { label: 'Type', labelKey: 'home.next.type', icon: 'fa-keyboard', href: hrefForPrompt(prompt, 'text') },
      curriculum: prompt.curriculum || null,
      learnerCopy: prompt.learnerCopy || null,
      analytics: { kind: 'prompt', promptId: prompt.id || '', language: safeTrack.targetLanguage, level: safeTrack.level },
    });
  }

  if (lastConversation) {
    const ts = new Date(lastConversation.updatedAt || lastConversation.createdAt || 0).getTime();
    // A week-long resume window: a couple of quiet days used to erase the
    // "pick up where you left off" card exactly when lapsed learners needed
    // the title recall most. The title still comes from the conversation.
    if (Number.isFinite(ts) && now - ts < 7 * 24 * 3600 * 1000) {
      return actionWithDefaults({
        kind: 'continue',
        title: lastConversation.title || 'Pick up where you left off',
        titleKey: lastConversation.title ? undefined : 'home.next.continueTitle',
        sub: lastConversation.language?.toUpperCase?.() || safeTrack.targetLanguage.toUpperCase(),
        primary: {
          label: 'Speak',
          labelKey: 'home.next.speak',
          icon: 'fa-microphone',
          href: `#talk?mode=voice${lastConversation.id ? `&cid=${encodeURIComponent(lastConversation.id)}` : ''}`,
        },
        secondary: {
          label: 'Type',
          labelKey: 'home.next.type',
          icon: 'fa-keyboard',
          href: `#talk?mode=text${lastConversation.id ? `&cid=${encodeURIComponent(lastConversation.id)}` : ''}`,
        },
        analytics: { kind: 'continue', cid: lastConversation.id || null, language: safeTrack.targetLanguage },
      });
    }
  }
  return actionWithDefaults({
    kind: 'first-talk',
    title: 'Start your first conversation',
    titleKey: 'home.next.firstTalkTitle',
    sub: 'Voice or text - your tutor is ready when you are.',
    subKey: 'home.next.firstTalkSub',
    analytics: { kind: 'first-talk', language: safeTrack.targetLanguage, level: safeTrack.level },
  });
}

export const __nextActionPolicyTest = {
  hrefForPrompt,
  pronunciationWeakness,
  voiceModeForCurriculum,
};
