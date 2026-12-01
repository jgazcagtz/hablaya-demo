import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { ALLOWED_LANGS } from '../lib/languages.js';

// Derived from the source of truth so a new app locale can never pass while
// its games/practice keys are missing.
const LANGS = ALLOWED_LANGS;

const PLAY_QUALITY_KEYS = [
  'games.beta',
  'games.betaModes',
  'games.betaModesBody',
  'games.betaResultSaved',
  'games.readyModes',
  'games.visualUnavailableTitle',
  'games.visualUnavailableBody',
  'games.sprint.timeUpTitle',
  'games.sprint.timeUpBody',
  'games.sprint.timeUpAnnounce',
  'games.memory.hiddenCard',
  'games.dictationDash.completeBody',
  'games.reviewScheduled',
  'games.sentence.correct',
  'games.sentence.correction',
  'games.sentence.yourOrder',
  'games.sentence.expectedOrder',
  'cafe.record',
  'cafe.stopRecording',
  'cafe.needTwoTurns',
  'cafe.needTurns',
  'cafe.speechReady',
  'cafe.writingReady',
  'cafe.micUnsupported',
  'cafe.recordingLimit',
  'cafe.noSpeech',
  'cafe.voiceError',
  'karaoke.cat.course_phrase',
  'karaoke.moreWords',
  'karaoke.tonalScored',
  'vocab.courseReviewUnavailable',
  'vocab.lab.courseUnavailable',
  'vocab.listenRepair',
  'vocab.repairAgain',
  'vocab.typeCorrection',
];

