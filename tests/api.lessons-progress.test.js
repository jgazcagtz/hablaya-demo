import { beforeEach, describe, expect, it, vi } from 'vitest';

import { invoke } from './helpers/http.js';
import { projectCoursePlanV3 } from '../lib/course-v3-plan.js';
import { buildCurriculumFallbackPlan } from '../lib/curriculum.js';
import { A0_CONTENT_REVISION } from '../lib/a0-scaffold.js';
import { ADVANCED_ENGLISH_MODELS } from '../content/course-v3/advanced-english-models.js';

const mocks = vi.hoisted(() => ({
  docs: new Map(),
  sets: [],
  recordCorrectness: vi.fn(async () => {}),
  awardProgressEvent: vi.fn(async () => ({ replay: false, summary: { xp: 50 }, awardedBadges: [] })),
  resolveTzOffset: vi.fn(async () => -360),
  planJSON: vi.fn(),
  recordActivitySummary: vi.fn(async () => ({ ok: true, replay: false })),
}));

function writeDoc(path, data, opts = {}) {
  mocks.sets.push({ path, data, opts });
  const current = mocks.docs.get(path) || {};
  mocks.docs.set(path, opts?.merge ? { ...current, ...data } : data);
}

function docRef(path) {
  return {
    path,
    set: vi.fn(async (data, opts) => writeDoc(path, data, opts)),
    get: vi.fn(async () => {
      if (!mocks.docs.has(path)) return { exists: false, data: () => ({}) };
      return { exists: true, data: () => mocks.docs.get(path) };
    }),
    collection: vi.fn((name) => ({
      doc: vi.fn((id) => docRef(`${path}/${name}/${id}`)),
    })),
  };
}

vi.mock('firebase-admin/firestore', () => ({
  FieldValue: {
    serverTimestamp: () => 'server-time',
  },
}));

vi.mock('../lib/auth-node.js', () => ({
  requireUser: vi.fn(async () => ({ uid: 'user-1', email: 'learner@example.com' })),
  corsHeaders: vi.fn(() => ({ 'Access-Control-Allow-Origin': 'https://hablaya.cloud' })),
  jsonResponse: vi.fn((res, status, body, headers = {}) => {
    res.statusCode = status;
    for (const [key, value] of Object.entries(headers)) res.setHeader(key, value);
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.end(JSON.stringify(body));
  }),
  handleError: vi.fn((err, _req, res) => {
    res.statusCode = err?.status || 500;
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.end(JSON.stringify({ error: err?.message || 'internal_error' }));
  }),
}));

vi.mock('../lib/firebase-admin.js', () => ({
  db: vi.fn(() => ({
    doc: vi.fn((path) => docRef(path)),
    collection: vi.fn(() => ({ get: vi.fn(async () => ({ docs: [] })) })),
    runTransaction: vi.fn(async (fn) => fn({
      get: vi.fn(async (ref) => ref.get()),
      set: vi.fn((ref, data, opts) => writeDoc(ref.path, data, opts)),
    })),
  })),
}));

vi.mock('../lib/languageTracks.js', () => ({
  ensureLanguageTrack: vi.fn(async (_uid, incoming = {}) => ({
    targetLanguage: incoming.targetLanguage || 'pt',
    nativeLanguage: 'es',
    level: 'A2',
    profile: { displayName: 'Learner' },
  })),
  trackSubdocPath: vi.fn((uid, language, collection, docId) =>
    `users/${uid}/languageTracks/${language}/${collection}/${docId}`),
  trackCollectionPath: vi.fn((uid, language, collection) =>
    `users/${uid}/languageTracks/${language}/${collection}`),
}));

vi.mock('../lib/correctness.js', () => ({
  recordCorrectness: mocks.recordCorrectness,
}));

vi.mock('../lib/progress-events.js', () => ({
  awardProgressEvent: mocks.awardProgressEvent,
  resolveTzOffset: mocks.resolveTzOffset,
}));

vi.mock('../lib/logger.js', () => ({
  logWarn: vi.fn(),
}));

vi.mock('../lib/providers.js', () => ({
  planJSON: mocks.planJSON,
}));

vi.mock('../lib/activity-summary.js', () => ({
  recordActivitySummary: mocks.recordActivitySummary,
}));

const handler = (await import('../api/lessons.js')).default;

beforeEach(() => {
  vi.clearAllMocks();
  mocks.docs.clear();
  mocks.sets = [];
});

const COURSE_RELEASE_ENV_KEYS = [
  'VERCEL_ENV',
  'NODE_ENV',
  'HABLAYA_COURSE_RELEASE',
  'HABLAYA_COURSE_INTERNAL_REVIEW_RELEASE',
  'HABLAYA_COURSE_RELEASE_TIER',
  'HABLAYA_COURSE_PUBLIC_BETA_RELEASE',
  'HABLAYA_COURSE_RELEASE_LANGUAGES',
  'HABLAYA_COURSE_RELEASE_OVERLAY_PAIRS',
];

async function withCourseReleaseEnvironment(values, callback) {
  const prior = Object.fromEntries(COURSE_RELEASE_ENV_KEYS.map((key) => [key, process.env[key]]));
  try {
    for (const key of COURSE_RELEASE_ENV_KEYS) {
      if (values[key] === undefined) delete process.env[key];
      else process.env[key] = values[key];
    }
    return await callback();
  } finally {
    for (const key of COURSE_RELEASE_ENV_KEYS) {
      if (prior[key] === undefined) delete process.env[key];
      else process.env[key] = prior[key];
    }
  }
}

function seedLessonAttempt({
  language = 'pt',
  attemptId = 'attempt-lesson-1',
  lessonId = 'pt-l1',
  items = [{
    id: 'ex-1',
    type: 'fill_blank',
    responseType: 'fill_blank',
    prompt: 'Say hello.',
    hintSteps: [
      'Think about the communicative purpose.',
      'Use the greeting from the opening exchange.',
      'After attempting, compare with this model: hello.',
    ],
    answer: 'Olá',
  }],
  answers = {},
  curriculum = { topicId: 'a2-everyday-services', lessonId: 'pt-l1', source: 'lesson' },
  metadata = {},
  status = 'open',
} = {}) {
  mocks.docs.set(`users/user-1/languageTracks/${language}/activityAttempts/${attemptId}`, {
    attemptId,
    uid: 'user-1',
    language,
    type: 'lesson',
    sourceId: lessonId,
    mode: 'guided',
    items,
    answers,
    curriculum,
    metadata,
    status,
    expiresAt: new Date(Date.now() + 60_000),
  });
  return attemptId;
}

