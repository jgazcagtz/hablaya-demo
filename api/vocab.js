// Node runtime — vocabulary CRUD + SRS review.
// Storage: users/{uid}/languageTracks/{language}/vocab/{key}.

import { requireUser, corsHeaders, jsonResponse, handleError } from '../lib/auth-node.js';
import { db } from '../lib/firebase-admin.js';
import { FieldValue, Timestamp } from 'firebase-admin/firestore';
import { nextSchedule } from '../lib/srs.js';
import { ALLOWED_LANGS } from '../lib/languages.js';
import { readBody } from '../lib/http.js';
import { ensureLanguageTrack, trackCollectionPath, trackSubdocPath } from '../lib/languageTracks.js';
import { DEFAULT_LEVEL } from '../lib/levels.js';
import { awardProgressEvent, resolveTzOffset } from '../lib/progress-events.js';
import { saveVocabCard } from '../lib/vocab-cards.js';
import { recordActivitySummary } from '../lib/activity-summary.js';
import { resolveActivityCourseContext } from '../lib/course-context.js';
import { buildActivityCompletionResult } from '../lib/activity-result.js';
import { createHash } from 'node:crypto';
import { requireActivityPersistence } from '../lib/activity-persistence.js';
import {
  createActivityAttempt,
  activityAttemptRef,
  assertOpenActivityAttempt,
} from '../lib/activity-attempts.js';
import { starterRowsForPair, starterSeedWords } from '../lib/starter-packs.js';
import { courseVocabularyCandidates } from '../lib/course-activity-content.js';
import { consumeIPSafe } from '../lib/ratelimit-ip.js';

function cleanContextValue(value, max = 120) {
  return typeof value === 'string'
    ? value.replace(/[^\p{L}\p{N}._:-]/gu, '-').slice(0, max)
    : null;
}

function maskedExampleSentence(item = {}) {
  const target = String(item.lemma || item.word || '').trim();
  const sentence = String(item.exampleSentence || item.sentence || '').trim();
  if (!target) return sentence;
  if (!sentence) return '____';
  const sentenceFolded = sentence.toLocaleLowerCase(item.language || undefined);
  const targetFolded = target.toLocaleLowerCase(item.language || undefined);
  const index = sentenceFolded.indexOf(targetFolded);
  if (index < 0) return `${sentence} ____`;
  return `${sentence.slice(0, index)}____${sentence.slice(index + target.length)}`;
}

function vocabCardDueAtMs(card = {}) {
  const value = card.nextDueAt?.toMillis?.()
    ?? (Number.isFinite(card.nextDueAt) ? card.nextDueAt : card.nextDueAtMs);
  return Number.isFinite(value) ? value : 0;
}

function isActiveVocabCard(card = {}) {
  return card.archived !== true;
}

function isDueVocabCard(card = {}, nowMs = Date.now()) {
  return isActiveVocabCard(card) && vocabCardDueAtMs(card) <= nowMs;
}

function sameLanguage(left, right) {
  const normalize = (value) => String(value || '')
    .trim()
    .toLowerCase()
    .split(/[-_]/)[0];
  const a = normalize(left);
  const b = normalize(right);
  return Boolean(a && b && a === b);
}

async function exactCount(query, {
  fallbackCollection = null,
  fallbackPredicate = null,
  fallbackLimit = 5000,
} = {}) {
  try {
    if (typeof query?.count === 'function') {
      const aggregate = await query.count().get();
      const count = aggregate?.data?.()?.count;
      if (Number.isFinite(count)) return count;
    }
  } catch {}
  try {
    const fallback = await query.limit(fallbackLimit).get();
    return fallback.docs?.length || 0;
  } catch {}
  if (!fallbackCollection || typeof fallbackPredicate !== 'function') return 0;
  const fallback = await fallbackCollection.limit(fallbackLimit).get();
  return (fallback.docs || []).reduce(
    (count, doc) => count + (fallbackPredicate(doc.data() || {}) ? 1 : 0),
    0,
  );
}

function vocabReviewEventId(language, key, requestId) {
  return createHash('sha256')
    .update(`${language}\u0000${key}\u0000${requestId}`)
    .digest('hex');
}

