// Course & Library V3 presentation model.
//
// This module intentionally has no DOM, API, or i18n dependencies. Both the
// Learn shelf and the structured Lesson player use the same defensive public
// model, while private assessment fields remain server-only.

export const COURSE_LEVELS_V3 = Object.freeze(['A0', 'A1', 'A2', 'B1', 'B2', 'C1', 'C2']);

export const LESSON_KIND_ORDER_V3 = Object.freeze([
  'discover',
  'vocabulary',
  'read',
  'listen',
  'produce',
  'mastery',
]);

const LESSON_KIND_ALIASES = Object.freeze({
  discover: 'discover',
  explore: 'discover',
  teach: 'discover',
  grammar: 'discover',
  culture: 'discover',
  pronunciation: 'discover',
  vocabulary: 'vocabulary',
  vocabulary_form: 'vocabulary',
  vocab: 'vocabulary',
  form: 'vocabulary',
  read: 'read',
  reading: 'read',
  listen: 'listen',
  listening: 'listen',
  produce: 'produce',
  speaking: 'produce',
  writing: 'produce',
  conversation: 'produce',
  roleplay: 'produce',
  transfer: 'mastery',
  master: 'mastery',
  mastery: 'mastery',
  mastery_check: 'mastery',
  checkpoint: 'mastery',
});

export const LESSON_KIND_META_V3 = Object.freeze({
  discover: { icon: 'fa-compass', fallback: 'Discover', collection: 'grammar' },
  vocabulary: { icon: 'fa-layer-group', fallback: 'Vocabulary', collection: 'vocabulary' },
  read: { icon: 'fa-book-open-reader', fallback: 'Read', collection: 'readings' },
  listen: { icon: 'fa-headphones-simple', fallback: 'Listen', collection: 'listening' },
  produce: { icon: 'fa-comments', fallback: 'Produce', collection: 'production' },
  mastery: { icon: 'fa-award', fallback: 'Master', collection: 'assessments' },
});

const CHAPTER_STATES = new Set([
  'locked',
  'available',
  'in_progress',
  'current',
  'repair',
  'review_due',
  'mastery_ready',
  'mastered',
  'completed',
]);

const LESSON_STATES = new Set([
  'locked',
  'available',
  'not_started',
  'in_progress',
  'review_due',
  'completed',
  'mastered',
]);

function asObject(value) {
  return value && typeof value === 'object' && !Array.isArray(value) ? value : {};
}

function asArray(value) {
  return Array.isArray(value) ? value : [];
}

function text(value, fallback = '') {
  const clean = String(value ?? '').trim();
  return clean || fallback;
}

function number(value, fallback = 0) {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : fallback;
}

function bool(value, fallback = false) {
  return typeof value === 'boolean' ? value : fallback;
}

function clampPct(value) {
  const numeric = number(value);
  return Math.max(0, Math.min(100, Math.round(numeric <= 1 && numeric > 0 ? numeric * 100 : numeric)));
}

function uniqueStrings(values, limit = 20) {
  const seen = new Set();
  return asArray(values)
    .map((value) => text(
      value && typeof value === 'object'
        ? value.text || value.label || value.title || value.id
        : value,
    ))
    .filter((value) => {
      if (!value || seen.has(value)) return false;
      seen.add(value);
      return true;
    })
    .slice(0, limit);
}

function stableId(value, fallback) {
  const clean = text(value);
  return clean && clean.length <= 160 ? clean : fallback;
}

function normalizedGlossary(glossary) {
  const source = asObject(glossary);
  return new Map(Object.entries(source).map(([surface, meaning]) => [
    text(surface).normalize('NFKC').toLocaleLowerCase(),
    text(meaning),
  ]).filter(([surface, meaning]) => surface && meaning));
}

function glossaryMeaning(glossary, surface, fallback = '') {
  const exact = text(asObject(glossary)[surface]);
  if (exact) return exact;
  return normalizedGlossary(glossary).get(
    text(surface).normalize('NFKC').toLocaleLowerCase(),
  ) || fallback;
}

export function escapeCourseHtmlV3(value) {
  return String(value ?? '').replace(/[&<>"']/g, (char) => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;',
  })[char]);
}

