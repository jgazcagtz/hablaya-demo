import { readFile, readdir, stat } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { dirname, join, normalize, resolve } from 'node:path';
import { gzipSync } from 'node:zlib';

const ROOT = resolve(process.cwd());
const DIST = join(ROOT, 'dist');
const KIB = 1024;
const manifest = JSON.parse(await readFile(join(DIST, 'asset-manifest.json'), 'utf8'));
const failures = [];
const { buildId: manifestBuildId, ...emittedAssets } = manifest;
const expectedBuildId = `build-${createHash('sha256')
  .update(JSON.stringify(emittedAssets))
  .digest('hex')
  .slice(0, 12)}`;
if (manifestBuildId !== expectedBuildId) {
  failures.push(`buildId ${manifestBuildId || '(missing)'} does not fingerprint every emitted asset`);
}

const requiredManifestFields = [
  'tailwindCss', 'fontsCss', 'iconsCss', 'sharedCss', 'publicCss', 'appCss', 'adminCss',
  'landingJs', 'appJs', 'appHeadJs', 'adminJs', 'headLandingJs', 'headAdminJs',
  'headSeoJs', 'languageResolverJs',
];
for (const field of requiredManifestFields) {
  if (!manifest[field]) failures.push(`asset manifest missing ${field}`);
}
if (!Array.isArray(manifest.appChunks)) failures.push('asset manifest missing appChunks');
if (!manifest.routeCss || typeof manifest.routeCss !== 'object') failures.push('asset manifest missing routeCss');
if (!manifest.modeCss || typeof manifest.modeCss !== 'object') failures.push('asset manifest missing modeCss');

