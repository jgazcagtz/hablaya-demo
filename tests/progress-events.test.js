import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  docs: new Map(),
  sets: [],
  failTransactionOnce: false,
  maybeSuggestPromotion: vi.fn(async () => null),
  bumpWeeklyXp: vi.fn(async () => null),
  bumpWeeklyXpInTransaction: vi.fn(async () => null),
  recordLeagueExternalRefs: vi.fn(async () => null),
}));

function snap(path) {
  if (!mocks.docs.has(path)) return { exists: false, data: () => ({}) };
  return { exists: true, data: () => mocks.docs.get(path) };
}

function collectionSnap(path) {
  const prefix = `${path}/`;
  const docs = [];
  for (const [docPath, value] of mocks.docs.entries()) {
    if (!docPath.startsWith(prefix)) continue;
    const id = docPath.slice(prefix.length);
    if (!id || id.includes('/')) continue;
    docs.push({ id, data: () => value });
  }
  return { docs };
}

function merge(prev, next, opts = {}) {
  if (!opts?.merge) return { ...next };
  return { ...(prev || {}), ...next };
}

function setDoc(path, data, opts = {}) {
  mocks.sets.push({ path, data, opts });
  mocks.docs.set(path, merge(mocks.docs.get(path), data, opts));
}

vi.mock('firebase-admin/firestore', () => ({
  FieldValue: {
    serverTimestamp: () => 'server-time',
    increment: (n) => ({ __increment: n }),
  },
}));

vi.mock('../lib/firebase-admin.js', () => ({
  db: vi.fn(() => ({
    doc: vi.fn((path) => ({
      path,
      get: vi.fn(async () => snap(path)),
      set: vi.fn(async (data, opts) => setDoc(path, data, opts)),
    })),
    collection: vi.fn((path) => ({
      path,
      __collection: true,
      get: vi.fn(async () => collectionSnap(path)),
    })),
    runTransaction: vi.fn(async (fn) => {
      const pending = [];
      const result = await fn({
        get: vi.fn(async (ref) => ref.__collection ? collectionSnap(ref.path) : snap(ref.path)),
        set: vi.fn((ref, data, opts) => pending.push({ path: ref.path, data, opts })),
      });
      if (mocks.failTransactionOnce) {
        mocks.failTransactionOnce = false;
        throw new Error('transaction_failed');
      }
      pending.forEach(({ path, data, opts }) => setDoc(path, data, opts));
      return result;
    }),
  })),
}));

vi.mock('../lib/recalibrate.js', () => ({
  maybeSuggestPromotion: mocks.maybeSuggestPromotion,
}));

vi.mock('../lib/leagues.js', () => ({
  bumpWeeklyXp: mocks.bumpWeeklyXp,
  bumpWeeklyXpInTransaction: mocks.bumpWeeklyXpInTransaction,
  recordLeagueExternalRefs: mocks.recordLeagueExternalRefs,
  weekKeyFor: vi.fn(() => '2026-W28'),
}));

vi.mock('../lib/logger.js', () => ({
  logWarn: vi.fn(),
}));

const { awardProgressEvent, isValidProgressEvent, xpForProgressEvent } = await import('../lib/progress-events.js');
const { localDayKey } = await import('../lib/timezone.js');

beforeEach(() => {
  vi.clearAllMocks();
  mocks.docs.clear();
  mocks.sets = [];
  mocks.failTransactionOnce = false;
});