export function normalizeLessonKindV3(value, index = 0) {
  const raw = text(value).toLowerCase().replace(/[\s-]+/g, '_');
  return LESSON_KIND_ALIASES[raw] || LESSON_KIND_ORDER_V3[index] || 'discover';
}

function normalizeVocabularyItem(item, index, lessonId, glossary = {}) {
  const source = asObject(item);
  const lemma = text(source.lemma || source.word || source.term || source.target || source.surface);
  const definition = text(source.definition || source.meaning);
  return {
    id: stableId(source.contentId || source.id || source.key, `${lessonId}:vocab:${index + 1}`),
    lemma,
    definition,
    meaning: text(source.meaning || source.definition),
    gloss: glossaryMeaning(
      glossary,
      lemma,
      text(source.gloss || source.translation || source.native),
    ),
    definitionLanguage: text(source.definitionLanguage),
    definitionType: text(source.definitionType),
    definitionFrame: text(source.definitionFrame),
    example: text(source.example || source.exampleSentence || source.sentence),
    exampleMeaning: text(source.exampleMeaning || source.exampleTranslation),
    pronunciation: text(source.pronunciation || source.ipa || source.romanization),
    partOfSpeech: text(source.partOfSpeech || source.pos),
    audioText: text(source.audioText || source.lemma || source.word || source.term),
    register: text(source.register),
    notes: text(source.notes),
    variants: uniqueStrings(source.variants, 12),
    collocations: uniqueStrings(source.collocations, 8),
    contrasts: uniqueStrings(source.contrasts || source.contrast, 8),
    conceptId: stableId(source.conceptId, ''),
    firstSeenIn: stableId(source.firstSeenIn, ''),
    introducedInChapterId: stableId(source.introducedInChapterId, ''),
    recycledFrom: stableId(source.recycledFrom, ''),
    recyclingPrompt: text(source.recyclingPrompt),
    isRecycled: source.isRecycled === true,
  };
}

function normalizeQuestion(item, index, lessonId) {
  const source = asObject(item);
  return {
    id: stableId(source.id || source.contentId, `${lessonId}:question:${index + 1}`),
    prompt: text(source.prompt || source.question || source.instruction),
    responseType: text(source.responseType || source.type, 'text'),
    options: uniqueStrings(source.options, 8),
    publicTargetText: text(source.publicTargetText || source.targetText),
    nativeTranslation: text(source.nativeTranslation || source.gloss),
  };
}

function normalizeReading(source, lessonId, suffix = 'reading') {
  const value = asObject(source);
  if (!Object.keys(value).length && typeof source !== 'string') return null;
  return {
    id: stableId(value.contentId || value.id, `${lessonId}:${suffix}`),
    title: text(value.title),
    text: text(typeof source === 'string' ? source : value.text || value.body || value.passage),
    introduction: text(value.introduction || value.instructions),
    sourceLabel: text(value.sourceLabel || value.source),
    estimatedMinutes: Math.max(1, number(value.estimatedMinutes || value.minutes, 3)),
    questions: asArray(value.questions || value.comprehensionItems || value.comprehension)
      .map((question, index) => normalizeQuestion(question, index, lessonId)),
  };
}

