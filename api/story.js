// Node runtime — Story Mode generation + cache.
//
//   GET  /api/story                       → list available stories for current (level, lang)
//   GET  /api/story?id=<docId>            → fetch a single story by id (cached or freshly generated)
//   POST /api/story  body { theme, level, language, nativeLanguage, force? }
//                                         → generate (or return cached) story; cached writes
//                                           live in a scoped StoryRefV2 tuple.
//
// Caching strategy: for each target/native/level/theme/course-content tuple we keep up to 3
// pre-generated stories. POSTs that don't request `force=true` return one
// of those at random rather than calling the LLM. This keeps cost per
// session near-zero once a tuple is warmed up.

import { requireUser, corsHeaders, jsonResponse, handleError } from '../lib/auth-node.js';
import { db } from '../lib/firebase-admin.js';
import { FieldValue } from 'firebase-admin/firestore';
import { consume, RateLimitError } from '../lib/ratelimit.js';
import { planJSON } from '../lib/providers.js';
import { storySystemPrompt, STORY_SCHEMA, STORY_THEMES } from '../lib/storyPrompts.js';
import { getProfile } from '../lib/userProfile.js';
import { ensureLanguageTrack } from '../lib/languageTracks.js';
import { ALLOWED_LANGS } from '../lib/languages.js';
import { DEFAULT_LEVEL, HABLAYA_LEVELS } from '../lib/levels.js';
import { readBody } from '../lib/http.js';
import { consumeIPSafe } from '../lib/ratelimit-ip.js';
import { logError } from '../lib/logger.js';
import { createActivityAttempt } from '../lib/activity-attempts.js';
import { resolveActivityCourseContext } from '../lib/course-context.js';
import {
  createStoryRef,
  createLegacyStoryRef,
  hasScopedStoryIdentity,
  legacyStoryDocumentPath,
  legacyStoryTupleId,
  safeStoryIdentityValue,
  storyDocumentPath,
  storyIdentity,
  storyTupleId,
} from '../lib/story-identity.js';
import { assertStoryQuality, validateStoryQuality } from '../lib/story-quality.js';

const ALLOWED_LEVELS = HABLAYA_LEVELS;
const CACHE_LIMIT_PER_TUPLE = 3;
const GENERATE_LIMIT_DAILY = 5; // protect against pathological client loops

function pickRandom(arr) {
  return arr[Math.floor(Math.random() * arr.length)];
}

async function readTuple(identity, max = CACHE_LIMIT_PER_TUPLE) {
  const id = typeof identity === 'string' ? identity : storyTupleId(identity);
  const snap = await db().collection(`storyTemplates/${id}/items`)
    .orderBy('generatedAt', 'desc').limit(max).get();
  return snap.docs.map((d) => ({ id: d.id, ...d.data() }));
}

async function fetchCachedStories(identityInput, max = CACHE_LIMIT_PER_TUPLE) {
  const identity = storyIdentity(identityInput);
  const current = await readTuple(identity, max);
  if (current.length || hasScopedStoryIdentity(identity)) {
    return current.filter((story) => validateStoryQuality(story, identity).ok).map((story) => ({
      ...story,
      __storyRef: createStoryRef(identity, story.id),
    }));
  }

  // Old tuples are only safe when the stored native-language identity matches.
  const legacy = await readTuple(legacyStoryTupleId(identity), max);
  return legacy
    .filter((story) => (
      safeStoryIdentityValue(story.nativeLanguage, '', 16) === identity.nativeLanguage
      && validateStoryQuality(story, identity).ok
    ))
    .map((story) => ({
      ...story,
      __storyRef: createLegacyStoryRef(identity, story.id),
    }));
}

async function readStoryById(identityInput, id) {
  const identity = storyIdentity(identityInput);
  let docSnap = await db().doc(storyDocumentPath(identity, id)).get();
  if (docSnap.exists && !validateStoryQuality(docSnap.data(), identity).ok) {
    docSnap = { exists: false, id, data: () => null };
  }
  if (docSnap.exists || hasScopedStoryIdentity(identity)) {
    return { snap: docSnap, storyRef: createStoryRef(identity, id) };
  }

  const legacy = await db().doc(legacyStoryDocumentPath(identity, id)).get();
  if (!legacy.exists) return { snap: docSnap, storyRef: createStoryRef(identity, id) };
  const legacyNative = safeStoryIdentityValue(legacy.data()?.nativeLanguage, '', 16);
  return legacyNative === identity.nativeLanguage && validateStoryQuality(legacy.data(), identity).ok
    ? { snap: legacy, storyRef: createLegacyStoryRef(identity, id) }
    : { snap: docSnap, storyRef: createStoryRef(identity, id) };
}

