import {
  COURSE_V3_EXPECTED_COUNTS,
  COURSE_V3_LESSON_BLUEPRINTS,
  COURSE_V3_LESSON_KINDS,
  COURSE_V3_REVIEW_STATUSES,
} from '../content/course-v3/catalog-blueprints.js';
import {
  courseLanguageProfile,
  validateCourseLanguageProfiles,
} from './course-language-profiles.js';
import {
  COURSE_V3_CATALOG_VERSION,
  COURSE_V3_SCHEMA,
  buildLocaleOverlaysV3,
  privateAssessmentBundleV3,
  publicCoursePackV3,
} from './course-v3.js';
import { topicsForLevel } from './curriculum.js';
import {
  COURSE_V3_RELEASE_TIERS,
  DEFAULT_COURSE_V3_RELEASE_TIER,
} from './course-v3-access.js';
import { ALLOWED_LANGS } from './languages.js';
import { HABLAYA_LEVELS } from './levels.js';
import {
  COURSE_DIALOGUE_MAX_SPEAKERS,
  spokenTextFromTurns,
} from './course-audio.js';
import {
  EN_ES_AUTHENTIC_READINGS_FOUNDATION,
} from '../content/course-v3/en-es-authentic-readings-foundation.js';
import {
  EN_ES_AUTHENTIC_READINGS_ADVANCED,
} from '../content/course-v3/en-es-authentic-readings-advanced.js';
import {
  EN_ES_AUTHENTIC_LISTENINGS_FOUNDATION,
} from '../content/course-v3/en-es-authentic-listenings-foundation.js';
import {
  EN_ES_AUTHENTIC_LISTENINGS_ADVANCED,
} from '../content/course-v3/en-es-authentic-listenings-advanced.js';

import {
  EN_ES_LEXICAL_EXAMPLES_FOUNDATION,
} from '../content/course-v3/en-es-lexical-examples-foundation.js';
import {
  EN_ES_LEXICAL_EXAMPLES_INTERMEDIATE,
} from '../content/course-v3/en-es-lexical-examples-intermediate.js';
import {
  EN_ES_LEXICAL_EXAMPLES_ADVANCED,
} from '../content/course-v3/en-es-lexical-examples-advanced.js';

const EN_ES_STATIC_LEXICAL_EXAMPLES = Object.freeze({
  ...EN_ES_LEXICAL_EXAMPLES_FOUNDATION,
  ...EN_ES_LEXICAL_EXAMPLES_INTERMEDIATE,
  ...EN_ES_LEXICAL_EXAMPLES_ADVANCED,
});
const PRIVATE_KEY_PATTERN = /^(assessment|answer|answers|answerKey|acceptedAnswers|rubric|rubricKey|modelResponse|modelResponseKey|modelResponses|misconceptionFeedback|misconceptionFeedbackKey|privateNotes|audioProduction|audioReview|voiceId|voiceIds|voiceProfileKey|voiceProfileKeys|providerVoiceId|providerVoiceIds|providerMetadata)$/;
const REQUIRED_MODALITIES = Object.freeze(['reading', 'listening', 'speaking', 'writing']);
const LEXICAL_RANGES = Object.freeze({
  A0: Object.freeze({ min: 28, max: 32 }),
  A1: Object.freeze({ min: 28, max: 32 }),
  A2: Object.freeze({ min: 28, max: 32 }),
  B1: Object.freeze({ min: 16, max: 20 }),
  B2: Object.freeze({ min: 16, max: 20 }),
  C1: Object.freeze({ min: 16, max: 20 }),
  C2: Object.freeze({ min: 16, max: 20 }),
});
const ALLOWED_LICENSES = new Set([
  'proprietary',
  'cc0',
  'cc-by',
  'cc-by-sa',
  'public-domain',
]);
const CULTURAL_AUTOMATION_CLAIM = /cultur(?:e|al).*(?:accur|valid|verif|approv|certif)/i;
const ENGLISH_TEMPLATE = /\bI can\b|\bVocabulary and form\b|\bDiscover\b|\bMaster\b/i;
const SCRIPT_PATTERNS = Object.freeze({
  latin: /\p{Script=Latin}/u,
  hiragana: /\p{Script=Hiragana}/u,
  katakana: /\p{Script=Katakana}/u,
  kanji: /\p{Script=Han}/u,
  simplified: /\p{Script=Han}/u,
  traditional: /\p{Script=Han}/u,
  pinyin: /\p{Script=Latin}/u,
  hangul: /\p{Script=Hangul}/u,
  arabic: /\p{Script=Arabic}/u,
  devanagari: /\p{Script=Devanagari}/u,
  cyrillic: /\p{Script=Cyrillic}/u,
});

function countCatalog(catalog, overlays) {
  const chapters = catalog.flatMap((pack) => pack.chapters || []);
  return {
    packs: catalog.length,
    chapters: chapters.length,
    lessons: chapters.reduce((sum, chapter) => sum + (chapter.lessons?.length || 0), 0),
    readings: chapters.reduce((sum, chapter) => sum + (chapter.readings?.length || 0), 0),
    listenings: chapters.reduce((sum, chapter) => sum + (chapter.listenings?.length || 0), 0),
    localeOverlays: overlays.length,
    vocabularyItems: chapters.reduce((sum, chapter) => sum + (chapter.vocabulary?.length || 0), 0),
  };
}

export function courseV3ExpectedCountsForLanguages(
  targetLanguages = ALLOWED_LANGS,
  overlayPairs,
) {
  const languageCount = Array.isArray(targetLanguages) ? targetLanguages.length : 0;
  const overlayCount = Array.isArray(overlayPairs)
    ? overlayPairs.length
    : languageCount * Math.max(0, ALLOWED_LANGS.length - 1);
  const foundationAssetsPerChapter = 4;
  const upperAssetsPerChapter = 2;
  const foundationLevels = ['A0', 'A1', 'A2'].length;
  const upperLevels = HABLAYA_LEVELS.length - foundationLevels;
  const assetsPerLevelChapter = (
    foundationLevels * foundationAssetsPerChapter
    + upperLevels * upperAssetsPerChapter
  );
  return {
    packs: languageCount * HABLAYA_LEVELS.length,
    chapters: languageCount * HABLAYA_LEVELS.length * 6,
    lessons: languageCount * HABLAYA_LEVELS.length * 6 * COURSE_V3_LESSON_KINDS.length,
    readings: languageCount * 6 * assetsPerLevelChapter,
    listenings: languageCount * 6 * assetsPerLevelChapter,
    localeOverlays: overlayCount,
  };
}

function walkPrivateKeys(value, path = '', issues = []) {
  if (Array.isArray(value)) {
    value.forEach((item, index) => walkPrivateKeys(item, `${path}[${index}]`, issues));
    return issues;
  }
  if (!value || typeof value !== 'object') return issues;
  for (const [key, item] of Object.entries(value)) {
    const childPath = path ? `${path}.${key}` : key;
    if (PRIVATE_KEY_PATTERN.test(key)) issues.push(childPath);
    walkPrivateKeys(item, childPath, issues);
  }
  return issues;
}

function reviewIssues(
  review,
  label,
  strictRelease,
  releaseTier = DEFAULT_COURSE_V3_RELEASE_TIER,
) {
  const issues = [];
  if (!review || !COURSE_V3_REVIEW_STATUSES.includes(review.status)) {
    issues.push(`${label}:invalid_review_status`);
    return issues;
  }
  for (const check of Array.isArray(review.automatedChecks) ? review.automatedChecks : []) {
    if (CULTURAL_AUTOMATION_CLAIM.test(String(check || ''))) {
      issues.push(`${label}:automated_check_cannot_verify_cultural_claims`);
      break;
    }
  }
  if (strictRelease) {
    if (releaseTier === 'ai_beta') {
      if (!['automated_pass', 'linguist_reviewed', 'published'].includes(review.status)) {
        issues.push(`${label}:not_ai_beta_ready`);
      }
      if (review.releaseChannel !== 'ai_authored_beta') {
        issues.push(`${label}:missing_ai_beta_release_channel`);
      }
      if (['linguist_reviewed', 'published'].includes(review.status)
        && !String(review.linguistReviewedBy || '').trim()) {
        issues.push(`${label}:missing_linguist_reviewer`);
      }
      if (review.status === 'published' && !String(review.publishedBy || '').trim()) {
        issues.push(`${label}:missing_publisher`);
      }
    } else {
      if (review.status !== 'published') issues.push(`${label}:not_published`);
      if (!String(review.linguistReviewedBy || '').trim()) issues.push(`${label}:missing_linguist_reviewer`);
      if (!String(review.publishedBy || '').trim()) issues.push(`${label}:missing_publisher`);
    }
  }
  return issues;
}

function sameValues(left, right) {
  return JSON.stringify(left) === JSON.stringify(right);
}

function provenanceIssues(
  provenance,
  label,
  strictRelease = false,
  releaseTier = DEFAULT_COURSE_V3_RELEASE_TIER,
) {
  const issues = [];
  if (!provenance || typeof provenance !== 'object') {
    issues.push(`${label}:missing_provenance`);
    return issues;
  }
  if (!String(provenance.owner || '').trim()) issues.push(`${label}:missing_provenance_owner`);
  if (!String(provenance.source || '').trim()) issues.push(`${label}:missing_provenance_source`);
  const license = String(provenance.license || '').trim().toLowerCase();
  if (!license) issues.push(`${label}:missing_license`);
  else if (!ALLOWED_LICENSES.has(license)) issues.push(`${label}:unsupported_license_${license}`);
  if (strictRelease
    && releaseTier === 'ai_beta'
    && !String(provenance.authoringDisclosure || '').trim()) {
    issues.push(`${label}:missing_ai_beta_authoring_disclosure`);
  }
  return issues;
}

function profileConsistencyIssues(pack, profile, label) {
  const issues = [];
  if (!profile) {
    issues.push(`${label}:missing_language_profile`);
    return issues;
  }
  if (pack.profileId !== `${pack.language}@${profile.version}`) {
    issues.push(`${label}:profile_id_mismatch`);
  }
  if (!profile.dialects.includes(pack.defaultDialect)) {
    issues.push(`${label}:default_dialect_not_in_profile`);
  }
  const packScripts = (pack.scripts || []).map(({ id, direction, primary }) => ({
    id,
    direction,
    primary: Boolean(primary),
  }));
  const profileScripts = profile.scripts.map(({ id, direction, primary }) => ({
    id,
    direction,
    primary: Boolean(primary),
  }));
  if (!sameValues(packScripts, profileScripts)) issues.push(`${label}:script_profile_mismatch`);
  if (profile.rtl !== packScripts.some((script) => script.direction === 'rtl')) {
    issues.push(`${label}:rtl_direction_mismatch`);
  }
  const focus = pack.languageFocus || {};
  if (!sameValues(focus.scripts, profile.scripts.map((script) => script.id))) {
    issues.push(`${label}:language_focus_script_mismatch`);
  }
  if (!sameValues(focus.dialects, [...profile.dialects])) {
    issues.push(`${label}:language_focus_dialect_mismatch`);
  }
  if (!sameValues(focus.registers, [...profile.registers])) {
    issues.push(`${label}:language_focus_register_mismatch`);
  }
  return issues;
}

function modalityIssues(chapter, label) {
  const issues = [];
  const targets = new Set(chapter.skillTargets || []);
  for (const modality of REQUIRED_MODALITIES) {
    if (!targets.has(modality)) issues.push(`${label}:missing_modality_${modality}`);
  }
  const masteryModalities = new Set(chapter.masteryCheck?.requiredModalities || []);
  if (Number(chapter.masteryCheck?.threshold) < 0.8) {
    issues.push(`${label}:mastery_threshold_below_80_percent`);
  }
  for (const modality of REQUIRED_MODALITIES) {
    if (!masteryModalities.has(modality)) {
      issues.push(`${label}:mastery_missing_modality_${modality}`);
    }
  }
  if (!String(chapter.productionTask?.speakingPromptKey || '').trim()) {
    issues.push(`${label}:missing_speaking_task`);
  }
  if (!String(chapter.productionTask?.writingPromptKey || '').trim()) {
    issues.push(`${label}:missing_writing_task`);
  }
  if (!String(chapter.productionTask?.interactionPromptKey || '').trim()) {
    issues.push(`${label}:missing_interaction_task`);
  }
  const lessons = Array.isArray(chapter.lessons) ? chapter.lessons : [];
  for (const kind of COURSE_V3_LESSON_KINDS) {
    const lesson = lessons.find((item) => item?.kind === kind);
    if (!lesson) continue;
    for (const skill of COURSE_V3_LESSON_BLUEPRINTS[kind]?.skills || []) {
      if (!(lesson.skills || []).includes(skill)) {
        issues.push(`${label}:${lesson.id}:missing_blueprint_skill_${skill}`);
      }
    }
  }
  return issues;
}

