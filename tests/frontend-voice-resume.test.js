import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { chromePath, startChatBrowser } from './helpers/chat-browser.js';

describe.skipIf(!chromePath)('mounted saved conversation Voice continuation', () => {
  let browser;
  beforeAll(async () => { browser = await startChatBrowser(); }, 40000);
  afterAll(async () => { await browser?.close(); });
  const goto = (mode = 'voice') => browser.goto(`?mode=${mode}`, 1440, 1000, '/tests/voice-resume-fixture.html');
  async function click(selector) {
    const query = JSON.stringify(selector);
    await browser.evaluate(`document.querySelector(${query})?.scrollIntoView({block:'center'})`);
    const point = await browser.evaluate(`(() => { const el=document.querySelector(${query}),r=el.getBoundingClientRect(); return {x:r.x+r.width/2,y:r.y+r.height/2}; })()`);
    await browser.call('Input.dispatchMouseEvent', { type: 'mousePressed', ...point, button: 'left', clickCount: 1 });
    await browser.call('Input.dispatchMouseEvent', { type: 'mouseReleased', ...point, button: 'left', clickCount: 1 });
  }
  async function requestHelp() {
    await browser.waitFor("document.querySelector('[data-voice-pref=inputMode]').value==='push-to-talk'");
    await click('[data-act=connect]');
    await browser.waitFor("!document.querySelector('.voice2-learner-actions').hidden");
    await click('[data-act=voice-help-answer]');
    await browser.waitFor("__voiceFixture.calls.some(x=>x.path==='/api/chat')");
    return browser.evaluate("__voiceFixture.calls.find(x=>x.path==='/api/chat').body");
  }
  it('loads saved canonical history before Voice mount and sends it with the Help request after connect', async () => {
    await goto();
    const history = await browser.evaluate("__voiceFixture.calls.find(x=>x.path.startsWith('/api/conversations?'))");
    expect(history.path).toBe('/api/conversations?cid=A&action=messages');
    expect(history.voiceMounted).toBe(false);
    expect(await browser.evaluate('__voiceFixture.micRequests')).toBe(0);
    const request = await requestHelp();
    expect(request).toMatchObject({ conversationId: 'A', language: 'en', nativeLanguage: 'de', level: 'A0', turnEvidence: { action: 'help' } });
    expect(request.messages.slice(0, 2).map(message => message.content)).toEqual(['I live in Bristol.', 'You live in Bristol.']);
    expect(JSON.stringify(request.messages)).not.toContain('UNHEARD');
    expect(JSON.stringify(request.messages)).not.toContain('UNRELATED');
    await browser.evaluate('__voiceFixture.unmount()');
  });
  it('switches to the sidebar-selected conversation B even while the old URL still names A', async () => {
    await goto('text');
    await browser.waitFor("document.querySelectorAll('.conv-item').length===2 && __voiceFixture.getConversation().conversationId==='A'");
    await click('[data-cid=B]');
    await browser.waitFor("__voiceFixture.getConversation().conversationId==='B'");
    expect(await browser.evaluate('location.hash')).toContain('cid=A');
    await click('#talk-mode-voice');
    await browser.waitFor("!!document.querySelector('.voice2-shell')");
    expect(await browser.evaluate('location.hash')).toContain('cid=B');
    const request = await requestHelp();
    expect(request).toMatchObject({ conversationId: 'B', language: 'en', nativeLanguage: 'de', level: 'A0' });
    expect(request.messages.slice(0, 2).map(message => message.content)).toEqual(['I live in Leeds.', 'You live in Leeds.']);
    expect(await browser.evaluate("__voiceFixture.calls.filter(x=>x.path.includes('cid=A')).length")).toBe(1);
    await browser.evaluate('__voiceFixture.unmount()');
  });
  it('clears the old cid when switching a newly selected Chat conversation to Voice', async () => {
    await goto('text');
    await browser.waitFor("__voiceFixture.getConversation().conversationId==='A'");
    await click('[data-act=new-chat]');
    await browser.waitFor('__voiceFixture.getConversation().conversationId===null');
    await click('#talk-mode-voice');
    await browser.waitFor("!!document.querySelector('.voice2-shell')");
    expect(await browser.evaluate('location.hash')).not.toContain('cid=');
    expect(await browser.evaluate('__voiceFixture.getConversation().messages')).toEqual([]);
    const request = await requestHelp();
    expect(request.conversationId).not.toBe('A');
    expect(JSON.stringify(request.messages)).not.toContain('Bristol');
    expect(await browser.evaluate("__voiceFixture.calls.filter(x=>x.path.includes('cid=A')).length")).toBe(1);
    await browser.evaluate('__voiceFixture.unmount()');
  });
});