describe('POST /api/lessons?action=grade', () => {
  it('grades answer-key exercises and records correctness before completion', async () => {
    mocks.docs.set('users/user-1/languageTracks/pt/plan/current', {
      units: [{
        title: 'Unit 1',
        lessons: [{
          id: 'pt-l1',
          title: 'Cafe basics',
          type: 'vocab',
          description: 'Practice a greeting.',
          exercises: [{ id: 'ex-1', type: 'fill_blank', prompt: 'Say hello.', answer: 'Olá' }],
        }],
      }],
    });
    seedLessonAttempt();

    const out = await invoke(handler, {
      method: 'POST',
      url: '/api/lessons?action=grade',
      headers: { origin: 'https://hablaya.cloud', authorization: 'Bearer test' },
      body: {
        lessonId: 'pt-l1',
        language: 'pt',
        attemptId: 'attempt-lesson-1',
        requestId: 'grade-request-1',
        exerciseId: 'ex-1',
        answer: 'ola',
      },
    });

    expect(out.statusCode).toBe(200);
    expect(out.json).toMatchObject({
      ok: true,
      lessonId: 'pt-l1',
      attemptId: 'attempt-lesson-1',
      requestId: 'grade-request-1',
      score: 1,
      correct: true,
      correctness: true,
      settled: true,
      masteryEligible: true,
      gradedBy: 'answer_key',
      feedback: {
        summary: expect.stringMatching(/\S/),
        strengths: expect.stringMatching(/\S/),
        correction: expect.stringMatching(/\S/),
        nextStep: expect.stringMatching(/\S/),
        postAttemptModel: 'After attempting, compare with this model: hello.',
      },
      retry: { allowed: false, remaining: 0 },
    });
    expect(out.json.exercise.hintSteps).toEqual([
      'Think about the communicative purpose.',
      'Use the greeting from the opening exchange.',
    ]);
    expect(mocks.sets.find((write) => write.path.endsWith('/lessonProgress/pt-l1'))).toMatchObject({
      path: 'users/user-1/languageTracks/pt/lessonProgress/pt-l1',
      data: expect.objectContaining({
        status: 'in_progress',
        activeAttemptId: 'attempt-lesson-1',
        lastGrade: expect.objectContaining({
          score: 1,
          correctness: true,
          exerciseId: 'ex-1',
          requestId: 'grade-request-1',
        }),
      }),
    });
    expect(out.json.exercise).not.toHaveProperty('answer');
    expect(mocks.recordCorrectness).toHaveBeenCalledWith('user-1', expect.objectContaining({
      source: 'lesson',
      correct: true,
      score: 1,
      language: 'pt',
      skill: 'vocab',
      lessonId: 'pt-a2-errands-services-discover',
      contentId: 'pt-a2-errands-services-discover',
      contentVersion: '3.3.0',
      modality: 'mixed_reception',
    }));
    expect(mocks.planJSON).not.toHaveBeenCalled();
  });

  it('uses rubric grading for semantic short text but keeps true dictation deterministic', async () => {
    mocks.docs.set('users/user-1/languageTracks/pt/plan/current', {
      targetLanguage: 'pt',
      level: 'A2',
      units: [{
        title: 'Unit 1',
        lessons: [{
          id: 'pt-l1',
          title: 'Meaning and listening',
          type: 'conversation',
          exercises: [
            {
              id: 'semantic-short',
              type: 'translate',
              responseType: 'short_text',
              skill: 'mediation',
              evidenceRole: 'transfer',
              prompt: 'Express the same intention naturally.',
              sourceText: 'Ask politely for help with a form.',
              answer: 'Could you help me?',
              assessment: {
                acceptedAnswers: [
                  'Could you help me?',
                  'Would you help me?',
                ],
                rubric: 'Accept a natural, polite request that preserves the intention.',
                modelResponse: 'Could you please help me with this form?',
              },
            },
            {
              id: 'true-dictation',
              type: 'dictation',
              responseType: 'short_text',
              skill: 'listening',
              evidenceRole: 'dictation',
              prompt: 'Write exactly what you hear.',
              answer: 'Good morning',
            },
          ],
        }],
      }],
    });
    seedLessonAttempt({
      items: [
        {
          id: 'semantic-short',
          type: 'translate',
          responseType: 'short_text',
          skill: 'mediation',
          evidenceRole: 'transfer',
          prompt: 'Express the same intention naturally.',
          sourceText: 'Ask politely for help with a form.',
          answer: 'Could you help me?',
          assessment: {
            acceptedAnswers: [
              'Could you help me?',
              'Would you help me?',
            ],
            rubric: 'Accept a natural, polite request that preserves the intention.',
            modelResponse: 'Could you please help me with this form?',
          },
        },
        {
          id: 'true-dictation',
          type: 'dictation',
          responseType: 'short_text',
          skill: 'listening',
          evidenceRole: 'dictation',
          prompt: 'Write exactly what you hear.',
          answer: 'Good morning',
        },
      ],
    });
    mocks.planJSON.mockResolvedValue({
      plan: {
        score: 0.85,
        correctness: true,
        summary: 'The intention is clear.',
        strengths: 'Natural and polite.',
        correction: 'Keep the modal form.',
        nextStep: 'Use it in one new situation.',
      },
    });

    const semantic = await invoke(handler, {
      method: 'POST',
      url: '/api/lessons?action=grade',
      headers: { authorization: 'Bearer test' },
      body: {
        lessonId: 'pt-l1',
        language: 'pt',
        attemptId: 'attempt-lesson-1',
        requestId: 'semantic-short-request-1',
        exerciseId: 'semantic-short',
        answer: 'Would you be able to help?',
      },
    });
    expect(semantic.statusCode).toBe(200);
    expect(semantic.json).toMatchObject({
      gradedBy: 'rubric',
      score: 0.85,
      feedback: {
        summary: 'The intention is clear.',
        strengths: 'Natural and polite.',
        correction: 'Keep the modal form.',
        nextStep: 'Use it in one new situation.',
      },
     });
     expect(mocks.planJSON).toHaveBeenCalledTimes(1);
     const gradeRequest = mocks.planJSON.mock.calls[0][0];
     const gradeSystemMessage = gradeRequest.messages.find((message) => message.role === 'system');
     const gradeUserMessage = gradeRequest.messages.find((message) => message.role === 'user');
     const gradePayload = JSON.parse(gradeUserMessage.content);
     expect(gradeSystemMessage.content).toContain('not an exhaustive list');
     expect(gradePayload.exercise).toMatchObject({
       responseType: 'short_text',
       sourceText: 'Ask politely for help with a form.',
       skill: 'mediation',
       evidenceRole: 'transfer',
       assessment: {
         rubric: 'Accept a natural, polite request that preserves the intention.',
         acceptedAnswers: [
           'Could you help me?',
           'Would you help me?',
         ],
         modelResponse: 'Could you please help me with this form?',
       },
     });
     expect(JSON.stringify(semantic.json)).not.toContain('Could you please help me with this form?');
     expect(JSON.stringify(semantic.json)).not.toContain('Accept a natural, polite request');

     const dictation = await invoke(handler, {
      method: 'POST',
      url: '/api/lessons?action=grade',
      headers: { authorization: 'Bearer test' },
      body: {
        lessonId: 'pt-l1',
        language: 'pt',
        attemptId: 'attempt-lesson-1',
        requestId: 'dictation-request-1',
        exerciseId: 'true-dictation',
        answer: 'good morning',
      },
    });
    expect(dictation.statusCode).toBe(200);
    expect(dictation.json).toMatchObject({
      gradedBy: 'answer_key',
      correctness: true,
      score: 1,
    });
    expect(mocks.planJSON).toHaveBeenCalledTimes(1);
  });

  it('reveals a complete advanced model only after the authored mastery reveal boundary', async () => {
    const model = ADVANCED_ENGLISH_MODELS['c2-native-like-nuance'].production;
    expect(model.length).toBeGreaterThan(500);
    const lessonId = 'en-advanced-writing';
    mocks.docs.set('users/user-1/languageTracks/en/plan/current', {
      targetLanguage: 'en', nativeLanguage: 'es', level: 'C2',
      units: [{ title: 'Editorial wording', lessons: [{
        id: lessonId, title: 'Choose precise wording', topicId: 'c2-native-like-nuance', lessonKind: 'mastery',
        exercises: [{
          id: 'advanced-writing', type: 'short_text', responseType: 'short_text', skill: 'writing', evidenceRole: 'mastery',
          prompt: 'Prepare a written response.', sourceText: ADVANCED_ENGLISH_MODELS['c2-native-like-nuance'].productionPrompt,
          hintSteps: ['Use the supplied observations.', 'Separate observations from interpretations.', `After attempting, compare with this model: ${model}`],
          answer: model, assessment: { acceptedAnswers: [model], modelResponse: model, rubric: 'Accept a precise alternative supported by the scenario.' },
        }],
      }] }],
    });
    const started = await invoke(handler, { method: 'POST', url: '/api/lessons?action=start', headers: { authorization: 'Bearer test' }, body: { language: 'en', lessonId } });
    expect(started.statusCode, JSON.stringify(started.json)).toBe(200);
    expect(JSON.stringify(started.json)).not.toContain(JSON.stringify(model));
    expect(started.json.exercises[0]).not.toHaveProperty('assessment');
    expect(started.json.exercises[0].hintSteps).toHaveLength(2);
    const attemptId = started.json.attemptId;
    const stored = mocks.docs.get(`users/user-1/languageTracks/en/activityAttempts/${attemptId}`);
    expect(stored.items[0].hintSteps[2].length).toBeLessThanOrEqual(300);
    expect(stored.items[0].assessment.modelResponse).toBe(model);
    mocks.planJSON.mockResolvedValue({ plan: { score: 0.3, correctness: false, summary: 'Clarify the evidence.', strengths: 'The subject is identified.', correction: 'Avoid an unsupported personality claim.', nextStep: 'Use the recorded observations.' } });
    const grade = (requestId) => invoke(handler, { method: 'POST', url: '/api/lessons?action=grade', headers: { authorization: 'Bearer test' }, body: { language: 'en', lessonId, attemptId, exerciseId: 'advanced-writing', requestId, answer: 'She is simply shy.' } });
    const first = await grade('advanced-model-first');
    expect(first.statusCode).toBe(200);
    expect(first.json.settled).toBe(false);
    expect(first.json.feedback).not.toHaveProperty('postAttemptModel');
    const second = await grade('advanced-model-second');
    expect(second.statusCode).toBe(200);
    expect(second.json.settled).toBe(true);
    expect(second.json.feedback.postAttemptModel).toBe(model);
    expect(second.json.feedback.postAttemptModel.length).toBeGreaterThan(500);
    expect(second.json.exercise).not.toHaveProperty('assessment');
  });

  it('replays request ids and permits at most one targeted retry per exercise', async () => {
    mocks.docs.set('users/user-1/languageTracks/pt/plan/current', {
      targetLanguage: 'pt',
      level: 'A2',
      units: [{
        title: 'Unit 1',
        lessons: [{
          id: 'pt-l1',
          title: 'Cafe basics',
          type: 'vocab',
          exercises: [{ id: 'ex-1', type: 'fill_blank', prompt: 'Say hello.', answer: 'Olá' }],
        }],
      }],
    });
    seedLessonAttempt();
    const grade = (requestId) => invoke(handler, {
      method: 'POST',
      url: '/api/lessons?action=grade',
      headers: { authorization: 'Bearer test' },
      body: {
        lessonId: 'pt-l1',
        language: 'pt',
        attemptId: 'attempt-lesson-1',
        requestId,
        exerciseId: 'ex-1',
        answer: 'wrong',
      },
    });

    const first = await grade('wrong-request-1');
    expect(first.statusCode).toBe(200);
    expect(first.json).toMatchObject({
      replay: false,
      correct: false,
      correctness: false,
      settled: false,
      retry: { allowed: true, remaining: 1 },
      exerciseProgress: { attemptCount: 1, complete: false },
    });

    const replay = await grade('wrong-request-1');
    expect(replay.statusCode).toBe(200);
    expect(replay.json.replay).toBe(true);

    const second = await grade('wrong-request-2');
    expect(second.statusCode).toBe(200);
    expect(second.json).toMatchObject({
      correct: false,
      settled: true,
      retry: { allowed: false, remaining: 0 },
      masteryEligible: false,
      exerciseProgress: {
        attemptCount: 2,
        complete: true,
        settled: true,
        masteryEligible: false,
        settledWithoutMastery: true,
      },
      repairActivity: {
        required: true,
        activityId: 'grammar-repair',
        surface: 'practice',
      },
    });

    const exhausted = await grade('wrong-request-3');
    expect(exhausted.statusCode).toBe(409);
    expect(exhausted.json.error).toBe('lesson_retry_exhausted');
    expect(mocks.recordCorrectness).toHaveBeenCalledTimes(2);
  });

  it('grades a speaking check only from qualified server-owned Voice evidence', async () => {
    mocks.docs.set('users/user-1/languageTracks/pt/plan/current', {
      targetLanguage: 'pt',
      level: 'A2',
      units: [{
        title: 'Unit 1',
        lessons: [{
          id: 'pt-l1',
          title: 'Cafe basics',
          type: 'conversation',
          exercises: [{ id: 'voice-ex-1', type: 'speak', prompt: 'Introduce yourself.' }],
        }],
      }],
    });
    const projected = projectCoursePlanV3({
      targetLanguage: 'pt',
      nativeLanguage: 'es',
      level: 'A2',
      includePrivate: true,
    });
    const canonicalLesson = projected.units[0].lessons[0];
    seedLessonAttempt({
      attemptId: 'attempt-voice-lesson',
      items: [{
        id: 'voice-ex-1',
        type: 'speak',
        responseType: 'audio_recording',
        prompt: 'Introduce yourself.',
        masteryRequired: true,
      }],
      curriculum: {
        topicId: canonicalLesson.topicId,
        lessonId: canonicalLesson.id,
        contentId: canonicalLesson.contentId,
        contentVersion: canonicalLesson.contentVersion,
        targetLanguage: 'pt',
        level: 'A2',
        source: 'lesson',
      },
    });
    mocks.docs.set('users/user-1/languageTracks/pt/voiceSessions/voice-evidence-1', {
      voiceSessionId: 'voice-evidence-1',
      conversationId: 'conversation-voice-1',
      status: 'ended',
      qualified: true,
      turnIds: ['turn-voice-1'],
      courseContext: {
        creditAuthorized: true,
        topicId: canonicalLesson.topicId,
        lessonId: canonicalLesson.id,
        contentId: canonicalLesson.contentId,
        contentVersion: canonicalLesson.contentVersion,
        targetLanguage: 'pt',
        level: 'A2',
        source: 'voice',
      },
    });
    mocks.docs.set(
      'users/user-1/languageTracks/pt/conversations/conversation-voice-1/messages/turn-voice-1:user',
      { role: 'user', content: 'OlÃ¡, eu sou Ana e moro no MÃ©xico.' },
    );
    const clientOnly = await invoke(handler, {
      method: 'POST',
      url: '/api/lessons?action=grade',
      headers: { authorization: 'Bearer test' },
      body: {
        lessonId: 'pt-l1',
        language: 'pt',
        attemptId: 'attempt-voice-lesson',
        requestId: 'voice-client-only-1',
        exerciseId: 'voice-ex-1',
        answer: 'This client text is not valid Voice evidence.',
      },
    });
    expect(clientOnly.statusCode).toBe(409);
    expect(clientOnly.json.error).toBe('lesson_voice_evidence_required');

    mocks.planJSON.mockResolvedValue({
      plan: {
        score: 0.9,
        correctness: true,
        feedback: 'PresentaciÃ³n clara.',
        nextStep: 'AÃ±ade una pregunta.',
      },
    });

    const transcriptOnly = await invoke(handler, {
      method: 'POST',
      url: '/api/lessons?action=grade',
      headers: { authorization: 'Bearer test' },
      body: {
        lessonId: 'pt-l1',
        language: 'pt',
        attemptId: 'attempt-voice-lesson',
        requestId: 'voice-transcript-only-1',
        exerciseId: 'voice-ex-1',
        evidence: { type: 'voice_session', id: 'voice-evidence-1' },
        modality: 'voice',
      },
    });
    expect(transcriptOnly.statusCode).toBe(409);
    expect(transcriptOnly.json.error).toBe('lesson_voice_pronunciation_evidence_required');

    const forgedScore = await invoke(handler, {
      method: 'POST',
      url: '/api/lessons?action=grade',
      headers: { authorization: 'Bearer test' },
      body: {
        lessonId: 'pt-l1',
        language: 'pt',
        attemptId: 'attempt-voice-lesson',
        requestId: 'voice-forged-score-1',
        exerciseId: 'voice-ex-1',
        evidence: {
          type: 'voice_session',
          id: 'voice-evidence-1',
          pronunciationEvidenceIds: ['client-claims-score-100'],
          score: 1,
        },
        modality: 'voice',
      },
    });
    expect(forgedScore.statusCode).toBe(409);
    expect(forgedScore.json.error).toBe('lesson_voice_pronunciation_evidence_not_verified');

    mocks.docs.set(
      'users/user-1/languageTracks/pt/voiceSessions/voice-evidence-1/pronunciationEvidence/pronunciation-result-1',
      {
        evidenceId: 'pronunciation-result-1',
        requestId: 'pronunciation-result-1',
        voiceSessionId: 'voice-evidence-1',
        language: 'pt',
        authority: 'pronunciation_api',
        serverScored: true,
        score: 0.92,
      },
    );

    const out = await invoke(handler, {
      method: 'POST',
      url: '/api/lessons?action=grade',
      headers: { authorization: 'Bearer test' },
      body: {
        lessonId: 'pt-l1',
        language: 'pt',
        attemptId: 'attempt-voice-lesson',
        requestId: 'voice-grade-request-1',
        exerciseId: 'voice-ex-1',
        evidence: {
          type: 'voice_session',
          id: 'voice-evidence-1',
          pronunciationEvidenceIds: ['pronunciation-result-1'],
        },
        modality: 'voice',
      },
    });

    expect(out.statusCode).toBe(200);
    expect(out.json).toMatchObject({
      correctness: true,
      masteryEligible: true,
      gradedBy: 'verified_voice_rubric',
      feedback: {
        status: 'correct',
        summary: expect.any(String),
        strengths: expect.any(String),
        correction: expect.any(String),
        message: 'PresentaciÃ³n clara.',
        nextStep: 'AÃ±ade una pregunta.',
        language: 'es',
        learnerLocaleSafe: true,
      },
    });
    expect(mocks.planJSON).toHaveBeenCalledWith(expect.objectContaining({
      messages: expect.arrayContaining([
        expect.objectContaining({
          role: 'user',
          content: expect.stringContaining('OlÃ¡, eu sou Ana'),
        }),
      ]),
    }));
    expect(mocks.docs.get(
      'users/user-1/languageTracks/pt/activityAttempts/attempt-voice-lesson',
    )).toMatchObject({
      answers: {
        'voice-ex-1': {
          correct: true,
          attempts: [
            expect.objectContaining({
              evidence: {
                type: 'voice_session',
                id: 'voice-evidence-1',
                authority: 'voice_session',
                pronunciation: {
                  id: 'pronunciation-result-1',
                  score: 0.92,
                  authority: 'pronunciation_api',
                  attemptId: 'attempt-voice-lesson',
                  exerciseId: 'voice-ex-1',
                  requestId: 'voice-grade-request-1',
                  modality: 'voice',
                },
              },
            }),
          ],
        },
      },
    });
    expect(mocks.recordActivitySummary).toHaveBeenCalledWith(expect.objectContaining({
      activityId: 'lesson-voice-evidence',
      eventId: 'lesson:pt:attempt-voice-lesson:voice:voice-ex-1:voice-evidence-1',
      status: 'completed',
      responseModality: 'voice',
      source: 'lesson_voice',
    }));
    expect(JSON.stringify(mocks.recordActivitySummary.mock.calls)).not.toContain('eu sou Ana');
  });

  it('settles an internal review lesson from Chat without treating text-for-voice as mastery evidence', async () => {
    await withCourseReleaseEnvironment({
      VERCEL_ENV: 'preview',
      NODE_ENV: 'test',
      HABLAYA_COURSE_RELEASE: '1',
      HABLAYA_COURSE_INTERNAL_REVIEW_RELEASE: '1',
      HABLAYA_COURSE_RELEASE_TIER: 'ai_beta',
      HABLAYA_COURSE_RELEASE_LANGUAGES: 'en',
      HABLAYA_COURSE_RELEASE_OVERLAY_PAIRS: 'en:es',
    }, async () => {
      const plan = projectCoursePlanV3({
        targetLanguage: 'en',
        nativeLanguage: 'es',
        level: 'A2',
        includePrivate: true,
      });
      mocks.docs.set('users/user-1/languageTracks/en/plan/current', plan);
      const lesson = plan.units[0].lessons.find((item) => item.lessonKind === 'production');
      expect(lesson).toBeTruthy();

      const started = await invoke(handler, {
        method: 'POST',
        url: '/api/lessons?action=start',
        headers: { authorization: 'Bearer test' },
        body: {
          language: 'en',
          nativeLanguage: 'es',
          level: 'A2',
          lessonId: lesson.id,
          contentId: lesson.contentId,
          contentVersion: lesson.contentVersion,
        },
      });
      expect(started.statusCode, JSON.stringify(started.json)).toBe(200);
      // The deepened production lesson now carries nine exercises.
      expect(started.json.exercises).toHaveLength(9);

      mocks.planJSON.mockResolvedValue({
        plan: {
          score: 0.9,
          correctness: true,
          summary: 'La respuesta cumple la tarea.',
          strengths: 'La intenciÃ³n es clara.',
          correction: 'No hace falta una correcciÃ³n esencial.',
          nextStep: 'ContinÃºa con la siguiente acciÃ³n.',
        },
      });

      const grades = [];
      for (const [index, exercise] of started.json.exercises.entries()) {
        const response = await invoke(handler, {
          method: 'POST',
          url: '/api/lessons?action=grade',
          headers: { authorization: 'Bearer test' },
          body: {
            language: 'en',
            nativeLanguage: 'es',
            lessonId: lesson.id,
            contentId: lesson.contentId,
            contentVersion: lesson.contentVersion,
            attemptId: started.json.attemptId,
            requestId: `chat-production-${index + 1}`,
            exerciseId: exercise.id,
            answer: 'I can complete the task with a clear request and a relevant reason.',
            modality: 'text',
            allowModalityAlternative: true,
          },
        });
        expect(response.statusCode).toBe(200);
        expect(response.json.settled).toBe(true);
        grades.push(response.json);
      }

      expect(grades[0]).toMatchObject({
        correct: true,
        settled: true,
        masteryEligible: true,
      });
      expect(grades.slice(1)).toEqual(expect.arrayContaining([
        expect.objectContaining({
          correct: true,
          settled: true,
          masteryEligible: false,
          exerciseProgress: expect.objectContaining({
            complete: true,
            settledWithoutMastery: true,
            alternativeModality: 'text_for_voice',
          }),
        }),
      ]));

      const replay = await invoke(handler, {
        method: 'POST',
        url: '/api/lessons?action=grade',
        headers: { authorization: 'Bearer test' },
        body: {
          language: 'en',
          nativeLanguage: 'es',
          lessonId: lesson.id,
          contentId: lesson.contentId,
          contentVersion: lesson.contentVersion,
          attemptId: started.json.attemptId,
          requestId: 'chat-production-2',
          exerciseId: started.json.exercises[1].id,
          answer: 'This duplicate must not create another attempt.',
          modality: 'text',
          allowModalityAlternative: true,
        },
      });
      expect(replay.statusCode).toBe(200);
      expect(replay.json.replay).toBe(true);

      const completed = await invoke(handler, {
        method: 'POST',
        url: '/api/lessons?action=complete',
        headers: { authorization: 'Bearer test' },
        body: {
          language: 'en',
          nativeLanguage: 'es',
          lessonId: lesson.id,
          contentId: lesson.contentId,
          contentVersion: lesson.contentVersion,
          attemptId: started.json.attemptId,
          durationSec: 90,
        },
      });
      expect(completed.statusCode).toBe(200);
      expect(completed.json).toMatchObject({
        verified: true,
        masteryEligible: false,
        needsRepair: true,
        result: {
          allSettled: true,
          remainingCount: 0,
          masteryEligible: false,
        },
      });
      const attempt = mocks.docs.get(
        `users/user-1/languageTracks/en/activityAttempts/${started.json.attemptId}`,
      );
      expect(attempt.answers[started.json.exercises[1].id].attempts).toHaveLength(1);
    });
  });

  it('settles an internal review lesson from Voice while keeping voice-for-writing navigation-only', async () => {
    await withCourseReleaseEnvironment({
      VERCEL_ENV: 'preview',
      NODE_ENV: 'test',
      HABLAYA_COURSE_RELEASE: '1',
      HABLAYA_COURSE_INTERNAL_REVIEW_RELEASE: '1',
      HABLAYA_COURSE_RELEASE_TIER: 'ai_beta',
      HABLAYA_COURSE_RELEASE_LANGUAGES: 'en',
      HABLAYA_COURSE_RELEASE_OVERLAY_PAIRS: 'en:es',
    }, async () => {
      const plan = projectCoursePlanV3({
        targetLanguage: 'en',
        nativeLanguage: 'es',
        level: 'A2',
        includePrivate: true,
      });
      mocks.docs.set('users/user-1/languageTracks/en/plan/current', plan);
      const lesson = plan.units[0].lessons.find((item) => item.lessonKind === 'production');
      const started = await invoke(handler, {
        method: 'POST',
        url: '/api/lessons?action=start',
        headers: { authorization: 'Bearer test' },
        body: {
          language: 'en',
          nativeLanguage: 'es',
          level: 'A2',
          lessonId: lesson.id,
          contentId: lesson.contentId,
          contentVersion: lesson.contentVersion,
        },
      });
      expect(started.statusCode, JSON.stringify(started.json)).toBe(200);

      const voiceSessionId = 'voice-production-evidence-1';
      const conversationId = 'conversation-production-voice-1';
      mocks.docs.set(`users/user-1/languageTracks/en/voiceSessions/${voiceSessionId}`, {
        voiceSessionId,
        conversationId,
        status: 'ended',
        qualified: true,
        turnIds: ['turn-production-1'],
        courseContext: {
          creditAuthorized: true,
          topicId: lesson.topicId,
          lessonId: lesson.id,
          contentId: lesson.contentId,
          contentVersion: lesson.contentVersion,
          targetLanguage: 'en',
          level: 'A2',
          source: 'voice',
        },
      });
      mocks.docs.set(
        `users/user-1/languageTracks/en/conversations/${conversationId}/messages/turn-production-1:user`,
        {
          role: 'user',
          content: 'I would ask for clarification, explain the problem, and confirm the next step.',
        },
      );
      const pronunciationEvidenceIds = [
        'pronunciation-production-1',
        'pronunciation-production-2',
        'pronunciation-production-3',
        'pronunciation-production-4',
      ];
      for (const [index, evidenceId] of pronunciationEvidenceIds.entries()) {
        mocks.docs.set(
          `users/user-1/languageTracks/en/voiceSessions/${voiceSessionId}/pronunciationEvidence/${evidenceId}`,
          {
            evidenceId,
            requestId: evidenceId,
            voiceSessionId,
            language: 'en',
            authority: 'pronunciation_api',
            serverScored: true,
            score: 0.9 - index * 0.02,
          },
        );
      }
      mocks.planJSON.mockResolvedValue({
        plan: {
          score: 0.9,
          correctness: true,
          summary: 'La respuesta cumple la tarea.',
          strengths: 'La intenciÃ³n es clara.',
          correction: 'No hace falta una correcciÃ³n esencial.',
          nextStep: 'ContinÃºa con la siguiente acciÃ³n.',
        },
      });

      const grades = [];
      let pronunciationIndex = 0;
      for (const [index, exercise] of started.json.exercises.entries()) {
        // Voice evidence can settle recorded-speech items (with pronunciation
        // receipts) and the open writing item via the voice_for_text
        // alternative. Deterministic and short-text items stay text-graded.
        const voiceItem = exercise.responseType === 'speak';
        const viaVoice = voiceItem || exercise.responseType === 'long_text';
        const response = await invoke(handler, {
          method: 'POST',
          url: '/api/lessons?action=grade',
          headers: { authorization: 'Bearer test' },
          body: {
            language: 'en',
            nativeLanguage: 'es',
            lessonId: lesson.id,
            contentId: lesson.contentId,
            contentVersion: lesson.contentVersion,
            attemptId: started.json.attemptId,
            requestId: `voice-production-${index + 1}`,
            exerciseId: exercise.id,
            ...(viaVoice ? {
              evidence: {
                type: 'voice_session',
                id: voiceSessionId,
                ...(voiceItem
                  ? { pronunciationEvidenceIds: [pronunciationEvidenceIds[pronunciationIndex++]] }
                  : {}),
              },
              modality: 'voice',
            } : {
              answer: 'I would ask for clarification, explain the problem, and confirm the next step.',
              modality: 'text',
            }),
            allowModalityAlternative: true,
          },
        });
        expect(response.statusCode, JSON.stringify(response.json)).toBe(200);
        expect(response.json.settled).toBe(true);
        grades.push(response.json);
      }

      expect(grades[0]).toMatchObject({
        correct: true,
        settled: true,
        masteryEligible: true,
      });
      const writingIndex = started.json.exercises.findIndex((item) => item.responseType === 'long_text');
      expect(writingIndex).toBeGreaterThan(0);
      expect(grades[writingIndex]).toMatchObject({
        correct: true,
        settled: true,
        masteryEligible: false,
        exerciseProgress: {
          alternativeModality: 'voice_for_text',
          settledWithoutMastery: true,
        },
      });
      const voiceGrades = started.json.exercises
        .map((item, index) => (item.responseType === 'speak' ? grades[index] : null))
        .filter(Boolean);
      expect(voiceGrades).toHaveLength(4);
      expect(voiceGrades.every((grade) => grade.masteryEligible === true)).toBe(true);

      const completed = await invoke(handler, {
        method: 'POST',
        url: '/api/lessons?action=complete',
        headers: { authorization: 'Bearer test' },
        body: {
          language: 'en',
          nativeLanguage: 'es',
          lessonId: lesson.id,
          contentId: lesson.contentId,
          contentVersion: lesson.contentVersion,
          attemptId: started.json.attemptId,
          durationSec: 90,
        },
      });
      expect(completed.statusCode).toBe(200);
      expect(completed.json).toMatchObject({
        verified: true,
        masteryEligible: false,
        needsRepair: true,
        result: {
          allSettled: true,
          remainingCount: 0,
          masteryEligible: false,
        },
      });
    });
  });
});

