import { ALLOWED_LANGS, pickAllowed } from './languages.js';

export const GAME_MODES = [
  'image-quest',
  'memory',
  'sound-pop',
  'sprint',
  'sentence',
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
];

export const RANKING_MODES = ['all', ...GAME_MODES];
export const AVATAR_KEYS = ['nova', 'bolt', 'comet', 'spark', 'orbit', 'pulse'];

// These modes are useful previews, but their content contracts do not yet
// provide evidence strong enough for durable XP, mastery, or rankings. V5
// attempts enforce this policy; legacy attempts remain replay-compatible.
// Modes whose content contracts are generated from course chapters award
// durable XP. Remaining beta modes still lack chapter-grade content contracts.
export const BETA_GAME_MODES = Object.freeze([
  'chat-quest',
  'grammar-fix',
  'sound-check',
  'beat-builder',
]);

export const GAME_LEARNING_PROFILES = {
  'image-quest': {
    id: 'image-quest',
    skill: 'vocab',
    skillDelta: 2,
    evidenceRequired: 'visual_choice',
    feedbackType: 'visual_sentence',
    recommendedNextAction: 'review_vocab',
  },
  memory: {
    id: 'memory',
    skill: 'vocab',
    skillDelta: 2,
    evidenceRequired: 'paired_recall',
    feedbackType: 'match_explanation',
    recommendedNextAction: 'review_vocab',
  },
  'sound-pop': {
    id: 'sound-pop',
    skill: 'listening',
    skillDelta: 2,
    evidenceRequired: 'audio_played',
    feedbackType: 'audio_visual_choice',
    recommendedNextAction: 'voice_replay',
  },
  sprint: {
    id: 'sprint',
    skill: 'vocab',
    skillDelta: 1,
    evidenceRequired: 'timed_choice',
    feedbackType: 'instant_choice',
    recommendedNextAction: 'review_vocab',
  },
  sentence: {
    id: 'sentence',
    skill: 'grammar',
    skillDelta: 1,
    evidenceRequired: 'sentence_order',
    feedbackType: 'sentence_order',
    recommendedNextAction: 'chat_grammar',
  },
  context: {
    id: 'context',
    skill: 'reading',
    skillDelta: 1,
    evidenceRequired: 'context_choice',
    feedbackType: 'context_explanation',
    recommendedNextAction: 'chat_practice',
  },
  listening: {
    id: 'listening',
    skill: 'listening',
    skillDelta: 1,
    evidenceRequired: 'audio_played',
    feedbackType: 'audio_choice',
    recommendedNextAction: 'voice_replay',
  },
  'chat-quest': {
    id: 'chat-quest',
    skill: 'reading',
    skillDelta: 1,
    evidenceRequired: 'chat_context_choice',
    feedbackType: 'reply_choice',
    recommendedNextAction: 'return_chat',
  },
  'echo-rush': {
    id: 'echo-rush',
    skill: 'listening',
    skillDelta: 1,
    evidenceRequired: 'voice_context_choice',
    feedbackType: 'echo_choice',
    recommendedNextAction: 'return_voice',
  },
  'grammar-fix': {
    id: 'grammar-fix',
    skill: 'grammar',
    skillDelta: 1,
    evidenceRequired: 'grammar_choice',
    feedbackType: 'grammar_explanation',
    recommendedNextAction: 'chat_grammar',
  },
  'cloze-rush': {
    id: 'cloze-rush',
    skill: 'grammar',
    skillDelta: 1,
    evidenceRequired: 'cloze_choice',
    feedbackType: 'cloze_explanation',
    recommendedNextAction: 'review_vocab',
  },
  'roleplay-replies': {
    id: 'roleplay-replies',
    skill: 'reading',
    skillDelta: 1,
    evidenceRequired: 'roleplay_choice',
    feedbackType: 'reply_explanation',
    recommendedNextAction: 'chat_roleplay',
  },
  'sound-check': {
    id: 'sound-check',
    skill: 'listening',
    skillDelta: 1,
    evidenceRequired: 'audio_played',
    feedbackType: 'audio_discrimination',
    recommendedNextAction: 'voice_replay',
  },
  'dictation-dash': {
    id: 'dictation-dash',
    skill: 'listening',
    skillDelta: 2,
    evidenceRequired: 'audio_played',
    feedbackType: 'typed_dictation',
    recommendedNextAction: 'voice_replay',
  },
  'beat-builder': {
    id: 'beat-builder',
    skill: 'listening',
    skillDelta: 2,
    evidenceRequired: 'audio_played',
    feedbackType: 'music_choice',
    recommendedNextAction: 'voice_replay',
  },
};