const REQUIRED_KEYS = [
  ...PLAY_QUALITY_KEYS,
  'nav.practice',
  'nav.games',
  'nav.vocab',
  'nav.story',
  'nav.cafe',
  'nav.karaoke',
  'nav.mirror',
  'practice.title',
  'practice.sub',
  'practice.recommended',
  'practice.recommendedBody',
  'practice.startMixed',
  'practice.heroAlt',
  'practice.flowTitle',
  'practice.flowSubtitle',
  'practice.flow.warmup',
  'practice.flow.warmupBody',
  'practice.flow.arcade',
  'practice.flow.arcadeBody',
  'practice.flow.review',
  'practice.flow.reviewBody',
  'practice.activitiesTitle',
  'practice.activitiesSubtitle',
  'practice.activities.dailyWarmup.title',
  'practice.activities.dailyWarmup.sub',
  'practice.activities.dailyWarmup.tag',
  'practice.activities.dailyWarmup.imageAlt',
  'practice.activities.pronunciationTuneup.title',
  'practice.activities.pronunciationTuneup.sub',
  'practice.activities.pronunciationTuneup.tag',
  'practice.activities.pronunciationTuneup.imageAlt',
  'practice.activities.grammarRepair.title',
  'practice.activities.grammarRepair.sub',
  'practice.activities.grammarRepair.tag',
  'practice.activities.grammarRepair.imageAlt',
  'practice.activities.travelSurvival.title',
  'practice.activities.travelSurvival.sub',
  'practice.activities.travelSurvival.tag',
  'practice.activities.travelSurvival.imageAlt',
  'practice.activities.workInterview.title',
  'practice.activities.workInterview.sub',
  'practice.activities.workInterview.tag',
  'practice.activities.workInterview.imageAlt',
  'practice.activities.listeningBoost.title',
  'practice.activities.listeningBoost.sub',
  'practice.activities.listeningBoost.tag',
  'practice.activities.listeningBoost.imageAlt',
  'practice.activities.shadowStudio.title',
  'practice.activities.shadowStudio.sub',
  'practice.activities.shadowStudio.tag',
  'practice.activities.shadowStudio.imageAlt',
  'practice.activities.clipCoach.title',
  'practice.activities.clipCoach.sub',
  'practice.activities.clipCoach.tag',
  'practice.activities.clipCoach.imageAlt',
  'practice.activities.musicMemory.title',
  'practice.activities.musicMemory.sub',
  'practice.activities.musicMemory.tag',
  'practice.activities.musicMemory.imageAlt',
  'practice.activities.songBuilder.title',
  'practice.activities.songBuilder.sub',
  'practice.activities.songBuilder.tag',
  'practice.activities.songBuilder.imageAlt',
  'practice.focus.listening',
  'practice.focus.speaking',
  'practice.focus.vocab',
  'practice.focus.interleaving',
  'practice.story.title',
  'practice.story.sub',
  'practice.story.tag',
  'practice.story.imageAlt',
  'practice.cafe.title',
  'practice.cafe.sub',
  'practice.cafe.tag',
  'practice.cafe.imageAlt',
  'practice.karaoke.title',
  'practice.karaoke.sub',
  'practice.karaoke.tag',
  'practice.karaoke.imageAlt',
  'practice.mirror.title',
  'practice.mirror.sub',
  'practice.mirror.tag',
  'practice.mirror.imageAlt',
  'practice.mixed.title',
  'practice.mixed.sub',
  'practice.mixed.tag',
  'practice.mixed.imageAlt',
  'practice.mixed.loading',
  'practice.mixed.play',
  'practice.mixed.record',
  'practice.mixed.saveWord',
  'practice.mixed.completeTitle',
  'practice.mixed.completeBody',
  'practice.mixed.goal',
  'practice.mixed.hiddenUntilAudio',
  'practice.mixed.pronunciationCoach',
  'practice.mixed.grammarCoach',
  'practice.mixed.travelCoach',
  'practice.mixed.workCoach',
  'practice.mixed.listeningCoach',
  'practice.mixed.shadowCoach',
  'practice.mixed.clipCoach',
  'practice.mixed.musicCoach',
  'practice.mixed.songCoach',
  'practice.mixed.weakWords',
  'games.title',
  'games.allGames',
  'games.arcadeTitle',
  'games.arcadeSubtitle',
  'games.level',
  'games.dailyMissions',
  'games.leaderboard',
  'games.publicRankings',
  'games.rankEmpty',
  'games.recommended',
  'games.recommendedShort',
  'games.bestScore',
  'games.modePicker',
  'games.combo',
  'games.accuracy',
  'games.nextChat',
  'games.nextVoice',
  'games.missionComplete',
  'games.savingScore',
  'games.scoreSaved',
  'games.scoreSaveFailed',
  'games.retrySave',
  'games.sourceStarter',
  'games.sourceMixed',
  'games.sourceAi',
  'games.sourceChat',
  'games.sourceVoice',
  'games.missions.play.label',
  'games.missions.score.label',
  'games.missions.combo.label',
  'games.generating',
  'games.fallbackRound',
  'games.imageQuest.title',
  'games.imageQuest.sub',
  'games.imageQuest.meta',
  'games.imageQuest.prompt',
  'games.imageQuest.completeTitle',
  'games.imageQuest.completeBody',
  'games.memory.title',
  'games.memory.sub',
  'games.memory.meta',
  'games.memory.clue',
  'games.soundPop.title',
  'games.soundPop.sub',
  'games.soundPop.meta',
  'games.soundPop.prompt',
  'games.soundPop.listenFirst',
  'games.soundPop.play',
  'games.soundPop.playing',
  'games.soundPop.completeTitle',
  'games.soundPop.completeBody',
  'games.feedback.correct',
  'games.feedback.wrong',
  'games.feedback.meaning',
  'games.feedback.example',
  'games.feedback.hear',
  'games.feedback.match',
  'games.feedback.tryAgain',
  'games.feedback.tryPair',
  'games.sprint.title',
  'games.sentence.title',
  'games.context.title',
  'games.context.sub',
  'games.context.completeTitle',
  'games.listening.title',
  'games.listening.sub',
  'games.listening.play',
  'games.chatQuest.title',
  'games.chatQuest.sub',
  'games.chatQuest.prompt',
  'games.chatQuest.completeTitle',
  'games.chatQuest.completeBody',
  'games.echoRush.title',
  'games.echoRush.sub',
  'games.echoRush.prompt',
  'games.echoRush.play',
  'games.echoRush.playing',
  'games.echoRush.completeTitle',
  'games.echoRush.completeBody',
  'games.grammarFix.title',
  'games.grammarFix.sub',
  'games.grammarFix.prompt',
  'games.grammarFix.completeTitle',
  'games.grammarFix.completeBody',
  'games.clozeRush.title',
  'games.clozeRush.sub',
  'games.clozeRush.prompt',
  'games.clozeRush.completeTitle',
  'games.clozeRush.completeBody',
  'games.roleplayReplies.title',
  'games.roleplayReplies.sub',
  'games.roleplayReplies.prompt',
  'games.roleplayReplies.completeTitle',
  'games.roleplayReplies.completeBody',
  'games.soundCheck.title',
  'games.soundCheck.sub',
  'games.soundCheck.prompt',
  'games.soundCheck.play',
  'games.soundCheck.playing',
  'games.soundCheck.completeTitle',
  'games.soundCheck.completeBody',
  'games.beatBuilder.title',
  'games.beatBuilder.sub',
  'games.beatBuilder.prompt',
  'games.beatBuilder.play',
  'games.beatBuilder.playing',
  'games.beatBuilder.completeTitle',
  'games.beatBuilder.completeBody',
  // Blind-spot families the audit's metadata-key discovery now enforces:
  // the full dictationDash surface, rank/consent controls, action buttons,
  // and sprint/sentence completion copy that were previously unpinned.
  'games.dictationDash.sub',
  'games.dictationDash.prompt',
  'games.dictationDash.completeTitle',
  'games.dictationDash.completeBody',
  'games.dictationDash.play',
  'games.dictationDash.playing',
  'games.dictationDash.inputLabel',
  'games.dictationDash.submit',
  'games.dictationDash.correct',
  'games.dictationDash.answer',
  'games.rankPrivate',
  'games.rankPrivateTitle',
  'games.rankPrivateBody',
  'games.rankJoin',
  'games.rankLeave',
  'games.rankJoined',
  'games.rankLeft',
  'games.rankPublicNote',
  'games.rankBoardAria',
  'games.playerFallback',
  'games.announceCorrect',
  'games.announceWrong',
  'games.check',
  'games.undo',
  'games.reset',
  'games.playAgain',
  'games.seeLeagues',
  'games.nextChatReturn',
  'games.nextVoiceReturn',
  'games.score',
  'games.reviewScheduled',
  'games.perfectRun',
  'games.scoreNotSavedWarning',
  'games.loadFailedTitle',
  'games.loadFailedBody',
  'games.eyebrow',
  'games.subtitle',
  'games.sprint.meta',
  'games.sprint.prompt',
  'games.sprint.completeTitle',
  'games.sprint.completeBody',
  'games.sentence.meta',
  'games.sentence.answer',
  'games.sentence.completeTitle',
  'games.sentence.completeBody',
  'games.sentence.sub',
  'games.sentence.tryAgain',
  'games.memory.completeTitle',
  'games.memory.completeBody',
  'games.memory.hiddenCard',
  'games.imageQuest.completeTitle',
  'games.imageQuest.completeBody',
  'games.context.prompt',
  'games.context.completeBody',
  'games.listening.completeTitle',
  'games.listening.completeBody',
  'games.bridge.chatPrompt',
  'games.bridge.chatExplain',
  'games.bridge.echoPrompt',
  'games.bridge.echoExplain',
  'chat.playAsGame',
  'chat.shadow',
  'chat.turnIntoGame',
  'chat.clipCoach',
  'chat.shadowStarted',
  'chat.clipCoachReady',
  'chat.playCorrectionGame',
  'voice2.replayAsEchoRush',
  'vocab.title',
  'vocab.smartEyebrow',
  'vocab.smartSubtitle',
  'vocab.heroAlt',
  'vocab.emptyImageAlt',
  'vocab.caughtUpImageAlt',
  'vocab.healthTitle',
  'vocab.healthBody',
  'vocab.health.empty',
  'vocab.health.strong',
  'vocab.health.steady',
  'vocab.health.needsReview',
  'vocab.lab.eyebrow',
  'vocab.lab.title',
  'vocab.lab.body',
  'vocab.lab.cta',
  'vocab.lab.loading',
  'vocab.lab.save',
  'vocab.lab.noSeed',
  'vocab.lab.needWords',
  'vocab.lab.localFallback',
  'vocab.lab.fallback',
  'vocab.mode.card',
  'vocab.mode.cloze',
  'vocab.mode.listen',
  'vocab.mode.speak',
  'vocab.clozePrompt',
  'vocab.listenPrompt',
  'vocab.speakPrompt',
  'vocab.reviewSaveFailed',
  'story.pickTitle',
  'story.play',
  'story.complete',
  'cafe.pickTitle',
  'cafe.start',
  'cafe.topic.travel',
  'karaoke.title',
  'karaoke.pickOne',
  'karaoke.cat.tongue_twister',
  'mirror.title',
  'mirror.record',
];