describe('POST /api/lessons?action=complete', () => {
  it('marks the lesson complete and awards lesson progress exactly through the shared writer', async () => {
    mocks.docs.set('users/user-1/languageTracks/pt/plan/current', {
      targetLanguage: 'pt',
      level: 'A2',
      units: [{
        title: 'Unit 1',
        lessons: [{
          id: 'pt-l1',
          title: 'Cafe basics',
          type: 'vocab',
          description: 'Practice a greeting.',
          exercises: [
            { id: 'ex-1', type: 'fill_blank', prompt: 'Say hello.', answer: 'Olá' },
            { id: 'ex-2', type: 'fill_blank', prompt: 'Say goodbye.', answer: 'Tchau' },
          ],
        }],
      }],
    });
    seedLessonAttempt({
      items: [
        { id: 'ex-1', type: 'fill_blank', responseType: 'fill_blank', prompt: 'Say hello.', answer: 'Olá' },
        { id: 'ex-2', type: 'fill_blank', responseType: 'fill_blank', prompt: 'Say goodbye.', answer: 'Tchau' },
      ],
      answers: {
        'ex-1': {
          correct: true,
          firstTryCorrect: true,
          attempts: [{ requestId: 'grade-ex-1', score: 0.8, correctness: true }],
        },
        'ex-2': {
          correct: true,
          firstTryCorrect: true,
          attempts: [{ requestId: 'grade-ex-2', score: 0.9, correctness: true }],
        },
      },
      curriculum: {
        topicId: 'a2-everyday-services',
        lessonId: 'pt-l1',
        canDoId: 'a2-everyday-services:can-do:1',
        courseRunId: 'topic-quest:a2-everyday-services:pt-l1',
        source: 'topic_quest',
        questStep: 'learn',
      },
    });
    mocks.docs.set('users/user-1/languageTracks/pt/lessonProgress/pt-l1', {
      lessonId: 'pt-l1',
      status: 'in_progress',
      activeAttemptId: 'attempt-lesson-1',
    });
    const out = await invoke(handler, {
      method: 'POST',
      url: '/api/lessons?action=complete',
      headers: { origin: 'https://hablaya.cloud', authorization: 'Bearer test' },
      body: {
        lessonId: 'pt-l1',
        language: 'pt',
        attemptId: 'attempt-lesson-1',
        score: 0.8,
        durationSec: 120,
      },
    });

    expect(out.statusCode).toBe(200);
    expect(mocks.sets.find((write) => write.path.endsWith('/lessonProgress/pt-l1'))).toMatchObject({
      path: 'users/user-1/languageTracks/pt/lessonProgress/pt-l1',
      data: expect.objectContaining({
        status: 'completed',
        score: 0.85,
        durationSec: 120,
        gradeEvidence: expect.objectContaining({
          verified: true,
          attemptId: 'attempt-lesson-1',
          exerciseCount: 2,
          settledCount: 2,
        }),
      }),
    });
    expect(mocks.recordCorrectness).not.toHaveBeenCalled();
    expect(mocks.awardProgressEvent).toHaveBeenCalledWith(expect.objectContaining({
      uid: 'user-1',
      event: 'lesson_completed',
      language: 'pt',
      eventId: 'lesson:pt:attempt-lesson-1:complete',
    }));
    expect(out.json.progress.summary.xp).toBe(50);
    expect(out.json).toMatchObject({
      verified: true,
      attemptId: 'attempt-lesson-1',
      score: 0.85,
      result: {
        exerciseCount: 2,
        attemptedCount: 2,
        settledCount: 2,
        remainingCount: 0,
      },
    });
    expect(mocks.recordActivitySummary).toHaveBeenCalledWith(expect.objectContaining({
      activityId: 'lesson',
      courseRunId: 'topic-quest:a2-everyday-services:pt-l1',
      source: 'topic_quest',
      questStep: 'learn',
    }));
    expect(out.json.completion).toMatchObject({
      activityId: 'lesson',
      attemptId: 'attempt-lesson-1',
      saved: true,
      canonicalScore01: 0.85,
      nextCourseAction: { href: '#learn' },
    });
  });

  it('settles navigation after two failed checks without granting mastery', async () => {
    mocks.docs.set('users/user-1/languageTracks/pt/plan/current', {
      targetLanguage: 'pt',
      level: 'A2',
      units: [{
        title: 'Unit 1',
        lessons: [{
          id: 'pt-l1',
          title: 'Cafe basics',
          type: 'vocab',
          exercises: [{ id: 'ex-1', type: 'fill_blank', prompt: 'Say hello.', answer: 'OlÃ¡' }],
        }],
      }],
    });
    seedLessonAttempt({
      answers: {
        'ex-1': {
          correct: false,
          firstTryCorrect: false,
          bestScore: 0.2,
          attempts: [
            { requestId: 'wrong-ex-1-a', score: 0.1, correctness: false },
            { requestId: 'wrong-ex-1-b', score: 0.2, correctness: false },
          ],
        },
      },
    });
    mocks.docs.set('users/user-1/languageTracks/pt/lessonProgress/pt-l1', {
      lessonId: 'pt-l1',
      status: 'in_progress',
      activeAttemptId: 'attempt-lesson-1',
    });

    const out = await invoke(handler, {
      method: 'POST',
      url: '/api/lessons?action=complete',
      headers: { authorization: 'Bearer test' },
      body: {
        lessonId: 'pt-l1',
        language: 'pt',
        attemptId: 'attempt-lesson-1',
      },
    });

    expect(out.statusCode).toBe(200);
    expect(out.json).toMatchObject({
      verified: true,
      masteryEligible: false,
      needsRepair: true,
      result: {
        allSettled: true,
        masteryEligible: false,
        needsRepair: true,
      },
      repairActivity: {
        required: true,
        activityId: 'grammar-repair',
        surface: 'practice',
      },
    });
    expect(mocks.docs.get('users/user-1/languageTracks/pt/lessonProgress/pt-l1'))
      .toMatchObject({
        status: 'completed',
        masteryEligible: false,
        needsRepair: true,
        gradeEvidence: {
          verified: true,
          masteryEligible: false,
          needsRepair: true,
        },
      });
    expect(mocks.awardProgressEvent).toHaveBeenCalledWith(expect.objectContaining({
      payload: expect.objectContaining({
        masteryEligible: false,
        needsRepair: true,
      }),
    }));
    const repair = await invoke(handler, {
      method: 'POST',
      url: '/api/lessons?action=repair',
      headers: { authorization: 'Bearer test' },
      body: {
        lessonId: 'pt-l1',
        language: 'pt',
        attemptId: 'attempt-lesson-1',
      },
    });
    expect(repair.statusCode).toBe(200);
    expect(repair.json.repairActivity).toMatchObject({
      activityId: 'grammar-repair',
      required: true,
    });
    expect(mocks.recordActivitySummary).toHaveBeenCalledWith(expect.objectContaining({
      activityId: 'lesson-repair',
      eventId: 'lesson:pt:attempt-lesson-1:repair:ex-1',
      status: 'started',
      source: 'lesson_repair',
      questStep: 'repair',
    }));
  });

  it('grants mastery at four of five unseen checks only with verified production evidence', async () => {
    mocks.docs.set('users/user-1/languageTracks/pt/plan/current', {
      targetLanguage: 'pt',
      level: 'A2',
      units: [{
        title: 'Unit 1',
        lessons: [{
          id: 'pt-l1',
          title: 'Integrated mastery',
          type: 'conversation',
          exercises: [],
        }],
      }],
    });
    const items = [
      { id: 'mastery-1', responseType: 'choice', skill: 'listening', evidenceRole: 'mastery' },
      { id: 'mastery-2', responseType: 'choice', skill: 'reading', evidenceRole: 'mastery' },
      { id: 'mastery-3', responseType: 'fill_blank', skill: 'grammar', evidenceRole: 'mastery' },
      { id: 'mastery-4', responseType: 'audio_recording', skill: 'speaking', evidenceRole: 'mastery' },
      { id: 'mastery-5', responseType: 'long_text', skill: 'writing', evidenceRole: 'mastery' },
    ];
    const correct = (requestId, extra = {}) => ({
      correct: true,
      firstTryCorrect: true,
      bestScore: 1,
      attempts: [{ requestId, score: 1, correctness: true, ...extra }],
    });
    seedLessonAttempt({
      attemptId: 'attempt-five-check-mastery',
      items,
      answers: {
        'mastery-1': correct('mastery-request-1'),
        'mastery-2': correct('mastery-request-2'),
        'mastery-3': {
          correct: false,
          firstTryCorrect: false,
          bestScore: 0,
          attempts: [
            { requestId: 'mastery-request-3a', score: 0, correctness: false },
            { requestId: 'mastery-request-3b', score: 0, correctness: false },
          ],
        },
        'mastery-4': correct('mastery-request-4', {
          gradedBy: 'verified_voice_rubric',
          evidence: {
            type: 'voice_session',
            id: 'voice-mastery-1',
            authority: 'voice_session',
            pronunciation: {
              id: 'pronunciation-mastery-1',
              score: 0.91,
              authority: 'pronunciation_api',
              attemptId: 'attempt-five-check-mastery',
              exerciseId: 'mastery-4',
              requestId: 'mastery-request-4',
              modality: 'voice',
            },
          },
        }),
        'mastery-5': correct('mastery-request-5', { gradedBy: 'rubric' }),
      },
    });
    mocks.docs.set('users/user-1/languageTracks/pt/lessonProgress/pt-l1', {
      lessonId: 'pt-l1',
      status: 'in_progress',
      activeAttemptId: 'attempt-five-check-mastery',
    });

    const out = await invoke(handler, {
      method: 'POST',
      url: '/api/lessons?action=complete',
      headers: { authorization: 'Bearer test' },
      body: {
        lessonId: 'pt-l1',
        language: 'pt',
        attemptId: 'attempt-five-check-mastery',
      },
    });

    expect(out.statusCode).toBe(200);
    expect(out.json).toMatchObject({
      masteryEligible: true,
      needsRepair: false,
      repairActivity: null,
      result: {
        masteryEligible: true,
        masteryCheckScore: 0.8,
        productionEvidenceValid: true,
        mastery: {
          kind: 'five_check',
          requiredChecks: 5,
          correctCount: 4,
          threshold: 0.8,
          productionEvidenceValid: true,
          eligible: true,
        },
      },
    });
    expect(mocks.awardProgressEvent).toHaveBeenCalledWith(expect.objectContaining({
      event: 'mastery_check_completed',
      eventId: 'lesson:pt:attempt-five-check-mastery:complete',
      payload: expect.objectContaining({
        score: 0.8,
        itemCount: 5,
        productionEvidenceValid: true,
      }),
    }));
  });

  it('reconciles XP and evidence after lesson progress committed but XP failed', async () => {
    mocks.docs.set('users/user-1/languageTracks/pt/plan/current', {
      targetLanguage: 'pt',
      level: 'A2',
      units: [{
        title: 'Unit 1',
        lessons: [{
          id: 'pt-l1',
          title: 'Cafe basics',
          type: 'vocab',
          exercises: [{ id: 'ex-1', type: 'fill_blank', prompt: 'Say hello.', answer: 'Olá' }],
        }],
      }],
    });
    seedLessonAttempt({
      answers: {
        'ex-1': {
          correct: true,
          firstTryCorrect: true,
          attempts: [{ requestId: 'grade-ex-1', score: 1, correctness: true }],
        },
      },
      curriculum: {
        topicId: 'a2-everyday-services',
        lessonId: 'pt-l1',
        canDoId: 'a2-everyday-services:can-do:1',
        courseRunId: 'topic-quest:a2-everyday-services:pt-l1',
        source: 'topic_quest',
        questStep: 'learn',
      },
    });
    mocks.docs.set('users/user-1/languageTracks/pt/lessonProgress/pt-l1', {
      lessonId: 'pt-l1',
      status: 'in_progress',
      activeAttemptId: 'attempt-lesson-1',
    });
    mocks.awardProgressEvent.mockRejectedValueOnce(new Error('injected_xp_failure'));
    const request = {
      method: 'POST',
      url: '/api/lessons?action=complete',
      headers: { authorization: 'Bearer test' },
      body: {
        lessonId: 'pt-l1',
        language: 'pt',
        attemptId: 'attempt-lesson-1',
        eventId: 'client-controlled-id',
      },
    };

    const failed = await invoke(handler, request);
    expect(failed.statusCode).toBe(500);
    expect(mocks.docs.get('users/user-1/languageTracks/pt/lessonProgress/pt-l1').status).toBe('completed');
    expect(mocks.recordActivitySummary).not.toHaveBeenCalled();

    const repaired = await invoke(handler, {
      ...request,
      body: { ...request.body, eventId: 'different-client-id' },
    });
    expect(repaired.statusCode).toBe(200);
    expect(repaired.json.replay).toBe(true);
    expect(mocks.recordActivitySummary).toHaveBeenCalledTimes(1);
    expect(mocks.awardProgressEvent.mock.calls.map(([input]) => input.eventId))
      .toEqual([
        'lesson:pt:attempt-lesson-1:complete',
        'lesson:pt:attempt-lesson-1:complete',
      ]);
    expect(mocks.docs.get('users/user-1/languageTracks/pt/activityAttempts/attempt-lesson-1'))
      .toMatchObject({
        sideEffects: {
          lessonProgressSaved: true,
          progressSaved: true,
          activitySummarySaved: true,
        },
      });
  });

  it('rejects unknown lessons and unverified legacy completion', async () => {
    mocks.docs.set('users/user-1/languageTracks/pt/plan/current', {
      targetLanguage: 'pt',
      level: 'A2',
      units: [{
        title: 'Unit 1',
        lessons: [{
          id: 'pt-l1',
          title: 'Cafe basics',
          type: 'vocab',
          description: 'Practice a greeting.',
          exercises: [{ id: 'ex-1', type: 'fill_blank', prompt: 'Say hello.', answer: 'OlÃ¡' }],
        }],
      }],
    });
    mocks.docs.set('users/user-1/languageTracks/pt/lessonProgress/pt-l1', {
      lessonId: 'pt-l1',
      status: 'in_progress',
    });

    const missing = await invoke(handler, {
      method: 'POST',
      url: '/api/lessons?action=complete',
      headers: { authorization: 'Bearer test' },
      body: { lessonId: 'unknown', language: 'pt', score: 1 },
    });
    expect(missing.statusCode).toBe(404);
    expect(missing.json.error).toBe('lesson_not_found');

    const ungraded = await invoke(handler, {
      method: 'POST',
      url: '/api/lessons?action=complete',
      headers: { authorization: 'Bearer test' },
      body: { lessonId: 'pt-l1', language: 'pt', score: 1 },
    });
    expect(ungraded.statusCode).toBe(409);
    expect(ungraded.json).toMatchObject({
      error: 'lesson_attempt_required',
      verified: false,
      compatibility: 'restart_lesson',
    });
    expect(mocks.awardProgressEvent).not.toHaveBeenCalled();
  });

  it('requires every configured exercise to be settled before verified completion', async () => {
    mocks.docs.set('users/user-1/languageTracks/pt/plan/current', {
      targetLanguage: 'pt',
      level: 'A2',
      units: [{
        title: 'Unit 1',
        lessons: [{
          id: 'pt-l1',
          title: 'Cafe basics',
          type: 'vocab',
          exercises: [
            { id: 'ex-1', type: 'fill_blank', prompt: 'Say hello.', answer: 'Olá' },
            { id: 'ex-2', type: 'fill_blank', prompt: 'Say goodbye.', answer: 'Tchau' },
          ],
        }],
      }],
    });
    seedLessonAttempt({
      items: [
        { id: 'ex-1', type: 'fill_blank', responseType: 'fill_blank', prompt: 'Say hello.', answer: 'Olá' },
        { id: 'ex-2', type: 'fill_blank', responseType: 'fill_blank', prompt: 'Say goodbye.', answer: 'Tchau' },
      ],
      answers: {
        'ex-1': {
          correct: false,
          firstTryCorrect: false,
          attempts: [{ requestId: 'wrong-ex-1', score: 0.1, correctness: false }],
        },
        'ex-2': {
          correct: true,
          firstTryCorrect: true,
          attempts: [{ requestId: 'right-ex-2', score: 1, correctness: true }],
        },
      },
    });
    mocks.docs.set('users/user-1/languageTracks/pt/lessonProgress/pt-l1', {
      lessonId: 'pt-l1',
      status: 'in_progress',
      activeAttemptId: 'attempt-lesson-1',
    });

    const out = await invoke(handler, {
      method: 'POST',
      url: '/api/lessons?action=complete',
      headers: { authorization: 'Bearer test' },
      body: {
        lessonId: 'pt-l1',
        language: 'pt',
        attemptId: 'attempt-lesson-1',
      },
    });

    expect(out.statusCode).toBe(409);
    expect(out.json).toMatchObject({
      error: 'lesson_exercises_incomplete',
      exerciseCount: 2,
      attemptedCount: 2,
      settledCount: 1,
      remainingCount: 1,
      verified: false,
    });
    expect(mocks.awardProgressEvent).not.toHaveBeenCalled();
  });
});

