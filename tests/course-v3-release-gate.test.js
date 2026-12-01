import { spawnSync } from 'node:child_process';
import {
  existsSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { courseV3AccessPolicy } from '../lib/course-v3-access.js';
import {
  courseV3RuntimePairAvailable,
  courseV3RuntimeReleaseAudit,
  courseV3RuntimeReleaseMaterial,
} from '../lib/course-v3-runtime.js';
import { emitCourseV3Assets } from '../scripts/emit-course-v3.mjs';
import { invoke } from './helpers/http.js';

const ROOT = process.cwd();
const temporaryDirectories = [];
const MUTATED_ENV_KEYS = [
  'VERCEL_ENV',
  'NODE_ENV',
  'HABLAYA_COURSE_RELEASE',
  'HABLAYA_COURSE_PREVIEW',
  'HABLAYA_COURSE_RELEASE_LANGUAGES',
  'HABLAYA_COURSE_RELEASE_OVERLAY_PAIRS',
  'HABLAYA_COURSE_RELEASE_TIER',
  'HABLAYA_COURSE_PUBLIC_BETA_RELEASE',
  'PUBLIC_FIREBASE_API_KEY',
  'PUBLIC_FIREBASE_AUTH_DOMAIN',
  'PUBLIC_FIREBASE_PROJECT_ID',
  'PUBLIC_FIREBASE_STORAGE_BUCKET',
  'PUBLIC_FIREBASE_MSG_SENDER_ID',
  'PUBLIC_FIREBASE_APP_ID',
  'ALLOWED_ORIGINS',
];
const originalEnvironment = Object.fromEntries(
  MUTATED_ENV_KEYS.map((key) => [key, process.env[key]]),
);

function read(path) {
  return readFileSync(join(ROOT, path), 'utf8').replace(/\r\n/g, '\n');
}

function json(path) {
  return JSON.parse(read(path));
}

function auditEnv(overrides = {}) {
  const env = { ...process.env };
  delete env.HABLAYA_COURSE_RELEASE;
  delete env.HABLAYA_COURSE_RELEASE_LANGUAGES;
  delete env.HABLAYA_COURSE_RELEASE_OVERLAY_PAIRS;
  delete env.HABLAYA_COURSE_RELEASE_TIER;
  delete env.HABLAYA_COURSE_PUBLIC_BETA_RELEASE;
  delete env.VERCEL_ENV;
  return { ...env, ...overrides };
}

function runAudit(args = [], env = {}) {
  return spawnSync(process.execPath, ['scripts/audit-content.mjs', ...args], {
    cwd: ROOT,
    env: auditEnv(env),
    encoding: 'utf8',
    maxBuffer: 4 * 1024 * 1024,
  });
}

function temporaryDirectory() {
  const path = mkdtempSync(join(tmpdir(), 'hablaya-course-v3-gate-'));
  temporaryDirectories.push(path);
  return path;
}

function filesBelow(path) {
  if (!existsSync(path)) return [];
  return readdirSync(path, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => join(entry.parentPath || entry.path || '', entry.name));
}

function restoreEnvironment() {
  for (const key of MUTATED_ENV_KEYS) {
    if (originalEnvironment[key] === undefined) delete process.env[key];
    else process.env[key] = originalEnvironment[key];
  }
}

afterEach(() => {
  restoreEnvironment();
  while (temporaryDirectories.length) {
    rmSync(temporaryDirectories.pop(), { recursive: true, force: true });
  }
});

describe('Course V3 release audit wiring', () => {
  it('defines explicit off, preview, and release access modes', () => {
    expect(courseV3AccessPolicy({ VERCEL_ENV: 'production' })).toEqual({
      enabled: false,
      mode: 'off',
      targetLanguages: [],
      overlayPairs: [],
    });
    expect(courseV3AccessPolicy({
      VERCEL_ENV: 'production',
      HABLAYA_COURSE_RELEASE: '1',
    })).toMatchObject({
      enabled: false,
      mode: 'off',
      configurationError: 'course_v3_release_languages_required',
    });
    expect(courseV3AccessPolicy({
      VERCEL_ENV: 'production',
      HABLAYA_COURSE_RELEASE: '1',
      HABLAYA_COURSE_RELEASE_LANGUAGES: 'en,es',
      HABLAYA_COURSE_RELEASE_OVERLAY_PAIRS: 'en:es,es:en',
    })).toEqual({
      enabled: true,
      mode: 'release',
      releaseTier: 'published',
      rolloutPercent: 100,
      targetLanguages: ['en', 'es'],
      overlayPairs: [
        { targetLanguage: 'en', nativeLanguage: 'es' },
        { targetLanguage: 'es', nativeLanguage: 'en' },
      ],
    });
    expect(courseV3AccessPolicy({
      VERCEL_ENV: 'production',
      HABLAYA_COURSE_RELEASE: '1',
      HABLAYA_COURSE_RELEASE_LANGUAGES: 'en,es',
      HABLAYA_COURSE_RELEASE_OVERLAY_PAIRS: 'en:es,es:en',
      HABLAYA_COURSE_RELEASE_TIER: 'ai_beta',
    })).toMatchObject({
      enabled: false,
      mode: 'off',
      configurationError: 'course_v3_public_beta_release_required',
    });
    expect(courseV3AccessPolicy({
      VERCEL_ENV: 'production',
      HABLAYA_COURSE_RELEASE: '1',
      HABLAYA_COURSE_RELEASE_LANGUAGES: 'en,es',
      HABLAYA_COURSE_RELEASE_OVERLAY_PAIRS: 'en:es,es:en',
      HABLAYA_COURSE_RELEASE_TIER: 'ai_beta',
      HABLAYA_COURSE_PUBLIC_BETA_RELEASE: 'true',
    })).toMatchObject({
      enabled: false,
      mode: 'off',
      configurationError: 'course_v3_public_beta_release_required',
    });
    expect(courseV3AccessPolicy({
      VERCEL_ENV: 'production',
      HABLAYA_COURSE_RELEASE: '1',
      HABLAYA_COURSE_RELEASE_LANGUAGES: 'en,es',
      HABLAYA_COURSE_RELEASE_OVERLAY_PAIRS: 'en:es,es:en',
      HABLAYA_COURSE_RELEASE_TIER: 'ai_beta',
      HABLAYA_COURSE_PUBLIC_BETA_RELEASE: '1',
    })).toEqual({
      enabled: true,
      mode: 'release',
      releaseTier: 'ai_beta',
      rolloutPercent: 100,
      targetLanguages: ['en', 'es'],
      overlayPairs: [
        { targetLanguage: 'en', nativeLanguage: 'es' },
        { targetLanguage: 'es', nativeLanguage: 'en' },
      ],
    });
    expect(courseV3AccessPolicy({
      VERCEL_ENV: 'preview',
      HABLAYA_COURSE_RELEASE: '1',
      HABLAYA_COURSE_INTERNAL_REVIEW_RELEASE: '1',
      HABLAYA_COURSE_RELEASE_LANGUAGES: 'en,es',
      HABLAYA_COURSE_RELEASE_OVERLAY_PAIRS: 'en:es,es:en',
      HABLAYA_COURSE_RELEASE_TIER: 'ai_beta',
    })).toMatchObject({
      enabled: true,
      mode: 'release',
      releaseTier: 'ai_beta',
    });
    expect(courseV3AccessPolicy({
      VERCEL_ENV: 'production',
      HABLAYA_COURSE_RELEASE: '1',
      HABLAYA_COURSE_RELEASE_TIER: 'unreviewed',
    })).toMatchObject({
      enabled: false,
      mode: 'off',
      configurationError: 'course_v3_release_tier_invalid',
    });
    expect(courseV3AccessPolicy({ VERCEL_ENV: 'preview' })).toMatchObject({
      enabled: true,
      mode: 'preview',
    });
    expect(courseV3AccessPolicy({ VERCEL_ENV: 'preview' }).targetLanguages).toHaveLength(16);
    expect(courseV3AccessPolicy({ VERCEL_ENV: 'preview' }).overlayPairs).toHaveLength(240);
    expect(courseV3AccessPolicy({
      VERCEL_ENV: 'preview',
      HABLAYA_COURSE_PREVIEW: 'false',
    })).toEqual({
      enabled: false,
      mode: 'off',
      targetLanguages: [],
      overlayPairs: [],
    });
    expect(courseV3AccessPolicy({ NODE_ENV: 'production' })).toEqual({
      enabled: false,
      mode: 'off',
      targetLanguages: [],
      overlayPairs: [],
    });
  });

  it.each(['development', 'preview', 'production'])(
    'keeps an ordinary %s Vercel build on the structural audit',
    (vercelEnvironment) => {
      const result = runAudit([], { VERCEL_ENV: vercelEnvironment });

      expect(result.error).toBeUndefined();
      expect(result.status, result.stderr).toBe(0);
      expect(result.stdout).toContain('Course V3 structural audit');
      expect(result.stdout).toContain('PASS');
      expect(result.stdout).not.toContain('strict-release');
    },
  );

  it('fails closed only when catalog publication is explicitly requested', () => {
    for (const result of [
      runAudit([
        '--strict-release',
        '--languages=en,es',
        '--overlay-pairs=en:es,es:en',
      ]),
      runAudit([], {
        VERCEL_ENV: 'production',
        HABLAYA_COURSE_RELEASE: '1',
        HABLAYA_COURSE_RELEASE_LANGUAGES: 'en,es',
        HABLAYA_COURSE_RELEASE_OVERLAY_PAIRS: 'en:es,es:en',
      }),
    ]) {
      expect(result.error).toBeUndefined();
      expect(result.status).toBe(1);
      expect(result.stdout).toContain('Course V3 strict-release audit');
      expect(result.stderr).toContain('FAIL');
      expect(`${result.stdout}\n${result.stderr}`).toContain('audio_evidence_not_ready');
    }
  });

  it('passes the explicit evidence-complete AI beta slice without claiming publication', () => {
    const result = runAudit([
      '--strict-release',
      '--languages=en,es',
      '--overlay-pairs=en:es,es:en',
      '--release-tier=ai_beta',
    ]);

    expect(result.error).toBeUndefined();
    expect(result.status, `${result.stdout}\n${result.stderr}`).toBe(0);
    expect(result.stdout).toContain('Course V3 strict-release audit');
    expect(result.stdout).toContain('releaseTier=ai_beta');
    expect(result.stdout).toContain('PASS');
  });

  it('re-runs the strict audit before release-mode content becomes learner-visible', () => {
    const releasePolicy = courseV3AccessPolicy({
      VERCEL_ENV: 'production',
      HABLAYA_COURSE_RELEASE: '1',
      HABLAYA_COURSE_RELEASE_LANGUAGES: 'en,es',
      HABLAYA_COURSE_RELEASE_OVERLAY_PAIRS: 'en:es,es:en',
    });
    const releaseAudit = courseV3RuntimeReleaseAudit(releasePolicy);
    const releaseMaterial = courseV3RuntimeReleaseMaterial(releasePolicy);

    expect(releaseAudit.mode).toBe('strict-release');
    expect(releaseAudit.ok).toBe(false);
    expect(releaseAudit.releaseStage).toBe('audio_evidence');
    expect(releaseAudit.issueCount).toBeGreaterThan(0);
    expect(releaseMaterial).toMatchObject({
      releaseReady: false,
      stage: 'audio_evidence',
      catalog: [],
      overlays: [],
    });
    expect(courseV3RuntimePairAvailable(releasePolicy, 'en', 'es')).toBe(false);
    expect(courseV3RuntimePairAvailable(releasePolicy, 'es', 'en')).toBe(false);
    expect(courseV3RuntimePairAvailable(releasePolicy, 'fr', 'en')).toBe(false);

    const betaPolicy = courseV3AccessPolicy({
      VERCEL_ENV: 'production',
      HABLAYA_COURSE_RELEASE: '1',
      HABLAYA_COURSE_RELEASE_LANGUAGES: 'en,es',
      HABLAYA_COURSE_RELEASE_OVERLAY_PAIRS: 'en:es,es:en',
      HABLAYA_COURSE_RELEASE_TIER: 'ai_beta',
    });
    const betaAudit = courseV3RuntimeReleaseAudit(betaPolicy);
    expect(betaAudit).toMatchObject({
      ok: false,
      mode: 'off',
      issueCount: 1,
    });
    expect(betaPolicy.configurationError).toBe('course_v3_public_beta_release_required');
    expect(courseV3RuntimePairAvailable(betaPolicy, 'en', 'es')).toBe(false);
    expect(courseV3RuntimePairAvailable(betaPolicy, 'es', 'en')).toBe(false);
    expect(courseV3RuntimePairAvailable(betaPolicy, 'fr', 'en')).toBe(false);

    const publicBetaPolicy = courseV3AccessPolicy({
      VERCEL_ENV: 'production',
      HABLAYA_COURSE_RELEASE: '1',
      HABLAYA_COURSE_RELEASE_LANGUAGES: 'en,es',
      HABLAYA_COURSE_RELEASE_OVERLAY_PAIRS: 'en:es,es:en',
      HABLAYA_COURSE_RELEASE_TIER: 'ai_beta',
      HABLAYA_COURSE_PUBLIC_BETA_RELEASE: '1',
    });
    const publicBetaAudit = courseV3RuntimeReleaseAudit(publicBetaPolicy);
    const publicBetaMaterial = courseV3RuntimeReleaseMaterial(publicBetaPolicy);
    expect(publicBetaPolicy).toMatchObject({
      enabled: true,
      mode: 'release',
      releaseTier: 'ai_beta',
    });
    expect(publicBetaAudit).toMatchObject({
      ok: true,
      mode: 'strict-release',
      releaseTier: 'ai_beta',
      issueCount: 0,
    });
    expect(publicBetaMaterial).toMatchObject({
      releaseReady: true,
      stage: 'internal_review',
    });
    expect(publicBetaMaterial.catalog).toHaveLength(14);
    expect(publicBetaMaterial.overlays).toHaveLength(2);
    expect(courseV3RuntimePairAvailable(publicBetaPolicy, 'en', 'es')).toBe(true);
    expect(courseV3RuntimePairAvailable(publicBetaPolicy, 'es', 'en')).toBe(true);
    expect(courseV3RuntimePairAvailable(publicBetaPolicy, 'fr', 'en')).toBe(false);

    const previewPolicy = {
      enabled: true,
      mode: 'preview',
      targetLanguages: ['en', 'es'],
      overlayPairs: [{ targetLanguage: 'en', nativeLanguage: 'es' }],
    };
    expect(courseV3RuntimePairAvailable(previewPolicy, 'en', 'es')).toBe(true);
  });

  it('keeps ordinary deployment separate from explicit catalog release', () => {
    const scripts = json('package.json').scripts;

    expect(scripts.build).toContain('scripts/audit-content.mjs');
    expect(scripts.build).not.toContain('audit:content:release');
    expect(scripts.deploy).not.toContain('audit:content:release');
    expect(scripts['deploy:course-v3']).toContain('audit:content:release');
    expect(scripts['deploy:course-v3']).not.toContain('--build-env');
    expect(scripts).not.toHaveProperty('deploy:course-v3:beta');
    expect(scripts['audit:content:internal-review']).toContain('--release-tier=ai_beta');
    expect(scripts['test:course-v3:internal-review']).toContain('audit:content:internal-review');
  });
});

describe('Course V3 withheld build contract', () => {
  it('emits a disabled manifest instead of blocking an ordinary production deploy', async () => {
    const output = temporaryDirectory();
    const access = courseV3AccessPolicy({
      VERCEL_ENV: 'production',
      HABLAYA_COURSE_RELEASE: '1',
      HABLAYA_COURSE_RELEASE_LANGUAGES: 'en,es',
      HABLAYA_COURSE_RELEASE_OVERLAY_PAIRS: 'en:es,es:en',
      HABLAYA_COURSE_RELEASE_TIER: 'ai_beta',
    });

    const manifest = await emitCourseV3Assets(output, { access });

    expect(manifest).toMatchObject({
      enabled: false,
      mode: 'off',
      releaseReady: false,
      configurationError: 'course_v3_public_beta_release_required',
      packs: [],
      overlays: [],
    });
    expect(filesBelow(join(output, 'course-v3', 'packs'))).toEqual([]);
    expect(filesBelow(join(output, 'course-v3', 'overlays'))).toEqual([]);
  });

  it('emits no pack or overlay files or hrefs while the catalog is withheld', async () => {
    const output = temporaryDirectory();
    const manifest = await emitCourseV3Assets(output, {
      access: { enabled: false, mode: 'off' },
    });
    const emittedManifest = JSON.parse(
      readFileSync(join(output, 'course-v3', 'manifest.json'), 'utf8'),
    );

    expect(manifest).toMatchObject({
      enabled: false,
      mode: 'off',
      releaseReady: false,
      counts: {
        packs: 0,
        overlays: 0,
        chapters: 0,
        lessons: 0,
      },
      audio: {
        schema: 'CourseAudioReadinessV1',
        status: 'off',
        expectedAssets: 0,
        generatedAssets: 0,
        reviewedAssets: 0,
        voiceProfilesReady: false,
        releaseReady: false,
      },
      packs: [],
      overlays: [],
    });
    expect(emittedManifest).toEqual(manifest);
    expect(filesBelow(join(output, 'course-v3', 'packs'))).toEqual([]);
    expect(filesBelow(join(output, 'course-v3', 'overlays'))).toEqual([]);
    expect(JSON.stringify(emittedManifest)).not.toContain('/course-v3/packs/');
    expect(JSON.stringify(emittedManifest)).not.toContain('/course-v3/overlays/');
  });

  it('emits only the selected English/Spanish packs and reciprocal overlays', async () => {
    const output = temporaryDirectory();
    const manifest = await emitCourseV3Assets(output, {
      access: {
        enabled: true,
        mode: 'preview',
        targetLanguages: ['en', 'es'],
        overlayPairs: [
          { targetLanguage: 'en', nativeLanguage: 'es' },
          { targetLanguage: 'es', nativeLanguage: 'en' },
        ],
      },
    });

    expect(manifest).toMatchObject({
      enabled: true,
      mode: 'preview',
      targetLanguages: ['en', 'es'],
      counts: {
        packs: 14,
        overlays: 2,
        chapters: 84,
        lessons: 504,
      },
      audio: {
        schema: 'CourseAudioReadinessV1',
        status: 'not_generated',
        expectedAssets: 240,
        generatedAssets: 0,
        reviewedAssets: 0,
        voiceProfilesReady: false,
        releaseReady: false,
      },
    });
    expect(filesBelow(join(output, 'course-v3', 'packs'))).toHaveLength(14);
    expect(filesBelow(join(output, 'course-v3', 'overlays'))).toHaveLength(2);
    expect(existsSync(join(output, 'course-v3', 'packs', 'fr', 'A0.json'))).toBe(false);
    expect(existsSync(join(output, 'course-v3', 'overlays', 'en', 'fr.json'))).toBe(false);
  });

  it('refuses an explicit release before writing any unfinished catalog assets', async () => {
    const output = temporaryDirectory();

    await expect(emitCourseV3Assets(output, {
      access: {
        enabled: true,
        mode: 'release',
        targetLanguages: ['en', 'es'],
        overlayPairs: [
          { targetLanguage: 'en', nativeLanguage: 'es' },
          { targetLanguage: 'es', nativeLanguage: 'en' },
        ],
      },
    })).rejects.toThrow('course_v3_release_not_ready');

    expect(existsSync(join(output, 'course-v3', 'manifest.json'))).toBe(false);
    expect(filesBelow(join(output, 'course-v3', 'packs'))).toEqual([]);
    expect(filesBelow(join(output, 'course-v3', 'overlays'))).toEqual([]);
  });

  it('emits the AI-beta slice only after explicit production public-beta authorization', async () => {
    const output = temporaryDirectory();
    const access = courseV3AccessPolicy({
      VERCEL_ENV: 'production',
      HABLAYA_COURSE_RELEASE: '1',
      HABLAYA_COURSE_RELEASE_LANGUAGES: 'en,es',
      HABLAYA_COURSE_RELEASE_OVERLAY_PAIRS: 'en:es,es:en',
      HABLAYA_COURSE_RELEASE_TIER: 'ai_beta',
      HABLAYA_COURSE_PUBLIC_BETA_RELEASE: '1',
    });
    const manifest = await emitCourseV3Assets(output, { access });

    expect(manifest).toMatchObject({
      enabled: true,
      mode: 'release',
      releaseTier: 'ai_beta',
      releaseReady: true,
      counts: {
        packs: 14,
        overlays: 2,
        chapters: 84,
        lessons: 504,
      },
      audio: {
        schema: 'CourseAudioReadinessV1',
        status: 'not_generated',
        expectedAssets: 240,
        generatedAssets: 0,
        reviewedAssets: 0,
        voiceProfilesReady: false,
        releaseReady: false,
      },
    });
    expect(filesBelow(join(output, 'course-v3', 'packs'))).toHaveLength(14);
    expect(filesBelow(join(output, 'course-v3', 'overlays'))).toHaveLength(2);
  });
});

describe('Course V3 public access contract', () => {
  it('exposes the fail-closed access decision through public config', async () => {
    Object.assign(process.env, {
      VERCEL_ENV: 'production',
      PUBLIC_FIREBASE_API_KEY: 'public-test-key',
      PUBLIC_FIREBASE_AUTH_DOMAIN: 'test.firebaseapp.com',
      PUBLIC_FIREBASE_PROJECT_ID: 'test-project',
      PUBLIC_FIREBASE_STORAGE_BUCKET: 'test.appspot.com',
      PUBLIC_FIREBASE_MSG_SENDER_ID: '123',
      PUBLIC_FIREBASE_APP_ID: 'app:test',
    });
    delete process.env.HABLAYA_COURSE_RELEASE;
    const configHandler = (await import('../api/config.js')).default;

    const withheldResponse = await configHandler(new Request('https://hablaya.cloud/api/config'));
    expect(withheldResponse.status).toBe(200);
    expect((await withheldResponse.json()).courseV3).toEqual({
      enabled: false,
      mode: 'off',
      targetLanguages: [],
      overlayPairs: [],
      configured: false,
      requiresManifestAttestation: false,
    });

    Object.assign(process.env, {
      HABLAYA_COURSE_RELEASE: '1',
      HABLAYA_COURSE_RELEASE_LANGUAGES: 'en,es',
      HABLAYA_COURSE_RELEASE_OVERLAY_PAIRS: 'en:es,es:en',
    });
    const releasedResponse = await configHandler(new Request('https://hablaya.cloud/api/config'));
    expect(releasedResponse.status).toBe(200);
    expect((await releasedResponse.json()).courseV3).toEqual({
      enabled: false,
      mode: 'release',
      releaseTier: 'published',
      rolloutPercent: 100,
      targetLanguages: ['en', 'es'],
      overlayPairs: [
        { targetLanguage: 'en', nativeLanguage: 'es' },
        { targetLanguage: 'es', nativeLanguage: 'en' },
      ],
      configured: true,
      requiresManifestAttestation: true,
    });

    process.env.HABLAYA_COURSE_RELEASE_TIER = 'ai_beta';
    const betaResponse = await configHandler(new Request('https://hablaya.cloud/api/config'));
    expect((await betaResponse.json()).courseV3).toEqual({
      enabled: false,
      mode: 'off',
      targetLanguages: [],
      overlayPairs: [],
      configurationError: 'course_v3_public_beta_release_required',
      configured: false,
      requiresManifestAttestation: false,
    });

    process.env.HABLAYA_COURSE_PUBLIC_BETA_RELEASE = '1';
    const publicBetaResponse = await configHandler(new Request('https://hablaya.cloud/api/config'));
    expect((await publicBetaResponse.json()).courseV3).toEqual({
      enabled: false,
      mode: 'release',
      releaseTier: 'ai_beta',
      rolloutPercent: 100,
      targetLanguages: ['en', 'es'],
      overlayPairs: [
        { targetLanguage: 'en', nativeLanguage: 'es' },
        { targetLanguage: 'es', nativeLanguage: 'en' },
      ],
      configured: true,
      requiresManifestAttestation: true,
    });
  });

  it('keeps the V3 lesson player gated while Learn opens the legacy plan when disabled', () => {
    const html = read('app.html');
    const boot = read('app/boot.js');
    const router = read('app/router.js');

    expect(html).toMatch(/<body[\s\S]*?data-course-v3="disabled"/);
    expect(html).toMatch(/data-course-v3-nav="enabled" hidden[\s\S]*?href="#learn"/);
    expect(html).not.toMatch(/data-course-v3-nav="disabled"[^>]*href="#learn"/);
    expect(boot).toContain("fetch('/course-v3/manifest.json', { cache: 'no-store' })");
    expect(boot).toContain('manifest.releaseReady === true');
    expect(boot).toContain('sameCourseV3Selection(policy, manifest)');
    expect(boot).toContain('manifest.releaseTier');
    expect(boot).toContain('document.body.dataset.courseV3 = mode');
    expect(boot).toContain("$$('[data-course-v3-nav]')");
    expect(router).toContain("new Set(['lesson'])");
    expect(router).toMatch(/learn:\s*\(p\) => courseV3Enabled\(\)[^\n]+name: 'plan'/);
    expect(boot).toContain("courseLink.href = enabled ? '#learn' : '#plan'");
    expect(html).toContain('data-view="plan"');
    expect(router).toContain('window.__habla?.courseV3Enabled === true');
    expect(router).not.toContain('window.__habla?.config?.courseV3?.enabled === true');
    expect(router).toMatch(
      /COURSE_V3_GATED_ROUTES\.has\(rawName\)[\s\S]*?!courseV3Enabled\(\)[\s\S]*?['"]#today['"]/,
    );
    expect(router).toMatch(
      /export function navigate[\s\S]*?COURSE_V3_GATED_ROUTES\.has\(name\)[\s\S]*?name = ['"]today['"]/,
    );
  });

  it('does not resolve draft Course V3 context into Chat while access is off', () => {
    const chat = read('api/chat.js');

    expect(chat).toContain('courseV3RuntimePairAvailable');
    expect(chat).toMatch(
      /function resolveCertifiedCourseContext[\s\S]*?const access = courseV3AccessPolicy\(\);[\s\S]*?courseV3RuntimePairAvailable\(\s*access,\s*language,\s*nativeLanguage/,
    );
    expect(chat).toContain('if (!courseReviewEligible(chapter.review, access)) continue;');
    expect(chat).toContain('if (!lesson || !courseReviewEligible(lesson.review, access)) continue;');
  });

  it('returns no draft content from the learner catalog API while production is off', async () => {
    process.env.VERCEL_ENV = 'production';
    process.env.ALLOWED_ORIGINS = 'https://hablaya.cloud';
    delete process.env.HABLAYA_COURSE_RELEASE;
    const catalogHandler = (await import('../api/course-catalog.js')).default;

    const response = await invoke(catalogHandler, {
      method: 'GET',
      url: '/api/course-catalog?language=es&nativeLanguage=en&level=A0&include=full',
      headers: { origin: 'https://hablaya.cloud' },
    });

    expect(response.statusCode).toBe(404);
    expect(response.json).toEqual({ error: 'course_v3_unavailable' });
    expect(response.json).not.toHaveProperty('pack');
    expect(response.json).not.toHaveProperty('overlay');
    expect(response.json).not.toHaveProperty('levels');
    expect(response.json).not.toHaveProperty('content');
  });
});
