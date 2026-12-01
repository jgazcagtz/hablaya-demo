import { beforeAll, describe, expect, it } from 'vitest';
import { createHash } from 'node:crypto';
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { __cssOwnershipTest, splitCss } from '../scripts/split-css.mjs';
import { createServiceWorker } from '../scripts/service-worker.mjs';

function splitDigest(result) {
  return createHash('sha256').update(JSON.stringify(result)).digest('hex');
}

describe('CSS surface ownership', () => {
  let productionCss;
  let designTokens;
  let productionSplit;

  beforeAll(async () => {
    [productionCss, designTokens] = await Promise.all([
      readFile('style.css', 'utf8'),
      readFile('design-tokens.css', 'utf8'),
    ]);
    productionSplit = await splitCss(process.cwd(), productionCss);
  }, 120000);

  it('keeps marker-owned sentinels in the intended bundles', async () => {
    const css = `
      :root { --sentinel-shared: 1; }
      /* @surface:shared */
      .sentinel-shared-asset { color: purple; }
      /* @surface:public */
      .sentinel-public { color: red; }
      /* @surface:auto */
      .sentinel-auto { color: blue; }
      /* @surface:app */
      .sentinel-app { color: green; }
      /* @surface:auto */
    `;
    const result = await splitCss(process.cwd(), css);
    expect(result.sharedCss).toContain('.sentinel-shared-asset');
    expect(result.publicCss).not.toContain('.sentinel-shared-asset');
    expect(result.appCss).not.toContain('.sentinel-shared-asset');
    expect(result.publicCss).toContain('.sentinel-public');
    expect(result.publicCss).not.toContain('.sentinel-app');
    expect(result.appCss).toContain('.sentinel-app');
    expect(result.appCss).not.toContain('.sentinel-public');
    // Auto-owned shared rules retain their original cascade position in both
    // surface bundles; only explicit leading shared blocks are extracted.
    expect(result.publicCss).toContain('--sentinel-shared');
    expect(result.appCss).toContain('--sentinel-shared');
  });

  it('keeps the universal hidden contract in the shared production asset', async () => {
    const result = productionSplit;

    const universalHidden = /(?:^|\})\s*\[hidden\]\s*\{[^}]*display:\s*none\s*!important/s;
    expect(result.sharedCss).toMatch(universalHidden);
    expect(result.publicCss).not.toMatch(universalHidden);
    expect(result.appCss).not.toMatch(universalHidden);
  });

  it('keeps the screen-reader-only utility in the shared production asset', async () => {
    const result = productionSplit;
    const productionShared = `${designTokens}\n${result.sharedCss}`;
    const srOnly = productionShared.match(/\.sr-only\s*\{[^}]*\}/s)?.[0] || '';

    expect(srOnly).toContain('position: absolute');
    expect(srOnly).toContain('clip-path: inset(50%)');
    expect(srOnly).toContain('overflow: hidden');
    expect(result.sharedCss).not.toContain('.sr-only');
    expect(result.publicCss).not.toContain('.sr-only');
    expect(result.appCss).not.toContain('.sr-only');
  });

  it('keeps theme-aware brand images in the shared production asset', async () => {
    const result = productionSplit;
    const productionShared = `${designTokens}\n${result.sharedCss}`;

    expect(productionShared).toContain('.brand-logo-img');
    expect(productionShared).toContain('[data-theme="light"] .brand-logo-img');
    expect(productionShared).toContain('[data-theme="dark"] .brand-logo-img');
    expect(productionShared).toContain("hablaya-logo-light-512.webp");
    expect(productionShared).toContain("hablaya-logo-dark-512.webp");
    expect(result.publicCss).not.toContain('.brand-logo-img');
    expect(result.appCss).not.toContain('.brand-logo-img');
  });

  it('keeps the learner header logo constrained in the production app bundle', async () => {
    const result = productionSplit;
    const sharedBrandRule = designTokens.match(/\.brand-logo-img\s*\{[^}]*\}/s)?.[0] || '';
    const appBrandRule = result.appCss.match(/\.app-shell \.app-brand-logo\s*\{[^}]*\}/s)?.[0] || '';

    expect(sharedBrandRule).not.toMatch(/\bwidth\s*:\s*auto/);
    expect(sharedBrandRule).not.toMatch(/\bheight\s*:\s*auto/);
    expect(appBrandRule).toContain('width: 118px');
    expect(appBrandRule).toContain('height: auto');
    expect(appBrandRule).toContain('max-width: min(34vw, 118px)');
    expect(result.publicCss).not.toContain('.app-shell .app-brand-logo');
  });

  it('keeps reusable SVG icon primitives in the shared production asset', async () => {
    const result = productionSplit;
    const productionShared = `${designTokens}\n${result.sharedCss}`;

    expect(productionShared).toMatch(/\.svg-icon\s*\{[^}]*display:\s*inline-block[^}]*flex:\s*0 0 auto/s);
    expect(productionShared).toMatch(/\.lang-code-icon\s*\{[^}]*width:\s*1em[^}]*height:\s*1em/s);
    expect(result.publicCss).not.toMatch(/(?:^|})\s*\.svg-icon\s*\{/s);
    expect(result.appCss).not.toMatch(/(?:^|})\s*\.svg-icon\s*\{/s);
  });

  it('does not retain fixed line-range ownership logic', async () => {
    const source = await readFile('scripts/split-css.mjs', 'utf8');
    expect(source).not.toMatch(/forcedPublic|line\s*>=|source\s*ranges/i);
  });

  it('uses exact selector tokens instead of substring collisions', () => {
    const { corpusTokens, ownership } = __cssOwnershipTest;
    const publicCorpus = corpusTokens('persona-card');
    const appCorpus = corpusTokens('persona-card-shell');

    expect(ownership('.persona-card', publicCorpus, appCorpus)).toBe('public');
    expect(ownership('.persona-card-shell', publicCorpus, appCorpus)).toBe('app');
  });

  it('keeps production CSS identical when test fixtures are excluded by Vercel', async () => {
    const root = await mkdtemp(join(tmpdir(), 'hablaya-css-corpus-'));
    const css = `
      .app-shell .heat-1 { fill: rgba(102, 126, 234, 0.30); }
      .app-shell .heat-2 { fill: rgba(102, 126, 234, 0.55); }
      .app-shell .heat-3 { fill: rgba(102, 126, 234, 0.80); }
      .app-shell .heat-4 { fill: var(--brand-1); }
      .app-shell .image-quest-visual-emoji { font-size: clamp(2.25rem, 8vw, 5rem); }
      .app-shell .empty-state-inline { display: grid; }
      .app-shell .voice2-popover { display: grid; }
    `;

    try {
      await mkdir(join(root, 'app'), { recursive: true });
      await writeFile(join(root, 'app.html'), '<body class="app-shell"></body>', 'utf8');
      await writeFile(join(root, 'app', 'runtime.js'), `
        export const heatClass = (level) => \`heat-\${level}\`;
        export const visualClass = (name) => \`\${name}-emoji\`;
        export const emptyClass = (variant) => \`empty-state-\${variant}\`;
      `, 'utf8');

      const withoutTests = await splitCss(root, css);
      await mkdir(join(root, 'tests'), { recursive: true });
      await writeFile(
        join(root, 'tests', 'voice2-layout-fixture.html'),
        '<div class="voice2-popover"></div>',
        'utf8',
      );
      const withIgnoredTests = await splitCss(root, css);

      expect(splitDigest(withIgnoredTests)).toBe(splitDigest(withoutTests));
      expect(withIgnoredTests).toEqual(withoutTests);
      expect(withoutTests.appCss).toContain('.app-shell .heat-1');
      expect(withoutTests.appCss).toContain('.app-shell .heat-4');
      expect(withoutTests.appCss).toContain('.app-shell .image-quest-visual-emoji');
      expect(withoutTests.appCss).toContain('.app-shell .empty-state-inline');

      const allCss = [
        withoutTests.appCss,
        ...Object.values(withoutTests.routeCss),
        ...Object.values(withoutTests.modeCss).flatMap((modes) => Object.values(modes)),
      ].join('\n');
      expect(allCss).not.toContain('.voice2-popover');
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it('keeps reduced-motion protection in shared and surface-owned output', async () => {
    const result = productionSplit;
    const modeCss = Object.values(result.modeCss || {})
      .flatMap((modes) => Object.values(modes || {}));
    const learnerCss = `${result.appCss}\n${Object.values(result.routeCss).join('\n')}\n${modeCss.join('\n')}`;

    expect(designTokens).toMatch(/@media \(prefers-reduced-motion: reduce\)[\s\S]*\*\s*,\s*\*::before\s*,\s*\*::after/);
    expect(designTokens).toMatch(/animation-duration:\s*0\.01ms\s*!important/);
    expect(result.publicCss).toMatch(/@media \(prefers-reduced-motion: reduce\)[\s\S]*\.promo-icon/);
    expect(learnerCss).toMatch(/@media \(prefers-reduced-motion: reduce\)[\s\S]*\.app-shell \*/);
    expect(learnerCss).toContain('.cinema-aura');
  });

  it('keeps Voice persona foundations in the Talk Voice mode asset and out of public CSS', async () => {
    const result = productionSplit;
    const talk = result.modeCss.talk.voice;

    expect(talk).toMatch(/\.voice2-shell \.persona-carousel-track\s*\{[^}]*display:\s*flex[^}]*scroll-snap-type:\s*x mandatory/s);
    expect(talk).toMatch(/\.voice2-shell \.persona-card\s*\{[^}]*flex:\s*0 0 auto[^}]*display:\s*grid[^}]*scroll-snap-align:\s*center/s);
    expect(talk).toMatch(/\.voice2-shell \.persona-card-portrait\s*\{[^}]*position:\s*relative[^}]*overflow:\s*hidden/s);
    expect(talk).toMatch(/\.voice2-shell \.persona-card-fallback\s*\{[^}]*display:\s*flex/s);
    expect(talk).toMatch(/@media \(max-width:\s*480px\)[\s\S]*\.voice2-shell \.persona-card/);
    expect(result.publicCss).not.toContain('.voice2-shell .persona-card');
    expect(result.publicCss).not.toContain('.voice2-shell .persona-carousel');
  });

  it('splits Talk text and Voice foundations into independent mode assets', async () => {
    const css = `
      .cinema-stage { display: grid; isolation: isolate; }
      .cinema-portrait-wrap { position: relative; aspect-ratio: 4 / 5; }
      .voice2-shell .cinema-waveform { position: absolute; }
      .chat-shell { display: grid; }
      .conv-list { overflow: auto; }
      .talk-shell { min-width: 0; }
      .practice-shell { display: grid; }
    `;
    const result = await splitCss(process.cwd(), css);

    expect(result.modeCss.talk.voice).toContain('.cinema-stage');
    expect(result.modeCss.talk.voice).toContain('.cinema-portrait-wrap');
    expect(result.modeCss.talk.voice).toContain('.voice2-shell .cinema-waveform');
    expect(result.modeCss.talk.text).toContain('.chat-shell');
    expect(result.modeCss.talk.text).toContain('.conv-list');
    expect(result.routeCss.talk).toContain('.talk-shell');
    expect(result.routeCss.talk).not.toContain('.chat-shell');
    expect(result.routeCss.talk).not.toContain('.cinema-stage');
    expect(result.routeCss.practice).not.toContain('.cinema-stage');
    expect(result.routeCss.practice).toContain('.practice-shell');
    expect(result.appCss).not.toContain('.cinema-stage');
    expect(result.appCss).not.toContain('.chat-shell');
  });

  it('keeps mixed global and route alternatives in the base app stylesheet', async () => {
    const result = await splitCss(process.cwd(), `
      body.app-shell :where(input, select, textarea, .composer-input) { max-width: 100%; }
      body.app-shell :where(.glass, .home-card, .conv-list, .caption-stream) { border: 1px solid; }
      body.app-shell :where(.chat-topbar, .composer) { min-width: 0; }
      body.app-shell .composer-input { resize: none; }
    `);

    expect(result.appCss).toContain(':where(input, select, textarea, .composer-input)');
    expect(result.appCss).toContain(':where(.glass, .home-card, .conv-list, .caption-stream)');
    expect(result.modeCss.talk.text).toContain(':where(.chat-topbar, .composer)');
    expect(result.modeCss.talk.text).toContain('.composer-input { resize: none; }');
    expect(result.modeCss.talk.text).not.toContain(':where(input, select, textarea, .composer-input)');
    expect(result.routeCss.today).not.toContain(':where(.glass, .home-card, .conv-list, .caption-stream)');
  });

  it('keeps the Settings label contrast guard stronger than the late-loaded You route default', () => {
    const youCss = productionSplit.routeCss.you;
    const legacyRule = youCss.indexOf('.app-shell .settings-field > span');
    const semanticGuard = youCss.indexOf('body.app-shell .settings-shell .settings-field > span');

    expect(legacyRule).toBeGreaterThanOrEqual(0);
    expect(semanticGuard).toBeGreaterThan(legacyRule);
    expect(youCss.slice(semanticGuard)).toMatch(/color:\s*var\(--hy-color-text/);
  });

  it('keeps generic Lesson selectors out of the initial app stylesheet', async () => {
    const result = await splitCss(process.cwd(), `
      .lesson-step { display: grid; }
      .lesson-v3-shell { min-width: 0; }
      .app-topbar { position: sticky; }
    `);

    expect(result.routeCss.lesson).toContain('.lesson-step');
    expect(result.routeCss.lesson).toContain('.lesson-v3-shell');
    expect(result.appCss).not.toContain('.lesson-step');
    expect(result.appCss).toContain('.app-topbar');
  });

  it('precaches the production manifest and every route stylesheet', () => {
    const routeCss = {
      today: '/assets/today-a1.css',
      talk: '/assets/talk-b2.css',
      practice: '/assets/practice-c3.css',
    };
    const modeCss = {
      talk: {
        text: '/assets/talk-text-d4.css',
        voice: '/assets/talk-voice-e5.css',
      },
    };
    const manifest = {
      appHtml: '/app.html',
      sharedCss: '/assets/shared.css',
      appCss: '/assets/app.css',
      routeCss,
      modeCss,
    };
    const production = createServiceWorker({ manifest, buildId: 'test', mode: 'production' });
    const development = createServiceWorker({ manifest, buildId: 'test', mode: 'development' });
    const productionPrecache = JSON.parse(production.match(/const PRECACHE = (\[[\s\S]*?\]);/)?.[1] || '[]');
    const developmentPrecache = JSON.parse(development.match(/const PRECACHE = (\[[\s\S]*?\]);/)?.[1] || '[]');

    expect(productionPrecache).toContain('/asset-manifest.json');
    expect(productionPrecache).toEqual(expect.arrayContaining(Object.values(routeCss)));
    expect(productionPrecache).toEqual(expect.arrayContaining(Object.values(modeCss.talk)));
    expect(production).toContain("url.pathname === '/asset-manifest.json'");
    expect(developmentPrecache).not.toContain('/asset-manifest.json');
  });

  it('derives the production build identity from all emitted assets', async () => {
    const source = await readFile('scripts/build.mjs', 'utf8');

    expect(source).toContain("shortHash(JSON.stringify(emittedAssets))");
    expect(source).not.toContain("shortHash(JSON.stringify(spa.metafile))");
    expect(source).toContain('modeCss');
    expect(source).toContain('writeThirdPartyNotices');
  });

  it('treats production route CSS failures as retryable', async () => {
    const source = await readFile('app/router.js', 'utf8');

    expect(source).toContain('usesProductionSplitCss');
    expect(source).toContain("route_css_manifest_failed");
    expect(source).toContain("route_css_missing");
    expect(source).toContain("route_css_load_failed");
    expect(source).toContain('_loadedRouteCss.delete(href)');
    expect(source).toContain('_assetManifestPromise = null');
    expect(source).toContain("label: t('common.retry')");
    expect(source).toContain('duration: 0');
  });
});
