import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

import {
  COURSE_LEVELS_V3,
  LESSON_KIND_ORDER_V3,
  courseLibraryItemsV3,
  filterCourseLibraryV3,
  findCourseLessonV3,
  normalizeCourseCatalogV3,
} from '../app/components/courseCatalogV3.js';
import {
  buildLocaleOverlaysV3,
  getCoursePackV3,
  publicCoursePackV3,
} from '../lib/course-v3.js';

const read = (path) => readFileSync(path, 'utf8').replace(/\r\n/g, '\n');

function sampleResponse() {
  const language = 'ja';
  const level = 'A0';
  const chapterId = 'a0-sounds-script';
  const vocabulary = [{
    schema: 'VocabularyItemV3',
    id: 'ja-a0-sounds-script-vocab-01',
    surface: 'こんにちは',
    meaning: 'hello',
    example: 'こんにちは、ミナです。',
    audioText: 'こんにちは',
    answer: 'PRIVATE_VOCAB_ANSWER',
  }, {
    schema: 'VocabularyItemV3',
    id: 'ja-a0-sounds-script-vocab-02',
    surfaceKey: 'course.v3.ja.a0-sounds-script.vocabulary.02.surface',
  }];
  const readings = [{
    schema: 'ReadingAssetV3',
    id: 'ja-a0-sounds-script-reading-01',
    title: 'First signs',
    text: 'こんにちは。ミナです。',
    estimatedMinutes: 2,
    comprehension: [{
      id: 'reading-q1',
      prompt: 'Who is speaking?',
      assessmentRef: 'reading-q1',
      answerKey: 'PRIVATE_READING_ANSWER',
    }],
  }, {
    schema: 'ReadingAssetV3',
    id: 'ja-a0-sounds-script-reading-02',
    title: 'Library greeting',
    text: 'こんにちは。ケンです。',
    estimatedMinutes: 3,
    comprehension: [{ id: 'reading-q2', prompt: 'Who is speaking now?' }],
  }];
  const listenings = [{
    schema: 'ListeningAssetV3',
    id: 'ja-a0-sounds-script-listening-01',
    title: 'Meet Mina',
    transcript: 'こんにちは。ミナです。',
    audioText: 'こんにちは。ミナです。',
    durationTargetSeconds: 18,
    transcriptPolicy: { initial: 'hidden', revealAfterAttempts: 2, learnerCanReveal: true },
    comprehension: [{ id: 'listen-q1', prompt: 'What is her name?' }],
  }, {
    schema: 'ListeningAssetV3',
    id: 'ja-a0-sounds-script-listening-02',
    title: 'Library greeting audio',
    transcript: 'こんにちは。ケンです。',
    audioText: 'こんにちは。ケンです。',
    durationTargetSeconds: 24,
    transcriptPolicy: { initial: 'hidden', learnerCanReveal: true },
    comprehension: [{ id: 'listen-q2', prompt: 'What is his name?' }],
  }];
  const kinds = ['discover', 'vocabulary_form', 'reading', 'listening', 'production', 'mastery'];
  const lessons = kinds.map((kind, index) => ({
    schema: 'LessonV3',
    id: `${language}-${chapterId}-${kind}`,
    contentId: `${language}-${chapterId}-${kind}`,
    contentVersion: '3.0.0',
    kind,
    title: ['Discover', 'Words', 'Read', 'Listen', 'Produce', 'Master'][index],
    description: `${kind} description`,
    estimatedMinutes: 10 + index,
    skills: index === 2 ? ['reading', 'vocab'] : ['listening'],
    assetRefs: kind === 'vocabulary_form'
      ? vocabulary.map((item) => item.id)
      : kind === 'reading'
        ? readings.map((item) => item.id)
        : kind === 'listening'
          ? listenings.map((item) => item.id)
          : [],
    exercises: [{
      id: `${kind}-check`,
      type: 'fill_blank',
      prompt: `Try ${kind}`,
      answer: 'PRIVATE_LESSON_ANSWER',
      rubric: 'PRIVATE_RUBRIC',
    }],
  }));
  return {
    pack: {
      schema: 'CoursePackV3',
      catalogVersion: 3,
      contentVersion: '3.0.0',
      language,
      level,
      defaultDialect: 'standard',
      scripts: [{ id: 'kana', default: true }],
      review: { status: 'automated_pass' },
      chapters: [{
        id: chapterId,
        chapterId,
        topicId: chapterId,
        order: 1,
        title: 'Sounds and script',
        canDo: ['Recognize a greeting.'],
        skillTargets: ['reading', 'listening', 'speaking', 'writing', 'vocab'],
        vocabulary,
        readings,
        listenings,
        lessons,
      }],
    },
    courseState: {
      level,
      completionPct: 17,
      topics: [{
        topicId: chapterId,
        status: 'in_progress',
        masteryScore: 25,
        lessonProgress: {
          [`${language}-${chapterId}-discover`]: { status: 'completed' },
        },
      }],
    },
  };
}