function vocabularyIssues(chapter, pack, label, strictRelease) {
  const issues = [];
  const range = LEXICAL_RANGES[pack.level];
  const vocabulary = Array.isArray(chapter.vocabulary) ? chapter.vocabulary : [];
  if (!range) {
    issues.push(`${label}:missing_lexical_range`);
    return issues;
  }
  if (vocabulary.length < range.min) issues.push(`${label}:vocabulary_below_min_${range.min}`);
  if (vocabulary.length > range.max) issues.push(`${label}:vocabulary_above_max_${range.max}`);
  const knownRefs = new Set([
    ...(chapter.readings || []).map((asset) => asset.id),
    ...(chapter.listenings || []).map((asset) => asset.id),
    ...(chapter.lessons || []).map((lesson) => lesson.id),
    chapter.productionTask?.id,
    chapter.masteryCheck?.id,
  ].filter(Boolean));
  const expectedFirstSeen = `${pack.language}-${chapter.topicId}-vocabulary_form`;
  vocabulary.forEach((item, index) => {
    const itemLabel = `${label}:${item?.id || `vocabulary-${index + 1}`}`;
    const ordinal = String(index + 1).padStart(2, '0');
    const expectedId = `${pack.language}-${chapter.topicId}-vocab-${ordinal}`;
    if (item?.id !== expectedId) issues.push(`${itemLabel}:unstable_vocabulary_id`);
    if (item?.conceptId !== `${chapter.topicId}:${ordinal}`) {
      issues.push(`${itemLabel}:unstable_concept_id`);
    }
    if (item?.order !== index + 1) issues.push(`${itemLabel}:unstable_vocabulary_order`);
    if (item?.language !== pack.language || item?.level !== pack.level
      || item?.chapterId !== chapter.topicId) {
      issues.push(`${itemLabel}:scope_mismatch`);
    }
    if (item?.contentVersion !== pack.contentVersion) {
      issues.push(`${itemLabel}:content_version_mismatch`);
    }
    if (item?.firstSeenIn !== expectedFirstSeen) {
      issues.push(`${itemLabel}:invalid_first_seen`);
    }
    const recycled = Array.isArray(item?.recycledIn) ? item.recycledIn : [];
    if (recycled.length !== new Set(recycled).size) issues.push(`${itemLabel}:duplicate_recycling_ref`);
    for (const ref of recycled) {
      if (!knownRefs.has(ref)) issues.push(`${itemLabel}:unknown_recycling_ref_${ref}`);
    }
    if (!recycled.some((ref) => (chapter.readings || []).some((asset) => asset.id === ref))) {
      issues.push(`${itemLabel}:missing_reading_recycling`);
    }
    if (!recycled.some((ref) => (chapter.listenings || []).some((asset) => asset.id === ref))) {
      issues.push(`${itemLabel}:missing_listening_recycling`);
    }
    if (!recycled.includes(chapter.masteryCheck?.id)
      && !recycled.includes(`${pack.language}-${chapter.topicId}-mastery`)) {
      issues.push(`${itemLabel}:missing_review_recycling`);
    }
    if (strictRelease) {
      const productionRefs = new Set([
        chapter.productionTask?.id,
        `${pack.language}-${chapter.topicId}-production`,
      ]);
      if (!recycled.some((ref) => productionRefs.has(ref))) {
        issues.push(`${itemLabel}:missing_production_recycling`);
      }
    }
  });
  return issues;
}

function listeningContractIssues(asset, pack, profile, label, strictRelease, published) {
  const issues = [];
  const durationTarget = Number(asset?.durationTargetSeconds);
  const min = Number(asset?.durationBoundsSeconds?.minSeconds);
  const max = Number(asset?.durationBoundsSeconds?.maxSeconds);
  if (!Number.isFinite(durationTarget) || !Number.isFinite(min) || !Number.isFinite(max)
    || durationTarget < min || durationTarget > max) {
    issues.push(`${label}:listening_target_out_of_bounds`);
  }
  if (!profile?.dialects.includes(asset?.dialect)) issues.push(`${label}:dialect_not_in_profile`);
  if (asset?.voicePolicy?.language !== pack.language) issues.push(`${label}:voice_language_mismatch`);
  if (asset?.voicePolicy?.dialect !== asset?.dialect) issues.push(`${label}:voice_dialect_mismatch`);
  if (['en', 'es'].includes(pack.language)) {
    const mode = asset?.mode;
    const speakers = Array.isArray(asset?.speakers) ? asset.speakers : [];
    const turns = Array.isArray(asset?.turns) ? asset.turns : [];
    const speakerIds = new Set(speakers.map((speaker) => String(speaker?.id || '')).filter(Boolean));
    if (mode !== 'dialogue' && mode !== 'narration') issues.push(`${label}:invalid_audio_mode`);
    if (!speakers.length) issues.push(`${label}:missing_dialogue_speakers`);
    if (!turns.length) issues.push(`${label}:missing_dialogue_turns`);
    if (speakerIds.size !== speakers.length) issues.push(`${label}:duplicate_dialogue_speaker_id`);
    if (speakers.length > COURSE_DIALOGUE_MAX_SPEAKERS) {
      issues.push(`${label}:dialogue_speaker_limit_exceeded`);
    }
    for (const turn of turns) {
      const turnLabel = `${label}:${turn?.id || 'unknown-turn'}`;
      if (!speakerIds.has(String(turn?.speakerId || ''))) {
        issues.push(`${turnLabel}:unknown_dialogue_speaker`);
      }
      const text = String(turn?.text || '').trim();
      if (!text) issues.push(`${turnLabel}:missing_dialogue_text`);
      const spokenLabel = speakers.find((speaker) => (
        text.toLocaleLowerCase(pack.language).startsWith(
          `${String(speaker?.label || '').trim().toLocaleLowerCase(pack.language)}:`,
        )
      ));
      if (spokenLabel) issues.push(`${turnLabel}:spoken_role_label`);
    }
    const spokenText = spokenTextFromTurns(turns);
    if (!spokenText || spokenText !== String(asset?.spokenText || '').trim()) {
      issues.push(`${label}:spoken_text_mismatch`);
    }
    if (spokenText !== String(asset?.audioText || '').trim()) {
      issues.push(`${label}:audio_text_mismatch`);
    }
    if (asset?.voicePolicy?.mode !== mode
      || asset?.voicePolicy?.selection !== 'configured_course_voice_profiles') {
      issues.push(`${label}:invalid_course_voice_policy`);
    }
  }
  if (asset?.transcriptPolicy?.initial !== 'hidden'
    || !Number.isInteger(asset?.transcriptPolicy?.revealAfterAttempts)
    || asset.transcriptPolicy.revealAfterAttempts < 1
    || asset?.transcriptPolicy?.learnerCanReveal !== true) {
    issues.push(`${label}:invalid_transcript_reveal_policy`);
  }
  const shouldChunk = durationTarget > 60;
  if (asset?.ttsPolicy?.sentenceChunked !== shouldChunk) {
    issues.push(`${label}:sentence_chunking_mismatch`);
  }
  if (asset?.ttsPolicy?.continuityKey !== asset?.id) {
    issues.push(`${label}:invalid_tts_continuity_key`);
  }
  if (strictRelease && published) {
    const alignment = asset?.transcriptAlignment;
    if (!alignment || alignment.schema !== 'TranscriptAudioAlignmentV3'
      || alignment.status !== 'verified') {
      issues.push(`${label}:missing_verified_transcript_alignment`);
    } else {
      if (alignment.contentVersion !== asset.contentVersion) {
        issues.push(`${label}:alignment_content_version_mismatch`);
      }
      if (!String(alignment.checkedBy || '').trim()) {
        issues.push(`${label}:alignment_missing_reviewer`);
      }
      if (!String(alignment.transcriptHash || '').trim()
        || !String(alignment.audioTextHash || '').trim()) {
        issues.push(`${label}:alignment_missing_hashes`);
      }
      if (!Number.isInteger(alignment.chunkCount) || alignment.chunkCount < 1) {
        issues.push(`${label}:alignment_invalid_chunk_count`);
      }
    }
  }
  return issues;
}

function collectPublicAssessmentRefs(publicPack) {
  const refs = [];
  for (const chapter of publicPack.chapters || []) {
    for (const asset of [...(chapter.readings || []), ...(chapter.listenings || [])]) {
      for (const item of asset.comprehension || []) {
        refs.push({ ref: item?.assessmentRef, label: `${chapter.topicId}:${item?.id || 'comprehension'}` });
      }
    }
    for (const lesson of chapter.lessons || []) {
      for (const exercise of lesson.exercises || []) {
        refs.push({ ref: exercise?.assessmentRef, label: `${chapter.topicId}:${exercise?.id || 'exercise'}` });
      }
    }
  }
  return refs;
}

function assessmentLinkageIssues(pack, label) {
  const issues = [];
  const publicPack = publicCoursePackV3(pack);
  const bundle = privateAssessmentBundleV3(pack);
  if (bundle.packId !== pack.id || bundle.language !== pack.language || bundle.level !== pack.level
    || bundle.contentVersion !== pack.contentVersion) {
    issues.push(`${label}:assessment_bundle_scope_mismatch`);
  }
  const seen = new Set();
  for (const { ref, label: itemPath } of collectPublicAssessmentRefs(publicPack)) {
    const itemLabel = `${label}:${itemPath}`;
    if (!String(ref || '').trim()) {
      issues.push(`${itemLabel}:missing_assessment_ref`);
      continue;
    }
    if (seen.has(ref)) issues.push(`${itemLabel}:duplicate_assessment_ref_${ref}`);
    seen.add(ref);
    if (!bundle.items?.[ref]) issues.push(`${itemLabel}:dangling_assessment_ref_${ref}`);
    else if (bundle.items[ref].contentId !== ref) {
      issues.push(`${itemLabel}:assessment_content_id_mismatch`);
    }
  }
  return issues;
}

function scriptPatternsForProfile(profile) {
  return (profile?.scripts || [])
    .map((script) => SCRIPT_PATTERNS[script.id])
    .filter(Boolean);
}

function scriptSanity(text, profile) {
  const value = String(text || '');
  const letters = [...value].filter((character) => /\p{L}/u.test(character));
  if (!letters.length) return { hasLetters: false, ratio: 0 };
  const patterns = scriptPatternsForProfile(profile);
  const matching = letters.filter((character) => patterns.some((pattern) => pattern.test(character))).length;
  return { hasLetters: true, ratio: matching / letters.length };
}

function flattenStrings(value, out = []) {
  if (typeof value === 'string') {
    if (value.trim()) out.push(value.trim());
    return out;
  }
  if (Array.isArray(value)) {
    value.forEach((item) => flattenStrings(item, out));
    return out;
  }
  if (value && typeof value === 'object') {
    Object.values(value).forEach((item) => flattenStrings(item, out));
  }
  return out;
}

function releaseLanguageIssues(
  chapter,
  pack,
  profile,
  label,
  releaseTier = DEFAULT_COURSE_V3_RELEASE_TIER,
) {
  if (chapter.review?.status !== 'published' && releaseTier !== 'ai_beta') return [];
  const issues = [];
  const canonicalTopic = topicsForLevel(pack.level).find((topic) => topic.topicId === chapter.topicId);
  const canonicalEnglish = new Set([
    canonicalTopic?.title,
    ...(canonicalTopic?.canDo || []),
    ...(canonicalTopic?.grammarFocus || []),
    ...(canonicalTopic?.vocabDomains || []),
    ...(canonicalTopic?.pronunciationFocus || []),
    ...(canonicalTopic?.cultureFocus || []),
  ].filter(Boolean));
  const fields = [
    ['title', chapter.title],
    ...(chapter.canDo || []).map((text, index) => [`canDo-${index + 1}`, text]),
    ...(chapter.grammarFocus || []).map((text, index) => [`grammarFocus-${index + 1}`, text]),
    ...(chapter.vocabDomains || []).map((text, index) => [`vocabDomain-${index + 1}`, text]),
    ...(chapter.pronunciationFocus || []).map((text, index) => [`pronunciationFocus-${index + 1}`, text]),
    ...(chapter.cultureFocus || []).map((text, index) => [`cultureFocus-${index + 1}`, text]),
    ['grammarInstruction', chapter.grammarInstruction],
    ['pronunciationInstruction', chapter.pronunciationInstruction],
    ['cultureInstruction', chapter.cultureInstruction],
    ['productionSpeakingPrompt', chapter.productionTask?.speakingPrompt],
    ['productionWritingPrompt', chapter.productionTask?.writingPrompt],
    ['productionInteractionPrompt', chapter.productionTask?.interactionPrompt],
    ...(chapter.vocabulary || []).flatMap((item) => [
      [`${item.id}-surface`, item.surface],
      [`${item.id}-example`, item.example],
      [`${item.id}-audio`, item.audioText],
    ]),
    ...(chapter.readings || []).flatMap((asset) => [
      [`${asset.id}-title`, asset.title],
      [`${asset.id}-text`, asset.text],
    ]),
    ...(chapter.listenings || []).flatMap((asset) => [
      [`${asset.id}-title`, asset.title],
      [`${asset.id}-transcript`, asset.transcript],
      [`${asset.id}-audio`, asset.audioText],
    ]),
    ...(chapter.lessons || []).flatMap((lesson) => [
      [`${lesson.id}-title`, lesson.title],
      [`${lesson.id}-description`, lesson.description],
      ...(lesson.exercises || []).map((exercise) => [
        `${exercise.id}-prompt`,
        exercise.prompt,
      ]),
    ]),
  ];
  for (const [field, text] of fields) {
    if (!String(text || '').trim()) continue;
    const evidence = scriptSanity(text, profile);
    if (evidence.hasLetters && evidence.ratio < 0.6) {
      issues.push(`${label}:${field}:target_script_mismatch`);
    }
    if (pack.language !== 'en'
      && (ENGLISH_TEMPLATE.test(String(text)) || canonicalEnglish.has(String(text)))) {
      issues.push(`${label}:${field}:probable_english_template_leak`);
    }
  }
  if ((chapter.cultureFocus || []).length
    && releaseTier !== 'ai_beta'
    && !String(chapter.review?.culturalClaimsReviewedBy || '').trim()) {
    issues.push(`${label}:cultural_claims_require_human_reviewer`);
  }
  return issues;
}

function releaseOverlayLanguageIssues(
  overlay,
  chapter,
  label,
  releaseTier = DEFAULT_COURSE_V3_RELEASE_TIER,
) {
  if (chapter.review?.status !== 'published' && releaseTier !== 'ai_beta') return [];
  const issues = [];
  const nativeProfile = courseLanguageProfile(overlay.nativeLanguage);
  const nativeFields = [
    chapter.title,
    chapter.instruction,
    ...flattenStrings(chapter.glossary),
    ...flattenStrings(chapter.questions),
    ...flattenStrings(chapter.explanations),
  ];
  for (const text of nativeFields) {
    const evidence = scriptSanity(text, nativeProfile);
    if (evidence.hasLetters && evidence.ratio < 0.6) {
      issues.push(`${label}:native_script_mismatch`);
      break;
    }
  }
  if (overlay.targetLanguage === overlay.nativeLanguage) {
    issues.push(`${label}:native_target_not_separated`);
  }
  return issues;
}