function distPath(url) {
  return join(DIST, String(url).replace(/^\//, '').split('?')[0]);
}

async function compressedBytes(url) {
  return gzipSync(await readFile(distPath(url))).length;
}

async function assetBudget(name, url, maxKib) {
  const bytes = await compressedBytes(url);
  const pass = bytes <= maxKib * KIB;
  if (!pass) failures.push(`${name} is ${(bytes / KIB).toFixed(1)} KiB gzip (budget ${maxKib} KiB)`);
  return { name, url, gzipBytes: bytes, budgetBytes: maxKib * KIB, pass };
}

function staticImports(source) {
  return [...source.matchAll(/(?:import|export)\s*(?:[^'\"]*?from\s*)?[\"']([^\"']+)[\"']/g)]
    .map((match) => match[1])
    .filter((value) => value.startsWith('.'));
}

async function staticModuleGraph(entryUrl) {
  const seen = new Set();
  async function visit(file) {
    const absolute = normalize(file);
    if (seen.has(absolute)) return;
    seen.add(absolute);
    const source = await readFile(absolute, 'utf8');
    for (const child of staticImports(source)) await visit(resolve(dirname(absolute), child));
  }
  await visit(distPath(entryUrl));
  return seen;
}

async function htmlFiles(root) {
  const output = [];
  const queue = [root];
  while (queue.length) {
    const current = queue.pop();
    for (const entry of await readdir(current, { withFileTypes: true })) {
      const full = join(current, entry.name);
      if (entry.isDirectory()) queue.push(full);
      else if (entry.name.endsWith('.html')) output.push(full);
    }
  }
  return output;
}

async function exists(url) {
  try {
    await stat(distPath(url));
    return true;
  } catch {
    return false;
  }
}

const assets = await Promise.all([
  assetBudget('shared CSS', manifest.sharedCss, 15),
  assetBudget('public CSS', manifest.publicCss, 75),
  assetBudget('learner-app CSS', manifest.appCss, 78),
  assetBudget('app bootstrap', manifest.appJs, 45),
]);
const routeCssBudgets = await Promise.all(Object.entries(manifest.routeCss || {})
  .map(([route, url]) => assetBudget(`${route} route CSS`, url, 20)));
const modeCssEntries = Object.entries(manifest.modeCss || {})
  .flatMap(([route, modes]) => Object.entries(modes || {})
    .map(([mode, url]) => [`${route}:${mode}`, url]));
const modeCssBudgets = await Promise.all(modeCssEntries
  .map(([mode, url]) => assetBudget(`${mode} mode CSS`, url, 20)));
const initialLearnerCssBytes = await compressedBytes(manifest.tailwindCss)
  + await compressedBytes(manifest.sharedCss)
  + await compressedBytes(manifest.appCss);
const initialLearnerCssPass = initialLearnerCssBytes <= 60 * KIB;
if (!initialLearnerCssPass) failures.push(`initial learner CSS is ${(initialLearnerCssBytes / KIB).toFixed(1)} KiB gzip (budget 60 KiB)`);

const swSource = await readFile(join(DIST, 'sw.js'), 'utf8');
if (/ASSET_V|v235|fonts\.googleapis|fontawesome/i.test(swSource)) {
  failures.push('generated service worker contains stale manual-version or external-font references');
}
const precacheMatch = swSource.match(/const PRECACHE = (\[[\s\S]*?\]);/);
if (!precacheMatch) throw new Error('generated_service_worker_precache_missing');
const precache = JSON.parse(precacheMatch[1]);
const requiredCssPrecache = [
  '/asset-manifest.json',
  ...Object.values(manifest.routeCss || {}),
  ...modeCssEntries.map(([, url]) => url),
];
for (const url of requiredCssPrecache) {
  if (!precache.includes(url)) failures.push(`service-worker precache missing ${url}`);
}
let precacheGzipBytes = 0;
for (const url of precache) precacheGzipBytes += await compressedBytes(url);
const precachePass = precacheGzipBytes <= 750 * KIB;
if (!precachePass) failures.push(`service-worker precache is ${(precacheGzipBytes / KIB).toFixed(1)} KiB compressed (budget 750 KiB)`);

const bootGraph = await staticModuleGraph(manifest.appJs);
const signedOutJsRequests = bootGraph.size + 1; // ordered app-head script
const jsRequestPass = signedOutJsRequests <= 7;
if (!jsRequestPass) failures.push(`signed-out app shell uses ${signedOutJsRequests} first-party JS requests (budget 7)`);

const landingHtml = await readFile(join(DIST, 'index.html'), 'utf8');
const landingCore = [
  '/index.html',
  manifest.fontsCss,
  manifest.iconsCss,
  manifest.tailwindCss,
  manifest.sharedCss,
  manifest.publicCss,
  manifest.landingJs,
  manifest.headLandingJs,
  manifest.languageResolverJs,
  ...(manifest.landingCss ? [manifest.landingCss] : []),
  '/fonts/bricolage-grotesque-latin-var.woff2',
  // The homepage uses inline SVG icons. Count the icon font only if used.
  ...(/class="[^"]*\bfa(?:s|r|b|-solid|-regular|-brands)?\b/.test(landingHtml)
    ? ['/fonts/hablaya-icons-solid.woff2'] : []),
  '/icons/responsive/hablaya-logo-light-256.webp',
  '/images/responsive/landing-human-moment-640.avif',
];
let landingInitialBytes = 0;
for (const url of landingCore) landingInitialBytes += await compressedBytes(url);
const compactLocaleDir = join(DIST, 'i18n', 'landing');
const compactLocaleFiles = await readdir(compactLocaleDir);
const compactLocaleGzipBytes = Math.max(...await Promise.all(compactLocaleFiles
  .filter((name) => name.endsWith('.json'))
  .map((name) => compressedBytes(`/i18n/landing/${name}`))));
landingInitialBytes += compactLocaleGzipBytes;
const landingPass = landingInitialBytes <= 250 * KIB;
if (!landingPass) failures.push(`landing initial first-party estimate is ${(landingInitialBytes / KIB).toFixed(1)} KiB (budget 250 KiB)`);

const appCore = [
  '/app.html',
  manifest.appHeadJs,
  manifest.fontsCss,
  manifest.iconsCss,
  manifest.tailwindCss,
  manifest.sharedCss,
  manifest.appCss,
  '/fonts/bricolage-grotesque-latin-var.woff2',
  '/fonts/hablaya-icons-solid.woff2',
];
let signedOutTransferBytes = 0;
for (const url of appCore) signedOutTransferBytes += await compressedBytes(url);
for (const file of bootGraph) signedOutTransferBytes += gzipSync(await readFile(file)).length;
const signedOutTransferPass = signedOutTransferBytes <= 250 * KIB;
if (!signedOutTransferPass) failures.push(`signed-out app shell estimate is ${(signedOutTransferBytes / KIB).toFixed(1)} KiB (budget 250 KiB)`);

// The legacy shell estimate excludes fetched locale data. Report and gate the
// complete locale path, including the English fallback for other UI languages.
const englishLocaleBytes = await compressedBytes('/i18n/en.json');
const localeFiles = (await readdir(join(DIST, 'i18n'))).filter((name) => name.endsWith('.json'));
const fullLocaleBytes = await Promise.all(localeFiles.map(async (name) => ({
  locale: name.slice(0, -5),
  gzipBytes: await compressedBytes(`/i18n/${name}`) + (name === 'en.json' ? 0 : englishLocaleBytes),
})));
const maximumLocaleBytes = Math.max(...fullLocaleBytes.map((locale) => locale.gzipBytes));
const localizedShellBytes = signedOutTransferBytes + maximumLocaleBytes;
if (localizedShellBytes > 320 * KIB) failures.push(`localized shell is ${(localizedShellBytes / KIB).toFixed(1)} KiB gzip (budget 320 KiB)`);

const chunkFor = (prefix) => (manifest.appChunks || []).find((url) => url.split('/').pop().startsWith(`${prefix}-`));
const authenticatedRoutes = [];
for (const mode of ['voice', 'text']) {
  const graph = new Set(bootGraph);
  const components = mode === 'voice' ? ['voice2', 'dropdown'] : ['chat', 'drawer', 'dialog'];
  for (const prefix of ['router', 'talk', ...components]) {
    const entry = chunkFor(prefix);
    if (!entry) { failures.push(`authenticated ${mode} graph missing ${prefix} entry`); continue; }
    for (const file of await staticModuleGraph(entry)) graph.add(file);
  }
  let javascriptBytes = 0;
  for (const file of graph) javascriptBytes += gzipSync(await readFile(file)).length;
  const cssBytes = initialLearnerCssBytes
    + await compressedBytes(manifest.routeCss.talk)
    + await compressedBytes(manifest.modeCss.talk[mode]);
  // 224 KiB (raised from 223 in 2026-11-29): voice-outage remediation wiring.
  // The TTS-budget degradation ENGINE (guard, device-voice player, toasts)
  // lives in a dynamic chunk (app/lib/browserTts.js) and is NOT counted here;
  // the raise covers only the mandatory static wiring: the 429 → degraded
  // window dispatch in prepareTargetSegment, parity callbacks so captions and
  // heard-text receipts keep working, the ≥500 ms prime data URI (replaces the
  // 0.5 ms one that dead-ended iOS activation), the elementDirect activation
  // contract, and the build/iosVersion telemetry fields. main was 535 B under
  // the 223 cap, which cannot absorb that wiring; everything movable moved.
  // 223 KiB (raised from 222 in 2026-11-28): mobile-voice work — iOS
  // silent-switch playback routing, buffered-client first-audio budget,
  // deaf-recognizer failover, lifecycle parking + wake lock, device
  // telemetry, scribe-v3 rollout plumbing. Paid for by moving composer-only
  // recognition helpers (speechRecognition.js) and the chat-only DOM word
  // tokenizer (wordTokenInteraction.js) out of the voice graph, plus deleting
  // dead exports (canUseTtsWebSocket, legacy courseContext aliases). The
  // remaining delta is reachable recovery code; the cap moves the minimum
  // amount (rollup tree-shakes unreferenced code, so only graph moves count).
  // 222 KiB (raised from 220 in 2026-10-31): the Talk voice graph absorbed the
  // scroller-aware bottombar auto-hide (capture-phase document listener +
  // per-view re-baselining) and the accumulated i18n/goals key payload that
  // rides in the boot chunk.
  const voiceCriticalJsBudgetKib = 224;
  const pass = javascriptBytes <= voiceCriticalJsBudgetKib * KIB;
  if (!pass) failures.push(`Talk ${mode} critical JS is ${(javascriptBytes / KIB).toFixed(1)} KiB gzip (budget ${voiceCriticalJsBudgetKib} KiB)`);
  authenticatedRoutes.push({ mode, javascriptBytes, javascriptBudgetBytes: voiceCriticalJsBudgetKib * KIB, javascriptRequests: graph.size, cssBytes, maximumLocaleBytes, pass });
}

// The games route chunk is the arcade's growth surface (view + gameSfx
// leaf). Shared boot-level modules live in their own chunks and are covered
// by the Talk budget, so this budgets the games chunk file itself —
// 25.1 KiB gzip after the dead-code purge, with ~25 KiB of headroom.
const gamesEntry = chunkFor('games');
let gamesGraphBytes = 0;
let gamesGraphPass = true;
if (!gamesEntry) {
  failures.push('games graph missing games entry');
  gamesGraphPass = false;
} else {
  gamesGraphBytes = await compressedBytes(gamesEntry);
  const gamesJsBudgetKib = 50;
  gamesGraphPass = gamesGraphBytes <= gamesJsBudgetKib * KIB;
  if (!gamesGraphPass) failures.push(`Games critical JS is ${(gamesGraphBytes / KIB).toFixed(1)} KiB gzip (budget ${gamesJsBudgetKib} KiB)`);
}

const forbidden = [];
const missingAssets = new Set();
for (const file of await htmlFiles(DIST)) {
  const html = await readFile(file, 'utf8');
  if (/fonts\.googleapis\.com|fonts\.gstatic\.com|fontawesome/i.test(html)) {
    forbidden.push(file.slice(DIST.length + 1).replaceAll('\\', '/'));
  }
  const attributes = [...html.matchAll(/\b(?:src|href|srcset)="([^"]+)"/g)].map((match) => match[1]);
  for (const attribute of attributes) {
    for (const candidate of attribute.split(',').map((part) => part.trim().split(/\s+/)[0])) {
      const url = candidate.split('#')[0].split('?')[0];
      if (!url.startsWith('/') || !/\.(?:avif|css|html|ico|jpe?g|js|json|png|svg|webp|woff2)$/i.test(url)) continue;
      if (!await exists(url)) missingAssets.add(url);
    }
  }
}
if (forbidden.length) failures.push(`external font references remain in: ${forbidden.join(', ')}`);
if (missingAssets.size) failures.push(`missing built assets: ${[...missingAssets].join(', ')}`);

const sourceHtmlRoots = [
  join(ROOT, 'index.html'), join(ROOT, 'app.html'), join(ROOT, 'admin.html'),
  join(ROOT, 'privacy.html'), join(ROOT, 'terms.html'), join(ROOT, 'blog'), join(ROOT, 'learn'),
];
const sourceForbidden = [];
for (const file of sourceHtmlRoots) {
  const files = (await stat(file)).isDirectory() ? await htmlFiles(file) : [file];
  for (const htmlFile of files) {
    const source = await readFile(htmlFile, 'utf8');
    if (/fonts\.googleapis|fonts\.gstatic|vendor\/fontawesome|\bv235\b/i.test(source)) {
      sourceForbidden.push(htmlFile.slice(ROOT.length + 1).replaceAll('\\', '/'));
    }
  }
}
if (sourceForbidden.length) failures.push(`source HTML contains stale asset references: ${sourceForbidden.join(', ')}`);

const report = {
  generatedAt: new Date().toISOString(),
  buildId: manifest.buildId,
  assets,
  cssDelivery: {
    initialLearnerCssBytes,
    initialLearnerCssBudgetBytes: 60 * KIB,
    initialLearnerCssPass,
    routes: routeCssBudgets,
    modes: modeCssBudgets,
  },
  serviceWorker: {
    entries: precache.length,
    compressedBytes: precacheGzipBytes,
    budgetBytes: 750 * KIB,
    pass: precachePass,
  },
  startup: {
    landingEstimateScope: 'First-party desktop 1x estimate, including head scripts and hero AVIF; excludes consent-dependent third parties and below-fold lazy images. This is not a field CWV measurement.',
    landingCore,
    landingInitialBytes,
    compactLocaleGzipBytes,
    landingBudgetBytes: 250 * KIB,
    landingPass,
    signedOutJsRequests,
    signedOutJsRequestBudget: 7,
    jsRequestPass,
    signedOutTransferBytes,
    signedOutTransferBudgetBytes: 250 * KIB,
    signedOutTransferPass,
    routeChunks: manifest.appChunks?.length || 0,
    localizedShellBytes,
    localizedShellBudgetBytes: 320 * KIB,
    locales: fullLocaleBytes,
    authenticatedRoutes,
    gamesRoute: {
      entry: gamesEntry,
      javascriptBytes: gamesGraphBytes,
      javascriptBudgetBytes: 50 * KIB,
      pass: gamesGraphPass,
    },
  },
  interactionBudgets: {
    evidence: 'Targets only; byte checks do not measure interaction latency.',
    clickFeedbackP95Ms: 100,
    overlayPaintP95Ms: 200,
    warmRouteShellP95Ms: 300,
    inpP75Ms: 200,
    lcpP75Ms: 2500,
    clsP75: 0.1,
  },
  externalFonts: { pass: forbidden.length === 0, files: forbidden },
  assetReferences: { pass: missingAssets.size === 0, missing: [...missingAssets] },
  pass: failures.length === 0,
  failures,
};

await import('node:fs/promises').then(({ writeFile }) =>
  writeFile(join(DIST, 'performance-budget-report.json'), JSON.stringify(report, null, 2)));
console.log(JSON.stringify(report, null, 2));
if (failures.length) process.exitCode = 1;
