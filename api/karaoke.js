// Node runtime — karaoke per-utterance annotation.
//
//   POST /api/karaoke
//     body { text, language, nativeLanguage, level }
//   →  200 { annotation: { text, words[], paceBand, paceWpm, connectedSpeech, mnemonic } }
//
// The static karaoke phrase banks (i18n/karaoke/<lang>.json) ship text +
// translation only. This endpoint enriches a single phrase on demand with
// per-word IPA, stress, gloss-when-needed, and a pace hint. Output is
// cached under storyTemplates-style namespacing so a popular phrase only
// pays the LLM cost once across the whole user base.

import { requireUser, corsHeaders, jsonResponse, handleError } from '../lib/auth-node.js';
import { logWarn } from '../lib/logger.js';
import { db } from '../lib/firebase-admin.js';
import { FieldValue } from 'firebase-admin/firestore';
import { consume, RateLimitError } from '../lib/ratelimit.js';
import { planJSON } from '../lib/providers.js';
import { readBody } from '../lib/http.js';
import {
  karaokeSystemPrompt,
  karaokeUserMessage,
  KARAOKE_SCHEMA,
} from '../lib/karaokePrompts.js';
import { ALLOWED_LANGS } from '../lib/languages.js';
import { consumeIPSafe } from '../lib/ratelimit-ip.js';
import { ensureLanguageTrack } from '../lib/languageTracks.js';
import { DEFAULT_LEVEL, HABLAYA_LEVELS } from '../lib/levels.js';
import { createHash } from 'node:crypto';
import { resolveActivityCourseContext } from '../lib/course-context.js';
import { coursePhraseCandidates } from '../lib/course-activity-content.js';

const ALLOWED_LEVELS = new Set(HABLAYA_LEVELS);
const MAX_TEXT_CHARS = 240;
const KARAOKE_DAILY_LIMIT = 200;

function cacheKey({ text, language, nativeLanguage, level }) {
  return createHash('sha256')
    .update(`v2|${language}|${nativeLanguage}|${level}|${text}`)
    .digest('hex')
    .slice(0, 32);
}

