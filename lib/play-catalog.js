// Learner-facing Play catalog. Legacy IDs remain valid aliases so saved links,
// recommendations, and historical attempts continue to resolve.

export const PLAY_COLLECTIONS = Object.freeze([
  { id: 'daily-mix', titleKey: 'play.catalog.dailyMix', fallbackTitle: 'Daily Mix', section: 'for-you', route: 'practice', params: { scenario: 'mixed', activity: 'daily-warmup' }, aliases: ['daily-warmup', 'mixed-practice'] },
  { id: 'word-quest', titleKey: 'play.catalog.wordQuest', fallbackTitle: 'Word Quest', section: 'quick-games', route: 'games', params: { mode: 'image-quest' }, aliases: ['image-quest', 'sound-pop', 'sprint'] },
  { id: 'memory-match', titleKey: 'play.catalog.memoryMatch', fallbackTitle: 'Memory Match', section: 'quick-games', route: 'games', params: { mode: 'memory' }, aliases: ['memory'] },
  { id: 'phrase-forge', titleKey: 'play.catalog.phraseForge', fallbackTitle: 'Phrase Forge', section: 'skill-labs', route: 'games', params: { mode: 'sentence' }, aliases: ['sentence', 'grammar-fix', 'cloze-rush', 'grammar-repair'] },
  { id: 'context-detective', titleKey: 'play.catalog.contextDetective', fallbackTitle: 'Context Detective', section: 'skill-labs', route: 'games', params: { mode: 'context' }, aliases: ['context'] },
  { id: 'listening-lab', titleKey: 'play.catalog.listeningLab', fallbackTitle: 'Listening Lab', section: 'skill-labs', route: 'games', params: { mode: 'listening' }, aliases: ['listening', 'sound-check', 'listening-boost', 'dictation-dash'] },
  { id: 'pronunciation-lab', titleKey: 'play.catalog.pronunciationLab', fallbackTitle: 'Pronunciation Lab', section: 'skill-labs', route: 'practice', params: { scenario: 'mixed', activity: 'pronunciation-tuneup' }, aliases: ['echo-rush', 'pronunciation-tuneup', 'shadow-studio', 'karaoke', 'mirror'] },
  { id: 'conversation-replay', titleKey: 'play.catalog.conversationReplay', fallbackTitle: 'Conversation Replay', section: 'skill-labs', route: 'games', params: { mode: 'chat-quest' }, aliases: ['chat-quest'] },
  { id: 'mistake-remix', titleKey: 'play.catalog.mistakeRemix', fallbackTitle: 'Mistake Remix', section: 'for-you', route: 'practice', params: { scenario: 'mixed', activity: 'mistake-remix' }, aliases: ['mistake-remix'] },
  { id: 'mission-rooms', titleKey: 'play.catalog.missionRooms', fallbackTitle: 'Mission Rooms', section: 'missions', route: 'practice', params: { scenario: 'missions' }, aliases: ['roleplay-replies', 'travel-survival', 'work-interview', 'cafe'] },
  { id: 'interactive-story', titleKey: 'play.catalog.interactiveStory', fallbackTitle: 'Interactive Story', section: 'explore', route: 'practice', params: { scenario: 'story' }, aliases: ['story'] },
  { id: 'clip-coach', titleKey: 'play.catalog.clipCoach', fallbackTitle: 'Clip Coach', section: 'explore', route: 'practice', params: { scenario: 'mixed', activity: 'clip-coach' }, aliases: ['clip-coach'] },
  { id: 'rhythm-lab', titleKey: 'play.catalog.rhythmLab', fallbackTitle: 'Rhythm Lab', section: 'experimental', route: 'games', params: { mode: 'beat-builder' }, aliases: ['beat-builder', 'music-memory', 'song-builder'], status: 'experimental-hidden' },
  { id: 'mastery-check', titleKey: 'play.catalog.masteryCheck', fallbackTitle: 'Mastery Check', section: 'protected', route: 'practice', params: { scenario: 'mixed', activity: 'mastery-check' }, aliases: ['mastery-check'], status: 'protected' },
]);

const BY_ID = new Map(PLAY_COLLECTIONS.map((entry) => [entry.id, entry]));
const BY_ALIAS = new Map(PLAY_COLLECTIONS.flatMap((entry) => entry.aliases.map((alias) => [alias, entry])));

export function playCollection(idOrAlias = '') {
  const token = String(idOrAlias || '').trim().toLowerCase().replace(/_/g, '-');
  return BY_ID.get(token) || BY_ALIAS.get(token) || null;
}

export function resolvePlayAlias(idOrAlias = '') {
  return playCollection(idOrAlias)?.id || null;
}

export function playCollectionsForSection(section, { includeExperimental = false, includeProtected = false } = {}) {
  return PLAY_COLLECTIONS.filter((entry) => {
    if (entry.section !== section) return false;
    if (!includeExperimental && entry.status === 'experimental-hidden') return false;
    if (!includeProtected && entry.status === 'protected') return false;
    return true;
  });
}

export const LEGACY_PLAY_ALIASES = Object.freeze(Object.fromEntries(
  [...BY_ALIAS.entries()].map(([alias, entry]) => [alias, entry.id]),
));
