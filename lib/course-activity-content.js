import { buildCoursePackV3, buildLocaleOverlaysV3 } from './course-v3.js';
import { HABLAYA_LEVELS } from './levels.js';
import { ALLOWED_LANGS } from './languages.js';

function cleanText(value, max = 240) {
  return String(value || '').replace(/\s+/g, ' ').trim().slice(0, max);
}

function comparable(value) {
  return cleanText(value)
    .normalize('NFKC')
    .toLocaleLowerCase()
    .replace(/[\p{P}\p{S}\s]+/gu, ' ')
    .trim();
}

function usefulPhrase(value) {
  const text = cleanText(value);
  if (!text) return false;
  const units = text.match(/[\p{L}\p{N}]+(?:['’\-][\p{L}\p{N}]+)*/gu) || [];
  // A course-credit phrase must be an utterance, not an isolated vocabulary
  // token that happened to contain four characters. Scripts that normally do
  // not use spaces still need enough substance to represent a short phrase.
  const noSpaceScript = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/u.test(text);
  return units.length >= 2 || (units.length === 1 && noSpaceScript && [...text].length >= 4);
}

let localeOverlayCache = null;

function courseLocaleChapter(targetLanguage, nativeLanguage, topicId) {
  if (!targetLanguage || !nativeLanguage || targetLanguage === nativeLanguage) return null;
  if (!localeOverlayCache) localeOverlayCache = buildLocaleOverlaysV3();
  const overlay = localeOverlayCache.find((item) => (
    item.targetLanguage === targetLanguage && item.nativeLanguage === nativeLanguage
  ));
  const chapter = overlay?.chapters?.find((item) => item.chapterId === topicId) || null;
  return chapter && chapter.glossary && Object.keys(chapter.glossary).length ? chapter : null;
}

export function coursePhraseCandidates({ language, level, topicId, limit = 16 } = {}) {
  if (!ALLOWED_LANGS.includes(language) || !HABLAYA_LEVELS.includes(level) || !topicId) return [];
  let pack;
  try {
    pack = buildCoursePackV3({ language, level });
  } catch {
    return [];
  }
  const chapter = pack.chapters?.find((item) => item.topicId === topicId);
  if (!chapter) return [];
  const groups = {
    production: [],
    listening: [],
    examples: [],
  };
  const add = (id, text, kind) => {
    const normalized = cleanText(text);
    if (!usefulPhrase(normalized)) return;
    const group = kind === 'production_model'
      ? groups.production
      : kind.startsWith('listening')
        ? groups.listening
        : groups.examples;
    group.push({
      id: String(id || `${topicId}-${kind}-${group.length + 1}`).slice(0, 120),
      text: normalized,
      category: 'course_phrase',
      difficulty: level,
      topicId,
      contentBinding: {
        kind,
        topicId,
        level,
        language,
        contentVersion: pack.contentVersion,
      },
    });
  };

  add(
    `${chapter.productionTask?.id || topicId}:model`,
    chapter.productionTask?.assessment?.modelResponse || chapter.productionTask?.assessment?.answer,
    'production_model',
  );
  for (const item of chapter.listenings || []) {
    for (const turn of item.turns || []) add(`${item.id}:${turn.id || groups.listening.length}`, turn.text, 'listening_turn');
    if (!(item.turns || []).length) add(item.id, item.spokenText || item.audioText || item.transcript, 'listening');
  }
  for (const item of chapter.vocabulary || []) {
    add(`${item.id}:example`, item.example, 'vocabulary_example');
  }

  const seen = new Set();
  const candidates = [];
  const maxGroupLength = Math.max(...Object.values(groups).map((items) => items.length), 0);
  for (let index = 0; index < maxGroupLength; index += 1) {
    for (const group of [groups.production, groups.listening, groups.examples]) {
      if (group[index]) candidates.push(group[index]);
    }
  }
  return candidates.filter((item) => {
    const key = comparable(item.text);
    if (!key || seen.has(key)) return false;
    seen.add(key);
    return true;
  }).slice(0, Math.max(1, Math.min(32, Number(limit) || 16)));
}

export function coursePhraseBinding({ text, language, level, topicId } = {}) {
  const expected = comparable(text);
  if (!expected) return null;
  return coursePhraseCandidates({ language, level, topicId, limit: 32 })
    .find((item) => comparable(item.text) === expected)?.contentBinding || null;
}

export function courseVocabularyCandidates({ language, nativeLanguage, level, topicId, limit = 8 } = {}) {
  if (!ALLOWED_LANGS.includes(language)
      || !ALLOWED_LANGS.includes(nativeLanguage)
      || language === nativeLanguage
      || !HABLAYA_LEVELS.includes(level)
      || !topicId) return [];
  let pack;
  try {
    pack = buildCoursePackV3({ language, level });
  } catch {
    return [];
  }
  const chapter = pack.chapters?.find((item) => item.topicId === topicId);
  const localeChapter = courseLocaleChapter(language, nativeLanguage, topicId);
  if (!chapter || !localeChapter) return [];
  const glossary = localeChapter.glossary || {};
  return (chapter.vocabulary || [])
    .map((item) => ({ item, translation: cleanText(glossary[item.surface], 240) }))
    .filter(({ item, translation }) => (
      cleanText(item.surface) && cleanText(item.example || item.audioText) && translation
    ))
    .map(({ item, translation }) => ({
      id: item.id,
      answer: cleanText(item.surface, 120),
      prompt: translation,
      sentence: cleanText(item.example || item.audioText, 300),
      nativeTranslation: translation,
      explanation: cleanText(item.partOfSpeech, 120),
      difficulty: level,
      source: 'course',
      contentBinding: {
        kind: 'vocabulary',
        contentId: item.id,
        topicId,
        level,
        language,
        contentVersion: pack.contentVersion,
      },
    }))
    .slice(0, Math.max(1, Math.min(16, Number(limit) || 8)));
}

export const __courseActivityContentTest = { comparable, usefulPhrase };
