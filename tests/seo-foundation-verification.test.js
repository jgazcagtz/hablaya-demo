import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { mkdtemp, mkdir, readFile, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { createHash } from 'node:crypto';
import { createServiceWorker } from '../scripts/service-worker.mjs';
import { COURSE_V3_CONTENT_VERSION } from '../content/course-v3/catalog-blueprints.js';
import { CTA_CONTRACTS, FROZEN_DESCRIPTION, FROZEN_TITLE, FOUNDATION_EVIDENCE_PATH,
  parseVerificationArgs, productionServiceWorkerExpectation, saveFoundationEvidence, verifySeoFoundation } from '../scripts/verify-seo-foundation.mjs';

const SHA = 'a'.repeat(40), BUILD = 'build-123456789abc';
let root, dist, fixtureManifest, productionWorker;
const courseManifest = { schema: 'CourseCatalogManifestV3', enabled: true, mode: 'preview',
  contentVersion: COURSE_V3_CONTENT_VERSION, cacheVersion: `${COURSE_V3_CONTENT_VERSION}-preview` };
const metadata = { gitSha: SHA, deploymentId: 'dpl_fixture', buildId: BUILD, headSha: () => SHA };
const canonical = path => `<link rel="canonical" href="https://hablaya.cloud${path}">`;
beforeAll(async () => {
  root = await mkdtemp(join(tmpdir(), 'hablaya-foundation-'));
  dist = join(root, 'dist');
  await mkdir(join(dist, 'assets'), { recursive: true });
  const manifest = { buildId: BUILD };
  for (const key of ['landingJs', 'landingFirebaseJs', 'appJs', 'appHeadJs', 'headLandingJs', 'headSeoJs', 'sharedCss', 'publicCss']) {
    const path = `/assets/${key}.${key.endsWith('Css') ? 'css' : 'js'}`;
    manifest[key] = path;
    await writeFile(join(dist, path.slice(1)), `fixture ${key}`);
  }
  await writeFile(join(dist, 'asset-manifest.json'), JSON.stringify(manifest));
  fixtureManifest = manifest;
  await mkdir(join(dist, 'course-v3'), { recursive: true });
  await writeFile(join(dist, 'course-v3', 'manifest.json'), JSON.stringify(courseManifest));
  await writeFile(join(dist, 'sw.js'), createServiceWorker({ manifest, buildId: BUILD,
    courseContentVersion: courseManifest.cacheVersion }));
  productionWorker = createServiceWorker({ manifest, buildId: BUILD,
    courseContentVersion: `${COURSE_V3_CONTENT_VERSION}-release` });
  await writeFile(join(dist, 'index.html'), `<title>${FROZEN_TITLE}</title><meta name="description" content="${FROZEN_DESCRIPTION}">${canonical('/')}`);
  await writeFile(join(dist, 'app.html'), `<script src="${manifest.appJs}"></script><script src="${manifest.appHeadJs}"></script>`);
  for (const contract of CTA_CONTRACTS) {
    const dir = join(dist, contract.path.slice(1));
    await mkdir(dir, { recursive: true });
    const params = new URLSearchParams({ entry: 'onboarding', lang: contract.lang, target: contract.target });
    if (contract.practice) params.set('practice', contract.practice);
    const type = contract.path.startsWith('/blog/') ? 'blog_article' : 'learn_hub';
    await writeFile(join(dir, 'index.html'), canonical(contract.path)
      + `<link rel="alternate" hreflang="x-default" href="https://hablaya.cloud${contract.path}">`
      + ['mid_answer', 'final'].map(surface => `<a data-analytics-surface="${type}_${surface}" href="/index.html?${params}#signup">Start</a>`).join(''));
  }
  await writeFile(join(dist, 'sitemap.xml'), `<urlset>${Array.from({ length: 519 }, (_, i) => `<url><loc>https://hablaya.cloud/test-${i}/</loc></url>`).join('')}</urlset>`);
});
afterAll(async () => {
  if (root && resolve(root).startsWith(resolve(tmpdir()) + '\\hablaya-foundation-')) await rm(root, { recursive: true, force: true });
  else if (root && resolve(root).startsWith(resolve(tmpdir()) + '/hablaya-foundation-')) await rm(root, { recursive: true, force: true });
});

function publicFetch(mutate = value => value) {
  return vi.fn(async (input, options) => {
    const url = new URL(input);
    expect(url.origin).toBe('https://hablaya.cloud');
    expect(url.search).toBe('');
    expect(options).toMatchObject({ method: 'GET', credentials: 'omit', redirect: 'error', cache: 'no-store' });
    expect(options.headers.Authorization).toBeUndefined();
    let response;
    if (url.pathname === '/api/health') response = { body: '{"ok":true}', status: 200, headers: {} };
    else if (url.pathname === '/api/admin/acquisition-report') response = { body: '{"error":"unauthorized"}', status: 401, headers: { 'Cache-Control': 'private, no-store' } };
    else if (url.pathname === '/sw.js') response = { body: productionWorker, status: 200, headers: {} };
    else {
      const file = url.pathname === '/' ? 'index.html' : url.pathname.endsWith('/') ? url.pathname.slice(1) + 'index.html' : url.pathname.slice(1);
      response = { body: await readFile(join(dist, file), 'utf8'), status: 200, headers: {} };
    }
    response = mutate(response, url.pathname);
    return new Response(response.body, { status: response.status, headers: response.headers });
  });
}
const verify = fetchImpl => verifySeoFoundation({ ...metadata, dist, fetchImpl, now: () => new Date('2026-09-05T12:00:00Z') });

describe('read-only production foundation verification', () => {
  it('requires exact supplied identities and disallows arbitrary destinations', () => {
    expect(() => parseVerificationArgs(['--write-evidence'])).toThrow();
    expect(() => parseVerificationArgs(['--origin', 'https://untrusted.example'])).toThrow();
    expect(parseVerificationArgs(['--git-sha', SHA, '--deployment-id', 'dpl_fixture', '--build-id', BUILD])).toMatchObject({ writeEvidence: false });
  });
  it('fails before fetching when local HEAD or dist differs from the supplied deployment', async () => {
    const fetchImpl = vi.fn();
    await expect(verifySeoFoundation({ ...metadata, dist, fetchImpl, headSha: () => 'b'.repeat(40) })).rejects.toThrow('Local HEAD');
    await expect(verifySeoFoundation({ ...metadata, dist, fetchImpl, buildId: 'build-000000000000' })).rejects.toThrow('Local dist');
    expect(fetchImpl).not.toHaveBeenCalled();
  });
  it('verifies all six CTA contracts and public runtime bytes without credentials', async () => {
    const report = await verify(publicFetch());
    expect(report.passed).toBe(true);
    expect(report.checks.filter(check => check.id.startsWith('cta:'))).toHaveLength(6);
    expect(report.checks.find(check => check.id === 'sitemap_519')).toMatchObject({ pass: true, count: 519 });
    expect(report.verifiedAtUtc).toBe('2026-09-05T12:00:00.000Z');
    const worker = report.checks.find(check => check.id === 'service_worker_bytes');
    expect(worker.localRawSha256).toBe(createHash('sha256').update(await readFile(join(dist, 'sw.js'))).digest('hex'));
    expect(worker.expectedProductionSha256).toBe(createHash('sha256').update(productionWorker).digest('hex'));
    expect(worker.servedSha256).toBe(worker.expectedProductionSha256);
    expect(worker.localRawSha256).not.toBe(worker.expectedProductionSha256);
    expect(worker.courseCachePolicy).toMatchObject({ localMode: 'preview', productionMode: 'release', applied: true });
  });
  it('accepts a local release worker unchanged and rejects unexpected local policy mutations', async () => {
    const releaseManifest = { ...courseManifest, mode: 'release', cacheVersion: `${COURSE_V3_CONTENT_VERSION}-release` };
    const same = productionServiceWorkerExpectation(Buffer.from(productionWorker), fixtureManifest, BUILD, releaseManifest);
    expect(same.localRawSha256).toBe(same.expectedProductionSha256);
    expect(same.courseCachePolicy.applied).toBe(false);
    const local = await readFile(join(dist, 'sw.js'));
    expect(() => productionServiceWorkerExpectation(Buffer.concat([local, Buffer.from('// unrelated')]), fixtureManifest, BUILD, courseManifest)).toThrow('Local service worker');
    expect(() => productionServiceWorkerExpectation(local, fixtureManifest, BUILD, { ...courseManifest, mode: 'off' })).toThrow('Unsupported local');
  });
  it.each([
    ['/', body => body.replace(FROZEN_DESCRIPTION, 'Changed description'), 'homepage_frozen_description'],
    ['/assets/appJs.js', () => 'stale asset', 'asset_appJs'],
    ['/sw.js', () => 'const VERSION = "stale";', 'service_worker_build'],
    ['/sw.js', body => body.replace(`habla-course-${COURSE_V3_CONTENT_VERSION}-release`, `habla-course-${COURSE_V3_CONTENT_VERSION}-preview`), 'service_worker_bytes'],
    ['/sw.js', body => body.replace('const RUNTIME_LIMIT = 80;', 'const RUNTIME_LIMIT = 81;'), 'service_worker_bytes'],
    ['/sw.js', body => body + '\nconst UNRELATED_MUTATION = true;', 'service_worker_bytes'],
    ['/learn/ko/', body => body.replaceAll('target=ko', 'target=en'), 'cta:/learn/ko/'],
    ['/blog/en/ai-speaking-partner/', body => body.replace('hreflang="x-default"', 'hreflang="unknown"'), 'hreflang:/blog/en/ai-speaking-partner/'],
    ['/sitemap.xml', body => body.replace('<url><loc>https://hablaya.cloud/test-0/</loc></url>', ''), 'sitemap_519'],
  ])('fails closed for a changed %s contract', async (path, change, failedId) => {
    const report = await verify(publicFetch((response, actualPath) => actualPath === path ? { ...response, body: change(response.body) } : response));
    expect(report.passed).toBe(false);
    expect(report.verifiedAtUtc).toBeNull();
    expect(report.checks.find(check => check.id === failedId).pass).toBe(false);
    await expect(saveFoundationEvidence(report, root)).rejects.toThrow('Failed or incomplete');
  });
  it('rejects an exposed or cacheable reporting endpoint', async () => {
    const report = await verify(publicFetch((response, path) => path === '/api/admin/acquisition-report'
      ? { body: '{"daily":[],"private":"must-not-be-recorded"}', status: 200, headers: { 'Cache-Control': 'public' } } : response));
    expect(report.checks.find(check => check.id === 'report_requires_auth').pass).toBe(false);
    expect(report.checks.find(check => check.id === 'report_no_store').pass).toBe(false);
    expect(JSON.stringify(report)).not.toContain('must-not-be-recorded');
  });
  it('writes only passing anonymous evidence under the existing gate path and never overwrites Day0', async () => {
    const report = await verify(publicFetch());
    await expect(saveFoundationEvidence({ ...report, deploymentId: undefined }, root)).rejects.toThrow();
    const saved = await saveFoundationEvidence(report, root);
    expect(saved.evidencePath).toBe('evidence/foundation-release.json');
    expect(saved.evidenceHash).toMatch(/^[a-f0-9]{64}$/);
    expect(JSON.parse(await readFile(join(root, FOUNDATION_EVIDENCE_PATH), 'utf8'))).toEqual(report);
    await expect(saveFoundationEvidence(report, root)).rejects.toMatchObject({ code: 'EEXIST' });
  });
});
