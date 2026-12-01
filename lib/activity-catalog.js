import { GAME_LEARNING_PROFILES, GAME_MODES } from './game-arcade.js';
import { DEFAULT_LEVEL, normalizeLevel } from './levels.js';

export const COST_TIERS = {
  none: 'none',
  tts: 'tts',
  pronunciation: 'pronunciation',
  soundEffects: 'sound-effects',
  music: 'music',
  mixedMedia: 'mixed-media',
};

const GAME_COPY = {
  'image-quest': ['games.imageQuest.title', 'Image Quest', 'fa-images', COST_TIERS.tts, true],
  memory: ['games.memory.title', 'Emoji Memory Match', 'fa-clone', COST_TIERS.tts, true],
  'sound-pop': ['games.soundPop.title', 'Sound Pop', 'fa-bullseye', COST_TIERS.soundEffects, true],
  sprint: ['games.sprint.title', 'Word Sprint', 'fa-gauge-high', COST_TIERS.none, true],
  sentence: ['games.sentence.title', 'Sentence Builder', 'fa-grip-lines', COST_TIERS.none, true],
  context: ['games.context.title', 'Context Quest', 'fa-compass', COST_TIERS.none, true],
  listening: ['games.listening.title', 'Listening Match', 'fa-headphones-simple', COST_TIERS.tts, true],
  'chat-quest': ['games.chatQuest.title', 'Chat Quest', 'fa-comments', COST_TIERS.none, false],
  'echo-rush': ['games.echoRush.title', 'Echo Rush', 'fa-wave-square', COST_TIERS.tts, false],
  'grammar-fix': ['games.grammarFix.title', 'Grammar Fix', 'fa-screwdriver-wrench', COST_TIERS.none, true],
  'cloze-rush': ['games.clozeRush.title', 'Cloze Rush', 'fa-keyboard', COST_TIERS.none, true],
  'roleplay-replies': ['games.roleplayReplies.title', 'Roleplay Replies', 'fa-user-group', COST_TIERS.none, false],
  'sound-check': ['games.soundCheck.title', 'Sound Check', 'fa-ear-listen', COST_TIERS.tts, true],
  'dictation-dash': ['games.dictationDash.title', 'Dictation Dash', 'fa-pen-to-square', COST_TIERS.tts, false],
  'beat-builder': ['games.beatBuilder.title', 'Beat Builder', 'fa-music', COST_TIERS.music, true],
};

const LEVEL_BANDS = {
  beginner: ['A0', 'A1'],
  intermediate: ['A2', 'B1'],
  advanced: ['B2', 'C1', 'C2'],
};

const LEVEL_FIT = {
  beginner: new Set([
    'game:image-quest', 'game:sound-pop', 'game:listening', 'game:sound-check', 'game:dictation-dash',
    'practice:daily-warmup', 'practice:listening-boost', 'practice:shadow-studio', 'practice:mistake-remix',
    'practice:cafe', 'practice:karaoke', 'vocab:card', 'vocab:listen', 'vocab:speak',
  ]),
  intermediate: new Set([
    'game:context', 'game:cloze-rush', 'game:grammar-fix', 'game:roleplay-replies', 'game:chat-quest', 'game:dictation-dash',
    'practice:grammar-repair', 'practice:mistake-remix', 'practice:travel-survival', 'practice:story', 'practice:cafe', 'practice:mirror',
    'vocab:cloze', 'vocab:speak', 'vocab:word-lab',
  ]),
  advanced: new Set([
    'game:context', 'game:listening', 'game:chat-quest', 'game:echo-rush', 'game:roleplay-replies', 'game:dictation-dash',
    'practice:mistake-remix', 'practice:work-interview', 'practice:listening-boost', 'practice:clip-coach', 'practice:story', 'practice:mirror',
    'vocab:cloze', 'vocab:speak', 'vocab:word-lab',
  ]),
};

function levelBand(level) {
  const normalized = normalizeLevel(level, DEFAULT_LEVEL);
  return Object.entries(LEVEL_BANDS).find(([, levels]) => levels.includes(normalized))?.[0] || 'intermediate';
}

