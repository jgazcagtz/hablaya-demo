// Stable, route-safe course context shared by every learner activity.
//
// The canonical object uses descriptive field names. Route params keep the
// app's existing `lang` convention so old deep links remain valid. Parsers
// accept both forms, including the shorter aliases used by early prototypes.
//
// @typedef {Object} CourseContextV3
// @property {string=} targetLanguage
// @property {string=} nativeLanguage
// @property {string=} level
// @property {string=} chapterId
// @property {string=} topicId
// @property {string=} lessonId
// @property {string=} contentId
// @property {string=} contentVersion
// @property {string=} questStep
// @property {string=} courseRunId
// @property {string=} source
// @property {string=} dialect
// @property {string=} script
// @property {string=} returnTo
// @property {string=} canDoId
// @property {string=} outcomeId
// @property {string=} missionId

const FIELD_DEFS = Object.freeze([
  { key: 'targetLanguage', out: 'lang', aliases: ['targetLanguage', 'language', 'lang', 'target'], max: 16 },
  { key: 'nativeLanguage', out: 'nativeLanguage', aliases: ['nativeLanguage', 'native'], max: 16 },
  { key: 'level', out: 'level', aliases: ['level', 'cefrLevel'], max: 8 },
  { key: 'chapterId', out: 'chapterId', aliases: ['chapterId', 'chapter'], max: 120 },
  // `topic` is intentionally not an alias: Cafe uses it for learner-written
  // display text, which must never be mistaken for a curriculum identifier.
  { key: 'topicId', out: 'topicId', aliases: ['topicId'], max: 120 },
  { key: 'lessonId', out: 'lessonId', aliases: ['lessonId', 'lesson'], max: 120 },
  { key: 'lessonAttemptId', out: 'lessonAttemptId', aliases: ['lessonAttemptId'], max: 120 },
  { key: 'contentId', out: 'contentId', aliases: ['contentId', 'content'], max: 160 },
  { key: 'contentVersion', out: 'contentVersion', aliases: ['contentVersion', 'version'], max: 80 },
  { key: 'questStep', out: 'questStep', aliases: ['questStep', 'quest'], max: 80 },
  { key: 'courseRunId', out: 'courseRunId', aliases: ['courseRunId', 'run'], max: 180 },
  { key: 'source', out: 'source', aliases: ['source', 'courseSource'], max: 80 },
  { key: 'dialect', out: 'dialect', aliases: ['dialect', 'variant'], max: 80 },
  { key: 'script', out: 'script', aliases: ['script', 'writingSystem'], max: 80 },
  { key: 'returnTo', out: 'returnTo', aliases: ['returnTo', 'return'], max: 640 },
  // Kept because the current Topic Quest authorization contract still uses it.
  { key: 'canDoId', out: 'canDoId', aliases: ['canDoId', 'canDo'], max: 120 },
  // Canonical learning and transfer identifiers are additive. Keep authored
  // success-criteria copy in the authoritative lesson payload, not in URLs.
  { key: 'outcomeId', out: 'outcomeId', aliases: ['outcomeId', 'learningOutcomeId'], max: 120 },
  { key: 'missionId', out: 'missionId', aliases: ['missionId'], max: 120 },
]);

const KNOWN_PARAM_NAMES = new Set(FIELD_DEFS.flatMap((field) => field.aliases));

function cleanValue(value, max) {
  if (value === undefined || value === null) return '';
  return String(value).trim().slice(0, max);
}

function queryFromString(value) {
  const raw = String(value || '').trim();
  if (!raw) return new URLSearchParams();
  if (raw.startsWith('#')) {
    const queryAt = raw.indexOf('?');
    return new URLSearchParams(queryAt >= 0 ? raw.slice(queryAt + 1) : '');
  }
  const queryAt = raw.indexOf('?');
  const query = queryAt >= 0 ? raw.slice(queryAt + 1) : raw.replace(/^\?/, '');
  return new URLSearchParams(query.split('#')[0]);
}

function sourceAccessor(input) {
  if (input instanceof URLSearchParams) {
    return (name) => input.get(name);
  }
  if (typeof input === 'string') {
    const params = queryFromString(input);
    return (name) => params.get(name);
  }
  const object = input && typeof input === 'object' ? input : {};
  return (name) => object[name];
}

/**
 * Parse route params, API-shaped objects, or query strings into CourseContextV3.
 * Empty values are omitted so spreading the result never erases valid defaults.
 */
export function parseCourseContextV3(input = {}) {
  const get = sourceAccessor(input);
  const context = {};
  for (const field of FIELD_DEFS) {
    let raw;
    for (const alias of field.aliases) {
      raw = get(alias);
      if (raw !== undefined && raw !== null && String(raw).trim() !== '') break;
    }
    const value = cleanValue(raw, field.max);
    if (value) context[field.key] = value;
  }
  return context;
}