const ALLOWED_SHARED_VALUES = new Set([
  'nav.vocab',
  'nav.cafe',
  'nav.karaoke',
  'practice.focus.vocab',
  'practice.cafe.title',
  'practice.karaoke.title',
  'games.context.title',
  'games.imageQuest.meta',
  'games.soundPop.meta',
  // "XP" is a shared product token; the meta strings are placeholder-only.
  'games.xpEarned',
  'games.sentence.meta',
  'games.generatedMeta',
  'vocab.title',
  'vocab.mode.cloze',
  'story.play',
  'karaoke.title',
  'karaoke.cat.tongue_twister',
]);

const TONAL_SEPARATE_MARKERS = {
  ar: ['منفصلة', 'النطق'],
  de: ['separat', 'Aussprache'],
  en: ['separate', 'pronunciation'],
  es: ['aparte', 'pronunciación'],
  fr: ['séparé', 'prononciation'],
  hi: ['अलग', 'उच्चारण'],
  id: ['terpisah', 'pelafalan'],
  it: ['separato', 'pronuncia'],
  ja: ['別', '発音'],
  ko: ['별도', '발음'],
  nl: ['afzonderlijke', 'uitspraak'],
  pl: ['osobna', 'wymowy'],
  pt: ['separada', 'pronúncia'],
  ru: ['отдельная', 'произношения'],
  tr: ['ayrı', 'telaffuz'],
  zh: ['单独', '发音'],
};

