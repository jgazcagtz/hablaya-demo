import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Writable } from 'node:stream';
import { invoke, makeReq } from './helpers/http.js';
import { missionManifest } from '../lib/mission-catalog.js';
import { issueMissionAudioReceipt } from '../lib/mission-audio-receipts.js';

const mocks = vi.hoisted(() => ({
  docs: new Map(),
  writes: [],
  summaryEvents: new Map(),
  progressEvents: new Map(),
  requireUser: vi.fn(),
  recordActivitySummary: vi.fn(),
  awardProgressEvent: vi.fn(),
  resolveTzOffset: vi.fn(async () => 0),
  recordOpsEvent: vi.fn(async () => {}),
  streamTTS: vi.fn(),
  consume: vi.fn(async () => ({ allowed: true })),
  failNextTransaction: false,
}));

function snapshot(path) {
  return mocks.docs.has(path)
    ? { exists: true, data: () => mocks.docs.get(path) }
    : { exists: false, data: () => ({}) };
}

function setDocument(path, value, options = {}) {
  mocks.writes.push({ path, value, options });
  mocks.docs.set(path, options.merge
    ? { ...(mocks.docs.get(path) || {}), ...value }
    : value);
}

function docRef(path) {
  return {
    path,
    get: vi.fn(async () => snapshot(path)),
    set: vi.fn(async (value, options) => setDocument(path, value, options)),
  };
}

vi.mock('firebase-admin/firestore', () => ({
  FieldValue: { serverTimestamp: () => 'server-time' },
}));

vi.mock('../lib/firebase-admin.js', () => ({
  db: vi.fn(() => ({
    doc: vi.fn((path) => docRef(path)),
    runTransaction: vi.fn(async (callback) => {
      if (mocks.failNextTransaction) {
        mocks.failNextTransaction = false;
        throw new Error('transaction_failed');
      }
      const pending = [];
      const result = await callback({
        get: vi.fn(async (ref) => snapshot(ref.path)),
        create: vi.fn((ref, value) => {
          if (mocks.docs.has(ref.path) || pending.some((entry) => entry.path === ref.path)) {
            throw Object.assign(new Error('already_exists'), { code: 6 });
          }
          pending.push({ path: ref.path, value, options: { merge: false } });
        }),
        set: vi.fn((ref, value, options = {}) => pending.push({ path: ref.path, value, options })),
      });
      for (const entry of pending) setDocument(entry.path, entry.value, entry.options);
      return result;
    }),
  })),
}));

vi.mock('../lib/auth-node.js', () => ({
  requireUser: mocks.requireUser,
  corsHeaders: vi.fn(() => ({ 'Access-Control-Allow-Origin': 'https://hablaya.cloud' })),
  jsonResponse: vi.fn((res, status, body, headers = {}) => {
    res.statusCode = status;
    for (const [key, value] of Object.entries(headers)) res.setHeader(key, value);
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.end(JSON.stringify(body));
  }),
  handleError: vi.fn((error, _req, res) => {
    res.statusCode = error?.status || 500;
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.end(JSON.stringify({ error: error?.message || 'internal_error' }));
  }),
}));

vi.mock('../lib/languageTracks.js', () => ({
  ensureLanguageTrack: vi.fn(async (_uid, input = {}) => ({
    targetLanguage: input.targetLanguage || 'en',
    nativeLanguage: 'es',
    level: 'A2',
    profile: { displayName: 'Mission Learner' },
  })),
  trackSubdocPath: (uid, language, collection, id) =>
    `users/${uid}/languageTracks/${language}/${collection}/${id}`,
}));

vi.mock('../lib/progress-events.js', () => ({
  awardProgressEvent: mocks.awardProgressEvent,
  resolveTzOffset: mocks.resolveTzOffset,
}));

vi.mock('../lib/activity-summary.js', () => ({
  activitySummaryRef: (uid, language) =>
    docRef(`users/${uid}/languageTracks/${language}/activitySummary/current`),
  recordActivitySummary: mocks.recordActivitySummary,
}));

vi.mock('../lib/ops-telemetry.js', () => ({
  recordOpsEvent: mocks.recordOpsEvent,
}));

vi.mock('../lib/elevenlabs.js', () => ({
  streamTTS: mocks.streamTTS,
  MissingVoiceIdError: class MissingVoiceIdError extends Error {},
}));

vi.mock('../lib/ratelimit.js', () => ({
  consume: mocks.consume,
  RateLimitError: class RateLimitError extends Error {},
  TTS_CHARS_DAILY_LIMIT: 100000,
}));

const missionsModule = await import('../api/missions.js');
const missionsHandler = missionsModule.default;
const missionsTest = missionsModule.__missionsTest;
const missionAudioHandler = (await import('../api/mission-audio.js')).default;

