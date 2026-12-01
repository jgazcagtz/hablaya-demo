import { api } from '../api.js';

export const VISUAL_MEDIA = {
  landingHuman: '/images/responsive/landing-human-moment-640.webp',
  songBuilder: '/images/responsive/song-builder-lab-640.webp',
  todayStudyPlan: '/images/responsive/today-study-plan-640.webp',
  progressCelebration: '/images/responsive/progress-celebration-640.webp',
  gameCafeQuest: '/images/responsive/game-cafe-quest-640.webp',
  gameTravelQuest: '/images/responsive/game-travel-quest-640.webp',
  gameWorkRoleplay: '/images/responsive/game-work-roleplay-640.webp',
  voiceLabPrivate: '/images/responsive/voice-lab-private-640.webp',
};

export const VISUAL_GENERATION_FALLBACKS = Object.freeze({
  story_scene: VISUAL_MEDIA.gameTravelQuest,
  roleplay_backdrop: VISUAL_MEDIA.gameCafeQuest,
  vocabulary_image: VISUAL_MEDIA.todayStudyPlan,
  tutor_clip: VISUAL_MEDIA.voiceLabPrivate,
});

export function visualFallbackFor(purpose = '') {
  return VISUAL_GENERATION_FALLBACKS[purpose] || VISUAL_MEDIA.landingHuman;
}

export function visualGenerationState(purpose, config = globalThis.window?.__habla?.config) {
  const capability = config?.media?.visualGeneration || 'unavailable';
  return {
    purpose,
    capability,
    status: capability === 'enabled' ? 'ready' : 'fallback',
    src: visualFallbackFor(purpose),
    provider: capability === 'enabled' ? 'adapter' : 'static',
  };
}

export async function requestVisualMedia({ purpose, prompt, signal } = {}) {
  const initial = visualGenerationState(purpose);
  if (initial.capability !== 'enabled') return initial;
  try {
    const data = await api('/api/media/visual', {
      method: 'POST',
      body: { purpose, prompt: String(prompt || '').slice(0, 600) },
      signal,
    });
    return data?.url ? { ...initial, status: 'generated', src: data.url, provider: data.provider || 'adapter' } : initial;
  } catch {
    return { ...initial, status: 'fallback', provider: 'static' };
  }
}

export const DASHBOARD_IMAGES = {
  greeting: VISUAL_MEDIA.todayStudyPlan,
  nextDefault: VISUAL_MEDIA.landingHuman,
  nextVoice: VISUAL_MEDIA.voiceLabPrivate,
  nextPractice: VISUAL_MEDIA.songBuilder,
  nextVocab: VISUAL_MEDIA.progressCelebration,
  progressHero: VISUAL_MEDIA.progressCelebration,
};

export const PRACTICE_ACTIVITY_IMAGES = {
  'daily-warmup': VISUAL_MEDIA.todayStudyPlan,
  'pronunciation-tuneup': VISUAL_MEDIA.voiceLabPrivate,
  'grammar-repair': VISUAL_MEDIA.gameWorkRoleplay,
  'travel-survival': VISUAL_MEDIA.gameTravelQuest,
  'work-interview': VISUAL_MEDIA.gameWorkRoleplay,
  'listening-boost': VISUAL_MEDIA.voiceLabPrivate,
  'shadow-studio': '/images/blog/voice-lab-shadowing.webp',
  'clip-coach': VISUAL_MEDIA.gameTravelQuest,
  'music-memory': VISUAL_MEDIA.songBuilder,
  'song-builder': VISUAL_MEDIA.songBuilder,
};

export const GAME_VISUAL_MANIFEST = {
  // Game clues must depict the answer. The previous marketing photos were
  // attractive but not item-specific (for example, "apple" showed a learner
  // at a desk). Until a reviewed concept asset exists, use the honest emoji
  // and leave image empty rather than teaching a false association.
  apple: { emoji: '\u{1F34E}', image: '', label: 'apple' },
  food: { emoji: '\u{1F34E}', image: '', label: 'food' },
  coffee: { emoji: '\u{2615}', image: '', label: 'coffee' },
  cafe: { emoji: '\u{2615}', image: '', label: 'cafe' },
  plane: { emoji: '\u{2708}', image: '', label: 'plane' },
  train: { emoji: '\u{1F686}', image: '', label: 'train' },
  book: { emoji: '\u{1F4D6}', image: '', label: 'book' },
  music: { emoji: '\u{1F3B5}', image: '', label: 'music' },
  home: { emoji: '\u{1F3E0}', image: '', label: 'home' },
  water: { emoji: '\u{1F4A7}', image: '', label: 'water' },
  rain: { emoji: '\u{1F327}', image: '', label: 'rain' },
  friend: { emoji: '\u{1F91D}', image: '', label: 'friend' },
  family: { emoji: '\u{1F46A}', image: '', label: 'family' },
  work: { emoji: '\u{1F4BC}', image: '', label: 'work' },
  travel: { emoji: '\u{1F9F3}', image: '', label: 'travel' },
  listen: { emoji: '\u{1F3A7}', image: '', label: 'listening' },
  chat: { emoji: '\u{1F4AC}', image: '', label: 'chat' },
  window: { emoji: '\u{1FA9F}', image: '', label: 'window' },
  sparkles: { emoji: '\u{2728}', image: '', label: 'sparkle' },
  correct: { emoji: '\u{2705}', image: '', label: 'correct' },
  explain: { emoji: '\u{1F4A1}', image: '', label: 'idea' },
  fallback: { emoji: '\u{1F31F}', image: '', label: 'practice' },
};

export const GAME_VISUAL_ALIASES = {
  manzana: 'apple',
  pomme: 'apple',
  mela: 'apple',
  apfel: 'apple',
  coffee: 'coffee',
  cafe: 'coffee',
  'caf\u00e9': 'coffee',
  train: 'train',
  tren: 'train',
  trem: 'train',
  treno: 'train',
  zug: 'train',
  book: 'book',
  libro: 'book',
  livre: 'book',
  buch: 'book',
  music: 'music',
  musica: 'music',
  'm\u00fasica': 'music',
  home: 'home',
  casa: 'home',
  maison: 'home',
  haus: 'home',
  water: 'water',
  agua: 'water',
  eau: 'water',
  wasser: 'water',
  friend: 'friend',
  amigo: 'friend',
  ami: 'friend',
  freund: 'friend',
  family: 'family',
  familia: 'family',
  travel: 'travel',
  trip: 'travel',
  work: 'work',
  job: 'work',
  listen: 'listen',
  listening: 'listen',
  audio: 'listen',
  chat: 'chat',
  window: 'window',
  ventana: 'window',
};

export function dashboardImageForAction(kind = '') {
  if (kind === 'vocab') return DASHBOARD_IMAGES.nextVocab;
  if (kind === 'prompt' || kind === 'first-talk' || kind === 'plan-ready') return DASHBOARD_IMAGES.nextVoice;
  if (kind === 'continue') return DASHBOARD_IMAGES.nextPractice;
  return DASHBOARD_IMAGES.nextDefault;
}
