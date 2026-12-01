// Gamification helpers — pure functions mirrored from server lib/badges.js.
// Used by client to preview level/XP without round-tripping the server.

// XP-per-event map. Server is the source of truth; this stays in sync.
export const XP_FOR = {
  chat_turn:        5,
  voice_turn:       10,
  vocab_review:     2,
  practice_completed: 20,
  game_completed:   15,
  lesson_completed: 50,
  streak_day:       25,
  badge_awarded:    0, // varies — server-side
  session_ended:    20,
};

// Level formula: level = floor(sqrt(xp/50)) + 1, capped at 100.
// XP-to-next-level: ((level)^2) * 50 - xp.
export function levelFromXP(xp) {
  const x = Math.max(0, xp || 0);
  return Math.min(100, Math.floor(Math.sqrt(x / 50)) + 1);
}

export function xpForLevel(level) {
  return Math.pow(Math.max(1, level) - 1, 2) * 50;
}

export function xpToNextLevel(xp) {
  const lvl = levelFromXP(xp);
  return Math.max(0, xpForLevel(lvl + 1) - xp);
}

export function levelProgressPct(xp) {
  const lvl = levelFromXP(xp);
  const lo = xpForLevel(lvl);
  const hi = xpForLevel(lvl + 1);
  if (hi <= lo) return 1;
  return Math.max(0, Math.min(1, (xp - lo) / (hi - lo)));
}

// Level title — coarse mapping to motivational labels.
export function levelTitle(level) {
  if (level >= 90) return 'Native-like Master';
  if (level >= 70) return 'Fluent Speaker';
  if (level >= 50) return 'Confident Communicator';
  if (level >= 30) return 'Conversationalist';
  if (level >= 15) return 'Beginner Speaker';
  if (level >= 5)  return 'New Voice';
  return 'Just Starting';
}

// Daily goal helpers.
export function dailyGoalProgress(dailyXp, dailyGoalXp = 50) {
  const v = Math.max(0, dailyXp || 0);
  const g = Math.max(1, dailyGoalXp || 50);
  return Math.min(1, v / g);
}

export function isDailyGoalMet(dailyXp, dailyGoalXp = 50) {
  return (dailyXp || 0) >= (dailyGoalXp || 50);
}