const ATTEMPT_PREFIX = 'users/user-1/languageTracks/en/activityAttempts/';
const SUMMARY_PATH = 'users/user-1/languageTracks/en/activitySummary/current';
const TEST_RECEIPT_SECRET = 'mission-audio-test-secret-that-is-at-least-32-characters';

beforeEach(() => {
  vi.stubEnv('MISSION_AUDIO_RECEIPT_SECRET', TEST_RECEIPT_SECRET);
  vi.clearAllMocks();
  mocks.docs.clear();
  mocks.writes = [];
  mocks.summaryEvents.clear();
  mocks.progressEvents.clear();
  mocks.failNextTransaction = false;
  mocks.requireUser.mockImplementation(async (req) => {
    if (req.headers?.authorization !== 'Bearer test') {
      throw Object.assign(new Error('unauthorized'), { status: 401 });
    }
    return { uid: 'user-1', email: 'private@example.com' };
  });
  mocks.recordActivitySummary.mockImplementation(async (input) => {
    const replay = mocks.summaryEvents.has(input.eventId);
    if (!replay) mocks.summaryEvents.set(input.eventId, input);
    return { ok: true, replay };
  });
  mocks.awardProgressEvent.mockImplementation(async ({ eventId }) => {
    if (mocks.progressEvents.has(eventId)) {
      return { replay: true, xpDelta: 0, awardedBadges: [], summary: { xp: 20 } };
    }
    mocks.progressEvents.set(eventId, 20);
    return { replay: false, xpDelta: 20, awardedBadges: [], summary: { xp: 20 } };
  });
  mocks.streamTTS.mockResolvedValue({
    body: new ReadableStream({
      start(controller) {
        controller.enqueue(new TextEncoder().encode('mission-audio'));
        controller.close();
      },
    }),
  });
});

afterEach(() => {
  vi.unstubAllEnvs();
});

function request(action, body = {}, { auth = true } = {}) {
  return invoke(missionsHandler, {
    method: 'POST',
    url: `/api/missions?action=${action}`,
    headers: {
      origin: 'https://hablaya.cloud',
      ...(auth ? { authorization: 'Bearer test' } : {}),
    },
    body,
  });
}

function state({ auth = true } = {}) {
  return invoke(missionsHandler, {
    method: 'GET',
    url: '/api/missions?action=state&language=en',
    headers: {
      origin: 'https://hablaya.cloud',
      ...(auth ? { authorization: 'Bearer test' } : {}),
    },
  });
}

function start(missionId = 'city-quest', requestId = 'mission-start-001') {
  return request('start_run', { missionId, requestId, language: 'en' });
}

function issueAudio(attemptId, stepId = 'listen-clue') {
  return invoke(missionAudioHandler, {
    method: 'POST',
    url: '/api/mission-audio',
    headers: { origin: 'https://hablaya.cloud', authorization: 'Bearer test' },
    body: { attemptId, stepId, language: 'en' },
  });
}

function audioReceipt(response) {
  return String(response?.headers?.['X-Mission-Audio-Receipt'] || '');
}

function missionAudioRequest(attemptId, stepId = 'listen-clue') {
  return makeReq({
    method: 'POST',
    url: '/api/mission-audio',
    headers: { origin: 'https://hablaya.cloud', authorization: 'Bearer test' },
    body: { attemptId, stepId, language: 'en' },
  });
}

function lifecycleResponse({ failWrite = false } = {}) {
  const headers = {};
  const chunks = [];
  let writeStarted = false;
  const res = new Writable({
    write(chunk, _encoding, callback) {
      writeStarted = true;
      chunks.push(Buffer.from(chunk));
      if (failWrite) {
        const error = Object.assign(new Error('client_aborted'), { code: 'ECONNRESET' });
        callback(error);
        return;
      }
      callback();
    },
  });
  res.statusCode = 200;
  res.setHeader = (key, value) => { headers[key] = value; };
  res.getHeader = (key) => headers[key];
  Object.defineProperty(res, 'headersSent', { get: () => writeStarted });
  Object.defineProperty(res, 'testHeaders', { get: () => headers });
  Object.defineProperty(res, 'testBody', {
    get: () => Buffer.concat(chunks).toString('utf8'),
  });
  return res;
}

async function submit(attemptId, stepId, response, requestId, action = 'submit_step') {
  return request(action, { attemptId, stepId, response, requestId, language: 'en' });
}

async function startListenMission(prefix) {
  const manifest = missionManifest('city-quest', 'en');
  const started = await start('city-quest', `${prefix}-start-001`);
  const attemptId = started.json.run.attemptId;
  await submit(attemptId, 'inspect-clue', '', `${prefix}-inspect-001`, 'advance_step');
  await submit(attemptId, 'choose-reply', manifest.steps.find((step) => step.id === 'choose-reply').answer, `${prefix}-choose-001`);
  await submit(attemptId, 'order-reply', manifest.steps.find((step) => step.id === 'order-reply').answer, `${prefix}-order-001`);
  await submit(attemptId, 'choose-route', 'listen', `${prefix}-branch-001`);
  return attemptId;
}