function levelFitMetadata(id) {
  return {
    levelBands: Object.entries(LEVEL_FIT).filter(([, ids]) => ids.has(id)).map(([band]) => band),
  };
}

export const PRACTICE_ACTIVITY_IDS = [
  'mastery-check',
  'daily-warmup',
  'pronunciation-tuneup',
  'grammar-repair',
  'mistake-remix',
  'travel-survival',
  'work-interview',
  'listening-boost',
  'shadow-studio',
  'clip-coach',
  'music-memory',
  'song-builder',
];

const PRACTICE_ACTIVITY_META = {
  'mastery-check': ['chat.lesson.check', 'Topic Checkpoint', 'fa-circle-check', 'speaking', COST_TIERS.none],
  'daily-warmup': ['practice.activities.dailyWarmup.title', 'Daily Warmup', 'fa-sun', 'speaking', COST_TIERS.tts],
  'pronunciation-tuneup': ['practice.activities.pronunciationTuneup.title', 'Pronunciation Tuneup', 'fa-volume-high', 'pronunciation', COST_TIERS.pronunciation],
  'grammar-repair': ['practice.activities.grammarRepair.title', 'Grammar Repair', 'fa-screwdriver-wrench', 'grammar', COST_TIERS.none],
  'mistake-remix': ['practice.activities.mistakeRemix.title', 'Mistake Remix', 'fa-arrows-rotate', 'vocab', COST_TIERS.tts],
  'travel-survival': ['practice.activities.travelSurvival.title', 'Travel Survival', 'fa-suitcase-rolling', 'speaking', COST_TIERS.tts],
  'work-interview': ['practice.activities.workInterview.title', 'Work Interview', 'fa-briefcase', 'speaking', COST_TIERS.tts],
  'listening-boost': ['practice.activities.listeningBoost.title', 'Listening Boost', 'fa-headphones-simple', 'listening', COST_TIERS.tts],
  'shadow-studio': ['practice.activities.shadowStudio.title', 'Shadow Studio', 'fa-headphones-simple', 'pronunciation', COST_TIERS.pronunciation],
  'clip-coach': ['practice.activities.clipCoach.title', 'Clip Coach', 'fa-film', 'listening', COST_TIERS.mixedMedia],
  'music-memory': ['practice.activities.musicMemory.title', 'Music Memory', 'fa-music', 'listening', COST_TIERS.music],
  'song-builder': ['practice.activities.songBuilder.title', 'Song Builder', 'fa-music', 'listening', COST_TIERS.music],
};

export const PRACTICE_SCENARIO_IDS = ['mixed', 'story', 'cafe', 'karaoke', 'mirror'];

const PRACTICE_SCENARIO_META = {
  mixed: ['practice.mixed.title', 'Mixed Practice', 'fa-shuffle', 'speaking', COST_TIERS.tts],
  story: ['practice.story.title', 'Story Mode', 'fa-book-open', 'reading', COST_TIERS.none],
  cafe: ['practice.cafe.title', 'Cafe', 'fa-mug-hot', 'speaking', COST_TIERS.tts],
  karaoke: ['practice.karaoke.title', 'Karaoke', 'fa-microphone-lines', 'pronunciation', COST_TIERS.pronunciation],
  mirror: ['practice.mirror.title', 'Mirror', 'fa-wave-square', 'pronunciation', COST_TIERS.pronunciation],
};

export const VOCAB_REVIEW_MODE_IDS = ['card', 'cloze', 'listen', 'speak', 'word-lab'];

const VOCAB_REVIEW_META = {
  card: ['vocab.mode.card', 'Card Review', 'fa-clone', COST_TIERS.none],
  cloze: ['vocab.mode.cloze', 'Cloze Recall', 'fa-keyboard', COST_TIERS.none],
  listen: ['vocab.mode.listen', 'Listen Review', 'fa-headphones-simple', COST_TIERS.tts],
  speak: ['vocab.mode.speak', 'Speak Review', 'fa-microphone-lines', COST_TIERS.pronunciation],
  'word-lab': ['vocab.lab.title', 'Word Lab', 'fa-flask', COST_TIERS.mixedMedia],
};

