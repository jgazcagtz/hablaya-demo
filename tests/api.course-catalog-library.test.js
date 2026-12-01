import { beforeEach, describe, expect, it, vi } from 'vitest';

import { invoke } from './helpers/http.js';
import { getCoursePackV3 } from '../lib/course-v3.js';

const mocks = vi.hoisted(() => ({
  docs: new Map(),
  sets: [],
}));

function writeDoc(path, data, opts = {}) {
  mocks.sets.push({ path, data, opts });
  const current = mocks.docs.get(path) || {};
  mocks.docs.set(path, opts?.merge ? { ...current, ...data } : data);
}

function docRef(path) {
  return {
    path,
    get: vi.fn(async () => (
      mocks.docs.has(path)
        ? { exists: true, data: () => mocks.docs.get(path) }
        : { exists: false, data: () => ({}) }
    )),
    set: vi.fn(async (data, opts) => writeDoc(path, data, opts)),
  };
}

function collectionRef(path) {
  return {
    get: vi.fn(async () => {
      const prefix = `${path}/`;
      const docs = [...mocks.docs.entries()]
        .filter(([key]) => key.startsWith(prefix) && !key.slice(prefix.length).includes('/'))
        .map(([key, value]) => ({
          id: key.slice(prefix.length),
          data: () => value,
        }));
      return { docs };
    }),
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
  handleError: vi.fn((error, _req, res) => {
    res.statusCode = error?.status || 500;
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.end(JSON.stringify({ error: error?.message || 'internal_error' }));
  }),
}));

vi.mock('../lib/firebase-admin.js', () => ({
  db: vi.fn(() => ({
    doc: vi.fn((path) => docRef(path)),
    collection: vi.fn((path) => collectionRef(path)),
  })),
}));

vi.mock('../lib/languageTracks.js', () => ({
  ensureLanguageTrack: vi.fn(async (_uid, incoming = {}) => ({
    targetLanguage: incoming.targetLanguage || 'en',
    nativeLanguage: 'es',
    level: 'A0',
    trackExists: true,
    track: { hoursPerWeek: 5, goals: [] },
    profile: { displayName: 'Learner' },
  })),
  trackSubdocPath: vi.fn((uid, language, collection, docId) =>
    `users/${uid}/languageTracks/${language}/${collection}/${docId}`),
  trackCollectionPath: vi.fn((uid, language, collection) =>
    `users/${uid}/languageTracks/${language}/${collection}`),
}));

vi.mock('../lib/learner-state.js', () => ({
  readPlanForTrack: vi.fn(async () => ({ plan: null, source: 'none' })),
}));

const courseCatalogModule = await import('../api/course-catalog.js');
const handler = courseCatalogModule.default;
const { annotatePackProgress } = courseCatalogModule.__courseCatalogLibraryTest;

beforeEach(() => {
  vi.clearAllMocks();
  mocks.docs.clear();
  mocks.sets = [];
  process.env.NODE_ENV = 'test';
  delete process.env.VERCEL_ENV;
  delete process.env.HABLAYA_COURSE_RELEASE;
  delete process.env.HABLAYA_COURSE_PUBLIC_BETA_RELEASE;
});

describe('Course Library state', () => {
  it('persists save/open state and returns saved plus recent annotations on GET', async () => {
    const sourcePack = getCoursePackV3('en', 'A0');
    const lesson = sourcePack.chapters[0].lessons[0];
    const baseBody = {
      language: 'en',
      nativeLanguage: 'es',
      level: 'A0',
      contentId: lesson.contentId || lesson.id,
      contentVersion: sourcePack.contentVersion,
    };
    const dueAnchor = Date.now() - (2 * 24 * 60 * 60 * 1000);
    const expectedDueAt = dueAnchor + (24 * 60 * 60 * 1000);
    mocks.docs.set(
      `users/user-1/languageTracks/en/curriculumProgress/${sourcePack.chapters[0].topicId}`,
      {
        topicId: sourcePack.chapters[0].topicId,
        firstCompletedAt: dueAnchor,
        spacedReviews: [],
      },
    );

    const saved = await invoke(handler, {
      method: 'POST',
      url: '/api/course-catalog?action=save',
      headers: { authorization: 'Bearer test' },
      body: baseBody,
    });
    expect(saved.statusCode).toBe(200);
    expect(saved.json).toMatchObject({
      ok: true,
      action: 'save',
      saved: true,
      lastOpenedAt: null,
      recent: false,
      dueAt: expectedDueAt,
      libraryState: {
        contentId: lesson.contentId || lesson.id,
        saved: true,
        lastOpenedAt: null,
        lastOpenedAtMs: 0,
        dueAt: expectedDueAt,
        dueAtMs: expectedDueAt,
      },
    });

    const opened = await invoke(handler, {
      method: 'POST',
      url: '/api/course-catalog?action=open',
      headers: { authorization: 'Bearer test' },
      body: baseBody,
    });
    expect(opened.statusCode).toBe(200);
    expect(opened.json.libraryState).toMatchObject({
      saved: true,
      recent: true,
      lastOpenedAt: expect.any(Number),
      lastOpenedAtMs: expect.any(Number),
      dueAt: expectedDueAt,
      dueAtMs: expectedDueAt,
    });

    const catalog = await invoke(handler, {
      method: 'GET',
      url: '/api/course-catalog?language=en&nativeLanguage=es&level=A0&include=full',
      headers: { authorization: 'Bearer test' },
    });
    expect(catalog.statusCode).toBe(200);
    const annotated = catalog.json.pack.chapters[0].lessons[0];
    expect(annotated).toMatchObject({
      saved: true,
      recent: true,
    });
    expect(catalog.json.libraryState).toMatchObject({
      recentWindowDays: 30,
      items: [expect.objectContaining({
        contentId: lesson.contentId || lesson.id,
        saved: true,
        recent: true,
        lastOpenedAt: expect.any(Number),
        lastOpenedAtMs: expect.any(Number),
        dueAt: expectedDueAt,
        dueAtMs: expectedDueAt,
      })],
    });

    const unsaved = await invoke(handler, {
      method: 'POST',
      url: '/api/course-catalog?action=unsave',
      headers: { authorization: 'Bearer test' },
      body: baseBody,
    });
    expect(unsaved.statusCode).toBe(200);
    expect(unsaved.json.libraryState).toMatchObject({
      saved: false,
      recent: true,
      lastOpenedAt: expect.any(Number),
      dueAt: expectedDueAt,
    });
  });

  it('maps topic review due-state onto every related library lesson', () => {
    const dueAt = Date.now() - 60_000;
    const pack = {
      chapters: [{
        id: 'a0-greetings',
        topicId: 'a0-greetings',
        lessons: [{ id: 'lesson-1', contentId: 'lesson-1' }],
      }],
    };
    const plan = { units: [{ lessons: [{ id: 'lesson-1' }] }] };
    const annotated = annotatePackProgress(pack, plan, {}, {
      libraryRows: [{
        id: 'lesson-1',
        contentId: 'lesson-1',
        saved: true,
        lastOpenedAtMs: Date.now(),
      }],
      courseState: { reviewDue: [{ topicId: 'a0-greetings', dueAt }] },
    });
    expect(annotated.chapters[0].lessons[0]).toMatchObject({
      saved: true,
      recent: true,
      due: true,
      dueAt,
    });
  });
});