async function finishCityMission({ repairChoose = false } = {}) {
  const manifest = missionManifest('city-quest', 'en');
  const started = await start('city-quest', repairChoose ? 'mission-finish-repair-001' : 'mission-finish-001');
  const attemptId = started.json.run.attemptId;
  await submit(attemptId, 'inspect-clue', '', 'mission-inspect-001', 'advance_step');
  if (repairChoose) {
    await submit(attemptId, 'choose-reply', 'wrong response', 'mission-choose-wrong-001');
  }
  await submit(
    attemptId,
    'choose-reply',
    manifest.steps.find((step) => step.id === 'choose-reply').answer,
    'mission-choose-correct-001',
  );
  await submit(
    attemptId,
    'order-reply',
    manifest.steps.find((step) => step.id === 'order-reply').answer,
    'mission-order-001',
  );
  await submit(attemptId, 'choose-route', 'listen', 'mission-branch-001');
  const issuedAudio = await issueAudio(attemptId);
  expect(issuedAudio).toMatchObject({ statusCode: 200, body: 'mission-audio' });
  expect(audioReceipt(issuedAudio)).toMatch(/^[^.]+\.[^.]+$/);
  await request('record_evidence', {
    attemptId,
    stepId: 'listen-clue',
    requestId: 'mission-audio-001',
    kind: 'audio_played',
    durationMs: 2_000,
    audioReceipt: audioReceipt(issuedAudio),
    language: 'en',
  });
  await submit(attemptId, 'listen-clue', '', 'mission-listen-001', 'advance_step');
  const closed = await submit(
    attemptId,
    'type-recall',
    manifest.steps.find((step) => step.id === 'type-recall').answer,
    'mission-recall-001',
  );
  return { attemptId, manifest, closed };
}