function materializationIssues(
  chapter,
  label,
  profile,
  releaseTier = DEFAULT_COURSE_V3_RELEASE_TIER,
) {
  const issues = [];
  const privateMaterialIssues = (assessment, itemLabel) => {
    if (!assessment || typeof assessment !== 'object') {
      issues.push(`${itemLabel}:missing_private_assessment`);
      return;
    }
    if (!String(assessment.answer || '').trim()
      && !(Array.isArray(assessment.acceptedAnswers) && assessment.acceptedAnswers.length)) {
      issues.push(`${itemLabel}:missing_private_answer`);
    }
    if (!String(assessment.rubric || '').trim()) {
      issues.push(`${itemLabel}:missing_private_rubric`);
    }
    if (!String(assessment.modelResponse || '').trim()) {
      issues.push(`${itemLabel}:missing_private_model_response`);
    }
    if (!String(assessment.misconceptionFeedback || '').trim()) {
      issues.push(`${itemLabel}:missing_private_misconception_feedback`);
    }
  };
  for (const [field, value] of [
    ['grammar_instruction', chapter.grammarInstruction],
    ['pronunciation_instruction', chapter.pronunciationInstruction],
    ['culture_instruction', chapter.cultureInstruction],
  ]) {
    if (!String(value || '').trim()) issues.push(`${label}:missing_${field}`);
  }
  const registeredAssets = [
    ...(chapter.vocabulary || []),
    ...(chapter.readings || []),
    ...(chapter.listenings || []),
    ...(chapter.lessons || []),
    chapter.productionTask,
    chapter.masteryCheck,
  ].filter(Boolean);
  const lexicalUsageCorpus = [
    ...(chapter.vocabulary || []).map((item) => item.example),
    ...(chapter.readings || []).map((item) => item.text),
    ...(chapter.listenings || []).flatMap((item) => [item.transcript, item.audioText]),
  ].filter(Boolean).join('\n');
  if (MALFORMED_DETERMINER_PATTERN.test(lexicalUsageCorpus)) {
    issues.push(`${label}:malformed_determiner_or_article`);
  }
  for (const asset of registeredAssets) {
    const assetLabel = `${label}:${asset.id || 'unknown-asset'}`;
    provenanceIssues(asset.provenance, assetLabel, true, releaseTier)
      .forEach((issue) => issues.push(issue));
    if (asset.provenance?.source === 'course-v3-deterministic-catalog') {
      issues.push(`${assetLabel}:placeholder_provenance`);
    }
    if (!String(asset.contentVersion || '').trim()) {
      issues.push(`${assetLabel}:missing_content_version`);
    }
    if (!String(asset.register || '').trim()) issues.push(`${assetLabel}:missing_register`);
    else if (!profile?.registers?.includes(asset.register)) {
      issues.push(`${assetLabel}:register_not_in_profile`);
    }
  }
  for (const [itemIndex, item] of (chapter.vocabulary || []).entries()) {
    const itemLabel = `${label}:${item.id}`;
    if (chapter.language === 'en' || chapter.language === 'es') {
      const expected = expectedStaticLexical(chapter, itemIndex);
      if (!expected) {
        issues.push(`${itemLabel}:missing_static_lexical_entry`);
      } else {
        if (String(item.surface || '') !== String(expected.surface || '')) {
          issues.push(`${itemLabel}:static_lexical_surface_mismatch`);
        }
        if (String(item.example || '') !== String(expected.example || '')) {
          issues.push(`${itemLabel}:static_lexical_example_mismatch`);
        }
        if (JSON.stringify(item.collocations || []) !== JSON.stringify(expected.collocations || [])) {
          issues.push(`${itemLabel}:static_lexical_collocations_mismatch`);
        }
      }
    }
    if (!String(item.surface || '').trim()) issues.push(`${itemLabel}:missing_surface`);
    if (!String(item.meaning || '').trim()) issues.push(`${itemLabel}:missing_meaning`);
    if (!String(item.example || '').trim()) issues.push(`${itemLabel}:missing_example`);
    if (!String(item.audioText || '').trim()) issues.push(`${itemLabel}:missing_audio_text`);
    if (!String(item.partOfSpeech || '').trim()) issues.push(`${itemLabel}:missing_part_of_speech`);
    const variants = Array.isArray(item.variants) ? item.variants : [];
    const notes = String(item.notes || '');
    const standardOnly = /variant-status:standard-only\b/i.test(notes);
    const acceptedAlternative = /variant-status:accepted-alternative\b/i.test(notes);
    if (!Array.isArray(item.variants)) {
      issues.push(`${itemLabel}:missing_variants`);
    } else if (!variants.length && !standardOnly) {
      issues.push(`${itemLabel}:missing_variant_or_standard_only_status`);
    } else if (variants.length && standardOnly) {
      issues.push(`${itemLabel}:standard_only_status_has_variants`);
    } else if (variants.length && !acceptedAlternative) {
      issues.push(`${itemLabel}:variant_missing_accepted_status`);
    }
    for (const variant of variants) {
      const value = String(variant || '').trim();
      if (!value || value === String(item.surface || '').trim()) {
        issues.push(`${itemLabel}:variant_repeats_headword`);
      } else if (
        value.toLocaleLowerCase() === String(item.surface || '').trim().toLocaleLowerCase()
      ) {
        issues.push(`${itemLabel}:capitalization_only_variant`);
      }
    }
    if (!Array.isArray(item.collocations) || item.collocations.length < 1) {
      issues.push(`${itemLabel}:missing_collocations`);
    }
    const normalizedSurface = normalizedQualityText(item.surface);
    const normalizedExample = normalizedQualityText(item.example);
    for (const collocation of item.collocations || []) {
      const value = String(collocation || '').trim();
      const normalizedCollocation = normalizedQualityText(value);
      if (normalizedCollocation === normalizedSurface) {
        issues.push(`${itemLabel}:collocation_repeats_headword`);
      }
      if (normalizedCollocation && normalizedCollocation === normalizedExample) {
        issues.push(`${itemLabel}:collocation_repeats_full_example`);
      }
      if (/\[[^\]]+\]/u.test(value)) {
        issues.push(`${itemLabel}:collocation_contains_placeholder`);
      }
      if (/wording was heard|forma se oyó/iu.test(value)) {
        issues.push(`${itemLabel}:collocation_is_assessment_prompt`);
      }
      if (CARRIER_ONLY_COLLOCATION_PATTERN.test(value)) {
        issues.push(`${itemLabel}:carrier_only_collocation`);
      }
      const groundedForms = [item.surface, ...variants]
        .map((form) => normalizedQualityText(form))
        .filter(Boolean);
      if (
        normalizedCollocation
        && !groundedForms.some((form) => normalizedCollocation.includes(form))
      ) {
        issues.push(`${itemLabel}:collocation_missing_lexical_form`);
      }
    }
    const exampleText = String(item.example || '');
    if (
      /\bIn that exchange\b|\bEn ese intercambio\b|highlights? .+ as the detail to check|destaca .+ como el dato que debe comprobar|what should we record|qu[eé] debemos anotar|while reviewing how to|al revisar c[oó]mo|in the follow-up.{0,180}the brief response|en el seguimiento.{0,180}la respuesta breve/iu
        .test(exampleText)
    ) {
      issues.push(`${itemLabel}:formulaic_or_meta_example`);
    }
    if (GENERIC_LEXICAL_EXAMPLE_PATTERN.test(exampleText)) {
      issues.push(`${itemLabel}:generic_lexical_example_carrier`);
    }
    if (
      chapter.language === 'en'
      && String(item.partOfSpeech || '').toLowerCase() === 'verb'
      && !/^to\s+/iu.test(String(item.surface || '').trim())
    ) {
      const bareSurface = String(item.surface || '').trim();
      const bareInfinitivePattern = new RegExp(
        `\\b(?:need|want|plan|choose|propose|decide|hope|try)\\s+${escapedRegExp(bareSurface)}\\b`,
        'iu',
      );
      if (bareSurface && bareInfinitivePattern.test(lexicalUsageCorpus)) {
        issues.push(`${itemLabel}:bare_verb_missing_to`);
      }
    }
    if (
      normalizedSurface
      && !normalizedQualityText(exampleText).includes(normalizedSurface)
    ) {
      issues.push(`${itemLabel}:example_missing_lexical_form`);
    }
    const lexicalMetadata = [
      ...(item.variants || []),
      ...(item.collocations || []),
    ].join(' ');
    if (/\bI can say\b|\bpuedo decir\b|say [“"].+[”"] clearly|decir [«"].+[»"] con claridad/iu
      .test(lexicalMetadata)) {
      issues.push(`${itemLabel}:synthetic_lexical_metadata`);
    }
    privateMaterialIssues(item.assessment, itemLabel);
  }
  for (const [assetIndex, asset] of (chapter.readings || []).entries()) {
    const assetLabel = `${label}:${asset.id}`;
    if (!String(asset.title || '').trim()) issues.push(`${assetLabel}:missing_title`);
    const text = String(asset.text || '').trim();
    if (!text) {
      issues.push(`${assetLabel}:missing_text`);
    } else {
      let units = 0;
      try {
        const segmenter = new Intl.Segmenter(chapter.language, { granularity: 'word' });
        units = [...segmenter.segment(text)].filter((part) => part.isWordLike).length;
      } catch {
        units = ['zh', 'ja'].includes(chapter.language)
          ? [...text].filter((character) => /[\p{L}\p{N}]/u.test(character)).length
          : text.split(/\s+/).filter(Boolean).length;
      }
      const min = Number(asset.wordBounds?.minWords);
      const max = Number(asset.wordBounds?.maxWords);
      if (!Number.isFinite(min) || !Number.isFinite(max) || units < min || units > max) {
        issues.push(`${assetLabel}:reading_length_out_of_bounds`);
      }
      if (META_READING_SCAFFOLD_PATTERN.test(text)) {
        issues.push(`${assetLabel}:meta_instructional_reading_scaffold`);
      }
      if (['en', 'es'].includes(chapter.language)) {
        const expectedText = expectedStaticReading(chapter, assetIndex);
        if (!String(expectedText || '').trim()) {
          issues.push(`${assetLabel}:missing_static_authored_reading`);
        } else if (text !== String(expectedText).trim()) {
          issues.push(`${assetLabel}:static_authored_reading_mismatch`);
        }
      }
    }
    for (const item of asset.comprehension || []) {
      const itemLabel = `${assetLabel}:${item.id || 'comprehension'}`;
      if (!String(item.prompt || '').trim()) issues.push(`${itemLabel}:missing_prompt`);
      privateMaterialIssues(item.assessment, itemLabel);
    }
  }
  for (const [assetIndex, asset] of (chapter.listenings || []).entries()) {
    const assetLabel = `${label}:${asset.id}`;
    if (!String(asset.title || '').trim()) issues.push(`${assetLabel}:missing_title`);
    const transcript = String(asset.transcript || '').trim();
    if (!transcript) issues.push(`${assetLabel}:missing_transcript`);
    if (
      /our task is|nuestra tarea es|this exchange takes place|esta interacci[oó]n ocurre|verify the evidence|comprobar la evidencia/iu
        .test(transcript)
    ) {
      issues.push(`${assetLabel}:meta_instructional_listening_script`);
    }
    if (NARRATED_LISTENING_SCAFFOLD_PATTERN.test(transcript)) {
      issues.push(`${assetLabel}:narrated_task_listening_scaffold`);
    }
    if (LISTENING_PADDING_PATTERN.test(transcript)) {
      issues.push(`${assetLabel}:generic_or_malformed_listening_padding`);
    }
    if (hasThirdPersonSelfNarration(transcript)) {
      issues.push(`${assetLabel}:third_person_self_narration`);
    }
    if (['en', 'es'].includes(chapter.language)) {
      const expectedTranscript = expectedStaticListening(chapter, assetIndex);
      if (!String(expectedTranscript || '').trim()) {
        issues.push(`${assetLabel}:missing_static_authored_listening`);
      } else if (transcript !== String(expectedTranscript).trim()) {
        issues.push(`${assetLabel}:static_authored_listening_mismatch`);
      }
    }
    if (!String(asset.audioText || '').trim()) issues.push(`${assetLabel}:missing_audio_text`);
    const duration = Number(asset.durationSeconds);
    const min = Number(asset.durationBoundsSeconds?.minSeconds);
    const max = Number(asset.durationBoundsSeconds?.maxSeconds);
    if (!Number.isFinite(duration) || duration < min || duration > max) {
      issues.push(`${assetLabel}:listening_duration_out_of_bounds`);
    }
    for (const item of asset.comprehension || []) {
      const itemLabel = `${assetLabel}:${item.id || 'comprehension'}`;
      if (!String(item.prompt || '').trim()) issues.push(`${itemLabel}:missing_prompt`);
      privateMaterialIssues(item.assessment, itemLabel);
    }
  }
  const production = chapter.productionTask || {};
  for (const [field, value] of [
    ['speaking_prompt', production.speakingPrompt],
    ['writing_prompt', production.writingPrompt],
    ['interaction_prompt', production.interactionPrompt],
  ]) {
    if (!String(value || '').trim()) issues.push(`${label}:${production.id}:missing_${field}`);
  }
  privateMaterialIssues(production.assessment, `${label}:${production.id}`);
  privateMaterialIssues(
    chapter.masteryCheck?.assessment,
    `${label}:${chapter.masteryCheck?.id || 'mastery-check'}`,
  );
  for (const lesson of chapter.lessons || []) {
    for (const exercise of lesson.exercises || []) {
      const exerciseLabel = `${label}:${lesson.id}:${exercise.id || 'exercise'}`;
      if (!String(exercise.prompt || '').trim()) issues.push(`${exerciseLabel}:missing_prompt`);
      privateMaterialIssues(exercise.assessment, exerciseLabel);
    }
  }
  return issues;
}

