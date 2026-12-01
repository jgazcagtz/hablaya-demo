// Shared progress-event writer used by /api/progress and game completion APIs.

import { FieldValue } from 'firebase-admin/firestore';
import { db } from './firebase-admin.js';
import { newlyEligible } from './badges.js';
import { bumpWeeklyXpInTransaction, recordLeagueExternalRefs, weekKeyFor } from './leagues.js';
import { clampTzOffset, dayKeyDaysBetween, localDayKey, localYesterdayKey } from './timezone.js';
import { maybeSuggestPromotion } from './recalibrate.js';
import { logWarn } from './logger.js';
import { recordServerAnalyticsEvent } from './server-analytics.js';
import { trackCollectionPath, trackSubdocPath } from './languageTracks.js';
import { curriculumContextFromPayload, progressPatchForEvent } from './curriculumProgress.js';
import { topicById } from './curriculum.js';
import {
  accountDailyXpPath,
  accountEventPath,
  accountProgressFields,
  accountProgressPath,
  overlayAccountProgress,
  seedAccountProgress,
} from './account-progress.js';

export const XP_FOR = {
  message_sent: 5,
  chat_turn: 5,
  voice_turn: 10,
  word_learned: 10,
  vocab_review: 2,
  practice_completed: 20,
  game_completed: 15,
  lesson_completed: 50,
  mastery_check_completed: 30,
  level_checkpoint_completed: 30,
  can_do_reflection: 0,
  session_started: 0,
  session_ended: 20,
  badge_awarded: 0,
  streak_day: 25,
  // Awarded once on the first XP-bearing event after a >7d gap: coming back
  // is the single hardest retention moment and deserves more than streak math
  // that treats a 8-day lapse like a 2-day one.
  welcome_back: 40,
};

export function xpForProgressEvent(event, payload = {}) {
  if (event === 'game_completed' && Number.isFinite(Number(payload?.accuracy))) {
    if (payload?.beta === true || payload?.rewardsEnabled === false) return 0;
    const accuracy = Math.max(0, Math.min(100, Math.round(Number(payload.accuracy))));
    if (accuracy >= 100) return 15;
    if (accuracy >= 80) return 12;
    if (accuracy >= 60) return 9;
    if (accuracy >= 40) return 5;
    if (accuracy > 0) return 3;
    return 0;
  }
  // Scenario missions report firstTryAccuracy (0-100). A flat 20 XP reward
  // regardless of accuracy made the mission path the most forgiving XP route
  // in the arcade; scale it like game XP instead. Events without the field
  // (cafe, drills, story, practice runs) keep the flat practice_completed XP.
  if (event === 'practice_completed' && Number.isFinite(Number(payload?.firstTryAccuracy))) {
    if (payload?.beta === true || payload?.rewardsEnabled === false) return 0;
    const accuracy = Math.max(0, Math.min(100, Math.round(Number(payload.firstTryAccuracy))));
    if (accuracy >= 100) return 20;
    if (accuracy >= 80) return 16;
    if (accuracy >= 60) return 12;
    if (accuracy >= 40) return 8;
    return 5;
  }
  return XP_FOR[event] || 0;
}

export function isValidProgressEvent(event) {
  return Boolean(event && Object.prototype.hasOwnProperty.call(XP_FOR, event));
}

export function levelFromXP(xp) {
  return Math.min(100, Math.floor(Math.sqrt(Math.max(0, xp || 0) / 50)) + 1);
}

export function levelTitle(level) {
  if (level >= 90) return 'Native-like Master';
  if (level >= 70) return 'Fluent Speaker';
  if (level >= 50) return 'Confident Communicator';
  if (level >= 30) return 'Conversationalist';
  if (level >= 15) return 'Beginner Speaker';
  if (level >= 5) return 'New Voice';
  return 'Just Starting';
}

