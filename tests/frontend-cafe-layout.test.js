import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { chromePath, startChatBrowser } from './helpers/chat-browser.js';

const viewports = [[320, 568], [390, 844], [844, 390], [768, 1024]];
const cases = viewports.flatMap(([width, height]) => ['light', 'dark'].flatMap((theme) =>
  ['baseline', 'long-topic-rtl-text200'].map((variant) => ({ width, height, theme, variant }))));

describe.skipIf(!chromePath)('active Café responsive layout', () => {
  let browser;
  beforeAll(async () => { browser = await startChatBrowser(); }, 40000);
  afterAll(async () => { await browser?.close(); });

  it.each(cases)('$width×$height $theme $variant keeps transcript and composer usable', async ({ width, height, theme, variant }) => {
    const stress = variant !== 'baseline';
    await browser.goto(`?theme=${theme}&lang=${stress ? 'ar' : 'en'}&text=${stress ? '200' : '100'}&topic=${stress ? 'long' : 'normal'}&experience=${stress ? 'next' : 'default'}`, width, height, '/tests/cafe-layout-fixture.html');
    const layout = await browser.evaluate(`(() => {
      const chat=document.querySelector('.cafe-chat'), transcript=document.querySelector('.cafe-transcript'), input=document.querySelector('.cafe-input'), footer=document.querySelector('.cafe-foot'), topic=document.querySelector('[data-bind="topic"]');
      const rect=(element)=>{const r=element.getBoundingClientRect();return {left:r.left,right:r.right,top:r.top,bottom:r.bottom,width:r.width,height:r.height};};
      const before=scrollY; transcript.scrollTop=0; transcript.scrollTop=100;
      return {viewport:innerWidth,documentWidth:document.documentElement.scrollWidth,chatWidth:chat.clientWidth,chatScrollWidth:chat.scrollWidth,
        chat:rect(chat),head:rect(document.querySelector('.cafe-chat-head')),transcript:rect(transcript),footer:rect(footer),input:rect(input),topicWidth:topic.clientWidth,topicScrollWidth:topic.scrollWidth,
        topicLength:document.querySelector('[data-bind="topic"]').textContent.length,
        transcriptOverflow:getComputedStyle(transcript).overflowY, transcriptScroll:transcript.scrollTop, pageMoved:scrollY!==before};
    })()`);
    expect(layout.documentWidth, JSON.stringify(layout)).toBeLessThanOrEqual(width + 1);
    expect(layout.chatScrollWidth, JSON.stringify(layout)).toBeLessThanOrEqual(layout.chatWidth + 1);
    expect(layout.topicScrollWidth, JSON.stringify(layout)).toBeLessThanOrEqual(layout.topicWidth + 1);
    expect(layout.transcript.height, JSON.stringify(layout)).toBeGreaterThanOrEqual(96);
    expect(layout.transcript.top, JSON.stringify(layout)).toBeGreaterThanOrEqual(layout.head.bottom);
    expect(layout.transcript.bottom, JSON.stringify(layout)).toBeLessThanOrEqual(layout.footer.top);
    expect(['auto', 'scroll']).toContain(layout.transcriptOverflow);
    expect(layout.transcriptScroll, JSON.stringify(layout)).toBeGreaterThan(0);
    expect(layout.pageMoved).toBe(false);
    expect(layout.input.width, JSON.stringify(layout)).toBeGreaterThanOrEqual(60);
    if (stress) expect(layout.topicLength).toBe(80);

    for (const selector of ['.cafe-input', '.cafe-foot [data-act="send"]']) {
      const target = await browser.evaluate(`(() => {
        const element=document.querySelector(${JSON.stringify(selector)}); element.scrollIntoView({block:'center',inline:'nearest'}); element.focus({preventScroll:true});
        const r=element.getBoundingClientRect(), x=r.x+r.width/2, y=r.y+r.height/2;
        return {x,y,width:r.width,height:r.height,inViewport:r.top>=0&&r.bottom<=innerHeight&&r.left>=0&&r.right<=innerWidth,hit:element.contains(document.elementFromPoint(x,y)),focused:document.activeElement===element};
      })()`);
      expect(target.inViewport, `${selector} ${JSON.stringify(target)}`).toBe(true);
      expect(target.hit, `${selector} ${JSON.stringify(target)}`).toBe(true);
      expect(target.focused).toBe(true);
      if (selector.includes('send')) {
        expect(target.width).toBeGreaterThanOrEqual(44); expect(target.height).toBeGreaterThanOrEqual(44);
        await browser.call('Input.dispatchMouseEvent', { type: 'mousePressed', x: target.x, y: target.y, button: 'left', clickCount: 1 });
        await browser.call('Input.dispatchMouseEvent', { type: 'mouseReleased', x: target.x, y: target.y, button: 'left', clickCount: 1 });
        expect(await browser.evaluate("document.documentElement.dataset.fixtureSent")).toBe('true');
      }
    }
  });

  it.each([[320, 568, 'loading'], [320, 568, 'error'], [844, 390, 'loading'], [844, 390, 'error']])('%s×%s keeps a visible %s status between transcript and footer', async (width, height, statusKind) => {
    await browser.goto(`?theme=dark&lang=ar&text=200&topic=long&experience=next&status=${statusKind}`, width, height, '/tests/cafe-layout-fixture.html');
    const layout = await browser.evaluate(`(() => {
      const rect=(selector)=>{const r=document.querySelector(selector).getBoundingClientRect();return {top:r.top,bottom:r.bottom,height:r.height};};
      const transcript=document.querySelector('.cafe-transcript'), before=scrollY; transcript.scrollTop=0; transcript.scrollTop=100;
      return {head:rect('.cafe-chat-head'),transcript:rect('.cafe-transcript'),status:rect('.cafe-status'),footer:rect('.cafe-foot'),width:document.documentElement.scrollWidth,scroll:transcript.scrollTop,pageMoved:scrollY!==before,statusHidden:document.querySelector('.cafe-status').hidden,inputDisabled:document.querySelector('.cafe-input').disabled,sendDisabled:document.querySelector('[data-act="send"]').disabled};
    })()`);
    expect(layout.statusHidden).toBe(false);
    expect(layout.transcript.height, JSON.stringify(layout)).toBeGreaterThanOrEqual(96);
    expect(layout.head.bottom, JSON.stringify(layout)).toBeLessThanOrEqual(layout.transcript.top);
    expect(layout.transcript.bottom, JSON.stringify(layout)).toBeLessThanOrEqual(layout.status.top);
    expect(layout.status.bottom, JSON.stringify(layout)).toBeLessThanOrEqual(layout.footer.top);
    expect(layout.width, JSON.stringify(layout)).toBeLessThanOrEqual(width + 1);
    expect(layout.scroll).toBeGreaterThan(0);
    expect(layout.pageMoved).toBe(false);
    expect(layout.inputDisabled).toBe(statusKind === 'loading');
    expect(layout.sendDisabled).toBe(statusKind === 'loading');
    for (const selector of ['.cafe-input', '.cafe-foot [data-act="send"]', ...(statusKind === 'error' ? ['.error-state-retry'] : [])]) {
      const reachable = await browser.evaluate(`(() => {
        const element=document.querySelector(${JSON.stringify(selector)});element.scrollIntoView({block:'center',inline:'nearest'});
        const r=element.getBoundingClientRect(),hit=document.elementFromPoint(r.x+r.width/2,r.y+r.height/2);
        const unobstructed=element.contains(hit)||(element.disabled&&getComputedStyle(element).pointerEvents==='none'&&hit===element.parentElement);
        return r.top>=0&&r.bottom<=innerHeight&&r.left>=0&&r.right<=innerWidth&&unobstructed;
      })()`);
      expect(reachable, `${statusKind}: ${selector}`).toBe(true);
    }
  });
});