describe('Course & Library V3 presentation model', () => {
  it('normalizes the exact six lesson archetypes and joins chapter assets by stable references', () => {
    const model = normalizeCourseCatalogV3(sampleResponse(), {
      requestedLevel: 'A0',
      targetLanguage: 'ja',
      nativeLanguage: 'en',
    });
    const chapter = model.chapters[0];

    expect(COURSE_LEVELS_V3).toEqual(['A0', 'A1', 'A2', 'B1', 'B2', 'C1', 'C2']);
    expect(chapter.lessons.map((lesson) => lesson.kind)).toEqual(LESSON_KIND_ORDER_V3);
    expect(chapter.lessons[1].vocabulary[0]).toMatchObject({
      lemma: 'こんにちは',
      meaning: 'hello',
    });
    expect(chapter.lessons[1].vocabulary).toHaveLength(1);
    expect(chapter.lessons[2].reading).toMatchObject({
      title: 'First signs',
      text: 'こんにちは。ミナです。',
    });
    expect(chapter.lessons[3].listening).toMatchObject({
      audioText: 'こんにちは。ミナです。',
      durationSec: 18,
      transcriptReveal: 'after_listens',
      revealAfterAttempts: 2,
    });
    expect(chapter.state).toBe('in_progress');
    expect(chapter.lessons[0].completed).toBe(true);
    expect(model.status).toBe('automated_pass');
    expect(model.dialect).toBe('standard');
    expect(model.script).toBe('kana');
  });

  it('never carries private answer or rubric fields into the browser model', () => {
    const model = normalizeCourseCatalogV3(sampleResponse(), {
      requestedLevel: 'A0',
      targetLanguage: 'ja',
      nativeLanguage: 'en',
    });
    const serialized = JSON.stringify(model);

    expect(serialized).not.toContain('PRIVATE_VOCAB_ANSWER');
    expect(serialized).not.toContain('PRIVATE_READING_ANSWER');
    expect(serialized).not.toContain('PRIVATE_LESSON_ANSWER');
    expect(serialized).not.toContain('PRIVATE_RUBRIC');
    expect(serialized).not.toContain('"answer"');
    expect(serialized).not.toContain('"rubric"');
  });

  it('builds a filterable library and resolves a lesson by content id', () => {
    const response = sampleResponse();
    const dueAt = Date.now() - 60_000;
    Object.assign(response.pack.chapters[0].lessons[0], { due: true, dueAt });
    const model = normalizeCourseCatalogV3(response, {
      requestedLevel: 'A0',
      targetLanguage: 'ja',
      nativeLanguage: 'en',
    });
    const items = courseLibraryItemsV3(model);
    const readings = filterCourseLibraryV3(items, { collection: 'readings' });
    const shortListening = filterCourseLibraryV3(items, {
      collection: 'listening',
      duration: 'short',
    });
    const found = findCourseLessonV3(model, {
      contentId: 'ja-a0-sounds-script-listening',
    });

    expect(items).toHaveLength(8);
    expect(readings).toHaveLength(2);
    expect(readings[0].kind).toBe('read');
    expect(shortListening).toHaveLength(2);
    expect(items.find((item) => item.kind === 'discover')).toMatchObject({
      due: true,
      dueAt,
    });
    expect(found.chapter.chapterId).toBe('a0-sounds-script');
    expect(found.lesson.kind).toBe('listen');
  });

  it('keeps the learner active level separate from an exploratory selected pack', () => {
    const response = sampleResponse();
    response.pack.level = 'B1';
    response.courseState.level = 'B1';
    response.activeLevel = 'A1';
    const model = normalizeCourseCatalogV3(response, {
      requestedLevel: 'B1',
      targetLanguage: 'ja',
      nativeLanguage: 'en',
    });

    expect(model.level).toBe('B1');
    expect(model.activeLevel).toBe('A1');
    expect(model.levels.find((item) => item.level === 'A1')?.current).toBe(true);
    expect(model.levels.find((item) => item.level === 'B1')?.state).toBe('locked');
  });

  it('applies reciprocal English-Spanish overlays to native instructions and vocabulary glosses', () => {
    const overlays = buildLocaleOverlaysV3();
    for (const [targetLanguage, nativeLanguage] of [['en', 'es'], ['es', 'en']]) {
      const pack = publicCoursePackV3(getCoursePackV3(targetLanguage, 'A0'));
      const overlay = overlays.find((item) => (
        item.targetLanguage === targetLanguage && item.nativeLanguage === nativeLanguage
      ));
      const model = normalizeCourseCatalogV3({
        pack,
        overlay,
        activeLevel: 'A0',
        release: { ready: true, releaseTier: 'ai_beta' },
        releaseEligible: true,
      }, { requestedLevel: 'A0', targetLanguage, nativeLanguage });
      const chapter = model.chapters[0];
      const overlayChapter = overlay.chapters.find((item) => item.chapterId === chapter.chapterId);
      const vocabLesson = chapter.lessons.find((lesson) => lesson.kind === 'vocabulary');
      const vocabulary = vocabLesson.vocabulary[0];

      expect(model).toMatchObject({
        releaseEligible: true,
        releaseTier: 'ai_beta',
        aiAuthoredBeta: true,
      });
      expect(chapter.nativeTitle).toBe(overlayChapter.title);
      expect(chapter.nativeInstruction).toBe(overlayChapter.instruction);
      expect(chapter.lessons.every(
        (lesson) => lesson.nativeInstruction === overlayChapter.instruction,
      )).toBe(true);
      expect(vocabulary).toMatchObject({
        definition: expect.any(String),
        meaning: expect.any(String),
        gloss: overlayChapter.glossary[vocabulary.lemma],
        definitionLanguage: targetLanguage,
        definitionType: 'authored_semantic_beta',
        definitionFrame: 'authored_semantic_v1',
      });
      expect(vocabulary.definition).toBe(vocabulary.meaning);
      expect(vocabulary.definition).not.toBe(vocabulary.gloss);
      expect(chapter).toMatchObject({
        outcomeId: expect.stringContaining(`${targetLanguage}-`),
        missionId: expect.stringContaining('-voice-mission'),
        grammarInstruction: expect.any(String),
        pronunciationInstruction: expect.any(String),
        cultureInstruction: expect.any(String),
      });
      expect(chapter.lessons.every((lesson) => (
        lesson.outcomeId === chapter.outcomeId
        && lesson.missionId === chapter.missionId
        && lesson.successCriteria.length >= 1
        && lesson.successCriteria.length <= 4
        && lesson.grammarInstruction
        && lesson.pronunciationInstruction
        && lesson.cultureInstruction
      ))).toBe(true);
    }
  });
});

