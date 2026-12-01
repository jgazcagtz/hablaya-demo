// Practice - scenario hub plus adaptive mixed practice. The delegated
// scenarios remain isolated: story/cafe/karaoke/mirror still mount their own
// modules, while `?scenario=mixed` runs a small interleaved studio session.

import { t } from '/i18n/index.js';
import { navigate } from '../router.js';
import { pageEnter, staggerCards } from '../lib/motion.js';
import { trackEvent } from '../lib/analytics.js';
import { api, apiBinary } from '../api.js';
import { playAudioStream } from '../lib/audio.js';
import { skeletonHTML } from '../components/skeleton.js';
import { createErrorState } from '../components/errorState.js';
import { showToast } from '../components/toast.js';
import { buildActivityRecommendations } from '/lib/activity-catalog.js';
import { playCollectionsForSection } from '/lib/play-catalog.js';
import { DEFAULT_LEVEL, normalizeLevel } from '/lib/levels.js';
import { starterMixedItems } from '/lib/starter-packs.js';
import { PRACTICE_ACTIVITY_IMAGES } from '../lib/visualMedia.js';
import { mediaCapabilityEnabled, mediaFailureCategory, mediaResponseMeta } from '../lib/mediaCapabilities.js';
import { suggestClipPhrases, transcribeClip } from '../lib/clipCoach.js';
import { offerLearningReminderAfterValueMoment } from '../lib/learningReminders.js';
import {
  promptRevealsDrillAnswer,
  sameDrillText,
  uniqueDrillOptions,
} from '/lib/drill-item-validation.js';
import {
  appendCourseContextV3,
  courseContextParamsV3,
  isCourseContextParam,
  mergeCourseContextV3,
  parseCourseContextV3,
  resolveCourseReturnV3,
} from '../lib/courseContextV3.js';

const SCENARIOS = [
  { id: 'missions', icon: 'fa-door-open', iconClass: 'practice-card-missions', title: 'play.catalog.missionRooms', sub: 'play.missionsSubtitle', tag: 'play.missionsTag', image: '/images/landing-games-tablet.webp', imageAlt: 'play.missionsImageAlt', loader: () => import('./missions.js') },
  { id: 'story', icon: 'fa-book-open', iconClass: 'practice-card-story', title: 'practice.story.title', sub: 'practice.story.sub', tag: 'practice.story.tag', image: '/characters/yuki-256.webp', imageAlt: 'practice.story.imageAlt', loader: () => import('./story.js') },
  { id: 'cafe', icon: 'fa-mug-hot', iconClass: 'practice-card-cafe', title: 'practice.cafe.title', sub: 'practice.cafe.sub', tag: 'practice.cafe.tag', image: '/images/landing-chat-practice.webp', imageAlt: 'practice.cafe.imageAlt', loader: () => import('./cafe.js') },
  { id: 'karaoke', icon: 'fa-microphone-lines', iconClass: 'practice-card-karaoke', title: 'practice.karaoke.title', sub: 'practice.karaoke.sub', tag: 'practice.karaoke.tag', image: '/characters/nina-256.webp', imageAlt: 'practice.karaoke.imageAlt', loader: () => import('./karaoke.js') },
  { id: 'mirror', icon: 'fa-wave-square', iconClass: 'practice-card-mirror', title: 'practice.mirror.title', sub: 'practice.mirror.sub', tag: 'practice.mirror.tag', image: '/characters/marco-256.webp', imageAlt: 'practice.mirror.imageAlt', loader: () => import('./mirror.js') },
];

const FEATURED_MISSIONS = Object.freeze([
  { id: 'city-quest', icon: 'fa-map-location-dot', title: 'missions.city.title', sub: 'missions.city.description', level: 'A1', minutes: 6 },
  { id: 'inbox-investigator', icon: 'fa-envelope-open-text', title: 'missions.inbox.title', sub: 'missions.inbox.description', level: 'A2', minutes: 7 },
  { id: 'lost-found-casefile', icon: 'fa-magnifying-glass-location', title: 'missions.lost.title', sub: 'missions.lost.description', level: 'A1', minutes: 6 },
]);

const MIXED_CARD = {
  id: 'mixed',
  icon: 'fa-shuffle',
  iconClass: 'practice-card-mixed',
  title: 'practice.mixed.title',
  sub: 'practice.mixed.sub',
  tag: 'practice.mixed.tag',
  image: '/images/landing-snapshot-practice.webp',
  imageAlt: 'practice.mixed.imageAlt',
};

const PRACTICE_ACTIVITIES = [
  {
    id: 'mastery-check',
    drillMode: 'mastery_check',
    skill: 'speaking',
    skillDelta: 2,
    evidenceRequired: 'graded_checkpoint',
    feedbackType: 'mastery_evidence',
    recommendedNextAction: 'course_topic',
    stepPattern: [],
    icon: 'fa-circle-check',
    iconClass: 'practice-card-checkpoint',
    title: 'chat.lesson.check',
    sub: 'chat.lesson.checkPrompt',
    tag: 'chat.lesson.check',
    image: PRACTICE_ACTIVITY_IMAGES['daily-warmup'],
    imageAlt: 'practice.mixed.imageAlt',
  },
  {
    id: 'daily-warmup',
    drillMode: 'daily_warmup',
    skill: 'speaking',
    skillDelta: 2,
    evidenceRequired: 'mixed_reps',
    feedbackType: 'balanced_loop',
    recommendedNextAction: 'image_quest',
    stepPattern: ['listen', 'choice', 'speak', 'save'],
    icon: 'fa-sun',
    iconClass: 'practice-card-warmup',
    title: 'practice.activities.dailyWarmup.title',
    sub: 'practice.activities.dailyWarmup.sub',
    tag: 'practice.activities.dailyWarmup.tag',
    image: PRACTICE_ACTIVITY_IMAGES['daily-warmup'],
    imageAlt: 'practice.activities.dailyWarmup.imageAlt',
  },
  {
    id: 'pronunciation-tuneup',
    drillMode: 'pronunciation_tuneup',
    skill: 'pronunciation',
    skillDelta: 3,
    evidenceRequired: 'recording_scored',
    feedbackType: 'pronunciation_score',
    recommendedNextAction: 'voice_replay',
    stepPattern: ['listen', 'speak', 'speak', 'choice'],
    icon: 'fa-volume-high',
    iconClass: 'practice-card-pronunciation',
    title: 'practice.activities.pronunciationTuneup.title',
    sub: 'practice.activities.pronunciationTuneup.sub',
    tag: 'practice.activities.pronunciationTuneup.tag',
    image: PRACTICE_ACTIVITY_IMAGES['pronunciation-tuneup'],
    imageAlt: 'practice.activities.pronunciationTuneup.imageAlt',
  },
  {
    id: 'grammar-repair',
    drillMode: 'grammar_repair',
    skill: 'grammar',
    skillDelta: 2,
    evidenceRequired: 'grammar_choice',
    feedbackType: 'grammar_contrast',
    recommendedNextAction: 'chat_grammar',
    stepPattern: ['choice', 'speak', 'choice', 'save'],
    icon: 'fa-screwdriver-wrench',
    iconClass: 'practice-card-grammar',
    title: 'practice.activities.grammarRepair.title',
    sub: 'practice.activities.grammarRepair.sub',
    tag: 'practice.activities.grammarRepair.tag',
    image: PRACTICE_ACTIVITY_IMAGES['grammar-repair'],
    imageAlt: 'practice.activities.grammarRepair.imageAlt',
  },
  {
    id: 'mistake-remix',
    drillMode: 'mistake_remix',
    skill: 'vocab',
    skillDelta: 2,
    evidenceRequired: 'weak_item_retrieval',
    feedbackType: 'corrective_remix',
    recommendedNextAction: 'review_vocab',
    stepPattern: ['choice', 'listen', 'choice', 'speak'],
    icon: 'fa-arrows-rotate',
    iconClass: 'practice-card-grammar',
    title: 'practice.activities.mistakeRemix.title',
    sub: 'practice.activities.mistakeRemix.sub',
    tag: 'practice.activities.mistakeRemix.tag',
    image: PRACTICE_ACTIVITY_IMAGES['grammar-repair'],
    imageAlt: 'practice.activities.mistakeRemix.imageAlt',
  },
  {
    id: 'travel-survival',
    drillMode: 'travel_survival',
    skill: 'speaking',
    skillDelta: 2,
    evidenceRequired: 'scenario_replies',
    feedbackType: 'roleplay_goal',
    recommendedNextAction: 'chat_roleplay',
    stepPattern: ['listen', 'choice', 'speak', 'save', 'choice'],
    icon: 'fa-suitcase-rolling',
    iconClass: 'practice-card-travel',
    title: 'practice.activities.travelSurvival.title',
    sub: 'practice.activities.travelSurvival.sub',
    tag: 'practice.activities.travelSurvival.tag',
    image: PRACTICE_ACTIVITY_IMAGES['travel-survival'],
    imageAlt: 'practice.activities.travelSurvival.imageAlt',
  },
  {
    id: 'work-interview',
    drillMode: 'work_interview',
    skill: 'speaking',
    skillDelta: 3,
    evidenceRequired: 'scenario_replies',
    feedbackType: 'professional_reply',
    recommendedNextAction: 'chat_roleplay',
    stepPattern: ['choice', 'speak', 'speak', 'save', 'choice'],
    icon: 'fa-briefcase',
    iconClass: 'practice-card-work',
    title: 'practice.activities.workInterview.title',
    sub: 'practice.activities.workInterview.sub',
    tag: 'practice.activities.workInterview.tag',
    image: PRACTICE_ACTIVITY_IMAGES['work-interview'],
    imageAlt: 'practice.activities.workInterview.imageAlt',
  },
  {
    id: 'listening-boost',
    drillMode: 'listening_boost',
    skill: 'listening',
    skillDelta: 3,
    evidenceRequired: 'audio_played',
    feedbackType: 'delayed_transcript',
    recommendedNextAction: 'voice_replay',
    stepPattern: ['listen', 'listen', 'choice', 'speak'],
    icon: 'fa-headphones-simple',
    iconClass: 'practice-card-listening',
    title: 'practice.activities.listeningBoost.title',
    sub: 'practice.activities.listeningBoost.sub',
    tag: 'practice.activities.listeningBoost.tag',
    image: PRACTICE_ACTIVITY_IMAGES['listening-boost'],
    imageAlt: 'practice.activities.listeningBoost.imageAlt',
  },
  {
    id: 'shadow-studio',
    drillMode: 'shadow_studio',
    skill: 'pronunciation',
    skillDelta: 3,
    evidenceRequired: 'timestamped_shadow',
    feedbackType: 'shadow_alignment',
    recommendedNextAction: 'voice_replay',
    stepPattern: ['listen', 'speak', 'listen', 'save'],
    icon: 'fa-headphones-simple',
    iconClass: 'practice-card-shadow',
    title: 'practice.activities.shadowStudio.title',
    sub: 'practice.activities.shadowStudio.sub',
    tag: 'practice.activities.shadowStudio.tag',
    image: PRACTICE_ACTIVITY_IMAGES['shadow-studio'],
    imageAlt: 'practice.activities.shadowStudio.imageAlt',
  },
  {
    id: 'clip-coach',
    drillMode: 'clip_coach',
    skill: 'listening',
    skillDelta: 2,
    evidenceRequired: 'media_transcribed',
    feedbackType: 'clip_phrase_loop',
    recommendedNextAction: 'chat_practice',
    stepPattern: ['listen', 'choice', 'speak', 'save'],
    icon: 'fa-film',
    iconClass: 'practice-card-clip',
    title: 'practice.activities.clipCoach.title',
    sub: 'practice.activities.clipCoach.sub',
    tag: 'practice.activities.clipCoach.tag',
    image: PRACTICE_ACTIVITY_IMAGES['clip-coach'],
    imageAlt: 'practice.activities.clipCoach.imageAlt',
  },
  {
    id: 'music-memory',
    drillMode: 'music_memory',
    skill: 'listening',
    skillDelta: 2,
    evidenceRequired: 'audio_played',
    feedbackType: 'music_prompt',
    recommendedNextAction: 'beat_builder',
    stepPattern: ['listen', 'choice', 'listen', 'speak'],
    icon: 'fa-music',
    iconClass: 'practice-card-music',
    title: 'practice.activities.musicMemory.title',
    sub: 'practice.activities.musicMemory.sub',
    tag: 'practice.activities.musicMemory.tag',
    image: PRACTICE_ACTIVITY_IMAGES['music-memory'],
    imageAlt: 'practice.activities.musicMemory.imageAlt',
  },
  {
    id: 'song-builder',
    drillMode: 'song_builder',
    skill: 'listening',
    skillDelta: 2,
    evidenceRequired: 'audio_played',
    feedbackType: 'learner_song',
    recommendedNextAction: 'beat_builder',
    stepPattern: ['listen', 'choice', 'listen', 'speak'],
    icon: 'fa-music',
    iconClass: 'practice-card-song',
    title: 'practice.activities.songBuilder.title',
    sub: 'practice.activities.songBuilder.sub',
    tag: 'practice.activities.songBuilder.tag',
    image: PRACTICE_ACTIVITY_IMAGES['song-builder'],
    imageAlt: 'practice.activities.songBuilder.imageAlt',
  },
];

const FOCUS_CHIPS = [
  ['fa-headphones', 'practice.focus.listening'],
  ['fa-comment-dots', 'practice.focus.speaking'],
  ['fa-brain', 'practice.focus.vocab'],
  ['fa-bolt', 'practice.focus.interleaving'],
];