export async function resolveTzOffset(uid, fromBody) {
  // Once a timezone is persisted it is the sole authority for day math.
  // Trusting a client-supplied offset let tz rotation mint streak_day bonus
  // XP and reset dailyXp rollover on every request (the only real XP-minting
  // path found in the games audit), so late client values are ignored.
  try {
    const snap = await db().doc(`users/${uid}`).get();
    if (snap.exists) {
      const persisted = snap.data()?.tzOffsetMinutes;
      if (persisted !== undefined && persisted !== null) {
        return clampTzOffset(persisted, 0);
      }
    }
  } catch {}
  if (fromBody !== undefined) {
    const clamped = clampTzOffset(fromBody, undefined);
    if (clamped !== undefined) {
      db().doc(`users/${uid}`).set({ tzOffsetMinutes: clamped }, { merge: true }).catch(() => {});
      return clamped;
    }
  }
  return 0;
}

function gameCounterPatch(cur, payload = {}) {
  if (!payload || typeof payload !== 'object') return {};
  const source = String(payload.source || '').toLowerCase();
  const mode = String(payload.mode || payload.kind || '').toLowerCase();
  const isGame = mode.startsWith('game_') || Boolean(payload.gameMode || payload.score !== undefined);
  if (!isGame && source !== 'chat' && source !== 'voice') return {};
  return {
    gamePerfectRounds: (cur.gamePerfectRounds || 0) + (payload.perfect ? 1 : 0),
    gameDailyMissionsMet: (cur.gameDailyMissionsMet || 0) + (payload.missionCompleted ? 1 : 0),
    chatGameCompletions: (cur.chatGameCompletions || 0) + (source === 'chat' || mode.includes('chat-quest') ? 1 : 0),
    voiceGameCompletions: (cur.voiceGameCompletions || 0) + (source === 'voice' || mode.includes('echo-rush') ? 1 : 0),
  };
}

const SKILL_KEYS = new Set(['speaking', 'listening', 'reading', 'writing', 'grammar', 'vocab', 'pronunciation']);

function skillKeyForEvent(event, payload = {}) {
  const explicit = String(payload?.skill || '').toLowerCase();
  if (SKILL_KEYS.has(explicit)) return explicit;
  if (event === 'voice_turn') return 'speaking';
  if (event === 'chat_turn') return 'writing';
  if (event === 'word_learned' || event === 'vocab_review') return 'vocab';
  if (event === 'lesson_completed') return 'grammar';
  if (event === 'mastery_check_completed') return String(payload?.skill || 'speaking').toLowerCase();
  if (event === 'level_checkpoint_completed') return String(payload?.skill || 'speaking').toLowerCase();
  if (event === 'practice_completed') return 'speaking';
  if (event === 'game_completed') {
    const mode = String(payload?.mode || payload?.kind || '').toLowerCase();
    if (mode.includes('sound-pop') || mode.includes('sound-check') || mode.includes('listening') || mode.includes('beat-builder')) return 'listening';
    if (mode.includes('image-quest') || mode.includes('memory') || mode.includes('sprint')) return 'vocab';
    if (mode.includes('grammar') || mode.includes('cloze') || mode.includes('sentence')) return 'grammar';
    if (mode.includes('chat-quest') || mode.includes('roleplay')) return 'reading';
    if (mode.includes('echo-rush')) return 'listening';
    if (mode.includes('word') || mode.includes('vocab')) return 'vocab';
    return 'reading';
  }
  return null;
}

function skillPatch(cur, event, payload = {}) {
  const key = skillKeyForEvent(event, payload);
  if (!key) return cur.skills || {};
  const prev = cur.skills && typeof cur.skills === 'object' ? cur.skills : {};
  if (Number(payload?.skillDelta) === 0) return prev;
  const amount = Math.max(1, Math.min(10, Number(payload?.skillDelta) || 1));
  return {
    ...prev,
    [key]: Math.min(100, (Number(prev[key]) || 0) + amount),
  };
}