describe('/api/missions', () => {
  it('requires authentication and returns a public-only mission state catalog', async () => {
    const unauthorized = await state({ auth: false });
    const authenticated = await state();

    expect(unauthorized).toMatchObject({ statusCode: 401, json: { error: 'unauthorized' } });
    expect(authenticated).toMatchObject({
      statusCode: 200,
      json: {
        ok: true,
        schema: 'MissionStateV1',
        language: 'en',
        catalog: expect.arrayContaining([
          expect.objectContaining({ schema: 'MissionManifestPublicV1', id: 'city-quest' }),
        ]),
        activeRun: null,
        resumeWindowDays: 7,
      },
    });
    expect(JSON.stringify(authenticated.json)).not.toMatch(/"answer"|"acceptedAnswers"|"steps"|private@example\.com/i);
  });

  it('starts deterministically, replays idempotently, and never exposes the private answer key', async () => {
    const first = await start('city-quest', 'mission-start-stable-001');
    const replay = await start('city-quest', 'mission-start-stable-001');
    const conflict = await start('inbox-investigator', 'mission-start-stable-001');
    const secondActive = await start('inbox-investigator', 'mission-start-other-001');

    expect(first).toMatchObject({ statusCode: 201, json: { ok: true, replay: false } });
    expect(replay).toMatchObject({ statusCode: 200, json: { ok: true, replay: true } });
    expect(first.json.run.attemptId).toBe(replay.json.run.attemptId);
    expect(conflict).toMatchObject({ statusCode: 409, json: { error: 'mission_request_conflict' } });
    expect(secondActive).toMatchObject({ statusCode: 409, json: { error: 'mission_active_run_exists' } });
    expect(JSON.stringify(first.json)).not.toMatch(/"answer"|"acceptedAnswers"|"explanationKey"|"items"/i);

    const attemptDocs = [...mocks.docs.entries()].filter(([path]) => path.startsWith(ATTEMPT_PREFIX));
    expect(attemptDocs).toHaveLength(1);
    expect(attemptDocs[0][1]).toMatchObject({
      type: 'scenario_mission',
      sourceId: 'city-quest',
      status: 'open',
      metadata: expect.objectContaining({ manifestVersion: expect.any(Number) }),
    });
    expect(attemptDocs[0][1]).not.toHaveProperty('items');
    expect(mocks.docs.get(SUMMARY_PATH).activeMission).toMatchObject({
      attemptId: first.json.run.attemptId,
      missionId: 'city-quest',
      status: 'active',
    });
    expect(mocks.summaryEvents.size).toBe(1);
  });

  it('persists a wrong answer, replays its request, then repairs and advances exactly once', async () => {
    const manifest = missionManifest('city-quest', 'en');
    const started = await start('city-quest', 'mission-repair-start-001');
    const attemptId = started.json.run.attemptId;
    await submit(attemptId, 'inspect-clue', '', 'mission-repair-inspect-001', 'advance_step');
    const wrongBody = {
      attemptId,
      stepId: 'choose-reply',
      response: 'not the answer',
      requestId: 'mission-repair-wrong-001',
      language: 'en',
    };
    const wrong = await request('submit_step', wrongBody);
    const wrongReplay = await request('submit_step', wrongBody);
    const conflictingReplay = await request('submit_step', {
      ...wrongBody,
      response: manifest.steps.find((step) => step.id === 'choose-reply').answer,
    });
    const actionConflict = await request('advance_step', wrongBody);
    const repaired = await submit(
      attemptId,
      'choose-reply',
      manifest.steps.find((step) => step.id === 'choose-reply').answer,
      'mission-repair-correct-001',
    );

    expect(wrong).toMatchObject({
      statusCode: 200,
      json: {
        replay: false,
        feedback: { correct: false, correctAnswer: expect.any(String) },
        run: { currentStep: { id: 'choose-reply' }, repairCount: 1, firstTryCorrect: false },
      },
    });
    expect(wrongReplay).toMatchObject({ statusCode: 200, json: { replay: true } });
    expect(conflictingReplay).toMatchObject({ statusCode: 409, json: { error: 'mission_request_conflict' } });
    expect(actionConflict).toMatchObject({ statusCode: 409, json: { error: 'mission_request_conflict' } });
    expect(repaired).toMatchObject({
      statusCode: 200,
      json: {
        replay: false,
        feedback: { correct: true, repaired: true },
        run: { currentStep: { id: 'order-reply' }, repairCount: 1, firstTryCorrect: false },
      },
    });
    const stored = mocks.docs.get(`${ATTEMPT_PREFIX}${attemptId}`);
    expect(stored.metadata.stepAttempts['choose-reply']).toMatchObject({
      attempts: 2,
      correct: true,
      firstTryCorrect: false,
    });
    expect(stored.responseHistory.filter((entry) => entry.stepId === 'choose-reply')).toHaveLength(2);
    expect(JSON.stringify(stored.responseHistory)).not.toContain('not the answer');
  });

  it('saves and resumes the active run while rejecting incomplete completion', async () => {
    const started = await start('city-quest', 'mission-save-start-001');
    const attemptId = started.json.run.attemptId;
    await submit(attemptId, 'inspect-clue', '', 'mission-save-inspect-001', 'advance_step');
    const saved = await request('save_exit', {
      attemptId,
      requestId: 'mission-save-exit-001',
      language: 'en',
    });
    const saveWriteCount = mocks.writes.filter((entry) => entry.path === `${ATTEMPT_PREFIX}${attemptId}`).length;
    const savedReplay = await request('save_exit', {
      attemptId,
      requestId: 'mission-save-exit-001',
      language: 'en',
    });
    const secondSave = await request('save_exit', {
      attemptId,
      requestId: 'mission-save-exit-002',
      language: 'en',
    });
    const savedAtAfterSecondRequest = mocks.docs.get(`${ATTEMPT_PREFIX}${attemptId}`).metadata.savedAtMs;
    const writesAfterSecondRequest = mocks.writes.filter((entry) => entry.path === `${ATTEMPT_PREFIX}${attemptId}`).length;
    const oldRequestReplay = await request('save_exit', {
      attemptId,
      requestId: 'mission-save-exit-001',
      language: 'en',
    });
    const resumed = await state();
    const incomplete = await request('complete_run', { attemptId, language: 'en' });

    expect(saved).toMatchObject({
      statusCode: 200,
      json: { replay: false, saved: true, run: { status: 'saved', currentStep: { id: 'choose-reply' } } },
    });
    expect(savedReplay).toMatchObject({ statusCode: 200, json: { replay: true, saved: true } });
    expect(secondSave).toMatchObject({ statusCode: 200, json: { replay: false, saved: true } });
    expect(oldRequestReplay).toMatchObject({ statusCode: 200, json: { replay: true, saved: true } });
    expect(saveWriteCount).toBeGreaterThan(0);
    expect(mocks.writes.filter((entry) => entry.path === `${ATTEMPT_PREFIX}${attemptId}`))
      .toHaveLength(writesAfterSecondRequest);
    expect(mocks.docs.get(`${ATTEMPT_PREFIX}${attemptId}`).metadata.savedAtMs)
      .toBe(savedAtAfterSecondRequest);
    expect(resumed).toMatchObject({
      statusCode: 200,
      json: { activeRun: { status: 'saved', currentStep: { id: 'choose-reply' } } },
    });
    expect(incomplete).toMatchObject({ statusCode: 409, json: { error: 'mission_not_complete' } });
    expect(mocks.awardProgressEvent).not.toHaveBeenCalled();
    expect(mocks.docs.get(`${ATTEMPT_PREFIX}${attemptId}`).status).toBe('open');
  });

  it('never evicts replay IDs and fails closed before mutating when the durable ledger is full', async () => {
    const started = await start('city-quest', 'mission-ledger-start-001');
    const attemptId = started.json.run.attemptId;
    const path = `${ATTEMPT_PREFIX}${attemptId}`;
    const replayRequestId = 'mission-ledger-save-replay-001';
    const replayDigest = missionsTest.missionRequestPayloadDigest('save_exit', {
      attemptId,
      language: 'en',
    });
    const attempt = mocks.docs.get(path);
    const requestLedger = Array.from({ length: 96 }, (_, index) => ({
      requestIdHash: missionsTest.missionRequestIdHash(index === 0 ? replayRequestId : `ledger-${index}`),
      action: index === 0 ? 'save_exit' : 'submit_step',
      payloadDigest: index === 0 ? replayDigest : `digest-${index}`,
      recordedAtMs: index,
    }));
    mocks.docs.set(path, {
      ...attempt,
      metadata: { ...attempt.metadata, requestLedger },
    });
    const before = JSON.stringify(mocks.docs.get(path));

    const exactReplay = await request('save_exit', {
      attemptId,
      requestId: replayRequestId,
      language: 'en',
    });
    const rejectedNewRequest = await request('save_exit', {
      attemptId,
      requestId: 'mission-ledger-save-new-001',
      language: 'en',
    });

    expect(exactReplay).toMatchObject({ statusCode: 200, json: { replay: true, saved: true } });
    expect(rejectedNewRequest).toMatchObject({
      statusCode: 429,
      json: { error: 'mission_request_limit_reached' },
    });
    expect(JSON.stringify(mocks.docs.get(path))).toBe(before);
    expect(mocks.docs.get(path).metadata.requestLedger).toHaveLength(96);
  });

  it('requires server-scored pronunciation evidence and ignores client-claimed duration', async () => {
    const manifest = missionManifest('city-quest', 'en');
    const started = await start('city-quest', 'mission-speak-start-001');
    const attemptId = started.json.run.attemptId;
    await submit(attemptId, 'inspect-clue', '', 'mission-speak-inspect-001', 'advance_step');
    await submit(attemptId, 'choose-reply', manifest.steps.find((step) => step.id === 'choose-reply').answer, 'mission-speak-choose-001');
    await submit(attemptId, 'order-reply', manifest.steps.find((step) => step.id === 'order-reply').answer, 'mission-speak-order-001');
    await submit(attemptId, 'choose-route', 'speak', 'mission-speak-branch-001');

    const forgedDuration = await request('record_evidence', {
      attemptId,
      stepId: 'speak-reply',
      requestId: 'mission-speak-short-001',
      kind: 'recording_completed',
      durationMs: 90000,
      language: 'en',
    });
    const path = `${ATTEMPT_PREFIX}${attemptId}`;
    const attempt = mocks.docs.get(path);
    mocks.docs.set(path, {
      ...attempt,
      evidence: {
        ...(attempt.evidence || {}),
        pronunciationRequests: {
          'mission-pronunciation-001': {
            stepId: 'speak-reply',
            authority: 'pronunciation_api',
            serverScored: true,
            speechDetected: true,
            score: 0.1,
            durationMs: 840,
            audioDigest: 'a'.repeat(64),
            transcriptDigest: 'b'.repeat(64),
          },
        },
      },
    });
    const unrelatedSpeech = await request('record_evidence', {
      attemptId,
      stepId: 'speak-reply',
      requestId: 'mission-speak-unrelated-001',
      kind: 'recording_completed',
      pronunciationEvidenceId: 'mission-pronunciation-001',
      language: 'en',
    });
    mocks.docs.get(path).evidence.pronunciationRequests['mission-pronunciation-001'].score = 0.78;
    const accepted = await request('record_evidence', {
      attemptId,
      stepId: 'speak-reply',
      requestId: 'mission-speak-valid-001',
      kind: 'recording_completed',
      durationMs: 90000,
      pronunciationEvidenceId: 'mission-pronunciation-001',
      language: 'en',
    });

    expect(forgedDuration).toMatchObject({ statusCode: 409, json: { error: 'mission_speaking_evidence_required' } });
    expect(unrelatedSpeech).toMatchObject({ statusCode: 409, json: { error: 'mission_speaking_evidence_required' } });
    expect(accepted).toMatchObject({ statusCode: 200, json: { saved: true } });
    expect(mocks.docs.get(path).evidence['speak-reply']).toMatchObject({
      durationMs: 840,
      pronunciationEvidenceId: 'mission-pronunciation-001',
      authority: 'pronunciation_api',
      serverScored: true,
      score: 0.78,
    });
  });

  it('requires a signed, issued, attempt-bound receipt before accepting playback completion', async () => {
    const manifest = missionManifest('city-quest', 'en');
    const started = await start('city-quest', 'mission-audio-start-001');
    const attemptId = started.json.run.attemptId;
    await submit(attemptId, 'inspect-clue', '', 'mission-audio-inspect-001', 'advance_step');
    await submit(attemptId, 'choose-reply', manifest.steps.find((step) => step.id === 'choose-reply').answer, 'mission-audio-choose-001');
    await submit(attemptId, 'order-reply', manifest.steps.find((step) => step.id === 'order-reply').answer, 'mission-audio-order-001');
    const listenRun = await submit(attemptId, 'choose-route', 'listen', 'mission-audio-branch-001');
    const completionBody = {
      attemptId,
      stepId: 'listen-clue',
      requestId: 'mission-audio-complete-001',
      kind: 'audio_played',
      language: 'en',
    };

    const missingReceipt = await request('record_evidence', completionBody);
    const unissuedReceipt = issueMissionAudioReceipt({
      uid: 'user-1',
      language: 'en',
      attemptId,
      stepId: 'listen-clue',
    }, { secret: TEST_RECEIPT_SECRET }).receipt;
    const signedButUnissued = await request('record_evidence', {
      ...completionBody,
      requestId: 'mission-audio-unissued-001',
      audioReceipt: unissuedReceipt,
    });
    const issued = await issueAudio(attemptId);
    const receipt = audioReceipt(issued);
    const tamperedReceipt = `${receipt.slice(0, -1)}${receipt.endsWith('a') ? 'b' : 'a'}`;
    const tampered = await request('record_evidence', {
      ...completionBody,
      audioReceipt: tamperedReceipt,
      requestId: 'mission-audio-tampered-001',
    });
    const completed = await request('record_evidence', { ...completionBody, audioReceipt: receipt });
    const replay = await request('record_evidence', { ...completionBody, audioReceipt: receipt });
    const reusedReceipt = await request('record_evidence', {
      ...completionBody,
      requestId: 'mission-audio-complete-002',
      audioReceipt: receipt,
    });
    const changedReceiptConflict = await request('record_evidence', {
      ...completionBody,
      audioReceipt: tamperedReceipt,
    });

    expect(missingReceipt).toMatchObject({ statusCode: 409, json: { error: 'mission_audio_receipt_required' } });
    expect(signedButUnissued).toMatchObject({ statusCode: 409, json: { error: 'mission_audio_stream_required' } });
    expect(listenRun.json.run.currentStep).toMatchObject({ type: 'listen', audioAvailable: true });
    expect(JSON.stringify(listenRun.json.run.currentStep)).not.toMatch(/"answer"|"acceptedAnswers"|"audioText"/i);
    expect(issued).toMatchObject({ statusCode: 200, body: 'mission-audio' });
    expect(receipt).toMatch(/^[^.]+\.[^.]+$/);
    expect(tampered).toMatchObject({ statusCode: 409, json: { error: 'mission_audio_receipt_invalid' } });
    expect(completed).toMatchObject({ statusCode: 200, json: { replay: false, saved: true } });
    expect(replay).toMatchObject({ statusCode: 200, json: { replay: true, saved: true } });
    expect(reusedReceipt).toMatchObject({ statusCode: 409, json: { error: 'mission_audio_receipt_reused' } });
    expect(changedReceiptConflict).toMatchObject({ statusCode: 409, json: { error: 'mission_request_conflict' } });
    const evidence = mocks.docs.get(`${ATTEMPT_PREFIX}${attemptId}`).evidence;
    expect(evidence.audioIssuedItems['listen-clue']).toMatchObject({
      receiptDigest: expect.stringMatching(/^[a-f0-9]{64}$/),
      receipts: [expect.objectContaining({ receiptDigest: expect.stringMatching(/^[a-f0-9]{64}$/) })],
    });
    expect(evidence['listen-clue']).toMatchObject({
      audioReceiptDigest: expect.stringMatching(/^[a-f0-9]{64}$/),
    });
    expect(JSON.stringify(evidence)).not.toContain(receipt);
  });

  it('activates an issued receipt only after the downstream response finishes', async () => {
    const attemptId = await startListenMission('mission-audio-finish');
    let closeAudio;
    mocks.streamTTS.mockResolvedValueOnce({
      body: new ReadableStream({
        start(controller) {
          controller.enqueue(new TextEncoder().encode('mission-audio-partial'));
          closeAudio = () => controller.close();
        },
      }),
    });
    const res = lifecycleResponse();
    const running = missionAudioHandler(missionAudioRequest(attemptId), res);
    const path = `${ATTEMPT_PREFIX}${attemptId}`;

    await vi.waitFor(() => {
      expect(res.getHeader('X-Mission-Audio-Receipt')).toMatch(/^[^.]+\.[^.]+$/);
      expect(res.testBody).toContain('mission-audio-partial');
      expect(mocks.docs.get(path).evidence.audioIssuedItems['listen-clue']).toBeTruthy();
    });
    expect(res.writableFinished).toBe(false);
    expect(mocks.docs.get(path).evidence.audioDeliveredItems).toBeUndefined();

    const beforeFinish = await request('record_evidence', {
      attemptId,
      stepId: 'listen-clue',
      requestId: 'mission-audio-before-finish-001',
      kind: 'audio_played',
      audioReceipt: res.getHeader('X-Mission-Audio-Receipt'),
      language: 'en',
    });
    expect(beforeFinish).toMatchObject({ statusCode: 409, json: { error: 'mission_audio_stream_required' } });

    closeAudio();
    await running;
    expect(res.writableFinished).toBe(true);
    expect(mocks.docs.get(path).evidence.audioDeliveredItems['listen-clue']).toMatchObject({
      status: 'delivered',
      deliveredAtMs: expect.any(Number),
      receipts: [expect.objectContaining({ status: 'delivered' })],
    });

    const afterFinish = await request('record_evidence', {
      attemptId,
      stepId: 'listen-clue',
      requestId: 'mission-audio-after-finish-001',
      kind: 'audio_played',
      audioReceipt: res.getHeader('X-Mission-Audio-Receipt'),
      language: 'en',
    });
    expect(afterFinish).toMatchObject({ statusCode: 200, json: { saved: true } });
    expect(mocks.docs.get(path).evidence['listen-clue']).toMatchObject({
      audioDeliveryAuthority: 'mission_audio_delivery',
      serverVerifiedDelivery: true,
      audioDeliveredAtMs: expect.any(Number),
    });
  });

  it('never activates a receipt when the client aborts after a partial write', async () => {
    const attemptId = await startListenMission('mission-audio-abort');
    mocks.streamTTS.mockResolvedValueOnce({
      body: new ReadableStream({
        start(controller) {
          controller.enqueue(new TextEncoder().encode('mission-audio-partial'));
          controller.enqueue(new TextEncoder().encode('-remaining'));
          controller.close();
        },
      }),
    });
    const res = lifecycleResponse({ failWrite: true });
    await missionAudioHandler(missionAudioRequest(attemptId), res);
    const path = `${ATTEMPT_PREFIX}${attemptId}`;
    const receipt = res.getHeader('X-Mission-Audio-Receipt');

    expect(receipt).toMatch(/^[^.]+\.[^.]+$/);
    expect(res.writableFinished).toBe(false);
    expect(mocks.docs.get(path).evidence.audioIssuedItems['listen-clue']).toBeTruthy();
    expect(mocks.docs.get(path).evidence.audioDeliveredItems).toBeUndefined();
    const rejected = await request('record_evidence', {
      attemptId,
      stepId: 'listen-clue',
      requestId: 'mission-audio-abort-evidence-001',
      kind: 'audio_played',
      audioReceipt: receipt,
      language: 'en',
    });
    expect(rejected).toMatchObject({ statusCode: 409, json: { error: 'mission_audio_stream_required' } });
  });

  it('never activates a receipt when the upstream audio stream errors', async () => {
    const attemptId = await startListenMission('mission-audio-error');
    mocks.streamTTS.mockResolvedValueOnce({
      body: new ReadableStream({
        start(controller) {
          controller.enqueue(new TextEncoder().encode('mission-audio-partial'));
          controller.error(new Error('upstream_stream_failed'));
        },
      }),
    });
    const res = lifecycleResponse();
    await missionAudioHandler(missionAudioRequest(attemptId), res);
    const path = `${ATTEMPT_PREFIX}${attemptId}`;

    expect(res.getHeader('X-Mission-Audio-Receipt')).toMatch(/^[^.]+\.[^.]+$/);
    expect(res.writableFinished).toBe(false);
    expect(mocks.docs.get(path).evidence.audioIssuedItems['listen-clue']).toBeTruthy();
    expect(mocks.docs.get(path).evidence.audioDeliveredItems).toBeUndefined();
  });

  it('keeps a finished response receipt inactive when delivery persistence fails', async () => {
    const attemptId = await startListenMission('mission-audio-delivery-persist');
    let closeAudio;
    mocks.streamTTS.mockResolvedValueOnce({
      body: new ReadableStream({
        start(controller) {
          controller.enqueue(new TextEncoder().encode('mission-audio-complete'));
          closeAudio = () => controller.close();
        },
      }),
    });
    const res = lifecycleResponse();
    const running = missionAudioHandler(missionAudioRequest(attemptId), res);
    const path = `${ATTEMPT_PREFIX}${attemptId}`;
    await vi.waitFor(() => {
      expect(mocks.docs.get(path).evidence.audioIssuedItems['listen-clue']).toBeTruthy();
      expect(res.testBody).toContain('mission-audio-complete');
    });
    mocks.failNextTransaction = true;
    closeAudio();
    await running;

    const receipt = res.getHeader('X-Mission-Audio-Receipt');
    expect(res.writableFinished).toBe(true);
    expect(mocks.docs.get(path).evidence.audioDeliveredItems).toBeUndefined();
    const rejected = await request('record_evidence', {
      attemptId,
      stepId: 'listen-clue',
      requestId: 'mission-audio-delivery-persist-evidence-001',
      kind: 'audio_played',
      audioReceipt: receipt,
      language: 'en',
    });
    expect(rejected).toMatchObject({ statusCode: 409, json: { error: 'mission_audio_stream_required' } });
  });

  it('does not expose an audio receipt when durable issuance persistence fails', async () => {
    const manifest = missionManifest('city-quest', 'en');
    const started = await start('city-quest', 'mission-audio-persist-start-001');
    const attemptId = started.json.run.attemptId;
    await submit(attemptId, 'inspect-clue', '', 'mission-audio-persist-inspect-001', 'advance_step');
    await submit(attemptId, 'choose-reply', manifest.steps.find((step) => step.id === 'choose-reply').answer, 'mission-audio-persist-choose-001');
    await submit(attemptId, 'order-reply', manifest.steps.find((step) => step.id === 'order-reply').answer, 'mission-audio-persist-order-001');
    await submit(attemptId, 'choose-route', 'listen', 'mission-audio-persist-branch-001');

    mocks.failNextTransaction = true;
    const failed = await issueAudio(attemptId);

    expect(failed).toMatchObject({ statusCode: 500, json: { error: 'transaction_failed' } });
    expect(audioReceipt(failed)).toBe('');
    expect(failed.body).not.toContain('mission-audio');
  });

  it('rate-limits mission completions with a daily quota before mutation work', async () => {
    // The quota consumes before the handler validates the attempt, so even a
    // request that later fails validation has already been counted.
    await request('complete_run', { attemptId: 'quota-missing-attempt', language: 'en' });
    expect(mocks.consume).toHaveBeenCalledWith({
      uid: 'user-1',
      bucket: 'missions_complete_run_daily',
      limit: 40,
      units: 1,
    });
  });

  it('completes a repaired mission once and dedupes replay XP and summary events', async () => {
    const { attemptId, closed } = await finishCityMission({ repairChoose: true });
    expect(closed).toMatchObject({
      statusCode: 200,
      json: { run: { status: 'ready_to_complete', currentStep: null, progress: { percent: 100 } } },
    });
    const first = await request('complete_run', { attemptId, language: 'en', tzOffsetMinutes: 360 });
    const replay = await request('complete_run', { attemptId, language: 'en', tzOffsetMinutes: 360 });

    expect(first).toMatchObject({
      statusCode: 200,
      json: {
        replay: false,
        result: { score: 100, accuracy: 100, firstTryAccuracy: 67, gradedSteps: 3, repairs: 1 },
        progressSummary: { xp: 20 },
      },
    });
    expect(replay).toMatchObject({
      statusCode: 200,
      json: { replay: true, result: first.json.result, progressSummary: { xp: 20 } },
    });
    expect(mocks.awardProgressEvent).toHaveBeenCalledTimes(2);
    expect(mocks.awardProgressEvent.mock.calls.map(([call]) => call.eventId))
      .toEqual([`mission:en:${attemptId}`, `mission:en:${attemptId}`]);
    expect(mocks.progressEvents).toEqual(new Map([[`mission:en:${attemptId}`, 20]]));
    expect(mocks.docs.get(`${ATTEMPT_PREFIX}${attemptId}`)).toMatchObject({
      status: 'submitted',
      result: first.json.result,
    });
    expect(mocks.docs.get(SUMMARY_PATH).activeMission).toBeNull();
    const completeSummaryCalls = mocks.recordActivitySummary.mock.calls
      .map(([input]) => input)
      .filter((input) => input.eventId === `mission:complete:${attemptId}`);
    expect(completeSummaryCalls).toHaveLength(2);
    expect(completeSummaryCalls[0]).toMatchObject({
      weakItems: [missionManifest('city-quest', 'en').steps.find((step) => step.id === 'choose-reply').answer],
      status: 'completed',
    });
    expect(completeSummaryCalls[0].weakItems[0]).not.toContain('city-quest:');
    expect(mocks.summaryEvents.has(`mission:complete:${attemptId}`)).toBe(true);
  });
});
