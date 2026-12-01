// Local operator tool: public GET requests only. No credentials or deployment.
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { readFile, mkdir, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { COURSE_V3_CONTENT_VERSION } from '../content/course-v3/catalog-blueprints.js';
import { createServiceWorker } from './service-worker.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
export const PRODUCTION_ORIGIN = 'https://hablaya.cloud';
export const FOUNDATION_EVIDENCE_PATH = 'content/seo-growth/evidence/foundation-release.json';
export const FROZEN_TITLE = 'HablaYa: Free AI Language Tutor for Speaking Practice';
export const FROZEN_DESCRIPTION = 'Free AI language tutor for voice and text practice in your chosen language, with level-matched feedback and no credit card. Start speaking free.';
export const CTA_CONTRACTS = [
  { path: '/blog/en/best-free-ai-language-tutor/', lang: 'en', target: 'es', practice: '' },
  { path: '/blog/en/ai-speaking-partner/', lang: 'en', target: 'en', practice: 'en-hotel-b1-v1' },
  { path: '/blog/en/ai-pronunciation-feedback/', lang: 'en', target: 'en', practice: 'en-pronunciation-v1' },
  { path: '/learn/en/', lang: 'en', target: 'en', practice: 'en-weekend-v1' },
  { path: '/learn/fr/', lang: 'fr', target: 'fr', practice: 'fr-cafe-v1' },
  { path: '/learn/ko/', lang: 'ko', target: 'ko', practice: 'ko-restaurant-v1' },
];
const hash = value => createHash('sha256').update(value).digest('hex');
const decode = value => value.replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#39;/g, "'");
const attributes = tag => Object.fromEntries([...tag.matchAll(/([\w:-]+)\s*=\s*(["'])(.*?)\2/gs)].map(match => [match[1].toLowerCase(), decode(match[3])]));
const tags = (html, name) => [...html.matchAll(new RegExp(`<${name}\\b[^>]*>`, 'gi'))].map(match => attributes(match[0]));
function pageContract(html) {
  const links = tags(html, 'link');
  return {
    title: decode(html.match(/<title>(.*?)<\/title>/is)?.[1] || ''),
    description: tags(html, 'meta').find(tag => tag.name === 'description')?.content || '',
    canonical: links.filter(tag => tag.rel === 'canonical').map(tag => tag.href),
    hreflang: links.filter(tag => tag.rel === 'alternate' && tag.hreflang)
      .map(tag => `${tag.hreflang}|${tag.href}`).sort(),
    ctas: tags(html, 'a').filter(tag => /^(?:blog_article|learn_hub)_(?:mid_answer|final)$/.test(tag['data-analytics-surface'] || '')),
  };
}
function correctCta(tag, contract) {
  try {
    const url = new URL(tag.href, PRODUCTION_ORIGIN);
    return url.origin === PRODUCTION_ORIGIN && url.pathname === '/index.html' && url.hash === '#signup'
      && url.searchParams.get('entry') === 'onboarding' && url.searchParams.get('lang') === contract.lang
      && url.searchParams.get('target') === contract.target && (url.searchParams.get('practice') || '') === contract.practice;
  } catch { return false; }
}

// build.mjs passes emit-course-v3's `${contentVersion}-${mode}` cache version
// to the shared worker generator. This deployment requires release-mode course
// content; a local non-production build uses preview. Validate the entire local
// worker against that same generator before allowing this single declaration
// difference. Remote bytes are never normalized or used to choose the policy.
export function productionServiceWorkerExpectation(localBytes, manifest, buildId, courseManifest) {
  const version = COURSE_V3_CONTENT_VERSION;
  if (courseManifest?.schema !== 'CourseCatalogManifestV3' || courseManifest.enabled !== true
    || courseManifest.contentVersion !== version || !['preview', 'release'].includes(courseManifest.mode)
    || courseManifest.cacheVersion !== `${version}-${courseManifest.mode}`) throw new Error('Unsupported local course cache policy.');
  const options = { manifest, buildId, mode: 'production' };
  const localExpected = Buffer.from(createServiceWorker({ ...options, courseContentVersion: courseManifest.cacheVersion }));
  if (!Buffer.from(localBytes).equals(localExpected)) throw new Error('Local service worker differs from the existing build policy.');
  const productionCacheVersion = `${version}-release`;
  const bytes = Buffer.from(createServiceWorker({ ...options, courseContentVersion: productionCacheVersion }));
  const localDeclaration = `const COURSE_CONTENT_CACHE = "habla-course-${courseManifest.cacheVersion}";`;
  const productionDeclaration = `const COURSE_CONTENT_CACHE = "habla-course-${productionCacheVersion}";`;
  // Explicitly prove the generator's only environment-sensitive difference.
  if (localExpected.toString('utf8').split(localDeclaration).length !== 2
    || localExpected.toString('utf8').replace(localDeclaration, productionDeclaration) !== bytes.toString('utf8')) {
    throw new Error('Service worker environment difference exceeds the course cache declaration.');
  }
  return { bytes, localRawSha256: hash(localBytes), expectedProductionSha256: hash(bytes),
    courseCachePolicy: { source: 'scripts/build.mjs + scripts/emit-course-v3.mjs + scripts/service-worker.mjs',
      contentVersion: version, localMode: courseManifest.mode, productionMode: 'release',
      localDeclaration, productionDeclaration, applied: courseManifest.mode !== 'release',
      reason: 'The existing course build policy uses contentVersion-mode for COURSE_CONTENT_CACHE. Production requires release; only this declaration may differ from the validated local worker.' } };
}

export function parseVerificationArgs(argv) {
  const options = { dist: join(ROOT, 'dist'), writeEvidence: false };
  const names = { '--git-sha': 'gitSha', '--deployment-id': 'deploymentId', '--build-id': 'buildId', '--dist': 'dist' };
  const seen = new Set();
  for (let index = 0; index < argv.length; index++) {
    const key = argv[index];
    if (seen.has(key)) throw new Error('Duplicate verification option.');
    seen.add(key);
    if (key === '--write-evidence') { options.writeEvidence = true; continue; }
    if (!names[key] || !argv[index + 1] || argv[index + 1].startsWith('--')) throw new Error('Invalid verification options.');
    options[names[key]] = argv[++index];
  }
  if (!/^[a-f0-9]{40}$/.test(options.gitSha || '') || !/^dpl_[A-Za-z0-9]+$/.test(options.deploymentId || '')
    || !/^build-[a-f0-9]{12}$/.test(options.buildId || '')) throw new Error('An exact deployment SHA, ID and build ID are required.');
  options.dist = resolve(options.dist);
  return options;
}

export async function verifySeoFoundation({ gitSha, deploymentId, buildId, dist = join(ROOT, 'dist'),
  fetchImpl = fetch, now = () => new Date(), headSha = () => execFileSync('git', ['rev-parse', 'HEAD'], { cwd: ROOT, encoding: 'utf8' }).trim() }) {
  parseVerificationArgs(['--git-sha', gitSha, '--deployment-id', deploymentId, '--build-id', buildId]);
  if (headSha() !== gitSha) throw new Error('Local HEAD does not match the supplied deployment SHA.');
  const manifestBytes = await readFile(join(dist, 'asset-manifest.json'));
  const expected = JSON.parse(manifestBytes);
  if (expected.buildId !== buildId) throw new Error('Local dist does not match the supplied build ID.');
  const [localWorker, courseManifestBytes] = await Promise.all([
    readFile(join(dist, 'sw.js')), readFile(join(dist, 'course-v3', 'manifest.json')),
  ]);
  const workerExpected = productionServiceWorkerExpectation(localWorker, expected, buildId, JSON.parse(courseManifestBytes));
  const checks = [];
  const check = (id, pass, details = {}) => checks.push({ id, pass: Boolean(pass), ...details });
  async function request(path) {
    try {
      const response = await fetchImpl(PRODUCTION_ORIGIN + path, { method: 'GET', redirect: 'error', credentials: 'omit',
        cache: 'no-store', headers: { Accept: '*/*', 'Cache-Control': 'no-cache' }, signal: AbortSignal.timeout(30_000) });
      if (Number(response.headers.get('content-length')) > 4 * 1024 * 1024) throw new Error('response_too_large');
      const bytes = Buffer.from(await response.arrayBuffer());
      if (bytes.length > 4 * 1024 * 1024) throw new Error('response_too_large');
      return { status: response.status, headers: response.headers, bytes, text: bytes.toString('utf8') };
    } catch {
      return { status: 0, headers: new Headers(), bytes: Buffer.alloc(0), text: '' };
    }
  }
  async function exactFile(path, file, id) {
    const [remote, local] = await Promise.all([request(path), readFile(file)]);
    check(id, remote.status === 200 && hash(remote.bytes) === hash(local),
      { path, status: remote.status, expectedSha256: hash(local), servedSha256: hash(remote.bytes) });
    return remote;
  }

  const remoteManifest = await exactFile('/asset-manifest.json', join(dist, 'asset-manifest.json'), 'asset_manifest');
  let servedBuildId = '';
  try { servedBuildId = JSON.parse(remoteManifest.text).buildId; } catch { /* failed check below */ }
  check('build_identity', servedBuildId === buildId);
  const worker = await request('/sw.js');
  check('service_worker_bytes', worker.status === 200 && hash(worker.bytes) === workerExpected.expectedProductionSha256,
    { path: '/sw.js', status: worker.status, expectedSha256: workerExpected.expectedProductionSha256,
      expectedProductionSha256: workerExpected.expectedProductionSha256, localRawSha256: workerExpected.localRawSha256,
      servedSha256: hash(worker.bytes), courseCachePolicy: workerExpected.courseCachePolicy });
  check('service_worker_build', worker.text.includes(`const VERSION = "${buildId}";`));
  for (const key of ['landingJs', 'landingFirebaseJs', 'appJs', 'appHeadJs', 'headLandingJs', 'headSeoJs', 'sharedCss', 'publicCss']) {
    const path = expected[key];
    if (typeof path !== 'string' || !/^\/assets\/[A-Za-z0-9/_-]+\.(?:js|css)$/.test(path)) throw new Error('Invalid local manifest asset.');
    await exactFile(path, join(dist, path.slice(1)), `asset_${key}`);
  }
  const home = await exactFile('/', join(dist, 'index.html'), 'homepage_bytes');
  const homeMeta = pageContract(home.text);
  check('homepage_frozen_title', homeMeta.title === FROZEN_TITLE);
  check('homepage_frozen_description', homeMeta.description === FROZEN_DESCRIPTION);
  check('homepage_canonical', JSON.stringify(homeMeta.canonical) === JSON.stringify([PRODUCTION_ORIGIN + '/']));
  check('homepage_hreflang', JSON.stringify(homeMeta.hreflang) === JSON.stringify(pageContract(await readFile(join(dist, 'index.html'), 'utf8')).hreflang));
  const app = await exactFile('/app.html', join(dist, 'app.html'), 'app_shell_bytes');
  check('app_shell_entry', app.text.includes(expected.appJs) && app.text.includes(expected.appHeadJs));
  for (const contract of CTA_CONTRACTS) {
    const file = join(dist, contract.path.slice(1), 'index.html');
    const remote = await exactFile(contract.path, file, `page_bytes:${contract.path}`);
    const actual = pageContract(remote.text), local = pageContract(await readFile(file, 'utf8'));
    check(`canonical:${contract.path}`, JSON.stringify(actual.canonical) === JSON.stringify([PRODUCTION_ORIGIN + contract.path]));
    check(`hreflang:${contract.path}`, JSON.stringify(actual.hreflang) === JSON.stringify(local.hreflang), { expectedAlternates: local.hreflang.length });
    check(`cta:${contract.path}`, actual.ctas.length >= 2 && actual.ctas.every(tag => correctCta(tag, contract)), { count: actual.ctas.length });
  }
  const sitemap = await exactFile('/sitemap.xml', join(dist, 'sitemap.xml'), 'sitemap_bytes');
  const locations = [...sitemap.text.matchAll(/<loc>(.*?)<\/loc>/g)].map(match => match[1]);
  check('sitemap_519', locations.length === 519 && new Set(locations).size === 519
    && locations.every(url => url.startsWith(PRODUCTION_ORIGIN + '/')), { count: locations.length });
  const health = await request('/api/health');
  let healthy = false;
  try { healthy = JSON.parse(health.text).ok === true; } catch { /* failed check */ }
  check('health_liveness', health.status === 200 && healthy, { status: health.status });
  const report = await request('/api/admin/acquisition-report');
  let unauthorized = false;
  try { const body = JSON.parse(report.text); unauthorized = body.error === 'unauthorized' && Object.keys(body).length === 1; } catch { /* failed check */ }
  check('report_requires_auth', report.status === 401 && unauthorized, { status: report.status });
  check('report_no_store', /\bno-store\b/i.test(report.headers.get('cache-control') || ''));
  const passed = checks.every(item => item.pass);
  return { schemaVersion: 1, type: 'foundation_public_verification', passed, gitSha, deploymentId,
    productionAlias: PRODUCTION_ORIGIN, buildId, verifiedAtUtc: passed ? now().toISOString() : null,
    deploymentMetadataSource: 'Operator-verified Git/Vercel SHA and deployment ID; public runtime bytes checked against local dist, with the single recorded production course-cache declaration expectation for the service worker.',
    limitations: ['Public HTTP verification does not exercise authenticated practice or microphone behavior.',
      'The operator must independently verify the Vercel deployment ID maps to this Git SHA and production alias.'], checks };
}

export async function saveFoundationEvidence(report, root = ROOT) {
  if (!report?.passed || report.type !== 'foundation_public_verification' || report.productionAlias !== PRODUCTION_ORIGIN
    || !Number.isFinite(Date.parse(report.verifiedAtUtc)) || Date.parse(report.verifiedAtUtc) > Date.now()
    || !Array.isArray(report.checks) || !report.checks.length
    || report.checks.some(check => !check.pass)) throw new Error('Failed or incomplete verification cannot become foundation evidence.');
  parseVerificationArgs(['--git-sha', report.gitSha, '--deployment-id', report.deploymentId, '--build-id', report.buildId]);
  const path = join(root, FOUNDATION_EVIDENCE_PATH);
  const bytes = JSON.stringify(report, null, 2) + '\n';
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, bytes, { flag: 'wx' }); // Never silently reset Day0.
  return { evidencePath: 'evidence/foundation-release.json', evidenceHash: hash(bytes), verifiedAtUtc: report.verifiedAtUtc };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  if (process.argv.slice(2).includes('--help')) {
    console.log('Usage: node scripts/verify-seo-foundation.mjs --git-sha <40-hex> --deployment-id <dpl_ID> --build-id <build_ID> [--dist <directory>] [--write-evidence]');
  } else {
    try {
      const options = parseVerificationArgs(process.argv.slice(2));
      const report = await verifySeoFoundation(options);
      const evidence = options.writeEvidence && report.passed ? await saveFoundationEvidence(report) : null;
      console.log(JSON.stringify({ ...report, ...(evidence ? { releaseManifestEvidence: evidence } : {}) }, null, 2));
      if (!report.passed) process.exitCode = 1;
    } catch {
      console.error('Foundation verification failed. Check deployment inputs, local build, public checks and whether evidence already exists.');
      process.exitCode = 1;
    }
  }
}