function normalizeListening(source, lessonId, suffix = 'listening') {
  const value = asObject(source);
  const reviewedAudio = asObject(value.audio);
  if (!Object.keys(value).length && typeof source !== 'string') return null;
  const transcript = text(typeof source === 'string' ? source : value.transcript || value.script || value.text);
  const transcriptPolicy = asObject(value.transcriptPolicy);
  const transcriptReveal = text(
    value.transcriptReveal
    || value.revealPolicy
    || (transcriptPolicy.initial === 'hidden' ? 'after_listens' : ''),
    'after_listens',
  );
  return {
    id: stableId(value.contentId || value.id, `${lessonId}:${suffix}`),
    title: text(value.title),
    introduction: text(value.introduction || value.instructions),
    audioText: text(value.audioText || value.ttsText || transcript),
    audioUrl: text(reviewedAudio.url || value.audioUrl),
    alignmentUrl: text(reviewedAudio.alignmentUrl || value.alignmentUrl),
    audioSha256: text(reviewedAudio.sha256 || value.audioSha256),
    audioAssetVersion: text(reviewedAudio.assetVersion || value.audioAssetVersion),
    transcript,
    transcriptReveal,
    revealAfterAttempts: transcriptReveal === 'always' || transcriptReveal === 'immediate'
      ? 0
      : Math.max(1, number(value.revealAfterAttempts ?? transcriptPolicy.revealAfterAttempts, 1)),
    learnerCanReveal: transcriptPolicy.learnerCanReveal !== false,
    durationSec: Math.max(0, number(
      value.durationSec
      || (number(reviewedAudio.durationMs) > 0 ? number(reviewedAudio.durationMs) / 1000 : 0)
      || value.estimatedSeconds
      || value.durationTargetSeconds,
    )),
    personaId: text(value.personaId || value.voice || value.voiceId),
    dialect: text(value.dialect || value.variant),
    questions: asArray(value.questions || value.comprehensionItems || value.comprehension)
      .map((question, index) => normalizeQuestion(question, index, lessonId)),
  };
}

function lessonState(source, progress, chapterState, lessonIndex) {
  const explicit = text(progress.status || source.status).toLowerCase();
  if (LESSON_STATES.has(explicit)) return explicit;
  if (source.locked === true || chapterState === 'locked') return 'locked';
  if (progress.completed === true || source.completed === true) return 'completed';
  if (number(progress.progressPct || source.progressPct) > 0) return 'in_progress';
  return lessonIndex === 0 ? 'available' : 'not_started';
}

export function normalizeCourseLessonV3(rawLesson, {
  index = 0,
  chapterId = '',
  chapterState = 'available',
  progress = null,
  level = '',
  contentVersion = '',
  nativeInstruction = '',
  glossary = {},
} = {}) {
  const source = asObject(rawLesson);
  const progressSource = asObject(progress);
  const id = stableId(
    source.contentId || source.lessonId || source.id,
    `${chapterId || 'chapter'}:lesson:${index + 1}`,
  );
  const kind = normalizeLessonKindV3(
    source.kind || source.lessonKind || source.lessonType || source.type,
    index,
  );
  const readingSources = asArray(source.readings || source.readingAssets);
  const listeningSources = asArray(source.listenings || source.listeningAssets);
  const reading = normalizeReading(source.reading || readingSources[0] || source.passage, id);
  const listening = normalizeListening(source.listening || listeningSources[0] || source.audio, id);
  const vocabulary = asArray(
    source.vocabulary || source.vocabularyItems || source.lexicalItems || source.words,
  )
    .map((item, itemIndex) => normalizeVocabularyItem(item, itemIndex, id, glossary))
    // Structural catalog placeholders carry stable IDs and localization keys
    // before editorial material is published. Never turn those into blank
    // learner-facing flashcards.
    .filter((item) => item.lemma);
  const publicQuestions = asArray(
    source.questions || source.comprehensionItems || source.exercises,
  ).map((item, itemIndex) => normalizeQuestion(item, itemIndex, id));
  const state = lessonState(source, progressSource, chapterState, index);
  return {
    id,
    contentId: stableId(source.contentId || id, id),
    lessonId: stableId(source.lessonId || source.id || id, id),
    chapterId,
    level,
    contentVersion: text(source.contentVersion, contentVersion),
    kind,
    title: text(source.title, LESSON_KIND_META_V3[kind]?.fallback || `Lesson ${index + 1}`),
    description: text(source.description || source.summary || source.introduction),
    instructions: text(source.instructions || source.instruction),
    nativeInstruction: text(nativeInstruction),
    explanation: text(source.explanation || source.teachingText || source.content?.text),
    canDo: uniqueStrings(source.canDo || source.canDos, 4),
    outcomeId: stableId(source.outcomeId, ''),
    missionId: stableId(source.missionId, ''),
    successCriteria: uniqueStrings(source.successCriteria, 4),
    learningSequence: uniqueStrings(source.learningSequence, 5),
    taskProfileId: stableId(source.taskProfileId, ''),
    taskProfile: { ...asObject(source.taskProfile) },
    skillTargets: uniqueStrings(source.skillTargets || source.skills, 8),
    grammarFocus: uniqueStrings(source.grammarFocus, 8),
    pronunciationFocus: uniqueStrings(source.pronunciationFocus, 8),
    cultureFocus: uniqueStrings(source.cultureFocus || source.pragmatics, 8),
    grammarInstruction: text(source.grammarInstruction),
    pronunciationInstruction: text(source.pronunciationInstruction),
    cultureInstruction: text(source.cultureInstruction),
    estimatedMinutes: Math.max(1, number(source.estimatedMinutes || source.minutes, 8)),
    state,
    locked: state === 'locked',
    completed: state === 'completed' || state === 'mastered',
    progressPct: clampPct(progressSource.progressPct || source.progressPct || (state === 'completed' ? 100 : 0)),
    reading,
    readings: [reading, ...readingSources.slice(1).map((item, itemIndex) =>
      normalizeReading(item, id, `reading:${itemIndex + 2}`))].filter(Boolean),
    listening,
    listenings: [listening, ...listeningSources.slice(1).map((item, itemIndex) =>
      normalizeListening(item, id, `listening:${itemIndex + 2}`))].filter(Boolean),
    vocabulary,
    publicQuestions,
    prompt: text(
      source.prompt
      || source.productionPrompt
      || source.speakingTask?.prompt
      || source.writingTask?.prompt,
    ),
    writingPrompt: text(source.writingPrompt || source.writingTask?.prompt),
    speakingPrompt: text(source.speakingPrompt || source.speakingTask?.prompt),
    responseType: text(source.responseType, kind === 'produce' ? 'text_or_speech' : 'text'),
    dialect: text(source.dialect || source.variant),
    script: text(source.script || source.scriptPreference),
    reviewStatus: text(source.reviewStatus || source.editorialStatus || source.review?.status),
    saved: bool(progressSource.saved ?? source.saved),
    due: bool(progressSource.due ?? source.due) || state === 'review_due',
    dueAt: number(progressSource.dueAt ?? source.dueAt, 0) || null,
    recent: bool(progressSource.recent ?? source.recent),
  };
}

