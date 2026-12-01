import { describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';

import {
  COURSE_V3_AUTHORING_ACKNOWLEDGEMENT,
  applyCourseAuthoringStage,
  assertCourseAuthoringSpendGuard,
  compileCourseAuthoringDraft,
  courseAuthoringSchemaForStage,
  courseAuthoringStages,
  createCourseAuthoringState,
  resolveCourseAuthoringOutputPath,
  runCourseAuthoringJob,
  sanitizeGeneratedCourseDraft,
  serializeCourseAuthoringState,
  validateAuthoredChapterDraft,
} from '../lib/course-v3-authoring.js';
import {
  buildCoursePackV3,
  splitCoursePackV3,
} from '../lib/course-v3.js';
import {
  COURSE_V3_LESSON_BLUEPRINTS,
  COURSE_V3_LESSON_KINDS,
} from '../content/course-v3/catalog-blueprints.js';

const BASE_PACK = buildCoursePackV3({ language: 'es', level: 'A0' });
const CHAPTER_ID = BASE_PACK.chapters[0].id;
const CONTENT_VERSION = BASE_PACK.contentVersion;

const provenance = {
  owner: 'HablaYa',
  contentVersion: CONTENT_VERSION,
  source: 'HablaYa AI-assisted editorial draft',
  license: 'proprietary',
  dialect: 'neutral',
  register: 'tú',
};

function assessment(answer = 'Respuesta de ejemplo') {
  return {
    answer,
    rubric: 'Acepta una respuesta correcta y apropiada para el nivel.',
    modelResponse: answer,
    misconceptionFeedback: 'Vuelve al ejemplo y responde con la forma objetivo.',
  };
}

function comprehension(assetKind, assetNumber) {
  return Array.from({ length: 3 }, (_, index) => ({
    id: `${assetKind}-${assetNumber}-q${index + 1}`,
    prompt: `Pregunta ${index + 1} sobre el contenido.`,
    assessment: assessment(index === 0 ? 'Ana' : `Respuesta ${index + 1}`),
  }));
}

function validDraft() {
  const readingText =
    'Hola, soy Ana y vivo aquí con mi familia. Cada día hablamos juntos antes de salir a trabajar.';
  return {
    chapter: {
      id: CHAPTER_ID,
      title: 'Presentaciones',
      canDo: ['Puedo presentarme.'],
      dialect: 'neutral',
      register: 'tú',
      grammarFocus: ['Pronombres personales y verbo ser'],
      vocabDomains: ['Identidad y saludos'],
      pronunciationFocus: ['Ritmo silábico'],
      cultureFocus: ['Saludos según la relación'],
      grammarInstruction: 'Usa soy para identificarte.',
      pronunciationInstruction: 'Mantén cada vocal clara.',
      cultureInstruction: 'El saludo cambia según la relación.',
    },
    vocabulary: Array.from({ length: 8 }, (_, index) => ({
      id: `${CHAPTER_ID}-v${index + 1}`,
      surface: `palabra ${index + 1}`,
      meaning: `definición ${index + 1}`,
      example: `Esta es la palabra ${index + 1}.`,
      audioText: `palabra ${index + 1}`,
      partOfSpeech: 'noun',
      register: 'tú',
      variants: [],
      firstSeen: CHAPTER_ID,
      reuseIn: ['reading-guided', 'speaking-task'],
      provenance: { ...provenance },
      assessment: assessment(`definición ${index + 1}`),
    })),
    readings: [1, 2].map((number) => ({
      id: `${CHAPTER_ID}-reading-${number}`,
      title: number === 1 ? 'Una presentación' : 'En la comunidad',
      text: readingText,
      register: 'tú',
      comprehension: comprehension('reading', number),
      provenance: { ...provenance },
    })),
    listenings: [1, 2].map((number) => ({
      id: `${CHAPTER_ID}-listening-${number}`,
      title: `Escucha ${number}`,
      transcript: 'Hola, soy Ana. Mucho gusto.',
      audioText: 'Hola, soy Ana. Mucho gusto.',
      durationSeconds: 20,
      dialect: 'neutral',
      register: 'tú',
      transcriptReveal: 'after_first_attempt',
      comprehension: comprehension('listening', number),
      provenance: { ...provenance },
    })),
    productionTask: {
      speakingPrompt: 'Preséntate en dos frases.',
      writingPrompt: 'Escribe tu nombre y tu ciudad.',
      interactionPrompt: 'Saluda a una persona nueva.',
      register: 'tú',
      provenance: { ...provenance },
      assessment: assessment('Hola, soy Ana. Mucho gusto.'),
    },
    lessons: COURSE_V3_LESSON_KINDS.map((kind) => ({
      kind,
      title: `Lección ${kind}`,
      description: `Práctica guiada de ${kind}.`,
      register: 'tú',
      provenance: { ...provenance },
      exercises: COURSE_V3_LESSON_BLUEPRINTS[kind].exerciseKinds.map(
        (_exerciseKind, index) => ({
          id: `${kind}-exercise-${index + 1}`,
          prompt: `Completa la actividad ${index + 1} de ${kind}.`,
          assessment: assessment(`Respuesta ${kind} ${index + 1}`),
        }),
      ),
    })),
    masteryCheck: {
      register: 'tú',
      provenance: { ...provenance },
      assessment: assessment('Demostración integrada de dominio.'),
    },
    provenance: { ...provenance },
  };
}

function stagePayload(stage, draft = validDraft()) {
  const propertyByStage = {
    chapter: 'chapter',
    vocabulary: 'vocabulary',
    reading: 'readings',
    listening: 'listenings',
    production: 'productionTask',
    provenance: 'provenance',
  };
  if (stage === 'assessment') {
    return {
      lessons: draft.lessons,
      masteryCheck: draft.masteryCheck,
    };
  }
  const property = propertyByStage[stage];
  return { [property]: draft[property] };
}

function reviewCount(value) {
  if (!value || typeof value !== 'object') return 0;
  if (Array.isArray(value)) {
    return value.reduce((sum, item) => sum + reviewCount(item), 0);
  }
  return (
    (Object.hasOwn(value, 'review') ? 1 : 0) +
    Object.values(value).reduce((sum, item) => sum + reviewCount(item), 0)
  );
}

describe('Course V3 authoring safety contract', () => {
  it('strips provider metadata and all fabricated human approval recursively', () => {
    const sanitized = sanitizeGeneratedCourseDraft(
      {
        provider: 'internal',
        model: 'internal-model',
        status: 'published',
        chapter: {
          title: 'Draft',
          review: { status: 'published', reviewer: 'AI linguist' },
          publisher: 'AI publisher',
          nested: {
            ProviderId: 'secret',
            ModelId: 'secret',
            approvedBy: 'AI',
          },
        },
      },
      { now: '2026-07-26T00:00:00.000Z' },
    );

    expect(sanitized).toMatchObject({
      editorialStatus: 'automated_pass',
      review: {
        status: 'automated_pass',
        automatedAt: '2026-07-26T00:00:00.000Z',
      },
      chapter: { title: 'Draft', nested: {} },
    });
    expect(sanitized).not.toHaveProperty('provider');
    expect(sanitized).not.toHaveProperty('model');
    expect(sanitized).not.toHaveProperty('status');
    expect(reviewCount(sanitized)).toBe(1);
    expect(JSON.stringify(sanitized)).not.toMatch(
      /publisher|reviewer|approvedBy|ProviderId|ModelId/i,
    );
  });

  it('validates complete editorial material, private assessment, and provenance', () => {
    expect(
      validateAuthoredChapterDraft(validDraft(), {
        language: 'es',
        level: 'A0',
        contentVersion: CONTENT_VERSION,
        chapterId: CHAPTER_ID,
      }),
    ).toEqual([]);

    const invalid = validDraft();
    invalid.readings[0].text = '';
    invalid.listenings[0].durationSeconds = 2;
    invalid.masteryCheck.assessment.answer = '';
    delete invalid.provenance.register;

    expect(
      validateAuthoredChapterDraft(invalid, {
        language: 'es',
        level: 'A0',
        contentVersion: CONTENT_VERSION,
        chapterId: CHAPTER_ID,
      }),
    ).toEqual(
      expect.arrayContaining([
        'readings[0].text is required',
        'listenings[0].durationSeconds must be 10-30',
        'masteryCheck.assessment.answer is required',
        'chapter.provenance.register is required',
      ]),
    );
  });

  it('never grants automated_pass until every stage is complete and valid', () => {
    let state = createCourseAuthoringState({
      contentVersion: CONTENT_VERSION,
      language: 'es',
      level: 'A0',
      chapters: [{ id: CHAPTER_ID }],
    });

    for (const stage of courseAuthoringStages) {
      state = applyCourseAuthoringStage(state, {
        chapterId: CHAPTER_ID,
        stage,
        generated: stagePayload(stage),
        now: '2026-07-26T00:00:00.000Z',
      });
    }

    expect(state.chapters[CHAPTER_ID]).toMatchObject({
      status: 'automated_pass',
      validationIssues: [],
    });
    expect(
      state.chapters[CHAPTER_ID].draft.review.status,
    ).toBe('automated_pass');
    expect(state.chapters[CHAPTER_ID].catalogOverride).toBeTruthy();
    const serializedChapter = JSON.stringify(state.chapters[CHAPTER_ID]);
    expect(serializedChapter).not.toMatch(
      /"status":"(?:linguist_reviewed|published)"/i,
    );
    expect(serializedChapter).not.toMatch(
      /"(?:linguistReviewedBy|publishedBy)":"[^"]+"/i,
    );
  });

  it('compiles a catalog override that materializes and keeps private assessment server-side', () => {
    const compilation = compileCourseAuthoringDraft(validDraft(), {
      language: 'es',
      level: 'A0',
      contentVersion: CONTENT_VERSION,
      chapterId: CHAPTER_ID,
      now: '2026-07-26T00:00:00.000Z',
    });
    expect(compilation).toMatchObject({ ok: true, issues: [] });

    const sourcePack = buildCoursePackV3({
      language: 'es',
      level: 'A0',
      contentSource: {
        es: {
          A0: {
            chapters: {
              [CHAPTER_ID]: compilation.catalogOverride,
            },
          },
        },
      },
    });
    const chapter = sourcePack.chapters[0];
    expect(chapter).toMatchObject({
      id: CHAPTER_ID,
      title: 'Presentaciones',
      grammarInstruction: 'Usa soy para identificarte.',
      vocabulary: expect.arrayContaining([
        expect.objectContaining({
          surface: 'palabra 1',
          meaning: 'definición 1',
        }),
      ]),
      readings: expect.arrayContaining([
        expect.objectContaining({ title: 'Una presentación' }),
      ]),
      listenings: expect.arrayContaining([
        expect.objectContaining({ audioText: 'Hola, soy Ana. Mucho gusto.' }),
      ]),
      productionTask: expect.objectContaining({
        speakingPrompt: 'Preséntate en dos frases.',
      }),
    });

    const { publicPack, assessmentBundle } = splitCoursePackV3(sourcePack);
    expect(JSON.stringify(publicPack)).not.toMatch(
      /"assessment"|"answer"|"rubric"|"modelResponse"|"misconceptionFeedback"/,
    );
    expect(Object.keys(assessmentBundle.items).length).toBeGreaterThan(0);
    expect(
      Object.values(assessmentBundle.items),
    ).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          answer: expect.any(String),
          rubric: expect.any(String),
          modelResponse: expect.any(String),
          misconceptionFeedback: expect.any(String),
        }),
      ]),
    );
  });

  it('requires the exact cost acknowledgement and an explicit chapter cap', () => {
    expect(() =>
      assertCourseAuthoringSpendGuard({
        dryRun: false,
        acknowledgement: 'yes',
        maxChapters: 1,
      }),
    ).toThrow(/ack=/);
    expect(() =>
      assertCourseAuthoringSpendGuard({
        dryRun: false,
        acknowledgement: COURSE_V3_AUTHORING_ACKNOWLEDGEMENT,
      }),
    ).toThrow(/max-chapters/);
    expect(
      assertCourseAuthoringSpendGuard({
        dryRun: false,
        acknowledgement: COURSE_V3_AUTHORING_ACKNOWLEDGEMENT,
        maxChapters: 1,
      }),
    ).toBe(true);
    expect(() =>
      assertCourseAuthoringSpendGuard({
        dryRun: false,
        acknowledgement: COURSE_V3_AUTHORING_ACKNOWLEDGEMENT,
        maxChapters: 7,
      }),
    ).toThrow(/between 1 and 6/);
  });

  it('uses a strict, stage-bounded schema for each provider call', async () => {
    const state = createCourseAuthoringState({
      contentVersion: CONTENT_VERSION,
      language: 'es',
      level: 'A0',
      chapters: [{ id: CHAPTER_ID }],
    });
    const generate = vi.fn(async () => ({
      vocabulary: validDraft().vocabulary,
    }));

    await runCourseAuthoringJob({
      state,
      stages: ['vocabulary'],
      generate,
      dryRun: false,
      acknowledgement: COURSE_V3_AUTHORING_ACKNOWLEDGEMENT,
      maxChapters: 1,
    });

    expect(generate).toHaveBeenCalledWith(
      expect.objectContaining({
        schema: courseAuthoringSchemaForStage('vocabulary'),
        messages: expect.arrayContaining([
          expect.objectContaining({ role: 'system' }),
          expect.objectContaining({ role: 'user' }),
        ]),
      }),
    );
    expect(
      generate.mock.calls[0][0].schema.required,
    ).toEqual(['vocabulary']);
    expect(
      Object.keys(generate.mock.calls[0][0].schema.properties),
    ).toEqual(['vocabulary']);
  });

  it('is dry-run by default and resumes without repeating completed calls', async () => {
    const initial = createCourseAuthoringState({
      contentVersion: CONTENT_VERSION,
      language: 'es',
      level: 'A0',
      chapters: [{ id: CHAPTER_ID }],
    });
    const generate = vi.fn(async ({ stage }) => stagePayload(stage));

    const preview = await runCourseAuthoringJob({
      state: initial,
      stages: ['chapter', 'vocabulary'],
      generate,
    });
    expect(preview.dryRun).toBe(true);
    expect(preview.pending).toHaveLength(2);
    expect(generate).not.toHaveBeenCalled();

    const executed = await runCourseAuthoringJob({
      state: initial,
      stages: ['chapter', 'vocabulary'],
      generate,
      dryRun: false,
      acknowledgement: COURSE_V3_AUTHORING_ACKNOWLEDGEMENT,
      maxChapters: 1,
    });
    expect(executed.generationCalls).toBe(2);
    expect(generate).toHaveBeenCalledTimes(2);

    const resumed = await runCourseAuthoringJob({
      state: executed.state,
      stages: ['chapter', 'vocabulary'],
      generate,
      dryRun: false,
      acknowledgement: COURSE_V3_AUTHORING_ACKNOWLEDGEMENT,
      maxChapters: 1,
    });
    expect(resumed.generationCalls).toBe(0);
    expect(generate).toHaveBeenCalledTimes(2);
  });

  it('keeps an invalid stage retryable and accepts it only after valid regeneration', async () => {
    const initial = createCourseAuthoringState({
      contentVersion: CONTENT_VERSION,
      language: 'es',
      level: 'A0',
      chapters: [{ id: CHAPTER_ID }],
    });
    const generate = vi
      .fn()
      .mockResolvedValueOnce({ vocabulary: [] })
      .mockResolvedValueOnce(stagePayload('vocabulary'));

    const invalidRun = await runCourseAuthoringJob({
      state: initial,
      stages: ['vocabulary'],
      generate,
      dryRun: false,
      acknowledgement: COURSE_V3_AUTHORING_ACKNOWLEDGEMENT,
      maxChapters: 1,
    });
    expect(
      invalidRun.state.chapters[CHAPTER_ID].completedStages,
    ).not.toContain('vocabulary');
    expect(
      invalidRun.state.chapters[CHAPTER_ID].validationIssues,
    ).toContain('vocabulary must contain exactly 8 lexical anchors');

    const recoveredRun = await runCourseAuthoringJob({
      state: invalidRun.state,
      stages: ['vocabulary'],
      generate,
      dryRun: false,
      acknowledgement: COURSE_V3_AUTHORING_ACKNOWLEDGEMENT,
      maxChapters: 1,
    });
    expect(
      recoveredRun.state.chapters[CHAPTER_ID].completedStages,
    ).toContain('vocabulary');
    expect(generate).toHaveBeenCalledTimes(2);
  });

  it('keeps output under drafts and serializes resumable state', () => {
    const root = 'C:\\workspace';
    const safe = resolveCourseAuthoringOutputPath(
      root,
      'content/course-v3/drafts/es/A0.json',
    );
    expect(safe.replaceAll('\\', '/')).toMatch(
      /content\/course-v3\/drafts\/es\/A0\.json$/,
    );
    expect(() =>
      resolveCourseAuthoringOutputPath(root, '../outside.json'),
    ).toThrow(/inside content/);
    expect(() =>
      resolveCourseAuthoringOutputPath(
        root,
        'content/course-v3/drafts/es/A0.txt',
      ),
    ).toThrow(/JSON file/);

    const state = createCourseAuthoringState({
      contentVersion: CONTENT_VERSION,
      language: 'es',
      level: 'A0',
      chapters: [{ id: CHAPTER_ID }],
    });
    expect(serializeCourseAuthoringState(state)).toMatch(
      /"schema": "hablaya-course-v3-authoring-state"/,
    );
    expect(serializeCourseAuthoringState(state).endsWith('\n')).toBe(true);

    state.chapters[CHAPTER_ID].draft = {
      provider: 'must-not-persist',
      model: 'must-not-persist',
      publisher: 'must-not-persist',
    };
    const serialized = serializeCourseAuthoringState(state);
    expect(serialized).not.toMatch(/must-not-persist|publisher/i);

    const gitignore = readFileSync(
      new URL('../.gitignore', import.meta.url),
      'utf8',
    );
    expect(gitignore).toContain('/content/course-v3/drafts/');
  });
});
