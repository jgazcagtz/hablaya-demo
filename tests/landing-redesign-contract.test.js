import { readFile } from 'node:fs/promises';
import { describe, it, expect } from 'vitest';
import { landingContract, sha256 } from '../scripts/lib/landing-contract.mjs';

const baseline = JSON.parse(await readFile(new URL('./fixtures/landing-seo-contract.json', import.meta.url), 'utf8'));
describe('landing redesign content isolation', () => {
  it('preserves every source copy run, SEO field, destination, image and locale key', async () => {
    expect(landingContract(await readFile('index.html', 'utf8'))).toEqual(baseline.landing);
  });
  it('keeps landing behavior and SEO release inputs unchanged during learner-app work', async () => {
    expect(Object.keys(baseline.protectedFilesLf)).toEqual(Object.keys(baseline.protectedFiles));
    for (const [path, hash] of Object.entries(baseline.protectedFilesLf)) {
      // The subsequent approved course/dashboard work changes app presentation
      // and adds learner locale keys. The homepage and SEO inputs stay frozen.
      if (path === 'app.html' || path === 'style.css' || path.startsWith('i18n/')) continue;
      // Git may normalize Windows line endings; every other byte stays frozen.
      expect(sha256((await readFile(path, 'utf8')).replace(/\r\n/g, '\n')), path).toBe(hash);
    }
    expect(await readFile('app.html', 'utf8')).toMatch(/name="robots"\s+content="noindex,\s*follow"/);
  });
  it('emits the same frozen content in production with one primary heading', async () => {
    const html = await readFile('dist/index.html', 'utf8');
    expect(landingContract(html)).toEqual(baseline.landing);
    expect([...html.matchAll(/<h1\b/g)]).toHaveLength(1);
    expect(html).toContain('aria-labelledby="hero-primary hero-context hero-purpose"');
  });
  it('loads the new stylesheet only on the homepage', async () => {
    const manifest = JSON.parse(await readFile('dist/asset-manifest.json', 'utf8'));
    expect(manifest.landingCss).toMatch(/^\/assets\/landing-[a-f0-9]+\.css$/);
    expect(await readFile('dist/index.html', 'utf8')).toContain(manifest.landingCss);
    for (const page of ['app.html', 'about.html', 'privacy.html', 'terms.html', 'blog/index.html', 'learn/es/index.html']) {
      expect(await readFile(`dist/${page}`, 'utf8'), page).not.toContain(manifest.landingCss);
    }
    const styles = await readFile(`dist${manifest.landingCss}`, 'utf8');
    expect(styles).toContain('#landing-home');
    expect(styles).not.toMatch(/https?:\/\//);
  });
});