/**
 * Merge any number of route/query/object contexts. Later non-empty values win.
 * Supplying an empty value deliberately does not destroy an earlier pointer.
 */
export function mergeCourseContextV3(...inputs) {
  return inputs.reduce((merged, input) => ({
    ...merged,
    ...parseCourseContextV3(input),
  }), {});
}

/**
 * Keep learner settings while deliberately dropping every course/activity
 * pointer. Use this when a target-language transition cannot prove that the
 * previous lesson identifiers have an authoritative equivalent.
 */
export function detachCourseBindingV3(input = {}, overrides = {}) {
  const normalized = mergeCourseContextV3(input, overrides);
  return parseCourseContextV3({
    targetLanguage: normalized.targetLanguage,
    nativeLanguage: normalized.nativeLanguage,
    level: normalized.level,
    source: normalized.source,
  });
}

/**
 * Return a plain object ready for router.navigate(name, params).
 * `extraParams` may contain non-course route fields such as `theme` or `id`.
 */
export function courseContextParamsV3(context = {}, extraParams = {}) {
  const normalized = parseCourseContextV3(context);
  const params = {};
  for (const field of FIELD_DEFS) {
    const value = cleanValue(normalized[field.key], field.max);
    if (value) params[field.out] = value;
  }
  for (const [key, raw] of Object.entries(extraParams || {})) {
    if (raw === undefined || raw === null || raw === '') continue;
    params[key] = String(raw);
  }
  return params;
}

/**
 * Serialize in a deterministic field order for cache keys, tests, and links.
 */
export function serializeCourseContextV3(context = {}) {
  return new URLSearchParams(courseContextParamsV3(context)).toString();
}

function splitTarget(target) {
  const raw = String(target || '');
  if (raw.startsWith('#')) {
    const queryAt = raw.indexOf('?');
    return {
      base: queryAt >= 0 ? raw.slice(0, queryAt) : raw,
      query: queryAt >= 0 ? raw.slice(queryAt + 1) : '',
      suffix: '',
    };
  }
  const hashAt = raw.indexOf('#');
  const beforeHash = hashAt >= 0 ? raw.slice(0, hashAt) : raw;
  const suffix = hashAt >= 0 ? raw.slice(hashAt) : '';
  const queryAt = beforeHash.indexOf('?');
  return {
    base: queryAt >= 0 ? beforeHash.slice(0, queryAt) : beforeHash,
    query: queryAt >= 0 ? beforeHash.slice(queryAt + 1) : '',
    suffix,
  };
}

/**
 * Append/replace CourseContextV3 on a hash route or URL without discarding
 * unrelated params. Context fields win over stale values already in the URL.
 */
export function appendCourseContextV3(target, context = {}, extraParams = {}) {
  const { base, query, suffix } = splitTarget(target);
  const params = new URLSearchParams(query);
  const routeParams = courseContextParamsV3(context, extraParams);
  for (const field of FIELD_DEFS) {
    if (!(field.out in routeParams)) continue;
    for (const alias of field.aliases) {
      if (alias !== field.out) params.delete(alias);
    }
  }
  for (const [key, value] of Object.entries(routeParams)) params.set(key, value);
  const serialized = params.toString();
  return `${base}${serialized ? `?${serialized}` : ''}${suffix}`;
}

/**
 * Resolve a trusted in-app return route. The context is retained, while the
 * consumed returnTo pointer is removed to avoid a back-navigation loop.
 */
export function resolveCourseReturnV3(context = {}, fallbackName = 'practice', fallbackParams = {}) {
  const normalized = parseCourseContextV3(context);
  const inherited = { ...normalized };
  delete inherited.returnTo;

  const raw = normalized.returnTo || '';
  const routeText = raw.replace(/^#/, '');
  const [candidateName, query = ''] = routeText.split('?');
  const name = /^[a-z][a-z0-9_-]{0,39}$/i.test(candidateName || '')
    ? candidateName
    : fallbackName;
  const returnParams = name === candidateName
    ? Object.fromEntries(new URLSearchParams(query))
    : fallbackParams;
  delete returnParams.returnTo;
  delete returnParams.return;
  return {
    name,
    params: {
      ...courseContextParamsV3(inherited),
      ...returnParams,
    },
  };
}

export function isCourseContextParam(name) {
  return KNOWN_PARAM_NAMES.has(String(name || ''));
}

// Kept: courseContextParams (api/next-action.js). The other short aliases
// from the V2 contract had no remaining call sites and were removed.
