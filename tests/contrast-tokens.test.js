import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const css = () => readFileSync('style.css', 'utf8');
const adminCss = () => readFileSync('admin.css', 'utf8');
const designTokens = () => readFileSync('design-tokens.css', 'utf8');
const seoGenerator = () => readFileSync('scripts/generate-seo-content.mjs', 'utf8');
const privacy = () => readFileSync('privacy.html', 'utf8');

function hexToRgb(hex) {
  const clean = hex.replace('#', '');
  return [
    parseInt(clean.slice(0, 2), 16),
    parseInt(clean.slice(2, 4), 16),
    parseInt(clean.slice(4, 6), 16),
  ];
}

function channel(value) {
  const srgb = value / 255;
  return srgb <= 0.03928 ? srgb / 12.92 : ((srgb + 0.055) / 1.055) ** 2.4;
}

function luminance(hex) {
  const [r, g, b] = hexToRgb(hex).map(channel);
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrast(a, b) {
  const [lighter, darker] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (lighter + 0.05) / (darker + 0.05);
}

describe('app contrast tokens', () => {
  it('keeps public text-on-action tokens AA-safe', () => {
    const source = css();
    const stops = ['#3657d8', '#0e7490', '#be185d'];

    expect(source).toContain('--public-action-bg: var(--legacy-color-3657d8);');
    expect(source).toContain('--public-action-bg-2: var(--legacy-color-0e7490);');
    expect(source).toContain('--public-action-bg-3: var(--legacy-color-be185d);');
    expect(source).toContain('--public-action-gradient: linear-gradient(135deg, var(--public-action-bg), var(--public-action-bg-2) 48%, var(--public-action-bg-3));');
    for (const stop of stops) {
      expect(contrast('#ffffff', stop)).toBeGreaterThanOrEqual(4.5);
    }
    expect(source).toMatch(/\.skip-link\s*{[^}]*background:\s*var\(--public-action-bg,\s*var\(--legacy-color-3657d8\)\)/s);
    expect(source).toMatch(/\.btn\.primary\s*{[^}]*background:\s*var\(--public-action-gradient/s);
    expect(source).toMatch(/\.btn\.btn-glow\s*{[^}]*background:\s*var\(--public-action-gradient,\s*var\(--grad-aurora\)\)/s);
    expect(source).toMatch(/\.btn\.btn-glow::before\s*{[^}]*background:\s*var\(--public-action-gradient,\s*var\(--grad-aurora\)\)/s);
    expect(source).toMatch(/\.lang-card-pill\s*{[^}]*background:\s*var\(--public-action-gradient\)/s);
    expect(source).toMatch(/\.personas \.persona-pill\s*{[^}]*background:\s*var\(--public-action-gradient\)/s);
    expect(source).toMatch(/\.personas \.persona-tag\s*{[^}]*color:\s*var\(--public-chip-text\)/s);
    expect(contrast('#3657d8', '#ffffff')).toBeGreaterThanOrEqual(4.5);
    expect(contrast('#c7d2fe', '#1e293b')).toBeGreaterThanOrEqual(4.5);
  });

  it('keeps public final CTA glow text readable before hover', () => {
    const source = css();

    expect(source).toMatch(/body:not\(\.app-shell\) \.cta-2026 \.btn\.btn-glow\s*{[^}]*color:\s*var\(--legacy-color-4338ca\);[^}]*text-shadow:\s*none;/s);
    expect(source).toMatch(/body:not\(\.app-shell\) \.cta-2026 \.btn\.btn-glow:hover\s*{[^}]*color:\s*var\(--legacy-color-312e81\);/s);
    expect(contrast('#4338ca', '#ffffff')).toBeGreaterThanOrEqual(4.5);
    expect(contrast('#312e81', '#ffffff')).toBeGreaterThanOrEqual(4.5);
  });

  it('keeps action gradient stops AA-safe for white text', () => {
    const source = css();
    const token = source.match(/--app-action-gradient:\s*linear-gradient\(([^;]+)\);/)?.[1] || '';
    const stops = [...token.matchAll(/var\(--legacy-color-([0-9a-fA-F]{6})\)/g)].map((match) => `#${match[1].toLowerCase()}`);

    expect(stops).toEqual(['#3657d8', '#0e7490', '#be185d']);
    for (const stop of stops) {
      expect(contrast('#ffffff', stop)).toBeGreaterThanOrEqual(4.5);
    }
  });

  it('keeps dark app-shell muted text AA-safe', () => {
    const source = css();
    expect(source).toContain('--text-muted:var(--legacy-color-94a3b8);');
    expect(contrast('#94a3b8', '#0a0e27')).toBeGreaterThanOrEqual(4.5);
  });

  it('routes text-bearing app action surfaces through the action gradient', () => {
    const source = css();

    expect(source).toMatch(/\.app-shell \.btn-primary\s*{[^}]*background:\s*var\(--app-action-gradient\)/s);
    expect(source).toMatch(/body\.app-shell :where\([^)]*\.btn-primary[^)]*\.send-btn[^)]*\.voice2-dock-2026 \.dock-cta[^)]*\)\s*{[^}]*background:\s*var\(--app-action-gradient\)/s);
    expect(source).toMatch(/body\.app-shell \.brand-pill\s*{[^}]*background:\s*var\(--app-action-gradient,\s*var\(--public-action-gradient\)\)/s);
    expect(source).toMatch(/\.app-shell \.skip-link\s*{[^}]*background:\s*var\(--public-action-bg,\s*var\(--legacy-color-3657d8\)\)/s);
    expect(source).toMatch(/body\.app-shell \.bubble-user\s*{[^}]*background:\s*var\(--app-action-gradient\)/s);
    expect(source).toMatch(/--voice2-brand-gradient:\s*var\(--app-action-gradient\);/);

    const actionRule = source.match(/body\.app-shell :where\([^)]*\.btn-primary[\s\S]*?\n}/)?.[0] || '';
    expect(actionRule).not.toContain('var(--app-brand-gradient)');
  });

  it('keeps placement helper copy on app-layer muted tokens', () => {
    const source = css();

    expect(source).toMatch(/\.placement-banner-body span\s*{[^}]*color:\s*var\(--app-text-muted,\s*var\(--text-2,\s*var\(--legacy-color-cbd5e1\)\)\)/s);
    expect(source).toMatch(/\.placement-retake-row \.placement-retake-blurb\s*{[^}]*color:\s*var\(--app-text-muted,\s*var\(--text-2,\s*var\(--legacy-color-cbd5e1\)\)\)/s);
    expect(source).toMatch(/\.placement-required-note\s*{[^}]*color:\s*var\(--app-text-muted,\s*var\(--text-2,\s*var\(--legacy-color-cbd5e1\)\)\)/s);
  });

  it('keeps Settings field labels on the semantic primary foreground', () => {
    const source = css();

    expect(source).toMatch(/body\.app-shell \.settings-shell \.settings-field > span\s*{[^}]*color:\s*var\(--hy-color-text,\s*var\(--theme-control-text,/s);
    expect(contrast('#172033', '#ffffff')).toBeGreaterThanOrEqual(4.5);
    expect(contrast('#f8fafc', '#10172a')).toBeGreaterThanOrEqual(4.5);
  });

  it('keeps generated blog and learn CTA action tokens AA-safe', () => {
    const source = seoGenerator();
    const stops = ['#3657d8', '#0e7490', '#be185d'];

    expect(source).toContain('--blog-action-bg:#3657d8;');
    expect(source).toContain('--blog-action-bg-2:#0e7490;');
    expect(source).toContain('--blog-action-bg-3:#be185d;');
    expect(source).toContain('--blog-action-gradient:linear-gradient(135deg,var(--blog-action-bg),var(--blog-action-bg-2) 48%,var(--blog-action-bg-3));');
    for (const stop of stops) {
      expect(contrast('#ffffff', stop)).toBeGreaterThanOrEqual(4.5);
    }
    expect(source).toContain('.blog-index-lead a { min-height:44px; display:inline-flex; align-items:center; gap:8px; border-radius:8px; padding:0 16px; background:var(--blog-action-gradient); color:var(--blog-action-text);');
    expect(source).toContain('.language-hub-links a[aria-current="page"] { color:var(--blog-action-text); background:var(--blog-action-gradient);');
    expect(source).toContain('.blog-cta { display:grid; gap:10px; margin-top:34px; padding:22px; border-radius:8px; color:var(--blog-action-text); background:var(--blog-action-gradient);');
    expect(source).toContain('.blog-cta a { justify-self:start; min-height:44px; display:inline-flex; align-items:center; gap:8px; border-radius:8px; padding:0 16px; background:#fff; color:var(--blog-action-link);');
    expect(contrast('#1e3a8a', '#ffffff')).toBeGreaterThanOrEqual(4.5);
  });

  it('keeps admin and legal action accents readable', () => {
    const admin = adminCss();
    const legal = privacy();
    const tokens = designTokens();

    expect(admin).toContain('--action: #3f51d7;');
    expect(admin).toContain('--action: #596be0;');
    expect(admin).toMatch(/\.primary-btn\s*{[^}]*background:\s*var\(--action\)/s);
    expect(admin).toContain('background: linear-gradient(135deg, var(--action), var(--accent));');
    for (const stop of ['#3f51d7', '#c81e67', '#596be0']) {
      expect(contrast('#ffffff', stop)).toBeGreaterThanOrEqual(4.5);
    }

    expect(legal).toContain('--accent: var(--hy-color-accent);');
    expect(tokens).toContain('--hy-color-accent: #c81e67;');
    expect(tokens).toContain('--hy-color-accent: #ff78b5;');
    expect(contrast('#c81e67', '#ffffff')).toBeGreaterThanOrEqual(4.5);
    expect(contrast('#ff78b5', '#151e34')).toBeGreaterThanOrEqual(4.5);
  });
});