function vocabReviewRequestFingerprint({ language, key, mode, grade, attemptId, response, repair }) {
  return createHash('sha256')
    .update(JSON.stringify({
      language,
      key: String(key || ''),
      mode: String(mode || 'srs'),
      grade: Number(grade),
      attemptId: String(attemptId || ''),
      response: String(response || '').normalize('NFKC').trim(),
      repair: repair === true,
    }))
    .digest('hex');
}

function storedSchedule(card = {}) {
  return {
    srsLevel: card.srsLevel,
    ef: card.ef,
    interval: card.interval,
    reps: card.reps,
    lapses: card.lapses,
    nextDueAtMs: card.nextDueAt?.toMillis?.() || card.nextDueAtMs || null,
  };
}

function cleanAttemptId(value, max = 120) {
  const id = String(value || '').trim();
  return id && id.length <= max && /^[a-zA-Z0-9._:-]+$/.test(id) ? id : '';
}

export function vocabListeningOptions(answer, candidates = [], language = 'en', seed = '') {
  const cleanAnswer = String(answer || '').replace(/\s+/g, ' ').trim().slice(0, 120);
  if (!cleanAnswer) return [];
  const seen = new Set([cleanAnswer.toLocaleLowerCase(language)]);
  const distractors = [...candidates, ...starterSeedWords(language, 8)]
    .map((value) => String(value || '').replace(/\s+/g, ' ').trim().slice(0, 120))
    .filter((value) => {
      const folded = value.toLocaleLowerCase(language);
      if (!value || seen.has(folded)) return false;
      seen.add(folded);
      return true;
    })
    .slice(0, 3);
  const options = [cleanAnswer, ...distractors];
  if (options.length < 2) return [];
  const position = createHash('sha256')
    .update(`${language}\u0000${seed}\u0000${cleanAnswer}`)
    .digest()[0] % options.length;
  options.splice(position, 0, options.shift());
  return options;
}

function storedVocabCourseContext(metadata = {}) {
  const context = metadata?.courseContext && typeof metadata.courseContext === 'object'
    ? metadata.courseContext
    : null;
  return context?.creditAuthorized === true ? context : null;
}

export function vocabCourseInput(body = {}, cardContext = null) {
  return {
    ...body,
    // Curriculum identity comes from the saved card, never from the review
    // request. Route-only fields still carry the active Topic Quest run.
    curriculum: null,
    topicId: cardContext?.topicId || null,
    lessonId: cardContext?.lessonId || null,
    canDoId: cardContext?.canDoId || null,
    level: cardContext?.level || undefined,
  };
}

export const __vocabTest = {
  exactCount,
  isActiveVocabCard,
  isDueVocabCard,
  sameLanguage,
  vocabReviewEventId,
  vocabReviewRequestFingerprint,
  vocabCourseInput,
  vocabListeningOptions,
};

