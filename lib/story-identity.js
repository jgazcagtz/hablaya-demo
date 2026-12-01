import { DEFAULT_LEVEL } from './levels.js';

export const STORY_REF_VERSION = 2;

export function safeStoryIdentityValue(value, fallback = '', max = 160) {
  const text = String(value || '')
    .trim()
    .replace(/[\u0000-\u001f\u007f]/g, '')
    .slice(0, max);
  return text || fallback;
}

export function storyIdentity({
  language,
  nativeLanguage,
  level,
  theme,
  topicId = '',
  dialect = '',
  script = '',
  contentVersion = '',
} = {}) {
  return {
    language: safeStoryIdentityValue(language, 'en', 16),
    nativeLanguage: safeStoryIdentityValue(nativeLanguage, 'und', 16),
    level: safeStoryIdentityValue(level, DEFAULT_LEVEL, 8),
    theme: safeStoryIdentityValue(theme, 'cafe', 40),
    topicId: safeStoryIdentityValue(topicId, '', 120),
    dialect: safeStoryIdentityValue(dialect, '', 80),
    script: safeStoryIdentityValue(script, '', 80),
    contentVersion: safeStoryIdentityValue(contentVersion, '', 80),
  };
}

function encodedIdentityPart(value, fallback) {
  return encodeURIComponent(safeStoryIdentityValue(value, fallback)).replace(/\./g, '%2E');
}

export function storyTupleId(identityInput = {}) {
  const identity = storyIdentity(identityInput);
  return [
    identity.language,
    identity.nativeLanguage,
    identity.level,
    identity.theme,
    identity.topicId || 'general',
    identity.dialect || 'default',
    identity.script || 'default',
    identity.contentVersion || 'legacy',
  ].map((value) => encodedIdentityPart(value, 'default')).join('__');
}

export function legacyStoryTupleId({ language, level, theme } = {}) {
  return `${safeStoryIdentityValue(language, 'en', 16)}_${safeStoryIdentityValue(level, DEFAULT_LEVEL, 8)}_${safeStoryIdentityValue(theme, 'cafe', 40)}`;
}

export function hasScopedStoryIdentity(identityInput = {}) {
  const identity = storyIdentity(identityInput);
  return Boolean(identity.topicId || identity.dialect || identity.script || identity.contentVersion);
}

export function storyDocumentPath(identityInput = {}, storyId = '') {
  const safeStoryId = safeStoryIdentityValue(storyId, '', 160);
  if (!safeStoryId || safeStoryId.includes('/')) return '';
  return `storyTemplates/${storyTupleId(identityInput)}/items/${safeStoryId}`;
}

export function legacyStoryDocumentPath(identityInput = {}, storyId = '') {
  const safeStoryId = safeStoryIdentityValue(storyId, '', 160);
  if (!safeStoryId || safeStoryId.includes('/')) return '';
  return `storyTemplates/${legacyStoryTupleId(identityInput)}/items/${safeStoryId}`;
}

export function createStoryRef(identityInput = {}, storyId = '') {
  const identity = storyIdentity(identityInput);
  const path = storyDocumentPath(identity, storyId);
  if (!path) return null;
  return {
    version: STORY_REF_VERSION,
    storyId: safeStoryIdentityValue(storyId, '', 160),
    tupleId: storyTupleId(identity),
    path,
    identity,
  };
}

export function createLegacyStoryRef(identityInput = {}, storyId = '') {
  const identity = storyIdentity(identityInput);
  const path = legacyStoryDocumentPath(identity, storyId);
  if (!path) return null;
  return {
    version: 1,
    storyId: safeStoryIdentityValue(storyId, '', 160),
    tupleId: legacyStoryTupleId(identity),
    path,
    identity,
  };
}

export function trustedStoryRef(value, { storyId = '', language = '' } = {}) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const identity = storyIdentity(value.identity || {});
  const version = Number(value.version);
  const expected = version === 1
    ? createLegacyStoryRef(identity, value.storyId)
    : createStoryRef(identity, value.storyId);
  if (!expected || ![1, STORY_REF_VERSION].includes(version)) return null;
  if (value.path !== expected.path || value.tupleId !== expected.tupleId) return null;
  if (storyId && expected.storyId !== safeStoryIdentityValue(storyId, '', 160)) return null;
  if (language && identity.language !== safeStoryIdentityValue(language, '', 16)) return null;
  return expected;
}
