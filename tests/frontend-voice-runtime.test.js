import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { chromePath, startChatBrowser } from './helpers/chat-browser.js';

describe.skipIf(!chromePath)('real mounted Voice controls and captions', () => {
  let browser;
  const mobileCases = [['ja', 'light', 390, 844], ['ar', 'dark', 320, 568]];
  const goto = (query = '', width = 390, height = 844) => browser.goto(query, width, height, '/tests/voice-runtime-fixture.html');
  beforeAll(async () => { browser = await startChatBrowser(); }, 40000);
  afterAll(async () => { await browser?.close(); });
  async function visiblePoint(selector, { scroll = true } = {}) {
    const query = JSON.stringify(selector);
    if (scroll) await browser.evaluate(`document.querySelector(${query})?.scrollIntoView({block:'center',inline:'nearest'})`);
    const target = `(() => {const el=document.querySelector(${query}); if(!el) return null; const r=el.getBoundingClientRect(), css=getComputedStyle(el), x=r.x+r.width/2, y=r.y+r.height/2; const hit=[[x,y],[x,r.top+2],[x,r.bottom-2],[r.left+2,y],[r.right-2,y]].every(([px,py])=>el.contains(document.elementFromPoint(px,py))); return {x,y,visible:r.width>0&&r.height>0&&r.top>=0&&r.left>=0&&r.bottom<=innerHeight&&r.right<=innerWidth&&css.display!=='none'&&css.visibility!=='hidden'&&Number(css.opacity)>0&&!el.disabled&&hit};})()`;
    await browser.waitFor(`(${target})?.visible`);
    const point = await browser.evaluate(target); expect(point.visible).toBe(true); return point;
  }
  async function clickVisible(selector) {
    const point = await visiblePoint(selector);
    await browser.call('Input.dispatchMouseEvent', { type: 'mousePressed', x: point.x, y: point.y, button: 'left', clickCount: 1 });
    await browser.call('Input.dispatchMouseEvent', { type: 'mouseReleased', x: point.x, y: point.y, button: 'left', clickCount: 1 });
  }
  async function selectLastVisibleOption(selector) {
    await clickVisible(selector);
    for (const [key, code] of [['End', 35], ['Enter', 13]]) {
      await browser.call('Input.dispatchKeyEvent', { type: 'keyDown', key, code: key, windowsVirtualKeyCode: code });
      await browser.call('Input.dispatchKeyEvent', { type: 'keyUp', key, code: key, windowsVirtualKeyCode: code });
    }
  }
  it.each([
    ['ar', 'dark', 320, 568],
    ['es', 'light', 390, 844],
    ['en', 'light', 768, 1024],
    ['en', 'dark', 1440, 900],
    ['es', 'light', 844, 390],
  ])('keeps the ended-session summary and its actions reachable in %s %s at %sx%s', async (language, theme, width, height) => {
    await goto(`?lang=${language}&theme=${theme}`, width, height);
    await browser.waitFor("document.querySelector('[data-voice-pref=inputMode]').value==='push-to-talk'");
    await clickVisible('[data-act=connect]');
    await clickVisible('[data-act=end]');
    await browser.waitFor("!!document.querySelector('.cinema-stage.is-summary-mode .session-summary')");

    const layout = await browser.evaluate(`(() => {
      const summary=document.querySelector('.session-summary');
      const stage=summary.closest('.cinema-stage'), shell=summary.closest('.voice2-shell');
      const bounds=summary.getBoundingClientRect(), stageBounds=stage.getBoundingClientRect(), shellStyle=getComputedStyle(shell);
      const available=shell.clientWidth-parseFloat(shellStyle.paddingLeft)-parseFloat(shellStyle.paddingRight);
      const clipped=[];
      for(let ancestor=summary.parentElement;ancestor;ancestor=ancestor.parentElement){
        const css=getComputedStyle(ancestor),rect=ancestor.getBoundingClientRect();
        if((['hidden','clip'].includes(css.overflowX)&&(bounds.left<rect.left-1||bounds.right>rect.right+1))||
          (['hidden','clip'].includes(css.overflowY)&&(bounds.top<rect.top-1||bounds.bottom>rect.bottom+1))) clipped.push(ancestor.className);
      }
      return {width:bounds.width,minimum:Math.min(250,available),stageHeight:stageBounds.height,summaryHeight:bounds.height,
        stageDisplay:getComputedStyle(stage).display,clipped,overflow:document.documentElement.scrollWidth>innerWidth+1,
        actions:summary.querySelectorAll('.session-summary-actions > button').length};
    })()`);
    expect(layout.width).toBeGreaterThanOrEqual(layout.minimum - 1);
    expect(layout.stageHeight).toBeGreaterThanOrEqual(layout.summaryHeight - 1);
    expect(layout.stageDisplay).not.toBe('none');
    expect(layout.clipped).toEqual([]);
    expect(layout.overflow).toBe(false);
    // 3 core actions (continue / again / dismiss) plus the optional
    // chat-handoff button this same test requires to be reachable below.
    expect(layout.actions).toBeGreaterThanOrEqual(3);
    for (const selector of [
      '.session-summary [data-act=continue]',
      '.session-summary [data-act=close]',
      '.session-summary .cinema-summary-continue-chat',
    ]) await visiblePoint(selector);
    await browser.evaluate('__voiceFixture.unmount();');
  });
  it.each([['on', 'ar', 'dark', 320, 568], ['on', 'ja', 'light', 390, 844], ['off', 'en', 'light', 1280, 800]])('mounts gate %s language %s theme %s with no permission request', async (gate, language, theme, width, height) => {
    await goto(`?experience=${gate}&lang=${language}&theme=${theme}`, width, height);
    const result = await browser.evaluate(`({focused:!!document.querySelector('.voice2-focused'), portrait:document.querySelector('.voice2-compact-portrait persona-portrait')?.getAttribute('variant'), controls:document.querySelectorAll('.voice2-learner-actions button').length,mic:__voiceFixture.micRequests,overflow:document.documentElement.scrollWidth>innerWidth+1})`);
    expect(result.focused).toBe(gate === 'on'); expect(result.controls).toBe(gate === 'on' ? 4 : 0); expect(result.mic).toBe(0);
    if (gate === 'on') { expect(result.portrait).toBe('chip'); expect(result.overflow).toBe(false); }
    expect(await browser.evaluate("document.querySelector('[data-slot=captions]').hidden")).toBe(gate !== 'on');
    if (gate === 'on') {
      // hidden=false alone misses older CSS rules that still hide the captions.
      const captions = await browser.evaluate(`(() => {
        const host=document.querySelector('[data-slot=captions]'), hint=host.querySelector('.caption-now');
        const visible=(el) => {const r=el.getBoundingClientRect(),s=getComputedStyle(el);return r.width>0&&r.height>0&&s.display!=='none'&&s.visibility==='visible'&&Number(s.opacity)>0;};
        const range=document.createRange();range.selectNodeContents(hint);const r=range.getBoundingClientRect();
        return {host:visible(host),hint:visible(hint),text:hint.textContent.trim(),textInViewport:r.width>0&&r.height>0&&r.top>=0&&r.bottom<=innerHeight&&r.left>=0&&r.right<=innerWidth};
      })()`);
      expect(captions.host).toBe(true); expect(captions.hint).toBe(true); expect(captions.text.length).toBeGreaterThan(0); expect(captions.textInViewport).toBe(true);
      expect(await browser.evaluate("['.voice2-learner-actions','[data-act=voice-hold]'].every(selector=>{const el=document.querySelector(selector);return el.hidden&&getComputedStyle(el).display==='none'&&el.getBoundingClientRect().height===0;})")).toBe(true);
      await visiblePoint('[data-act=connect]', { scroll: false });
      expect(await browser.evaluate("innerHeight-document.querySelector('[data-act=connect]').getBoundingClientRect().bottom")).toBeGreaterThanOrEqual(16);
    }
    await browser.waitFor("document.querySelector('[data-slot=pair]').dataset.nativeLanguage==='es'");
    expect(await browser.evaluate("document.querySelector('[data-slot=pair]').dataset.targetLanguage")).toBe('en');
    if (gate === 'on') expect(await browser.evaluate("document.querySelector('[data-slot=pair]').textContent")).toBe('Español ↔ English');
  });
  it('renders before profile lookup completes and preserves a level selected while it waits', async () => {
    await goto('?deferProfile=1');
    expect(await browser.evaluate("typeof __voiceFixture.resolveProfile==='function' && !!document.querySelector('[data-act=connect]')")).toBe(true);
    await browser.evaluate("document.querySelector('[data-pre=level][data-code=C1]').click(); __voiceFixture.deferProfile=false; __voiceFixture.resolveProfile();");
    await browser.waitFor("document.querySelector('[data-voice-pref=inputMode]').value==='push-to-talk'");
    expect(await browser.evaluate('__voiceFixture.getConversation().level')).toBe('C1');
  });
  it.each(['en', 'es'])('shows an A0 model with native support and can play that exact model before a first reply in %s', async (target) => {
    await goto(`?target=${target}`);
    await browser.waitFor("document.querySelector('[data-voice-pref=inputMode]').value==='push-to-talk'");
    await browser.evaluate("document.querySelector('[data-pre=level][data-code=A0]').click();");
    await browser.waitFor("!document.querySelector('[data-slot=voice-prompt]').hidden");
    const model = await browser.evaluate("document.querySelector('.voice2-prompt-copy strong').textContent");
    expect(model.trim().split(/\s+/).length).toBeLessThanOrEqual(5);
    expect(await browser.evaluate("document.querySelector('.voice2-prompt-copy small').textContent.trim().length>0")).toBe(true);
    await clickVisible('[data-act=connect]');
    await browser.waitFor("!document.querySelector('[data-act=voice-repeat]').disabled");
    await clickVisible('[data-act=voice-repeat]');
    await browser.waitFor("__voiceFixture.calls.some(call=>call.path==='/api/tts')");
    expect(await browser.evaluate("__voiceFixture.calls.find(call=>call.path==='/api/tts').body")).toMatchObject({ text: model, language: target, speechSpeed: 0.75 });
    expect(await browser.evaluate("__voiceFixture.calls.some(call=>call.path==='/api/voice/turn-played'||call.path==='/api/lessons?action=grade')")).toBe(false);
    await browser.evaluate('__voiceFixture.unmount();');
  });
  it.each(mobileCases)('uses visible comfort controls and resets overrides in %s %s at %spx', async (language, theme, width, height) => {
    await goto(`?lang=${language}&theme=${theme}`, width, height); await browser.waitFor("document.querySelector('[data-voice-pref=inputMode]').value==='push-to-talk'");
    await clickVisible('.voice2-comfort-settings summary');
    expect(await browser.evaluate("document.querySelector('.voice2-comfort-settings').open")).toBe(true);
    await selectLastVisibleOption('[data-voice-pref=speechSpeed]');
    await browser.waitFor("__voiceFixture.profile.activeTrack.voicePreferences.speechSpeed===1");
    expect(await browser.evaluate('__voiceFixture.micRequests')).toBe(0);
    await selectLastVisibleOption('[data-voice-pref=thinkingTimeMs]');
    await browser.waitFor("__voiceFixture.profile.activeTrack.voicePreferences.thinkingTimeMs===2500");
    expect(await browser.evaluate('__voiceFixture.profile.activeTrack.cefrLevel')).toBe('A1');
    await clickVisible('[data-act=voice-reset-preferences]');
    await browser.waitFor("__voiceFixture.profile.activeTrack.voicePreferences.speechSpeed===null");
    expect(await browser.evaluate('__voiceFixture.profile.activeTrack.voicePreferences')).toEqual({ speechSpeed: null, thinkingTimeMs: null, inputMode: 'auto' });
    await selectLastVisibleOption('[data-voice-pref=inputMode]');
    await browser.waitFor("__voiceFixture.profile.activeTrack.voicePreferences.inputMode==='push-to-talk'");
    await clickVisible('.voice2-comfort-settings summary');
    await clickVisible('[data-act=connect]');
    await browser.waitFor("!document.querySelector('.voice2-learner-actions').hidden");
    await clickVisible('[data-act=voice-slower]');
    await browser.waitFor("__voiceFixture.profile.activeTrack.voicePreferences.speechSpeed===0.75");
    expect(await browser.evaluate("document.querySelector('[data-voice-pref=speechSpeed]').value")).toBe('0.75');
    await browser.evaluate('__voiceFixture.unmount();');
  });
  it.each(mobileCases)('touches visible PTT, cancels without submission and releases the microphone in %s %s at %spx', async (language, theme, width, height) => {
    await goto(`?lang=${language}&theme=${theme}`, width, height); await browser.waitFor("document.querySelector('[data-voice-pref=inputMode]').value==='push-to-talk'");
    await clickVisible('[data-act=connect]');
    await browser.waitFor("!document.querySelector('[data-act=voice-hold]').disabled");
    const holdPoint = await visiblePoint('[data-act=voice-hold]');
    await browser.call('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: holdPoint.x, y: holdPoint.y, id: 1 }] });
    expect(await browser.evaluate("({pressed:document.querySelector('[data-act=voice-hold]').getAttribute('aria-pressed'),starts:__voiceFixture.recordingStarts,done:document.querySelector('[data-act=voice-done]').disabled})")).toEqual({ pressed: 'true', starts: 1, done: false });
    await visiblePoint('[data-act=voice-done]');
    await browser.call('Input.dispatchTouchEvent', { type: 'touchCancel', touchPoints: [] });
    await browser.waitFor('__voiceFixture.recordingStops===1');
    expect(await browser.evaluate("__voiceFixture.calls.some(x=>x.path==='/api/stt'||x.path==='/api/chat'||x.path==='/api/voice/realtime-token')")).toBe(false);
    await browser.evaluate('__voiceFixture.unmount();');
    expect(await browser.evaluate('__voiceFixture.trackStops')).toBe(1);
  });
  it('preserves existing caption nodes and highlights across streamed extensions and CJK boundary updates', async () => {
    await goto();
    const result = await browser.evaluate(`(() => {
      const host=document.createElement('div');document.body.append(host);const caption=__voiceFixture.createCaptionStream(host);
      caption.append({role:'assistant',text:'Hello wor',segmentId:'s1',language:'en'});
      const first=host.querySelector('.word-token');first.classList.add('--spoken');
      caption.update({text:'Hello world, welcome',segmentId:'s1'});
      const stable=first===host.querySelector('.word-token') && first.classList.contains('--spoken');
      const text=host.querySelector('.caption-now').textContent;
      const node=document.createElement('div');__voiceFixture.reconcileCaptionTokens(node,'私は東京',{language:'ja',segmentId:'j'});const prefix=node.firstChild;
      __voiceFixture.reconcileCaptionTokens(node,'私は東京都に住んでいます。',{language:'ja',segmentId:'j'});
      const japanese=node.textContent;const stablePrefix=prefix===node.firstChild;
      const count=node.childNodes.length;for(let i=0;i<100;i++)__voiceFixture.reconcileCaptionTokens(node,'私は東京都に住んでいます。',{language:'ja',segmentId:'j'});
      return {stable,text,japanese,stablePrefix,bounded:node.childNodes.length===count};
    })()`);
    expect(result).toEqual({ stable: true, text: 'Hello world, welcome', japanese: '私は東京都に住んでいます。', stablePrefix: true, bounded: true });
  });
  it.each(mobileCases)('uses visible Repeat, interrupt and Help controls in %s %s at %spx', async (language, theme, width, height) => {
    await goto(`?lang=${language}&theme=${theme}`, width, height); await browser.waitFor("document.querySelector('[data-voice-pref=inputMode]').value==='push-to-talk'");
    await browser.evaluate("__voiceFixture.addAssistant('I would like a coffee.');");
    await clickVisible('[data-act=connect]');
    await browser.waitFor("!document.querySelector('[data-act=voice-repeat]').disabled");
    await clickVisible('[data-act=voice-repeat]');
    await browser.waitFor("__voiceFixture.calls.some(x=>x.path==='/api/tts')");
    expect(await browser.evaluate("__voiceFixture.calls.find(x=>x.path==='/api/tts').body")).toMatchObject({ text: 'I would like a coffee.', speechSpeed: 0.85, language: 'en' });
    await clickVisible('.voice2-compact-portrait');
    await browser.waitFor('__voiceFixture.audioAborts===1');
    expect(await browser.evaluate("__voiceFixture.calls.some(x=>x.path==='/api/chat')")).toBe(false);
    await clickVisible('[data-act=voice-help-answer]');
    await browser.waitFor("__voiceFixture.calls.some(x=>x.path==='/api/chat')");
    expect(await browser.evaluate("__voiceFixture.calls.find(x=>x.path==='/api/chat').body.turnEvidence")).toMatchObject({ version: 1, action: 'help' });
    await browser.evaluate('__voiceFixture.unmount();');
  });
});