const COURSE_V3_2_FOUNDATION_EXERCISE_COUNTS = Object.freeze({
  discover: 10,
  vocabulary_form: 12,
  reading: 10,
  listening: 10,
  production: 9,
  mastery: 12,
});
const COURSE_V3_2_UPPER_EXERCISE_COUNTS = Object.freeze({
  discover: 10,
  vocabulary_form: 12,
  reading: 10,
  listening: 10,
  production: 9,
  mastery: 12,
});
const COURSE_V3_2_RESPONSE_TYPES = new Set([
  'single_choice',
  'multi_choice',
  'match',
  'sequence',
  'cloze',
  'short_text',
  'long_text',
  'audio_recording',
  'choice',
  'fill_blank',
  'translate',
  'word_bank',
  'sorting',
  'listen_then_choose',
  'listen_then_tap',
  'shadow',
]);
const ENGLISH_ASSESSMENT_TAXONOMY_PATTERN = /\b(?:context|vocab|pronunciation|grammar|listening|reading|mediation|writing|speaking|interaction|noticing|sound_discrimination|guided_practice|retrieval|collocation|transfer|personalization|prediction|gist|detail|inference|sequence|dictation|repair|guided_production|production|mastery|comprehension)\b/i;
const GENERIC_COMPREHENSION_DISTRACTOR_PATTERN = /memorize a list|avoid all interaction|there is no difficulty|location closes|participants abandon|nobody understands|expression changes the subject|removes the need to listen|memorizar una lista|evitar toda interacción|no hay ninguna dificultad|lugar cierra|abandonan la tarea|nadie comprende|cambia de tema|elimina la necesidad de escuchar/iu;
const ASSESSMENT_META_OPTION_PATTERN = /^(?:in this|en (?:este|esta))\s+(?:text|reading|audio|texto|lectura)\b|only record|solo registran|ends? without resolving|termina sin resolver|task ends without|la tarea termina sin|avoid checking the information|evitan comprobar la información/iu;
const GENERIC_PRODUCTION_PROMPT_PATTERN = /explain a .+ situation and incorporate|write an organized response about|interaction about|explica una situación de .+ e incorpora|escribe una respuesta organizada sobre|interacción sobre/iu;
const BEGINNER_PRODUCTION_STEM_PATTERN = /write a short message|record a clear response|escribe un mensaje breve|graba una respuesta clara/iu;
const AWKWARD_SPANISH_PREDICTION_PATTERN = /qué situación y participantes es más probable/iu;
const THIRD_PERSON_EDITORIAL_SCAFFOLD_PATTERN = /\b(?:his|her|their|[\p{Lu}][\p{L}\p{M}'’-]+['’]s)\s+(?:stance|evidence|formal turn|formal hedge)\b|\b(?:he|she)\s+(?:contrasts?|distinguishes?|reformulates?)\b|\bthey agree\b|\b(?:la postura|la prueba)\s+de\s+[\p{Lu}][\p{L}\p{M}'’-]+\b|\bsu postura\s+(?:es|separa)\b|\bacuerdan\s+\d/iu;
const GENERIC_LEXICAL_EXAMPLE_PATTERN = /agree that the next action is|acuerdan que el siguiente paso es|decision turns on|la decisión depende|one person says|una persona dice|describe the decisive detail|consideran que el dato decisivo|respond .+ while working|responden .+ mientras intentan|reconsider the choice|revisan la decisión|to move forward at|para avanzar en|in the next turn|en el siguiente turno|the solution at|la solución en|before closing|antes del cierre|the person responsible proposes|la persona responsable propone|speaker a|persona a|during the conversation|durante la conversación|call the main detail|califican el dato principal|fits the audience|encaja con la audiencia|act .+ to keep the interaction clear|actúan .+ para mantener clara|the follow-up records|el seguimiento registra|the audience needs|la audiencia necesita|the final decision incorporates|la decisión final incorpora/iu;
const CARRIER_ONLY_COLLOCATION_PATTERN = /^(?:want|decide|consider|respond|understood|decidir|considerar|responder|entendido)$/iu;
const META_READING_SCAFFOLD_PATTERN = /The expression [“"].+?[”"] helps|La expresión [«"].+?[»"] ayuda|The review defines [“"]|La revisión define [«"]|retrieval cue|pista de recuperación|term establishes|el término establece/iu;
const NARRATED_LISTENING_SCAFFOLD_PATTERN = /^(?:Hello\.\s+I need to|Hello\.\s+I am calling|We are speaking with|Here is my update|Let us begin with the decision|Let us review the response|Hola\.\s+Necesito|Hola\.\s+Llamo para|Hablamos con|Esta es mi actualización|Empecemos por la decisión|Revisemos la respuesta)/iu;
const LISTENING_PADDING_PATTERN = /the decision (?:also )?turns on|la decisión también depende|Mi recomendación permite que/iu;
const MALFORMED_DETERMINER_PATTERN = /\bthe\s+(?:what|how|why|who|where|when|whether)\b|\b(?:el|la)\s+lo\s+que\b|\bel\s+gestión\b|\bla\s+(?:problema|sistema|idioma|mapa|día)\b|depende de la serena y segura de sí misma/iu;
const OBVIOUS_TU_IMPERATIVE_PATTERN = /(?:^|[.!?;:¿¡]\s*|,\s+|\b(?:y|e|luego|después)\s+)(?:elige|escucha|distingue|completa|recupera|expresa|escribe|ordena|resume|explica|graba|habla|di|identifica|anticipa|reconstruye|media|redacta|sintetiza|delimita|ajusta|negocia|simula|defiende|integra|justifica|protege|vuelve|representa|responde|confirma|resuelve|usa|lee|piensa|busca|compara|adapta|revisa|observa|practica|reformula|corrige|evita|construye|produce|interactúa|domina|transfiere|aplica|incorpora|incluye|cierra|pide|establece|mejora|relaciona|relaciónalo)\b/iu;
const VOSEO_FORM_PATTERN = /(?<!\p{L})(?:vos|elegí|escuchá|distinguí|completá|recuperá|expresá|escribí|ordená|resumí|explicá|grabá|hablá|decí|identificá|anticipá|reconstruí|mediá|redactá|sintetizá|delimitá|ajustá|negociá|simulá|defendé|integrá|justificá|protegé|volvé|representá|respondé|confirmá|resolvé|usá|leé|pensá|buscá|compará|adaptá|revisá|observá|practicá|reformulá|corregí|evitá|construí|producí|interactuá|dominá|transferí|aplicá|incorporá|incluí|cerrá|pedí|establecé|mejorá|relacioná)(?!\p{L})|relacionalo/iu;

function escapedRegExp(value) {
  return String(value || '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function expectedStaticLexical(chapter, index) {
  return EN_ES_STATIC_LEXICAL_EXAMPLES[chapter.topicId]?.[index]?.[chapter.language];
}
function expectedStaticReading(chapter, index) {
  const advanced = EN_ES_AUTHENTIC_READINGS_ADVANCED[chapter.topicId]
    ?.[chapter.language]?.[index];
  if (advanced && typeof advanced === 'object') return advanced.text;
  return EN_ES_AUTHENTIC_READINGS_FOUNDATION[chapter.topicId]
    ?.[chapter.language]?.[index];
}

function expectedStaticListening(chapter, index) {
  return (
    EN_ES_AUTHENTIC_LISTENINGS_ADVANCED[chapter.topicId]?.[chapter.language]?.[index]
    || EN_ES_AUTHENTIC_LISTENINGS_FOUNDATION[chapter.topicId]?.[chapter.language]?.[index]
  );
}

function quotedHintSpans(value) {
  return [...String(value || '').matchAll(/[“«"]([^”»"]+)[”»"]/gu)]
    .map((match) => String(match[1] || '').trim())
    .filter(Boolean);
}

function hasThirdPersonSelfNarration(transcript) {
  if (THIRD_PERSON_EDITORIAL_SCAFFOLD_PATTERN.test(String(transcript || ''))) return true;
  return String(transcript || '').split(/\n+/u).some((line) => {
    const match = line.match(/^([^:]{2,64}):\s*(.+)$/u);
    if (!match) return false;
    const speakerName = match[1]
      .trim()
      .split(/\s+/u)
      .at(-1)
      ?.replace(/[^\p{L}\p{M}'’-]/gu, '');
    const body = match[2].trim();
    if (
      speakerName?.length >= 3
      && (
        new RegExp(`^${escapedRegExp(speakerName)}(?:['’]s|\\b)`, 'iu').test(body)
        || new RegExp(
          `\\b(?:the stance|the evidence|the formal turn|the formal hedge|la postura|la prueba|el turno formal|la cautela formal)\\s+(?:of|de)\\s+${escapedRegExp(speakerName)}\\b`,
          'iu',
        ).test(body)
      )
    ) {
      return true;
    }
    return /^(?:he|she)\s+(?:contrasts?|distinguishes?|reformulates?|argues?|maintains?)\b|^they agree\b|^acuerdan\b|^(?:él|ella)\s+(?:contrasta|distingue|reformula|sostiene|argumenta)\b/iu
      .test(body);
  });
}

function normalizedQualityText(value) {
  return String(value || '')
    .normalize('NFKC')
    .toLocaleLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function assessmentRubrics(value, collected = []) {
  if (Array.isArray(value)) {
    value.forEach((item) => assessmentRubrics(item, collected));
    return collected;
  }
  if (!value || typeof value !== 'object') return collected;
  for (const [key, item] of Object.entries(value)) {
    if (key === 'rubric' && typeof item === 'string') collected.push(item);
    assessmentRubrics(item, collected);
  }
  return collected;
}

function textFourGrams(value) {
  const words = normalizedQualityText(value).split(' ').filter(Boolean);
  const grams = new Set();
  for (let index = 0; index <= words.length - 4; index += 1) {
    grams.add(words.slice(index, index + 4).join(' '));
  }
  return grams;
}

function fourGramJaccard(left, right) {
  const leftGrams = textFourGrams(left);
  const rightGrams = textFourGrams(right);
  return fourGramSetJaccard(leftGrams, rightGrams);
}

function fourGramSetJaccard(leftGrams, rightGrams) {
  if (!leftGrams.size || !rightGrams.size) return 0;
  let intersection = 0;
  const smaller = leftGrams.size <= rightGrams.size ? leftGrams : rightGrams;
  const larger = smaller === leftGrams ? rightGrams : leftGrams;
  for (const gram of smaller) {
    if (larger.has(gram)) intersection += 1;
  }
  return intersection / (leftGrams.size + rightGrams.size - intersection);
}

function authoredTextEntries(chapter) {
  return [
    ...(chapter.readings || []).map((item) => ({
      id: item.id,
      language: chapter.language,
      text: item.text,
    })),
    ...(chapter.listenings || []).map((item) => ({
      id: item.id,
      language: chapter.language,
      text: item.transcript,
    })),
  ];
}

function supportedA0QualityIssues(chapter, label) {
  const issues = [];
  const report = (id, code) => issues.push(`${label}:${id}:${code}`);
  for (const lesson of chapter.lessons || []) {
    const scaffold = lesson.scaffold;
    if (!scaffold || scaffold.revision !== chapter.contentRevision) { report(lesson.id, 'missing_a0_scaffold'); continue; }
    if (lesson.estimatedMinutes < 3 || lesson.estimatedMinutes > 5) report(lesson.id, 'a0_lesson_time_out_of_bounds');
    const phrases = scaffold.phraseSet || [];
    if (!phrases.length || phrases.length > 5) report(lesson.id, 'a0_phrase_load_exceeded');
    if (!scaffold.nativeInstruction || scaffold.targetLanguage !== chapter.language || scaffold.nativeLanguage === chapter.language) report(lesson.id, 'a0_native_support_missing');
    if (scaffold.steps?.length !== 6 || scaffold.steps.some((step) => !step.modelAvailable || !step.targetText || !step.meaning)) report(lesson.id, 'a0_missing_modeled_microstep');
    const taught = new Set(phrases.map((phrase) => normalizedQualityText(phrase.target)));
    const supportedSubstitution = normalizedQualityText(scaffold.substitution?.example);
    for (const exercise of lesson.exercises || []) {
      const answer = normalizedQualityText(exercise.assessment?.answer);
      if (!answer || (!taught.has(answer) && !(exercise.scaffoldStage === 'use' && answer === supportedSubstitution))) report(exercise.id, 'a0_answer_not_taught');
      if (!exercise.nativeInstruction || !exercise.nativeTranslation || !exercise.publicTargetText) report(exercise.id, 'a0_unmodeled_task');
      if (exercise.hintSteps?.length !== 3 || !String(exercise.hintSteps[2]).includes(exercise.assessment?.modelResponse || '\0')) report(exercise.id, 'a0_incomplete_supported_hints');
      if (exercise.responseType === 'long_text') report(exercise.id, 'a0_abstract_long_form_activity');
      if (exercise.responseType === 'single_choice') {
        const options = (exercise.options || []).map(normalizedQualityText);
        if (options.length !== 2 || new Set(options).size !== 2 || !options.includes(answer)) report(exercise.id, 'a0_invalid_two_choice_answer');
        if (options.some((option) => !taught.has(option))) report(exercise.id, 'a0_untaught_distractor');
      }
      if (exercise.skill === 'speaking' && exercise.responseType !== 'audio_recording') report(exercise.id, 'a0_speaking_requires_audio');
      if (exercise.skill === 'listening' && !exercise.audioText) report(exercise.id, 'a0_listening_stimulus_missing');
    }
  }
  for (const asset of [...(chapter.readings || []), ...(chapter.listenings || [])]) {
    const source = normalizedQualityText(asset.text || asset.spokenText);
    for (const item of asset.comprehension || []) {
      const answer = normalizedQualityText(item.assessment?.answer);
      if (!answer || !source.includes(answer)) report(item.id, 'a0_answer_not_in_stimulus');
      if (!item.nativeInstruction || !item.publicTargetText) report(item.id, 'a0_unmodeled_comprehension');
      if (item.responseType === 'single_choice') {
        const options = (item.options || []).map(normalizedQualityText);
        if (options.length !== 2 || new Set(options).size !== 2 || !options.includes(answer)) report(item.id, 'a0_invalid_comprehension_choices');
      }
    }
  }
  return issues;
}

function courseV32ChapterQualityIssues(chapter, label) {
  // Supported pre-A1 repetition is intentional. Validate its stricter teaching
  // contract instead of requiring unseen scenarios and three-option inference.
  if (chapter.level === 'A0' && chapter.contentRevision === 'a0-supported-2026-09-12') return supportedA0QualityIssues(chapter, label);
  const issues = [];
  const lessons = Array.isArray(chapter.lessons) ? chapter.lessons : [];
  if (chapter.language === 'es') {
    const policy = chapter.registerPolicy;
    if (!policy || typeof policy !== 'object') {
      issues.push(`${label}:missing_spanish_register_policy`);
    } else {
      const defaultRegister = String(policy.default || '').trim();
      const contrasts = Array.isArray(policy.contrasts)
        ? policy.contrasts.map((value) => String(value || '').trim()).filter(Boolean)
        : [];
      const allowedRegisters = new Set([defaultRegister, ...contrasts].filter(Boolean));
      if (!defaultRegister) issues.push(`${label}:spanish_register_policy_missing_default`);
      if (!contrasts.length) issues.push(`${label}:spanish_register_policy_missing_contrasts`);
      if (!String(policy.rationale || '').trim()) {
        issues.push(`${label}:spanish_register_policy_missing_rationale`);
      }
      if (chapter.register !== defaultRegister) {
        issues.push(`${label}:chapter_register_differs_from_policy_default`);
      }
      if (['B2', 'C1', 'C2'].includes(chapter.level) && defaultRegister !== 'usted') {
        issues.push(`${label}:advanced_spanish_default_must_be_usted`);
      }
      const registeredChildren = [
        ...(chapter.vocabulary || []),
        ...(chapter.readings || []),
        ...(chapter.listenings || []),
        ...lessons,
        chapter.productionTask,
        chapter.masteryCheck,
      ].filter(Boolean);
      for (const child of registeredChildren) {
        if (!allowedRegisters.has(String(child.register || '').trim())) {
          issues.push(`${label}:${child.id || 'unknown-asset'}:register_outside_chapter_policy`);
        }
      }
      const cultureInstruction = normalizedQualityText(chapter.cultureInstruction);
      for (const namedRegister of allowedRegisters) {
        if (!cultureInstruction.includes(normalizedQualityText(namedRegister))) {
          issues.push(`${label}:culture_instruction_missing_register_${namedRegister}`);
        }
      }
      const chapterInstructionText = [
        chapter.grammarInstruction,
        chapter.pronunciationInstruction,
        chapter.cultureInstruction,
      ].join(' ');
      if (
        defaultRegister === 'usted'
        && OBVIOUS_TU_IMPERATIVE_PATTERN.test(chapterInstructionText)
      ) {
        issues.push(`${label}:usted_instruction_contains_tu_imperative`);
      }
      for (const lesson of lessons) {
        const instructionalText = [
          lesson.title,
          lesson.description,
          ...(lesson.exercises || []).flatMap((exercise) => [
            exercise.prompt,
            ...(exercise.hintSteps || []).slice(0, 2),
          ]),
        ].filter(Boolean).map((value) => String(value).split('Resultado esperado:')[0]).join(' ');
        if (
          lesson.register === 'usted'
          && OBVIOUS_TU_IMPERATIVE_PATTERN.test(instructionalText)
        ) {
          issues.push(`${label}:${lesson.id}:usted_instruction_contains_tu_imperative`);
        }
        if (
          lesson.register === 'voseo'
          && !VOSEO_FORM_PATTERN.test(instructionalText)
        ) {
          issues.push(`${label}:${lesson.id}:voseo_tag_without_voseo_instruction`);
        }
      }
      const productionInstructionText = [
        chapter.productionTask?.speakingPrompt,
        chapter.productionTask?.writingPrompt,
        chapter.productionTask?.interactionPrompt,
      ].filter(Boolean).map((value) => String(value).split('Resultado esperado:')[0]).join(' ');
      if (
        chapter.productionTask?.register === 'usted'
        && OBVIOUS_TU_IMPERATIVE_PATTERN.test(productionInstructionText)
      ) {
        issues.push(`${label}:${chapter.productionTask.id}:usted_instruction_contains_tu_imperative`);
      }
      if (
        chapter.productionTask?.register === 'voseo'
        && !VOSEO_FORM_PATTERN.test(productionInstructionText)
      ) {
        issues.push(`${label}:${chapter.productionTask.id}:voseo_tag_without_voseo_instruction`);
      }
    }
  }
  if (
    chapter.language === 'es'
    && assessmentRubrics(chapter).some((rubric) => (
      ENGLISH_ASSESSMENT_TAXONOMY_PATTERN.test(rubric)
    ))
  ) {
    issues.push(`${label}:spanish_rubric_contains_english_taxonomy`);
  }
  const productionPrompts = [
    chapter.productionTask?.speakingPrompt,
    chapter.productionTask?.writingPrompt,
    chapter.productionTask?.interactionPrompt,
  ].filter(Boolean).join(' ');
  if (GENERIC_PRODUCTION_PROMPT_PATTERN.test(productionPrompts)) {
    issues.push(`${label}:metalinguistic_production_template`);
  }
  if (['B1', 'B2', 'C1', 'C2'].includes(chapter.level)) {
    const genericModel = /I suggest checking the detail with|propongo comprobar el dato con|Before deciding at|Antes de decidir en|two adults making a practical decision|dos personas adultas que deben tomar una decisión práctica/iu;
    const productiveModels = [chapter.productionTask?.assessment?.modelResponse, chapter.masteryCheck?.assessment?.modelResponse];
    for (const lesson of lessons.filter((item) => ['production', 'mastery'].includes(item.kind))) {
      productiveModels.push(...(lesson.exercises || []).filter((exercise) => ['speaking', 'interaction', 'writing'].includes(exercise.skill)).map((exercise) => exercise.assessment?.modelResponse));
    }
    if (productiveModels.some((model) => genericModel.test(String(model || '')))) issues.push(`${label}:generic_productive_model`);
  }
  if (
    ['C1', 'C2'].includes(chapter.level)
    && BEGINNER_PRODUCTION_STEM_PATTERN.test(productionPrompts)
  ) {
    issues.push(`${label}:advanced_production_uses_beginner_stem`);
  }
  if (
    normalizedQualityText(chapter.productionTask?.assessment?.modelResponse)
    === normalizedQualityText(chapter.masteryCheck?.assessment?.modelResponse)
  ) {
    issues.push(`${label}:production_and_mastery_share_model`);
  }
  if (['A0', 'A1'].includes(chapter.level)) {
    const malformedAgencyCanDo = (chapter.canDo || []).some((descriptor) => (
      chapter.language === 'en'
        ? (
          /^I can\s+greet each other\b/iu.test(descriptor)
          || /^I can\s+\p{L}+\s+(?:themselves|himself|herself)\b/iu.test(descriptor)
          || /^I can\s+introduce their\b/iu.test(descriptor)
        )
        : (
          /^Puedo\s+\p{L}+(?:ar|er|ir)se\b/iu.test(descriptor)
          || /^Puedo\b.*\bpresentar a sus\b/iu.test(descriptor)
        )
    ));
    if (malformedAgencyCanDo) {
      issues.push(`${label}:malformed_learner_agency_can_do`);
    }
  }
  const authoredStimuli = [
    ...(chapter.readings || []).map((item) => item.text),
    ...(chapter.listenings || []).flatMap((item) => [item.transcript, item.audioText]),
    ...lessons
      .filter((lesson) => lesson.kind !== 'mastery')
      .flatMap((lesson) => lesson.exercises || [])
      .flatMap((exercise) => [
        exercise.prompt,
        exercise.sourceText,
        exercise.blankText,
        exercise.audioText,
      ]),
  ].map((value) => normalizedQualityText(value)).filter(Boolean);
  const authoredStimulusSet = new Set(authoredStimuli);
  const nonMasteryPrompts = new Set(
    lessons
      .filter((lesson) => lesson.kind !== 'mastery')
      .flatMap((lesson) => lesson.exercises || [])
      .map((exercise) => normalizedQualityText(exercise.prompt))
      .filter(Boolean),
  );
  const masteryLesson = lessons.find((lesson) => lesson.kind === 'mastery');
  const masteryExercises = masteryLesson?.exercises || [];
  const masteryPrompts = (masteryLesson?.exercises || [])
    .map((exercise) => normalizedQualityText(exercise.prompt))
    .filter(Boolean);
  if (masteryPrompts.length !== new Set(masteryPrompts).size) {
    issues.push(`${label}:duplicate_mastery_prompt`);
  }
  if (masteryPrompts.some((prompt) => nonMasteryPrompts.has(prompt))) {
    issues.push(`${label}:recycled_mastery_prompt`);
  }
  if (
    chapter.language === 'es'
    && masteryExercises.some((exercise) => (
      /Mensaje nuevo\.\s+\p{Ll}/u.test(String(exercise.audioText || ''))
    ))
  ) {
    issues.push(`${label}:mastery_audio_sentence_not_capitalized`);
  }
  for (const skill of ['listening', 'reading', 'speaking', 'writing']) {
    const exercise = masteryExercises.find((item) => item.skill === skill);
    if (!exercise) {
      issues.push(`${label}:mastery_missing_${skill}_evidence`);
      continue;
    }
    if (skill === 'listening'
      && (!String(exercise.audioText || '').trim() || !String(exercise.assetRef || '').trim())) {
      issues.push(`${label}:mastery_listening_missing_unseen_stimulus`);
    }
    if (skill === 'listening') {
      const stimulus = normalizedQualityText(exercise.audioText || exercise.sourceText);
      const answer = normalizedQualityText(exercise.assessment?.answer);
      if (answer && !stimulus.includes(answer)) {
        issues.push(`${label}:mastery_listening_answer_not_in_stimulus`);
      }
    }
    if (skill === 'reading' && !String(exercise.sourceText || '').trim()) {
      issues.push(`${label}:mastery_reading_missing_unseen_stimulus`);
    }
    if (skill === 'reading') {
      const stimulus = normalizedQualityText(exercise.sourceText);
      const answer = normalizedQualityText(exercise.assessment?.answer);
      if (answer && !stimulus.includes(answer)) {
        issues.push(`${label}:mastery_reading_answer_not_in_stimulus`);
      }
    }
    if (skill === 'speaking'
      && (exercise.responseType !== 'audio_recording' || !String(exercise.sourceText || '').trim())) {
      issues.push(`${label}:mastery_speaking_missing_production_evidence`);
    }
    if (skill === 'writing'
      && (
        !String(exercise.sourceText || '').trim()
        || (
          exercise.responseType !== 'long_text'
          && !(
            chapter.level === 'A0'
            && exercise.responseType === 'short_text'
            && exercise.evidenceRole === 'supported_short_form'
          )
        )
      )) {
      issues.push(`${label}:mastery_writing_missing_production_evidence`);
    }
    for (const stimulus of [
      exercise.sourceText,
      exercise.blankText,
      exercise.audioText,
    ].map((value) => normalizedQualityText(value)).filter(Boolean)) {
      if (authoredStimulusSet.has(stimulus)) {
        issues.push(`${label}:mastery_recycled_stimulus`);
        break;
      }
    }
  }
  const chapterComplication = normalizedQualityText(chapter.scenario?.[3]);
  if (chapterComplication && masteryExercises.some((exercise) => (
    normalizedQualityText([
      exercise.prompt,
      exercise.sourceText,
      exercise.blankText,
      exercise.audioText,
    ].filter(Boolean).join(' ')).includes(chapterComplication)
  ))) {
    issues.push(`${label}:mastery_recycles_chapter_complication`);
  }
  const lessonSkills = new Set(lessons.flatMap((lesson) => lesson.skills || []));
  for (const domain of [
    'reading',
    'listening',
    'speaking',
    'writing',
    'interaction',
    'mediation',
    'pronunciation',
  ]) {
    if (!lessonSkills.has(domain)) issues.push(`${label}:missing_cefr_domain_${domain}`);
  }

  const exerciseCounts = ['A0', 'A1', 'A2'].includes(chapter.level)
    ? COURSE_V3_2_FOUNDATION_EXERCISE_COUNTS
    : COURSE_V3_2_UPPER_EXERCISE_COUNTS;
  for (const lesson of lessons) {
    const expectedCount = exerciseCounts[lesson.kind];
    if (lesson.exercises?.length !== expectedCount) {
      issues.push(`${label}:${lesson.id}:expected_${expectedCount}_learner_actions`);
    }
    const seenExerciseTuples = new Set();
    for (const exercise of lesson.exercises || []) {
      const tupleKey = [
        exercise.type,
        normalizedQualityText(exercise.prompt),
        (exercise.options || []).map((option) => normalizedQualityText(option)).join('|'),
      ].join('::');
      if (seenExerciseTuples.has(tupleKey)) {
        issues.push(`${label}:${lesson.id}:${exercise.id || 'exercise'}:quality_no_padding`);
      }
      seenExerciseTuples.add(tupleKey);
      const exerciseLabel = `${label}:${lesson.id}:${exercise.id || 'exercise'}`;
      if (!COURSE_V3_2_RESPONSE_TYPES.has(exercise.responseType)) {
        issues.push(`${exerciseLabel}:invalid_response_type`);
      }
      if (!String(exercise.skill || '').trim()) issues.push(`${exerciseLabel}:missing_skill`);
      if (!String(exercise.evidenceRole || '').trim()) {
        issues.push(`${exerciseLabel}:missing_evidence_role`);
      }
      if (!Array.isArray(exercise.hintSteps) || exercise.hintSteps.length !== 3) {
        issues.push(`${exerciseLabel}:missing_three_step_hints`);
      } else {
        const modelResponse = String(exercise.assessment?.modelResponse || '').trim();
        if (['A1', 'A2'].includes(chapter.level)) {
          // Above A0 the model belongs to post-submission feedback, never to
          // the pre-answer hint ladder.
          if (
            modelResponse
            && normalizedQualityText(exercise.hintSteps[2]).includes(
              normalizedQualityText(modelResponse),
            )
          ) {
            issues.push(`${exerciseLabel}:third_hint_leaks_model`);
          }
          for (const hint of exercise.hintSteps) {
            for (const accepted of exercise.assessment?.acceptedAnswers || []) {
              const value = String(accepted || '').trim();
              if (value.length > 8 && normalizedQualityText(hint) === normalizedQualityText(value)) {
                issues.push(`${exerciseLabel}:hint_repeats_accepted_answer`);
              }
            }
          }
        }
        if (['listen', 'dictation'].includes(exercise.type)) {
          const stimulus = normalizedQualityText([
            exercise.audioText,
            exercise.sourceText,
          ].filter(Boolean).join(' '));
          for (const hint of exercise.hintSteps.slice(0, 2)) {
            for (const quotedSpan of quotedHintSpans(hint)) {
              if (
                normalizedQualityText(quotedSpan)
                && !stimulus.includes(normalizedQualityText(quotedSpan))
              ) {
                issues.push(`${exerciseLabel}:audio_hint_anchor_not_in_stimulus`);
              }
            }
          }
        }
      }
      if (exercise.responseType === 'single_choice'
        && (!Array.isArray(exercise.options) || exercise.options.length < 3)) {
        issues.push(`${exerciseLabel}:single_choice_missing_options`);
      }
      if (exercise.responseType === 'single_choice' && Array.isArray(exercise.options)) {
        const answer = normalizedQualityText(exercise.assessment?.answer);
        const optionValues = exercise.options.map((option) => normalizedQualityText(option));
        if (answer && !optionValues.includes(answer)) {
          issues.push(`${exerciseLabel}:single_choice_answer_missing_from_options`);
        }
      }
      if (Array.isArray(exercise.options)) {
        const normalizedOptions = exercise.options
          .map((option) => normalizedQualityText(option))
          .filter(Boolean);
        if (normalizedOptions.length !== new Set(normalizedOptions).size) {
          issues.push(`${exerciseLabel}:duplicate_options`);
        }
      }
      if (exercise.responseType === 'match'
        && (!Array.isArray(exercise.pairs) || exercise.pairs.length < 3)) {
        issues.push(`${exerciseLabel}:match_missing_pairs`);
      }
      if (exercise.responseType === 'sequence'
        && (!Array.isArray(exercise.sequence) || exercise.sequence.length < 3)) {
        issues.push(`${exerciseLabel}:sequence_missing_items`);
      }
      if (exercise.responseType === 'cloze'
        && !String(exercise.blankText || '').includes('___')) {
        issues.push(`${exerciseLabel}:cloze_missing_blank`);
      }
      if (['listen', 'dictation'].includes(exercise.type)
        && !String(exercise.assetRef || '').trim()) {
        issues.push(`${exerciseLabel}:audio_activity_missing_asset`);
      }
      if (['listen', 'dictation'].includes(exercise.type)
        && !String(exercise.audioText || '').trim()) {
        issues.push(`${exerciseLabel}:audio_activity_missing_private_text`);
      }
      const requiresGroundedClosedAudioTarget = (
        exercise.type === 'listen'
        && exercise.responseType === 'single_choice'
        && (
          exercise.evidenceRole === 'sound_discrimination'
          || (lesson.kind === 'vocabulary_form' && exercise.evidenceRole === 'retrieval')
        )
      );
      if (requiresGroundedClosedAudioTarget) {
        const answer = normalizedQualityText(exercise.assessment?.answer);
        const stimulus = normalizedQualityText([
          exercise.audioText,
          exercise.sourceText,
        ].filter(Boolean).join(' '));
        if (!answer || !stimulus.includes(answer)) {
          issues.push(`${exerciseLabel}:closed_audio_answer_not_in_stimulus`);
        }
      }
      if (exercise.responseType === 'audio_recording'
        && !String(exercise.sourceText || '').trim()) {
        issues.push(`${exerciseLabel}:recording_missing_scenario`);
      }
      if (/\bpara demostrar puedo\b|\bthat i can\b/i.test(String(exercise.prompt || ''))) {
        issues.push(`${exerciseLabel}:malformed_bilingual_prompt`);
      }
      if (
        chapter.language === 'es'
        && AWKWARD_SPANISH_PREDICTION_PATTERN.test(String(exercise.prompt || ''))
      ) {
        issues.push(`${exerciseLabel}:awkward_spanish_prediction_agreement`);
      }
      if (
        ['C1', 'C2'].includes(chapter.level)
        && lesson.kind === 'production'
        && BEGINNER_PRODUCTION_STEM_PATTERN.test(String(exercise.prompt || ''))
      ) {
        issues.push(`${exerciseLabel}:advanced_production_uses_beginner_stem`);
      }
      if (
        Array.isArray(exercise.options)
        && exercise.options.some((option) => (
          ASSESSMENT_META_OPTION_PATTERN.test(String(option || ''))
        ))
      ) {
        issues.push(`${exerciseLabel}:assessment_meta_distractor`);
      }
      if (chapter.language === 'es' && exercise.type === 'dictation') {
        const targetCorpus = normalizedQualityText([
          exercise.audioText,
          exercise.sourceText,
          ...(chapter.vocabulary || []).flatMap((item) => [
            item.surface,
            ...(item.variants || []),
          ]),
        ].filter(Boolean).join(' '));
        for (const cue of quotedHintSpans(exercise.prompt)) {
          if (!targetCorpus.includes(normalizedQualityText(cue))) {
            issues.push(`${exerciseLabel}:quoted_retrieval_cue_not_in_target_language`);
          }
        }
      }
    }
  }

  const optionAnswerPositions = lessons
    .flatMap((lesson) => lesson.exercises || [])
    .filter((exercise) => Array.isArray(exercise.options) && exercise.options.length > 1)
    .map((exercise) => exercise.options.findIndex(
      (option) => normalizedQualityText(option) === normalizedQualityText(exercise.assessment?.answer),
    ))
    .filter((position) => position >= 0);
  if (optionAnswerPositions.length > 2 && new Set(optionAnswerPositions).size < 2) {
    issues.push(`${label}:predictable_correct_option_position`);
  }

  for (const asset of [...(chapter.readings || []), ...(chapter.listenings || [])]) {
    if (asset.comprehension?.length !== 5) {
      issues.push(`${label}:${asset.id}:expected_five_comprehension_actions`);
    }
    const assetTitle = normalizedQualityText(asset.title);
    if (
      assetTitle
      && (asset.comprehension || []).some((item) => (
        !normalizedQualityText(item.prompt).includes(assetTitle)
      ))
    ) {
      issues.push(`${label}:${asset.id}:comprehension_prompt_not_asset_specific`);
    }
    const explicitDetail = asset.comprehension?.[2];
    const assetSource = normalizedQualityText(asset.text || asset.transcript);
    if (
      explicitDetail
      && !assetSource.includes(normalizedQualityText(explicitDetail.assessment?.answer))
    ) {
      issues.push(`${label}:${asset.id}:detail_answer_not_in_authored_source`);
    }
    const firstTwoAnswers = (asset.comprehension || [])
      .slice(0, 2)
      .map((item) => normalizedQualityText(item.assessment?.answer))
      .filter(Boolean);
    if (firstTwoAnswers.length === 2 && firstTwoAnswers[0] === firstTwoAnswers[1]) {
      issues.push(`${label}:${asset.id}:prediction_gist_share_answer`);
    }
    for (const item of asset.comprehension || []) {
      const itemLabel = `${label}:${asset.id}:${item.id || 'question'}`;
      if (!COURSE_V3_2_RESPONSE_TYPES.has(item.responseType)) {
        issues.push(`${itemLabel}:comprehension_not_interactive`);
      }
      if (item.responseType === 'single_choice'
        && (!Array.isArray(item.options) || item.options.length < 3)) {
        issues.push(`${itemLabel}:comprehension_missing_options`);
      }
      if (Array.isArray(item.options)) {
        const normalizedOptions = item.options
          .map((option) => normalizedQualityText(option))
          .filter(Boolean);
        if (normalizedOptions.length !== new Set(normalizedOptions).size) {
          issues.push(`${itemLabel}:duplicate_options`);
        }
        if (item.options.some((option) => (
          GENERIC_COMPREHENSION_DISTRACTOR_PATTERN.test(String(option || ''))
        ))) {
          issues.push(`${itemLabel}:generic_comprehension_distractor`);
        }
        if (item.options.some((option) => (
          ASSESSMENT_META_OPTION_PATTERN.test(String(option || ''))
        ))) {
          issues.push(`${itemLabel}:assessment_meta_distractor`);
        }
      }
    }
  }
  const readingQuestionSignatures = new Set((chapter.readings || []).map((asset) => (
    normalizedQualityText((asset.comprehension || []).map((item) => item.prompt).join(' '))
  )));
  for (const listening of chapter.listenings || []) {
    const signature = normalizedQualityText(
      (listening.comprehension || []).map((item) => item.prompt).join(' '),
    );
    if (signature && readingQuestionSignatures.has(signature)) {
      issues.push(`${label}:${listening.id}:reuses_reading_comprehension_set`);
    }
  }

  const vocabulary = Array.isArray(chapter.vocabulary) ? chapter.vocabulary : [];
  const meanings = vocabulary.map((item) => normalizedQualityText(item.meaning)).filter(Boolean);
  const examples = vocabulary.map((item) => normalizedQualityText(item.example)).filter(Boolean);
  if (meanings.length !== new Set(meanings).size) {
    issues.push(`${label}:duplicate_vocabulary_meaning`);
  }
  if (examples.length !== new Set(examples).size) {
    issues.push(`${label}:duplicate_vocabulary_example`);
  }

  const texts = authoredTextEntries(chapter);
  const normalizedTexts = texts.map((entry) => normalizedQualityText(entry.text));
  if (normalizedTexts.length !== new Set(normalizedTexts).size) {
    issues.push(`${label}:duplicate_authored_text`);
  }
  for (let left = 0; left < texts.length; left += 1) {
    for (let right = left + 1; right < texts.length; right += 1) {
      if (fourGramJaccard(texts[left].text, texts[right].text) >= 0.35) {
        issues.push(`${label}:${texts[left].id}:${texts[right].id}:four_gram_overlap_gte_35`);
      }
    }
  }
  return issues;
}

const COURSE_V3_3_PRODUCTIVE_COUNTS = Object.freeze({
  A0: 18,
  A1: 25,
  A2: 32,
  B1: 41, // 65.1% of 63 actions
  B2: 42, // 66.7% of 63 actions
  C1: 48, // 76.2% of 63 actions
  C2: 51, // 81.0% of 63 actions
});
const COURSE_V3_3_OPEN_MODES = new Set(['productive', 'interactive', 'analytical']);
const COURSE_V3_3_SCENARIO_DOMAINS = new Set([
  'everyday',
  'social',
  'community',
  'professional',
  'media',
]);
const COURSE_V3_3_GENERIC_DEFINITION_RE = /(?:person, place, object, or concept|contextual idea|action performed in the example|persona, el lugar, el objeto o el concepto|idea contextual|acción realizada en el ejemplo)/iu;

function courseV33ChapterQualityIssues(chapter, label, knownConceptIds = new Set()) {
  const issues = [];
  if (chapter.contentVersion !== '3.3.0') issues.push(`${label}:course_v33_version_mismatch`);
  const vocabulary = Array.isArray(chapter.vocabulary) ? chapter.vocabulary : [];
  for (const item of vocabulary) {
    const itemLabel = `${label}:${item?.id || 'unknown-vocabulary'}`;
    const definition = normalizedQualityText(item?.definition);
    if (!definition) issues.push(`${itemLabel}:missing_target_definition`);
    if (item?.definitionLanguage !== chapter.language) {
      issues.push(`${itemLabel}:definition_language_mismatch`);
    }
    if (item?.definitionType !== 'authored_semantic_beta') {
      issues.push(`${itemLabel}:invalid_definition_type`);
    }
    if (item?.definitionFrame !== 'authored_semantic_v1') {
      issues.push(`${itemLabel}:invalid_definition_frame`);
    }
    if (!String(item?.meaning || '').trim()) issues.push(`${itemLabel}:missing_legacy_meaning`);
    if (definition !== normalizedQualityText(item?.meaning)) {
      issues.push(`${itemLabel}:meaning_not_definition_fallback`);
    }
    if (COURSE_V3_3_GENERIC_DEFINITION_RE.test(String(item?.definition || ''))) {
      issues.push(`${itemLabel}:generic_target_definition`);
    }
    const nonDefinitions = [
      item?.surface,
      item?.example,
      ...(Array.isArray(item?.collocations) ? item.collocations : []),
    ].map(normalizedQualityText).filter(Boolean);
    if (definition && nonDefinitions.includes(definition)) {
      issues.push(`${itemLabel}:definition_repeats_lexical_evidence`);
    }
  }

  const recycling = chapter.lexicalRecycling;
  const recyclingItems = Array.isArray(recycling?.items) ? recycling.items : [];
  const actualRatio = vocabulary.length ? recyclingItems.length / vocabulary.length : 0;
  if (recycling?.targetRatio !== 0.25) issues.push(`${label}:invalid_recycling_target_ratio`);
  // The plan may honestly fall short of its 25% target when the chapter corpus
  // offers fewer genuine bridges; it may never pad with unrelated items and
  // never drop below 10%.
  if (recyclingItems.length < Math.max(1, Math.ceil(vocabulary.length * 0.1))) {
    issues.push(`${label}:invalid_recycling_count`);
  }
  if (Math.abs(Number(recycling?.actualRatio) - actualRatio) > 0.0001) {
    issues.push(`${label}:invalid_recycling_actual_ratio`);
  }
  if (actualRatio < 0.1 || actualRatio > 0.3) {
    issues.push(`${label}:recycling_ratio_outside_10_30_percent`);
  }
  const exercises = (chapter.lessons || []).flatMap((lesson) => lesson.exercises || []);
  const exercisedConceptIds = new Set(
    exercises.map((exercise) => String(exercise?.conceptId || '').trim()).filter(Boolean),
  );
  for (const item of recyclingItems) {
    const itemLabel = `${label}:recycling:${item?.conceptId || 'unknown-concept'}`;
    if (!knownConceptIds.has(String(item?.conceptId || ''))) {
      issues.push(`${itemLabel}:unknown_recycled_concept`);
    }
    if (!String(item?.sourceLessonId || '').startsWith(`${chapter.language}-`)
      || !String(item?.sourceLessonId || '').endsWith('-vocabulary_form')) {
      issues.push(`${itemLabel}:invalid_recycling_source_lesson`);
    }
    // Every bridge must carry textual evidence that the recycled item belongs
    // in this chapter's world.
    const bridgeTokens = Array.isArray(item?.matchedTokens) ? item.matchedTokens.filter(Boolean) : [];
    if (
      item?.strategy !== 'within_chapter_delayed_retrieval'
      && item?.strategy !== 'authored_corpus_overlap'
      && !bridgeTokens.length
    ) {
      issues.push(`${itemLabel}:recycling_without_corpus_bridge`);
    }
    if (!String(item?.recyclingPrompt || '').trim()
      || !normalizedQualityText(item.recyclingPrompt).includes(
        normalizedQualityText(item.bridgeGoal),
      )) {
      issues.push(`${itemLabel}:recycling_prompt_not_topic_linked`);
    }
    if (!exercisedConceptIds.has(String(item?.conceptId || ''))) {
      issues.push(`${itemLabel}:recycled_concept_not_retrieved_in_lesson`);
    }
  }

  const expectedOutcomeId = `${chapter.language}-${chapter.topicId}-outcome`;
  const expectedMissionId = `${chapter.language}-${chapter.topicId}-voice-mission`;
  if (chapter.outcomeId !== expectedOutcomeId) issues.push(`${label}:invalid_outcome_id`);
  if (chapter.missionId !== expectedMissionId) issues.push(`${label}:invalid_mission_id`);
  if (!Array.isArray(chapter.successCriteria)
    || chapter.successCriteria.length < 1
    || chapter.successCriteria.length > 4) {
    issues.push(`${label}:invalid_success_criteria`);
  }
  if (chapter.voiceMission?.id !== expectedMissionId
    || chapter.voiceMission?.outcomeId !== expectedOutcomeId
    || !String(chapter.voiceMission?.communicativeGoal || '').trim()
    || !String(chapter.voiceMission?.retryPath || '').startsWith('#lesson?')
    || !String(chapter.voiceMission?.returnRoute || '').startsWith('#lesson?')) {
    issues.push(`${label}:invalid_voice_mission_contract`);
  }

  for (const lesson of chapter.lessons || []) {
    const lessonLabel = `${label}:${lesson?.id || 'unknown-lesson'}`;
    if (lesson?.outcomeId !== expectedOutcomeId) issues.push(`${lessonLabel}:outcome_id_mismatch`);
    if (lesson?.missionId !== expectedMissionId) issues.push(`${lessonLabel}:mission_id_mismatch`);
    if (!Array.isArray(lesson?.successCriteria)
      || lesson.successCriteria.length < 1
      || lesson.successCriteria.length > 4) {
      issues.push(`${lessonLabel}:invalid_success_criteria`);
    }
    if (!sameValues(
      lesson?.learningSequence,
      ['teach', 'notice', 'practise', 'transfer', 'retrieve'],
    )) {
      issues.push(`${lessonLabel}:invalid_learning_sequence`);
    }
    for (const field of ['instruction', 'grammarInstruction', 'pronunciationInstruction', 'cultureInstruction']) {
      if (!String(lesson?.[field] || '').trim()) issues.push(`${lessonLabel}:missing_${field}`);
    }
    for (const exercise of lesson?.exercises || []) {
      const exerciseLabel = `${lessonLabel}:${exercise?.id || 'unknown-exercise'}`;
      if (!['controlled', 'guided', 'diagnostic', ...COURSE_V3_3_OPEN_MODES]
        .includes(exercise?.activityMode)) {
        issues.push(`${exerciseLabel}:invalid_activity_mode`);
      }
      if (!['notice', 'practise', 'transfer', 'retrieve'].includes(exercise?.phase)) {
        issues.push(`${exerciseLabel}:invalid_learning_phase`);
      }
      if (!COURSE_V3_3_SCENARIO_DOMAINS.has(exercise?.scenarioDomain)
        || !String(exercise?.scenarioId || '').trim()) {
        issues.push(`${exerciseLabel}:invalid_scenario_binding`);
      }
    }
  }

  const productiveCount = exercises.filter((exercise) => (
    COURSE_V3_3_OPEN_MODES.has(exercise?.activityMode)
  )).length;
  if (productiveCount !== COURSE_V3_3_PRODUCTIVE_COUNTS[chapter.level]) {
    issues.push(`${label}:invalid_level_activity_distribution`);
  }
  if (chapter.level === 'A0') {
    const controlledRatio = exercises.filter((exercise) => (
      ['controlled', 'guided'].includes(exercise?.activityMode)
    )).length / Math.max(1, exercises.length);
    if (controlledRatio < 0.65 || controlledRatio > 0.75) {
      issues.push(`${label}:a0_controlled_ratio_outside_target`);
    }
    if (exercises.some((exercise) => exercise?.responseType === 'long_text')) {
      issues.push(`${label}:a0_abstract_long_form_activity`);
    }
  }
  if (['B1', 'B2'].includes(chapter.level)) {
    const ratio = productiveCount / Math.max(1, exercises.length);
    if (ratio < 0.6 || ratio > 0.7) issues.push(`${label}:independent_productive_ratio_outside_60_70`);
  }
  if (['C1', 'C2'].includes(chapter.level)) {
    const ratio = productiveCount / Math.max(1, exercises.length);
    if (ratio < 0.75) issues.push(`${label}:proficient_open_ratio_below_75`);
  }
  if (['B1', 'B2', 'C1', 'C2'].includes(chapter.level)) {
    const everydayCount = exercises.filter((exercise) => (
      ['everyday', 'social', 'community'].includes(exercise?.scenarioDomain)
    )).length;
    if (everydayCount / Math.max(1, exercises.length) < 0.6) {
      issues.push(`${label}:everyday_scenario_ratio_below_60`);
    }
  }
  if (chapter.language === 'es') {
    const recyclingCorpus = recyclingItems.map((item) => item.recyclingPrompt).join(' ');
    if (/\búsal[oa]s?\b/iu.test(recyclingCorpus)) {
      issues.push(`${label}:gendered_recycling_clitic`);
    }
  }
  return issues;
}

export function courseCatalogSummaryV3(catalog, overlays = buildLocaleOverlaysV3()) {
  return countCatalog(Array.isArray(catalog) ? catalog : [], Array.isArray(overlays) ? overlays : []);
}

export function auditCourseCatalogV3(catalog, {
  overlays = buildLocaleOverlaysV3(),
  strictRelease = false,
  maxIssues = 5000,
  targetLanguages,
  overlayPairs,
  releaseTier = DEFAULT_COURSE_V3_RELEASE_TIER,
  audioReadiness = null,
} = {}) {
  const packs = Array.isArray(catalog) ? catalog : [];
  const localeOverlays = Array.isArray(overlays) ? overlays : [];
  const summary = countCatalog(packs, localeOverlays);
  const issues = [];
  const issueCounts = {};
  let issueCount = 0;
  const storedIssueLimit = Math.max(0, Math.floor(Number(maxIssues) || 0));
  const add = (issue) => {
    const normalized = String(issue || 'unknown_issue');
    const category = normalized.split(':').at(-1) || 'unknown_issue';
    issueCount += 1;
    issueCounts[category] = (issueCounts[category] || 0) + 1;
    if (issues.length < storedIssueLimit) issues.push(normalized);
  };
  const normalizedReleaseTier = String(
    releaseTier || DEFAULT_COURSE_V3_RELEASE_TIER,
  ).trim().toLowerCase();
  const auditedReleaseTier = COURSE_V3_RELEASE_TIERS.includes(normalizedReleaseTier)
    ? normalizedReleaseTier
    : DEFAULT_COURSE_V3_RELEASE_TIER;
  if (strictRelease && auditedReleaseTier !== normalizedReleaseTier) {
    add(`catalog:invalid_release_tier_${normalizedReleaseTier || 'empty'}`);
  }
  if (strictRelease
    && auditedReleaseTier === 'published'
    && audioReadiness?.ok !== true) {
    add('catalog:course_audio_not_release_ready');
  }
  const requestedTargetLanguages = targetLanguages === undefined
    ? [...ALLOWED_LANGS]
    : [...new Set((Array.isArray(targetLanguages) ? targetLanguages : [])
      .map((language) => String(language || '').trim().toLowerCase())
      .filter(Boolean))];
  const invalidTargetLanguages = requestedTargetLanguages.filter(
    (language) => !ALLOWED_LANGS.includes(language),
  );
  const auditedTargetLanguages = requestedTargetLanguages.filter(
    (language) => ALLOWED_LANGS.includes(language),
  );
  if (!auditedTargetLanguages.length) add('catalog:missing_target_languages');
  invalidTargetLanguages.forEach((language) => add(`catalog:invalid_target_language_${language}`));
  const requestedOverlayPairs = overlayPairs === undefined
    ? auditedTargetLanguages.flatMap((targetLanguage) => (
      ALLOWED_LANGS
        .filter((nativeLanguage) => nativeLanguage !== targetLanguage)
        .map((nativeLanguage) => ({ targetLanguage, nativeLanguage }))
    ))
    : Array.isArray(overlayPairs) ? overlayPairs : [];
  const normalizedOverlayPairs = [];
  const seenRequestedOverlayPairs = new Set();
  for (const pair of requestedOverlayPairs) {
    const targetLanguage = String(pair?.targetLanguage || '').trim().toLowerCase();
    const nativeLanguage = String(pair?.nativeLanguage || '').trim().toLowerCase();
    const key = `${targetLanguage}:${nativeLanguage}`;
    if (!targetLanguage
      || !nativeLanguage
      || targetLanguage === nativeLanguage
      || !auditedTargetLanguages.includes(targetLanguage)
      || !ALLOWED_LANGS.includes(nativeLanguage)) {
      add(`catalog:invalid_overlay_pair_${key}`);
      continue;
    }
    if (seenRequestedOverlayPairs.has(key)) continue;
    seenRequestedOverlayPairs.add(key);
    normalizedOverlayPairs.push({ targetLanguage, nativeLanguage });
  }
  if (!normalizedOverlayPairs.length) add('catalog:missing_overlay_pairs');
  const expectedCounts = courseV3ExpectedCountsForLanguages(
    auditedTargetLanguages,
    normalizedOverlayPairs,
  );

  const profileAudit = validateCourseLanguageProfiles();
  profileAudit.issues.forEach((issue) => add(`profile:${issue}`));

  for (const key of ['packs', 'chapters', 'lessons', 'readings', 'listenings', 'localeOverlays']) {
    if (summary[key] !== expectedCounts[key]) {
      add(`catalog:${key}:expected_${expectedCounts[key]}:found_${summary[key]}`);
    }
  }

  const expectedPackIds = new Set(auditedTargetLanguages.flatMap((language) => HABLAYA_LEVELS.map(
    (level) => `course-v3-${language}-${level.toLowerCase()}`,
  )));
  const knownConceptIdsByLanguage = new Map(auditedTargetLanguages.map((language) => [
    language,
    new Set(packs
      .filter((pack) => pack?.language === language)
      .flatMap((pack) => pack?.chapters || [])
      .flatMap((chapter) => chapter?.vocabulary || [])
      .map((item) => String(item?.conceptId || '').trim())
      .filter(Boolean)),
  ]));
  const seenPackIds = new Set();
  const releasedTextCorpus = [];
  const editorialInstructions = {
    en: { pronunciation: [], culture: [] },
    es: { pronunciation: [], culture: [] },
  };
  const authoredTaskPrompts = {
    en: { comprehension: [], production: [] },
    es: { comprehension: [], production: [] },
  };
  for (const pack of packs) {
    const label = pack?.id || 'unknown-pack';
    if (!pack || pack.schema !== COURSE_V3_SCHEMA) add(`${label}:invalid_schema`);
    if (pack?.catalogVersion !== COURSE_V3_CATALOG_VERSION) add(`${label}:invalid_catalog_version`);
    if (!String(pack?.contentVersion || '').trim()) add(`${label}:missing_content_version`);
    if (seenPackIds.has(pack?.id)) add(`${label}:duplicate_pack_id`);
    seenPackIds.add(pack?.id);
    if (!expectedPackIds.has(pack?.id)) add(`${label}:unexpected_pack`);
    reviewIssues(pack?.review, label, strictRelease, auditedReleaseTier).forEach(add);
    provenanceIssues(pack?.provenance, label, strictRelease, auditedReleaseTier).forEach(add);
    if (strictRelease && pack?.provenance?.source === 'course-v3-deterministic-catalog') {
      add(`${label}:placeholder_provenance`);
    }
    const profile = courseLanguageProfile(pack?.language);
    profileConsistencyIssues(pack || {}, profile, label).forEach(add);

    const expectedTopics = topicsForLevel(pack?.level).map((topic) => topic.topicId);
    const chapters = Array.isArray(pack?.chapters) ? pack.chapters : [];
    if (chapters.length !== 6) add(`${label}:expected_six_chapters`);
    const actualTopics = chapters.map((chapter) => chapter.topicId);
    if (JSON.stringify(actualTopics) !== JSON.stringify(expectedTopics)) add(`${label}:canonical_topic_order_mismatch`);
    const seenContentIds = new Set();
    const readingGenreSignatures = new Set();
    const listeningGenreSignatures = new Set();
    for (const chapter of chapters) {
      const chapterLabel = `${label}:${chapter?.topicId || 'unknown-chapter'}`;
      reviewIssues(chapter?.review, chapterLabel, strictRelease, auditedReleaseTier).forEach(add);
      provenanceIssues(
        chapter?.provenance,
        chapterLabel,
        strictRelease,
        auditedReleaseTier,
      ).forEach(add);
      if (strictRelease && chapter?.provenance?.source === 'course-v3-deterministic-catalog') {
        add(`${chapterLabel}:placeholder_provenance`);
      }
      if (chapter?.id !== chapter?.topicId) add(`${chapterLabel}:unstable_chapter_id`);
      if (chapter?.language !== pack.language || chapter?.level !== pack.level) add(`${chapterLabel}:scope_mismatch`);
      if (chapter?.contentVersion !== pack.contentVersion) add(`${chapterLabel}:content_version_mismatch`);
      if (!sameValues(chapter?.languageFocus, pack.languageFocus)) {
        add(`${chapterLabel}:language_focus_mismatch`);
      }
      vocabularyIssues(chapter || {}, pack, chapterLabel, strictRelease).forEach(add);
      modalityIssues(chapter || {}, chapterLabel).forEach(add);
      const expectedAssets = ['A0', 'A1', 'A2'].includes(chapter?.level) ? 4 : 2;
      if (chapter?.readings?.length !== expectedAssets) {
        add(`${chapterLabel}:expected_${expectedAssets}_readings`);
      }
      if (chapter?.listenings?.length !== expectedAssets) {
        add(`${chapterLabel}:expected_${expectedAssets}_listenings`);
      }
      for (const asset of chapter?.readings || []) {
        const title = String(asset?.title || '');
        const chapterTitle = String(chapter?.title || '');
        readingGenreSignatures.add(
          normalizedQualityText(title.startsWith(chapterTitle)
            ? title.slice(chapterTitle.length)
            : title),
        );
      }
      for (const asset of chapter?.listenings || []) {
        const title = String(asset?.title || '');
        const chapterTitle = String(chapter?.title || '');
        listeningGenreSignatures.add(
          normalizedQualityText(title.startsWith(chapterTitle)
            ? title.slice(chapterTitle.length)
            : title),
        );
      }
      const lessons = Array.isArray(chapter?.lessons) ? chapter.lessons : [];
      if (lessons.length !== 6) add(`${chapterLabel}:expected_six_lessons`);
      const kinds = lessons.map((lesson) => lesson.kind);
      if (JSON.stringify(kinds) !== JSON.stringify(COURSE_V3_LESSON_KINDS)) {
        add(`${chapterLabel}:lesson_sequence_mismatch`);
      }
      for (const collection of [
        chapter?.vocabulary,
        chapter?.readings,
        chapter?.listenings,
        chapter?.lessons,
      ]) {
        for (const item of collection || []) {
          if (!item?.id) add(`${chapterLabel}:missing_content_id`);
          else if (seenContentIds.has(item.id)) add(`${chapterLabel}:${item.id}:duplicate_content_id`);
          else seenContentIds.add(item.id);
          // A chapter-level native-language sign-off covers its child assets.
          // Child review records remain useful for editorial workflow validity,
          // but do not each require duplicated publisher attribution.
          reviewIssues(item?.review, `${chapterLabel}:${item?.id}`, false).forEach(add);
          if (item?.contentVersion && item.contentVersion !== pack.contentVersion) {
            add(`${chapterLabel}:${item?.id}:content_version_mismatch`);
          }
        }
      }
      for (const asset of chapter?.listenings || []) {
        listeningContractIssues(
          asset,
          pack,
          profile,
          `${chapterLabel}:${asset?.id || 'unknown-listening'}`,
          strictRelease,
          chapter?.review?.status === 'published',
        ).forEach(add);
      }
      releaseLanguageIssues(
        chapter || {},
        pack,
        profile,
        chapterLabel,
        auditedReleaseTier,
      ).forEach(add);
      if (strictRelease) {
        materializationIssues(chapter || {}, chapterLabel, profile, auditedReleaseTier)
          .forEach(add);
        if (['en', 'es'].includes(pack.language)) {
          courseV32ChapterQualityIssues(chapter || {}, chapterLabel).forEach(add);
          courseV33ChapterQualityIssues(
            chapter || {},
            chapterLabel,
            knownConceptIdsByLanguage.get(pack.language),
          ).forEach(add);
          if (chapter.level !== 'A0' || !chapter.contentRevision) {
          releasedTextCorpus.push(...authoredTextEntries(chapter || {}));
          editorialInstructions[pack.language].pronunciation.push(
            normalizedQualityText(chapter?.pronunciationInstruction),
          );
          editorialInstructions[pack.language].culture.push(
            normalizedQualityText(chapter?.cultureInstruction),
          );
          authoredTaskPrompts[pack.language].comprehension.push(
            ...[...(chapter?.readings || []), ...(chapter?.listenings || [])]
              .flatMap((asset) => asset.comprehension || [])
              .map((item) => normalizedQualityText(item.prompt))
              .filter(Boolean),
          );
          authoredTaskPrompts[pack.language].production.push(
            ...[
              chapter?.productionTask?.speakingPrompt,
              chapter?.productionTask?.writingPrompt,
              chapter?.productionTask?.interactionPrompt,
              chapter?.productionTask?.assessment?.modelResponse,
              chapter?.masteryCheck?.assessment?.modelResponse,
            ].map((value) => normalizedQualityText(value)).filter(Boolean),
          );
          }
        }
      }
    }
    if (strictRelease && ['en', 'es'].includes(pack?.language)) {
      if ([...readingGenreSignatures].filter(Boolean).length < 4) {
        add(`${label}:insufficient_reading_genre_variety`);
      }
      if ([...listeningGenreSignatures].filter(Boolean).length < 4) {
        add(`${label}:insufficient_listening_genre_variety`);
      }
    }

    if (pack?.schema === COURSE_V3_SCHEMA) {
      assessmentLinkageIssues(pack, label).forEach(add);
      const publicLeakPaths = walkPrivateKeys(publicCoursePackV3(pack));
      publicLeakPaths.forEach((path) => add(`${label}:public_private_leak:${path}`));
    }
  }
  if (strictRelease && releasedTextCorpus.length) {
    const seenTexts = new Map();
    const repeatedSentences = new Map();
    for (const entry of releasedTextCorpus) {
      const textKey = `${entry.language}:${normalizedQualityText(entry.text)}`;
      if (seenTexts.has(textKey)) {
        add(`${entry.id}:duplicate_authored_text_across_catalog`);
      } else {
        seenTexts.set(textKey, entry.id);
      }
      for (const sentence of String(entry.text || '').split(/(?<=[.!?])\s+/u)) {
        const normalizedSentence = normalizedQualityText(sentence);
        if (normalizedSentence.split(' ').filter(Boolean).length < 8) continue;
        const sentenceKey = `${entry.language}:${normalizedSentence}`;
        repeatedSentences.set(sentenceKey, (repeatedSentences.get(sentenceKey) || 0) + 1);
      }
    }
    for (const [sentenceKey, count] of repeatedSentences) {
      if (count > 2) {
        const language = sentenceKey.split(':', 1)[0];
        add(`catalog:${language}:repeated_long_sentence_gt_2`);
      }
    }
    const corpusWithFourGrams = releasedTextCorpus.map((entry) => ({
      ...entry,
      fourGrams: textFourGrams(entry.text),
    }));
    for (let left = 0; left < corpusWithFourGrams.length; left += 1) {
      for (let right = left + 1; right < corpusWithFourGrams.length; right += 1) {
        const leftEntry = corpusWithFourGrams[left];
        const rightEntry = corpusWithFourGrams[right];
        if (leftEntry.language !== rightEntry.language) continue;
        if (fourGramSetJaccard(leftEntry.fourGrams, rightEntry.fourGrams) >= 0.35) {
          add(
            `${leftEntry.id}:${rightEntry.id}:four_gram_overlap_gte_35_across_catalog`,
          );
        }
      }
    }
  }
  if (strictRelease) {
    for (const language of auditedTargetLanguages.filter((value) => ['en', 'es'].includes(value))) {
      for (const kind of ['pronunciation', 'culture']) {
        const instructions = editorialInstructions[language][kind].filter(Boolean);
        if (new Set(instructions).size !== instructions.length) {
          add(`catalog:${language}:duplicate_${kind}_instruction`);
        }
      }
      for (const kind of ['comprehension', 'production']) {
        const prompts = authoredTaskPrompts[language][kind].filter(Boolean);
        if (new Set(prompts).size !== prompts.length) {
          add(`catalog:${language}:duplicate_${kind}_task_text`);
        }
      }
    }
  }
  for (const expectedId of expectedPackIds) {
    if (!seenPackIds.has(expectedId)) add(`${expectedId}:missing_pack`);
  }

  const expectedOverlayIds = new Set(normalizedOverlayPairs.map(
    ({ targetLanguage, nativeLanguage }) => (
      `course-v3-overlay-${targetLanguage}-${nativeLanguage}`
    ),
  ));
  const overlayIds = new Set();
  for (const overlay of localeOverlays) {
    const label = overlay?.id || 'unknown-overlay';
    if (overlayIds.has(label)) add(`${label}:duplicate_overlay_id`);
    overlayIds.add(label);
    if (overlay?.schema !== 'LocaleOverlayV3') add(`${label}:invalid_schema`);
    if (!ALLOWED_LANGS.includes(overlay?.targetLanguage)) add(`${label}:invalid_target_language`);
    if (!ALLOWED_LANGS.includes(overlay?.nativeLanguage)) add(`${label}:invalid_native_language`);
    if (overlay?.targetLanguage === overlay?.nativeLanguage) add(`${label}:same_language_pair`);
    if (label !== `course-v3-overlay-${overlay?.targetLanguage}-${overlay?.nativeLanguage}`) {
      add(`${label}:unstable_overlay_id`);
    }
    if (!expectedOverlayIds.has(label)) add(`${label}:unexpected_overlay`);
    if (overlay?.chapters?.length !== 42) add(`${label}:expected_42_chapters`);
    reviewIssues(overlay?.review, label, strictRelease, auditedReleaseTier).forEach(add);
    if (strictRelease) {
      for (const chapter of overlay?.chapters || []) {
        const overlayChapterLabel = `${label}:${chapter.chapterId}`;
        reviewIssues(chapter.review, overlayChapterLabel, true, auditedReleaseTier).forEach(add);
        if (!String(chapter.title || '').trim()) add(`${overlayChapterLabel}:missing_title`);
        if (!String(chapter.instruction || '').trim()) add(`${overlayChapterLabel}:missing_instruction`);
        if (!chapter.glossary || !Object.keys(chapter.glossary).length) add(`${overlayChapterLabel}:missing_glossary`);
        if (!chapter.questions || !Object.keys(chapter.questions).length) add(`${overlayChapterLabel}:missing_questions`);
        if (!chapter.explanations || !Object.keys(chapter.explanations).length) {
          add(`${overlayChapterLabel}:missing_explanations`);
        }
        if (['en', 'es'].includes(overlay.targetLanguage)
          && ['en', 'es'].includes(overlay.nativeLanguage)) {
          const targetChapter = packs
            .find((pack) => pack.language === overlay.targetLanguage
              && (pack.chapters || []).some((item) => item.topicId === chapter.chapterId))
            ?.chapters?.find((item) => item.topicId === chapter.chapterId);
          const vocabulary = targetChapter?.vocabulary || [];
          if (Object.keys(chapter.glossary || {}).length !== vocabulary.length) {
            add(`${overlayChapterLabel}:glossary_vocabulary_count_mismatch`);
          }
          for (const item of vocabulary) {
            const gloss = String(chapter.glossary?.[item.surface] || '').trim();
            if (!gloss) add(`${overlayChapterLabel}:${item.id}:missing_overlay_gloss`);
            if (gloss && normalizedQualityText(gloss) === normalizedQualityText(item.definition)) {
              add(`${overlayChapterLabel}:${item.id}:overlay_gloss_repeats_definition`);
            }
          }
        }
        releaseOverlayLanguageIssues(
          overlay,
          chapter,
          overlayChapterLabel,
          auditedReleaseTier,
        ).forEach(add);
      }
    }
  }
  for (const expectedId of expectedOverlayIds) {
    if (!overlayIds.has(expectedId)) add(`${expectedId}:missing_overlay`);
  }

  return {
    ok: issueCount === 0,
    mode: strictRelease ? 'strict-release' : 'structural',
    releaseTier: strictRelease ? auditedReleaseTier : null,
    summary,
    expected: expectedCounts,
    targetLanguages: auditedTargetLanguages,
    overlayPairs: normalizedOverlayPairs,
    issueCount,
    issueCounts: Object.fromEntries(
      Object.entries(issueCounts).sort((left, right) => (
        right[1] - left[1] || left[0].localeCompare(right[0])
      )),
    ),
    issues,
    truncated: issueCount > issues.length,
  };
}
