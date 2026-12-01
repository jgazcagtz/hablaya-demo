import { ALLOWED_LANGS } from './languages.js';
import { HABLAYA_LEVELS } from './levels.js';

function text(value, max = 600) {
  return typeof value === 'string' ? value.replace(/\s+/g, ' ').trim().slice(0, max) : '';
}

export function validateStoryQuality(story, identity = {}) {
  const issues = [];
  if (!story || typeof story !== 'object' || Array.isArray(story)) {
    return { ok: false, issues: ['story_not_object'], choiceSceneIndexes: [] };
  }
  if (!text(story.title, 160)) issues.push('title_missing');
  if (!text(story.summary, 360)) issues.push('summary_missing');

  const expected = {
    theme: text(identity.theme, 40),
    targetLanguage: text(identity.language || identity.targetLanguage, 16),
    nativeLanguage: text(identity.nativeLanguage, 16),
    level: text(identity.level, 8),
  };
  const actual = {
    theme: text(story.theme, 40),
    targetLanguage: text(story.targetLanguage, 16),
    nativeLanguage: text(story.nativeLanguage, 16),
    level: text(story.level, 8),
  };
  if (!actual.theme || (expected.theme && actual.theme !== expected.theme)) issues.push('theme_mismatch');
  if (!ALLOWED_LANGS.includes(actual.targetLanguage)
      || (expected.targetLanguage && actual.targetLanguage !== expected.targetLanguage)) issues.push('target_language_mismatch');
  if (!ALLOWED_LANGS.includes(actual.nativeLanguage)
      || actual.nativeLanguage === actual.targetLanguage
      || (expected.nativeLanguage && actual.nativeLanguage !== expected.nativeLanguage)) issues.push('native_language_mismatch');
  if (!HABLAYA_LEVELS.includes(actual.level)
      || (expected.level && actual.level !== expected.level)) issues.push('level_mismatch');

  const characters = Array.isArray(story.characters) ? story.characters : [];
  if (characters.length < 2 || characters.length > 4) issues.push('character_count');
  const characterIds = new Set();
  for (const character of characters) {
    const id = text(character?.id, 80);
    if (!id || characterIds.has(id) || !text(character?.name, 120)) issues.push('invalid_character');
    if (id) characterIds.add(id);
  }

  const scenes = Array.isArray(story.scenes) ? story.scenes : [];
  if (scenes.length < 6 || scenes.length > 10) issues.push('scene_count');
  const sceneIds = new Set();
  const choiceSceneIndexes = [];
  scenes.forEach((scene, sceneIndex) => {
    const id = text(scene?.id, 100);
    if (!id || sceneIds.has(id) || !text(scene?.title, 160)) issues.push(`invalid_scene:${sceneIndex}`);
    if (id) sceneIds.add(id);
    const dialogue = Array.isArray(scene?.dialogue) ? scene.dialogue : [];
    if (dialogue.length < 2 || dialogue.length > 8) issues.push(`dialogue_count:${sceneIndex}`);
    dialogue.forEach((line) => {
      const speaker = text(line?.characterId, 80);
      if (!text(line?.text, 500) || (speaker !== 'narrator' && !characterIds.has(speaker))) {
        issues.push(`invalid_dialogue:${sceneIndex}`);
      }
    });
    if (scene?.choice == null) return;
    choiceSceneIndexes.push(sceneIndex);
    const options = Array.isArray(scene.choice?.options) ? scene.choice.options : [];
    if (!text(scene.choice?.prompt, 300) || options.length < 2 || options.length > 3) {
      issues.push(`invalid_choice:${sceneIndex}`);
      return;
    }
    if (options.filter((option) => option?.correct === true).length !== 1) {
      issues.push(`choice_answer_count:${sceneIndex}`);
    }
    if (options.some((option) => !text(option?.text, 240) || !text(option?.feedback, 240))) {
      issues.push(`invalid_choice_option:${sceneIndex}`);
    }
  });
  if (choiceSceneIndexes.length < 2 || choiceSceneIndexes.length > 3) issues.push('choice_scene_count');

  const vocab = Array.isArray(story.vocab) ? story.vocab : [];
  if (vocab.length < 8 || vocab.length > 14) issues.push('vocab_count');
  if (vocab.some((item) => !text(item?.lemma, 120)
      || !text(item?.translation, 160)
      || !text(item?.partOfSpeech, 80))) issues.push('invalid_vocab');

  return { ok: issues.length === 0, issues: [...new Set(issues)], choiceSceneIndexes };
}

export function assertStoryQuality(story, identity = {}) {
  const quality = validateStoryQuality(story, identity);
  if (!quality.ok) {
    const error = new Error('invalid_story_generation');
    error.status = 502;
    error.issues = quality.issues;
    throw error;
  }
  return quality;
}

export const __storyQualityTest = { text };