function chapterState(source, progress, index) {
  const explicit = text(progress.status || source.status).toLowerCase();
  if (CHAPTER_STATES.has(explicit)) return explicit === 'completed' ? 'mastered' : explicit;
  if (source.locked === true || progress.locked === true) return 'locked';
  if (progress.mastered === true || source.mastered === true) return 'mastered';
  if (number(progress.masteryScore || source.masteryScore) > 0) return 'in_progress';
  return index === 0 ? 'available' : 'locked';
}

export function normalizeCourseChapterV3(rawChapter, {
  index = 0,
  courseState = null,
  level = '',
  contentVersion = '',
  overlayChapter = null,
} = {}) {
  const source = asObject(rawChapter);
  const overlay = asObject(overlayChapter);
  const id = stableId(
    source.chapterId || source.topicId || source.id,
    `${String(level || 'course').toLowerCase()}:chapter:${index + 1}`,
  );
  const course = asObject(courseState);
  const topicRows = asArray(course.topics || course.chapters);
  const progress = asObject(
    topicRows.find((topic) => (
      text(topic.chapterId || topic.topicId || topic.id) === id
    )),
  );
  const state = chapterState(source, progress, index);
  const lessonProgress = asObject(
    progress.lessonProgress || progress.lessonsById || course.lessonProgress,
  );
  const completedLessonCount = Math.max(0, number(progress.lessons?.completed));
  const chapterVocabulary = asArray(source.vocabulary || source.vocabularyItems);
  const chapterReadings = asArray(source.readings || source.readingAssets);
  const chapterListenings = asArray(source.listenings || source.listeningAssets);
  const rawLessons = asArray(source.lessons || source.lessonCards);
  const assetsById = new Map(
    [...chapterVocabulary, ...chapterReadings, ...chapterListenings]
      .map((asset) => [text(asset?.contentId || asset?.id), asset])
      .filter(([assetId]) => assetId),
  );
  const lessons = rawLessons.map((lesson, lessonIndex) => {
    const lessonId = text(lesson?.contentId || lesson?.lessonId || lesson?.id);
    const kind = normalizeLessonKindV3(
      lesson?.kind || lesson?.lessonKind || lesson?.lessonType || lesson?.type,
      lessonIndex,
    );
    const referencedAssets = asArray(lesson?.assetRefs)
      .map((assetId) => assetsById.get(text(assetId)))
      .filter(Boolean);
    const hydratedLesson = {
      ...lesson,
      grammarFocus: lesson?.grammarFocus || source.grammarFocus,
      pronunciationFocus: lesson?.pronunciationFocus || source.pronunciationFocus,
      cultureFocus: lesson?.cultureFocus || source.cultureFocus,
      grammarInstruction: lesson?.grammarInstruction || source.grammarInstruction,
      pronunciationInstruction: lesson?.pronunciationInstruction || source.pronunciationInstruction,
      cultureInstruction: lesson?.cultureInstruction || source.cultureInstruction,
      outcomeId: lesson?.outcomeId || source.outcomeId,
      missionId: lesson?.missionId || source.missionId || source.voiceMission?.id,
      successCriteria: lesson?.successCriteria || source.successCriteria || source.voiceMission?.successCriteria,
      ...(kind === 'vocabulary' && !asArray(lesson?.vocabulary).length
        ? {
          vocabulary: referencedAssets.length
            ? referencedAssets.filter((asset) => String(asset?.schema || '').includes('Vocabulary'))
            : chapterVocabulary,
        }
        : {}),
      ...(kind === 'read' && !lesson?.reading && !asArray(lesson?.readings).length
        ? {
          readings: referencedAssets.length
            ? referencedAssets.filter((asset) => String(asset?.schema || '').includes('Reading'))
            : chapterReadings,
        }
        : {}),
      ...(kind === 'listen' && !lesson?.listening && !asArray(lesson?.listenings).length
        ? {
          listenings: referencedAssets.length
            ? referencedAssets.filter((asset) => String(asset?.schema || '').includes('Listening'))
            : chapterListenings,
        }
        : {}),
      ...(kind === 'produce' && source.productionTask
        ? {
          speakingPrompt: lesson?.speakingPrompt || source.productionTask.speakingPrompt,
          writingPrompt: lesson?.writingPrompt || source.productionTask.writingPrompt,
        }
        : {}),
    };
    const explicitProgress = asObject(lessonProgress[lessonId]);
    const inferredProgress = Object.keys(explicitProgress).length
      ? explicitProgress
      : lessonIndex < completedLessonCount
        ? { status: 'completed', progressPct: 100 }
        : String(course.currentLessonId || course.currentLesson?.id || '') === lessonId
          ? { status: 'in_progress' }
          : null;
    return normalizeCourseLessonV3(hydratedLesson, {
      index: lessonIndex,
      chapterId: id,
      chapterState: state,
      progress: inferredProgress,
      level,
      contentVersion,
      nativeInstruction: overlay.instruction,
      glossary: overlay.glossary,
    });
  });
  const completedLessons = Math.max(
    lessons.filter((lesson) => lesson.completed).length,
    completedLessonCount,
  );
  const masteryScore = clampPct(progress.masteryScore || source.masteryScore);
  return {
    id,
    chapterId: id,
    topicId: stableId(source.topicId || id, id),
    order: Math.max(1, number(source.order, index + 1)),
    title: text(source.title || source.topicTitle, `Chapter ${index + 1}`),
    nativeTitle: text(overlay.title),
    nativeInstruction: text(overlay.instruction),
    glossary: { ...asObject(overlay.glossary) },
    nativeQuestions: { ...asObject(overlay.questions) },
    nativeExplanations: { ...asObject(overlay.explanations) },
    description: text(source.description || source.summary),
    canDo: uniqueStrings(source.canDo || source.canDos || progress.canDo, 4),
    outcomeId: stableId(source.outcomeId, ''),
    missionId: stableId(source.missionId || source.voiceMission?.id, ''),
    successCriteria: uniqueStrings(source.successCriteria || source.voiceMission?.successCriteria, 4),
    voiceMission: {
      ...asObject(source.voiceMission),
      scenario: asArray(source.voiceMission?.scenario).slice(0, 5),
      successCriteria: uniqueStrings(source.voiceMission?.successCriteria, 4),
    },
    scenarioDomain: text(source.scenarioDomain),
    scenarioVariants: asArray(source.scenarioVariants).map((item) => ({
      id: stableId(item?.id, ''),
      domain: text(item?.domain),
      scenario: asArray(item?.scenario).slice(0, 5).map((value) => text(value)),
    })).filter((item) => item.id && item.scenario.length),
    lexicalRecycling: { ...asObject(source.lexicalRecycling) },
    skillTargets: uniqueStrings(source.skillTargets || source.skills, 9),
    grammarFocus: uniqueStrings(source.grammarFocus, 8),
    pronunciationFocus: uniqueStrings(source.pronunciationFocus, 8),
    cultureFocus: uniqueStrings(source.cultureFocus || source.pragmatics, 8),
    grammarInstruction: text(source.grammarInstruction),
    pronunciationInstruction: text(source.pronunciationInstruction),
    cultureInstruction: text(source.cultureInstruction),
    prerequisiteIds: uniqueStrings(source.prerequisiteIds || source.prerequisites, 8),
    estimatedMinutes: lessons.reduce((sum, lesson) => sum + lesson.estimatedMinutes, 0),
    state,
    locked: state === 'locked',
    completed: state === 'mastered',
    masteryScore: masteryScore || (lessons.length ? Math.round((completedLessons / lessons.length) * 100) : 0),
    completedLessons,
    totalLessons: lessons.length,
    reviewStatus: text(source.reviewStatus || source.editorialStatus || source.review?.status),
    lessons,
  };
}