async function generateStory(identityInput) {
  const identity = storyIdentity(identityInput);
  const sys = storySystemPrompt({
    targetLanguage: identity.language,
    nativeLanguage: identity.nativeLanguage,
    level: identity.level,
    theme: identity.theme,
    topicId: identity.topicId,
    dialect: identity.dialect,
    script: identity.script,
    contentVersion: identity.contentVersion,
  });
  const userMsg = [
    'Write the story now.',
    `Theme="${identity.theme}"`,
    `target=${identity.language}`,
    `native=${identity.nativeLanguage}`,
    `level=${identity.level}`,
    identity.topicId ? `curriculumTopic=${identity.topicId}` : '',
    identity.dialect ? `dialect=${identity.dialect}` : '',
    identity.script ? `script=${identity.script}` : '',
    identity.contentVersion ? `contentVersion=${identity.contentVersion}` : '',
  ].filter(Boolean).join(', ');
  const result = await planJSON({
    schema: STORY_SCHEMA,
    messages: [
      { role: 'system', content: sys },
      { role: 'user',   content: userMsg },
    ],
    temperature: 0.7,
    maxTokens: 4000,
  });
  assertStoryQuality(result.plan, identity);
  return { story: result.plan, provider: result.provider, model: result.model };
}

async function cacheStory({ story, provider, model, ...identityInput }) {
  const identity = storyIdentity(identityInput);
  const id = storyTupleId(identity);
  const docRef = db().collection(`storyTemplates/${id}/items`).doc();
  await docRef.set({
    ...story,
    provider, model,
    ...identity,
    generatedAt: FieldValue.serverTimestamp(),
  });
  return docRef.id;
}

function publicStory(story = {}) {
  const {
    __storyRef: _privateStoryRef,
    provider: _privateProvider,
    model: _privateModel,
    ...safeStory
  } = story;
  return {
    ...safeStory,
    scenes: (Array.isArray(safeStory.scenes) ? safeStory.scenes : []).map((scene) => ({
      ...scene,
      ...(scene?.choice ? {
        choice: {
          ...scene.choice,
          options: (Array.isArray(scene.choice.options) ? scene.choice.options : []).map((option) => ({
            text: String(option?.text || '').slice(0, 240),
          })),
        },
      } : {}),
    })),
  };
}

async function storyResponse({
  user,
  story,
  language,
  level,
  trackLevel = level,
  theme,
  nativeLanguage = '',
  identity: identityInput = null,
  source,
  context = {},
  authorizedContext: providedAuthorizedContext = null,
}) {
  const identity = storyIdentity(identityInput || {
    language,
    nativeLanguage: story.nativeLanguage || nativeLanguage || context.nativeLanguage,
    level,
    theme,
    topicId: story.topicId || context.topicId,
    dialect: story.dialect || context.dialect,
    script: story.script || context.script,
    contentVersion: story.contentVersion || context.contentVersion,
  });
  const storyRef = story.__storyRef || createStoryRef(identity, story.id);
  const authorizedContext = providedAuthorizedContext || await resolveStoryCourseContext({
    user,
    language,
    trackLevel,
    context,
  });
  const { attemptId } = await createActivityAttempt({
    uid: user.uid,
    language,
    type: 'story',
    sourceId: story.id,
    mode: theme,
    curriculum: authorizedContext.creditAuthorized ? authorizedContext.curriculum : null,
    metadata: {
      level,
      theme,
      storyId: story.id,
      storyRef,
      storyIdentity: identity,
      ...authorizedContext,
      courseContext: authorizedContext,
    },
  });
  return { story: publicStory(story), attemptId, source };
}

async function resolveStoryCourseContext({ user, language, trackLevel, context = {} }) {
  return resolveActivityCourseContext({
    uid: user.uid,
    language,
    trackLevel,
    input: context,
    // Story is optional reading practice. It can contribute authorized
    // practice evidence, but it can never satisfy a Topic Quest step.
    expectedQuestStep: [],
    fallbackSource: 'story',
  });
}

function authorizedStoryIdentityFields(authorizedContext = {}) {
  if (authorizedContext.creditAuthorized !== true) {
    return { topicId: '', dialect: '', script: '', contentVersion: '' };
  }
  const curriculum = authorizedContext.curriculum || {};
  return {
    topicId: authorizedContext.topicId || curriculum.topicId || '',
    dialect: curriculum.dialect || '',
    script: curriculum.script || '',
    contentVersion: curriculum.contentVersion || '',
  };
}

export const __storyTest = {
  publicStory,
  validateStoryQuality,
  storyIdentity,
  tupleId: storyTupleId,
  legacyTupleId: legacyStoryTupleId,
  createStoryRef,
};