describe('Course & Library V3 view contracts', () => {
  const learn = read('app/views/learn.js');
  const lesson = read('app/views/lesson.js');
  const chat = read('app/views/chat.js');
  const css = read('course-v3.css');

  it('loads the versioned catalog and exposes Course, Library, level, and accessible filter controls', () => {
    expect(learn).toContain('/api/course-catalog?');
    expect(learn).toContain("data-tab=\"course\"");
    expect(learn).toContain("data-tab=\"library\"");
    expect(learn).toContain('COURSE_LEVELS_V3');
    expect(learn).toContain('role="tablist"');
    expect(learn).toContain('aria-pressed');
    expect(learn).toContain('name="chapter"');
    expect(learn).toContain('name="skill"');
    expect(learn).toContain('name="duration"');
    expect(learn).toContain('name="status"');
    expect(learn).toContain('class="learn-resume-card"');
    expect(learn).toContain('class="learn-library-filter-disclosure"');
    expect(learn).toContain('state.catalog.releaseEligible !== true');
    expect(learn).toContain('state.catalog.level !== state.catalog.activeLevel');
    expect(learn).toContain("? 'level_preview'");
    expect(learn).toContain("{ preview: 'true' }");
    expect(learn).toContain('href="#talk?mode=text"');
    expect(learn).toContain('href="#talk?mode=voice"');
    expect(learn).not.toContain('href="#chat"');
    expect(learn).not.toContain('href="#voice"');
    expect(learn).not.toContain("'courseBeta.dashboardBody'");
    expect(learn).not.toContain("'courseBeta.eyebrow'");
    expect(learn).not.toContain('Course beta');
    expect(learn).toContain("'learn.contentUnavailableBody'");
    expect(learn).toContain("trackEvent('learn_tab_selected'");
    expect(learn).toContain("trackEvent('learn_lesson_opened'");
    expect(learn).toContain("trackEvent('learn_library_collection_changed'");
    expect(learn).toContain("trackEvent('learn_library_filter_changed'");
    expect(learn).not.toContain("renderActivePanel(root, { focus: true })");
    expect(learn).toContain("root.querySelector('[data-act=\"collection\"][data-collection=\"all\"]')?.focus({ preventScroll: true })");
    expect(learn).toContain("trackEvent('learn_library_filters_cleared'");
  });

  it('keeps all assessment and completion decisions on the server', () => {
    expect(lesson).toContain("api('/api/lessons?action=start'");
    expect(lesson).toContain("api('/api/lessons?action=grade'");
    expect(lesson).toContain("api('/api/lessons?action=complete'");
    expect(lesson).toContain("api('/api/lessons?action=repair'");
    expect(lesson).toContain('attemptId: state.attempt.attemptId');
    expect(lesson).toContain('exerciseId: exercise.id');
    expect(lesson).toContain("['feedbackKey', 'feedbackVars']");
    expect(lesson).toContain('feedback.learnerLocaleSafe === true');
    expect(lesson).not.toContain('state.feedback.feedback || state.feedback.nextStep');
    expect(lesson).not.toContain('exercise.answer');
    expect(lesson).not.toMatch(/correctAnswer|answerKey|modelResponse|rubric/);
  });

  it('keeps Voice evidence actionable and removes inert duplicate comprehension lists', () => {
    const voiceBranchStart = lesson.indexOf('if (isVoiceExercise(exercise))');
    const voiceBranchEnd = lesson.indexOf('if (exercise.pairs?.length', voiceBranchStart);
    const voiceBranch = lesson.slice(voiceBranchStart, voiceBranchEnd);
    expect(voiceBranchStart).toBeGreaterThan(-1);
    expect(voiceBranch).toContain('data-act="exercise-voice"');
    expect(voiceBranch).toContain('btn btn-primary');
    expect(voiceBranch).not.toContain('<textarea');
    expect(lesson).toContain("const voiceOnly = isVoiceExercise(exercise)");
    expect(lesson).toContain("${voiceOnly || progress.complete ? '' : `<button type=\"submit\"");
    expect(lesson).not.toContain('function questionPrompts');
    expect(lesson).not.toContain('lesson-public-questions');
  });

  it('supports TTS, gated transcripts, and context-preserving Chat and Voice handoffs', () => {
    expect(lesson).toContain("apiBinary('/api/tts'");
    expect(lesson).toContain("apiBinary('/api/practice-audio'");
    expect(lesson).toContain('playAudioStream(response');
    expect(lesson).toContain('transcriptCanReveal');
    expect(lesson).toContain('submittedExerciseAttemptCount(listening)');
    expect(lesson).not.toContain('state.listenCounts.get(listening.id)');
    expect(lesson).toContain('data-act="exercise-hint"');
    expect(lesson).toContain('state.hintRevealCounts.set');
    expect(lesson).toContain('structured.postAttemptModel');
    expect(lesson).toContain("navigate('talk', courseContextParamsV3");
    expect(lesson).toContain("mode: action === 'voice' ? 'voice' : 'text'");
    expect(lesson).toContain("source: source || (preview ? 'library_preview'");
    expect(lesson).toContain('returnTo: lessonReturnPath(lesson)');
    expect(lesson).toContain('state.lesson.nativeInstruction');
    expect(lesson).toContain('state.chapter.nativeTitle');
    expect(lesson).toContain('exercise.sourceText');
    expect(lesson).toContain('exercise.blankText');
    expect(lesson).toContain('exercise.pairs?.length');
    expect(lesson).toContain('exercise.orderItems?.length');
    expect(lesson).toContain('exercise.audioAvailable');
    expect(lesson).toContain('exercise.hintSteps?.length');
    expect(lesson).toContain('lesson-exercise-hints');
    expect(lesson).toContain('data-act="exercise-voice"');
    expect(lesson).toContain("api(`/api/course-catalog?action=${encodeURIComponent(action)}`");
    expect(lesson).toContain("updateLibraryState(root, 'open'");
    expect(lesson).toContain('data-act="toggle-save"');
    expect(lesson).toContain('openRepairActivity');
  });

  it('settles verified Voice lesson evidence through the idempotent lesson contract', () => {
    const voice = read('app/views/voice2.js');
    expect(voice).toContain("api('/api/lessons?action=start'");
    expect(voice).toContain("api('/api/lessons?action=grade'");
    expect(voice).toContain("api('/api/lessons?action=complete'");
    expect(voice).toContain("type: 'voice_session'");
    expect(voice).toContain('voicePronunciationPromises');
    expect(voice).toContain('pronunciationEvidenceIds');
    expect(voice).toContain("authority === 'pronunciation_api'");
    expect(voice).toContain('completeVoiceLessonEvidence');
    expect(voice).toContain('gradeVoiceLessonExercise');
    expect(voice).toContain('for (let gradeAttempt = 1; gradeAttempt <= remainingAttempts; gradeAttempt += 1)');
    expect(voice).toContain('requiredVoiceCount');
    expect(voice).toContain('settledVoiceCount');
    expect(voice).toContain('remainingCount');
    expect(voice).toContain('resolveCourseReturnV3');
  });

  it('resolves server-owned lesson feedback keys in both lesson and Chat surfaces', () => {
    for (const source of [lesson, chat]) {
      expect(source).toContain('feedbackKey');
      expect(source).toContain('feedbackVars');
      expect(source).toContain('nextStepKey');
      expect(source).toContain('nextStepVars');
    }
    expect(chat).toContain('grade.retry?.promptKey');
    expect(chat).not.toContain("escapeHtml(grade.feedback || '')");
    expect(lesson).toContain('structured.strengths');
    expect(lesson).toContain('structured.correction');
  });

  it('owns async work, global listeners, and audio across route remounts', () => {
    expect(learn).toMatch(/export function unmount\(\)[\s\S]*?_mountAbort\?\.abort\(\)[\s\S]*?_loadSeq \+= 1/);
    expect(lesson).toMatch(/export function unmount\(\)[\s\S]*?_mountAbort\?\.abort\(\)[\s\S]*?_loadSeq \+= 1[\s\S]*?audioHandle\?\.stop/);
    expect(learn).toContain('{ signal }');
    expect(lesson).toContain('{ signal }');
    expect(learn).toContain('seq !== _loadSeq || !root.isConnected');
    expect(lesson).toContain('seq !== _loadSeq || !root?.isConnected');
  });

  it('has explicit 320/390 responsive, RTL-logical, reduced-motion, and forced-color safeguards', () => {
    expect(css).toContain('@media (max-width: 390px)');
    expect(css).toContain('@media (max-width: 320px)');
    expect(css).toContain('@media (prefers-reduced-motion: reduce)');
    expect(css).toContain('@media (forced-colors: active)');
    expect(css).toContain('[dir="rtl"] .lesson-teaching-text');
    expect(css).toContain('min-block-size: 44px');
    expect(css).toContain('padding-inline');
    expect(css).toContain('margin-inline');
    expect(css).not.toMatch(/\b(left|right):\s*\d/);
  });
});