const MIXED_STEP_TYPES = ['listen', 'choice', 'speak', 'save'];

const PRACTICE_FLOW = [
  ['fa-wand-magic-sparkles', 'practice.flow.warmup', 'practice.flow.warmupBody', 'practice', { scenario: 'mixed' }],
  ['fa-images', 'practice.flow.arcade', 'practice.flow.arcadeBody', 'games', { mode: 'image-quest' }],
  ['fa-layer-group', 'practice.flow.review', 'practice.flow.reviewBody', 'vocab', {}],
];

const FALLBACK = {
  'play.title': 'Play',
  'play.subtitle': 'Build real recall through missions, skill labs, and quick games chosen from your learning evidence.',
  'play.eyebrow': 'Your next move',
  'play.continue': 'Continue',
  'play.continueSubtitle': 'Pick up where you stopped.',
  'play.forYou': 'For you',
  'play.missions': 'Missions',
  'play.missionsSubtitle': 'Solve scenario rooms with clues, choices, repairs, and a saved ending.',
  'play.missionsTag': 'Scenario rooms',
  'play.missionsImageAlt': 'Scenario mission map and case files',
  'play.skillLabs': 'Skill labs',
  'play.skillLabsSubtitle': 'Focused practice grouped by the skill you are building.',
  'play.quickGames': 'Quick games',
  'play.quickGamesSubtitle': 'Fast, server-verified rounds for a three-minute win.',
  'play.explore': 'Explore',
  'play.exploreSubtitle': 'Browse every legacy mode and specialist activity.',
  'play.resumeMission': 'Resume mission',
  'play.dueReview': 'Due review',
  'play.recommendedQuick': 'Recommended 3-min',
  'play.openArcade': 'Open quick games',
  'play.catalog.dailyMix': 'Daily Mix',
  'play.catalog.wordQuest': 'Word Quest',
  'play.catalog.memoryMatch': 'Memory Match',
  'play.catalog.phraseForge': 'Phrase Forge',
  'play.catalog.contextDetective': 'Context Detective',
  'play.catalog.listeningLab': 'Listening Lab',
  'play.catalog.pronunciationLab': 'Pronunciation Lab',
  'play.catalog.conversationReplay': 'Conversation Replay',
  'play.catalog.mistakeRemix': 'Mistake Remix',
  'play.catalog.missionRooms': 'Mission Rooms',
  'play.catalog.interactiveStory': 'Interactive Story',
  'play.catalog.clipCoach': 'Clip Coach',
  'missions.city.title': 'City Quest',
  'missions.city.description': 'Read the station clues and find the right platform before departure.',
  'missions.inbox.title': 'Inbox Investigator',
  'missions.inbox.description': 'Inspect a scheduling thread and send the clear, polite reply.',
  'missions.lost.title': 'Lost & Found Casefile',
  'missions.lost.description': 'Match the evidence and describe the missing item precisely.',
  'missions.minutes': '{n} min',
  'missions.start': 'Start mission',
  'missions.activeFirst': 'Finish or resume your active mission first.',
  'practice.title': 'Practice Studio',
  'practice.sub': 'Pick a focused session. Real context, your level, your pace.',
  'practice.recommended': 'Recommended next',
  'practice.recommendedBody': 'Start with a 4-step mix that alternates listening, recall, speaking, and saving.',
  'practice.startMixed': 'Start mix',
  'practice.studioHint': 'Switch modes any time.',
  'practice.focus.listening': 'Listening',
  'practice.focus.speaking': 'Speaking',
  'practice.focus.vocab': 'Vocab',
  'practice.focus.interleaving': 'Mixed reps',
  'practice.story.title': 'Story Mode',
  'practice.story.sub': 'Branching narratives - choose where the story goes.',
  'practice.cafe.title': 'Cafe',
  'practice.cafe.sub': 'Order, banter, ask the barista - everyday talk.',
  'practice.karaoke.title': 'Karaoke',
  'practice.karaoke.sub': 'Sing along. Best for pronunciation + listening.',
  'practice.mirror.title': 'Mirror',
  'practice.mirror.sub': 'Speak. The tutor reflects your sentence with corrections.',
  'practice.mixed.title': 'Mixed Practice',
  'practice.mixed.sub': 'Listen, choose, speak, and save new words in one adaptive round.',
  'practice.mixed.tag': '4-step warmup',
  'practice.mixed.imageAlt': 'HablaYa practice studio preview',
  'practice.story.tag': 'Choice story',
  'practice.story.imageAlt': 'Tutor character for story practice',
  'practice.cafe.tag': 'Real-life talk',
  'practice.cafe.imageAlt': 'Learner practicing chat in a cafe-style scene',
  'practice.karaoke.tag': 'Pronunciation',
  'practice.karaoke.imageAlt': 'Tutor character for karaoke practice',
  'practice.mirror.tag': 'Feedback loop',
  'practice.mirror.imageAlt': 'Tutor character for mirror practice',
  'practice.heroAlt': 'HablaYa practice and games preview',
  'practice.flowTitle': 'Today\'s practice loop',
  'practice.flowSubtitle': 'Warm up, play, then lock words into memory.',
  'practice.flow.warmup': 'Warm up',
  'practice.flow.warmupBody': 'Start with an adaptive mixed round.',
  'practice.flow.arcade': 'Play Image Quest',
  'practice.flow.arcadeBody': 'Turn recall into visual arcade reps.',
  'practice.flow.review': 'Review words',
  'practice.flow.reviewBody': 'Finish with spaced repetition.',
  'games.allGames': 'All games',
  'practice.mixed.loading': 'Building your mixed round...',
  'practice.mixed.listen': 'Listen',
  'practice.mixed.choice': 'Choose',
  'practice.mixed.speak': 'Speak',
  'practice.mixed.save': 'Save',
  'practice.mixed.play': 'Play audio',
  'practice.mixed.record': 'Record',
  'practice.mixed.stop': 'Stop',
  'practice.mixed.saveWord': 'Save word',
  'practice.mixed.saved': 'Saved',
  'practice.mixed.next': 'Next step',
  'practice.mixed.completeTitle': 'Studio round complete',
  'practice.mixed.completeBody': 'You finished {n} interleaved reps.',
  'practice.mixed.tryAgain': 'Try another mix',
  'practice.mixed.back': 'Back to studio',
  'practice.mixed.fallback': 'Using starter practice while AI warms up.',
  'practice.mixed.score': 'score',
  'practice.mixed.promptListen': 'Play the audio, then pick the meaning in your head.',
  'practice.mixed.promptChoice': 'Choose the best answer.',
  'practice.mixed.promptSpeak': 'Say the sentence out loud.',
  'practice.mixed.promptSave': 'Save this useful word to your vocabulary list.',
  'practice.mixed.goal': 'Goal',
  'practice.mixed.hiddenUntilAudio': 'Text unlocks after you listen.',
  'practice.mixed.pronunciationCoach': 'Shadow the phrase, then record. Your score and weak words count toward pronunciation progress.',
  'practice.mixed.grammarCoach': 'Notice the pattern, choose the clean sentence, then say it aloud.',
  'practice.mixed.mistakeCoach': 'These prompts remix your recent weak items so each correction gets another useful retrieval.',
  'practice.mixed.travelCoach': 'Treat this like a real travel moment: understand, reply, and save the survival phrase.',
  'practice.mixed.workCoach': 'Answer like an interview: concise, polite, and structured.',
  'practice.mixed.listeningCoach': 'Listen before reading. Your completion should prove listening, not guessing from text.',
  'practice.mixed.shadowCoach': 'Listen for timing, then shadow the phrase out loud before moving on.',
  'practice.mixed.clipCoach': 'Treat the phrase like a clip: catch the words, then turn one into usable speech.',
  'practice.mixed.musicCoach': 'Let the beat carry the phrase, then answer from memory after playback.',
  'practice.mixed.songCoach': 'Sing the phrase once, then answer from memory after the short learner song.',
  'practice.mixed.weakWords': 'Weak words',
  'practice.activitiesTitle': 'Practice activities',
  'practice.activitiesSubtitle': 'Short targeted reps for the situations learners ask for most.',
  'practice.activities.dailyWarmup.title': 'Daily Warmup',
  'practice.activities.dailyWarmup.sub': 'A balanced five-minute mix to start speaking.',
  'practice.activities.dailyWarmup.tag': 'Daily mix',
  'practice.activities.dailyWarmup.imageAlt': 'HablaYa daily warmup practice preview',
  'practice.activities.pronunciationTuneup.title': 'Pronunciation Tuneup',
  'practice.activities.pronunciationTuneup.sub': 'Listen, repeat, and sharpen tricky sounds.',
  'practice.activities.pronunciationTuneup.tag': 'Sound focus',
  'practice.activities.pronunciationTuneup.imageAlt': 'Tutor character for pronunciation practice',
  'practice.activities.grammarRepair.title': 'Grammar Repair',
  'practice.activities.grammarRepair.sub': 'Fix small sentence mistakes before they fossilize.',
  'practice.activities.grammarRepair.tag': 'Accuracy',
  'practice.activities.grammarRepair.imageAlt': 'Tutor character for grammar repair',
  'practice.activities.mistakeRemix.title': 'Mistake Remix',
  'practice.activities.mistakeRemix.sub': 'Turn your recent weak words and misses into a fresh corrective round.',
  'practice.activities.mistakeRemix.tag': 'Your weak spots',
  'practice.activities.mistakeRemix.imageAlt': 'Adaptive practice built from recent mistakes',
  'practice.activities.travelSurvival.title': 'Travel Survival',
  'practice.activities.travelSurvival.sub': 'Airport, hotel, food, transport, and help phrases.',
  'practice.activities.travelSurvival.tag': 'Travel',
  'practice.activities.travelSurvival.imageAlt': 'Travel language practice preview',
  'practice.activities.workInterview.title': 'Work Interview',
  'practice.activities.workInterview.sub': 'Answer professional prompts with cleaner structure.',
  'practice.activities.workInterview.tag': 'Work',
  'practice.activities.workInterview.imageAlt': 'Tutor character for work interview practice',
  'practice.activities.listeningBoost.title': 'Listening Boost',
  'practice.activities.listeningBoost.sub': 'Catch meaning from short natural phrases.',
  'practice.activities.listeningBoost.tag': 'Listening',
  'practice.activities.listeningBoost.imageAlt': 'Voice listening practice preview',
  'practice.activities.shadowStudio.title': 'Shadow Studio',
  'practice.activities.shadowStudio.sub': 'Listen with timing, repeat, then tighten weak sounds.',
  'practice.activities.shadowStudio.tag': 'Shadowing',
  'practice.activities.shadowStudio.imageAlt': 'Learner shadowing audio with headphones',
  'practice.activities.clipCoach.title': 'Clip Coach',
  'practice.activities.clipCoach.sub': 'Turn a short audio or video clip into phrase practice.',
  'practice.activities.clipCoach.tag': 'Clips',
  'practice.activities.clipCoach.imageAlt': 'Chat transcript turning into practice prompts',
  'practice.activities.musicMemory.title': 'Music Memory',
  'practice.activities.musicMemory.sub': 'Use a short beat to remember useful phrases.',
  'practice.activities.musicMemory.tag': 'Music',
  'practice.activities.musicMemory.imageAlt': 'Music-backed vocabulary practice preview',
  'practice.activities.songBuilder.title': 'Song Builder',
  'practice.activities.songBuilder.sub': 'Turn saved words into a tiny sing-along practice loop.',
  'practice.activities.songBuilder.tag': 'Learner song',
  'practice.activities.songBuilder.imageAlt': 'Learner making a short vocabulary song',
  'common.errorTitle': 'Could not load',
  'common.errorBody': 'Something went wrong. Please try again.',
  'common.retry': 'Retry',
  'common.loading': 'Loading...',
};

let _delegate = null;
let _mountSeq = 0;
let _userPrefs = null;
let _mixed = null;
let _mixedAbort = null;
let _hubAbort = null;
let _hubRecommendations = [];
let _missionState = null;
let _courseContext = {};

function nonCourseParams(params = {}) {
  return Object.fromEntries(
    Object.entries(params || {}).filter(([key]) => !isCourseContextParam(key)),
  );
}

function practiceCourseContext(input = {}, prefs = null, fallbackSource = 'practice') {
  return mergeCourseContextV3(
    { source: fallbackSource },
    input,
    prefs ? {
      targetLanguage: prefs.lang,
      nativeLanguage: prefs.nativeLanguage,
      level: prefs.level,
    } : {},
  );
}

function practiceRouteParams(extra = {}, context = _courseContext) {
  return courseContextParamsV3(context, nonCourseParams(extra));
}

function practiceRouteHref(view, extra = {}, context = _courseContext) {
  const params = practiceRouteParams(extra, context);
  const query = new URLSearchParams(params).toString();
  return `#${view}${query ? `?${query}` : ''}`;
}

function courseContextRequestFields(context = _courseContext) {
  const normalized = parseCourseContextV3(context);
  return {
    ...normalized,
    courseSource: normalized.source || '',
    courseContext: normalized,
  };
}

function recommendationCourseContext(item = null) {
  return mergeCourseContextV3(
    _courseContext,
    item?.curriculum,
    item?.courseContext,
    item?.href,
  );
}

function recommendationHref(item = null) {
  const href = String(item?.href || '');
  return href ? appendCourseContextV3(href, recommendationCourseContext(item)) : '';
}