export default async function handler(req, res) {
  if (req.method === 'OPTIONS') {
    res.statusCode = 204;
    for (const [k, v] of Object.entries(corsHeaders(req))) res.setHeader(k, v);
    return res.end();
  }

  try {
    const user = await requireUser(req);
    await consumeIPSafe(req, { bucket: 'story', limit: 30, windowSec: 60 });
    const url = new URL(req.url, 'http://x');

    if (req.method === 'GET') {
      const requestedLanguage = ALLOWED_LANGS.includes(url.searchParams.get('language')) ? url.searchParams.get('language') : undefined;
      const requestedNativeLanguage = ALLOWED_LANGS.includes(url.searchParams.get('nativeLanguage'))
        ? url.searchParams.get('nativeLanguage')
        : undefined;
      const resolvedTrack = await ensureLanguageTrack(user.uid, {
        targetLanguage: requestedLanguage,
        nativeLanguage: requestedNativeLanguage,
      }, {
        level: DEFAULT_LEVEL, targetLanguage: 'en', nativeLanguage: 'es',
      }, { create: false, activate: false });
      const language = resolvedTrack.targetLanguage;
      const nativeLanguage = resolvedTrack.nativeLanguage;
      const level    = resolvedTrack.level;
      const id       = url.searchParams.get('id');
      const theme    = url.searchParams.get('theme');
      const context = Object.fromEntries(url.searchParams.entries());
      const authorizedContext = await resolveStoryCourseContext({
        user,
        language,
        trackLevel: resolvedTrack.level,
        context,
      });
      const identityFields = authorizedStoryIdentityFields(authorizedContext);

      if (id && theme) {
        const identity = storyIdentity({
          language,
          nativeLanguage,
          level,
          theme,
          ...identityFields,
        });
        const storyRead = await readStoryById(identity, id);
        const docSnap = storyRead.snap;
        if (!docSnap.exists) return jsonResponse(res, 404, { error: 'not_found' }, corsHeaders(req));
        return jsonResponse(res, 200, await storyResponse({
          user,
          story: { id: docSnap.id, ...docSnap.data(), __storyRef: storyRead.storyRef },
          language,
          level,
          trackLevel: resolvedTrack.level,
          theme,
          source: 'cache',
          context,
          identity,
          authorizedContext,
        }), corsHeaders(req));
      }

      // List: return one cached story per theme (a "browse" view).
      const themes = STORY_THEMES;
      const previews = await Promise.all(themes.map(async (theme) => {
        const cached = await fetchCachedStories({
          language,
          nativeLanguage,
          level,
          theme,
          ...identityFields,
        }, 1);
        if (!cached.length) {
          return { theme, available: false };
        }
        const story = cached[0];
        return {
          theme,
          available: true,
          id: story.id,
          title: story.title,
          summary: story.summary,
          characters: (story.characters || []).map((c) => ({ id: c.id, name: c.name, color: c.color })),
        };
      }));
      return jsonResponse(res, 200, { themes: previews, language, level }, corsHeaders(req));
    }

    if (req.method === 'POST') {
      const body = await readBody(req);
      // Profile (placement-test or onboarding-self-rated) is the source of
      // truth for level + language pair. Body still wins on the very first
      // call before onboarding finishes.
      const profile = await getProfile(user.uid);
      const resolved = await ensureLanguageTrack(user.uid, { level: body.level, targetLanguage: body.language, nativeLanguage: body.nativeLanguage }, {
        level: DEFAULT_LEVEL, targetLanguage: 'en', nativeLanguage: 'es',
    }, { profile, create: true, activate: false });
      const language = resolved.targetLanguage;
      const nativeLanguage = resolved.nativeLanguage;
      const level = resolved.level;
      const theme = STORY_THEMES.includes(body.theme) ? body.theme : 'cafe';
      const force = !!body.force;
      const authorizedContext = await resolveStoryCourseContext({
        user,
        language,
        trackLevel: resolved.level,
        context: body,
      });
      const identity = storyIdentity({
        language,
        nativeLanguage,
        level,
        theme,
        ...authorizedStoryIdentityFields(authorizedContext),
      });

      // Cache lookup unless `force`.
      if (!force) {
        const cached = await fetchCachedStories(identity);
        if (cached.length > 0) {
          const pick = pickRandom(cached);
          return jsonResponse(res, 200, await storyResponse({
            user, story: pick, language, nativeLanguage, level, trackLevel: resolved.level, theme, source: 'cache', context: body,
            identity,
            authorizedContext,
          }), corsHeaders(req));
        }
      }

      // Generate cap — each user can trigger at most N fresh generations / day.
      try {
        await consume({ uid: user.uid, bucket: 'story_generate_daily', limit: GENERATE_LIMIT_DAILY });
      } catch (e) {
        if (e instanceof RateLimitError) {
          return jsonResponse(res, 429, { error: 'rate_limited', bucket: 'story_generate_daily' }, corsHeaders(req));
        }
        throw e;
      }

      let generated;
      let docId;
      try {
        generated = await generateStory(identity);
        docId = await cacheStory({
          story: generated.story,
          ...identity,
          provider: generated.provider,
          model: generated.model,
        });
      } catch (e) {
        logError('story', 'generation_failed', {
          uid: user.uid,
          language,
          nativeLanguage,
          level,
          theme,
          err: e?.message || e,
        });
        return jsonResponse(res, 502, { error: 'story_unavailable', retryable: true }, corsHeaders(req));
      }

      return jsonResponse(res, 200, await storyResponse({
        user,
        story: { id: docId, ...generated.story, provider: generated.provider, model: generated.model },
        language,
        nativeLanguage,
        level,
        trackLevel: resolved.level,
        theme,
        source: 'generated',
        context: body,
        identity,
        authorizedContext,
      }), corsHeaders(req));
    }

    return jsonResponse(res, 405, { error: 'method_not_allowed' }, corsHeaders(req));
  } catch (err) {
    return handleError(err, req, res);
  }
}