function levelState(level, activeLevel, courseState, pack) {
  const source = asObject(courseState);
  const rows = asArray(source.levels || source.bands || source.levelProgress);
  const row = asObject(rows.find((item) => text(item.level || item.id).toUpperCase() === level));
  const explicit = text(row.status).toLowerCase();
  if (['locked', 'available', 'current', 'in_progress', 'completed', 'mastered'].includes(explicit)) {
    return explicit === 'mastered' ? 'completed' : explicit;
  }
  if (level === activeLevel) {
    if (pack?.completionPct >= 100) return 'completed';
    return 'current';
  }
  // Do not infer that lower bands were completed merely because placement put
  // the learner in a higher band. Only explicit server evidence can label a
  // level complete; every shelf item remains browseable in Library regardless.
  return 'locked';
}

export function normalizeCourseCatalogV3(response, {
  requestedLevel = '',
  targetLanguage = '',
  nativeLanguage = '',
} = {}) {
  const payload = asObject(response);
  const source = asObject(payload.pack || payload.coursePack || payload.catalog || payload);
  const overlay = asObject(payload.overlay || source.overlay);
  const overlayChapters = new Map(asArray(overlay.chapters).map((chapter) => [
    text(chapter?.chapterId || chapter?.topicId || chapter?.id),
    chapter,
  ]).filter(([chapterId]) => chapterId));
  const courseState = asObject(payload.courseState || source.courseState);
  const level = COURSE_LEVELS_V3.includes(text(source.level || requestedLevel).toUpperCase())
    ? text(source.level || requestedLevel).toUpperCase()
    : 'A0';
  const contentVersion = text(source.contentVersion || source.version, 'v3');
  const rawChapters = asArray(source.chapters || source.topics || source.units);
  const chapters = rawChapters.map((chapter, index) => normalizeCourseChapterV3(chapter, {
    index,
    courseState,
    level,
    contentVersion,
    overlayChapter: overlayChapters.get(text(chapter?.chapterId || chapter?.topicId || chapter?.id)),
  }));
  const totalLessons = chapters.reduce((sum, chapter) => sum + chapter.totalLessons, 0);
  const completedLessons = chapters.reduce((sum, chapter) => sum + chapter.completedLessons, 0);
  const completionPct = clampPct(
    courseState.completionPct
    || source.completionPct
    || (totalLessons ? (completedLessons / totalLessons) * 100 : 0),
  );
  const activeLevel = text(
    payload.activeLevel
    || courseState.activeLevel
    || source.activeLevel
    || courseState.level
    || requestedLevel
    || level,
  ).toUpperCase();
  const levels = COURSE_LEVELS_V3.map((candidate) => ({
    level: candidate,
    state: levelState(candidate, activeLevel, courseState, {
      completionPct: candidate === level ? completionPct : 0,
    }),
    selected: candidate === level,
    current: candidate === activeLevel,
  }));
  const release = asObject(payload.release || source.release);
  const releaseTier = text(payload.releaseTier || release.releaseTier);
  const releaseEligible = payload.releaseEligible === true
    || release.releaseEligible === true
    || release.ready === true;
  return {
    schemaVersion: Math.max(3, number(source.schemaVersion, 3)),
    contentVersion,
    targetLanguage: text(source.targetLanguage || source.language || targetLanguage),
    nativeLanguage: text(source.nativeLanguage || nativeLanguage),
    level,
    activeLevel,
    title: text(source.title, `${level} course`),
    summary: text(source.summary || source.description),
    status: text(source.status || source.reviewStatus || source.review?.status, 'automated_pass'),
    releaseEligible,
    releaseTier,
    aiAuthoredBeta: releaseTier === 'ai_beta',
    completionPct,
    completedLessons,
    totalLessons,
    chapters,
    levels,
    courseState,
    dialect: text(source.dialect || source.defaultDialect || payload.dialect),
    script: text(
      source.script
      || source.scriptPreference
      || source.scripts?.find?.((item) => item?.default)?.id
      || source.scripts?.[0]?.id
      || payload.script,
    ),
  };
}

