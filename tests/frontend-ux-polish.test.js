import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { chromePath, startChatBrowser } from './helpers/chat-browser.js';

describe.skipIf(!chromePath)('learner layout and semantic color regressions', () => {
  let browser;
  beforeAll(async () => {
    browser = await startChatBrowser();
    await browser.call('Page.addScriptToEvaluateOnNewDocument', { source: `
      document.addEventListener('DOMContentLoaded', () => {
        document.documentElement.dataset.fixtureReady = 'true';
      }, { once: true });
    ` });
  }, 40000);
  afterAll(async () => { await browser?.close(); });

  async function show(path, width, height, theme, next, mobile = width < 600) {
    await browser.goto('', width, height, `/tests/${path}-fixture.html`);
    // Ordinary desktop scrollbars at narrow widths exposed inner clipping that
    // document-only overflow checks with mobile emulation did not detect.
    await browser.call('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile });
    await browser.evaluate(`(async () => {
      document.documentElement.dataset.theme = ${JSON.stringify(theme)};
      document.documentElement.dataset.experience = ${JSON.stringify(next ? 'next' : 'legacy')};
      await document.fonts.ready;
      await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    })()`);
  }

  it.each([['light', false], ['dark', false], ['light', true], ['dark', true]])(
    'contains learner content in its parent in %s (next=%s)', async (theme, next) => {
      for (const [width, height, mobile] of [[320, 568, true], [390, 844, false], [768, 1024, false], [1440, 900, false], [844, 390, true]]) {
        for (const [fixture, selector] of [['today-dashboard', '.home-shell'], ['learn-course-v3', '.learn-v3-shell'], ['lesson-course-v3', '.lesson-v3-shell']]) {
          await show(fixture, width, height, theme, next, mobile);
          const metric = await browser.evaluate(`(() => {
            const main=document.querySelector('main').getBoundingClientRect();
            const shell=document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect();
            const body=document.querySelector('.lesson-content-card');
            return {left:shell.left-main.left,right:main.right-shell.right,width:shell.width,
              contentWidth:body?.getBoundingClientRect().width,
              overflow:document.documentElement.scrollWidth-innerWidth};
          })()`);
          const label = `${fixture} ${width}x${height} mobile=${mobile}`;
          expect(metric.left, label).toBeGreaterThanOrEqual(-1);
          expect(metric.right, label).toBeGreaterThanOrEqual(-1);
          expect(metric.overflow, label).toBeLessThanOrEqual(1);
          if (width <= 390 && metric.contentWidth) expect(metric.contentWidth, label).toBeGreaterThanOrEqual(width - 64);
        }
      }
    }, 120000,
  );

  it('keeps mobile text readable and reflows at twice the text size', async () => {
    for (const next of [false, true]) {
      await show('today-dashboard', 320, 568, 'light', next);
      expect(await browser.evaluate("parseFloat(getComputedStyle(document.querySelector('.meta-chip')).fontSize)")).toBeGreaterThanOrEqual(14);
      await browser.evaluate("document.documentElement.style.fontSize='200%'; document.documentElement.dir='rtl';");
      expect(await browser.evaluate('document.documentElement.scrollWidth-innerWidth')).toBeLessThanOrEqual(1);
      expect(await browser.evaluate("(() => {const button=document.querySelector('.btn-next-primary'),r=button.getBoundingClientRect();return r.height;})()")).toBeGreaterThanOrEqual(44);
    }
  });

  it('uses readable semantic text in real course status labels', async () => {
    for (const theme of ['light', 'dark']) {
      for (const next of [false, true]) {
        await show('learn-course-v3', 390, 844, theme, next);
        const ratios = await browser.evaluate(`(() => {
          const rgb = value => value.match(/[0-9.]+/g).slice(0,3).map(Number);
          const lum = color => rgb(color).map(c=>{c/=255; return c<=.04045?c/12.92:((c+.055)/1.055)**2.4;}).reduce((n,c,i)=>n+c*[.2126,.7152,.0722][i],0);
          const status=document.querySelector('.learn-status');
          const sample=document.createElement('span'); sample.className='learn-status'; status.parentElement.append(sample);
          const surface=document.querySelector('.learn-chapter');
          const bg=lum(getComputedStyle(surface).backgroundColor);
          const values=['completed','review_due','repair'].map(state=>{sample.className='learn-status is-'+state;const fg=lum(getComputedStyle(sample).color);return (Math.max(fg,bg)+.05)/(Math.min(fg,bg)+.05);});
          sample.remove(); return values;
        })()`);
        for (const ratio of ratios) expect(ratio, `${theme} next=${next}`).toBeGreaterThanOrEqual(4.5);
      }
    }
  });

  it('warms Talk mode styles without activating another stylesheet or duplicating requests', async () => {
    const manifest = JSON.parse(readFileSync('dist/asset-manifest.json', 'utf8'));
    await browser.goto('?empty=1');
    await browser.waitFor('!!window.__chatFixture && !!document.querySelector(".composer")');
    const result = await browser.evaluate(`(async () => {
      const originalFetch=window.fetch;
      window.fetch=(url,...args)=>String(url)==='/asset-manifest.json'
        ? Promise.resolve(new Response(JSON.stringify({modeCss:{talk:{text:'/design-tokens.css?prefetch-text'}}}),{status:200}))
        : originalFetch(url,...args);
      const appCss=document.createElement('link'); appCss.rel='stylesheet'; appCss.media='not all';
      appCss.href=${JSON.stringify('/dist' + manifest.appCss)}; document.head.append(appCss);
      const talk=await import('/app/views/talk.js');
      const before=document.querySelector('.app-main').dataset.talkMode;
      await Promise.all([talk.prefetch({mode:'text'}),talk.prefetch({mode:'text'})]);
      const links=[...document.querySelectorAll('[data-talk-style-prefetch]')];
      return {count:links.length,rel:links[0]?.rel,as:links[0]?.as,
        mode:document.querySelector('.app-main').dataset.talkMode,before,
        activeModeStyles:document.querySelectorAll('link[data-mode-css]').length};
    })()`);
    expect(result).toEqual({count:1,rel:'preload',as:'style',mode:'text',before:'text',activeModeStyles:0});
  });
});
