import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';

const read = (path) => readFileSync(path, 'utf8').replace(/\r\n/g, '\n');

describe('public mobile header and typography contracts', () => {
  it('defines the compact generated-page disclosure at the generator source', () => {
    const generator = read('scripts/generate-seo-content.mjs');

    expect(generator).toContain('class="blog-mobile-start"');
    expect(generator).toContain('data-analytics-surface="public_mobile_header"');
    expect(generator).toContain('data-public-menu-toggle');
    expect(generator).toContain('aria-expanded="false"');
    expect(generator).toContain('aria-haspopup="true"');
    expect(generator).toContain('data-public-menu data-open="false"');
    expect(generator).toContain('.blog-nav[data-open="true"] { display:grid; }');
    expect(generator).toContain('@media (max-width:640px)');
    expect(generator).toContain('.blog-bar { min-height:64px; align-items:center; flex-direction:row;');
    expect(generator).toContain('inset-inline-end:0;');
    expect(generator).toContain('min-height:44px');
    expect(generator).toContain('width:44px; height:44px');
  });

  it('keeps Bricolage on Latin pages and uses script-aware system stacks within supported weights', () => {
    const generator = read('scripts/generate-seo-content.mjs');

    expect(generator).toContain("--font-display:'Bricolage Grotesque',-apple-system");
    expect(generator).toContain("html:lang(ar) { --font-display:Tahoma,'Segoe UI',Arial,sans-serif;");
    expect(generator).toContain("html:lang(hi) { --font-display:'Nirmala UI','Kohinoor Devanagari',Mangal,system-ui,sans-serif;");
    expect(generator).toContain("html:lang(ru) { --font-display:'Segoe UI',Arial,system-ui,sans-serif;");
    expect(generator).toContain("html:lang(ja) { --font-display:'Yu Gothic UI','Hiragino Sans',Meiryo,system-ui,sans-serif;");
    expect(generator).toContain("html:lang(ko) { --font-display:'Malgun Gothic','Apple SD Gothic Neo',system-ui,sans-serif;");
    expect(generator).toContain("html:lang(zh) { --font-display:'Microsoft YaHei UI','PingFang SC','Noto Sans CJK SC',system-ui,sans-serif;");
    expect(generator).not.toMatch(/font-weight:\s*(?:8[1-9]\d|9\d{2})\b/);
  });

  it('gives Privacy and Terms the same mobile disclosure and public destinations', () => {
    for (const path of ['privacy.html', 'terms.html']) {
      const html = read(path);

      expect(html).toContain('class="brand-logo"');
      expect(html).toContain('class="legal-start-link"');
      expect(html).toContain('data-public-menu-toggle');
      expect(html).toContain('aria-controls="legal-public-menu"');
      expect(html).toContain('aria-expanded="false"');
      expect(html).toContain('id="legal-public-menu" class="legal-nav" data-public-menu data-open="false"');
      expect(html).toContain('href="/blog/es/"');
      expect(html).toContain('href="/learn/es/"');
      expect(html).toContain('href="/#ask-ai"');
      expect(html).toContain('data-public-theme-toggle');
      expect(html).toContain('@media (max-width: 640px)');
      expect(html).toContain('.bar { min-height: 64px; align-items: center; flex-direction: row;');
      expect(html).toContain('inset-inline-end: 0;');
      expect(html).not.toContain('.bar { align-items: flex-start; flex-direction: column; }');
    }
  });

  it('closes on Escape and outside pointer input while returning focus for keyboard dismissal', () => {
    const controller = read('app/head-seo.js');

    expect(controller).toContain("document.querySelectorAll('[data-public-menu-toggle]')");
    expect(controller).toContain("toggle.setAttribute('aria-expanded', String(open))");
    expect(controller).toContain("menu.setAttribute('data-open', String(open))");
    expect(controller).toContain("event.key !== 'Escape' || !isOpen()");
    expect(controller).toContain("document.addEventListener('pointerdown'");
    expect(controller).toContain('menu.contains(event.target) || toggle.contains(event.target)');
    expect(controller).toContain('toggle.focus({ preventScroll: true })');
    expect(controller).toContain("window.matchMedia('(max-width: 640px)')");
  });
});
