import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const read = (file) => readFileSync(file, 'utf8').replace(/\r\n/g, '\n');

// The 2026-10-18 brand alignment moved every HablaYa touchpoint from the
// retired blue-pink gradient identity to the Ink & Lime system that the
// landing (#landing-home) and learner shell (body.app-shell) already share.
// These checks keep the retired palette from creeping back in.
const LEGACY_BRAND_HEXES = ['#4361ee', '#4895ef', '#f72585', '#667eea', '#764ba2', '#4cc9f0'];

const pngSize = (file) => {
  const buffer = readFileSync(file);
  expect(buffer.subarray(0, 8).toString('hex')).toBe('89504e470d0a1a0a');
  return { width: buffer.readUInt32BE(16), height: buffer.readUInt32BE(20), colorType: buffer[25] };
};

describe('brand assets stay in the Ink & Lime system', () => {
  it('keeps the app-icon tiles on brand colors with the bubble mark', () => {
    for (const file of ['icons/icon-192.svg', 'icons/icon-512.svg', 'icons/icon-maskable.svg']) {
      const svg = read(file).toLowerCase();
      expect(svg, file).toContain('#dcf07f');
      expect(svg, file).toContain('#101f19');
      for (const hex of LEGACY_BRAND_HEXES) expect(svg, file).not.toContain(hex);
      expect(svg, file).toContain('<rect');
      expect(svg, file).toContain('<circle');
    }
    // The maskable variant must bleed to the edges: its tile rect is the
    // full-canvas one and carries no rounded cutout.
    const tileRect = read('icons/icon-maskable.svg').match(/<rect width="512" height="512"[^/]*\/>/)?.[0] || '';
    expect(tileRect).toBe('<rect width="512" height="512" fill="#dcf07f"/>');
  });

  it('ships wordmark bitmaps at the contract canvas with real transparency', () => {
    for (const file of ['icons/hablaya-logo-light.png', 'icons/hablaya-logo-dark.png']) {
      expect(pngSize(file), file).toEqual({ width: 1600, height: 512, colorType: 6 });
    }
    // iOS ignores SVG apple-touch-icons; this one must be an opaque 180px PNG.
    expect(pngSize('icons/apple-touch-icon.png')).toEqual({ width: 180, height: 180, colorType: 6 });
  });

  it('keeps the responsive wordmark webp variants next to their PNG sources', () => {
    for (const file of [
      'icons/responsive/hablaya-logo-light-256.webp',
      'icons/responsive/hablaya-logo-light-512.webp',
      'icons/responsive/hablaya-logo-dark-256.webp',
      'icons/responsive/hablaya-logo-dark-512.webp',
    ]) {
      const header = readFileSync(file).subarray(0, 12).toString('latin1');
      expect(header.startsWith('RIFF'), file).toBe(true);
      expect(header.slice(8, 12), file).toBe('WEBP');
    }
  });

  it('colors browser chrome and PWA splash with the real surface canvases', () => {
    expect(read('index.html')).toContain('content="#f3f1e7" media="(prefers-color-scheme: light)"');
    expect(read('index.html')).toContain('content="#0e1714" media="(prefers-color-scheme: dark)"');
    expect(read('index.html')).toContain('<link rel="apple-touch-icon" href="/icons/apple-touch-icon.png">');
    expect(read('app/head-landing.js')).toContain("resolvedTheme === 'dark' ? '#0e1714' : '#f3f1e7'");

    expect(read('app.html')).toContain('<meta name="theme-color" content="#121c1b">');
    for (const file of ['app/head-app.js', 'app/boot.js', 'app/lib/native.js']) {
      expect(read(file), file).toContain("'#121c1b' : '#f8f7f2'");
    }

    const manifest = JSON.parse(read('manifest.json'));
    expect(manifest.theme_color).toBe('#121c1b');
    expect(manifest.background_color).toBe('#121c1b');
  });

  it('keeps the learner aurora off the retired gradient palette', () => {
    const css = read('style.css');
    const blobRules = css.match(/\.app-shell \.blob-[123][^{]*\{[^}]*\}/g) || [];
    expect(blobRules).toHaveLength(3);
    for (const rule of blobRules) {
      for (const hex of LEGACY_BRAND_HEXES) expect(rule, rule).not.toContain(hex);
      expect(rule).not.toContain('--legacy-color-');
    }
  });
});