export const VOCAB_GAME_MODE_IDS = GAME_MODES.filter((id) => GAME_COPY[id]?.[4]);

function gameHref(id) {
  return `#games?mode=${encodeURIComponent(id)}`;
}

function practiceHref(id, scenario = 'mixed') {
  const qs = new URLSearchParams({ scenario });
  if (scenario === 'mixed' && id && id !== 'mixed') qs.set('activity', id);
  return `#practice?${qs.toString()}`;
}

function vocabHref(id) {
  const qs = new URLSearchParams();
  if (id === 'word-lab') qs.set('lab', 'word-lab');
  else qs.set('mode', id);
  return `#vocab?${qs.toString()}`;
}

function buildCatalog() {
  const games = GAME_MODES.map((id, order) => {
    const copy = GAME_COPY[id] || [`games.${id}.title`, id, 'fa-gamepad', COST_TIERS.none, false];
    const profile = GAME_LEARNING_PROFILES[id] || {};
    const catalogId = `game:${id}`;
    return {
      id: catalogId,
      ...levelFitMetadata(catalogId),
      targetId: id,
      surface: 'games',
      type: 'game',
      order,
      titleKey: copy[0],
      fallbackTitle: copy[1],
      reasonKey: 'activity.reason.game',
      fallbackReason: copy[4] ? 'Turns vocabulary into fast recall.' : 'Keeps practice active and varied.',
      icon: copy[2],
      href: gameHref(id),
      skillFocus: profile.skill || 'vocab',
      costTier: copy[3],
      vocabRelevant: copy[4] === true,
      audioEnhanced: [COST_TIERS.tts, COST_TIERS.soundEffects, COST_TIERS.music, COST_TIERS.mixedMedia].includes(copy[3]),
    };
  });
  const practiceActivities = PRACTICE_ACTIVITY_IDS.map((id, index) => {
    const [titleKey, fallbackTitle, icon, skillFocus, costTier] = PRACTICE_ACTIVITY_META[id];
    const catalogId = `practice:${id}`;
    return {
      id: catalogId,
      ...levelFitMetadata(catalogId),
      targetId: id,
      surface: 'practice',
      type: 'practice-activity',
      order: 100 + index,
      titleKey,
      fallbackTitle,
      reasonKey: 'activity.reason.practice',
      fallbackReason: 'A focused short session matched to your progress.',
      icon,
      href: practiceHref(id),
      skillFocus,
      costTier,
      vocabRelevant: ['mastery-check', 'daily-warmup', 'listening-boost', 'music-memory', 'song-builder'].includes(id),
      audioEnhanced: costTier !== COST_TIERS.none,
    };
  });
  const practiceScenarios = PRACTICE_SCENARIO_IDS.map((id, index) => {
    const [titleKey, fallbackTitle, icon, skillFocus, costTier] = PRACTICE_SCENARIO_META[id];
    const catalogId = `practice:${id}`;
    return {
      id: catalogId,
      ...levelFitMetadata(catalogId),
      targetId: id,
      surface: 'practice',
      type: 'practice-scenario',
      order: 200 + index,
      titleKey,
      fallbackTitle,
      reasonKey: 'activity.reason.scenario',
      fallbackReason: 'A broader practice space for real language use.',
      icon,
      href: practiceHref(id, id === 'mixed' ? 'mixed' : id),
      skillFocus,
      costTier,
      vocabRelevant: id === 'mixed',
      audioEnhanced: costTier !== COST_TIERS.none,
    };
  });
  const vocab = VOCAB_REVIEW_MODE_IDS.map((id, index) => {
    const [titleKey, fallbackTitle, icon, costTier] = VOCAB_REVIEW_META[id];
    const catalogId = `vocab:${id}`;
    return {
      id: catalogId,
      ...levelFitMetadata(catalogId),
      targetId: id,
      surface: 'vocab',
      type: id === 'word-lab' ? 'vocab-lab' : 'vocab-review',
      order: 300 + index,
      titleKey,
      fallbackTitle,
      reasonKey: 'activity.reason.vocab',
      fallbackReason: id === 'word-lab' ? 'Generate fresh examples for your deck.' : 'Lock words into memory.',
      icon,
      href: vocabHref(id),
      skillFocus: id === 'speak' ? 'pronunciation' : id === 'listen' ? 'listening' : 'vocab',
      costTier,
      vocabRelevant: true,
      audioEnhanced: costTier !== COST_TIERS.none,
    };
  });
  return [...games, ...practiceActivities, ...practiceScenarios, ...vocab];
}

