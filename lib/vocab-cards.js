import { FieldValue } from 'firebase-admin/firestore';
import { db } from './firebase-admin.js';
import { logWarn } from './logger.js';
import { trackSubdocPath } from './languageTracks.js';
import { friendlyLevelKey, friendlyLevelName, normalizeLevel } from './levels.js';
import { awardProgressEvent } from './progress-events.js';

export function vocabKey(language, lemma) {
  const lang = (language || 'en').toLowerCase().replace(/[^a-z0-9-]/g, '').slice(0, 8) || 'en';
  const normalized = String(lemma || '').toLowerCase().replace(/\s+/g, ' ').trim().slice(0, 160);
  const readable = normalized
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9-]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 48);
  const encoded = Buffer.from(normalized || 'word', 'utf8').toString('base64url').slice(0, 64);
  return `${lang}_${readable || 'u'}_${encoded}`;
}

function cleanString(value, max = 500) {
  return String(value || '').replace(/\s+/g, ' ').trim().slice(0, max);
}

function cleanRole(value) {
  const role = String(value || '').toLowerCase();
  if (role === 'learner' || role === 'tutor' || role === 'mixed') return role;
  return 'learner';
}

function cleanSource(value) {
  const source = String(value || '').toLowerCase();
  if (source === 'voice' || source === 'chat' || source === 'manual' || source === 'lab' || source === 'backfill') return source;
  return 'chat';
}

async function reconcileWordProgress({
  ref,
  uid,
  key,
  cleanLanguage,
  patch,
  cleanLemma,
  level,
  friendlyGroup,
  tzOffsetMinutes,
  displayName,
}) {
  try {
    await awardProgressEvent({
      uid,
      event: 'word_learned',
      language: cleanLanguage,
      tzOffsetMinutes,
      displayName,
      eventId: `word:${cleanLanguage}:${key}`,
      payload: {
        word: patch.word,
        lemma: cleanLemma,
        language: cleanLanguage,
        skill: 'vocab',
        source: patch.source,
        sourceRole: patch.sourceRole,
        cefrLevel: level,
        friendlyLevelGroup: friendlyGroup,
      },
    });
    await ref.set({
      wordProgressAwarded: true,
      wordProgressAwardedAt: FieldValue.serverTimestamp(),
    }, { merge: true });
    return true;
  } catch (err) {
    logWarn('vocab', 'word_progress_award_failed', {
      uid,
      language: cleanLanguage,
      key,
      err: err?.message || err,
    });
    return false;
  }
}

export async function saveVocabCard({
  uid,
  language = 'en',
  nativeLanguage = '',
  word = '',
  lemma = '',
  nativeTranslation = '',
  partOfSpeech = '',
  exampleSentence = '',
  sourceConversationId = null,
  sourceLessonId = null,
  topicId = null,
  canDoId = null,
  courseRunId = null,
  source = 'chat',
  sourceRole = 'learner',
  sourceText = '',
  cefrLevel,
  tzOffsetMinutes = 0,
  displayName = '',
  awardProgress = true,
} = {}) {
  const cleanLemma = cleanString(lemma || word, 120);
  if (!uid || !cleanLemma) return { ok: false, reason: 'invalid_card' };

  const cleanLanguage = cleanString(language, 8).toLowerCase() || 'en';
  const key = vocabKey(cleanLanguage, cleanLemma);
  const ref = db().doc(trackSubdocPath(uid, cleanLanguage, 'vocab', key));
  const snap = await ref.get();
  const level = normalizeLevel(cefrLevel);
  const friendlyGroup = friendlyLevelKey(level);
  const patch = {
    word: cleanString(word || cleanLemma, 120),
    lemma: cleanLemma,
    language: cleanLanguage,
    nativeLanguage: cleanString(nativeLanguage, 8),
    nativeTranslation: cleanString(nativeTranslation, 240),
    partOfSpeech: cleanString(partOfSpeech, 40),
    exampleSentence: cleanString(exampleSentence, 500),
    sourceConversationId: sourceConversationId || null,
    sourceLessonId: sourceLessonId || null,
    topicId: cleanString(topicId, 120) || null,
    canDoId: cleanString(canDoId, 120) || null,
    courseRunId: cleanString(courseRunId, 160) || null,
    source: cleanSource(source),
    sourceRole: cleanRole(sourceRole),
    sourceTextSnippet: cleanString(sourceText, 260),
    cefrLevel: level,
    friendlyLevelGroup: friendlyGroup,
    friendlyLevelName: friendlyLevelName(level),
    archived: false,
    lastSeenAt: FieldValue.serverTimestamp(),
  };

  if (snap.exists) {
    const existing = snap.data() || {};
    await ref.set({
      ...patch,
      seenCount: FieldValue.increment(1),
    }, { merge: true });
    const awardedProgress = awardProgress && existing.wordProgressAwarded !== true
      ? await reconcileWordProgress({
        ref,
        uid,
        key,
        cleanLanguage,
        patch,
        cleanLemma,
        level,
        friendlyGroup,
        tzOffsetMinutes,
        displayName,
      })
      : false;
    return {
      ok: true,
      key,
      existed: true,
      awardedProgress,
      progressReconciled: existing.wordProgressAwarded !== true && awardedProgress,
    };
  }

  await ref.set({
    ...patch,
    srsLevel: 0,
    ef: 2.5,
    interval: 0,
    reps: 0,
    lapses: 0,
    seenCount: 1,
    nextDueAt: FieldValue.serverTimestamp(),
    firstSeenAt: FieldValue.serverTimestamp(),
    wordProgressAwarded: false,
    wordProgressEventId: `word:${cleanLanguage}:${key}`,
  });

  const awardedProgress = awardProgress
    ? await reconcileWordProgress({
      ref,
      uid,
      key,
      cleanLanguage,
      patch,
      cleanLemma,
      level,
      friendlyGroup,
      tzOffsetMinutes,
      displayName,
    })
    : false;

  return { ok: true, key, existed: false, awardedProgress };
}