function tr(key, vars = {}) {
  const raw = t(key, vars) || FALLBACK[key] || key;
  return String(raw).replace(/\{(\w+)\}/g, (_, name) => vars[name] ?? '');
}

function escapeHtml(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  })[c]);
}

function findScenario(id) {
  return SCENARIOS.find((s) => s.id === String(id || '').toLowerCase()) || null;
}

function findActivity(id) {
  return PRACTICE_ACTIVITIES.find((activity) => activity.id === String(id || '').toLowerCase()) || null;
}

function shouldAbortMount(seq, activeSeq, rootConnected) {
  return seq !== activeSeq || !rootConnected;
}

function scenarioErrorCopy(scenario) {
  const label = tr(scenario?.title || 'practice.title');
  return {
    title: t('common.errorTitle') || `Could not load ${label}`,
    message: t('common.errorBody') || 'Something went wrong. Please try again.',
    retryLabel: t('common.retry') || 'Retry',
  };
}

function practiceCatalogId(s = {}) {
  return `practice:${s.id || ''}`;
}

function recommendationForPracticeCard(s = {}, recommendations = _hubRecommendations) {
  const id = practiceCatalogId(s);
  return recommendations.find((item) => item.id === id) || null;
}

function rankedPracticeCards(cards = [], recommendations = _hubRecommendations) {
  if (!recommendations.length) return cards;
  const rank = new Map(recommendations.map((item, index) => [item.id, index]));
  return [...cards].sort((a, b) => {
    const ar = rank.has(practiceCatalogId(a)) ? rank.get(practiceCatalogId(a)) : 999;
    const br = rank.has(practiceCatalogId(b)) ? rank.get(practiceCatalogId(b)) : 999;
    return (ar - br) || cards.indexOf(a) - cards.indexOf(b);
  });
}

function recommendationRouteAttrs(item = null) {
  if (!item) return 'data-scenario="mixed"';
  if (item.href) return `data-recommendation-href="${escapeHtml(recommendationHref(item))}"`;
  if (item.type === 'practice-activity') {
    return `data-scenario="mixed" data-activity="${escapeHtml(item.targetId)}"`;
  }
  return `data-scenario="${escapeHtml(item.targetId || 'mixed')}"`;
}

function recommendationHasTopicHref(item = null) {
  return Boolean(parseCourseContextV3(item?.href || '').topicId);
}

function hubCardRouteAttrs(s = {}, recommendation = null) {
  if (recommendation?.href && (s.id !== 'mastery-check' || recommendationHasTopicHref(recommendation))) {
    return recommendationRouteAttrs(recommendation);
  }
  if (s.id === 'mastery-check') {
    return `data-practice-route="you" data-practice-params="${escapeHtml(JSON.stringify({ tab: 'progress' }))}"`;
  }
  const scenario = s.scenario || (s.drillMode ? 'mixed' : s.id);
  const activityAttr = s.drillMode ? ` data-activity="${escapeHtml(s.id)}"` : '';
  return `data-scenario="${escapeHtml(scenario)}"${activityAttr}`;
}

function catalogTitle(item = null) {
  return item ? (t(item.titleKey) || item.fallbackTitle || item.targetId) : tr('practice.startMixed');
}

function hubCardHTML(s, recommendations = _hubRecommendations) {
  const recommendation = recommendationForPracticeCard(s, recommendations);
  const routeAttrs = hubCardRouteAttrs(s, recommendation);
  return `
    <button type="button" class="practice-card glass ui-ripple ui-haptic-press ${s.iconClass}" ${routeAttrs}>
      <span class="practice-card-media">
        <img src="${escapeHtml(s.image)}" alt="${escapeHtml(tr(s.imageAlt))}" loading="lazy" decoding="async">
      </span>
      <span class="practice-card-text">
        <span class="practice-card-kicker"><i class="fa-solid ${s.icon}" aria-hidden="true"></i>${escapeHtml(recommendation ? (t('games.recommendedShort') || 'Next') : tr(s.tag))}</span>
        <strong>${escapeHtml(tr(s.title))}</strong>
        <small>${escapeHtml(tr(s.sub))}</small>
      </span>
      <span class="practice-card-arrow" aria-hidden="true">&rarr;</span>
    </button>`;
}

function playCollectionCardHTML(collection) {
  const params = JSON.stringify(collection.params || {});
  const sectionKey = {
    'for-you': 'play.forYou',
    'skill-labs': 'play.skillLabs',
    'quick-games': 'play.quickGames',
    missions: 'play.missions',
    explore: 'play.explore',
  }[collection.section] || 'play.explore';
  const icon = {
    'daily-mix': 'fa-shuffle',
    'word-quest': 'fa-images',
    'memory-match': 'fa-clone',
    'phrase-forge': 'fa-grip-lines',
    'context-detective': 'fa-compass',
    'listening-lab': 'fa-headphones-simple',
    'pronunciation-lab': 'fa-wave-square',
    'conversation-replay': 'fa-comments',
    'mistake-remix': 'fa-arrows-rotate',
  }[collection.id] || 'fa-puzzle-piece';
  return `<button type="button" class="play-collection-card ui-ripple" data-play-route="${escapeHtml(collection.route)}" data-play-params="${escapeHtml(params)}">
    <span class="play-collection-icon" aria-hidden="true"><i class="fa-solid ${icon}"></i></span>
    <span><strong>${escapeHtml(tr(collection.titleKey))}</strong><small>${escapeHtml(tr(sectionKey))}</small></span>
    <i class="fa-solid fa-arrow-right" aria-hidden="true"></i>
  </button>`;
}

function missionPreviewHTML(mission, activeRun = null) {
  const isActive = activeRun?.mission?.id === mission.id;
  const blocked = Boolean(activeRun?.mission?.id && !isActive);
  return `<button type="button" class="play-mission-card ui-ripple ${isActive ? 'is-active' : ''}" data-featured-mission="${escapeHtml(mission.id)}" ${blocked ? 'disabled aria-disabled="true"' : ''}>
    <span class="play-mission-icon" aria-hidden="true"><i class="fa-solid ${mission.icon}"></i></span>
    <span class="play-mission-copy">
      <span class="play-mission-meta"><strong>${escapeHtml(mission.level)}</strong><span>${escapeHtml(tr('missions.minutes', { n: mission.minutes }))}</span></span>
      <strong>${escapeHtml(tr(mission.title))}</strong>
      <small>${escapeHtml(tr(mission.sub))}</small>
    </span>
    <span class="play-mission-cta">${escapeHtml(tr(blocked ? 'missions.activeFirst' : isActive ? 'play.resumeMission' : 'missions.start'))}${blocked ? '' : '<i class="fa-solid fa-arrow-right" aria-hidden="true"></i>'}</span>
  </button>`;
}

function continueMissionHTML(activeRun = null) {
  if (!activeRun?.mission?.id) return '';
  const progress = activeRun.progress || {};
  return `<section class="play-section play-continue" aria-labelledby="play-continue-title">
    <div class="play-section-head"><div><h2 id="play-continue-title">${escapeHtml(tr('play.continue'))}</h2><p>${escapeHtml(tr('play.continueSubtitle'))}</p></div></div>
    <button type="button" class="play-continue-card ui-ripple" data-featured-mission="${escapeHtml(activeRun.mission.id)}">
      <span class="play-continue-icon" aria-hidden="true"><i class="fa-solid ${escapeHtml(activeRun.mission.icon || 'fa-door-open')}"></i></span>
      <span><small>${escapeHtml(tr('play.resumeMission'))}</small><strong>${escapeHtml(t(activeRun.mission.titleKey) || activeRun.mission.fallbackTitle || activeRun.mission.id)}</strong><span>${Math.max(0, Number(progress.percent || 0))}%</span></span>
      <span class="play-continue-meter" aria-hidden="true"><span style="transform:scaleX(${Math.max(0, Math.min(1, Number(progress.percent || 0) / 100)).toFixed(3)})"></span></span>
      <i class="fa-solid fa-arrow-right" aria-hidden="true"></i>
    </button>
  </section>`;
}

function hubHTML({ recommendations = _hubRecommendations, courseContext = _courseContext } = {}) {
  const cards = rankedPracticeCards([MIXED_CARD, ...SCENARIOS], recommendations)
    .map((card) => hubCardHTML(card, recommendations)).join('');
  const activities = rankedPracticeCards(PRACTICE_ACTIVITIES, recommendations)
    .map((card) => hubCardHTML(card, recommendations)).join('');
  const recommended = recommendations.find((item) => item.surface === 'practice') || null;
  const chips = FOCUS_CHIPS.map(([icon, key]) => `
    <span class="practice-focus-chip"><i class="fa-solid ${icon}" aria-hidden="true"></i>${escapeHtml(tr(key))}</span>
  `).join('');
  const flow = PRACTICE_FLOW.map(([icon, title, body, view, params], index) => `
    <button type="button" class="practice-flow-step ui-ripple" data-practice-route="${view}" data-practice-params="${escapeHtml(JSON.stringify(params))}">
      <span class="practice-flow-index">${index + 1}</span>
      <span class="practice-flow-icon" aria-hidden="true"><i class="fa-solid ${icon}"></i></span>
      <span>
        <strong>${escapeHtml(tr(title))}</strong>
        <small>${escapeHtml(tr(body))}</small>
      </span>
    </button>
  `).join('');
  const activeMission = _missionState?.activeRun || null;
  const missions = FEATURED_MISSIONS.map((mission) => missionPreviewHTML(mission, activeMission)).join('');
  const skillLabs = playCollectionsForSection('skill-labs').map(playCollectionCardHTML).join('');
  const quickGames = playCollectionsForSection('quick-games').map(playCollectionCardHTML).join('');

  return `
    <div class="practice-shell practice-studio ui-page-shell tw:mx-auto tw:w-full tw:max-w-6xl tw:min-w-0">
      <header class="practice-hero practice-studio-hero ui-page-header">
        <div>
          <span class="practice-eyebrow"><i class="fa-solid fa-puzzle-piece" aria-hidden="true"></i>${escapeHtml(tr('play.eyebrow'))}</span>
          <h1>${escapeHtml(tr('play.title'))}</h1>
          <p class="muted">${escapeHtml(tr('play.subtitle'))}</p>
        </div>
        <figure class="practice-hero-visual">
          <img src="/images/landing-snapshot-practice.webp" alt="${escapeHtml(tr('practice.heroAlt'))}" loading="lazy" decoding="async">
          <figcaption>
            <strong>${escapeHtml(catalogTitle(recommended))}</strong>
            <small>${escapeHtml(recommended?.reasonKey ? (t(recommended.reasonKey, recommended.reasonVars || {}) || recommended.fallbackReason) : (recommended?.audioEnhanced ? (t('activity.audioEnhanced') || 'Audio-ready') : tr('practice.recommendedBody')))}</small>
          </figcaption>
          <div class="practice-hero-actions">
            <button type="button" class="practice-reco ui-ripple ui-haptic-press" ${recommendationRouteAttrs(recommended)}>
              <span>${escapeHtml(catalogTitle(recommended))}</span>
              <i class="fa-solid fa-arrow-right" aria-hidden="true"></i>
            </button>
            <a class="btn btn-ghost practice-games-cta ui-ripple ui-haptic-press" href="${escapeHtml(practiceRouteHref('games', {}, courseContext))}">
              <i class="fa-solid fa-gamepad" aria-hidden="true"></i>
              <span>${escapeHtml(tr('play.openArcade'))}</span>
            </a>
          </div>
        </figure>
      </header>
      <div class="practice-focus-row" aria-label="${escapeHtml(tr('practice.studioHint'))}">
        ${chips}
      </div>
      ${continueMissionHTML(activeMission)}
      <section class="play-section play-missions" aria-labelledby="play-missions-title">
        <div class="play-section-head"><div><h2 id="play-missions-title">${escapeHtml(tr('play.missions'))}</h2><p>${escapeHtml(tr('play.missionsSubtitle'))}</p></div><button type="button" class="play-section-link" data-scenario="missions">${escapeHtml(tr('play.catalog.missionRooms'))}<i class="fa-solid fa-arrow-right" aria-hidden="true"></i></button></div>
        <div class="play-mission-grid">${missions}</div>
      </section>
      <section class="play-section play-skill-labs" aria-labelledby="play-skill-labs-title">
        <div class="play-section-head"><div><h2 id="play-skill-labs-title">${escapeHtml(tr('play.skillLabs'))}</h2><p>${escapeHtml(tr('play.skillLabsSubtitle'))}</p></div></div>
        <div class="play-collection-grid">${skillLabs}</div>
      </section>
      <section class="play-section play-quick-games" aria-labelledby="play-quick-games-title">
        <div class="play-section-head"><div><h2 id="play-quick-games-title">${escapeHtml(tr('play.quickGames'))}</h2><p>${escapeHtml(tr('play.quickGamesSubtitle'))}</p></div><a class="play-section-link" href="${escapeHtml(practiceRouteHref('games', {}, courseContext))}">${escapeHtml(tr('play.openArcade'))}<i class="fa-solid fa-arrow-right" aria-hidden="true"></i></a></div>
        <div class="play-collection-grid">${quickGames}</div>
      </section>
      <details class="practice-browse-all ui-section-card play-explore">
        <summary><strong>${escapeHtml(tr('play.explore'))}</strong><span>${escapeHtml(tr('play.exploreSubtitle'))}</span></summary>
        <div class="practice-browse-body">
          <div class="practice-grid" data-slot="grid">
            ${cards}
          </div>
          <details class="practice-activity-section">
            <summary>
              <strong>${escapeHtml(tr('practice.activitiesTitle'))}</strong>
              <span>${escapeHtml(tr('practice.activitiesSubtitle'))}</span>
            </summary>
            <div class="practice-grid practice-activity-grid">${activities}</div>
          </details>
        </div>
      </details>
      <section class="ui-card ui-section-card practice-flow glass" aria-label="${escapeHtml(tr('practice.flowTitle'))}">
        <div class="practice-flow-head">
          <strong>${escapeHtml(tr('practice.flowTitle'))}</strong>
          <span>${escapeHtml(tr('practice.flowSubtitle'))}</span>
        </div>
        <div class="practice-flow-grid">${flow}</div>
      </section>
    </div>`;
}