export const ACTIVITY_CATALOG = Object.freeze(buildCatalog());
export const VOCAB_ACTIVITY_IDS = Object.freeze(ACTIVITY_CATALOG
  .filter((activity) => activity.surface === 'vocab' || activity.vocabRelevant)
  .map((activity) => activity.id));

export function activityById(id = '') {
  return ACTIVITY_CATALOG.find((activity) => activity.id === String(id)) || null;
}

function lessonSkillTargets(signals = {}) {
  const lesson = signals.nextLesson || {};
  const curriculum = signals.curriculum || lesson.curriculum || {};
  return Array.isArray(curriculum.skillTargets) ? curriculum.skillTargets : [];
}

function recommendationContext(signals = {}) {
  const lesson = signals.nextLesson || {};
  const curriculum = signals.curriculum || lesson.curriculum || null;
  if (!curriculum?.topicId) return { curriculum: null, learnerCopy: null };
  const lessonId = curriculum.lessonId || lesson.id || null;
  const canDoId = curriculum.canDoId || `${curriculum.topicId}:can-do:1`;
  return {
    curriculum: {
      topicId: curriculum.topicId,
      lessonId,
      canDoId,
      courseRunId: lessonId ? `course:${curriculum.topicId}:${lessonId}` : null,
      source: 'activity_recommendation',
      skillTargets: Array.isArray(curriculum.skillTargets) ? curriculum.skillTargets.slice(0, 6) : [],
      canDo: Array.isArray(curriculum.canDo) ? curriculum.canDo.slice(0, 3) : [],
    },
    learnerCopy: lesson.learnerCopy || {
      title: lesson.title || curriculum.topicTitle || '',
      canDo: lesson.generatedCanDo || lesson.description || curriculum.canDo?.[0] || '',
    },
  };
}

function contextualHref(href = '', context = {}) {
  if (!context?.topicId || !String(href).startsWith('#')) return href;
  const params = new URLSearchParams();
  for (const key of ['topicId', 'lessonId', 'canDoId', 'courseRunId', 'source']) {
    if (context[key]) params.set(key, context[key]);
  }
  return `${href}${href.includes('?') ? '&' : '?'}${params.toString()}`;
}

function recommendationReason(activity = {}, signals = {}) {
  const context = recommendationContext(signals);
  const targets = context.curriculum?.skillTargets || [];
  if (hasPronunciationNeed(signals.correctness) && ['pronunciation', 'listening'].includes(activity.skillFocus)) {
    return { reasonKey: 'activity.reason.practice', reasonVars: {} };
  }
  if ((signals.due || signals.vocabDue || 0) > 0 && activity.vocabRelevant) {
    return { reasonKey: 'activity.reason.vocab', reasonVars: { count: Number(signals.due || signals.vocabDue || 0) } };
  }
  if (targets.includes(activity.skillFocus)) {
    return { reasonKey: 'activity.reason.practice', reasonVars: { skill: activity.skillFocus } };
  }
  return { reasonKey: activity.reasonKey, reasonVars: {} };
}

function hasPronunciationNeed(correctness = {}) {
  const pron = correctness?.pronunciation || {};
  const tone = correctness?.tone || {};
  return Number(pron.total || 0) > 0
    && (Number(pron.averageScore || 1) < 0.76 || Number(tone.averageScore || 1) < 0.78 || (pron.weakItems || []).length > 0);
}

