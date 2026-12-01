import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { chromePath, startChatBrowser } from './helpers/chat-browser.js';

describe.skipIf(!chromePath)('mounted A0 Learn entry', () => {
  let browser;
  beforeAll(async () => { browser = await startChatBrowser(); }, 40000);
  afterAll(async () => { await browser?.close(); });

  it.each([['en', 'light', 320, 568], ['es', 'dark', 844, 390]])('mounts the active %s fallback course with a reachable primary at %sx%s', async (lang, theme, width, height) => {
    await browser.goto(`?route=plan&lang=${lang}&theme=${theme}${process.env.HABLAYA_TEST_DIST_CSS === '1' ? '&css=dist' : ''}`, width, height, '/tests/learn-beginner-runtime-fixture.html');
    const entry = await browser.evaluate(`(() => {
      const start=document.querySelector('[data-slot="beginner-start"]'); const link=start.querySelector('a');
      const catalog=document.querySelector('.plan-catalog');
      return {hidden:start.hidden, open:catalog.open, before:!!(start.compareDocumentPosition(catalog)&Node.DOCUMENT_POSITION_FOLLOWING),
        href:link.getAttribute('href'), height:link.getBoundingClientRect().height, text:start.textContent,
        introWidth:document.querySelector('.plan-meta').getBoundingClientRect().width,
        completionBelow:document.querySelector('.plan-completion').getBoundingClientRect().top>=document.querySelector('.plan-meta').getBoundingClientRect().bottom,
        overflow:Math.max(document.documentElement.scrollWidth,document.body.scrollWidth)-innerWidth};
    })()`);
    expect(entry).toMatchObject({ hidden: false, open: false, before: true });
    expect(entry.href).toMatch(/^#talk\?mode=text/); expect(entry.href).toContain('lessonId=a0-greetings-core');
    expect(entry.text).toContain('3 min'); expect(entry.height).toBeGreaterThanOrEqual(44); expect(entry.overflow).toBeLessThanOrEqual(1);
    if (width <= 640) { expect(entry.introWidth).toBeGreaterThanOrEqual(width * 0.55); expect(entry.completionBelow).toBe(true); }
    await browser.evaluate("document.querySelector('.plan-catalog > summary').click(); document.querySelector('[data-act=start]').click()");
    expect(await browser.evaluate('__learnFixture.navigations.at(-1)')).toMatchObject({ route: 'talk', params: {
      mode: 'text', lang: lang === 'es' ? 'en' : 'es', nativeLanguage: lang, level: 'A0', lessonId: 'a0-greetings-core',
    } });
  });

  it.each([
    ['en', 'light', 'default', 320, 568], ['es', 'light', 'next', 390, 844],
    ['en', 'dark', 'next', 1280, 720], ['es', 'dark', 'default', 844, 390],
  ])('keeps the %s %s %s first lesson ahead of the catalog at %sx%s', async (lang, theme, experience, width, height) => {
    await browser.goto(`?lang=${lang}&theme=${theme}&experience=${experience}`, width, height, '/tests/learn-beginner-runtime-fixture.html');
    const entry = await browser.evaluate(`(() => {
      const start=document.querySelector('[data-slot="beginner-start"]');
      const button=start.querySelector('[data-entry="resume"]');
      const shelf=document.querySelector('[data-slot="level-disclosure"]');
      const beta=document.querySelector('[data-slot="course-release-notice"]');
      return {count:document.querySelectorAll('[data-entry="resume"]').length, hidden:start.hidden,
        beforeCatalog:!!(start.compareDocumentPosition(beta)&Node.DOCUMENT_POSITION_FOLLOWING),
        levelOpen:shelf.open, text:start.textContent, targetHeight:button.getBoundingClientRect().height,
        overflow:Math.max(document.documentElement.scrollWidth,document.body.scrollWidth)-innerWidth,
        canvas:getComputedStyle(document.body).backgroundColor, font:getComputedStyle(document.querySelector('h1')).fontFamily};
    })()`);
    expect(entry).toMatchObject({ count: 1, hidden: false, beforeCatalog: true, levelOpen: false });
    expect(entry.text).toContain('3');
    expect(entry.targetHeight).toBeGreaterThanOrEqual(44);
    expect(entry.overflow).toBeLessThanOrEqual(1);
    expect(entry.canvas).toBe(theme === 'light' ? 'rgb(248, 247, 242)' : 'rgb(18, 28, 27)');
    expect(entry.font).toContain('Bricolage');
    await browser.evaluate("document.querySelector('[data-tab=library]').click()");
    expect(await browser.evaluate("document.querySelector('[data-slot=beginner-start]').hidden")).toBe(true);
    await browser.evaluate("document.querySelector('[data-tab=course]').click(); document.querySelector('[data-slot=level-disclosure] summary').click()");
    expect(await browser.evaluate("document.querySelector('[data-slot=level-disclosure]').open")).toBe(true);
    await browser.evaluate("document.querySelector('[data-entry=resume]').click()");
    expect(await browser.evaluate('__learnFixture.navigations.at(-1)')).toMatchObject({ route: 'lesson', params: {
      lang: lang === 'es' ? 'en' : 'es', nativeLanguage: lang, level: 'A0', chapterId: 'hello', lessonId: 'hello-discover',
    } });
  });
});