function scenarioLoadingHTML(scenario) {
  const title = findScenario(scenario)?.title;
  return `
    <div class="practice-shell tw:mx-auto tw:w-full tw:max-w-6xl tw:min-w-0">
      <section class="ui-card practice-loading glass" role="status" aria-live="polite">
        <div>
          <strong>${escapeHtml(tr(title || 'practice.title'))}</strong>
          <p class="muted">${escapeHtml(t('common.loading') || 'Loading...')}</p>
        </div>
        ${skeletonHTML({ kind: 'block', height: '180px' })}
      </section>
    </div>`;
}

function renderScenarioError(root, scenario, retry) {
  const copy = scenarioErrorCopy(scenario);
  root.innerHTML = `
    <div class="practice-shell tw:mx-auto tw:w-full tw:max-w-6xl tw:min-w-0">
      <section class="practice-loading" data-slot="scenario-error"></section>
    </div>`;
  root.querySelector('[data-slot="scenario-error"]')?.appendChild(createErrorState({
    title: copy.title,
    message: copy.message,
    retryLabel: copy.retryLabel,
    onRetry: retry,
    variant: 'centered',
  }));
}

async function mountHub(root, seq) {
  _hubAbort?.abort();
  _hubAbort = new AbortController();
  const signal = _hubAbort.signal;
  const prefs = await resolveUserPrefs({ signal, courseContext: _courseContext });
  if (signal.aborted || shouldAbortMount(seq, _mountSeq, root.isConnected)) return;
  _courseContext = practiceCourseContext(_courseContext, prefs);
  try {
    const query = new URLSearchParams(courseContextParamsV3(_courseContext, {
      language: prefs.lang,
      recommendationLimit: '40',
    }));
    const response = await api(`/api/next-action?${query.toString()}`, {
      method: 'GET',
      timeoutMs: 12000,
      signal,
    });
    if (signal.aborted || shouldAbortMount(seq, _mountSeq, root.isConnected)) return;
    _hubRecommendations = (response?.recommendations || []).filter((item) => item.surface === 'practice');
  } catch (error) {
    if (signal.aborted || shouldAbortMount(seq, _mountSeq, root.isConnected)) return;
    _hubRecommendations = [];
  }
  try {
    const missionQuery = new URLSearchParams({ language: prefs.lang });
    _missionState = await api(`/api/missions?action=state&${missionQuery.toString()}`, {
      method: 'GET',
      timeoutMs: 12000,
      signal,
    });
  } catch {
    if (signal.aborted || shouldAbortMount(seq, _mountSeq, root.isConnected)) return;
    _missionState = null;
  }
  if (!_hubRecommendations.length) {
    _hubRecommendations = buildActivityRecommendations({
      surface: 'practice',
      language: prefs.lang,
      nativeLanguage: prefs.nativeLanguage,
      level: prefs.level,
      audioBoost: true,
    }, { surface: 'practice', limit: 20 });
  }
  if (signal.aborted || shouldAbortMount(seq, _mountSeq, root.isConnected)) return;
  root.innerHTML = hubHTML();
  const top = _hubRecommendations.find((item) => item.surface === 'practice');
  if (top) trackEvent('activity_recommendation_shown', { surface: 'practice', mode: top.targetId, score: top.score });
  const grid = root.querySelector('[data-slot="grid"]');
  root.addEventListener('click', (e) => {
    if (signal.aborted || shouldAbortMount(seq, _mountSeq, root.isConnected)) return;
    const contextual = e.target.closest('[data-recommendation-href]');
    if (contextual) {
      location.hash = contextual.dataset.recommendationHref;
      return;
    }
    const featuredMission = e.target.closest('[data-featured-mission]');
    if (featuredMission) {
      const mission = featuredMission.dataset.featuredMission;
      trackEvent('mission_card_clicked', { mission, source: 'play_hub' });
      navigate('practice', practiceRouteParams({ scenario: 'missions', mission }));
      return;
    }
    const playRoute = e.target.closest('[data-play-route]');
    if (playRoute) {
      let params = {};
      try { params = JSON.parse(playRoute.dataset.playParams || '{}'); } catch {}
      trackEvent('play_collection_clicked', { route: playRoute.dataset.playRoute, target: params.mode || params.activity || params.scenario || '' });
      navigate(playRoute.dataset.playRoute, practiceRouteParams(params));
      return;
    }
    const route = e.target.closest('[data-practice-route]');
    if (route) {
      let params = {};
      try { params = JSON.parse(route.dataset.practiceParams || '{}'); } catch {}
      navigate(route.dataset.practiceRoute, practiceRouteParams(params));
      return;
    }
    const btn = e.target.closest('[data-scenario]');
    if (!btn) return;
    const id = btn.dataset.scenario;
    const activity = btn.dataset.activity || '';
    const catalogId = `practice:${activity || id}`;
    const rec = _hubRecommendations.find((item) => item.id === catalogId);
    if (rec) trackEvent('activity_recommendation_clicked', { surface: 'practice', mode: rec.targetId, score: rec.score });
    trackEvent('practice_scenario_open', { scenario: id, activity });
    navigate('practice', practiceRouteParams(
      { scenario: id, ...(activity ? { activity } : {}) },
      rec ? recommendationCourseContext(rec) : _courseContext,
    ));
  }, { signal });
  staggerCards(grid, { stagger: 0.05, fromY: 8, duration: 0.35 }).catch(() => {});
  pageEnter(root).catch(() => {});
}

async function resolveUserPrefs({ signal, courseContext = _courseContext } = {}) {
  const requested = parseCourseContextV3(courseContext);
  if (_userPrefs) {
    return {
      lang: requested.targetLanguage || _userPrefs.lang,
      nativeLanguage: requested.nativeLanguage || _userPrefs.nativeLanguage,
      level: normalizeLevel(requested.level || _userPrefs.level, DEFAULT_LEVEL),
    };
  }
  try {
    const me = await api('/api/me', { method: 'GET', signal });
    if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');
    const active = me?.activeTrack || {};
    _userPrefs = {
      lang: requested.targetLanguage || active.targetLanguage || me?.activeTargetLanguage || me?.targetLanguage || 'en',
      nativeLanguage: requested.nativeLanguage || active.nativeLanguage || me?.nativeLanguage || 'es',
      level: normalizeLevel(requested.level || active.cefrLevel || me?.cefrLevel, DEFAULT_LEVEL),
    };
  } catch (error) {
    if (signal?.aborted) return null;
    _userPrefs = {
      lang: requested.targetLanguage || 'en',
      nativeLanguage: requested.nativeLanguage || 'es',
      level: normalizeLevel(requested.level, DEFAULT_LEVEL),
    };
  }
  return _userPrefs;
}

function mixedFallbackItems(language = 'en') {
  return starterMixedItems(language, 8, DEFAULT_LEVEL);
}

function normalizeMixedItems(items = [], language = 'en', count = 4, { allowFallback = true, mastery = false } = {}) {
  const targetCount = Math.max(1, Math.min(8, Number(count) || 4));
  const fallbackBase = mixedFallbackItems(language);
  const fallback = [];
  while (fallback.length < targetCount) {
    const source = fallbackBase[fallback.length % fallbackBase.length];
    fallback.push({ ...source, id: `${source.id}-${Math.floor(fallback.length / fallbackBase.length)}` });
  }
  const clean = (Array.isArray(items) ? items : []).map((item, index) => {
    const answer = String(item?.answer || '').trim();
    const options = uniqueDrillOptions(item?.options, language, 4);
    if (!mastery && answer && !options.some((option) => sameDrillText(option, answer, language))) options.unshift(answer);
    return {
      id: String(item?.id || `mixed-${index + 1}`),
      prompt: String(item?.prompt || item?.nativeTranslation || answer).trim(),
      answer,
      options: options.slice(0, 4),
      responseType: String(item?.responseType || '').trim(),
      evidenceRole: String(item?.evidenceRole || '').trim(),
      skill: String(item?.skill || '').trim(),
      targetText: String(item?.targetText || '').trim(),
      sentence: String(item?.sentence || item?.audioText || item?.targetText || answer).trim(),
      nativeTranslation: String(item?.nativeTranslation || '').trim(),
      explanation: String(item?.explanation || '').trim(),
      audioText: String(item?.audioText || item?.sentence || item?.targetText || answer).trim(),
      difficulty: normalizeLevel(item?.difficulty, DEFAULT_LEVEL),
    };
  }).filter((item) => (!mastery
    ? Boolean((item.prompt || item.responseType === 'listen')
      && (item.responseType !== 'choice' || item.options.length >= 2))
    : (
      item.answer
      && item.sentence
      && item.prompt
      && item.options.length >= 3
      && item.options.filter((option) => sameDrillText(option, item.answer, language)).length === 1
      && !promptRevealsDrillAnswer(item.prompt, item.answer, language)
    )));
  return allowFallback ? [...clean, ...fallback].slice(0, targetCount) : clean.slice(0, targetCount);
}

function normalizeMasteryItems(items = [], count = 5, language = 'en') {
  const responseTypes = new Set(['choice', 'listen_choice', 'typed_recall', 'productive']);
  const evidenceRoles = new Set(['receptive', 'retrieval', 'productive', 'transfer']);
  const clean = (Array.isArray(items) ? items : []).map((item, index) => ({
    id: String(item?.id || `mastery-${index + 1}`).slice(0, 80),
    prompt: String(item?.prompt || '').trim().slice(0, 240),
    responseType: responseTypes.has(item?.responseType) ? item.responseType : '',
    evidenceRole: evidenceRoles.has(item?.evidenceRole) ? item.evidenceRole : '',
    skill: String(item?.skill || '').trim().slice(0, 40),
    options: uniqueDrillOptions(item?.options, language, 4),
    audioText: String(item?.audioText || '').trim().slice(0, 240),
    nativeTranslation: String(item?.nativeTranslation || '').trim().slice(0, 240),
    difficulty: normalizeLevel(item?.difficulty, DEFAULT_LEVEL),
  })).filter((item) => item.prompt
    && item.responseType
    && item.evidenceRole
    && item.skill
    && ((item.responseType === 'choice' || item.responseType === 'listen_choice')
      ? item.options.length >= 3
      : item.options.length === 0));
  const roles = new Set(clean.map((item) => item.evidenceRole));
  const valid = clean.length >= 4
    && clean.length <= 6
    && ['receptive', 'retrieval', 'productive', 'transfer'].every((role) => roles.has(role))
    && clean.some((item) => item.responseType === 'productive');
  return valid ? clean.slice(0, Math.max(4, Math.min(6, count))) : [];
}

function curriculumContextFromParams(params = {}, activity = null) {
  const context = mergeCourseContextV3(_courseContext, params);
  const topicId = String(context.topicId || '').trim();
  if (!topicId) return null;
  const skill = activity?.skill || '';
  return {
    topicId,
    lessonId: context.lessonId || null,
    chapterId: context.chapterId || null,
    contentId: context.contentId || null,
    contentVersion: context.contentVersion || null,
    canDoId: context.canDoId || null,
    courseRunId: context.courseRunId || null,
    source: context.source || 'practice',
    questStep: context.questStep || null,
    dialect: context.dialect || null,
    script: context.script || null,
    skillTargets: skill ? [skill] : [],
  };
}

function checkpointScopeFromParams(params = {}, activity = null) {
  return activity?.id === 'mastery-check' && params.scope === 'level'
    ? 'level'
    : 'topic';
}