describe('POST /api/lessons?action=start prerequisite gating', () => {
  it('creates and resumes a private-answer attempt with safe per-exercise progress', async () => {
    mocks.docs.set('users/user-1/languageTracks/pt/plan/current', {
      targetLanguage: 'pt',
      level: 'A2',
      units: [{
        title: 'Unit 1',
        lessons: [{
          id: 'pt-l1',
          title: 'Cafe basics',
          type: 'vocab',
          topicId: 'a2-errands-services',
          exercises: [
            { id: 'ex-1', type: 'fill_blank', prompt: 'Say hello.', answer: 'Olá' },
            { id: 'ex-2', type: 'fill_blank', prompt: 'Say goodbye.', answer: 'Tchau' },
          ],
        }],
      }],
    });
    const legacyPlan = mocks.docs.get('users/user-1/languageTracks/pt/plan/current');
    const legacyExercises = legacyPlan.units[0].lessons[0].exercises;
    const greetingAnswer = legacyExercises[0].answer;
    Object.assign(legacyExercises[0], {
      type: 'single_choice',
      responseType: 'single_choice',
      options: [greetingAnswer, 'Oi', 'Tchau'],
      hintSteps: ['Think about the purpose before choosing.'],
      assessment: {
        acceptedAnswers: [greetingAnswer, `${greetingAnswer}!`],
        rubric: 'Accept a context-appropriate greeting.',
        modelResponse: `${greetingAnswer}!`,
      },
    });
    Object.assign(legacyExercises[1], {
      type: 'sequence',
      responseType: 'sequence',
      sequence: ['Third', 'First', 'Second'],
      answer: JSON.stringify(['First', 'Second', 'Third']),
    });
    const courseContext = {
      topicId: 'a2-errands-services',
      lessonId: 'pt-l1',
      canDoId: 'a2-errands-services:can-do:1',
      courseRunId: 'topic-quest:a2-errands-services:pt-l1',
      source: 'topic_quest',
      questStep: 'learn',
    };
    const start = () => invoke(handler, {
      method: 'POST',
      url: '/api/lessons?action=start',
      headers: { authorization: 'Bearer test' },
      body: { lessonId: 'pt-l1', language: 'pt', courseContext },
    });

    const first = await start();
    expect(first.statusCode).toBe(200);
    expect(first.json).toMatchObject({
      resumed: false,
      verified: true,
      exerciseCount: 2,
      attemptedCount: 0,
      settledCount: 0,
      remainingCount: 2,
      nextExerciseId: 'ex-1',
      nextUnattemptedExerciseId: 'ex-1',
      courseContext: expect.objectContaining({
        courseRunId: 'topic-quest:a2-errands-services:pt-l1',
        source: 'topic_quest',
        questStep: 'learn',
      }),
    });
    expect(first.json.exercises.every((exercise) => !Object.hasOwn(exercise, 'answer'))).toBe(true);
    expect(first.json.exercises.every((exercise) => !Object.hasOwn(exercise, 'assessment'))).toBe(true);
    expect(first.json.exerciseProgress).toEqual([
      expect.objectContaining({ id: 'ex-1', attemptCount: 0, complete: false }),
      expect.objectContaining({ id: 'ex-2', attemptCount: 0, complete: false }),
    ]);
    expect(first.json.exercises[0]).toMatchObject({
      responseType: 'choice',
      hintSteps: ['Think about the purpose before choosing.'],
    });
    expect(first.json.exercises[0].options).toEqual(expect.arrayContaining([
      greetingAnswer,
      'Oi',
      'Tchau',
    ]));
    expect(first.json.exercises[0].options[0]).not.toBe(greetingAnswer);
    expect(first.json.exercises[1]).toMatchObject({
      responseType: 'order',
      orderItems: ['Third', 'First', 'Second'],
    });
    const storedAttempt = mocks.docs.get(
      `users/user-1/languageTracks/pt/activityAttempts/${first.json.attemptId}`,
    );
    expect(storedAttempt.items[0].assessment).toEqual({
      acceptedAnswers: [greetingAnswer, `${greetingAnswer}!`],
      rubric: 'Accept a context-appropriate greeting.',
      modelResponse: `${greetingAnswer}!`,
    });
    expect(storedAttempt.items[0].answer).toBe('Olá');

    expect(mocks.recordActivitySummary).toHaveBeenCalledWith(expect.objectContaining({
      activityId: 'lesson',
      eventId: `lesson:pt:${first.json.attemptId}:start`,
      status: 'started',
      source: 'topic_quest',
    }));

    const resumed = await start();
    expect(resumed.statusCode).toBe(200);
    expect(resumed.json).toMatchObject({
      resumed: true,
      attemptId: first.json.attemptId,
      exerciseCount: 2,
    });
  });

  it('lazily supersedes an open attempt from an incompatible content version', async () => {
    mocks.docs.set('users/user-1/languageTracks/pt/plan/current', {
      targetLanguage: 'pt',
      level: 'A2',
      units: [{
        title: 'Unit 1',
        lessons: [{
          id: 'pt-l1',
          title: 'Cafe basics',
          type: 'vocab',
          topicId: 'a2-errands-services',
          exercises: [{ id: 'ex-1', type: 'fill_blank', prompt: 'Say hello.', answer: 'OlÃ¡' }],
        }],
      }],
    });
    seedLessonAttempt({
      attemptId: 'attempt-stale-version',
      metadata: {
        contentId: 'pt-a2-errands-services-discover',
        contentVersion: '2.9.0',
      },
    });
    mocks.docs.set('users/user-1/languageTracks/pt/lessonProgress/pt-a2-errands-services-discover', {
      lessonId: 'pt-a2-errands-services-discover',
      status: 'in_progress',
      activeAttemptId: 'attempt-stale-version',
    });

    const out = await invoke(handler, {
      method: 'POST',
      url: '/api/lessons?action=start',
      headers: { authorization: 'Bearer test' },
      body: { lessonId: 'pt-l1', language: 'pt' },
    });

    expect(out.statusCode).toBe(200);
    expect(out.json).toMatchObject({
      resumed: false,
      superseded: true,
      supersededAttemptId: 'attempt-stale-version',
    });
    expect(out.json.attemptId).not.toBe('attempt-stale-version');
    expect(mocks.docs.get(
      'users/user-1/languageTracks/pt/activityAttempts/attempt-stale-version',
    )).toMatchObject({
      status: 'superseded',
      supersededByAttemptId: out.json.attemptId,
      supersededByContentVersion: out.json.contentVersion,
    });
  });

  it('rejects a later-topic lesson until its canonical prerequisite is mastered', async () => {
    mocks.docs.set('users/user-1/languageTracks/pt/plan/current', {
      targetLanguage: 'pt',
      level: 'A2',
      units: [
        {
          title: 'Unit 1',
          lessons: [{ id: 'pt-l1', title: 'First', type: 'conversation', exercises: [] }],
        },
        {
          title: 'Unit 2',
          lessons: [{ id: 'pt-l2', title: 'Second', type: 'conversation', exercises: [] }],
        },
      ],
    });

    const out = await invoke(handler, {
      method: 'POST',
      url: '/api/lessons?action=start',
      headers: { authorization: 'Bearer test' },
      body: { lessonId: 'pt-l2', language: 'pt' },
    });

    expect(out.statusCode).toBe(409);
    expect(out.json).toMatchObject({
      error: 'lesson_locked',
      lessonId: 'pt-l2',
    });
  });
});

