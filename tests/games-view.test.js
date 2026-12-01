import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { ALLOWED_LANGS } from '../lib/languages.js';

// Normalize CRLF (git autocrlf on Windows) so the `\n}`-anchored regex pins
// match regardless of checkout line endings.
function readGamesSource() {
  return fs.readFileSync(path.join(process.cwd(), 'app/views/games.js'), 'utf8').replace(/\r\n/g, '\n');
}

// Line-anchored source pins must fail loud when they stop matching. A vacuous
// empty capture silently passes every toContain / not.toContain assertion
// inside it, so a renamed function or broken adjacency would disable the pin
// instead of failing the test.
function pinGamesBody(source, pattern, label, group = 0) {
  const capture = source.match(pattern)?.[group] || '';
  expect(capture, `games source pin must match: ${label}`).not.toBe('');
  return capture;
}

vi.mock('/i18n/index.js', () => ({
  t: () => undefined,
}));

vi.mock('../app/api.js', () => ({
  api: vi.fn(),
  apiBinary: vi.fn(),
}));

vi.mock('../app/components/toast.js', () => ({
  showToast: vi.fn(),
}));

vi.mock('../app/components/errorState.js', () => ({
  createErrorState: vi.fn(() => document.createElement('div')),
}));

vi.mock('../app/components/skeleton.js', () => ({
  skeletonHTML: () => '<div class="skeleton"></div>',
}));

vi.mock('../app/lib/motion.js', () => ({
  celebrate: vi.fn(async () => {}),
  floatXP: vi.fn(async () => {}),
  pageEnter: vi.fn(async () => {}),
  shake: vi.fn(async () => {}),
}));

vi.mock('../app/lib/audio.js', () => ({
  playAudioStream: vi.fn(async () => ({ stop: vi.fn() })),
}));

vi.mock('../app/lib/analytics.js', () => ({
  trackEvent: vi.fn(),
}));

const { __gamesTest } = await import('../app/views/games.js');