async function loadMixedItems(prefs, activity = null, curriculum = null, {
  signal,
  courseContext = {},
  checkpointScope = 'topic',
} = {}) {
  let seeds = [];
  const mastery = activity?.id === 'mastery-check';
  const levelCheckpoint = mastery && checkpointScope === 'level';
  const count = levelCheckpoint
    ? 6
    : activity?.stepPattern?.length || (activity ? 5 : 4);
  if (mastery && !levelCheckpoint && !curriculum?.topicId) {
    return { items: [], source: 'unavailable', curriculum: null, error: 'invalid_mastery_context' };
  }
  try {
    const vocab = await api(`/api/vocab?status=all&limit=40&language=${encodeURIComponent(prefs.lang)}`, { method: 'GET', signal });
    seeds = (vocab?.items || []).map((item) => item.lemma || item.word).filter(Boolean).slice(0, 8);
  } catch {}
  try {
    const generated = await api('/api/drills', {
      method: 'POST',
      body: {
        kind: 'mixed_practice',
        language: prefs.lang,
        nativeLanguage: prefs.nativeLanguage,
        level: prefs.level,
        ...courseContextRequestFields(courseContext),
        mode: activity?.drillMode || 'practice_studio',
        activityId: activity?.id || 'mixed',
        ...(mastery ? { scope: levelCheckpoint ? 'level' : 'topic' } : {}),
        curriculum,
        topicId: curriculum?.topicId || null,
        lessonId: curriculum?.lessonId || null,
        skillTargets: curriculum?.skillTargets || [],
        seedWords: seeds,
        count,
      },
      timeoutMs: 35000,
      signal,
    });
    const items = mastery
      ? normalizeMasteryItems(generated?.items || [], count, prefs.lang)
      : normalizeMixedItems(generated?.items || [], prefs.lang, count, { allowFallback: false });
    if (mastery && (!generated?.attemptId || items.length < 4)) {
      return { items: [], source: 'unavailable', curriculum: generated?.curriculum || curriculum || null, error: 'insufficient_mastery_items' };
    }
    return {
      items,
      attemptId: generated?.attemptId || null,
      contract: generated?.contract || null,
      source: generated?.adaptation?.source === 'activity_summary'
        ? 'mistakes'
        : generated?.cached ? 'reviewed' : 'generated',
      curriculum: generated?.curriculum || curriculum || null,
      scope: generated?.scope || (levelCheckpoint ? 'level' : 'topic'),
      level: generated?.level || prefs.level,
    };
  } catch (error) {
    return { items: [], source: 'unavailable', curriculum: curriculum || null, error: error?.code || 'drills_unavailable' };
  }
}

function mixedStepType(index, activity = null) {
  const pattern = Array.isArray(activity?.stepPattern) && activity.stepPattern.length
    ? activity.stepPattern
    : MIXED_STEP_TYPES;
  return pattern[index % pattern.length] || 'choice';
}

function mixedItemStepType(item, index, activity = null) {
  if (activity?.id !== 'mastery-check') {
    if (item?.responseType === 'listen') return 'listen';
    if (item?.responseType === 'choice') return 'choice';
    if (item?.responseType === 'pronunciation') return 'speak';
    if (item?.responseType === 'save') return 'save';
    // Compatibility for starter rows and attempts created before typed
    // PracticeContractV3. New server attempts always carry responseType.
    return mixedStepType(index, activity);
  }
  if (item?.responseType === 'listen_choice') return 'listen';
  if (item?.responseType === 'choice') return 'choice';
  return item?.responseType === 'typed_recall' ? 'write' : 'produce';
}

function mixedLoadingHTML() {
  return `
    <div class="practice-shell tw:mx-auto tw:w-full tw:max-w-6xl tw:min-w-0">
      <section class="ui-card practice-loading glass" role="status" aria-live="polite">
        <div>
          <strong>${escapeHtml(tr('practice.mixed.title'))}</strong>
          <p class="muted">${escapeHtml(tr('practice.mixed.loading'))}</p>
        </div>
        ${skeletonHTML({ kind: 'block', height: '240px' })}
      </section>
    </div>`;
}

function mixedShellHTML() {
  const total = _mixed?.items?.length || 0;
  const current = Math.min((_mixed?.index || 0) + 1, Math.max(1, total));
  const titleKey = _mixed?.activity?.title || 'practice.mixed.title';
  const subKey = _mixed?.activity?.sub || '';
  const curriculum = _mixed?.curriculum || null;
  return `
    <div class="practice-shell practice-mixed-shell tw:mx-auto tw:w-full tw:max-w-6xl tw:min-w-0">
      <header class="practice-mixed-head">
        <button type="button" class="icon-btn ui-ripple" data-mixed-act="back" aria-label="${escapeHtml(tr('practice.mixed.back'))}">
          <i class="fa-solid fa-arrow-left" aria-hidden="true"></i>
        </button>
        <div>
          <span class="practice-eyebrow"><i class="fa-solid fa-shuffle" aria-hidden="true"></i>${escapeHtml(tr('practice.mixed.title'))}</span>
          <h1>${escapeHtml(tr(titleKey))}</h1>
          ${subKey ? `<p class="muted">${escapeHtml(tr(subKey))}</p>` : ''}
          ${curriculum?.topicId ? `<div class="practice-topic-chip"><i class="fa-solid fa-route" aria-hidden="true"></i><span>${escapeHtml(curriculum.topicTitle || curriculum.topicId)}</span></div>` : ''}
        </div>
        <div class="practice-mixed-score">
          <strong>${Math.max(0, _mixed?.score || 0)}</strong>
          <span>${escapeHtml(tr('practice.mixed.score'))}</span>
        </div>
      </header>
      ${_mixed?.activity?.id === 'clip-coach' ? '<input type="file" accept="audio/*,video/*" data-clip-coach-input hidden>' : ''}
      <div class="games-progressbar practice-mixed-progress" role="progressbar" aria-valuemin="0" aria-valuemax="${total}" aria-valuenow="${_mixed?.index || 0}">
        <span style="transform:scaleX(${total ? ((_mixed.index || 0) / total).toFixed(3) : '0'})"></span>
      </div>
      <section class="ui-card practice-mixed-card glass" data-slot="mixed-card" aria-live="polite"></section>
      <footer class="practice-mixed-foot muted">${current} / ${Math.max(1, total)}</footer>
    </div>`;
}

function stepLabel(type) {
  return tr(`practice.mixed.${type}`);
}

function stepPrompt(type) {
  return tr(`practice.mixed.prompt${type[0].toUpperCase()}${type.slice(1)}`);
}

function activityCoachCopy(activity, type) {
  const id = activity?.id || 'mixed';
  if (id === 'mastery-check') return t('chat.lesson.checkPrompt') || 'Answer each item so the checkpoint reflects what you can do now.';
  if (id === 'pronunciation-tuneup') return tr('practice.mixed.pronunciationCoach');
  if (id === 'grammar-repair') return tr('practice.mixed.grammarCoach');
  if (id === 'mistake-remix') return tr('practice.mixed.mistakeCoach');
  if (id === 'travel-survival') return tr('practice.mixed.travelCoach');
  if (id === 'work-interview') return tr('practice.mixed.workCoach');
  if (id === 'listening-boost') return tr('practice.mixed.listeningCoach');
  if (id === 'shadow-studio') return tr('practice.mixed.shadowCoach');
  if (id === 'clip-coach') return tr('practice.mixed.clipCoach');
  if (id === 'music-memory') return tr('practice.mixed.musicCoach');
  if (id === 'song-builder') return tr('practice.mixed.songCoach');
  if (type === 'listen') return tr('practice.mixed.listeningCoach');
  if (type === 'choice') return tr('practice.mixed.promptChoice');
  return type === 'save'
    ? tr('practice.mixed.promptSave')
    : tr('practice.mixed.promptSpeak');
}

function activityCoachHTML(activity, type, item) {
  if (!activity) return '';
  const extra = activity.id === 'grammar-repair' && item?.explanation
    ? `<small>${escapeHtml(item.explanation)}</small>`
    : '';
  return `
    <aside class="practice-activity-coach is-${escapeHtml(activity.id)}">
      <span>${escapeHtml(tr('practice.mixed.goal'))}: ${escapeHtml(stepPrompt(type))}</span>
      <p>${escapeHtml(activityCoachCopy(activity, type))}</p>
      ${extra}
    </aside>`;
}

function shouldHidePromptText(_activity, type, item) {
  return type === 'listen' && item?.listened !== true;
}

export function practiceTargetText(item = {}) {
  return String(
    item?.targetText
    || item?.answer
    || item?.sentence
    || item?.audioText
    || ''
  ).replace(/\s+/g, ' ').trim();
}

export function practiceStepReady(type = '', item = {}) {
  if (type === 'listen') return item?.listened === true && item?.comprehensionCorrect === true;
  if (type === 'speak') return Number.isFinite(Number(item?.pronunciationScore));
  return true;
}

function mixedPromptText(activity, type, item) {
  if (shouldHidePromptText(activity, type, item)) return tr('practice.mixed.hiddenUntilAudio');
  if (activity?.id === 'mastery-check') return item.prompt;
  return type === 'choice' ? item.prompt : practiceTargetText(item) || item.prompt;
}

function renderMixedCard(root) {
  const host = root.querySelector('[data-slot="mixed-card"]');
  if (!host || !_mixed) return;
  const item = _mixed.items[_mixed.index];
  if (!item) return renderMixedSummary(root);
  const type = mixedItemStepType(item, _mixed.index, _mixed.activity);
  const options = (item.options?.length ? item.options : [item.answer, item.nativeTranslation]).filter(Boolean);
  const disabled = _mixed.busy ? 'disabled' : '';
  const clipNeedsUpload = _mixed.activity?.id === 'clip-coach' && _mixed.evidence?.mediaTranscribed !== true;
  const listenHasChoices = type === 'listen' && options.length >= 2;
  const actionHTML = type === 'listen'
    ? `
      <button type="button" class="btn btn-primary ui-ripple" data-mixed-act="play" ${disabled}>
        <i class="fa-solid fa-volume-high" aria-hidden="true"></i><span>${escapeHtml(tr('practice.mixed.play'))}</span>
      </button>
      ${listenHasChoices ? `<div class="practice-mixed-options">${options.map((option) => `
        <button type="button" class="sprint-option" data-mixed-choice="${escapeHtml(option)}" ${disabled || item.listened !== true ? 'disabled' : ''}>${escapeHtml(option)}</button>
      `).join('')}</div>` : `<p class="practice-mixed-explain" role="status">${escapeHtml(tr('practice.mixed.gradingErrorBody'))}</p>`}`
    : type === 'choice'
      ? `<div class="practice-mixed-options">${options.map((option) => `
          <button type="button" class="sprint-option" data-mixed-choice="${escapeHtml(option)}" ${disabled}>${escapeHtml(option)}</button>
        `).join('')}</div>`
      : type === 'write' || type === 'produce'
        ? `
          <label class="practice-mastery-response">
            <span>${escapeHtml(tr(type === 'write' ? 'practice.mixed.writePrompt' : 'practice.mixed.producePrompt'))}</span>
            <textarea data-mastery-response rows="3" maxlength="1200" placeholder="${escapeHtml(tr('practice.mixed.responsePlaceholder'))}" ${disabled}>${escapeHtml(_mixed.responses?.[item.id]?.value || '')}</textarea>
          </label>
          <div class="practice-mastery-response-actions">
            <button type="button" class="btn btn-primary ui-ripple" data-mixed-act="answer" ${disabled}>${escapeHtml(tr('practice.mixed.submitResponse'))}</button>
          </div>`
        : type === 'speak'
        ? `
          <button type="button" class="btn btn-primary ui-ripple ${_mixed.recording ? 'is-recording' : ''}" data-mixed-act="record" ${disabled}>
            <i class="fa-solid fa-microphone-lines" aria-hidden="true"></i>
            <span>${escapeHtml(_mixed.recording ? tr('practice.mixed.stop') : tr('practice.mixed.record'))}</span>
          </button>`
        : `
          <button type="button" class="btn btn-primary ui-ripple" data-mixed-act="save" ${disabled}>
            <i class="fa-solid fa-bookmark" aria-hidden="true"></i><span>${escapeHtml(tr('practice.mixed.saveWord'))}</span>
          </button>
          <button type="button" class="btn btn-ghost-light ui-ripple" data-mixed-act="complete" ${disabled}>${escapeHtml(tr('practice.mixed.next'))}</button>`;
  const promptText = mixedPromptText(_mixed.activity, type, item);
  const repairHTML = item.repairRequired ? `
    <aside class="practice-mixed-explain is-wrong" role="alert">
      <strong>${escapeHtml(tr('practice.mixed.tryAgain'))}</strong>
      ${item.explanation ? `<span>${escapeHtml(item.explanation)}</span>` : ''}
      ${item.answer ? `<span>${escapeHtml(item.answer)}</span>` : ''}
    </aside>` : '';
  const clipUploadHTML = _mixed.activity?.id === 'clip-coach' ? `
    <button type="button" class="btn btn-ghost-light ui-ripple" data-mixed-act="upload-clip" ${disabled}>
      <i class="fa-solid fa-upload" aria-hidden="true"></i><span>${escapeHtml(t('chat.clipCoach') || 'Upload clip')}</span>
    </button>` : '';
  host.innerHTML = `
    <div class="practice-mixed-step">
      <span class="practice-mixed-badge">${escapeHtml(stepLabel(type))}</span>
      <p>${escapeHtml(stepPrompt(type))}</p>
    </div>
    ${activityCoachHTML(_mixed.activity, type, item)}
    <div class="practice-mixed-prompt">
      <strong>${escapeHtml(promptText)}</strong>
      ${item.nativeTranslation && !shouldHidePromptText(_mixed.activity, type, item) ? `<small>${escapeHtml(item.nativeTranslation)}</small>` : ''}
    </div>
    ${repairHTML}
    ${item.pronunciationScore !== undefined ? `
      <p class="practice-mixed-explain">
        ${escapeHtml(tr('practice.activities.pronunciationTuneup.tag'))}: ${Math.round(Number(item.pronunciationScore) * 100)}%
        ${item.weakWords?.length ? ` - ${escapeHtml(tr('practice.mixed.weakWords'))}: ${escapeHtml(item.weakWords.join(', '))}` : ''}
      </p>` : ''}
    ${item.explanation ? `<p class="practice-mixed-explain">${escapeHtml(item.explanation)}</p>` : ''}
    <div class="practice-mixed-actions">${clipUploadHTML}${clipNeedsUpload ? '' : actionHTML}</div>`;
}