describe('Course V3 lesson identity', () => {
  it('withholds Course V3 GET detail and listing without breaking legacy GET topology', async () => {
    const priorVercelEnvironment = process.env.VERCEL_ENV;
    const priorRelease = process.env.HABLAYA_COURSE_RELEASE;
    process.env.VERCEL_ENV = 'production';
    delete process.env.HABLAYA_COURSE_RELEASE;

    try {
      const coursePlan = projectCoursePlanV3({
        targetLanguage: 'pt',
        nativeLanguage: 'es',
        level: 'A2',
        includePrivate: true,
      });
      const courseLesson = coursePlan.units[0].lessons[0];
      mocks.docs.set('users/user-1/languageTracks/pt/plan/current', coursePlan);

      for (const url of [
        `/api/lessons?language=pt&id=${encodeURIComponent(courseLesson.id)}`,
        '/api/lessons?language=pt',
      ]) {
        const blocked = await invoke(handler, {
          method: 'GET',
          url,
          headers: { authorization: 'Bearer test' },
        });
        expect(blocked.statusCode).toBe(404);
        expect(blocked.json).toEqual({ error: 'course_v3_unavailable' });
      }

      mocks.docs.set('users/user-1/languageTracks/pt/plan/current', {
        targetLanguage: 'pt',
        nativeLanguage: 'es',
        level: 'A2',
        units: [{
          title: 'Legacy unit',
          lessons: [{
            id: 'pt-legacy-l1',
            title: 'Legacy greeting',
            type: 'vocab',
            exercises: [],
          }],
        }],
      });

      const directContent = await invoke(handler, {
        method: 'GET',
        url: '/api/lessons?language=pt&contentId=pt-legacy-l1',
        headers: { authorization: 'Bearer test' },
      });
      expect(directContent.statusCode).toBe(404);
      expect(directContent.json).toEqual({ error: 'course_v3_unavailable' });

      const legacyDetail = await invoke(handler, {
        method: 'GET',
        url: '/api/lessons?language=pt&id=pt-legacy-l1',
        headers: { authorization: 'Bearer test' },
      });
      expect(legacyDetail.statusCode).toBe(200);
      expect(legacyDetail.json.lesson).toMatchObject({
        id: 'pt-legacy-l1',
        title: 'Legacy greeting',
      });

      const legacyListing = await invoke(handler, {
        method: 'GET',
        url: '/api/lessons?language=pt',
        headers: { authorization: 'Bearer test' },
      });
      expect(legacyListing.statusCode).toBe(200);
      expect(legacyListing.json).toMatchObject({
        total: 1,
        completedCount: 0,
        completionPct: 0,
        nextLesson: expect.objectContaining({ id: 'pt-legacy-l1' }),
      });
    } finally {
      if (priorVercelEnvironment === undefined) delete process.env.VERCEL_ENV;
      else process.env.VERCEL_ENV = priorVercelEnvironment;
      if (priorRelease === undefined) delete process.env.HABLAYA_COURSE_RELEASE;
      else process.env.HABLAYA_COURSE_RELEASE = priorRelease;
    }
  });

  it('fails closed for Course V3 writes in production-off mode while preserving legacy lessons', async () => {
    const priorVercelEnvironment = process.env.VERCEL_ENV;
    const priorRelease = process.env.HABLAYA_COURSE_RELEASE;
    process.env.VERCEL_ENV = 'production';
    delete process.env.HABLAYA_COURSE_RELEASE;

    try {
      const coursePlan = projectCoursePlanV3({
        targetLanguage: 'pt',
        nativeLanguage: 'es',
        level: 'A2',
        includePrivate: true,
      });
      const courseLesson = coursePlan.units[0].lessons[0];
      mocks.docs.set('users/user-1/languageTracks/pt/plan/current', coursePlan);

      const blocked = await invoke(handler, {
        method: 'POST',
        url: '/api/lessons?action=start',
        headers: { authorization: 'Bearer test' },
        body: {
          language: 'pt',
          contentId: courseLesson.contentId,
          contentVersion: courseLesson.contentVersion,
        },
      });

      expect(blocked.statusCode).toBe(404);
      expect(blocked.json).toEqual({ error: 'course_v3_unavailable' });
      expect(mocks.sets).toEqual([]);
      expect(
        [...mocks.docs.keys()].some((path) => path.includes('/activityAttempts/')),
      ).toBe(false);

      mocks.docs.set('users/user-1/languageTracks/pt/plan/current', {
        targetLanguage: 'pt',
        nativeLanguage: 'es',
        level: 'A2',
        units: [{
          title: 'Legacy unit',
          lessons: [{
            id: 'pt-legacy-l1',
            title: 'Legacy greeting',
            type: 'vocab',
            exercises: [{
              id: 'legacy-ex-1',
              type: 'fill_blank',
              prompt: 'Say hello.',
              answer: 'Olá',
            }],
          }],
        }],
      });

      const legacy = await invoke(handler, {
        method: 'POST',
        url: '/api/lessons?action=start',
        headers: { authorization: 'Bearer test' },
        body: {
          language: 'pt',
          lessonId: 'pt-legacy-l1',
        },
      });

      expect(legacy.statusCode).toBe(200);
      expect(legacy.json).toMatchObject({
        ok: true,
        lessonId: 'pt-legacy-l1',
        canonicalLessonId: 'pt-legacy-l1',
        resumed: false,
        verified: true,
      });
    } finally {
      if (priorVercelEnvironment === undefined) delete process.env.VERCEL_ENV;
      else process.env.VERCEL_ENV = priorVercelEnvironment;
      if (priorRelease === undefined) delete process.env.HABLAYA_COURSE_RELEASE;
      else process.env.HABLAYA_COURSE_RELEASE = priorRelease;
    }
  });

  it('keeps the sixth lesson on its explicit chapter instead of applying the legacy index heuristic', async () => {
    const plan = projectCoursePlanV3({
      targetLanguage: 'pt',
      nativeLanguage: 'es',
      level: 'A2',
      includePrivate: true,
    });
    mocks.docs.set('users/user-1/languageTracks/pt/plan/current', plan);
    const sixth = plan.units[0].lessons[5];

    const out = await invoke(handler, {
      method: 'GET',
      url: `/api/lessons?language=pt&id=${encodeURIComponent(sixth.id)}`,
      headers: { authorization: 'Bearer test' },
    });

    expect(out.statusCode).toBe(200);
    expect(out.json.lesson).toMatchObject({
      id: sixth.id,
      contentId: sixth.contentId,
      contentVersion: '3.3.0',
      catalogVersion: 3,
      lessonKind: 'mastery',
      topicId: 'a2-errands-services',
      chapterId: 'a2-errands-services',
    });
    expect(JSON.stringify(out.json.lesson)).not.toContain('"answer":');
    expect(JSON.stringify(out.json.lesson)).not.toContain('"assessment":');
    expect(out.json.lesson.exercises.find((exercise) => exercise.type === 'speak'))
      .toMatchObject({
        responseType: 'speak',
      });
  });

  it('lets an attested internal AI-authored lesson start and persist versioned progress', async () => {
    await withCourseReleaseEnvironment({
      VERCEL_ENV: 'preview',
      NODE_ENV: 'test',
      HABLAYA_COURSE_RELEASE: '1',
      HABLAYA_COURSE_INTERNAL_REVIEW_RELEASE: '1',
      HABLAYA_COURSE_RELEASE_TIER: 'ai_beta',
      HABLAYA_COURSE_RELEASE_LANGUAGES: 'en',
      HABLAYA_COURSE_RELEASE_OVERLAY_PAIRS: 'en:es',
    }, async () => {
      const plan = projectCoursePlanV3({
        targetLanguage: 'en',
        nativeLanguage: 'es',
        level: 'A2',
        includePrivate: true,
      });
      mocks.docs.set('users/user-1/languageTracks/en/plan/current', plan);
      const lesson = plan.units[0].lessons[0];

      const started = await invoke(handler, {
        method: 'POST',
        url: '/api/lessons?action=start',
        headers: { authorization: 'Bearer test' },
        body: {
          language: 'en',
          contentId: lesson.contentId,
          contentVersion: lesson.contentVersion,
        },
      });

      expect(started.statusCode, JSON.stringify(started.json)).toBe(200);
      expect(started.json).toMatchObject({
        lessonId: lesson.contentId,
        canonicalLessonId: lesson.id,
        contentId: lesson.contentId,
        contentVersion: '3.3.0',
        catalogVersion: 3,
        modality: 'mixed_reception',
      });
      const authoredListeningChoice = started.json.exercises.find((exercise) => exercise.audioAvailable);
      const privateListeningChoice = lesson.exercises.find((exercise) => (
        exercise.id === authoredListeningChoice?.id
      ));
      expect(authoredListeningChoice).toMatchObject({
        responseType: 'choice',
        audioAvailable: true,
        audioRequired: true,
        hintSteps: expect.any(Array),
      });
      expect(authoredListeningChoice).not.toHaveProperty('audioText', expect.stringContaining('Narrator'));
      expect(authoredListeningChoice.options[0]).not.toBe(privateListeningChoice.answer);
      expect(mocks.docs.get(
        `users/user-1/languageTracks/en/lessonProgress/${lesson.id}`,
      )).toMatchObject({
        lessonId: lesson.id,
        contentId: lesson.contentId,
        contentVersion: '3.3.0',
        catalogVersion: 3,
        chapterId: 'a2-errands-services',
        lessonKind: 'discover',
        modality: 'mixed_reception',
        status: 'in_progress',
      });

      const stale = await invoke(handler, {
        method: 'POST',
        url: '/api/lessons?action=start',
        headers: { authorization: 'Bearer test' },
        body: {
          language: 'en',
          contentId: lesson.contentId,
          contentVersion: '2.9.0',
        },
      });
      expect(stale.statusCode).toBe(409);
      expect(stale.json.error).toBe('lesson_content_version_mismatch');
    });
  });

  it('keeps development Course V3 preview readable but rejects progress writes', async () => {
    await withCourseReleaseEnvironment({
      NODE_ENV: 'test',
    }, async () => {
      const plan = projectCoursePlanV3({
        targetLanguage: 'en',
        nativeLanguage: 'es',
        level: 'A2',
        includePrivate: true,
      });
      mocks.docs.set('users/user-1/languageTracks/en/plan/current', plan);
      const lesson = plan.units[0].lessons[0];

      const detail = await invoke(handler, {
        method: 'GET',
        url: `/api/lessons?language=en&id=${encodeURIComponent(lesson.id)}`,
        headers: { authorization: 'Bearer test' },
      });
      expect(detail.statusCode).toBe(200);
      expect(detail.json.plan.releaseEligible).toBe(false);

      const blocked = await invoke(handler, {
        method: 'POST',
        url: '/api/lessons?action=start',
        headers: { authorization: 'Bearer test' },
        body: {
          language: 'en',
          contentId: lesson.contentId,
          contentVersion: lesson.contentVersion,
        },
      });
      expect(blocked.statusCode).toBe(409);
      expect(blocked.json).toEqual({
        error: 'course_v3_preview_no_credit',
        releaseEligible: false,
      });
      expect(mocks.sets).toEqual([]);
      expect(mocks.docs.has(
        `users/user-1/languageTracks/en/lessonProgress/${lesson.id}`,
      )).toBe(false);
    });
  });
});

