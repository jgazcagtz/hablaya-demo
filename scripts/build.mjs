// HablaYa production build.
//
// Source files remain readable at the repository root for the existing local
// development and fixture workflow. Production is emitted into dist/ with
// fingerprinted assets, bundled SPA route chunks, and a generated service
// worker. This keeps public URLs stable while allowing immutable caching.

import { build as esbuildBuild, transform as esbuildTransform } from 'esbuild';
import { transform as lightningTransform } from 'lightningcss';
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  cp,
  mkdir,
  readFile,
  readdir,
  rm,
  stat,
  writeFile,
} from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { basename, dirname, extname, join, relative, resolve, sep } from 'node:path';
import { promisify } from 'node:util';
import { splitCss } from './split-css.mjs';
import { createServiceWorker } from './service-worker.mjs';
import { emitLandingDictionaries } from './landing-i18n.mjs';
import { emitCourseV3Assets } from './emit-course-v3.mjs';
import { courseV3AccessPolicy } from '../lib/course-v3-access.js';
import { experienceReleaseEnabled } from '../lib/experience-release.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = join(__dirname, '..');
const DIST = join(ROOT, 'dist');
const ASSET_DIR = join(DIST, 'assets');
const WEB_AWESOME_ROOT = join(ROOT, 'node_modules', '@awesome.me', 'webawesome');
const execFileAsync = promisify(execFile);

const STATIC_DIRS = ['characters', 'fonts', 'icons', 'images', 'voice-clips'];
const STATIC_FILES = [
  '7c9e2a4f1b6d8c0e3f5a7b9d2c4e6f80.txt',
  'about.html',
  'editorial-methodology.html',
  'llms.txt',
  'manifest.json',
  'privacy.html',
  'product-testing.html',
  'robots.txt',
  'sitemap.xml',
  'terms.html',
];
const HEAD_SCRIPTS = [
  'acquisition-context.js',
  'head-admin.js',
  'head-app.js',
  'head-landing.js',
  'head-seo.js',
  'language-resolver.js',
];

function slash(path) {
  return path.split(sep).join('/');
}

function shortHash(contents) {
  return createHash('sha256').update(contents).digest('hex').slice(0, 12);
}

async function writeHashedAsset(logicalName, contents) {
  const ext = extname(logicalName);
  const stem = basename(logicalName, ext);
  const hash = shortHash(contents);
  const filename = `${stem}-${hash}${ext}`;
  await mkdir(ASSET_DIR, { recursive: true });
  await writeFile(join(ASSET_DIR, filename), contents);
  return `/assets/${filename}`;
}

async function generateSeoContent(manifestPath) {
  await execFileAsync(process.execPath, [join(ROOT, 'scripts', 'generate-seo-content.mjs')], {
    cwd: ROOT,
    windowsHide: true,
    maxBuffer: 1024 * 1024,
    env: { ...process.env, HABLAYA_ASSET_MANIFEST: manifestPath, HABLAYA_ASSET_MODE: 'source' },
  });
}

async function buildTailwindSource() {
  const inFile = join(ROOT, 'tailwind.css');
  const outFile = join(ROOT, 'tailwind.min.css');
  const cliFile = join(ROOT, 'node_modules', '@tailwindcss', 'cli', 'dist', 'index.mjs');
  await execFileAsync(process.execPath, [cliFile, '-i', inFile, '-o', outFile, '--minify'], {
    cwd: ROOT,
    windowsHide: true,
    maxBuffer: 1024 * 1024,
  });
  return readFile(outFile);
}

async function minifyCssFile(sourceFile, legacyOutput = null) {
  const css = await readFile(join(ROOT, sourceFile));
  const code = minifyCssContents(sourceFile, css);
  if (legacyOutput) await writeFile(join(ROOT, legacyOutput), code);
  return code;
}

function minifyCssContents(filename, css) {
  const { code } = lightningTransform({
    filename,
    code: Buffer.isBuffer(css) ? css : Buffer.from(css),
    minify: true,
    targets: { chrome: 100 << 16, firefox: 100 << 16, safari: 16 << 16 },
  });
  return code;
}