function deepGet(obj, key) {
  return key.split('.').reduce((acc, part) => acc?.[part], obj);
}

function flatten(obj, prefix = '', out = {}) {
  for (const [key, value] of Object.entries(obj || {})) {
    const next = prefix ? `${prefix}.${key}` : key;
    if (value && typeof value === 'object' && !Array.isArray(value)) {
      flatten(value, next, out);
    } else {
      out[next] = value;
    }
  }
  return out;
}

function placeholders(value) {
  return [...String(value || '').matchAll(/\{(\w+)\}/g)]
    .map((match) => match[1])
    .sort();
}

describe('Practice/Games/Vocab locale coverage', () => {
  it('has target-surface UI keys in all supported app languages', () => {
    for (const lang of LANGS) {
      const data = JSON.parse(fs.readFileSync(path.join('i18n', `${lang}.json`), 'utf8'));
      for (const key of REQUIRED_KEYS) {
        expect(deepGet(data, key), `${lang}:${key}`).toEqual(expect.any(String));
        expect(deepGet(data, key).trim(), `${lang}:${key}`).not.toBe('');
      }
    }
  });

  it('does not copy English target-surface runtime labels into non-English locales', () => {
    const english = JSON.parse(fs.readFileSync(path.join('i18n', 'en.json'), 'utf8'));
    for (const lang of LANGS.filter((entry) => entry !== 'en')) {
      const data = JSON.parse(fs.readFileSync(path.join('i18n', `${lang}.json`), 'utf8'));
      for (const key of REQUIRED_KEYS) {
        if (ALLOWED_SHARED_VALUES.has(key)) continue;
        expect(deepGet(data, key), `${lang}:${key}`).not.toBe(deepGet(english, key));
      }
    }
  });

  it('preserves runtime placeholders in every localized Play quality message', () => {
    const english = JSON.parse(fs.readFileSync(path.join('i18n', 'en.json'), 'utf8'));
    for (const lang of LANGS) {
      const data = JSON.parse(fs.readFileSync(path.join('i18n', `${lang}.json`), 'utf8'));
      for (const key of PLAY_QUALITY_KEYS) {
        expect(placeholders(deepGet(data, key)), `${lang}:${key}`).toEqual(placeholders(deepGet(english, key)));
      }
    }
  });

  it('keeps tone matching as separate coaching from the pronunciation score', () => {
    for (const lang of LANGS) {
      const data = JSON.parse(fs.readFileSync(path.join('i18n', `${lang}.json`), 'utf8'));
      const message = deepGet(data, 'karaoke.tonalScored');
      expect(message, `${lang}:karaoke.tonalScored`).toContain('{pct}');
      for (const marker of TONAL_SEPARATE_MARKERS[lang]) {
        expect(message, `${lang}:karaoke.tonalScored:${marker}`).toContain(marker);
      }
    }
  });

  it('keeps non-English target tabs free of English helper terms and encoding fallbacks', () => {
    const forbidden = [/\breps\b/i, /\bpairs\b/i, /\bDeck\b/, /\?{3,}/, /\uFFFD/];
    for (const lang of LANGS.filter((entry) => entry !== 'en')) {
      const data = JSON.parse(fs.readFileSync(path.join('i18n', `${lang}.json`), 'utf8'));
      const flat = flatten(data);
      for (const [key, value] of Object.entries(flat)) {
        if (!/^(practice|games|vocab)\./.test(key)) continue;
        for (const pattern of forbidden) {
          expect(String(value), `${lang}:${key}:${pattern}`).not.toMatch(pattern);
        }
      }
    }
  });

  it('keeps Arabic source copy RTL-safe and localized', () => {
    const ar = JSON.parse(fs.readFileSync(path.join('i18n', 'ar.json'), 'utf8'));
    expect(ar.games.sourceAi).toMatch(/\p{Script=Arabic}/u);
    expect(ar.games.sourceAi).not.toMatch(/\bAI\b/i);
    expect(ar.games.memory.meta).toMatch(/\p{Script=Arabic}/u);
  });

  it('ships parseable karaoke corpora with 10 items for every supported target language', () => {
    for (const lang of LANGS) {
      const data = JSON.parse(fs.readFileSync(path.join('i18n', 'karaoke', `${lang}.json`), 'utf8'));
      expect(data.language).toBe(lang);
      expect(data.items, lang).toHaveLength(10);
      for (const item of data.items) {
        expect(item.id).toEqual(expect.any(String));
        expect(['tongue_twister', 'phrase']).toContain(item.category);
        expect(item.text.trim()).not.toBe('');
        expect(item.translation.trim()).not.toBe('');
        expect(['A0', 'A1', 'A2', 'B1', 'B2', 'C1', 'C2']).toContain(item.difficulty);
      }
    }
  });
});