function assetFromLesson(lesson, chapter, pack) {
  const meta = LESSON_KIND_META_V3[lesson.kind] || LESSON_KIND_META_V3.discover;
  return {
    id: lesson.contentId,
    contentId: lesson.contentId,
    lessonId: lesson.lessonId,
    chapterId: chapter.chapterId,
    topicId: chapter.topicId,
    level: pack.level,
    contentVersion: lesson.contentVersion || pack.contentVersion,
    collection: meta.collection,
    kind: lesson.kind,
    title: lesson.title,
    description: lesson.description,
    estimatedMinutes: lesson.estimatedMinutes,
    skillTargets: lesson.skillTargets,
    chapterTitle: chapter.title,
    locked: lesson.locked,
    completed: lesson.completed,
    saved: lesson.saved,
    due: lesson.due,
    dueAt: lesson.dueAt,
    recent: lesson.recent,
    dialect: lesson.dialect || pack.dialect,
    script: lesson.script || pack.script,
  };
}

function libraryAssetsFromLesson(lesson, chapter, pack) {
  const base = assetFromLesson(lesson, chapter, pack);
  if (lesson.kind === 'read' && lesson.readings?.length) {
    return lesson.readings.map((reading, index) => ({
      ...base,
      id: reading.id,
      assetId: reading.id,
      title: reading.title || `${lesson.title} · ${index === 0 ? 'Guided' : 'Library'}`,
      description: reading.introduction || lesson.description,
      estimatedMinutes: reading.estimatedMinutes || lesson.estimatedMinutes,
    }));
  }
  if (lesson.kind === 'listen' && lesson.listenings?.length) {
    return lesson.listenings.map((listening, index) => ({
      ...base,
      id: listening.id,
      assetId: listening.id,
      title: listening.title || `${lesson.title} · ${index === 0 ? 'Guided' : 'Library'}`,
      description: listening.introduction || lesson.description,
      estimatedMinutes: listening.durationSec
        ? Math.max(1, Math.ceil(listening.durationSec / 60))
        : lesson.estimatedMinutes,
    }));
  }
  return [base];
}