function safeEventId(eventId) {
  const raw = String(eventId || '').trim();
  if (!raw) return '';
  return raw.replace(/[^a-zA-Z0-9._:-]/g, '_').slice(0, 160);
}

export async function awardProgressEvent({
  uid,
  event,
  payload = {},
  language = 'en',
  tzOffsetMinutes = 0,
  displayName = '',
  eventId = '',
  masteryAttempt = null,
  levelCheckpoint = null,
} = {}) {
  if (!uid || !isValidProgressEvent(event)) {
    const err = new Error('invalid_event');
    err.status = 400;
    throw err;
  }

  const today = localDayKey(tzOffsetMinutes);
  const yesterday = localYesterdayKey(tzOffsetMinutes);
  const ref = db().doc(trackSubdocPath(uid, language, 'progress', 'summary'));
  const accountRef = db().doc(accountProgressPath(uid));
  const normalizedEventId = safeEventId(eventId);
  const eventRef = normalizedEventId
    ? db().doc(trackSubdocPath(uid, language, 'events', normalizedEventId))
    : null;
  const accountEventRef = normalizedEventId
    ? db().doc(accountEventPath(uid, normalizedEventId))
    : null;
  const curriculumContext = curriculumContextFromPayload(payload, { fallbackLevel: payload?.level });
  const curriculumTopic = curriculumContext?.topicId ? topicById(curriculumContext.topicId) : null;
  if (event === 'mastery_check_completed' && !curriculumTopic) {
    const err = new Error('invalid_mastery_check_evidence');
    err.status = 400;
    throw err;
  }
  const curriculumRef = curriculumTopic
    ? db().doc(trackSubdocPath(uid, language, 'curriculumProgress', curriculumTopic.topicId))
    : null;
  const curriculumNow = Date.now();
  const masteryAttemptRef = masteryAttempt?.ref || null;
  const levelCheckpointRef = levelCheckpoint?.ref || null;
  const levelCheckpointAttemptRef = levelCheckpoint?.attemptRef || null;
  if (event === 'mastery_check_completed' && !masteryAttemptRef) {
    const err = new Error('mastery_submission_required');
    err.status = 409;
    throw err;
  }
  if (event === 'level_checkpoint_completed' && (!levelCheckpointRef || !levelCheckpointAttemptRef)) {
    const err = new Error('level_checkpoint_submission_required');
    err.status = 409;
    throw err;
  }

  const txnResult = await db().runTransaction(async (tx) => {
    const accountEventSnap = accountEventRef ? await tx.get(accountEventRef) : null;
    if (accountEventSnap?.exists) {
      const stored = accountEventSnap.data() || {};
      if (stored.event && stored.event !== event) {
        const err = new Error('idempotency_key_conflict');
        err.status = 409;
        throw err;
      }
      return {
        replay: true,
        summary: overlayAccountProgress(
          stored.summary || {},
          stored.accountSummary || stored.summary || {},
        ),
        xpDelta: 0,
        originalXpDelta: Math.max(0, Number(stored.xpDelta || 0)),
        originalLanguage: stored.language || '',
      };
    }

    const eventSnap = eventRef ? await tx.get(eventRef) : null;
    const s = await tx.get(ref);
    const accountSnap = await tx.get(accountRef);
    const cur = s.exists ? s.data() : {
      wordsLearned: 0,
      hoursThisWeek: 0,
      hoursTotal: 0,
      sessions: 0,
      chatTurns: 0,
      voiceTurns: 0,
      lessonsCompleted: 0,
      gameCompletions: 0,
      gamePerfectRounds: 0,
      gameDailyMissionsMet: 0,
      chatGameCompletions: 0,
      voiceGameCompletions: 0,
      skills: {},
    };
    const accountCur = seedAccountProgress(
      accountSnap.exists ? (accountSnap.data() || {}) : {},
      cur,
      { language },
    );

    // A language-scoped marker can predate the account authority. Treat it as
    // an already-awarded event and atomically backfill the global marker so a
    // retry from another language can never award it again.
    if (eventSnap?.exists) {
      const stored = eventSnap.data() || {};
      if (stored.event && stored.event !== event) {
        const err = new Error('idempotency_key_conflict');
        err.status = 409;
        throw err;
      }
      const replaySummary = overlayAccountProgress(stored.summary || cur, accountCur);
      tx.set(accountRef, {
        ...accountProgressFields(accountCur),
        migratedAt: FieldValue.serverTimestamp(),
        updatedAt: FieldValue.serverTimestamp(),
      }, { merge: true });
      if (accountEventRef) {
        tx.set(accountEventRef, {
          ...stored,
          eventId: normalizedEventId,
          event,
          language: stored.language || language,
          scope: 'account',
          xpDelta: Math.max(0, Number(stored.xpDelta || 0)),
          accountSummary: accountProgressFields(accountCur),
          summary: replaySummary,
          migratedFromTrackMarker: true,
          createdAt: stored.createdAt || FieldValue.serverTimestamp(),
        }, { merge: true });
      }
      return {
        replay: true,
        summary: replaySummary,
        xpDelta: 0,
        originalXpDelta: Math.max(0, Number(stored.xpDelta || 0)),
        originalLanguage: stored.language || language,
      };
    }

    const curriculumSnap = curriculumRef ? await tx.get(curriculumRef) : null;
    const submissionAttemptRef = masteryAttemptRef || levelCheckpointAttemptRef;
    const masteryAttemptSnap = submissionAttemptRef ? await tx.get(submissionAttemptRef) : null;
    const levelCheckpointSnap = levelCheckpointRef ? await tx.get(levelCheckpointRef) : null;
    const accountBadgesSnap = await tx.get(db().collection(`users/${uid}/badges`));
    const trackBadgesSnap = await tx.get(db().collection(trackCollectionPath(uid, language, 'badges')));
    if (submissionAttemptRef) {
      const attempt = masteryAttemptSnap?.exists ? (masteryAttemptSnap.data() || {}) : null;
      const expiresAtMs = attempt?.expiresAt?.toMillis?.()
        ?? attempt?.expiresAt?.getTime?.()
        ?? Number(attempt?.expiresAt || 0);
      const isLevelCheckpoint = event === 'level_checkpoint_completed';
      const expectedLevel = String(payload?.level || '');
      const attemptTopics = Array.isArray(attempt?.topicIds) ? attempt.topicIds : [];
      const payloadTopics = Array.isArray(payload?.topicIds) ? payload.topicIds : [];
      if (!attempt
        || attempt.uid !== uid
        || attempt.language !== language
        || (!isLevelCheckpoint && attempt.topicId !== curriculumTopic?.topicId)
        || (isLevelCheckpoint && (
          attempt.scope !== 'level'
          || attempt.level !== expectedLevel
          || attemptTopics.length !== 6
          || Number(payload?.itemCount || 0) !== attemptTopics.length
          || payloadTopics.length !== attemptTopics.length
          || attemptTopics.some((topicId) => !payloadTopics.includes(topicId))
        ))) {
        const err = new Error('invalid_mastery_attempt');
        err.status = 400;
        throw err;
      }
      if (isLevelCheckpoint && levelCheckpointSnap?.exists
        && levelCheckpointSnap.data()?.passed === true) {
        const err = new Error('level_checkpoint_already_passed');
        err.status = 409;
        throw err;
      }
      if (attempt.status === 'submitted') {
        const err = new Error('mastery_attempt_already_submitted');
        err.status = 409;
        throw err;
      }
      if (attempt.status !== 'open' || !Number.isFinite(expiresAtMs) || expiresAtMs <= Date.now()) {
        const err = new Error('mastery_attempt_expired');
        err.status = 410;
        throw err;
      }
    }
    const isNewDay = accountCur.lastActiveDay !== today;
    const isYesterday = accountCur.lastActiveDay === yesterday;
    const rewardsSuppressed = event === 'game_completed'
      && (payload?.beta === true || payload?.rewardsEnabled === false);
    // Streak-freeze contract: freezes bridge missed days automatically. The
    // UI promises "your streak is safe for a day" — the writer must honor it
    // without waiting for a manual burn. A freeze is only spent when it can
    // save the whole gap; a partial save is a break and burns nothing.
    const gapDays = isNewDay ? Math.max(0, dayKeyDaysBetween(accountCur.lastActiveDay, today)) : 0;
    const missedDays = Math.max(0, gapDays - 1);
    const freezesAvailable = Math.max(0, Number(accountCur.streakFreezesAvailable ?? 2));
    const freezeBurned = isNewDay && missedDays >= 1 && freezesAvailable >= missedDays ? missedDays : 0;
    const streakBroken = isNewDay && missedDays >= 1 && freezeBurned === 0 && (accountCur.streak || 0) > 0;
    const streakDayBonus = isNewDay && !rewardsSuppressed ? XP_FOR.streak_day : 0;
    const streak = isNewDay
      ? (isYesterday || freezeBurned > 0 ? (accountCur.streak || 0) + 1 : 1)
      : (accountCur.streak || 0);
    const baseXp = xpForProgressEvent(event, payload);
    const welcomeBackBonus = isNewDay && gapDays > 7 && baseXp > 0 && !rewardsSuppressed
      ? XP_FOR.welcome_back
      : 0;
    const xpDelta = baseXp + streakDayBonus + welcomeBackBonus;
    const observedPromptId = typeof payload?.promptId === 'string' ? payload.promptId.slice(0, 80) : '';
    const priorPromptIds = Array.isArray(cur.recentPromptIds) ? cur.recentPromptIds : [];
    const recentPromptIds = observedPromptId
      ? [...priorPromptIds.filter((id) => id !== observedPromptId), observedPromptId].slice(-6)
      : priorPromptIds.slice(-6);
    let dailyXp = isNewDay ? xpDelta : (accountCur.dailyXp || 0) + xpDelta;
    let newXp = (accountCur.xp || 0) + xpDelta;
    const goal = accountCur.dailyGoalXp || 50;
    const goalWasMet = (accountCur.dailyXp || 0) >= goal;
    const goalJustMet = !goalWasMet && dailyXp >= goal && !isNewDay;
    const goalAlsoMetOnRollover = isNewDay && dailyXp >= goal;
    const dailyGoalsMet = (accountCur.dailyGoalsMet || 0) + ((goalJustMet || goalAlsoMetOnRollover) ? 1 : 0);

    const nextAccount = {
      ...accountCur,
      streak,
      xp: newXp,
      dailyXp,
      dailyGoalXp: goal,
      dailyGoalsMet,
      lastEvent: event,
      lastActiveDay: today,
    };
    if (freezeBurned > 0) {
      nextAccount.streakFreezesAvailable = freezesAvailable - freezeBurned;
      nextAccount.streakFreezesUsed = (accountCur.streakFreezesUsed || 0) + freezeBurned;
      nextAccount.lastStreakFreezeAt = FieldValue.serverTimestamp();
    }

    const next = {
      ...cur,
      ...gameCounterPatch(cur, payload),
      ...accountProgressFields(nextAccount),
      wordsLearned: (cur.wordsLearned || 0) + (event === 'word_learned' ? 1 : 0),
      // A completed session is a learning outcome; opening a microphone is
      // only a connection attempt and must not inflate progress.
      sessions: (cur.sessions || 0) + (event === 'session_ended' ? 1 : 0),
      chatTurns: (cur.chatTurns || 0) + (event === 'chat_turn' ? 1 : 0),
      voiceTurns: (cur.voiceTurns || 0) + (event === 'voice_turn' ? 1 : 0),
      gameCompletions: (cur.gameCompletions || 0) + (event === 'game_completed' ? 1 : 0),
      lessonsCompleted: (cur.lessonsCompleted || 0) + (event === 'lesson_completed' ? 1 : 0),
      dailyGoalsMet,
      skills: skillPatch(cur, event, payload),
      hoursThisWeek: (cur.hoursThisWeek || 0) + (payload.minutes ? payload.minutes / 60 : 0),
      hoursTotal: (cur.hoursTotal || 0) + (payload.minutes ? payload.minutes / 60 : 0),
      lastEvent: event,
      lastPromptId: observedPromptId || cur.lastPromptId || '',
      recentPromptIds,
      updatedAt: FieldValue.serverTimestamp(),
    };

    const earnedBadgeIds = [...new Set([
      ...(accountBadgesSnap?.docs || []).map((doc) => doc.id),
      ...(trackBadgesSnap?.docs || []).map((doc) => doc.id),
    ])];
    const newBadges = newlyEligible({ ...next, level: levelFromXP(next.xp), earnedBadgeIds });
    const badgeXp = newBadges.reduce((sum, badge) => sum + Math.max(0, Number(badge.xp) || 0), 0);
    const totalXpDelta = xpDelta + badgeXp;
    if (badgeXp > 0) {
      newXp += badgeXp;
      dailyXp += badgeXp;
      nextAccount.xp = newXp;
      nextAccount.dailyXp = dailyXp;
      next.xp = newXp;
      next.dailyXp = dailyXp;
    }
    const goalAlreadyCountedToday = !isNewDay && (accountCur.dailyXp || 0) >= goal;
    nextAccount.dailyGoalsMet = (accountCur.dailyGoalsMet || 0) + (!goalAlreadyCountedToday && dailyXp >= goal ? 1 : 0);
    next.dailyGoalsMet = nextAccount.dailyGoalsMet;
    const accountLevel = levelFromXP(nextAccount.xp);
    const accountLevelTitle = levelTitle(accountLevel);
    next.level = accountLevel;
    next.accountLevel = accountLevel;
    next.levelTitle = accountLevelTitle;

    const league = totalXpDelta > 0
      ? await bumpWeeklyXpInTransaction(tx, uid, totalXpDelta, null, displayName, tzOffsetMinutes)
      : null;

    if (event === 'word_learned' && payload.word) {
      tx.set(db().doc(trackSubdocPath(uid, language, 'wordsLearned', encodeURIComponent(payload.word.toLowerCase()))), {
        word: payload.word,
        lemma: payload.lemma || payload.word,
        language: payload.language || '',
        firstSeenAt: FieldValue.serverTimestamp(),
        srsLevel: 0,
      }, { merge: true });
    }

    tx.set(db().doc(trackSubdocPath(uid, language, 'dailyXp', today)), {
      xp: dailyXp,
      updatedAt: FieldValue.serverTimestamp(),
    }, { merge: true });
    tx.set(db().doc(accountDailyXpPath(uid, today)), {
      xp: dailyXp,
      updatedAt: FieldValue.serverTimestamp(),
    }, { merge: true });

    tx.set(accountRef, {
      ...accountProgressFields(nextAccount),
      ...(Number(accountSnap.data()?.accountProgressVersion) >= 1
        ? {}
        : { migratedAt: FieldValue.serverTimestamp() }),
      level: accountLevel,
      accountLevel,
      levelTitle: accountLevelTitle,
      updatedAt: FieldValue.serverTimestamp(),
    }, { merge: true });
    tx.set(ref, next, { merge: true });

    const accountBadgeIds = new Set((accountBadgesSnap?.docs || []).map((doc) => doc.id));
    for (const legacyBadge of trackBadgesSnap?.docs || []) {
      if (accountBadgeIds.has(legacyBadge.id)) continue;
      tx.set(db().doc(`users/${uid}/badges/${legacyBadge.id}`), {
        ...(legacyBadge.data?.() || {}),
        badgeId: legacyBadge.id,
        migratedFromLanguage: language,
        migratedAt: FieldValue.serverTimestamp(),
      }, { merge: true });
    }
    for (const badge of newBadges) {
      const badgeRecord = {
        badgeId: badge.id,
        name: badge.name,
        icon: badge.icon,
        xpAwarded: badge.xp || 0,
        awardedAt: FieldValue.serverTimestamp(),
      };
      tx.set(db().doc(`users/${uid}/badges/${badge.id}`), badgeRecord, { merge: true });
      tx.set(db().doc(trackSubdocPath(uid, language, 'badges', badge.id)), badgeRecord, { merge: true });
    }
    if (curriculumRef) {
      const currentCurriculum = curriculumSnap?.exists ? (curriculumSnap.data() || {}) : {};
      const nextCurriculum = progressPatchForEvent(currentCurriculum, {
        event,
        payload: { ...payload, ...curriculumContext },
        topic: curriculumTopic,
        now: curriculumNow,
      });
      tx.set(curriculumRef, {
        ...nextCurriculum,
        updatedAt: FieldValue.serverTimestamp(),
      }, { merge: true });
    }
    if (accountEventRef) {
      const eventSummary = {
        xp: next.xp,
        streak: next.streak,
        dailyXp: next.dailyXp,
        dailyGoalXp: next.dailyGoalXp,
        chatTurns: next.chatTurns || 0,
        voiceTurns: next.voiceTurns || 0,
        lessonsCompleted: next.lessonsCompleted || 0,
        gameCompletions: next.gameCompletions || 0,
        dailyGoalsMet: next.dailyGoalsMet || 0,
        skills: next.skills || {},
        lastPromptId: next.lastPromptId || '',
        recentPromptIds: next.recentPromptIds || [],
      };
      const eventRecord = {
        eventId: normalizedEventId,
        event,
        language,
        scope: 'account',
        xpDelta: totalXpDelta,
        source: typeof payload?.source === 'string' ? payload.source.slice(0, 24) : '',
        mode: typeof payload?.mode === 'string' ? payload.mode.slice(0, 40) : '',
        promptId: typeof payload?.promptId === 'string' ? payload.promptId.slice(0, 80) : '',
        voiceMode: typeof payload?.voiceMode === 'string' ? payload.voiceMode.slice(0, 40) : '',
        voiceSessionId: typeof payload?.voiceSessionId === 'string' ? payload.voiceSessionId.slice(0, 120) : '',
        practiceRunId: typeof (payload?.practiceRunId || payload?.practiceContext?.practiceRunId) === 'string'
          ? String(payload.practiceRunId || payload.practiceContext.practiceRunId).slice(0, 120)
          : '',
        practiceStatus: typeof payload?.practiceContext?.practiceStatus === 'string'
          ? payload.practiceContext.practiceStatus.slice(0, 24)
          : '',
        practiceContext: payload?.practiceContext && typeof payload.practiceContext === 'object'
          ? payload.practiceContext
          : null,
        curriculum: payload?.curriculum || (payload?.topicId ? {
          topicId: payload.topicId,
          lessonId: payload.lessonId || null,
          skillTargets: payload.skillTargets || [],
          vocabDomains: payload.vocabDomains || [],
        } : null),
        accountSummary: {
          ...accountProgressFields(nextAccount),
          level: accountLevel,
          accountLevel,
          levelTitle: accountLevelTitle,
        },
        summary: eventSummary,
        createdAt: FieldValue.serverTimestamp(),
      };
      tx.set(accountEventRef, eventRecord);
      // Keep the track marker during the compatibility window. The root marker
      // above is the replay authority across every language.
      tx.set(eventRef, { ...eventRecord, scope: 'language_track_mirror' });
    }
    if (levelCheckpointRef) {
      tx.set(levelCheckpointRef, {
        ...(levelCheckpoint.result || {}),
        level: String(payload?.level || ''),
        language,
        scope: 'level',
        attemptId: String(levelCheckpoint.result?.attemptId || ''),
        evidenceVersion: Math.max(1, Number(levelCheckpoint.result?.evidenceVersion) || 1),
        completedAtMs: curriculumNow,
        completedAt: FieldValue.serverTimestamp(),
        updatedAt: FieldValue.serverTimestamp(),
      }, { merge: true });
    }
    if (submissionAttemptRef) {
      tx.set(submissionAttemptRef, {
        status: 'submitted',
        submittedAt: FieldValue.serverTimestamp(),
        result: masteryAttempt?.result
          || levelCheckpoint?.attemptResult
          || levelCheckpoint?.result
          || null,
      }, { merge: true });
    }
    return {
      replay: false,
      summary: next,
      xpDelta: totalXpDelta,
      awardedBadges: newBadges,
      league,
      // Observed-once signals for post-commit telemetry and the client recap.
      freezeBurned,
      streakBroken,
      brokenStreak: streakBroken ? (accountCur.streak || 0) : 0,
      welcomeBack: welcomeBackBonus > 0,
      dayKey: today,
    };
  });

  if (txnResult.replay) {
    const replaySummary = txnResult.summary || {};
    const finalLevel = levelFromXP(replaySummary.xp);
    return {
      replay: true,
      summary: {
        ...replaySummary,
        lifetimeXp: replaySummary.xp || 0,
        level: finalLevel,
        accountLevel: finalLevel,
        levelTitle: levelTitle(finalLevel),
      },
      awardedBadges: [],
      xpDelta: 0,
      originalXpDelta: txnResult.originalXpDelta || 0,
      originalLanguage: txnResult.originalLanguage || '',
    };
  }

  const result = txnResult.summary;
  if (txnResult.league) {
    recordLeagueExternalRefs(uid, weekKeyFor(new Date(), tzOffsetMinutes), txnResult.league).catch((e) =>
      logWarn('progress', 'league_external_ref_failed', { err: e?.message }));
  }

  // Server-observed retention moments. Same stream as /api/track so
  // funnel queries need no special-casing; deterministic per-day IDs make
  // any caller retry a no-op.
  if (txnResult.freezeBurned > 0) {
    recordServerAnalyticsEvent(uid, 'streak_freeze_auto_burned', {
      count: txnResult.freezeBurned,
      streak: result.streak || 0,
    }, `srv_streak_freeze_${txnResult.dayKey}`).catch(() => {});
  }
  if (txnResult.streakBroken) {
    recordServerAnalyticsEvent(uid, 'streak_break_detected', {
      streak: txnResult.brokenStreak,
      weekday: ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'][
        new Date(`${txnResult.dayKey}T00:00:00Z`).getUTCDay()
      ] || '',
    }, `srv_streak_break_${txnResult.dayKey}`).catch(() => {});
  }

  maybeSuggestPromotion(uid, { language }).catch((e) =>
    logWarn('progress', 'recalibrate_failed', { err: e?.message }));

  const finalLevel = levelFromXP(result.xp);

  return {
    replay: false,
    summary: {
      ...result,
      lifetimeXp: result.xp || 0,
      level: finalLevel,
      accountLevel: finalLevel,
      levelTitle: levelTitle(finalLevel),
      // Recap hooks for the client's session summary card.
      streakFreezeBurned: txnResult.freezeBurned || 0,
      welcomeBack: txnResult.welcomeBack === true,
    },
    awardedBadges: txnResult.awardedBadges || [],
    xpDelta: txnResult.xpDelta || 0,
  };
}