describe('Games view helpers', () => {
  it('exposes the production renderer hook used by the responsive fixture', () => {
    expect(__gamesTest.renderFixture).toBeTypeOf('function');
  });

  it('reuses an unacknowledged answer request ID without coupling different answers', () => {
    const session = { pendingAnswerRequests: new Map() };
    const first = __gamesTest.pendingGameAnswerRequestId(session, 'attempt:item:choice:a');
    expect(__gamesTest.pendingGameAnswerRequestId(session, 'attempt:item:choice:a')).toBe(first);
    expect(__gamesTest.pendingGameAnswerRequestId(session, 'attempt:item:choice:b')).not.toBe(first);
  });

  it('preserves valid server recommendation order and keeps rendering read-only', () => {
    const ranked = __gamesTest.validServerGameRecommendations([
      { surface: 'games', targetId: 'sound-pop', score: 90 },
      { surface: 'practice', targetId: 'grammar-fix', score: 99 },
      { surface: 'games', targetId: 'not-a-mode', score: 100 },
      { surface: 'games', targetId: 'memory', score: 80 },
    ]);
    expect(ranked.map((item) => item.targetId)).toEqual(['sound-pop', 'memory']);
    const source = readGamesSource();
    // renderModes is adjacent to stage() (see the beta-shelf pin below); the
    // old `renderGame` anchor never matched, so this negative pin passed
    // vacuously.
    const renderModesBody = pinGamesBody(source, /function renderModes\(root\) \{([\s\S]*?)\nfunction stage/, 'renderModes body', 1);
    expect(renderModesBody).not.toContain('updateRecommendations()');
  });

  it('renders Memory feedback in the game stage, not the shared mission panel', () => {
    const source = readGamesSource();
    const renderMissionsBody = pinGamesBody(source, /function renderMissions\(root\) \{([\s\S]*?)\nfunction renderLeaderboard/, 'renderMissions body', 1);
    const renderMemoryBody = pinGamesBody(source, /function renderMemory\(root\) \{([\s\S]*?)\nasync function onMemoryCard/, 'renderMemory body', 1);
    expect(renderMissionsBody).not.toContain('memoryFeedbackHTML(game)');
    expect(renderMemoryBody).toContain('memoryFeedbackHTML(game)');
  });

  it('ships visual arcade, local modes, AI-assisted rounds, and bridge modes', () => {
    expect(__gamesTest.GAME_MODES()).toEqual([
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
    ]);
    expect(__gamesTest.BETA_GAME_MODES()).toEqual([
      'chat-quest',
      'grammar-fix',
      'sound-check',
      'beat-builder',
    ]);
  });

  it('maps game source labels through localized runtime keys', () => {
    expect(__gamesTest.gameSourceLabelKey('starter')).toBe('games.sourceStarter');
    expect(__gamesTest.gameSourceLabelKey('mixed')).toBe('games.sourceStarter');
    expect(__gamesTest.gameSourceLabelKey('deepseek')).toBe('games.sourceAi');
    expect(__gamesTest.gameSourceLabelKey('cache')).toBe('games.sourceAi');
  });

  it('has compact starter packs for every supported target language', () => {
    for (const lang of ALLOWED_LANGS) {
      const pack = __gamesTest.getFallbackPack(lang);
      expect(pack.length).toBeGreaterThanOrEqual(8);
      expect(pack.every((entry) => entry.word && entry.nativeTranslation && entry.icon)).toBe(true);
      expect(pack.every((entry) => entry.visual?.emoji && !entry.visual?.image)).toBe(true);
    }
  });

  it('ships learning profiles and bundled visual assets for core games', () => {
    const profiles = __gamesTest.learningProfiles();
    expect(profiles['sound-pop']).toMatchObject({
      skill: 'listening',
      skillDelta: 2,
      evidenceRequired: 'audio_played',
    });
    expect(profiles['image-quest']).toMatchObject({ skill: 'vocab', feedbackType: 'visual_sentence' });
    expect(profiles.memory).toMatchObject({ skill: 'vocab', evidenceRequired: 'paired_recall' });
    expect(profiles['chat-quest']).toMatchObject({ skill: 'reading', evidenceRequired: 'chat_context_choice' });
    expect(profiles['echo-rush']).toMatchObject({ skill: 'listening', evidenceRequired: 'voice_context_choice' });
    expect(profiles['roleplay-replies']).toMatchObject({ skill: 'reading', evidenceRequired: 'roleplay_choice' });
    expect(profiles['beat-builder']).toMatchObject({
      skill: 'listening',
      skillDelta: 2,
      evidenceRequired: 'audio_played',
    });
    expect(profiles['dictation-dash']).toMatchObject({
      skill: 'listening',
      skillDelta: 2,
      evidenceRequired: 'audio_played',
      feedbackType: 'typed_dictation',
    });

    const manifest = __gamesTest.visualManifestEntries();
    const keys = manifest.map((entry) => entry.key);
    expect(keys).toEqual(expect.arrayContaining([
      'apple', 'coffee', 'train', 'book', 'music', 'home', 'water', 'friend', 'travel', 'work', 'listen', 'chat',
    ]));
    for (const entry of manifest) {
      expect(entry.emoji).toBeTruthy();
      if (entry.image) expect(fs.existsSync(path.join(process.cwd(), entry.image.replace(/^\//, '')))).toBe(true);
    }
  });

  it('never hashes unknown vocabulary into a false visual clue', () => {
    expect(__gamesTest.visualFor({ word: 'quantum', nativeTranslation: 'cuantico' })).toBeNull();
    expect(__gamesTest.visualFor({ word: 'unknown', visualKey: 'fallback' })).toBeNull();
    expect(__gamesTest.visualFor({ word: 'orchard', emoji: '\u{1F333}' })).toMatchObject({
      key: 'emoji',
      emoji: '\u{1F333}',
      image: '',
    });

    const round = __gamesTest.createImageQuestRound([
      { id: 'unknown-1', word: 'quantum', nativeTranslation: 'cuantico', language: 'en' },
    ], () => 0.3, 2);
    expect(round.items).toHaveLength(0);
  });

  it('hides Image Quest translations until answer feedback', () => {
    const source = readGamesSource();
    const renderBody = pinGamesBody(source, /function renderImageQuest\([\s\S]*?\n}\n\nfunction renderSoundPop/, 'renderImageQuest body');
    expect(renderBody).not.toContain('q.prompt');
    expect(renderBody).toContain("visualFeedbackHTML(q, 'image-quest')");
  });

  it('separates preview modes into a Beta shelf without XP reward claims', () => {
    const source = readGamesSource();
    const modesBody = pinGamesBody(source, /function renderModes\([\s\S]*?\n}\n\nfunction stage/, 'renderModes beta shelf');
    expect(modesBody).toContain('games-mode-beta-shelf');
    expect(modesBody).toContain('BETA_GAME_MODES.includes(state.mode)');
    expect(source).not.toContain('GAME_XP');
    expect(source).not.toContain('floatXP');
  });

  it('normalizes saved vocab first and fills with starter items', () => {
    const built = __gamesTest.buildGameDeck([
      {
        key: 'en_window',
        word: 'window',
        lemma: 'window',
        nativeTranslation: 'ventana',
        exampleSentence: 'The window is open',
      },
      {
        key: 'en_window_dup',
        word: 'window',
        lemma: 'window',
        nativeTranslation: 'ventana',
      },
    ], 'en');

    expect(built.source).toBe('mixed');
    expect(built.savedCount).toBe(1);
    expect(built.deck[0]).toMatchObject({ source: 'vocab', word: 'window', key: 'en_window' });
    expect(built.deck.some((entry) => entry.source === 'starter')).toBe(true);
  });

  it('builds memory rounds with word and emoji/image clue cards per pair', () => {
    const deck = __gamesTest.getFallbackPack('en');
    const round = __gamesTest.createMemoryRound(deck, () => 0.42, 4);
    const pairCounts = round.cards.reduce((acc, card) => {
      acc[card.pairId] = (acc[card.pairId] || 0) + 1;
      return acc;
    }, {});

    expect(round.cards).toHaveLength(8);
    expect(Object.values(pairCounts)).toEqual([2, 2, 2, 2]);
    expect(round.cards.some((card) => card.kind === 'visual' && card.visual?.emoji && !card.visual?.image)).toBe(true);
  });

  it('scores sprint streaks with a capped bonus and resets on misses', () => {
    expect(__gamesTest.scoreSprintAnswer(false, 4)).toEqual({ delta: 0, streak: 0 });
    expect(__gamesTest.scoreSprintAnswer(true, 0)).toEqual({ delta: 12, streak: 1 });
    expect(__gamesTest.scoreSprintAnswer(true, 20)).toEqual({ delta: 20, streak: 21 });
  });

  it('ends Sprint at zero without rerendering the stage every timer tick or saving partial runs', () => {
    const source = readGamesSource();
    const startBody = pinGamesBody(source, /function startSprint\([\s\S]*?\n}\n\nfunction sprintRemaining/, 'startSprint body');
    const updateBody = pinGamesBody(source, /function updateSprintTimer\([\s\S]*?\n}\n\nfunction renderSprint/, 'updateSprintTimer body');
    const endBody = pinGamesBody(source, /function endSprint\([\s\S]*?\n}\n\nfunction startSentence/, 'endSprint body');
    expect(startBody).toContain('updateSprintTimer(root)');
    expect(startBody).not.toContain('renderSprint(root);\n  }, 1000)');
    expect(updateBody).toContain('endSprint(root, { timedOut: true })');
    expect(updateBody).toContain('timer.textContent');
    expect(endBody).toContain('if (!complete) return');
  });

  it('keeps generated prompt copy scoped to generated modes', () => {
    expect(__gamesTest.generatedPromptCopy('listening', {
      nativeTranslation: 'Quiero cafe',
      prompt: 'Pick the line',
    })).toEqual({
      needsAudio: true,
      promptText: 'Quiero cafe',
      promptHint: 'Listen and match',
    });

    expect(__gamesTest.generatedPromptCopy('echo-rush', {
      nativeTranslation: 'Please drink water',
    })).toEqual({
      needsAudio: true,
      promptText: 'Please drink water',
      promptHint: 'Listen, then pick the phrase',
    });

    expect(__gamesTest.generatedPromptCopy('chat-quest', {
      prompt: 'Choose the chat phrase',
      explanation: 'Recent chat line',
    })).toEqual({
      needsAudio: false,
      promptText: 'Choose the chat phrase',
      promptHint: 'Recent chat line',
    });

    expect(__gamesTest.generatedPromptCopy('context', {
      prompt: 'Which phrase fits?',
      explanation: 'Use the clue',
    })).toEqual({
      needsAudio: false,
      promptText: 'Which phrase fits?',
      promptHint: 'Use the clue',
    });

    expect(__gamesTest.generatedPromptCopy('grammar-fix', {
      prompt: 'Choose the corrected sentence.',
      explanation: 'Use the past tense.',
    })).toEqual({
      needsAudio: false,
      promptText: 'Choose the corrected sentence.',
      promptHint: 'Use the past tense.',
    });

    expect(__gamesTest.generatedPromptCopy('cloze-rush', {
      prompt: 'I ____ coffee every morning.',
      explanation: 'Complete the sentence.',
    })).toEqual({
      needsAudio: false,
      promptText: 'I ____ coffee every morning.',
      promptHint: 'Complete the sentence.',
    });

    expect(__gamesTest.generatedPromptCopy('roleplay-replies', {
      prompt: 'A barista asks what you want.',
      explanation: 'Pick the natural reply.',
    })).toEqual({
      needsAudio: false,
      promptText: 'A barista asks what you want.',
      promptHint: 'Pick the natural reply.',
    });

    expect(__gamesTest.generatedPromptCopy('sound-check', {
      nativeTranslation: 'The train is late.',
    })).toEqual({
      needsAudio: true,
      promptText: 'The train is late.',
      promptHint: 'Listen and catch the exact phrase.',
    });

    expect(__gamesTest.generatedPromptCopy('dictation-dash', {
      nativeTranslation: 'This must stay hidden before typing.',
    })).toEqual({
      needsAudio: true,
      promptText: 'Listen, then type the exact phrase.',
      promptHint: 'Listen, then type the exact phrase.',
    });

    expect(__gamesTest.generatedPromptCopy('beat-builder', {
      nativeTranslation: 'I would like coffee.',
    })).toEqual({
      needsAudio: true,
      promptText: 'I would like coffee.',
      promptHint: 'Listen to the beat, then choose the phrase.',
    });
  });

  it('restores keyboard focus after generated-game feedback and repair rerenders', () => {
    const source = readGamesSource();
    const renderBody = pinGamesBody(source, /function renderGenerated\([\s\S]*?\n}\n\nasync function gradeGameItem/, 'renderGenerated body');
    expect(renderBody).toContain("host.querySelector('.game-feedback-next')?.focus()");
    expect(renderBody).toContain("host.querySelector('[data-generated-typed-input]')?.focus()");
    expect(renderBody).toContain("host.querySelector('[data-generated-option]:not([disabled])')?.focus()");
  });

  it('grades typed dictation without penalizing case or punctuation', () => {
    expect(__gamesTest.isDictationCorrect('  WHERE is the station ', 'Where is the station?')).toBe(true);
    expect(__gamesTest.isDictationCorrect('Where the station is', 'Where is the station?')).toBe(false);
    expect(__gamesTest.isDictationCorrect('', 'Where is the station?')).toBe(false);
  });

  it('validates sentence order after token taps', () => {
    const [prompt] = __gamesTest.createSentencePrompts(__gamesTest.getFallbackPack('en'), () => 0.3, 1);
    prompt.built = prompt.answer.map((token, index) => ({ id: String(index), token }));
    expect(__gamesTest.isSentenceCorrect(prompt)).toBe(true);

    prompt.built = [...prompt.built].reverse();
    expect(__gamesTest.isSentenceCorrect(prompt)).toBe(false);
  });

  it('segments non-space scripts into words without turning each character into a tile', () => {
    const raw = '\u6211\u559c\u6b22\u5b66\u4e60\u4e2d\u6587';
    const tokens = __gamesTest.tokenizeSentence(raw);
    expect(tokens.join('')).toBe(raw);
    expect(tokens.length).toBeLessThan(Array.from(raw).length);
  });

  it('keeps sentence correction visible until the learner repairs or advances', () => {
    const source = readGamesSource();
    const renderBody = pinGamesBody(source, /function renderSentence\([\s\S]*?\n}\n\nfunction onSentenceToken/, 'renderSentence body');
    const checkBody = pinGamesBody(source, /async function checkSentence\([\s\S]*?\n}\n\nfunction advanceSentence/, 'checkSentence body');
    expect(renderBody).toContain('sentence-correction');
    expect(renderBody).toContain('sentence-repair');
    expect(renderBody).toContain('sentence-next');
    expect(checkBody).toContain('prompt.checked = true');
    expect(checkBody).not.toContain('game.index += 1');
  });

  it('builds local generated-round fallback from the deck', () => {
    const deck = __gamesTest.getFallbackPack('en');
    const items = __gamesTest.createLocalDrillItems(deck, 'context', () => 0.2, 3);

    expect(items).toHaveLength(3);
    expect(items.every((item) => item.answer && item.options.length >= 2 && item.audioText)).toBe(true);
    expect(items.every((item) => item.source === 'starter')).toBe(true);
  });

  it('normalizes generated drill items and fills short output with starter items', () => {
    const deck = __gamesTest.getFallbackPack('en');
    const items = __gamesTest.normalizeDrillItems([
      {
        id: 'ctx-1',
        prompt: 'Which word means coffee?',
        answer: 'coffee',
        options: ['tea', 'coffee'],
        sentence: 'I want coffee',
        nativeTranslation: 'Quiero cafe',
        explanation: 'Coffee is the drink.',
        audioText: 'I want coffee',
      },
    ], deck, 'context', 3);

    expect(items).toHaveLength(3);
    expect(items[0]).toMatchObject({ id: 'ctx-1', answer: 'coffee', source: 'ai' });
    expect(items.slice(1).every((item) => item.source === 'starter')).toBe(true);
  });

  it('uses server-owned mode items without replacing them with local fallback content', () => {
    const items = __gamesTest.normalizeServerChallengeItems([
      {
        id: 'server-chat-1',
        mode: 'chat-quest',
        prompt: 'Recent line',
        options: ['Where is the station?', 'I would like coffee, please.'],
        source: 'conversation',
      },
    ], 'chat-quest', 5);

    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({
      id: 'server-chat-1',
      answer: '',
      source: 'conversation',
      item: { id: 'server-chat-1', source: 'conversation' },
    });
    expect(items.some((item) => item.id.startsWith('local-'))).toBe(false);
  });

  it('turns recent chat phrases into Chat Quest items without server content', () => {
    const deck = __gamesTest.getFallbackPack('en');
    const items = __gamesTest.createChatQuestItems({
      messages: [
        { role: 'user', source: 'chat', content: 'I want coffee. The train is fast.' },
        { role: 'assistant', source: 'chat', content: 'Great sentence!' },
      ],
    }, deck, () => 0.2, 3);

    expect(items.length).toBeGreaterThan(0);
    expect(items[0]).toMatchObject({ source: 'chat' });
    expect(items.every((item) => item.answer && item.options.includes(item.answer))).toBe(true);
  });

  it('turns recent voice phrases into Echo Rush listen-match items', () => {
    const deck = __gamesTest.getFallbackPack('en');
    const items = __gamesTest.createEchoRushItems({
      messages: [
        { role: 'user', source: 'voice', content: 'Please drink water.' },
        { role: 'assistant', source: 'voice', content: 'I am at home.' },
      ],
    }, deck, () => 0.3, 2);

    expect(items).toHaveLength(2);
    expect(items.every((item) => item.source === 'voice' && item.audioText && item.options.includes(item.answer))).toBe(true);
  });

  it('scores generated rounds with streak bonus and miss floor', () => {
    expect(__gamesTest.scoreGeneratedAnswer(false, 4)).toEqual({ delta: 4, streak: 0 });
    expect(__gamesTest.scoreGeneratedAnswer(true, 0)).toEqual({ delta: 17, streak: 1 });
  });

  it('builds deterministic Image Quest rounds from saved vocab plus starters', () => {
    const deck = __gamesTest.buildGameDeck([
      { key: 'en_window', word: 'window', lemma: 'window', nativeTranslation: 'ventana' },
    ], 'en').deck;
    const round = __gamesTest.createImageQuestRound(deck, () => 0.31, 4);

    expect(round.items).toHaveLength(4);
    expect(round.items.every((item) => item.options.includes(item.answer))).toBe(true);
    expect(round.items.every((item) => item.visual?.emoji && !item.visual?.image)).toBe(true);
    expect(round.items.map((item) => item.answer)).toContain('window');
  });

  it('builds Sound Pop as an audio-first visual choice round', () => {
    const round = __gamesTest.createSoundPopRound(__gamesTest.getFallbackPack('en'), () => 0.2, 3);

    expect(round.items).toHaveLength(3);
    expect(round.items.every((item) => item.audioText && item.options.includes(item.answer))).toBe(true);
    expect(round.items.every((item) => item.visual?.emoji && !item.visual?.image)).toBe(true);
    expect(round.playCount).toBe(0);
    expect(round.listenedBeforeAnswer).toBe(false);
    expect(__gamesTest.canAnswerVisualOption('sound-pop', round.items[0], round)).toBe(false);
    round.items[0].played = true;
    expect(__gamesTest.canAnswerVisualOption('sound-pop', round.items[0], round)).toBe(true);
  });

  it('renders learning feedback for visual rounds and memory matches', () => {
    const [entry] = __gamesTest.getFallbackPack('en');
    const visual = entry.visual;
    const visualHtml = __gamesTest.visualFeedbackHTML({
      item: entry,
      visual,
      answer: entry.word,
      answered: entry.word,
      correct: true,
    });
    expect(visualHtml).toContain('game-learning-feedback');
    expect(visualHtml).toContain(entry.word);
    expect(visualHtml).toContain(entry.nativeTranslation);
    expect(visualHtml).toContain('play-feedback-audio');

    const memoryHtml = __gamesTest.memoryFeedbackHTML({ feedback: { kind: 'match', item: entry, visual } });
    expect(memoryHtml).toContain('game-learning-feedback');
    expect(memoryHtml).toContain(entry.word);
  });

  it('prevents duplicate completion awards for the same game round', () => {
    expect(__gamesTest.shouldAwardGameCompletion({ roundId: 3, completedRoundId: 0 })).toBe(true);
    expect(__gamesTest.shouldAwardGameCompletion({ roundId: 3, completedRoundId: 3 })).toBe(false);
    expect(__gamesTest.shouldAwardGameCompletion(null)).toBe(false);
  });

  it('keeps completion stats pending until the server supplies the verified run', () => {
    expect(__gamesTest.verifiedRunSummary({
      score: 5,
      accuracy: 0,
      finalAccuracy: 100,
      combo: 0,
      repairCount: 1,
    })).toEqual({
      score: 5,
      accuracy: 0,
      finalAccuracy: 100,
      combo: 0,
      repairCount: 1,
    });
    expect(__gamesTest.verifiedRunSummary({ score: 'forged', accuracy: 100 })).toBeNull();

    const source = readGamesSource();
    const summaryBody = pinGamesBody(source, /function summaryHTML\([\s\S]*?\n}\n\nasync function awardCompletion/, 'summaryHTML body');
    const persistBody = pinGamesBody(source, /async function persistCompletion\([\s\S]*?\n}\n\nasync function startMode/, 'persistCompletion body');
    expect(summaryBody).toContain('data-game-summary-score>&mdash;');
    expect(summaryBody).toContain('data-game-summary-accuracy>&mdash;');
    expect(persistBody).toContain('applyVerifiedRunToSummary(root, resp.verifiedRun)');
    expect(persistBody).toContain('score: verifiedSummary.score');
    expect(persistBody).toContain('accuracy: verifiedSummary.accuracy');
    expect(persistBody).not.toContain('score: completion.body?.score');
    expect(persistBody).not.toContain('accuracy: completion.body?.accuracy');
  });

  it('submits every legacy arcade answer to the authenticated grader before accepting it locally', () => {
    const source = readGamesSource();
    const bodies = [
      pinGamesBody(source, /async function onVisualOption\([\s\S]*?\n}\n\nasync function playSoundPopAudio/, 'onVisualOption body'),
      pinGamesBody(source, /async function onMemoryCard\([\s\S]*?\n}\n\nfunction startSprint/, 'onMemoryCard body'),
      pinGamesBody(source, /async function onSprintOption\([\s\S]*?\n}\n\nfunction endSprint/, 'onSprintOption body'),
      pinGamesBody(source, /async function checkSentence\([\s\S]*?\n}\n\nfunction endSentence/, 'checkSentence grader ordering'),
    ];
    for (const body of bodies) {
      expect(body).toContain('await gradeGameItem(');
      expect(body.indexOf('await gradeGameItem(')).toBeLessThan(body.indexOf('recordAnswerTrace('));
    }
  });

  it('uses the authenticated game-audio route for current listening rounds and sends no answer deck', () => {
    const source = readGamesSource();
    const startBody = pinGamesBody(source, /async function beginGameAttempt\(\) \{([\s\S]*?)\n}\n\nfunction accuracyPercent/, 'beginGameAttempt body', 1);
    const soundBody = pinGamesBody(source, /async function playSoundPopAudio\([\s\S]*?\n}\n\nfunction currentFeedbackItem/, 'playSoundPopAudio body');
    const generatedBody = pinGamesBody(source, /async function playGeneratedAudio\([\s\S]*?\n}\n\nfunction endGenerated/, 'playGeneratedAudio body');
    expect(startBody).not.toContain('seedItems');
    expect(startBody).not.toContain('bridgePhrases');
    expect(startBody).toContain('contentHints');
    expect(soundBody).toContain("apiBinary('/api/game-audio'");
    expect(generatedBody).toContain("apiBinary('/api/game-audio'");
    expect(soundBody).toContain('onEnd: async () =>');
    expect(soundBody).toContain('await recordAudioPlaybackComplete(q.item.id)');
    expect(generatedBody).toContain('onEnd: () => { finishPlayback()');
    expect(source).toContain("kind: 'audio_played'");
  });
});