function correctnessSkillBoost(activity, correctness = {}) {
  if (hasPronunciationNeed(correctness)) {
    if (activity.skillFocus === 'pronunciation') return 34;
    if (activity.skillFocus === 'speaking' || activity.skillFocus === 'listening') return 12;
  }
  if (Number(correctness?.total30 || 0) >= 5 && Number(correctness?.rate30 ?? 1) < 0.58) {
    if (activity.skillFocus === 'grammar') return 28;
    if (activity.skillFocus === 'speaking') return 10;
  }
  return 0;
}

function activityWeakItemCount(activitySummary = null) {
  return (Array.isArray(activitySummary?.recent) ? activitySummary.recent : [])
    .flatMap((entry) => Array.isArray(entry?.weakItems) ? entry.weakItems : [])
    .map((item) => String(item || '').trim())
    .filter(Boolean).length;
}

function normalizedActivityToken(value = '') {
  return String(value || '').trim().toLowerCase().replace(/_/g, '-');
}

function activityEntryMatches(activity = {}, entry = {}) {
  const id = normalizedActivityToken(activity.id);
  const targetId = normalizedActivityToken(activity.targetId);
  const activityId = normalizedActivityToken(entry.activityId);
  const mode = normalizedActivityToken(entry.mode);
  if (!activityId && !mode) return false;
  if ([id, targetId].includes(activityId) || [id, targetId].includes(mode)) return true;
  if (activity.surface === 'games' && activityId === `game:${targetId}`) return true;
  if (activity.surface === 'vocab' && activityId === 'vocab-review') {
    return !mode || mode === targetId || (targetId === 'card' && mode === 'srs');
  }
  return activity.surface === 'practice'
    && activityId === normalizedActivityToken(`practice:${targetId}`);
}

function activityResponseModality(activity = {}) {
  if (activity.skillFocus === 'listening') return 'listening';
  if (activity.skillFocus === 'speaking' || activity.skillFocus === 'pronunciation') return 'speaking';
  return 'recall';
}

/**
 * Balance repetition, abandonment, modality variety, and scheduled return
 * without hiding any exploratory activity.
 */
function activityHistoryScore(activity = {}, activitySummary = null, now = Date.now()) {
  const recent = Array.isArray(activitySummary?.recent) ? activitySummary.recent : [];
  if (!recent.length) return 0;
  const matching = recent
    .map((entry, index) => ({ entry, index }))
    .filter(({ entry }) => activityEntryMatches(activity, entry));
  let score = 0;
  if (matching[0]?.index === 0) score -= 18;
  else if (matching[0]?.index <= 2) score -= 10;

  const completedCount = matching.filter(({ entry }) => entry?.status === 'completed').length;
  score -= Math.min(10, Math.max(0, completedCount - 1) * 2);

  const abandoned = matching.filter(({ entry }) => entry?.status === 'abandoned');
  if (abandoned.length) {
    score -= Math.min(22, 10 + (abandoned.length - 1) * 6);
  }

  const latestCompleted = matching.find(({ entry }) => entry?.status === 'completed');
  const dueAt = Number(latestCompleted?.entry?.nextDueAtMs);
  if (Number.isFinite(dueAt) && dueAt > 0) score += dueAt <= now ? 20 : -6;

  const recentModalities = recent.slice(0, 4)
    .map((entry) => normalizedActivityToken(entry?.responseModality))
    .filter(Boolean);
  if (recentModalities.length >= 2) {
    const intended = activityResponseModality(activity);
    if (recentModalities.every((modality) => modality === intended)) score -= 7;
    else if (!recentModalities.includes(intended)) score += 5;
  }
  return score;
}

function reflectionBoost(activity, reflection = null, targets = []) {
  if (reflection?.value !== 'needs_help') return 0;
  if (reflection.skill && activity.skillFocus === reflection.skill) return 22;
  return targets.includes(activity.skillFocus) ? 12 : 0;
}