export default async function handler(req, res) {
  if (req.method === 'OPTIONS') {
    res.statusCode = 204;
    for (const [k, v] of Object.entries(corsHeaders(req))) res.setHeader(k, v);
    return res.end();
  }

  try {
    const user = await requireUser(req);
    const url = new URL(req.url, 'http://x');
    const action = url.searchParams.get('action');

    // GET /api/vocab?status=due&limit=20  OR  ?status=all&limit=200
    if (req.method === 'GET') {
      const status = url.searchParams.get('status') || 'due';
      const defaultLimit = status === 'due' ? 20 : 200;
      const requestedLimit = Number(url.searchParams.get('limit') || defaultLimit);
      const limit = Number.isFinite(requestedLimit) && requestedLimit > 0
        ? Math.min(500, Math.trunc(requestedLimit))
        : defaultLimit;
      const resolvedTrack = await ensureLanguageTrack(user.uid, {
        targetLanguage: url.searchParams.get('language') || url.searchParams.get('targetLanguage') || undefined,
      }, {
        level: DEFAULT_LEVEL, targetLanguage: 'en', nativeLanguage: 'es',
      }, { create: false, activate: false });
      const language = resolvedTrack.targetLanguage;
      const col = db().collection(trackCollectionPath(user.uid, language, 'vocab'));
      const now = Timestamp.now();
      const nowMs = now.toMillis?.() || Date.now();
      const activeQuery = col.where('archived', '==', false);
      const dueQuery = activeQuery.where('nextDueAt', '<=', now);
      // Use only Firestore's built-in single-field indexes for the item page.
      // Exact active/due counts still prefer aggregate queries, but can fall
      // back to a bounded deck scan while a composite index is unavailable.
      const scanLimit = Math.min(5000, Math.max(500, limit * 2));
      let q;
      if (status === 'due') {
        q = col.where('nextDueAt', '<=', now).orderBy('nextDueAt', 'asc').limit(scanLimit);
      } else {
        q = col.orderBy('firstSeenAt', 'desc').limit(scanLimit);
      }
      const [snap, totalCount, dueCount] = await Promise.all([
        q.get().catch(async () => {
          // Last-resort fallback when a single-field index was explicitly disabled.
          const fallback = await col.limit(scanLimit).get();
          return { docs: fallback.docs };
        }),
        exactCount(activeQuery, {
          fallbackCollection: col,
          fallbackPredicate: isActiveVocabCard,
        }),
        exactCount(dueQuery, {
          fallbackCollection: col,
          fallbackPredicate: (card) => isDueVocabCard(card, nowMs),
        }),
      ]);
      let items = snap.docs.map((d) => {
        const data = d.data();
        return {
          key: d.id,
          ...data,
          maskedText: maskedExampleSentence(data),
          firstSeenAt: data.firstSeenAt?.toMillis?.() || null,
          lastReviewedAt: data.lastReviewedAt?.toMillis?.() || null,
          nextDueAt: data.nextDueAt?.toMillis?.() || null,
        };
      });
      items = items
        .filter(isActiveVocabCard)
        .filter((item) => status !== 'due' || isDueVocabCard(item, nowMs))
        .sort((a, b) => status === 'due'
          ? (a.nextDueAt || 0) - (b.nextDueAt || 0)
          : (b.firstSeenAt || 0) - (a.firstSeenAt || 0))
        .slice(0, limit);
      return jsonResponse(res, 200, { items, total: totalCount, due: dueCount }, corsHeaders(req));
    }

    if (req.method === 'POST') {
      const body = await readBody(req);

      if (action === 'word_lab') {
        await consumeIPSafe(req, { bucket: 'vocab_word_lab', limit: 60, windowSec: 60 });
        const resolvedTrack = await ensureLanguageTrack(user.uid, {
          targetLanguage: body.language,
          nativeLanguage: body.nativeLanguage,
          level: body.level,
        }, {
          level: DEFAULT_LEVEL, targetLanguage: 'en', nativeLanguage: 'es',
        }, { create: false, activate: false });
        const language = resolvedTrack.targetLanguage;
        const context = await resolveActivityCourseContext({
          uid: user.uid,
          language,
          trackLevel: resolvedTrack.level,
          profile: resolvedTrack.profile,
          input: body,
          expectedQuestStep: 'review',
          fallbackSource: 'word_lab',
        });
        const requestedCount = Math.max(1, Math.min(8, Number(body.count) || 4));
        const topicId = context.creditAuthorized ? String(context.topicId || '') : '';
        const courseItems = topicId
          ? courseVocabularyCandidates({
              language,
              nativeLanguage: resolvedTrack.nativeLanguage,
              level: resolvedTrack.level,
              topicId,
              limit: requestedCount,
            })
          : [];
        const snap = courseItems.length >= requestedCount
          ? { docs: [] }
          : await db()
              .collection(trackCollectionPath(user.uid, language, 'vocab'))
              .where('archived', '==', false)
              .limit(120)
              .get()
              .catch(() => ({ docs: [] }));
        const savedItems = (snap.docs || [])
          .map((doc) => ({ key: doc.id, ...(doc.data() || {}) }))
          // A saved translation is only safe in the native language it was
          // authored for. Legacy/stale cards without that identity must not
          // leak a plausible-looking translation after a learner switches
          // their native-language track.
          .filter((card) => sameLanguage(card.nativeLanguage, resolvedTrack.nativeLanguage)
            && Boolean(String(card.nativeTranslation || card.translation || '').trim()))
          .filter((card) => !topicId
            || String(card.topicId || '') === topicId
            || (context.lessonId && String(card.sourceLessonId || '') === String(context.lessonId)))
          .map((card) => ({
            id: `saved:${card.key}`,
            answer: String(card.lemma || card.word || '').trim().slice(0, 120),
            prompt: String(card.nativeTranslation || card.translation || '').trim().slice(0, 240),
            sentence: String(card.exampleSentence || card.sentence || card.lemma || card.word || '').trim().slice(0, 300),
            nativeTranslation: String(card.nativeTranslation || card.translation || '').trim().slice(0, 240),
            explanation: String(card.partOfSpeech || '').trim().slice(0, 120),
            difficulty: String(card.cefrLevel || resolvedTrack.level),
            source: topicId ? 'saved_topic_vocab' : 'saved_vocab',
            ...(topicId ? { contentBinding: { kind: 'saved_vocab', topicId, contentId: card.key } } : {}),
          }))
          .filter((item) => item.answer && item.sentence);
        const combined = [...courseItems, ...savedItems];
        const seen = new Set();
        let items = combined.filter((item) => {
          const key = item.answer.toLocaleLowerCase(language);
          if (seen.has(key)) return false;
          seen.add(key);
          return true;
        }).slice(0, requestedCount);
        if (!items.length && topicId) {
          return jsonResponse(res, 409, {
            error: 'word_lab_course_content_unavailable',
            retryable: false,
          }, corsHeaders(req));
        }
        if (!items.length) {
          items = starterRowsForPair(language, resolvedTrack.nativeLanguage)
            .slice(0, requestedCount)
            .map(([answer, nativeTranslation, _icon, sentence], index) => ({
              id: `starter:${language}:${resolvedTrack.nativeLanguage}:${index + 1}`,
              answer: String(answer || '').trim(),
              prompt: String(nativeTranslation || '').trim(),
              sentence: String(sentence || answer || '').trim(),
              nativeTranslation: String(nativeTranslation || '').trim(),
              explanation: '',
              difficulty: String(resolvedTrack.level),
              source: 'curated_fallback',
            }))
            .filter((item) => item.answer && item.sentence && item.nativeTranslation);
        }
        return jsonResponse(res, 200, {
          contractVersion: 'WordLabV1',
          items,
          source: items[0]?.source || 'unavailable',
          contentBinding: topicId && items.length ? {
            topicId,
            lessonId: context.lessonId,
            canDoId: context.canDoId,
            courseRunId: context.courseRunId,
          } : null,
        }, corsHeaders(req));
      }

      // Creates an authenticated private-answer challenge for Listen Review.
      if (action === 'listen_start') {
        const key = cleanAttemptId(body.key, 180);
        if (!key) {
          return jsonResponse(res, 400, { error: 'invalid_vocab_listen_start' }, corsHeaders(req));
        }
        const reviewLanguage = ALLOWED_LANGS.includes(body.language)
          ? body.language
          : String(key).split('_')[0];
        const resolvedTrack = await ensureLanguageTrack(user.uid, {
          targetLanguage: reviewLanguage,
        }, {
          level: DEFAULT_LEVEL, targetLanguage: 'en', nativeLanguage: 'es',
        }, { create: false, activate: false });
        const language = resolvedTrack.targetLanguage;
        const col = db().collection(trackCollectionPath(user.uid, language, 'vocab'));
        const ref = db().doc(trackSubdocPath(user.uid, language, 'vocab', key));
        const [snap, deckSnap] = await Promise.all([
          ref.get(),
          col.where('archived', '==', false).limit(60).get().catch(() => ({ docs: [] })),
        ]);
        if (!snap.exists || snap.data()?.archived === true) {
          return jsonResponse(res, 404, { error: 'vocab_card_not_found' }, corsHeaders(req));
        }
        const card = snap.data() || {};
        const answer = String(card.lemma || card.word || '').trim().slice(0, 120);
        const candidates = (deckSnap.docs || [])
          .filter((doc) => doc.id !== key)
          .map((doc) => doc.data()?.lemma || doc.data()?.word || '');
        const options = vocabListeningOptions(answer, candidates, language, key);
        if (!answer || options.length < 2) {
          return jsonResponse(res, 409, { error: 'vocab_listen_unavailable' }, corsHeaders(req));
        }
        const cardContext = {
          topicId: card.topicId || null,
          lessonId: card.sourceLessonId || null,
          canDoId: card.canDoId || null,
          level: card.cefrLevel || resolvedTrack.level,
        };
        const courseContext = await resolveActivityCourseContext({
          uid: user.uid,
          language,
          trackLevel: resolvedTrack.level,
          profile: resolvedTrack.profile,
          input: vocabCourseInput(body, cardContext),
          expectedQuestStep: 'review',
          fallbackSource: 'vocab',
        });
        const itemId = 'listen-card';
        const created = await createActivityAttempt({
          uid: user.uid,
          language,
          type: 'vocab',
          sourceId: key,
          mode: 'listen',
          items: [{
            id: itemId,
            answer,
            audioText: answer,
            options,
          }],
          curriculum: courseContext.creditAuthorized ? courseContext.curriculum : null,
          metadata: { cardContext, courseContext },
        });
        return jsonResponse(res, 200, {
          attemptId: created.attemptId,
          challenge: {
            itemId,
            options,
            prompt: String(card.nativeTranslation || '').slice(0, 240),
            maskedText: maskedExampleSentence({ ...card, language }),
          },
        }, corsHeaders(req));
      }

      // POST /api/vocab?action=review  body: { key, grade, requestId? }
      if (action === 'review') {
        const { key, grade } = body;
        if (!key || !Number.isFinite(grade) || !Number.isInteger(grade) || grade < 0 || grade > 5) {
          return jsonResponse(res, 400, { error: 'invalid_review' }, corsHeaders(req));
        }
        await consumeIPSafe(req, { bucket: 'vocab_review', limit: 120, windowSec: 60 });
        // Idempotency: client passes a UUID. On retry the transaction returns
        // the prior schedule instead of advancing the card a second time.
        const requestId = typeof body.requestId === 'string'
          ? body.requestId.replace(/[^a-zA-Z0-9._:-]/g, '_').slice(0, 80)
          : null;
        if (!requestId) {
          return jsonResponse(res, 400, { error: 'review_request_id_required' }, corsHeaders(req));
        }
        const reviewLanguage = ALLOWED_LANGS.includes(body.language) ? body.language : String(key || '').split('_')[0];
        const resolvedTrack = await ensureLanguageTrack(user.uid, {
          targetLanguage: reviewLanguage,
        }, {
          level: DEFAULT_LEVEL, targetLanguage: 'en', nativeLanguage: 'es',
        }, { create: false, activate: false });
        const ref = db().doc(trackSubdocPath(user.uid, resolvedTrack.targetLanguage, 'vocab', key));
        const reviewEventRef = db().doc(trackSubdocPath(
          user.uid,
          resolvedTrack.targetLanguage,
          'vocabReviewEvents',
          vocabReviewEventId(resolvedTrack.targetLanguage, key, requestId),
        ));
        const guidedRequest = body.questStep === 'review'
          || (body.source === 'topic_quest' && Boolean(body.courseRunId));
        const secureListening = body.mode === 'listen' || guidedRequest;
        const listenAttemptId = cleanAttemptId(body.attemptId);
        if (secureListening && !listenAttemptId) {
          return jsonResponse(res, 409, {
            error: 'vocab_listening_attempt_required',
          }, corsHeaders(req));
        }
        const listenAttemptRef = listenAttemptId
          ? activityAttemptRef(user.uid, resolvedTrack.targetLanguage, listenAttemptId)
          : null;
        const requestFingerprint = vocabReviewRequestFingerprint({
          language: resolvedTrack.targetLanguage,
          key,
          mode: body.mode,
          grade,
          attemptId: listenAttemptId,
          response: secureListening ? body.response : '',
          repair: secureListening && body.repair === true,
        });
        const reviewNowMs = Timestamp.now().toMillis?.() || Date.now();
        let preflightCardContext = null;
        let authoritativeReviewCourseContext = null;
        if (!secureListening) {
          const preflightCard = await ref.get();
          if (preflightCard.exists) {
            const card = preflightCard.data() || {};
            preflightCardContext = {
              topicId: card.topicId || null,
              lessonId: card.sourceLessonId || null,
              canDoId: card.canDoId || null,
            };
            authoritativeReviewCourseContext = await resolveActivityCourseContext({
              uid: user.uid,
              language: resolvedTrack.targetLanguage,
              trackLevel: resolvedTrack.level,
              profile: resolvedTrack.profile,
              input: vocabCourseInput(body, preflightCardContext),
              expectedQuestStep: 'review',
              fallbackSource: 'vocab',
            });
          }
        }
        const result = await db().runTransaction(async (tx) => {
          const reviewEventSnap = await tx.get(reviewEventRef);
          if (reviewEventSnap.exists) {
            const event = reviewEventSnap.data() || {};
            if (event.requestFingerprint && event.requestFingerprint !== requestFingerprint) {
              throw Object.assign(new Error('vocab_review_request_conflict'), { status: 409 });
            }
            return {
              ok: true,
              replay: true,
              sched: event.sched || null,
              cardContext: event.cardContext || null,
              courseContext: event.courseContext || null,
              correct: event.correct,
              repairRequired: event.repairRequired === true,
            };
          }
          let listenAttempt = null;
          let listenItem = null;
          if (secureListening) {
            const listenSnap = await tx.get(listenAttemptRef);
            listenAttempt = assertOpenActivityAttempt(
              listenSnap.exists ? listenSnap.data() : null,
              {
                uid: user.uid,
                language: resolvedTrack.targetLanguage,
                type: 'vocab',
                mode: 'listen',
              },
            );
            if (listenAttempt.sourceId !== key) {
              throw Object.assign(new Error('invalid_vocab_listening_attempt'), { status: 400 });
            }
            listenItem = (Array.isArray(listenAttempt.items) ? listenAttempt.items : [])[0];
            if (!listenItem || !listenAttempt.evidence?.audioItems?.[listenItem.id]) {
              throw Object.assign(new Error('vocab_listening_evidence_required'), { status: 409 });
            }
            if (typeof body.response !== 'string' || !body.response.trim()) {
              throw Object.assign(new Error('vocab_listening_response_required'), { status: 400 });
            }
            const pendingRepair = listenAttempt.result?.repairRequired === true;
            if (pendingRepair && listenAttempt.result?.firstRequestId === requestId) {
              if (listenAttempt.result?.firstRequestFingerprint
                  && listenAttempt.result.firstRequestFingerprint !== requestFingerprint) {
                throw Object.assign(new Error('vocab_review_request_conflict'), { status: 409 });
              }
              return {
                ok: true,
                replay: true,
                correct: false,
                repairRequired: true,
                cardContext: {
                  topicId: listenAttempt.metadata?.cardContext?.topicId || null,
                  lessonId: listenAttempt.metadata?.cardContext?.lessonId || null,
                  canDoId: listenAttempt.metadata?.cardContext?.canDoId || null,
                },
                courseContext: storedVocabCourseContext(listenAttempt.metadata),
              };
            }
            if (pendingRepair !== (body.repair === true)) {
              throw Object.assign(new Error('vocab_listening_repair_required'), { status: 409 });
            }
          }
          const snap = await tx.get(ref);
          if (!snap.exists) return { ok: false, reason: 'not_found' };
          const cur = snap.data();
          if (requestId && cur.lastReviewRequestId === requestId) {
            const sched = storedSchedule(cur);
            const cardContext = {
              topicId: cur.topicId || null,
              lessonId: cur.sourceLessonId || null,
              canDoId: cur.canDoId || null,
            };
            const courseContext = storedVocabCourseContext(listenAttempt?.metadata);
            tx.set(reviewEventRef, {
              requestId,
              requestFingerprint,
              key,
              language: resolvedTrack.targetLanguage,
              sched,
              cardContext,
              courseContext,
              createdAt: FieldValue.serverTimestamp(),
            }, { merge: false });
            return {
              ok: true,
              replay: true,
              sched,
              cardContext,
              courseContext,
            };
          }
          const cardContext = {
            topicId: cur.topicId || null,
            lessonId: cur.sourceLessonId || null,
            canDoId: cur.canDoId || null,
          };
          if (!secureListening && !isDueVocabCard(cur, reviewNowMs)) {
            throw Object.assign(new Error(
              cur.archived === true ? 'vocab_card_not_active' : 'vocab_review_not_due',
            ), { status: 409 });
          }
          if (!secureListening && JSON.stringify(cardContext) !== JSON.stringify(preflightCardContext)) {
            throw Object.assign(new Error('vocab_review_context_changed'), { status: 409 });
          }
          const courseContext = storedVocabCourseContext(listenAttempt?.metadata)
            || authoritativeReviewCourseContext;
          const correct = secureListening
            ? String(body.response).trim().localeCompare(
                String(listenItem.answer || '').trim(),
                resolvedTrack.targetLanguage,
                { sensitivity: 'base' },
              ) === 0
            : undefined;
          if (secureListening && !correct) {
            tx.set(reviewEventRef, {
              requestId,
              requestFingerprint,
              key,
              language: resolvedTrack.targetLanguage,
              sched: null,
              cardContext,
              courseContext,
              correct: false,
              repairRequired: true,
              attemptId: listenAttemptId,
              createdAt: FieldValue.serverTimestamp(),
            }, { merge: false });
            tx.set(listenAttemptRef, {
              result: {
                repairRequired: true,
                firstTryCorrect: false,
                firstRequestId: listenAttempt.result?.firstRequestId || requestId,
                firstRequestFingerprint: listenAttempt.result?.firstRequestFingerprint || requestFingerprint,
                lastRequestId: requestId,
                lastResponse: String(body.response || '').trim().slice(0, 120),
              },
              updatedAt: FieldValue.serverTimestamp(),
            }, { merge: true });
            return {
              ok: true,
              replay: false,
              correct: false,
              repairRequired: true,
              cardContext,
              courseContext,
            };
          }
          const effectiveGrade = secureListening ? (body.repair === true ? 2 : 4) : grade;
          const sched = nextSchedule(cur, effectiveGrade, { nowMs: reviewNowMs });
          const patch = {
            ...cur,
            srsLevel: sched.srsLevel,
            ef: sched.ef,
            interval: sched.interval,
            reps: sched.reps,
            lapses: sched.lapses,
            nextDueAt: Timestamp.fromMillis(sched.nextDueAtMs),
            lastReviewedAt: FieldValue.serverTimestamp(),
          };
          if (requestId) patch.lastReviewRequestId = requestId;
          tx.set(ref, patch, { merge: true });
          tx.set(reviewEventRef, {
            requestId,
            requestFingerprint,
            key,
            language: resolvedTrack.targetLanguage,
            sched,
            cardContext,
            courseContext,
            ...(secureListening ? { correct, attemptId: listenAttemptId } : {}),
            createdAt: FieldValue.serverTimestamp(),
          }, { merge: false });
          if (secureListening) {
            tx.set(listenAttemptRef, {
              status: 'submitted',
              result: {
                correct,
                requestId,
                firstTryCorrect: body.repair !== true,
                repaired: body.repair === true,
                repairRequired: false,
              },
              completedAt: FieldValue.serverTimestamp(),
            }, { merge: true });
          }
          return {
            ok: true,
            replay: false,
            sched,
            cardContext,
            courseContext,
            correct,
          };
        });
        if (result.ok) {
          if (result.repairRequired === true) {
            const { courseContext: _storedCourseContext, ...publicResult } = result;
            return jsonResponse(res, 200, {
              ...publicResult,
              progress: null,
              completion: null,
            }, corsHeaders(req));
          }
          const exploratoryContext = {
            topicId: null,
            lessonId: null,
            canDoId: null,
            courseRunId: '',
            source: 'vocab',
            questStep: '',
            creditAuthorized: false,
            curriculum: null,
          };
          const courseContext = result.courseContext?.creditAuthorized === true
            ? result.courseContext
            : authoritativeReviewCourseContext?.creditAuthorized === true
              ? authoritativeReviewCourseContext
              : exploratoryContext;
          if (result.replay && courseContext.creditAuthorized === true && !result.courseContext) {
            await reviewEventRef.set({ courseContext }, { merge: true });
          }
          const effectiveGrade = secureListening ? (body.repair === true ? 2 : 4) : grade;
          const tzOffset = await resolveTzOffset(user.uid, body.tzOffsetMinutes);
          const progress = await awardProgressEvent({
            uid: user.uid,
            event: 'vocab_review',
            payload: {
              key,
              grade: effectiveGrade,
              language: resolvedTrack.targetLanguage,
              topicId: courseContext.topicId,
              lessonId: courseContext.lessonId,
              canDoId: courseContext.canDoId,
              courseRunId: courseContext.courseRunId,
              source: courseContext.source,
              ...(courseContext.creditAuthorized ? {
                curriculum: courseContext.curriculum,
              } : {}),
            },
            language: resolvedTrack.targetLanguage,
            tzOffsetMinutes: tzOffset,
            displayName: resolvedTrack.profile?.displayName || '',
            eventId: `vocab-review:${resolvedTrack.targetLanguage}:${requestId}`,
          });
          await requireActivityPersistence(() => recordActivitySummary({
            uid: user.uid,
            language: resolvedTrack.targetLanguage,
            activityId: 'vocab-review',
            mode: body.mode || 'srs',
            skill: 'vocab',
            score: Math.max(0, Math.min(1, Number(effectiveGrade) / 5)),
            responseModality: body.mode === 'listen' ? 'listening' : body.mode === 'speak' ? 'speaking' : 'recall',
            topicId: courseContext.topicId,
            lessonId: courseContext.lessonId,
            canDoId: courseContext.canDoId,
            courseRunId: courseContext.courseRunId,
            source: courseContext.source,
            questStep: courseContext.questStep,
            eventId: `vocab-review:${resolvedTrack.targetLanguage}:${requestId}`,
            nextDueAtMs: result.sched?.nextDueAtMs,
          }));
          const { courseContext: _storedCourseContext, ...publicResult } = result;
          return jsonResponse(res, 200, {
            ...publicResult,
            progress,
            completion: buildActivityCompletionResult({
              activityId: 'vocab-review',
              attemptId: secureListening ? listenAttemptId : requestId,
              score: Math.max(0, Math.min(1, Number(effectiveGrade) / 5)),
              saved: true,
              replay: result.replay,
              progress,
              skill: 'vocab',
              ...courseContext,
            }),
          }, corsHeaders(req));
        }
        return jsonResponse(res, 404, result, corsHeaders(req));
      }

      // POST /api/vocab  body: { word|lemma, language, nativeTranslation?, exampleSentence?, partOfSpeech?, sourceConversationId? }
      const lemma = body.lemma || body.word;
      if (!lemma || !body.language || !ALLOWED_LANGS.includes(body.language)) {
        return jsonResponse(res, 400, { error: 'invalid_card' }, corsHeaders(req));
      }
      const resolvedTrack = await ensureLanguageTrack(user.uid, {
        targetLanguage: body.language,
      }, {
        level: DEFAULT_LEVEL, targetLanguage: 'en', nativeLanguage: 'es',
      }, { create: true, activate: false });
      const cardCourseContext = await resolveActivityCourseContext({
        uid: user.uid,
        language: resolvedTrack.targetLanguage,
        trackLevel: resolvedTrack.level,
        profile: resolvedTrack.profile,
        input: {
          ...body,
          lessonId: body.lessonId || body.sourceLessonId,
        },
        expectedQuestStep: 'review',
        fallbackSource: body.source || 'manual',
      });
      const result = await saveVocabCard({
        uid: user.uid,
        word: body.word || lemma,
        lemma,
        language: resolvedTrack.targetLanguage,
        nativeLanguage: resolvedTrack.nativeLanguage,
        nativeTranslation: body.nativeTranslation || '',
        partOfSpeech: body.partOfSpeech || '',
        exampleSentence: body.exampleSentence || '',
        sourceConversationId: body.sourceConversationId || null,
        sourceLessonId: cardCourseContext.lessonId || null,
        topicId: cardCourseContext.topicId || null,
        canDoId: cardCourseContext.canDoId || null,
        courseRunId: cardCourseContext.courseRunId || null,
        source: body.source || 'manual',
        sourceRole: body.sourceRole || 'learner',
        sourceText: body.sourceText || body.sourceTextSnippet || body.exampleSentence || '',
        cefrLevel: body.cefrLevel || body.difficulty || resolvedTrack.level || DEFAULT_LEVEL,
      });
      return jsonResponse(res, 200, result, corsHeaders(req));
    }

    // DELETE /api/vocab?key=...
    if (req.method === 'DELETE') {
      const key = url.searchParams.get('key');
      if (!key) return jsonResponse(res, 400, { error: 'missing_key' }, corsHeaders(req));
      const deleteLanguage = ALLOWED_LANGS.includes(url.searchParams.get('language'))
        ? url.searchParams.get('language')
        : String(key).split('_')[0];
      const resolvedTrack = await ensureLanguageTrack(user.uid, {
        targetLanguage: deleteLanguage,
      }, {
        level: DEFAULT_LEVEL, targetLanguage: 'en', nativeLanguage: 'es',
      }, { create: false, activate: false });
      await db().doc(trackSubdocPath(user.uid, resolvedTrack.targetLanguage, 'vocab', key)).set({ archived: true }, { merge: true });
      return jsonResponse(res, 200, { ok: true }, corsHeaders(req));
    }

    return jsonResponse(res, 405, { error: 'method_not_allowed' }, corsHeaders(req));
  } catch (err) {
    return handleError(err, req, res);
  }
}
