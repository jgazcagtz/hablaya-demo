// Badge definitions + award checker. Server-side authoritative.
// Each badge is awarded once; the award-checker is run after every relevant
// XP/streak/vocab event and writes new badge docs to /users/{uid}/badges/.

export const BADGES = [
  { id: 'first_word',       name: 'First Word',          icon: 'fa-seedling',     xp: 10, requires: { chatTurns: 1 } },
  { id: 'first_voice',      name: 'First Voice Call',    icon: 'fa-microphone',   xp: 10, requires: { voiceTurns: 1 } },
  { id: 'sessions_3',       name: 'Conversation Starter', icon: 'fa-comments',    xp: 50, requires: { sessions: 3 } },
  { id: 'streak_3',         name: '3-Day Streak',        icon: 'fa-fire',         xp: 25, requires: { streak: 3 } },
  { id: 'streak_7',         name: '7-Day Streak',        icon: 'fa-fire',         xp: 50, requires: { streak: 7 } },
  { id: 'streak_30',        name: 'Monthly Marathon',    icon: 'fa-fire-flame-curved', xp: 200, requires: { streak: 30 } },
  { id: 'words_10',         name: '10 Words',            icon: 'fa-book',         xp: 25, requires: { wordsLearned: 10 } },
  { id: 'words_100',        name: '100 Words',           icon: 'fa-book-bookmark', xp: 100, requires: { wordsLearned: 100 } },
  { id: 'words_500',        name: 'Vocabulary Pro',      icon: 'fa-graduation-cap', xp: 250, requires: { wordsLearned: 500 } },
  { id: 'lesson_1',         name: 'First Lesson Done',   icon: 'fa-check-circle', xp: 50, requires: { lessonsCompleted: 1 } },
  { id: 'lesson_10',        name: 'Lesson Streak',       icon: 'fa-trophy',       xp: 150, requires: { lessonsCompleted: 10 } },
  { id: 'goal_first',       name: 'Daily Goal',          icon: 'fa-bullseye',     xp: 25, requires: { dailyGoalsMet: 1 } },
  { id: 'goal_7',           name: '7 Goals Met',         icon: 'fa-medal',        xp: 75, requires: { dailyGoalsMet: 7 } },
  { id: 'level_5',          name: 'Level 5',             icon: 'fa-star',         xp: 50, requires: { level: 5 } },
  { id: 'level_15',         name: 'Level 15',            icon: 'fa-award',        xp: 100, requires: { level: 15 } },
  { id: 'level_30',         name: 'Confident Speaker',   icon: 'fa-crown',        xp: 200, requires: { level: 30 } },
  { id: 'arcade_first',     name: 'Arcade Debut',        icon: 'fa-gamepad',      xp: 10, requires: { gameCompletions: 1 } },
  { id: 'arcade_10',        name: 'Arcade Regular',      icon: 'fa-trophy',       xp: 50, requires: { gameCompletions: 10 } },
  { id: 'arcade_perfect',   name: 'Perfect Round',       icon: 'fa-bullseye',     xp: 25, requires: { gamePerfectRounds: 1 } },
  { id: 'arcade_mission_7', name: 'Mission Week',        icon: 'fa-calendar-check', xp: 75, requires: { gameDailyMissionsMet: 7 } },
  { id: 'chat_quest_first', name: 'Chat Quest',          icon: 'fa-comments',     xp: 15, requires: { chatGameCompletions: 1 } },
  { id: 'echo_rush_first',  name: 'Echo Rush',           icon: 'fa-microphone-lines', xp: 15, requires: { voiceGameCompletions: 1 } },
];

const REQUIRED = {
  streak:           (s) => s.streak || 0,
  wordsLearned:     (s) => s.wordsLearned || 0,
  lessonsCompleted: (s) => s.lessonsCompleted || 0,
  dailyGoalsMet:    (s) => s.dailyGoalsMet || 0,
  chatTurns:        (s) => s.chatTurns || 0,
  voiceTurns:       (s) => s.voiceTurns || 0,
  sessions:         (s) => s.sessions || 0,
  level:            (s) => s.level || 1,
  gameCompletions:      (s) => s.gameCompletions || 0,
  gamePerfectRounds:    (s) => s.gamePerfectRounds || 0,
  gameDailyMissionsMet: (s) => s.gameDailyMissionsMet || 0,
  chatGameCompletions:  (s) => s.chatGameCompletions || 0,
  voiceGameCompletions: (s) => s.voiceGameCompletions || 0,
};

/**
 * Given current progress summary, return badges newly eligible (not already awarded).
 * @param {object} summary  { streak, wordsLearned, lessonsCompleted, ..., earnedBadgeIds: string[] }
 * @returns {Array<typeof BADGES[number]>}
 */
export function newlyEligible(summary) {
  const earned = new Set(summary?.earnedBadgeIds || []);
  return BADGES.filter((b) => {
    if (earned.has(b.id)) return false;
    return Object.entries(b.requires).every(([k, v]) => {
      const fn = REQUIRED[k];
      return fn ? fn(summary) >= v : false;
    });
  });
}

export function findBadge(id) {
  return BADGES.find((b) => b.id === id) || null;
}