function surfaceBoost(activity, preferredSurface = '') {
  if (!preferredSurface) return 0;
  if (preferredSurface === 'vocab' && activity.vocabRelevant) return 10;
  return activity.surface === preferredSurface ? 14 : 0;
}

function levelFitBoost(activity, level) {
  const band = levelBand(level);
  if (activity.levelBands?.includes(band)) return 24;
  if (band === 'advanced' && ['game:image-quest', 'game:memory', 'game:sprint'].includes(activity.id)) return -10;
  return 0;
}

export function scoreActivity(activity = {}, signals = {}) {
  const due = Math.max(0, Number(signals.due ?? signals.vocabDue ?? 0) || 0);
  const totalVocab = Math.max(0, Number(signals.totalVocab ?? signals.savedVocabCount ?? 0) || 0);
  const modeRuns = signals.gameSummary?.modeRuns || signals.arcade?.modeRuns || {};
  const targets = lessonSkillTargets(signals);
  let score = 20;

  score += surfaceBoost(activity, signals.surface);
  score += levelFitBoost(activity, signals.level || signals.cefrLevel || DEFAULT_LEVEL);
  if (activity.surface === 'vocab') score += 14;
  if (activity.surface === 'games') {
    const runs = Math.max(0, Number(modeRuns[activity.targetId] || 0) || 0);
    score += runs ? Math.max(0, 10 - runs * 2) : 16;
  }
  if (activity.vocabRelevant && due >= 5) score += 30;
  else if (activity.vocabRelevant && due > 0) score += 16;
  if (!totalVocab && (activity.type === 'vocab-lab' || activity.surface === 'games' || activity.id === 'practice:daily-warmup')) score += 14;
  if (targets.includes(activity.skillFocus)) score += 16;
  score += correctnessSkillBoost(activity, signals.correctness || {});
  const weakItemCount = activityWeakItemCount(signals.activitySummary);
  if (activity.id === 'practice:mistake-remix') score += weakItemCount ? Math.min(48, 24 + weakItemCount * 4) : -8;
  score += activityHistoryScore(activity, signals.activitySummary, Number(signals.now) || Date.now());
  score += reflectionBoost(activity, signals.reflection, targets);
  if (activity.audioEnhanced && signals.audioBoost !== false) score += 5;
  if (activity.costTier === COST_TIERS.music && signals.audioBoost !== false) score += 2;
  if (signals.bridgeSource === 'chat' && activity.id === 'game:chat-quest') score += 40;
  if (signals.bridgeSource === 'voice' && activity.id === 'game:echo-rush') score += 40;
  if (signals.dailyXp != null && signals.dailyGoalXp != null && Number(signals.dailyXp) >= Number(signals.dailyGoalXp)) {
    if (activity.surface === 'vocab' || activity.surface === 'games') score += 8;
  }
  return Math.round(score);
}

export const __activityCatalogTest = {
  activityEntryMatches,
  activityHistoryScore,
};

export function buildActivityRecommendations(signals = {}, { limit = 12, surface = '', vocabOnly = false } = {}) {
  const max = Math.max(1, Math.min(40, Number(limit) || 12));
  const preferredSurface = surface || signals.surface || '';
  const context = recommendationContext(signals);
  return ACTIVITY_CATALOG
    .filter((activity) => !preferredSurface || preferredSurface === 'all' || activity.surface === preferredSurface || (preferredSurface === 'vocab' && activity.vocabRelevant))
    .filter((activity) => !vocabOnly || activity.vocabRelevant || activity.surface === 'vocab')
    .map((activity) => ({
      ...activity,
      ...recommendationReason(activity, signals),
      curriculum: context.curriculum,
      learnerCopy: context.learnerCopy,
      href: contextualHref(activity.href, context.curriculum),
      score: scoreActivity(activity, { ...signals, surface: preferredSurface }),
    }))
    .sort((a, b) => (b.score - a.score) || (a.order - b.order) || a.id.localeCompare(b.id))
    .slice(0, max);
}