describe('revised A0 fallback progress', () => {
  it('reviews revised content without erasing completion and refuses stale or unverified evidence', async () => {
    await withCourseReleaseEnvironment({ VERCEL_ENV: 'production', NODE_ENV: 'test', HABLAYA_COURSE_RELEASE: '0' }, async () => {
      const plan = buildCurriculumFallbackPlan({ targetLanguage: 'en', nativeLanguage: 'es', level: 'A0' });
      const lesson = plan.units[0].lessons[0];
      const progressPath = `users/user-1/languageTracks/en/lessonProgress/${lesson.id}`;
      const storedPlan = structuredClone(plan);
      for (const saved of storedPlan.units.flatMap((unit) => unit.lessons)) {
        delete saved.contentRevision; delete saved.scaffold;
        saved.description = 'Old placeholder';
      }
      delete storedPlan.contentRevision;
      mocks.docs.set('users/user-1/languageTracks/en/plan/current', storedPlan);
      mocks.docs.set(progressPath, { lessonId: lesson.id, status: 'completed', score: 0.94, completedAt: 'old-date', masteryEligible: true });
      const post = (action, extra = {}) => invoke(handler, {
        method: 'POST', url: `/api/lessons?action=${action}`, headers: { authorization: 'Bearer test' },
        body: { language: 'en', lessonId: lesson.id, ...extra },
      });
      const detail = await invoke(handler, { method: 'GET', url: `/api/lessons?language=en&id=${lesson.id}`, headers: { authorization: 'Bearer test' } });
      expect(detail.statusCode).toBe(200);
      expect(detail.json.lesson.contentRevision).toBe(A0_CONTENT_REVISION);
      expect(JSON.stringify(detail.json.lesson)).not.toMatch(/"(?:answer|assessment|acceptedAnswers)":/);
      const started = await post('start');
      expect(started.statusCode, JSON.stringify(started.json)).toBe(200);
      expect(started.json).toMatchObject({ reviewRequired: true, resumed: false, remainingCount: 5 });
      expect(started.json.replay).not.toBe(true);
      expect(mocks.docs.get(progressPath)).toMatchObject({ status: 'completed', score: 0.94, completedAt: 'old-date', reviewInProgress: true, priorAchievement: { score: 0.94, completedAt: 'old-date' } });
      const attemptId = started.json.attemptId;
      const attemptPath = `users/user-1/languageTracks/en/activityAttempts/${attemptId}`;
      const attempt = mocks.docs.get(attemptPath);
      expect(attempt.metadata.contentRevision).toBe(A0_CONTENT_REVISION);
      const resumed = await post('start');
      expect(resumed.json).toMatchObject({ resumed: true, reviewRequired: true, attemptId });
      const incomplete = await post('complete', { attemptId });
      expect(incomplete.json.error).toBe('lesson_exercises_incomplete');
      const speech = attempt.items.find((item) => item.responseType === 'speak');
      const typedSpeech = await post('grade', { attemptId, exerciseId: speech.id, requestId: 'typed-speech', answer: 'Hello.', modality: 'text' });
      expect(typedSpeech.json.error).toBe('lesson_voice_evidence_required');
      expect(mocks.docs.get(progressPath).score).toBe(0.94);
      mocks.docs.set(attemptPath, { ...attempt, metadata: { ...attempt.metadata, contentRevision: 'old-revision' } });
      const stale = await post('complete', { attemptId });
      expect(stale.statusCode).toBe(409);
      expect(stale.json.error).toBe('lesson_content_updated');
      // Completion consumes server-owned settled grades. Voice validation has
      // its own integration cases above; this fixture isolates revision merging.
      const answers = Object.fromEntries(attempt.items.map((item) => [item.id, {
        correct: true, masteryEligible: true,
        attempts: [{ requestId: `verified-${item.id}`, score: 1, correctness: true, gradedBy: item.responseType === 'speak' ? 'verified_voice_rubric' : 'answer_key', ...(item.responseType === 'speak' ? { evidence: { type: 'voice_session', id: 'verified-voice', authority: 'voice_session', pronunciation: { id: 'verified-pronunciation', authority: 'pronunciation_api', score: 1 } } } : {}) }],
      }]));
      mocks.docs.set(attemptPath, { ...attempt, answers });
      const completed = await post('complete', { attemptId });
      expect(completed.statusCode, JSON.stringify(completed.json)).toBe(200);
      expect(mocks.docs.get(progressPath)).toMatchObject({ status: 'completed', completedContentRevision: A0_CONTENT_REVISION, reviewInProgress: false, priorAchievement: { score: 0.94, completedAt: 'old-date' } });
      const replay = await post('start');
      expect(replay.json.replay).toBe(true);
    });
  });
});