function renderMixedSummary(root) {
  if (_mixed?.activity?.id === 'mastery-check') return renderMasterySummary(root);
  const session = _mixed;
  if (!session) return;
  root.innerHTML = mixedShellHTML();
  const host = root.querySelector('[data-slot="mixed-card"]');
  if (!host) return;
  const saveState = session.completionSaving
    ? `<p class="muted" role="status" aria-live="polite" data-practice-save-status>${escapeHtml(tr('games.savingScore', 'Saving progress...'))}</p>`
    : session.completionError
      ? `<div role="alert" data-practice-save-status>
          <span>${escapeHtml(tr('vocab.reviewSaveFailed') || "Couldn't save this practice yet.")}</span>
          <button type="button" class="btn btn-ghost-light ui-ripple" data-mixed-act="retry-complete">${escapeHtml(tr('common.retry', 'Retry'))}</button>
        </div>`
      : session.completedPosted
        ? `<p class="muted" role="status" aria-live="polite" data-practice-save-status>${escapeHtml(tr('games.scoreSaved', 'Progress saved.'))}</p>`
        : '';
  host.innerHTML = `
    <div class="games-summary">
      <i class="fa-solid fa-trophy" aria-hidden="true"></i>
      <h2>${escapeHtml(tr('practice.mixed.completeTitle'))}</h2>
      <p>${escapeHtml(tr('practice.mixed.completeBody', { n: _mixed?.items?.length || 0 }))}</p>
      <div class="games-summary-stats">
        <span><strong>${Math.max(0, _mixed?.score || 0)}</strong><small>${escapeHtml(tr('practice.mixed.score'))}</small></span>
      </div>
      <p class="practice-mastery-can-do"><strong>${escapeHtml(masterySkillLabel(_mixed?.activity?.skill || 'speaking'))}:</strong> ${escapeHtml(_mixed?.curriculum?.canDo?.[0] || tr('practice.mixed.masteryFeedback'))}</p>
      ${reflectionHTML()}
      ${saveState}
      <div class="practice-mixed-actions">
        <button type="button" class="btn btn-primary ui-ripple" data-mixed-act="restart" ${session.completionSaving ? 'disabled aria-busy="true"' : ''}>
          <i class="fa-solid fa-rotate-right" aria-hidden="true"></i><span>${escapeHtml(tr('practice.mixed.tryAgain'))}</span>
        </button>
        <button type="button" class="btn btn-ghost-light ui-ripple" data-mixed-act="back" ${session.completionSaving ? 'disabled' : ''}>${escapeHtml(tr('practice.mixed.back'))}</button>
      </div>
    </div>`;
  if (session.attemptId && !session.completedPosted && !session.completionSaving && !session.completionError) {
    queueMicrotask(() => persistPracticeCompletion(root, session));
  }
  if (!session.completionTracked) {
    session.completionTracked = true;
    trackEvent('practice_mixed_completed', {
      score: session.score || 0,
      language: session.prefs?.lang,
      activity: session.activity?.id || 'mixed',
      skill: session.activity?.skill || 'speaking',
    });
  }
}

async function persistPracticeCompletion(root, session = _mixed) {
  if (!session?.attemptId || _mixed !== session || session.completionSaving || session.completedPosted) return;
  let completionSaved = false;
  session.completionSaving = true;
  session.completionError = false;
  renderMixedSummary(root);
  try {
    const result = await api('/api/drills', {
      method: 'POST',
      body: {
        action: 'complete',
        attemptId: session.attemptId,
        language: session.prefs.lang,
        ...courseContextRequestFields(session.courseContext),
        evidence: session.evidence || {},
        tzOffsetMinutes: new Date().getTimezoneOffset(),
      },
    });
    if (_mixed !== session) return;
    if (Number.isFinite(Number(result?.score))) session.score = Number(result.score);
    session.completionResult = result;
    session.completedPosted = true;
    session.completionError = false;
    completionSaved = true;
  } catch {
    if (_mixed !== session) return;
    session.completionError = true;
    showToast(tr('vocab.reviewSaveFailed') || "Couldn't save that review. Try again.", 'error');
  } finally {
    if (_mixed === session) {
      session.completionSaving = false;
      renderMixedSummary(root);
      if (session.completionError) {
        queueMicrotask(() => root.querySelector('[data-mixed-act="retry-complete"]')?.focus());
      }
    }
  }
  if (completionSaved && _mixed === session) {
    offerLearningReminderAfterValueMoment({
      valueMoment: 'activity_completed',
      surface: `practice:${session.activity?.id || 'mixed'}`,
    }).catch(() => {});
  }
}

function masterySkillLabel(skill) {
  return t(`progress.skill.${skill}`) || t(`skills.${skill}`) || String(skill || '').replace(/[_-]+/g, ' ');
}

function reflectionHTML() {
  if (!_mixed?.curriculum?.topicId || _mixed.reflected) return '';
  return `<fieldset class="practice-reflection">
    <legend>${escapeHtml(tr('reflection.prompt'))}</legend>
    <div class="practice-reflection-options">
      <button type="button" class="btn btn-ghost-light" data-reflection="needs_help">${escapeHtml(tr('reflection.needsHelp'))}</button>
      <button type="button" class="btn btn-ghost-light" data-reflection="almost">${escapeHtml(tr('reflection.almost'))}</button>
      <button type="button" class="btn btn-ghost-light" data-reflection="can_do">${escapeHtml(tr('reflection.canDo'))}</button>
    </div>
  </fieldset>`;
}

async function submitReflection(root, value) {
  const session = _mixed;
  if (!session?.curriculum?.topicId || session.reflected) return;
  session.reflected = true;
  renderMixedSummary(root);
  try {
    await api('/api/progress', {
      method: 'POST',
      body: {
        event: 'can_do_reflection',
        language: session.prefs.lang,
        ...courseContextRequestFields(session.courseContext),
        eventId: `${session.runId}:reflection`,
        payload: {
          reflection: value,
          skill: session.activity?.skill || session.curriculum?.skillTargets?.[0] || 'speaking',
          curriculum: session.curriculum,
          topicId: session.curriculum.topicId,
          courseContext: parseCourseContextV3(session.courseContext),
        },
      },
    });
    showToast(tr('reflection.saved'), 'success');
  } catch {
    session.reflected = false;
    renderMixedSummary(root);
    showToast(tr('reflection.saveFailed'), 'error');
  }
}

function renderMasterySummary(root) {
  root.innerHTML = mixedShellHTML();
  const host = root.querySelector('[data-slot="mixed-card"]');
  if (!host || !_mixed) return;
  if (_mixed.submitting) {
    host.innerHTML = `<div class="practice-mastery-grading" role="status" aria-live="polite">
      ${skeletonHTML({ kind: 'block', height: '180px' })}
      <strong>${escapeHtml(tr('practice.mixed.grading'))}</strong>
    </div>`;
    return;
  }
  if (_mixed.submitError) {
    host.innerHTML = `<div class="games-summary">
      <i class="fa-solid fa-rotate" aria-hidden="true"></i>
      <h2>${escapeHtml(tr('practice.mixed.gradingErrorTitle'))}</h2>
      <p>${escapeHtml(tr('practice.mixed.gradingErrorBody'))}</p>
      <div class="practice-mixed-actions">
        <button type="button" class="btn btn-primary ui-ripple" data-mixed-act="submit-mastery">${escapeHtml(tr('practice.mixed.retrySubmit'))}</button>
        <button type="button" class="btn btn-ghost-light ui-ripple" data-mixed-act="back">${escapeHtml(tr('practice.mixed.back'))}</button>
      </div>
    </div>`;
    return;
  }
  const result = _mixed.masteryResult;
  if (!result) return;
  const levelCheckpoint = result.scope === 'level' || _mixed.masteryScope === 'level';
  const pct = Math.round(Number(result.score || 0) * 100);
  const canDo = levelCheckpoint
    ? ''
    : Array.isArray(_mixed.curriculum?.canDo)
    ? _mixed.curriculum.canDo[0]
    : _mixed.curriculum?.canDo;
  const skillRows = Object.entries(result.skillScores || {}).map(([skill, score]) => `
    <span><strong>${Math.round(Number(score || 0) * 100)}%</strong><small>${escapeHtml(masterySkillLabel(skill))}</small></span>`).join('');
  const promotion = result.promotion || null;
  const promotionStatus = promotion?.promoted
    ? `<p class="practice-mastery-can-do"><strong>${escapeHtml(promotion.fromLevel || result.level || '')} &rarr; ${escapeHtml(promotion.toLevel || '')}</strong></p>`
    : promotion?.terminal
      ? `<p class="practice-mastery-can-do"><strong>${escapeHtml(t('roadmap.statusComplete') || 'Course complete')}</strong></p>`
      : '';
  const followupButtonClass = result.repair?.href || result.nextAction?.href
    ? 'btn-ghost-light'
    : 'btn-primary';
  host.innerHTML = `<div class="games-summary practice-mastery-summary">
    <i class="fa-solid ${result.passed ? 'fa-circle-check' : 'fa-compass'}" aria-hidden="true"></i>
    <h2>${escapeHtml(levelCheckpoint && result.passed
      ? (t('roadmap.statusComplete') || `${result.level || _mixed.prefs.level} level complete`)
      : tr(result.passed ? 'practice.mixed.masteryPassed' : 'practice.mixed.masteryDeveloping'))}</h2>
    <p>${escapeHtml(t(result.feedbackCode) || tr('practice.mixed.masteryFeedback'))}</p>
    ${promotionStatus}
    ${canDo ? `<p class="practice-mastery-can-do"><strong>${escapeHtml(tr('practice.mixed.nextCanDo'))}:</strong> ${escapeHtml(canDo)}</p>` : ''}
    <div class="games-summary-stats">
      <span><strong>${pct}%</strong><small>${escapeHtml(tr('practice.mixed.masteryScore'))}</small></span>
      ${skillRows}
    </div>
    ${levelCheckpoint ? '' : reflectionHTML()}
    <div class="practice-mixed-actions">
      ${result.repair?.href ? `<button type="button" class="btn btn-primary ui-ripple" data-mastery-repair="${escapeHtml(result.repair.href)}">${escapeHtml(tr('practice.mixed.repairNow'))}</button>` : ''}
      ${result.nextAction?.href ? `<button type="button" class="btn btn-primary ui-ripple" data-mastery-next="${escapeHtml(result.nextAction.href)}">${escapeHtml(t('roadmap.continue') || 'Continue course')}</button>` : ''}
      <button type="button" class="btn ${followupButtonClass} ui-ripple" data-mixed-act="back">${escapeHtml(tr('practice.mixed.back'))}</button>
    </div>
  </div>`;
}

async function submitMastery(root) {
  const session = _mixed;
  if (!session || session.activity?.id !== 'mastery-check' || session.submitting) return;
  session.submitting = true;
  session.submitError = false;
  renderMasterySummary(root);
  try {
    const responses = session.items.map((item) => ({
      itemId: item.id,
      value: session.responses?.[item.id]?.value || '',
      inputMode: session.responses?.[item.id]?.inputMode || 'writing',
    }));
    const result = await api('/api/mastery/submit', {
      method: 'POST',
      body: {
        attemptId: session.attemptId,
        language: session.prefs.lang,
        ...courseContextRequestFields(session.courseContext),
        scope: session.masteryScope || 'topic',
        tzOffsetMinutes: new Date().getTimezoneOffset(),
        responses,
      },
      timeoutMs: 60000,
      signal: _mixedAbort?.signal,
    });
    if (_mixed !== session || _mixedAbort?.signal.aborted) return;
    session.masteryResult = result;
    trackEvent('practice_mastery_submitted', {
      language: session.prefs.lang,
      topicId: session.curriculum?.topicId || '',
      scope: result?.scope || session.masteryScope || 'topic',
      level: result?.level || session.prefs.level,
      passed: result?.passed === true,
      score: Number(result?.score || 0),
    });
  } catch (error) {
    if (_mixed !== session || _mixedAbort?.signal.aborted) return;
    session.submitError = true;
  } finally {
    if (_mixed === session) {
      session.submitting = false;
      renderMasterySummary(root);
    }
  }
}

function advanceMixed(root, points = 0) {
  if (!_mixed) return;
  _mixed.score += points;
  _mixed.index += 1;
  if (_mixed.index >= _mixed.items.length) {
    if (_mixed.activity?.id === 'mastery-check') submitMastery(root);
    else renderMixedSummary(root);
    return;
  }
  root.innerHTML = mixedShellHTML();
  renderMixedCard(root);
}

async function recordPracticeEvidence(session, {
  kind,
  itemId,
  requestId = '',
  score = null,
  weakWords = [],
} = {}) {
  if (!session?.attemptId || !kind || !itemId) return !session?.attemptId;
  if (kind === 'audio_played' && session.activity?.id === 'mastery-check') {
    await api('/api/mastery/audio', {
      method: 'POST',
      body: {
        action: 'complete_playback',
        attemptId: session.attemptId,
        itemId,
        language: session.prefs.lang,
        ...courseContextRequestFields(session.courseContext),
      },
    });
    return true;
  }
  const evidenceId = String(requestId || `${kind}:${itemId}`)
    .replace(/[^A-Za-z0-9_:-]/g, '-')
    .slice(0, 120);
  await api('/api/drills', {
    method: 'POST',
    body: {
      action: 'evidence',
      attemptId: session.attemptId,
      itemId,
      kind,
      evidenceId,
      requestId: evidenceId,
      language: session.prefs.lang,
      ...courseContextRequestFields(session.courseContext),
      ...(Number.isFinite(Number(score)) ? { score: Number(score) } : {}),
      ...(Array.isArray(weakWords) && weakWords.length ? { weakWords } : {}),
    },
  });
  return true;
}