function normalizeStandaloneAsset(raw, index, pack) {
  const source = asObject(raw);
  const kind = normalizeLessonKindV3(source.kind || source.type, index);
  const meta = LESSON_KIND_META_V3[kind] || LESSON_KIND_META_V3.discover;
  return {
    id: stableId(source.contentId || source.id, `library:${index + 1}`),
    contentId: stableId(source.contentId || source.id, `library:${index + 1}`),
    assetId: stableId(source.assetId, ''),
    lessonId: stableId(source.lessonId || source.id, ''),
    chapterId: stableId(source.chapterId || source.topicId, ''),
    topicId: stableId(source.topicId || source.chapterId, ''),
    level: text(source.level, pack.level),
    contentVersion: text(source.contentVersion, pack.contentVersion),
    collection: text(source.collection, meta.collection),
    kind,
    title: text(source.title, meta.fallback),
    description: text(source.description || source.summary),
    estimatedMinutes: Math.max(1, number(source.estimatedMinutes || source.minutes, 5)),
    skillTargets: uniqueStrings(source.skillTargets || source.skills, 8),
    chapterTitle: text(source.chapterTitle),
    locked: bool(source.locked),
    completed: bool(source.completed),
    saved: bool(source.saved),
    due: bool(source.due),
    dueAt: number(source.dueAt, 0) || null,
    recent: bool(source.recent),
    dialect: text(source.dialect || pack.dialect),
    script: text(source.script || pack.script),
  };
}