export function isGameMode(mode) {
  return GAME_MODES.includes(String(mode || ''));
}

export function isRankingMode(mode) {
  return RANKING_MODES.includes(String(mode || 'all'));
}

export function normalizeGameMode(mode, fallback = 'image-quest') {
  const value = String(mode || '').trim().toLowerCase();
  return isGameMode(value) ? value : fallback;
}

export function gameLearningProfileForMode(mode = '') {
  const value = normalizeGameMode(mode, 'image-quest');
  return GAME_LEARNING_PROFILES[value] || GAME_LEARNING_PROFILES['image-quest'];
}

export function isBetaGameMode(mode = '') {
  return BETA_GAME_MODES.includes(normalizeGameMode(mode, ''));
}

export function gameRewardsEnabled(mode = '', challengeVersion = 0) {
  return !(Number(challengeVersion || 0) >= 5 && isBetaGameMode(mode));
}

export function hasRequiredGameEvidence(mode = '', evidence = {}) {
  const profile = gameLearningProfileForMode(mode);
  if (profile.evidenceRequired !== 'audio_played') return true;
  return evidence?.listenedBeforeAnswer === true || Number(evidence?.playCount || 0) > 0;
}

export function gameSkillForMode(mode = '') {
  return gameLearningProfileForMode(mode).skill;
}

export function gameSkillDeltaForMode(mode = '', evidence = {}) {
  const profile = gameLearningProfileForMode(mode);
  if (!hasRequiredGameEvidence(mode, evidence)) return 0;
  return profile.skillDelta;
}

export function normalizeRankingMode(mode = 'all') {
  const value = String(mode || 'all').trim().toLowerCase();
  return isRankingMode(value) ? value : 'all';
}

export function normalizeGameLanguage(language = 'en') {
  return pickAllowed(String(language || '').slice(0, 5), 'en');
}

export function stableHash(input = '') {
  let h = 2166136261;
  const str = String(input || '');
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return Math.abs(h >>> 0);
}

export function weekKeyForDate(date = new Date()) {
  const d = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()));
  d.setUTCDate(d.getUTCDate() - d.getUTCDay());
  const y = d.getUTCFullYear();
  const startOfYear = new Date(Date.UTC(y, 0, 1));
  const days = Math.floor((d - startOfYear) / 86400000);
  const ww = String(Math.floor(days / 7) + 1).padStart(2, '0');
  return `${y}-W${ww}`;
}

export function rankingBucketId({ week = weekKeyForDate(), language = 'en', mode = 'all' } = {}) {
  const lang = normalizeGameLanguage(language);
  const safeMode = normalizeRankingMode(mode);
  return `${week}_${lang}_${safeMode}`;
}

export function sanitizePublicHandle(input = '') {
  const cleaned = String(input || '')
    .normalize('NFKC')
    .replace(/<[^>]*>/g, ' ')
    .replace(/[^\p{L}\p{N} _.-]/gu, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 24);
  return cleaned || '';
}

export function defaultPublicProfile(uid = '') {
  const hash = stableHash(uid);
  return {
    handle: `Player ${hash.toString(36).slice(0, 4).toUpperCase()}`,
    avatarKey: AVATAR_KEYS[hash % AVATAR_KEYS.length],
    // Rankings are a public/pseudonymous disclosure and therefore require a
    // deliberate learner opt-in. Playing games never enables them implicitly.
    publicRankingsEnabled: false,
  };
}

export function normalizePublicProfile(profile = {}, uid = '') {
  const fallback = defaultPublicProfile(uid);
  const avatarKey = AVATAR_KEYS.includes(profile?.avatarKey) ? profile.avatarKey : fallback.avatarKey;
  return {
    handle: sanitizePublicHandle(profile?.handle) || fallback.handle,
    avatarKey,
    publicRankingsEnabled: profile?.publicRankingsEnabled === true,
  };
}

export function arcadeLevel(totalScore = 0, runs = 0) {
  return Math.max(1, Math.min(99, Math.floor(Math.sqrt(Math.max(0, totalScore) / 180)) + Math.floor(Math.max(0, runs) / 25) + 1));
}