describe('awardProgressEvent', () => {
  it('derives game XP from verified first-try accuracy and disables beta rewards', () => {
    expect(xpForProgressEvent('game_completed', { accuracy: 100 })).toBe(15);
    expect(xpForProgressEvent('game_completed', { accuracy: 80 })).toBe(12);
    expect(xpForProgressEvent('game_completed', { accuracy: 60 })).toBe(9);
    expect(xpForProgressEvent('game_completed', { accuracy: 20 })).toBe(3);
    expect(xpForProgressEvent('game_completed', { accuracy: 0 })).toBe(0);
    expect(xpForProgressEvent('game_completed', { accuracy: 100, beta: true })).toBe(0);
    expect(xpForProgressEvent('game_completed', { accuracy: 100, rewardsEnabled: false })).toBe(0);
  });

  it('scales scenario-mission XP by first-try accuracy while keeping flat practice XP elsewhere', () => {
    expect(xpForProgressEvent('practice_completed', { firstTryAccuracy: 100 })).toBe(20);
    expect(xpForProgressEvent('practice_completed', { firstTryAccuracy: 80 })).toBe(16);
    expect(xpForProgressEvent('practice_completed', { firstTryAccuracy: 60 })).toBe(12);
    expect(xpForProgressEvent('practice_completed', { firstTryAccuracy: 40 })).toBe(8);
    expect(xpForProgressEvent('practice_completed', { firstTryAccuracy: 0 })).toBe(5);
    expect(xpForProgressEvent('practice_completed', { firstTryAccuracy: 100, rewardsEnabled: false })).toBe(0);
    // No firstTryAccuracy in the payload → other practice surfaces keep the
    // flat XP_FOR value.
    expect(xpForProgressEvent('practice_completed', {})).toBe(20);
  });

  it('accepts explicit mastery-check events', () => {
    expect(isValidProgressEvent('mastery_check_completed')).toBe(true);
    expect(isValidProgressEvent('level_checkpoint_completed')).toBe(true);
  });
  it('dedupes retries with the same language-scoped event id', async () => {
    const first = await awardProgressEvent({
      uid: 'user-1',
      event: 'chat_turn',
      language: 'pt',
      eventId: 'chat:conv-1:1:abc',
    });
    const second = await awardProgressEvent({
      uid: 'user-1',
      event: 'chat_turn',
      language: 'pt',
      eventId: 'chat:conv-1:1:abc',
    });

    expect(first.replay).toBe(false);
    expect(first.summary.xp).toBe(40);
    expect(second.replay).toBe(true);
    expect(second.summary.xp).toBe(40);
    expect(mocks.docs.get('users/user-1/languageTracks/pt/progress/summary').chatTurns).toBe(1);
    expect(mocks.maybeSuggestPromotion).toHaveBeenCalledTimes(1);
    expect(mocks.maybeSuggestPromotion).toHaveBeenCalledWith('user-1', { language: 'pt' });
  });

  it('shares account XP across languages and dedupes a replay globally', async () => {
    const first = await awardProgressEvent({
      uid: 'user-1',
      event: 'chat_turn',
      language: 'en',
      eventId: 'conversation-turn-1',
    });
    const crossLanguageReplay = await awardProgressEvent({
      uid: 'user-1',
      event: 'chat_turn',
      language: 'pt',
      eventId: 'conversation-turn-1',
    });

    expect(first.replay).toBe(false);
    expect(first.summary.xp).toBe(40);
    expect(crossLanguageReplay).toMatchObject({
      replay: true,
      xpDelta: 0,
      originalXpDelta: 40,
      originalLanguage: 'en',
    });
    expect(crossLanguageReplay.summary.xp).toBe(40);
    expect(mocks.docs.get('users/user-1/progress/summary')).toMatchObject({
      accountProgressVersion: 1,
      accountScope: 'account',
      xp: 40,
      level: 1,
      accountLevel: 1,
    });
    expect(mocks.docs.get('users/user-1/events/conversation-turn-1')).toMatchObject({
      event: 'chat_turn',
      language: 'en',
      scope: 'account',
      xpDelta: 40,
    });
    expect(mocks.docs.has('users/user-1/languageTracks/pt/progress/summary')).toBe(false);

    const portugueseEvent = await awardProgressEvent({
      uid: 'user-1',
      event: 'voice_turn',
      language: 'pt',
      eventId: 'voice-turn-1',
    });
    expect(portugueseEvent.replay).toBe(false);
    expect(portugueseEvent.summary.xp).toBe(85);
    expect(mocks.docs.get('users/user-1/progress/summary').xp).toBe(85);
    expect(mocks.docs.get('users/user-1/languageTracks/pt/progress/summary')).toMatchObject({
      xp: 85,
      voiceTurns: 1,
      skills: { speaking: 1 },
    });
    expect(mocks.docs.get('users/user-1/languageTracks/en/progress/summary')).toMatchObject({
      xp: 40,
      chatTurns: 1,
      skills: { writing: 1 },
    });
    expect(mocks.docs.get('users/user-1/progress/summary')).not.toHaveProperty('skills');
  });

  it('backfills a durable account marker from a pre-migration track replay', async () => {
    const trackSummaryPath = 'users/user-1/languageTracks/pt/progress/summary';
    const trackEventPath = 'users/user-1/languageTracks/pt/events/legacy-turn';
    mocks.docs.set(trackSummaryPath, {
      xp: 75,
      streak: 4,
      dailyXp: 20,
      dailyGoalXp: 60,
      chatTurns: 2,
      skills: { writing: 3 },
    });
    mocks.docs.set(trackEventPath, {
      eventId: 'legacy-turn',
      event: 'chat_turn',
      language: 'pt',
      xpDelta: 5,
      summary: {
        xp: 75,
        streak: 4,
        dailyXp: 20,
        dailyGoalXp: 60,
        chatTurns: 2,
        skills: { writing: 3 },
      },
    });

    const replay = await awardProgressEvent({
      uid: 'user-1',
      event: 'chat_turn',
      language: 'pt',
      eventId: 'legacy-turn',
    });

    expect(replay).toMatchObject({
      replay: true,
      xpDelta: 0,
      originalXpDelta: 5,
      originalLanguage: 'pt',
    });
    expect(replay.summary).toMatchObject({ xp: 75, streak: 4, chatTurns: 2 });
    expect(mocks.docs.get('users/user-1/progress/summary')).toMatchObject({
      accountProgressVersion: 1,
      xp: 75,
      streak: 4,
    });
    expect(mocks.docs.get('users/user-1/events/legacy-turn')).toMatchObject({
      scope: 'account',
      migratedFromTrackMarker: true,
      xpDelta: 5,
    });
    expect(mocks.docs.get(trackSummaryPath).chatTurns).toBe(2);
  });

  it('rejects reuse of an account idempotency key for a different event', async () => {
    await awardProgressEvent({
      uid: 'user-1',
      event: 'chat_turn',
      language: 'en',
      eventId: 'shared-key',
    });

    await expect(awardProgressEvent({
      uid: 'user-1',
      event: 'voice_turn',
      language: 'pt',
      eventId: 'shared-key',
    })).rejects.toMatchObject({
      message: 'idempotency_key_conflict',
      status: 409,
    });
  });

  it('auto-burns one streak freeze to bridge a single missed day', async () => {
    const day = (offsetDays) => localDayKey(0, Date.now() - offsetDays * 86400000);
    for (const badge of ['first_word', 'first_voice', 'streak_3', 'streak_7', 'goal_first', 'goal_7']) {
      mocks.docs.set(`users/user-1/badges/${badge}`, { badgeId: badge });
    }
    mocks.docs.set('users/user-1/progress/summary', {
      accountProgressVersion: 1,
      xp: 100,
      streak: 5,
      dailyXp: 10,
      lastActiveDay: day(2),
      streakFreezesAvailable: 2,
      streakFreezesUsed: 0,
    });

    const out = await awardProgressEvent({
      uid: 'user-1',
      event: 'chat_turn',
      language: 'en',
      eventId: 'freeze-bridge-1',
    });

    expect(out.replay).toBe(false);
    expect(out.summary.streak).toBe(6);
    expect(out.summary.streakFreezeBurned).toBe(1);
    expect(out.xpDelta).toBe(30);
    expect(mocks.docs.get('users/user-1/progress/summary')).toMatchObject({
      streak: 6,
      streakFreezesAvailable: 1,
      streakFreezesUsed: 1,
    });
    expect(mocks.docs.get(`users/user-1/events/srv_streak_freeze_${day(0)}`)).toMatchObject({
      type: 'streak_freeze_auto_burned',
      meta: { count: '1', streak: '6' },
    });
    expect(mocks.docs.has(`users/user-1/events/srv_streak_break_${day(0)}`)).toBe(false);
  });

  it('breaks the streak and burns nothing when the gap exceeds the freeze stash', async () => {
    const day = (offsetDays) => localDayKey(0, Date.now() - offsetDays * 86400000);
    for (const badge of ['first_word', 'first_voice', 'streak_3', 'streak_7', 'goal_first', 'goal_7']) {
      mocks.docs.set(`users/user-1/badges/${badge}`, { badgeId: badge });
    }
    mocks.docs.set('users/user-1/progress/summary', {
      accountProgressVersion: 1,
      xp: 100,
      streak: 7,
      dailyXp: 10,
      lastActiveDay: day(4),
      streakFreezesAvailable: 1,
      streakFreezesUsed: 2,
    });

    const out = await awardProgressEvent({
      uid: 'user-1',
      event: 'chat_turn',
      language: 'en',
      eventId: 'freeze-break-1',
    });

    expect(out.summary.streak).toBe(1);
    expect(out.summary.streakFreezeBurned).toBe(0);
    expect(out.xpDelta).toBe(30);
    expect(mocks.docs.get('users/user-1/progress/summary')).toMatchObject({
      streakFreezesAvailable: 1,
      streakFreezesUsed: 2,
    });
    expect(mocks.docs.get(`users/user-1/events/srv_streak_break_${day(0)}`)).toMatchObject({
      type: 'streak_break_detected',
      meta: { streak: '7' },
    });
  });

  it('awards the comeback bonus on the first XP-bearing event after a week away', async () => {
    const day = (offsetDays) => localDayKey(0, Date.now() - offsetDays * 86400000);
    for (const badge of ['first_word', 'first_voice', 'streak_3', 'streak_7', 'goal_first', 'goal_7']) {
      mocks.docs.set(`users/user-1/badges/${badge}`, { badgeId: badge });
    }
    mocks.docs.set('users/user-1/progress/summary', {
      accountProgressVersion: 1,
      xp: 100,
      streak: 12,
      dailyXp: 10,
      lastActiveDay: day(9),
      streakFreezesAvailable: 2,
      streakFreezesUsed: 0,
    });

    const out = await awardProgressEvent({
      uid: 'user-1',
      event: 'chat_turn',
      language: 'en',
      eventId: 'comeback-1',
    });

    expect(out.summary.welcomeBack).toBe(true);
    // chat_turn 5 + streak_day 25 + welcome_back 40.
    expect(out.xpDelta).toBe(70);
  });

  it('records game XP and the reachable arcade debut badge without forced skill progress', async () => {
    const out = await awardProgressEvent({
      uid: 'user-1',
      event: 'game_completed',
      language: 'en',
      eventId: 'game:en:sound-pop-no-audio',
      payload: {
        mode: 'sound-pop',
        gameMode: 'sound-pop',
        score: 80,
        skill: 'listening',
        skillDelta: 0,
      },
    });

    expect(out.replay).toBe(false);
    const summary = mocks.docs.get('users/user-1/languageTracks/en/progress/summary');
    expect(summary.xp).toBe(50);
    expect(summary.gameCompletions).toBe(1);
    expect(summary.skills || {}).not.toHaveProperty('listening');
    expect(out.awardedBadges).toContainEqual(expect.objectContaining({ id: 'arcade_first', xp: 10 }));
  });

  it('commits summary, dedupe, and curriculum mastery evidence together', async () => {
    const payload = {
      topicId: 'a1-self-family',
      lessonId: 'lesson-1',
      score: 0.8,
      itemCount: 4,
      skill: 'speaking',
      skillScores: { speaking: 0.8 },
      evidenceVersion: 2,
    };
    const attemptPath = 'users/user-1/languageTracks/en/masteryAttempts/attempt-1';
    const attemptRef = { path: attemptPath };
    mocks.docs.set(attemptPath, {
      uid: 'user-1', language: 'en', topicId: 'a1-self-family', status: 'open', expiresAt: new Date(Date.now() + 60000),
    });
    const first = await awardProgressEvent({
      uid: 'user-1', event: 'mastery_check_completed', language: 'en', eventId: 'mastery:a1:1', payload,
      masteryAttempt: { ref: attemptRef, result: { score: 0.8 } },
    });
    const replay = await awardProgressEvent({
      uid: 'user-1', event: 'mastery_check_completed', language: 'en', eventId: 'mastery:a1:1', payload,
      masteryAttempt: { ref: attemptRef, result: { score: 0.8 } },
    });

    const curriculum = mocks.docs.get('users/user-1/languageTracks/en/curriculumProgress/a1-self-family');
    expect(first.replay).toBe(false);
    expect(replay.replay).toBe(true);
    expect(curriculum.masteryCheck).toMatchObject({
      score: 0.8, itemCount: 4, evidenceVersion: 2, source: 'explicit_checkpoint',
    });
    expect(curriculum.missions.masteryCheck).toBe(1);
    expect(first.summary.xp).toBe(80);
    expect(mocks.docs.get('users/user-1/languageTracks/en/events/mastery:a1:1').summary.xp).toBe(80);
    expect(mocks.docs.get(attemptPath)).toMatchObject({ status: 'submitted', result: { score: 0.8 } });
  });

  it('leaves a failed mastery transaction retryable with no partial writes', async () => {
    const args = {
      uid: 'user-1',
      event: 'mastery_check_completed',
      language: 'en',
      eventId: 'mastery:a1:retry',
      payload: {
        topicId: 'a1-self-family', score: 75, itemCount: 3,
        skill: 'speaking', skillScores: { speaking: 75 }, evidenceVersion: 2,
      },
    };
    const attemptPath = 'users/user-1/languageTracks/en/masteryAttempts/retry';
    mocks.docs.set(attemptPath, {
      uid: 'user-1', language: 'en', topicId: 'a1-self-family', status: 'open', expiresAt: new Date(Date.now() + 60000),
    });
    args.masteryAttempt = { ref: { path: attemptPath }, result: { score: 0.75 } };
    mocks.failTransactionOnce = true;
    await expect(awardProgressEvent(args)).rejects.toThrow('transaction_failed');
    expect(mocks.docs.has('users/user-1/languageTracks/en/events/mastery:a1:retry')).toBe(false);
    expect(mocks.docs.has('users/user-1/languageTracks/en/progress/summary')).toBe(false);
    expect(mocks.docs.has('users/user-1/languageTracks/en/curriculumProgress/a1-self-family')).toBe(false);
    expect(mocks.docs.get(attemptPath).status).toBe('open');

    const retry = await awardProgressEvent(args);
    expect(retry.replay).toBe(false);
    expect(mocks.docs.has('users/user-1/languageTracks/en/events/mastery:a1:retry')).toBe(true);
  });

  it('atomically persists and globally dedupes a CEFR level checkpoint without topic mission credit', async () => {
    const topicIds = [
      'a1-self-family',
      'a1-routines',
      'a1-shopping-food',
      'a1-travel-basics',
      'a1-city-home',
      'a1-simple-plans',
    ];
    const attemptPath = 'users/user-1/languageTracks/en/masteryAttempts/band-attempt';
    const checkpointPath = 'users/user-1/languageTracks/en/levelCheckpoints/A1';
    mocks.docs.set(attemptPath, {
      uid: 'user-1',
      language: 'en',
      scope: 'level',
      level: 'A1',
      topicId: null,
      topicIds,
      status: 'open',
      expiresAt: new Date(Date.now() + 60000),
    });
    const result = {
      attemptId: 'band-attempt',
      scope: 'level',
      level: 'A1',
      topicIds,
      itemCount: 6,
      score: 0.84,
      passed: true,
      evidenceVersion: 1,
      skillScores: { listening: 0.9, speaking: 0.78 },
      weakSkill: 'speaking',
    };
    const args = {
      uid: 'user-1',
      event: 'level_checkpoint_completed',
      language: 'en',
      eventId: 'level-checkpoint:en:band-attempt',
      payload: {
        scope: 'level',
        level: 'A1',
        topicIds,
        itemCount: 6,
        score: 0.84,
        passed: true,
        skill: 'speaking',
      },
      levelCheckpoint: {
        ref: { path: checkpointPath },
        attemptRef: { path: attemptPath },
        result,
        attemptResult: { ...result, feedbackCode: 'mastery.feedback.secure', repair: null },
      },
    };

    const first = await awardProgressEvent(args);
    const replay = await awardProgressEvent(args);

    expect(first.replay).toBe(false);
    expect(first.summary.xp).toBe(80);
    expect(replay).toMatchObject({ replay: true, xpDelta: 0, originalXpDelta: 80 });
    expect(mocks.docs.get(checkpointPath)).toMatchObject({
      scope: 'level',
      language: 'en',
      level: 'A1',
      topicIds,
      itemCount: 6,
      score: 0.84,
      passed: true,
      evidenceVersion: 1,
      completedAtMs: expect.any(Number),
    });
    expect(mocks.docs.get(attemptPath)).toMatchObject({
      status: 'submitted',
      result: {
        scope: 'level',
        level: 'A1',
        passed: true,
        feedbackCode: 'mastery.feedback.secure',
      },
    });
    expect([...mocks.docs.keys()].some((path) =>
      path.includes('/curriculumProgress/'))).toBe(false);
  });
});