async function playMixedPhrase(session, item, playbackOptions = {}) {
  const masteryListening = session.activity?.id === 'mastery-check'
    && item.responseType === 'listen_choice';
  const response = masteryListening
    ? await apiBinary('/api/mastery/audio', {
        attemptId: session.attemptId,
        itemId: item.id,
        language: session.prefs.lang,
        ...courseContextRequestFields(session.courseContext),
      }, { timeoutMs: 30000 })
    : session.attemptId
      ? await apiBinary('/api/practice-audio', {
          attemptId: session.attemptId,
          itemId: item.id,
          language: session.prefs.lang,
          ...courseContextRequestFields(session.courseContext),
        }, { timeoutMs: 30000 })
      : await apiBinary('/api/tts', {
          text: item.audioText || item.sentence || item.answer,
          language: session.prefs.lang,
          latencyMode: 'low',
          ...courseContextRequestFields(session.courseContext),
        }, { timeoutMs: 30000 });
  const handle = await playAudioStream(response, playbackOptions);
  if (_mixed === session) session.audioHandle = handle;
  return handle;
}

async function playMixedAudio(root) {
  if (!_mixed || _mixed.busy) return;
  const item = _mixed.items[_mixed.index];
  const session = _mixed;
  _mixed.busy = true;
  renderMixedCard(root);
  let settled = false;
  const finishPlayback = async () => {
    if (settled) return;
    settled = true;
    try {
      await recordPracticeEvidence(session, { kind: 'audio_played', itemId: item.id });
      if (_mixed !== session) return;
      item.listened = true;
      session.evidence.playCount += 1;
    } catch {
      if (_mixed === session) showToast(t('missions.actionError') || 'Could not save playback. Play it again.', 'error');
    } finally {
      if (_mixed === session) {
        session.busy = false;
        renderMixedCard(root);
      }
    }
  };
  const failPlayback = () => {
    if (settled) return;
    settled = true;
    if (_mixed !== session) return;
    session.busy = false;
    showToast(tr('karaoke.ttsError') || 'Could not play audio.', 'error');
    renderMixedCard(root);
  };
  try {
    _mixed.audioHandle?.stop?.();
    let res;
    if (!session.attemptId && (session.activity?.id === 'music-memory' || session.activity?.id === 'song-builder')) {
      const vocal = session.activity?.id === 'song-builder';
      if (mediaCapabilityEnabled('music')) {
        const startedAt = performance.now();
        try {
        res = await apiBinary('/api/media/music', {
          phrase: item.audioText || item.sentence || item.answer,
          language: session.prefs.lang,
          level: session.prefs.level,
          purpose: vocal ? 'practice_song_builder' : 'practice_music_memory',
          durationSeconds: vocal ? 12 : 10,
          instrumental: !vocal,
        }, { timeoutMs: 45000 });
          trackEvent('media_generation_result', {
            surface: 'practice',
            feature: 'music',
            outcome: 'success',
            ...mediaResponseMeta(res, startedAt),
          });
        } catch (error) {
          trackEvent('media_audio_fallback', {
            surface: 'practice',
            feature: 'music',
            failure_category: mediaFailureCategory(error),
            fallback_reason: 'tts_phrase',
            latency_ms: Math.round(performance.now() - startedAt),
          });
          showToast(t('activity.musicFallback') || 'Music is unavailable, so the exact phrase will play instead.', 'info');
          res = null;
        }
      } else {
        trackEvent('media_capability_blocked', { surface: 'practice', feature: 'music', fallback_reason: 'tts_phrase' });
      }
    }
    if (!res) {
      const handle = await playMixedPhrase(session, item, {
        onEnd: () => { finishPlayback().catch(failPlayback); },
        onError: failPlayback,
      });
      if (!handle) throw new Error('audio_playback_unavailable');
    } else {
      session.audioHandle = await playAudioStream(res, {
        onEnd: session.activity?.id === 'music-memory'
          ? () => {
              if (_mixed === session) playMixedPhrase(session, item, {
                onEnd: () => { finishPlayback().catch(failPlayback); },
                onError: failPlayback,
              }).catch(failPlayback);
            }
          : () => { finishPlayback().catch(failPlayback); },
        onError: failPlayback,
      });
      if (!session.audioHandle) throw new Error('audio_playback_unavailable');
    }
  } catch {
    failPlayback();
  }
}

async function blobToBase64(blob) {
  const reader = new FileReader();
  return await new Promise((resolve, reject) => {
    reader.onloadend = () => resolve(String(reader.result || '').split(',')[1] || '');
    reader.onerror = reject;
    reader.readAsDataURL(blob);
  });
}

function createRecordingBlob(recorder, chunks = []) {
  const parts = Array.isArray(chunks) ? chunks.filter(Boolean) : [];
  const chunkType = parts.find((part) => String(part?.type || '').trim())?.type;
  const mimeType = String(chunkType || recorder?.mimeType || '').trim();
  return mimeType ? new Blob(parts, { type: mimeType }) : new Blob(parts);
}

function recordingMimeForRequest(blob) {
  return String(blob?.type || '').split(';', 1)[0].trim().toLowerCase();
}

async function ensureMixedMic() {
  if (_mixed?.micStream) return true;
  try {
    _mixed.micStream = await navigator.mediaDevices.getUserMedia({
      audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
    });
    return true;
  } catch {
    showToast(tr('mirror.micDenied') || 'Microphone access is required.', 'error');
    return false;
  }
}

async function toggleMixedRecording(root) {
  if (!_mixed) return;
  if (_mixed.recording) {
    const recorder = _mixed.recorder;
    const chunks = _mixed.chunks || [];
    const blob = await new Promise((resolve) => {
      recorder.onstop = () => resolve(createRecordingBlob(recorder, chunks));
      try { recorder.stop(); } catch { resolve(null); }
    });
    _mixed.recording = false;
    _mixed.recorder = null;
    _mixed.chunks = [];
    await scoreMixedRecording(root, blob);
    return;
  }
  if (typeof MediaRecorder !== 'function') {
    showToast(tr('chat.micUnsupported') || 'Voice input is not available in this browser.', 'error');
    return;
  }
  if (!await ensureMixedMic()) return;
  _mixed.chunks = [];
  try {
    _mixed.recorder = new MediaRecorder(_mixed.micStream, { mimeType: 'audio/webm' });
  } catch {
    try { _mixed.recorder = new MediaRecorder(_mixed.micStream); } catch { return; }
  }
  _mixed.recorder.ondataavailable = (e) => { if (e.data?.size > 0) _mixed.chunks.push(e.data); };
  _mixed.recorder.start(250);
  _mixed.recording = true;
  renderMixedCard(root);
}

async function scoreMixedRecording(root, blob) {
  if (!blob || !blob.size || !_mixed) {
    renderMixedCard(root);
    return;
  }
  const session = _mixed;
  const item = session.items[session.index];
  session.busy = true;
  renderMixedCard(root);
  if (session.activity?.id === 'mastery-check') {
    // Mastery responses are sent directly to the private attempt grader.
    // Keep production answers typed until an opaque, server-bound recording
    // evidence contract is available; generic media transcription no longer
    // returns raw transcripts to the browser.
    session.busy = false;
    renderMixedCard(root);
    return;
  }
  try {
    const audioBase64 = await blobToBase64(blob);
    const pronunciationRequestId = crypto.randomUUID();
    const result = await api('/api/pronunciation', {
      method: 'POST',
      body: {
        audioBase64,
        mime: recordingMimeForRequest(blob),
        targetText: item.sentence || item.audioText || item.answer,
        language: session.prefs.lang,
        requestId: pronunciationRequestId,
        activityKind: 'practice_pronunciation',
        practiceAttemptId: session.attemptId,
        practiceItemId: item.id,
        ...courseContextRequestFields(session.courseContext),
      },
      timeoutMs: 30000,
    });
    if (_mixed !== session) return;
    item.pronunciationScore = Number(result?.score || result?.overallScore || 0) || 0;
    item.weakWords = (Array.isArray(result?.weakWords) ? result.weakWords : Array.isArray(result?.weakItems) ? result.weakItems : [])
      .map((word) => String(word?.word || word || '').trim())
      .filter(Boolean)
      .slice(0, 6);
    session.evidence.recordCount += 1;
    session.weakWords = [...new Set([...(session.weakWords || []), ...item.weakWords])].slice(0, 12);
    const pronunciationScore = Number(result?.score || result?.overallScore || 0) || 0;
    if (_mixed !== session) return;
    const points = Math.round(pronunciationScore * 30);
    advanceMixed(root, Math.max(8, points));
  } catch {
    if (_mixed !== session) return;
    showToast(tr('karaoke.scoreError') || 'Could not score audio.', 'error');
    session.busy = false;
    renderMixedCard(root);
  }
}

async function handlePracticeClip(root, file) {
  const session = _mixed;
  if (!session || session.activity?.id !== 'clip-coach' || !file) return;
  session.busy = true;
  renderMixedCard(root);
  showToast(t('chat.clipCoachLoading') || 'Transcribing clip...', 'info');
  try {
    if (!session.attemptId) throw new Error('clip_practice_attempt_required');
    const transcriptionId = crypto.randomUUID();
    const result = await transcribeClip(file, {
      language: session.prefs.lang,
      signal: _mixedAbort?.signal,
      practiceAttemptId: session.attemptId,
      requestId: transcriptionId,
    });
    const phrases = suggestClipPhrases(result, 3);
    if (!phrases.length) {
      showToast(t('chat.clipCoachEmpty') || 'No clear speech found in that clip.', 'error');
      return;
    }
    const registered = await api('/api/drills', {
      method: 'POST',
      body: {
        action: 'clip_items',
        attemptId: session.attemptId,
        language: session.prefs.lang,
        transcriptionId: result?.transcriptionId || transcriptionId,
        ...courseContextRequestFields(session.courseContext),
      },
    });
    if (_mixed !== session) return;
    const clipItems = normalizeMixedItems(
      registered?.items || [],
      session.prefs.lang,
      session.activity?.stepPattern?.length || 4,
      { allowFallback: false },
    );
    if (!clipItems.length) throw new Error('clip_practice_items_unavailable');
    session.items = clipItems;
    session.contract = registered?.contract || session.contract;
    session.index = 0;
    session.score = 0;
    session.source = 'clip';
    session.evidence.mediaTranscribed = true;
    root.innerHTML = mixedShellHTML();
    renderMixedCard(root);
    trackEvent('chat_clip_coach_ready', { surface: 'practice', language: session.prefs.lang, mime: file.type || '' });
    showToast(t('chat.clipCoachReady') || 'Three clip phrases are ready to practice.', 'success');
  } catch (error) {
    if (error?.code === 'clip_too_large') showToast(t('chat.clipCoachTooLarge') || 'Clip must be under 25 MB.', 'error');
    else if (error?.code === 'video_transcription_disabled') showToast(t('chat.clipCoachUnsupported') || 'Video transcription is not enabled. Choose an audio clip instead.', 'info');
    else showToast(t('chat.clipCoachUnsupported') || 'Choose a short audio or video clip.', 'error');
  } finally {
    if (_mixed === session) {
      session.busy = false;
      renderMixedCard(root);
    }
  }
}

async function saveMixedWord(root) {
  if (!_mixed || _mixed.busy) return;
  const item = _mixed.items[_mixed.index];
  const targetText = practiceTargetText(item);
  if (!targetText) {
    showToast(t('vocab.reviewSaveFailed') || "Couldn't save that review. Try again.", 'error');
    return;
  }
  const session = _mixed;
  _mixed.busy = true;
  renderMixedCard(root);
  try {
    const result = await api('/api/vocab', {
      method: 'POST',
      offlineQueue: false,
      body: {
        word: targetText,
        lemma: targetText,
        language: session.prefs.lang,
        nativeTranslation: item.nativeTranslation,
        exampleSentence: item.sentence || targetText,
        partOfSpeech: 'phrase',
        ...courseContextRequestFields(session.courseContext),
      },
    });
    if (_mixed !== session) return;
    if (!result?.ok || result?.queued === true) throw new Error('practice_word_not_saved');
    await recordPracticeEvidence(session, {
      kind: 'word_saved',
      itemId: item.id,
      requestId: `save:${item.id}`,
    });
    if (_mixed !== session) return;
    showToast(tr('practice.mixed.saved'), 'success');
    session.evidence.saveCount += 1;
    advanceMixed(root, 18);
  } catch {
    if (_mixed !== session) return;
    showToast(t('vocab.reviewSaveFailed') || "Couldn't save that review. Try again.", 'error');
    session.busy = false;
    renderMixedCard(root);
  }
}