async function webAwesomeThemeCss() {
  // Bundle only Web Awesome's cascade layers, color tokens, and default
  // theme. `native.css` and `utilities.css` are intentionally excluded so a
  // component dependency cannot restyle HablaYa's existing HTML controls.
  const styleRoot = join(WEB_AWESOME_ROOT, 'dist', 'styles');
  const files = [
    'layers.css',
    'color/variants/brand.css',
    'color/variants/neutral.css',
    'color/variants/success.css',
    'color/variants/warning.css',
    'color/variants/danger.css',
    'color/palettes/base.css',
    'color/palettes/default.css',
    'themes/default.css',
  ];
  const sources = await Promise.all(files.map((file) => readFile(join(styleRoot, file), 'utf8')));
  return sources
    .map((source) => source.replace(/^\s*@import\s+url\([^\n]+\);\s*$/gmi, ''))
    .join('\n');
}

async function writeThirdPartyNotices() {
  const license = await readFile(join(WEB_AWESOME_ROOT, 'LICENSE.md'), 'utf8');
  await writeFile(
    join(DIST, 'THIRD_PARTY_NOTICES.txt'),
    `Web Awesome 3.2.1 (MIT)\nhttps://webawesome.com/\n\n${license.trim()}\n`,
  );
}

function siteRootResolver() {
  return {
    name: 'hablaya-site-root',
    setup(build) {
      build.onResolve({ filter: /^\/(?:app|i18n|lib)\// }, (args) => ({
        path: join(ROOT, args.path.slice(1)),
      }));
      build.onResolve({ filter: /^https:\/\// }, (args) => ({ path: args.path, external: true }));
    },
  };
}

async function bundleSpa(workletModuleUrl) {
  const result = await esbuildBuild({
    entryPoints: [join(ROOT, 'app', 'boot.js')],
    outdir: join(ASSET_DIR, 'app'),
    bundle: true,
    splitting: true,
    format: 'esm',
    platform: 'browser',
    target: ['es2020'],
    minify: true,
    sourcemap: false,
    define: {
      __HABLAYA_REALTIME_STT_WORKLET_URL__: JSON.stringify(workletModuleUrl),
    },
    legalComments: 'none',
    entryNames: '[name]-[hash]',
    chunkNames: 'chunks/[name]-[hash]',
    assetNames: 'media/[name]-[hash]',
    metafile: true,
    plugins: [siteRootResolver()],
    write: true,
  });
  const entry = Object.entries(result.metafile.outputs)
    .find(([, meta]) => meta.entryPoint && slash(meta.entryPoint).endsWith('app/boot.js'))?.[0];
  if (!entry) throw new Error('app_boot_bundle_missing');
  return {
    path: `/${slash(relative(DIST, resolve(ROOT, entry)))}`,
    metafile: result.metafile,
  };
}

async function bundleSingle(entryFile, outputStem, { bundle = true } = {}) {
  const outfile = join(ASSET_DIR, `${outputStem}.js`);
  const options = {
    entryPoints: [join(ROOT, entryFile)],
    outfile,
    bundle,
    format: 'esm',
    platform: 'browser',
    target: ['es2020'],
    minify: true,
    sourcemap: false,
    legalComments: 'none',
    plugins: [siteRootResolver()],
    write: true,
  };
  if (bundle) options.external = ['https://*'];
  await esbuildBuild(options);
  const code = await readFile(outfile);
  const finalPath = await writeHashedAsset(`${outputStem}.js`, code);
  await rm(outfile, { force: true });
  return finalPath;
}

// Landing entry with a code-split scroll-FX chunk: the cinematic layer is a
// lazily-imported ES module, so esbuild emits it as a separate hashed chunk
// fetched right after DOMContentLoaded — out of the initial landing payload
// (same lazy-loading pattern as landing-firebase).
async function bundleLandingSplit() {
  const result = await esbuildBuild({
    entryPoints: [join(ROOT, 'script.js')],
    outdir: ASSET_DIR,
    bundle: true,
    splitting: true,
    format: 'esm',
    platform: 'browser',
    target: ['es2020'],
    minify: true,
    sourcemap: false,
    legalComments: 'none',
    entryNames: 'landing-[hash]',
    chunkNames: 'chunks/[name]-[hash]',
    plugins: [siteRootResolver()],
    external: ['https://*'],
    metafile: true,
    write: true,
  });
  const outputs = Object.entries(result.metafile.outputs)
    .filter(([output]) => output.endsWith('.js'))
    .map(([output, meta]) => ({
      url: `/${slash(relative(DIST, resolve(output)))}`,
      isEntry: Boolean(meta.entryPoint) && slash(meta.entryPoint).endsWith('script.js'),
    }));
  const entry = outputs.find((output) => output.isEntry);
  const chunks = outputs.filter((output) => !output.isEntry).map((output) => output.url).sort();
  if (!entry || !chunks.length) throw new Error('landing_split_shape_missing');
  return { landingJs: entry.url, landingJsChunks: chunks };
}

async function bundleIife(entryFile, outputStem) {
  const outfile = join(ASSET_DIR, `${outputStem}.js`);
  await esbuildBuild({
    entryPoints: [join(ROOT, entryFile)],
    outfile,
    bundle: true,
    format: 'iife',
    platform: 'browser',
    target: ['es2020'],
    minify: true,
    sourcemap: false,
    legalComments: 'none',
    write: true,
  });
  const code = await readFile(outfile);
  const finalPath = await writeHashedAsset(`${outputStem}.js`, code);
  await rm(outfile, { force: true });
  return finalPath;
}

async function bundleOrderedHeadScripts(files, outputStem) {
  const sources = await Promise.all(files.map((file) => readFile(join(ROOT, file), 'utf8')));
  const result = await esbuildTransform(sources.join('\n'), {
    loader: 'js',
    target: 'es2020',
    minify: true,
    legalComments: 'none',
  });
  return writeHashedAsset(`${outputStem}.js`, result.code);
}

async function copyIfExists(source, target) {
  try {
    await stat(source);
  } catch {
    return;
  }
  await mkdir(dirname(target), { recursive: true });
  await cp(source, target, { recursive: true, force: true });
}

async function copyStaticTree() {
  await Promise.all(STATIC_DIRS.map((name) => copyIfExists(join(ROOT, name), join(DIST, name))));
  await Promise.all(STATIC_FILES.map((name) => copyIfExists(join(ROOT, name), join(DIST, name))));
  await copyIfExists(join(ROOT, 'blog'), join(DIST, 'blog'));
  await copyIfExists(join(ROOT, 'learn'), join(DIST, 'learn'));
  await mkdir(join(DIST, 'app'), { recursive: true });
  await Promise.all(HEAD_SCRIPTS.map((name) => copyIfExists(join(ROOT, 'app', name), join(DIST, 'app', name))));
  await mkdir(join(DIST, 'i18n'), { recursive: true });
  const localeFiles = (await readdir(join(ROOT, 'i18n'))).filter((name) => name.endsWith('.json'));
  await Promise.all(localeFiles.map((name) => copyIfExists(join(ROOT, 'i18n', name), join(DIST, 'i18n', name))));
}

function stripGoogleFonts(html) {
  return html
    .replace(/\s*<link rel="preconnect" href="https:\/\/fonts\.googleapis\.com">/g, '')
    .replace(/\s*<link rel="preconnect" href="https:\/\/fonts\.gstatic\.com" crossorigin>/g, '')
    .replace(/\s*<link href="https:\/\/fonts\.googleapis\.com\/css2[^>]+>/g, '');
}

function replaceStyles(html, manifest, family) {
  const surface = family === 'app' ? manifest.appCss : family === 'admin' ? manifest.adminCss : manifest.publicCss;
  const replaced = html
    .replace(/\s*<link rel="stylesheet" href="\/course-v3\.css(?:\?[^>]*)?">/g, '')
    .replace(/\s*<link rel="stylesheet" href="\/(?:fonts|icons|design-tokens|shared)(?:-[^"/]+)?\.css(?:\?[^>]*)?">/g, '')
    .replace(/<link rel="stylesheet" href="\/vendor\/fontawesome\/css\/all\.min\.css">/g,
      `<link rel="stylesheet" href="${manifest.iconsCss}">`)
    .replace(/<link rel="preload" href="\/tailwind\.min\.css[^>]+>\s*/g, '')
    .replace(/<link rel="preload" href="\/style\.min\.css[^>]+>\s*/g, '')
    .replace(/<link rel="stylesheet" href="\/tailwind\.min\.css[^>]+>/g, `<link rel="stylesheet" href="${manifest.tailwindCss}">`)
    .replace(/<link rel="stylesheet" href="\/style\.min\.css[^>]+>/g, `<link rel="stylesheet" href="${surface}">`)
    .replace(/<link rel="stylesheet" href="\/admin\.css[^>]+>/g, `<link rel="stylesheet" href="${surface}">`);
  const tailwindLink = `<link rel="stylesheet" href="${manifest.tailwindCss}">`;
  return replaced.replace(tailwindLink,
    `<link rel="stylesheet" href="${manifest.fontsCss}">\n    <link rel="stylesheet" href="${manifest.iconsCss}">\n    ${tailwindLink}\n    <link rel="stylesheet" href="${manifest.sharedCss}">`);
}

function transformEntryHtml(html, manifest, family) {
  let out = stripGoogleFonts(html).replace('<html ', `<html data-build-id="${manifest.buildId}" `);
  // These families load the shared acquisition helper first inside their
  // existing head bundle, avoiding another signed-out startup request.
  if (family === 'public' || family === 'app') {
    out = out.replace(/\s*<script src="\/?app\/acquisition-context\.js(?:\?[^>]*)?"><\/script>/g, '');
  }
  out = replaceStyles(out, manifest, family);
  out = out.replace(/\s*<link rel="modulepreload" href="\/app\/(?:boot|router|auth|api)\.js">/g, '');
  if (family === 'app') {
    out = out.replace(/<script src="\/?app\/language-resolver\.js(?:\?[^>]*)?"><\/script>\s*<script src="\/?app\/head-app\.js(?:\?[^>]*)?"><\/script>/g,
      `<script src="${manifest.appHeadJs}"></script>`);
  }
  if (family !== 'app') {
    out = out.replace(/<script src="\/?app\/language-resolver\.js(?:\?[^>]*)?"><\/script>/g, `<script src="${manifest.languageResolverJs}"></script>`);
  }
  out = out
    .replace(/<script src="\/?app\/head-landing\.js(?:\?[^>]*)?"><\/script>/g, `<script src="${manifest.headLandingJs}"></script>`)
    .replace(/<script src="\/?app\/head-admin\.js(?:\?[^>]*)?"><\/script>/g, `<script src="${manifest.headAdminJs}"></script>`)
    .replace(/<script src="\/?app\/head-seo\.js(?:\?[^>]*)?"><\/script>/g, `<script src="${manifest.headSeoJs}"></script>`);
  if (family === 'public') {
    out = out.replace(/<script defer src="\/?script(?:\.min)?\.js[^"]*"><\/script>/g, `<script defer src="${manifest.landingJs}"></script>`);
  } else if (family === 'app') {
    out = out.replace(/\s*<script src="\/app\/language-resolver\.js[^>]+><\/script>\s*<script src="\/app\/head-app\.js[^>]+><\/script>/g,
      `\n    <script src="${manifest.appHeadJs}"></script>`);
    out = out.replace(/<script type="module" src="\/app\/boot\.js"><\/script>/g, `<script type="module" src="${manifest.appJs}"></script>`);
  } else if (family === 'admin') {
    out = out.replace(/<script type="module" src="\/admin-dashboard\.js[^>]+><\/script>/g, `<script type="module" src="${manifest.adminJs}"></script>`);
  }
  return out;
}

async function transformHtmlTree(manifest) {
  const entryFamilies = new Map([
    ['index.html', 'public'],
    ['app.html', 'app'],
    ['admin.html', 'admin'],
    ['about.html', 'public'],
    ['editorial-methodology.html', 'public'],
    ['privacy.html', 'public'],
    ['product-testing.html', 'public'],
    ['terms.html', 'public'],
  ]);
  for (const [name, family] of entryFamilies) {
    let source = await readFile(join(ROOT, name), 'utf8');
    if (experienceReleaseEnabled() && name === 'index.html') {
      source = source.replace('<html ', '<html data-experience="next" ');
    }
    const transformed = transformEntryHtml(source, manifest, family);
    await writeFile(join(DIST, name), name === 'index.html'
      ? transformed.replace('href="/landing.css"', `href="${manifest.landingCss}"`)
      : transformed);
  }

  for (const familyDir of ['blog', 'learn']) {
    const root = join(DIST, familyDir);
    const queue = [root];
    while (queue.length) {
      const dir = queue.pop();
      for (const item of await readdir(dir, { withFileTypes: true })) {
        const full = join(dir, item.name);
        if (item.isDirectory()) queue.push(full);
        else if (item.name.endsWith('.html')) {
          const html = await readFile(full, 'utf8');
          await writeFile(full, transformEntryHtml(html, manifest, 'public'));
        }
      }
    }
  }
}

async function legacyLandingBundle() {
  const outfile = join(ROOT, 'script.min.js');
  await esbuildBuild({
    entryPoints: [join(ROOT, 'script.js')],
    outfile,
    bundle: false,
    minify: true,
    target: ['es2020'],
    legalComments: 'none',
    sourcemap: process.env.VERCEL ? false : 'linked',
    write: true,
  });
}

async function main() {
  console.log('[build] refreshing legacy local minified assets');
  const [tailwindCss, styleSource, courseV3Source, experienceSource] = await Promise.all([
    buildTailwindSource(),
    readFile(join(ROOT, 'style.css'), 'utf8'),
    readFile(join(ROOT, 'course-v3.css'), 'utf8'),
    readFile(join(ROOT, 'experience.css'), 'utf8'),
    legacyLandingBundle(),
  ]);
  const combinedStyleSource = `${styleSource}\n${courseV3Source}\n${experienceSource}`;
  const legacyStyleCss = minifyCssContents('style.css', `${styleSource}\n${experienceSource}`);
  await writeFile(join(ROOT, 'style.min.css'), legacyStyleCss);

  await rm(DIST, { recursive: true, force: true });
  await mkdir(ASSET_DIR, { recursive: true });
  const workletModuleUrl = await writeHashedAsset(
    'realtime-stt-worklet.js',
    await readFile(join(ROOT, 'app', 'lib', 'realtimeSttWorklet.js'), 'utf8'),
  );
  const surfaceCss = await splitCss(ROOT, combinedStyleSource);

  console.log('[build] bundling production JavaScript');
  const [spa, landingSplit, landingFirebaseJs, adminJs, appHeadJs, headLandingJs, headAdminJs, headSeoJs, languageResolverJs] = await Promise.all([
    bundleSpa(workletModuleUrl),
    bundleLandingSplit(),
    bundleIife('app/landing-firebase.js', 'landing-firebase'),
    bundleSingle('admin-dashboard.js', 'admin'),
    bundleOrderedHeadScripts(['app/acquisition-context.js', 'app/language-resolver.js', 'app/head-app.js'], 'app-head'),
    bundleOrderedHeadScripts(['app/acquisition-context.js', 'app/head-landing.js'], 'head-landing'),
    bundleSingle('app/head-admin.js', 'head-admin', { bundle: false }),
    bundleOrderedHeadScripts(['app/acquisition-context.js', 'app/head-seo.js'], 'head-seo'),
    bundleSingle('app/language-resolver.js', 'language-resolver', { bundle: false }),
  ]);

  console.log('[build] emitting fingerprinted CSS');
  const [adminCss, fontsCss, iconsCss, sharedTokenSource, webAwesomeCss] = await Promise.all([
    minifyCssFile('admin.css'),
    minifyCssFile('fonts.css'),
    minifyCssFile('icons.css'),
    readFile(join(ROOT, 'design-tokens.css'), 'utf8'),
    webAwesomeThemeCss(),
  ]);
  const sharedCss = minifyCssContents('shared.css', `${sharedTokenSource}\n${surfaceCss.sharedCss}`);
  const routeCss = {};
  for (const [route, css] of Object.entries(surfaceCss.routeCss || {})) {
    routeCss[route] = await writeHashedAsset(`${route}.css`, minifyCssContents(`${route}.css`, css));
  }
  const modeCss = {};
  for (const [route, modes] of Object.entries(surfaceCss.modeCss || {})) {
    modeCss[route] = {};
    for (const [mode, css] of Object.entries(modes || {})) {
      modeCss[route][mode] = await writeHashedAsset(
        `${route}-${mode}.css`,
        minifyCssContents(`${route}-${mode}.css`, css),
      );
    }
  }
  const appChunks = Object.keys(spa.metafile.outputs)
    .filter((output) => /[\\/]assets[\\/]app[\\/]chunks[\\/]/.test(output))
    .map((output) => `/${slash(relative(DIST, resolve(output)))}`)
    .sort();
  const emittedAssets = {
    landingCss: await writeHashedAsset('landing.css', await minifyCssFile('landing.css')),
    tailwindCss: await writeHashedAsset('tailwind.css', tailwindCss),
    fontsCss: await writeHashedAsset('fonts.css', fontsCss),
    iconsCss: await writeHashedAsset('icons.css', iconsCss),
    sharedCss: await writeHashedAsset('shared.css', sharedCss),
    publicCss: await writeHashedAsset('public.css', minifyCssContents('public.css', surfaceCss.publicCss)),
    appCss: await writeHashedAsset('app.css', minifyCssContents('app.css', `${webAwesomeCss}\n${surfaceCss.appCss}`)),
    routeCss,
    modeCss,
    adminCss: await writeHashedAsset('admin.css', adminCss),
    landingJs: landingSplit.landingJs,
    landingJsChunks: landingSplit.landingJsChunks,
    landingFirebaseJs,
    appJs: spa.path,
    realtimeSttWorkletJs: workletModuleUrl,
    appHeadJs,
    adminJs,
    headLandingJs,
    headAdminJs,
    headSeoJs,
    languageResolverJs,
    appChunks,
  };
  // The cache namespace must change for CSS-only releases as well as JS
  // changes. Every emitted URL is content-hashed, so hashing the complete
  // manifest payload makes the build identity sensitive to all JS/CSS assets.
  const manifest = {
    buildId: `build-${shortHash(JSON.stringify(emittedAssets))}`,
    ...emittedAssets,
  };
  await writeFile(join(DIST, 'asset-manifest.json'), JSON.stringify(manifest, null, 2));
  console.log('[build] generating SEO/static source output');
  await generateSeoContent(join(DIST, 'asset-manifest.json'));
  await copyStaticTree();
  await writeThirdPartyNotices();
  const courseV3Access = courseV3AccessPolicy();
  const courseV3Manifest = await emitCourseV3Assets(DIST, { access: courseV3Access });
  console.log(
    `[build] course v3 ${courseV3Manifest.mode}`,
    JSON.stringify(courseV3Manifest.counts),
  );
  const landingI18n = await emitLandingDictionaries({ root: ROOT, outputRoot: DIST });
  console.log('[build] compact landing dictionaries', JSON.stringify(landingI18n));
  await transformHtmlTree(manifest);
  await writeFile(join(DIST, 'sw.js'), createServiceWorker({
    manifest,
    buildId: manifest.buildId,
    mode: 'production',
    courseContentVersion: courseV3Manifest.cacheVersion || courseV3Manifest.contentVersion,
  }));
  await writeFile(join(ROOT, 'sw.js'), createServiceWorker({
    manifest: {
      appHtml: '/app.html',
      fontsCss: '/fonts.css',
      iconsCss: '/icons.css',
      tailwindCss: '/tailwind.min.css',
      sharedCss: '/design-tokens.css',
      appCss: '/style.min.css',
      routeCss: {},
      modeCss: {},
      appJs: '/app/boot.js',
      appHeadJs: '/app/head-app.js',
      realtimeSttWorkletJs: '/app/lib/realtimeSttWorklet.js',
    },
    buildId: 'dev',
    mode: 'development',
    courseContentVersion: courseV3Manifest.cacheVersion || courseV3Manifest.contentVersion,
  }));

  console.log('[build] production manifest');
  console.log(JSON.stringify(manifest, null, 2));
  console.log('[build] done');
}

main().catch((err) => {
  console.error('[build] fatal', err);
  process.exit(1);
});