export function todayMissionKey(date = new Date()) {
  return date.toISOString().slice(0, 10);
}

export function emptyDailyStats(day = todayMissionKey()) {
  return {
    day,
    runs: 0,
    score: 0,
    perfect: 0,
    chat: 0,
    voice: 0,
    comboMax: 0,
    completedMissionIds: [],
  };
}

export function buildDailyMissions(daily = emptyDailyStats()) {
  const stats = { ...emptyDailyStats(daily?.day), ...(daily || {}) };
  const completed = new Set(stats.completedMissionIds || []);
  const defs = [
    {
      id: 'daily_play',
      icon: 'fa-gamepad',
      emoji: '🎮',
      labelKey: 'games.missions.play.label',
      fallbackLabel: 'Play one arcade round',
      target: 1,
      value: Math.min(1, stats.runs || 0),
    },
    {
      id: 'daily_score',
      icon: 'fa-star',
      emoji: '⭐',
      labelKey: 'games.missions.score.label',
      fallbackLabel: 'Score 100 points',
      target: 100,
      value: Math.min(100, stats.score || 0),
    },
    {
      id: 'daily_combo',
      icon: 'fa-fire',
      emoji: '🔥',
      labelKey: 'games.missions.combo.label',
      fallbackLabel: 'Hit a 3x combo',
      target: 3,
      value: Math.min(3, stats.comboMax || 0),
    },
  ];
  return defs.map((mission) => ({
    ...mission,
    complete: mission.value >= mission.target || completed.has(mission.id),
  }));
}

export function mergeDailyStats(previous = {}, run = {}, day = todayMissionKey()) {
  const base = previous?.day === day ? { ...emptyDailyStats(day), ...previous } : emptyDailyStats(day);
  const source = String(run.source || '').toLowerCase();
  const mode = String(run.mode || '').toLowerCase();
  const next = {
    ...base,
    runs: (base.runs || 0) + 1,
    score: (base.score || 0) + Math.max(0, Math.round(run.score || 0)),
    perfect: (base.perfect || 0) + (run.perfect ? 1 : 0),
    chat: (base.chat || 0) + (source === 'chat' || mode === 'chat-quest' ? 1 : 0),
    voice: (base.voice || 0) + (source === 'voice' || mode === 'echo-rush' ? 1 : 0),
    comboMax: Math.max(base.comboMax || 0, Math.max(0, Math.round(run.combo || 0))),
  };
  const before = new Set(buildDailyMissions(base).filter((mission) => mission.complete).map((mission) => mission.id));
  const afterMissions = buildDailyMissions(next);
  next.completedMissionIds = afterMissions.filter((mission) => mission.complete).map((mission) => mission.id);
  const newlyCompleted = next.completedMissionIds.filter((id) => !before.has(id));
  return { daily: next, newlyCompleted };
}

// Deterministic leaderboard order: score desc, then accuracy desc, then the
// earlier-updated row first. Firestore's index order leaves equal-score ties
// nondeterministic, which made rank positions flicker between requests.
export function sortRankingRows(rows = []) {
  const updatedAtMs = (value) => value?.toMillis?.() ?? value?.getTime?.() ?? 0;
  return [...rows].sort((a, b) => {
    const byScore = (Number(b?.score) || 0) - (Number(a?.score) || 0);
    if (byScore) return byScore;
    const byAccuracy = (Number(b?.accuracy) || 0) - (Number(a?.accuracy) || 0);
    if (byAccuracy) return byAccuracy;
    return updatedAtMs(a?.updatedAt) - updatedAtMs(b?.updatedAt);
  });
}

export function sanitizeRankingRow(row = {}, rank = 0) {
  return {
    rank,
    handle: sanitizePublicHandle(row.handle) || 'Player',
    avatarKey: AVATAR_KEYS.includes(row.avatarKey) ? row.avatarKey : AVATAR_KEYS[0],
    score: Math.max(0, Math.round(row.score || 0)),
    accuracy: Math.max(0, Math.min(100, Math.round(row.accuracy || 0))),
    combo: Math.max(0, Math.round(row.combo || 0)),
    runCount: Math.max(0, Math.round(row.runCount || 0)),
    language: ALLOWED_LANGS.includes(row.language) ? row.language : 'en',
    mode: normalizeRankingMode(row.mode || 'all'),
  };
}