describe('Course & Library V3 localization contract', () => {
  const viewSources = [
    read('app/views/learn.js'),
    read('app/views/lesson.js'),
  ];
  const localeCodes = ['ar', 'de', 'en', 'es', 'fr', 'hi', 'id', 'it', 'ja', 'ko', 'nl', 'pl', 'pt', 'ru', 'tr', 'zh'];
  const requiredPaths = [
    'common.minutesShort',
    'common.secondsShort',
    'nav.learn',
    'nav.learnShort',
    'routes.learn',
    'routes.lesson',
    'progress.skill.speaking',
    'progress.skill.listening',
    'progress.skill.reading',
    'progress.skill.writing',
    'progress.skill.grammar',
    'progress.skill.vocab',
    'progress.skill.pronunciation',
    'progress.skill.culture',
    'progress.skill.mediation',
    'progress.skill.interaction',
    'learn.title',
    'learn.subtitle',
    'learn.courseTab',
    'learn.libraryTab',
    'learn.status.locked',
    'learn.status.inProgress',
    'learn.status.mastered',
    'learn.lessonKind.discover',
    'learn.lessonKind.vocabulary',
    'learn.lessonKind.read',
    'learn.lessonKind.listen',
    'learn.lessonKind.produce',
    'learn.lessonKind.mastery',
    'learn.library.resultCount',
    'learn.library.readings',
    'learn.library.listening',
    'learn.library.grammar',
    'learn.library.production',
    'learn.library.noResults',
    'learn.loadFailedTitle',
    'learn.loadFailedBody',
    'lesson.chapterSteps',
    'lesson.previewMode',
    'lesson.previewDoesNotCount',
    'lesson.listenToWord',
    'lesson.playAudio',
    'lesson.showTranscript',
    'lesson.listenMore',
    'lesson.speakingTask',
    'lesson.writingTask',
    'lesson.verifiedCheck',
    'lesson.checkAnswer',
    'lesson.feedback.correct',
    'lesson.feedback.retry',
    'lesson.feedback.nextComplete',
    'lesson.feedback.nextRetry',
    'lesson.completeTitle',
    'lesson.completeBody',
    'lesson.retryRemaining',
    'lesson.notFoundTitle',
    'lesson.loadFailedBody',
  ];
  const representativePaths = [
    'nav.learn',
    'routes.lesson',
    'learn.title',
    'learn.subtitle',
    'learn.library.noResults',
    'lesson.previewDoesNotCount',
    'lesson.feedback.retry',
    'lesson.completeTitle',
    'lesson.notFoundTitle',
  ];
  const at = (object, path) => path.split('.').reduce((value, key) => value?.[key], object);
  const literalViewKeys = [...new Set(viewSources.flatMap((source) => (
    [...source.matchAll(/\btr\(\s*['"]([^'"]+)['"]/g)].map((match) => match[1])
  )))];

  it('has complete learner-visible copy in every supported locale', () => {
    for (const code of localeCodes) {
      const dictionary = JSON.parse(read(`i18n/${code}.json`));
      for (const path of [...new Set([...requiredPaths, ...literalViewKeys])]) {
        expect(at(dictionary, path), `${code}:${path}`).toBeTypeOf('string');
        expect(at(dictionary, path).trim(), `${code}:${path}`).not.toBe('');
      }
      expect(at(dictionary, 'learn.library.resultCount'), code).toContain('{count}');
      expect(at(dictionary, 'lesson.retryRemaining'), code).toContain('{count}');
      expect(at(dictionary, 'lesson.listenMore'), code).toContain('{count}');
      expect(at(dictionary, 'lesson.listenToWord'), code).toContain('{word}');
    }
  });

  it('does not ship representative English fallback copy in non-English dictionaries', () => {
    const english = JSON.parse(read('i18n/en.json'));
    for (const code of localeCodes.filter((locale) => locale !== 'en')) {
      const dictionary = JSON.parse(read(`i18n/${code}.json`));
      for (const path of representativePaths) {
        expect(at(dictionary, path), `${code}:${path}`).not.toBe(at(english, path));
      }
    }
  });
});