function spokenWords(value, language = 'en') {
  const text = String(value || '');
  const words = text.match(/[\p{L}\p{N}]+(?:['’\-][\p{L}\p{N}]+)*/gu) || [];
  const cjk = ['ja', 'zh'].includes(language);
  if (!cjk || words.length !== 1 || /\s/u.test(text) || typeof Intl?.Segmenter !== 'function') return words;
  const segmented = [...new Intl.Segmenter(language, { granularity: 'word' }).segment(text)]
    .filter((entry) => entry.isWordLike)
    .map((entry) => entry.segment.trim())
    .filter(Boolean);
  return segmented.length ? segmented : words;
}

function comparableWord(value, language) {
  return String(value || '').normalize('NFKC').toLocaleLowerCase(language).replace(/[’]/gu, "'");
}

function normalizeAnnotation(value, { text, language, nativeLanguage }) {
  const annotation = value && typeof value === 'object' ? value : {};
  const supplied = (Array.isArray(annotation.words) ? annotation.words : [])
    .map((item) => ({
      word: String(item?.word || item?.text || '').trim().slice(0, 80),
      ipa: String(item?.ipa || '').trim().slice(0, 120),
      stress: String(item?.stress || '').trim().slice(0, 160),
      gloss: String(item?.gloss || '').trim().slice(0, 160),
      tricky: item?.tricky === true,
    }))
    .filter((item) => item.word)
    .slice(0, 40);
  let cursor = 0;
  const words = spokenWords(text, language).slice(0, 40).map((word) => {
    const expected = comparableWord(word, language);
    const matchIndex = supplied.findIndex((item, index) => (
      index >= cursor && comparableWord(item.word, language) === expected
    ));
    if (matchIndex < 0) return { word, ipa: '', stress: '', gloss: '', tricky: false };
    cursor = matchIndex + 1;
    return { ...supplied[matchIndex], word };
  });
  return {
    text,
    targetLanguage: language,
    nativeLanguage,
    paceBand: ['slow', 'natural', 'brisk'].includes(annotation.paceBand) ? annotation.paceBand : 'natural',
    paceWpm: Math.max(40, Math.min(180, Number(annotation.paceWpm) || 90)),
    connectedSpeech: String(annotation.connectedSpeech || '').trim().slice(0, 400),
    mnemonic: String(annotation.mnemonic || '').trim().slice(0, 300),
    words,
  };
}

export default async function handler(req, res) {
  if (req.method === 'OPTIONS') {
    res.statusCode = 204;
    for (const [k, v] of Object.entries(corsHeaders(req))) res.setHeader(k, v);
    return res.end();
  }
  if (req.method !== 'POST') {
    return jsonResponse(res, 405, { error: 'method_not_allowed' }, corsHeaders(req));
  }

  try {
    const user = await requireUser(req);
    await consumeIPSafe(req, { bucket: 'karaoke', limit: 60, windowSec: 60 });
    const body = await readBody(req);
    const text = String(body.text || '').trim().slice(0, MAX_TEXT_CHARS);
    let language = ALLOWED_LANGS.includes(body.language) ? body.language : 'en';
    let nativeLanguage = ALLOWED_LANGS.includes(body.nativeLanguage) ? body.nativeLanguage : 'es';
    let level = ALLOWED_LEVELS.has(body.level) ? body.level : DEFAULT_LEVEL;
    const resolvedTrack = await ensureLanguageTrack(user.uid, { targetLanguage: language, nativeLanguage, level }, {
      level: DEFAULT_LEVEL, targetLanguage: 'en', nativeLanguage: 'es',
    }, { entitlementSource: 'karaoke' });
    language = resolvedTrack.targetLanguage;
    nativeLanguage = resolvedTrack.nativeLanguage;
    level = resolvedTrack.level;
    if (body.action === 'catalog') {
      const context = await resolveActivityCourseContext({
        uid: user.uid,
        language,
        trackLevel: level,
        profile: resolvedTrack.profile,
        input: body,
        expectedQuestStep: 'produce',
        fallbackSource: 'karaoke',
      });
      const topicId = context.creditAuthorized ? String(context.topicId || '') : '';
      const items = topicId
        ? coursePhraseCandidates({ language, level, topicId, limit: 16 })
        : [];
      return jsonResponse(res, 200, {
        items,
        source: items.length ? 'course' : 'unavailable',
        contentBinding: items.length ? {
          topicId,
          lessonId: context.lessonId,
          canDoId: context.canDoId,
          courseRunId: context.courseRunId,
          source: context.source,
        } : null,
      }, corsHeaders(req));
    }
    if (!text) return jsonResponse(res, 400, { error: 'text_required' }, corsHeaders(req));

    // Cache lookup before paying for an LLM round-trip.
    const key = cacheKey({ text, language, nativeLanguage, level });
    const cacheRef = db().doc(`karaokeAnnotations/${key}`);
    const cachedSnap = await cacheRef.get();
    if (cachedSnap.exists) {
      const cached = cachedSnap.data();
      return jsonResponse(res, 200, {
        annotation: normalizeAnnotation(cached.annotation, { text, language, nativeLanguage }),
        source: 'cache',
      }, corsHeaders(req));
    }

    // Silent abuse guard. The cache makes hot-spot phrases free; only fresh
    // generations consume the user's daily budget.
    try {
      await consume({ uid: user.uid, bucket: 'karaoke_daily', limit: KARAOKE_DAILY_LIMIT });
    } catch (e) {
      if (e instanceof RateLimitError) {
        return jsonResponse(res, 429, { error: 'rate_limited', bucket: 'karaoke_daily' }, corsHeaders(req));
      }
      throw e;
    }

    const sys = karaokeSystemPrompt({ targetLanguage: language, nativeLanguage, level });
    const result = await planJSON({
      schema: KARAOKE_SCHEMA,
      messages: [
        { role: 'system', content: sys },
        { role: 'user',   content: karaokeUserMessage({ text }) },
      ],
      temperature: 0.2,
      maxTokens: 1500,
    });

    const annotation = normalizeAnnotation(result.plan, { text, language, nativeLanguage });

    // Persist to the global cache. Fire-and-forget — annotation generation
    // succeeded for THIS user even if the cache write hiccups.
    cacheRef.set({
      annotation,
      language,
      nativeLanguage,
      level,
      text,
      provider: result.provider,
      model: result.model,
      generatedAt: FieldValue.serverTimestamp(),
    }, { merge: true }).catch((e) =>
      logWarn('karaoke', 'cache_write_failed', { err: e?.message || e }));

    return jsonResponse(res, 200, {
      annotation,
      source: 'generated',
    }, corsHeaders(req));
  } catch (err) {
    return handleError(err, req, res);
  }
}

export const __karaokeTest = { cacheKey, normalizeAnnotation, spokenWords };
