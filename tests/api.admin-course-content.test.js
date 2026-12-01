import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { invoke } from './helpers/http.js';

const mocks = vi.hoisted(() => ({
  requireUser: vi.fn(),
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
    res.end(JSON.stringify({
      error: error?.message || 'internal_error',
      ...(error?.detail || {}),
    }));
  }),
}));

const handler = (await import('../api/admin/course-content.js')).default;

describe('admin Course V3 review matrix', () => {
  const courseReleaseEnv = [
    'VERCEL_ENV',
    'HABLAYA_COURSE_RELEASE',
    'HABLAYA_COURSE_INTERNAL_REVIEW_RELEASE',
    'HABLAYA_COURSE_RELEASE_LANGUAGES',
    'HABLAYA_COURSE_RELEASE_OVERLAY_PAIRS',
    'HABLAYA_COURSE_RELEASE_TIER',
    'HABLAYA_COURSE_PUBLIC_BETA_RELEASE',
  ];
  const originalCourseReleaseEnv = Object.fromEntries(
    courseReleaseEnv.map((key) => [key, process.env[key]]),
  );

  beforeEach(() => {
    vi.clearAllMocks();
    process.env.HABLAYA_ADMIN_EMAILS = 'editor@example.com';
    delete process.env.HABLAYA_ADMIN_REQUIRE_CLAIM;
    for (const key of courseReleaseEnv) delete process.env[key];
  });

  afterEach(() => {
    for (const key of courseReleaseEnv) {
      if (originalCourseReleaseEnv[key] === undefined) delete process.env[key];
      else process.env[key] = originalCourseReleaseEnv[key];
    }
  });

  it('returns exact structural totals while keeping release locked and private answers hidden', async () => {
    mocks.requireUser.mockResolvedValue({
      uid: 'admin-1',
      email: 'editor@example.com',
      claims: {},
    });
    const out = await invoke(handler, {
      method: 'GET',
      url: '/api/admin/course-content',
      headers: { origin: 'https://hablaya.cloud' },
    });
    expect(out.statusCode).toBe(200);
    expect(out.json.structural.ok).toBe(true);
    expect(out.json.structural.summary).toMatchObject({
      packs: 112,
      chapters: 672,
      lessons: 4032,
      readings: 1920,
      listenings: 1920,
      localeOverlays: 240,
    });
    expect(out.json.packs).toHaveLength(112);
    expect(out.json.releasePolicy).toBe('all_16_languages_and_7_levels');
    expect(out.json.release).toMatchObject({
      mode: 'full_catalog',
      releaseTier: 'published',
    });
    expect(out.json.release.ready).toBe(false);
    expect(out.json.release.issueCount).toBeGreaterThan(250);
    expect(out.json.release.sampleIssues).toHaveLength(25);
    expect(out.json.release.issuesTruncated).toBe(true);
    expect(out.json.release.issueCounts.missing_surface).toBe(13440);
    expect(JSON.stringify(out.json)).not.toMatch(/"assessment"\s*:/);
    expect(JSON.stringify(out.json)).not.toMatch(/"answerKey"\s*:/);
  });

  it('audits the internal en/es AI-authored review release while preserving the full review matrix', async () => {
    process.env.VERCEL_ENV = 'preview';
    process.env.HABLAYA_COURSE_RELEASE = '1';
    process.env.HABLAYA_COURSE_INTERNAL_REVIEW_RELEASE = '1';
    process.env.HABLAYA_COURSE_RELEASE_LANGUAGES = 'en,es';
    process.env.HABLAYA_COURSE_RELEASE_OVERLAY_PAIRS = 'en:es,es:en';
    process.env.HABLAYA_COURSE_RELEASE_TIER = 'ai_beta';
    mocks.requireUser.mockResolvedValue({
      uid: 'admin-1',
      email: 'editor@example.com',
      claims: {},
    });

    const out = await invoke(handler, {
      method: 'GET',
      url: '/api/admin/course-content',
      headers: { origin: 'https://hablaya.cloud' },
    });

    expect(out.statusCode).toBe(200);
    expect(out.json.structural.summary.packs).toBe(112);
    expect(out.json.packs).toHaveLength(112);
    expect(out.json.releasePolicy).toBe('configured_languages_all_7_levels_and_overlays');
    expect(out.json.release).toMatchObject({
      ready: true,
      mode: 'staged_release',
      releaseTier: 'ai_beta',
      targetLanguages: ['en', 'es'],
      overlayPairs: [
        { targetLanguage: 'en', nativeLanguage: 'es' },
        { targetLanguage: 'es', nativeLanguage: 'en' },
      ],
      issueCount: 0,
      summary: {
        packs: 14,
        chapters: 84,
        lessons: 504,
        readings: 240,
        listenings: 240,
        localeOverlays: 2,
      },
    });
  });

  it('rejects an authenticated user who is not admin-allowlisted', async () => {
    mocks.requireUser.mockResolvedValue({
      uid: 'learner-1',
      email: 'learner@example.com',
      claims: {},
    });
    const out = await invoke(handler, {
      method: 'GET',
      url: '/api/admin/course-content',
    });
    expect(out.statusCode).toBe(403);
    expect(out.json).toMatchObject({
      error: 'admin_forbidden',
      reason: 'email_not_allowlisted',
    });
  });
});