async function onMixedChoice(root, option) {
  const item = _mixed?.items?.[_mixed.index];
  if (!item || _mixed.busy) return;
  if (_mixed.activity?.id === 'mastery-check') {
    _mixed.responses[item.id] = { value: String(option || '').slice(0, 1200), inputMode: 'writing' };
    _mixed.evidence.choiceCount += 1;
    advanceMixed(root);
    return;
  }
  const session = _mixed;
  if (!session.attemptId) {
    const correct = String(option) === String(item.answer);
    session.evidence.choiceCount += 1;
    session.evidence.gradedCount += 1;
    if (correct) session.evidence.correctCount += 1;
    if (!correct) session.firstTryCorrect = false;
    if (!correct) {
      item.repairRequired = true;
      item.repairAttempts = Number(item.repairAttempts || 0) + 1;
      showToast(item.explanation || tr('games.sentence.tryAgain'), 'error');
      renderMixedCard(root);
      return;
    }
    item.repairRequired = false;
    if (mixedItemStepType(item, session.index, session.activity) === 'listen') item.comprehensionCorrect = true;
    advanceMixed(root, item.repairAttempts ? 12 : 25);
    return;
  }
  session.busy = true;
  renderMixedCard(root);
  try {
    const result = await api('/api/drills', {
      method: 'POST',
      body: {
        action: 'answer',
        attemptId: session.attemptId,
        itemId: item.id,
        response: String(option || '').slice(0, 1200),
        requestId: `practice-answer:${session.attemptId}:${item.id}:${Number(item.repairAttempts || 0) + 1}`,
        language: session.prefs.lang,
        ...courseContextRequestFields(session.courseContext),
      },
    });
    if (_mixed !== session) return;
    const correct = result?.correct === true;
    item.answer = result?.answer || item.answer;
    item.explanation = result?.explanation || item.explanation;
    session.evidence.choiceCount += 1;
    session.evidence.gradedCount += 1;
    if (correct) session.evidence.correctCount += 1;
    if (!correct) session.firstTryCorrect = false;
    session.busy = false;
    if (!correct) {
      item.repairRequired = true;
      item.repairAttempts = Number(item.repairAttempts || 0) + 1;
      showToast(item.explanation || tr('games.sentence.tryAgain'), 'error');
      renderMixedCard(root);
      return;
    }
    item.repairRequired = false;
    if (mixedItemStepType(item, session.index, session.activity) === 'listen') item.comprehensionCorrect = true;
    advanceMixed(root, item.repairAttempts ? 12 : 25);
  } catch {
    if (_mixed !== session) return;
    session.busy = false;
    renderMixedCard(root);
    showToast(tr('practice.mixed.gradingErrorBody'), 'error');
  }
}

function bindMixed(root) {
  _mixedAbort?.abort();
  _mixedAbort = new AbortController();
  root.addEventListener('click', (e) => {
    const choice = e.target.closest('[data-mixed-choice]');
    if (choice) {
      onMixedChoice(root, choice.dataset.mixedChoice);
      return;
    }
    const reflection = e.target.closest('[data-reflection]');
    if (reflection) {
      submitReflection(root, reflection.dataset.reflection);
      return;
    }
    const repair = e.target.closest('[data-mastery-repair]');
    if (repair?.dataset.masteryRepair) {
      const context = mergeCourseContextV3(_mixed?.courseContext, repair.dataset.masteryRepair);
      location.hash = appendCourseContextV3(repair.dataset.masteryRepair, context);
      return;
    }
    const masteryNext = e.target.closest('[data-mastery-next]');
    if (masteryNext?.dataset.masteryNext) {
      const context = mergeCourseContextV3(_mixed?.courseContext, masteryNext.dataset.masteryNext);
      location.hash = appendCourseContextV3(masteryNext.dataset.masteryNext, context);
      return;
    }
    const btn = e.target.closest('[data-mixed-act]');
    if (!btn) return;
    const act = btn.dataset.mixedAct;
    if (act === 'back') {
      const destination = resolveCourseReturnV3(_mixed?.courseContext || _courseContext, 'practice');
      navigate(destination.name, destination.params);
    }
    else if (act === 'restart') {
      mount(root, practiceRouteParams({
        scenario: 'mixed',
        activity: _mixed?.activity?.id || '',
      }, _mixed?.courseContext || _courseContext));
    }
    else if (act === 'retry-complete') {
      if (_mixed) _mixed.completionError = false;
      persistPracticeCompletion(root, _mixed);
    }
    else if (act === 'submit-mastery') submitMastery(root);
    else if (act === 'answer') {
      const item = _mixed?.items?.[_mixed?.index];
      const input = root.querySelector('[data-mastery-response]');
      if (!item || !input) return;
      const value = String(input.value || '').replace(/\s+/g, ' ').trim().slice(0, 1200);
      if (!value) {
        input.focus();
        showToast(tr('practice.mixed.responseRequired'), 'error');
        return;
      }
      _mixed.responses[item.id] = { value, inputMode: 'writing' };
      advanceMixed(root);
    }
    else if (act === 'play') playMixedAudio(root);
    else if (act === 'record') {
      const item = _mixed?.items?.[_mixed?.index];
      const draft = root.querySelector('[data-mastery-response]')?.value;
      if (item && draft) _mixed.responses[item.id] = { value: String(draft).slice(0, 1200), inputMode: 'writing' };
      toggleMixedRecording(root);
    }
    else if (act === 'upload-clip') root.querySelector('[data-clip-coach-input]')?.click();
    else if (act === 'save') saveMixedWord(root);
    else if (act === 'complete') {
      const item = _mixed?.items?.[_mixed?.index];
      const type = item ? mixedItemStepType(item, _mixed.index, _mixed.activity) : '';
      if (!item || !practiceStepReady(type, item)) {
        showToast(type === 'listen'
          ? tr('practice.mixed.hiddenUntilAudio')
          : tr('practice.mixed.responseRequired'), 'info');
        return;
      }
      advanceMixed(root, 12);
    }
  }, { signal: _mixedAbort.signal });
  root.addEventListener('change', (e) => {
    const input = e.target.closest('[data-clip-coach-input]');
    if (!input) return;
    const file = input.files?.[0];
    input.value = '';
    if (file) handlePracticeClip(root, file);
  }, { signal: _mixedAbort.signal });
}

async function mountMixed(root, params = {}) {
  const seq = _mountSeq;
  const activity = findActivity(params.activity);
  let courseContext = practiceCourseContext(mergeCourseContextV3(_courseContext, params));
  const requestedCurriculum = curriculumContextFromParams(courseContext, activity);
  const checkpointScope = checkpointScopeFromParams(params, activity);
  root.innerHTML = mixedLoadingHTML();
  bindMixed(root);
  const signal = _mixedAbort.signal;
  const prefs = await resolveUserPrefs({ signal, courseContext });
  if (signal.aborted || !prefs || shouldAbortMount(seq, _mountSeq, root.isConnected)) return;
  courseContext = practiceCourseContext(courseContext, prefs);
  _courseContext = courseContext;
  const loaded = await loadMixedItems(prefs, activity, requestedCurriculum, {
    signal,
    courseContext,
    checkpointScope,
  });
  if (signal.aborted || shouldAbortMount(seq, _mountSeq, root.isConnected)) return;
  const unusable = activity?.id === 'mastery-check'
    ? loaded.items.length < 4 || !loaded.attemptId
    : !loaded.items.length || !loaded.attemptId;
  if (unusable) {
    _mixedAbort?.abort();
    _mixedAbort = null;
    renderScenarioError(root, activity || { id: 'mixed', title: 'practice.mixed.title' }, () => mount(root, params));
    return;
  }
  const resolvedCourseContext = mergeCourseContextV3(courseContext, loaded.curriculum);
  _courseContext = resolvedCourseContext;
  _mixed = {
    runId: `practice:mixed:${prefs.lang}:${Date.now().toString(36)}:${Math.random().toString(36).slice(2, 8)}`,
    prefs,
    activity,
    curriculum: loaded.curriculum || requestedCurriculum,
    courseContext: resolvedCourseContext,
    attemptId: loaded.attemptId || null,
    contract: loaded.contract || null,
    items: loaded.items,
    source: loaded.source,
    index: 0,
    score: 0,
    busy: false,
    recording: false,
    recorder: null,
    chunks: [],
    micStream: null,
    audioHandle: null,
    evidence: { playCount: 0, recordCount: 0, saveCount: 0, choiceCount: 0, gradedCount: 0, correctCount: 0 },
    weakWords: [],
    firstTryCorrect: true,
    responses: {},
    submitting: false,
    submitError: false,
    masteryResult: null,
    masteryScope: loaded.scope || checkpointScope,
    completedPosted: false,
    completionSaving: false,
    completionError: false,
    completionResult: null,
    completionTracked: false,
    reflected: false,
  };
  root.innerHTML = mixedShellHTML();
  renderMixedCard(root);
  pageEnter(root).catch(() => {});
  trackEvent('practice_mixed_opened', { language: prefs.lang, source: loaded.source, activity: activity?.id || 'mixed' });
}

export async function mount(root, params = {}) {
  const seq = ++_mountSeq;
  _courseContext = practiceCourseContext(params);
  _hubAbort?.abort();
  _hubAbort = null;
  _mixedAbort?.abort();
  _mixedAbort = null;
  _mixed?.audioHandle?.stop?.();
  _mixed?.micStream?.getTracks?.().forEach((track) => track.stop());
  _mixed = null;

  if (_delegate && typeof _delegate.unmount === 'function') {
    try { _delegate.unmount(); } catch {}
    _delegate = null;
  }

  if (String(params?.section || '').toLowerCase() === 'quick-games') {
    const quickGamesSurface = { id: 'quick-games', title: 'play.quickGames' };
    root.innerHTML = scenarioLoadingHTML('');
    try {
      const prefs = await resolveUserPrefs({ courseContext: _courseContext });
      if (shouldAbortMount(seq, _mountSeq, root.isConnected)) return;
      _courseContext = practiceCourseContext(_courseContext, prefs);
      const mod = await import('./games.js');
      if (shouldAbortMount(seq, _mountSeq, root.isConnected)) return;
      _delegate = mod;
      return await mod.mount(root, practiceRouteParams(params, _courseContext));
    } catch {
      if (shouldAbortMount(seq, _mountSeq, root.isConnected)) return;
      try { _delegate?.unmount?.(); } catch {}
      _delegate = null;
      trackEvent('practice_scenario_error', { scenario: 'quick-games' });
      renderScenarioError(root, quickGamesSurface, () => mount(root, params));
      return;
    }
  }

  const scenario = (params?.scenario || '').toLowerCase();
  if (scenario === 'mixed') return mountMixed(root, params);

  const match = findScenario(scenario);
  if (match) {
    root.innerHTML = scenarioLoadingHTML(scenario);
    try {
      const prefs = await resolveUserPrefs({ courseContext: _courseContext });
      if (shouldAbortMount(seq, _mountSeq, root.isConnected)) return;
      _courseContext = practiceCourseContext(_courseContext, prefs);
      const mod = await match.loader();
      if (shouldAbortMount(seq, _mountSeq, root.isConnected)) return;
      _delegate = mod;
      return await mod.mount(root, practiceRouteParams(params, _courseContext));
    } catch {
      if (shouldAbortMount(seq, _mountSeq, root.isConnected)) return;
      try {
        if (_delegate && typeof _delegate.unmount === 'function') _delegate.unmount();
      } catch {}
      _delegate = null;
      trackEvent('practice_scenario_error', { scenario: match.id });
      renderScenarioError(root, match, () => mount(root, params));
      return;
    }
  }
  return mountHub(root, seq);
}

export function unmount() {
  _mountSeq++;
  _hubAbort?.abort();
  _hubAbort = null;
  _mixedAbort?.abort();
  _mixedAbort = null;
  _mixed?.audioHandle?.stop?.();
  _mixed?.micStream?.getTracks?.().forEach((track) => track.stop());
  _mixed = null;
  if (_delegate && typeof _delegate.unmount === 'function') {
    try { _delegate.unmount(); } catch {}
  }
  _delegate = null;
  _userPrefs = null;
  _hubRecommendations = [];
  _missionState = null;
  _courseContext = {};
}

export const __practiceTest = {
  scenarioIds: () => SCENARIOS.map((s) => s.id),
  activityIds: () => PRACTICE_ACTIVITIES.map((activity) => activity.id),
  activityMeta: () => PRACTICE_ACTIVITIES.map((activity) => ({
    id: activity.id,
    skill: activity.skill,
    skillDelta: activity.skillDelta,
    evidenceRequired: activity.evidenceRequired,
    feedbackType: activity.feedbackType,
    recommendedNextAction: activity.recommendedNextAction,
    stepPattern: activity.stepPattern,
  })),
  hubIds: () => [MIXED_CARD.id, ...SCENARIOS.map((s) => s.id), ...PRACTICE_ACTIVITIES.map((activity) => activity.id)],
  findScenarioId: (id) => findScenario(id)?.id || null,
  findActivityId: (id) => findActivity(id)?.id || null,
  mixedStepType,
  normalizeMixedItems,
  normalizeMasteryItems,
  mixedItemStepType,
  practiceTargetText,
  practiceStepReady,
  hubCardRouteAttrs,
  recommendationHasTopicHref,
  checkpointScopeFromParams,
  shouldAbortMount,
  scenarioErrorCopy: (id) => scenarioErrorCopy(findScenario(id)),
  courseContextFromParams: (params, prefs = null) => practiceCourseContext(params, prefs),
  courseContextRequestFields,
  routeParamsForContext: (context, extra = {}) => practiceRouteParams(extra, context),
  routeHrefForContext: (view, context, extra = {}) => practiceRouteHref(view, extra, context),
  createRecordingBlob,
  recordingMimeForRequest,
  renderHubFixture: (root, { courseContext = {} } = {}) => {
    root.innerHTML = hubHTML({ recommendations: [], courseContext });
    root.dataset.fixtureRenderer = 'practice';
    return root;
  },
};