export function courseLibraryItemsV3(pack, rawLibrary = null) {
  const catalog = asObject(pack);
  const fromLessons = asArray(catalog.chapters)
    .flatMap((chapter) => asArray(chapter.lessons)
      .flatMap((lesson) => libraryAssetsFromLesson(lesson, chapter, catalog)));
  const explicit = asArray(rawLibrary || catalog.library || catalog.libraryItems)
    .map((item, index) => normalizeStandaloneAsset(item, index, catalog));
  const seen = new Set();
  return [...explicit, ...fromLessons].filter((item) => {
    const key = `${item.assetId || item.contentId}:${item.collection}`;
    if (!item.contentId || seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

export function filterCourseLibraryV3(items, filters = {}) {
  const collection = text(filters.collection, 'all');
  const chapterId = text(filters.chapterId || filters.chapter, 'all');
  const skill = text(filters.skill, 'all');
  const duration = text(filters.duration, 'all');
  const status = text(filters.status, 'all');
  return asArray(items).filter((item) => {
    if (collection !== 'all' && item.collection !== collection) return false;
    if (chapterId !== 'all' && item.chapterId !== chapterId) return false;
    if (skill !== 'all' && !asArray(item.skillTargets).includes(skill)) return false;
    if (duration === 'short' && number(item.estimatedMinutes) > 5) return false;
    if (duration === 'medium' && (number(item.estimatedMinutes) <= 5 || number(item.estimatedMinutes) > 12)) return false;
    if (duration === 'long' && number(item.estimatedMinutes) <= 12) return false;
    if (status === 'saved' && !item.saved) return false;
    if (status === 'due' && !item.due) return false;
    if (status === 'recent' && !item.recent) return false;
    if (status === 'completed' && !item.completed) return false;
    return true;
  });
}

export function findCourseLessonV3(pack, {
  chapterId = '',
  topicId = '',
  lessonId = '',
  contentId = '',
} = {}) {
  const chapterNeedle = text(chapterId || topicId);
  const lessonNeedles = [...new Set([text(contentId), text(lessonId)].filter(Boolean))];
  const matchesLesson = (lesson) => (
    !lessonNeedles.length
    || lessonNeedles.some((needle) => (
      lesson.contentId === needle || lesson.lessonId === needle || lesson.id === needle
    ))
  );
  const chapters = asArray(pack?.chapters);
  const chapter = chapters.find((candidate) => (
    !chapterNeedle
    || candidate.chapterId === chapterNeedle
    || candidate.topicId === chapterNeedle
  )) || chapters.find((candidate) => (
    asArray(candidate.lessons).some(matchesLesson)
  )) || chapters[0] || null;
  if (!chapter) return { chapter: null, lesson: null, index: -1 };
  const lessons = asArray(chapter.lessons);
  const index = Math.max(0, lessons.findIndex(matchesLesson));
  return { chapter, lesson: lessons[index] || null, index: lessons.length ? index : -1 };
}
