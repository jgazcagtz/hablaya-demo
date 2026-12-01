import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { chromePath, startChatBrowser } from './helpers/chat-browser.js';

describe.skipIf(!chromePath)('real mounted Chat interactions', () => {
  let browser;
  beforeAll(async () => { browser = await startChatBrowser(); }, 40000);
  afterAll(async () => { await browser?.close(); });
  async function clickVisible(selector) {
    const query = JSON.stringify(selector);
    await browser.evaluate(`document.querySelector(${query})?.scrollIntoView({block:'center',inline:'nearest'})`);
    const target = `(() => {const el=document.querySelector(${query}); if(!el) return null; const r=el.getBoundingClientRect(), css=getComputedStyle(el), x=r.x+r.width/2, y=r.y+r.height/2; return {x,y,visible:r.width>0&&r.height>0&&r.top>=0&&r.left>=0&&r.bottom<=innerHeight&&r.right<=innerWidth&&css.display!=='none'&&css.visibility!=='hidden'&&Number(css.opacity)>0&&el.contains(document.elementFromPoint(x,y))};})()`;
    await browser.waitFor(`(${target})?.visible`);
    const point = await browser.evaluate(target);
    expect(point.visible).toBe(true);
    await browser.call('Input.dispatchMouseEvent', { type: 'mousePressed', x: point.x, y: point.y, button: 'left', clickCount: 1 });
    await browser.call('Input.dispatchMouseEvent', { type: 'mouseReleased', x: point.x, y: point.y, button: 'left', clickCount: 1 });
  }
  it.each([['en', 'es', 'Hello.'], ['es', 'en', 'Hola.']])('starts %s A0 with a copyable model and preserves unheard text outside history', async (target, native, phrase) => {
    await browser.goto(`?empty=1&lang=${native}&native=${native}&target=${target}&level=A0`);
    expect(await browser.evaluate("document.querySelector('.chat-welcome-title').textContent")).toBe(phrase);
    expect(await browser.evaluate("document.querySelector('[data-quickstart]').dataset.quickstart")).toBe(phrase);
    expect(await browser.evaluate("__chatFixture.getConversation().messages.length")).toBe(0);
    await browser.evaluate(`__chatFixture.setConversation({pendingVoiceDisplay:{conversationId:null,turnId:'silent',language:${JSON.stringify(target)},nativeLanguage:${JSON.stringify(native)},content:${JSON.stringify(phrase)},playbackState:'unheard'}})`);
    expect(await browser.evaluate("document.querySelector('[data-pending-voice]').textContent")).toContain(phrase);
    expect(await browser.evaluate("__chatFixture.getConversation().messages.length")).toBe(0);
    await browser.evaluate('__chatFixture.resetConversation()');
    expect(await browser.evaluate("document.querySelector('[data-pending-voice]') === null")).toBe(true);
  });
  it.each([['en', 'light', 390], ['ar', 'dark', 390], ['de', 'light', 1280]])('executes visible role-appropriate message actions in %s %s at %spx without changing history', async (locale, theme, width) => {
    await browser.goto(`?lang=${locale}&theme=${theme}`, width); await browser.waitFor("document.querySelectorAll('.bubble').length === 2");
    for (const [role, action, response] of [['assistant', 'translate', 'Translated:'], ['assistant', 'explain', 'Explanation:'], ['user', 'correct', 'I went']]) {
      const before = await browser.evaluate("JSON.stringify(__chatFixture.getConversation().messages)");
      await clickVisible(`.bubble-${role} [data-action-menu]`);
      await clickVisible(`.bubble-${role} [data-action="${action}"]`);
      const result = await browser.evaluate(`(async () => {
        for (let i=0;i<60 && !document.querySelector('.message-help-body')?.textContent.includes('${response}');i++) await new Promise(r=>setTimeout(r,20));
        return { text:document.querySelector('.message-help-body')?.textContent, history:JSON.stringify(__chatFixture.getConversation().messages), request:__chatFixture.calls.at(-1) };
      })()`);
      expect(result.text).toContain(response); expect(result.history).toBe(before); expect(result.request.path).toBe('/api/message-help');
      await clickVisible('.message-help-header button');
    }
    expect(await browser.evaluate("document.querySelector('.bubble-assistant [data-action=correct]') === null")).toBe(true);
  });
  it('keeps IME composition intact and permits a draft during streaming', async () => {
    await browser.goto('?empty=1&lang=ja');
    expect(await browser.evaluate(`(() => { const input=document.querySelector('.composer-input'); input.value='日本語'; input.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',isComposing:true,bubbles:true,cancelable:true})); return {value:input.value,sent:__chatFixture.calls.some(x=>x.path==='/api/chat')}; })()`)).toEqual({ value: '日本語', sent: false });
    await browser.evaluate("__chatFixture.streamDelay=100; document.querySelector('.composer').requestSubmit();");
    await browser.waitFor("document.querySelector('.composer').classList.contains('composer-busy')");
    expect(await browser.evaluate("(() => { const input=document.querySelector('.composer-input'); input.value='My next draft'; input.dispatchEvent(new Event('input',{bubbles:true})); return input.disabled; })()")).toBe(false);
    await browser.waitFor("!document.querySelector('.composer').classList.contains('composer-busy')");
    expect(await browser.evaluate("document.querySelector('.composer-input').value")).toBe('My next draft');
    expect(await browser.evaluate("document.querySelector('.bubble-assistant .bubble-content').textContent")).toBe('You went home. What happened next?');
  });
  it('discards history and help responses after switching conversations', async () => {
    await browser.goto(); await browser.waitFor("document.querySelectorAll('.conv-item').length === 2");
    await browser.evaluate("__chatFixture.historyDeferred=true; document.querySelector('[data-cid=A]').click(); document.querySelector('[data-cid=B]').click();");
    await browser.waitFor("!!__chatFixture.historyPending.A && !!__chatFixture.historyPending.B");
    await browser.evaluate("__chatFixture.historyPending.B();"); await browser.waitFor("__chatFixture.getConversation().conversationId==='B'");
    await browser.evaluate("__chatFixture.historyPending.A();");
    expect(await browser.evaluate("__chatFixture.getConversation().conversationId")).toBe('B');
    await browser.evaluate("__chatFixture.helpDeferred=true; document.querySelector('.bubble-assistant [data-action=explain]').click();");
    await browser.waitFor("typeof __chatFixture.resolveHelp==='function'");
    await browser.evaluate("__chatFixture.unmount(); __chatFixture.resolveHelp();");
    expect(await browser.evaluate("document.querySelector('.message-help')===null")).toBe(true);
  });
  it('cannot commit an old generation or unlock the wrong conversation after a switch', async () => {
    await browser.goto('?empty=1');
    await browser.evaluate("__chatFixture.streamDelay=100; const input=document.querySelector('.composer-input'); input.value='I goed home.'; document.querySelector('.composer').requestSubmit();");
    await browser.waitFor("!!document.querySelector('.bubble-streaming')");
    await browser.evaluate("__chatFixture.mount({cid:'B'});");
    await browser.waitFor("__chatFixture.getConversation().conversationId==='B' && document.querySelectorAll('.bubble').length===2");
    await browser.evaluate("new Promise(resolve=>setTimeout(resolve,1100))");
    expect(await browser.evaluate("({cid:__chatFixture.getConversation().conversationId,count:__chatFixture.getConversation().messages.length,busy:document.querySelector('.composer').classList.contains('composer-busy'),text:document.querySelector('.bubble-assistant .bubble-content').textContent})")).toEqual({ cid: 'B', count: 2, busy: false, text: 'You went home yesterday. B What did you do next?' });
  });
  it('keeps the latest history search when an older query responds last', async () => {
    await browser.goto();
    await browser.waitFor("document.querySelectorAll('.conv-item').length===2");
    await browser.evaluate("(() => {__chatFixture.listDeferred=true; const input=document.querySelector('.conv-search-input'); input.value='First'; input.dispatchEvent(new Event('input',{bubbles:true}));})()");
    await browser.waitFor("typeof __chatFixture.listPending.First==='function'");
    await browser.evaluate("(() => {const input=document.querySelector('.conv-search-input'); input.value='Second'; input.dispatchEvent(new Event('input',{bubbles:true}));})()");
    await browser.waitFor("typeof __chatFixture.listPending.Second==='function'");
    await browser.evaluate("__chatFixture.listPending.Second();");
    await browser.waitFor("document.querySelector('.conv-item-title')?.textContent==='Second'");
    await browser.evaluate("__chatFixture.listPending.First();");
    expect(await browser.evaluate("document.querySelector('.conv-item-title')?.textContent")).toBe('Second');
  });
  it('preserves the reading position during streaming and jumps to latest on request', async () => {
    await browser.goto('?long=1');
    await browser.waitFor("document.querySelectorAll('.bubble').length===40");
    await browser.evaluate("__chatFixture.streamDelay=100; document.querySelector('.composer-input').value='Continue'; document.querySelector('.composer').requestSubmit();");
    await browser.waitFor("!!document.querySelector('.bubble-streaming .bubble-content')?.textContent");
    await browser.evaluate("const stream=document.querySelector('.message-stream'); stream.scrollTop=0; stream.dispatchEvent(new Event('scroll'));");
    await browser.waitFor("!document.querySelector('.composer').classList.contains('composer-busy')");
    expect(await browser.evaluate("({top:document.querySelector('.message-stream').scrollTop,jump:!document.querySelector('[data-act=jump-latest]').hidden})")).toEqual({ top: 0, jump: true });
    await browser.evaluate("document.querySelector('[data-act=jump-latest]').click();");
    await browser.waitFor("document.querySelector('[data-act=jump-latest]').hidden");
    expect(await browser.evaluate("(() => {const stream=document.querySelector('.message-stream'); return stream.scrollHeight-stream.scrollTop-stream.clientHeight < 2;})()")).toBe(true);
  });
  it.each([['on', 'ar', 'dark', 390, 844], ['off', 'en', 'light', 1280, 800]])('mounts gate %s locale %s theme %s and selects levels directly', async (gate, locale, theme, width, height) => {
    await browser.goto(`?experience=${gate}&lang=${locale}&theme=${theme}`, width, height);
    await browser.waitFor("document.querySelectorAll('.bubble').length===2");
    expect(await browser.evaluate("document.querySelectorAll('[data-action=translate], [data-action=explain], [data-action=correct]').length")).toBe(gate === 'on' ? 3 : 0);
    await browser.evaluate("document.querySelector('[data-act=chat-settings-open]').click();");
    expect(await browser.evaluate("(() => { const select=document.querySelector('[data-act=select-level]'); select.value='C1'; select.dispatchEvent(new Event('change',{bubbles:true})); return {level:__chatFixture.getConversation().level,experience:document.documentElement.dataset.experience||'off',theme:document.documentElement.dataset.theme}; })()")).toEqual({ level: 'C1', experience: gate === 'on' ? 'next' : 'off', theme });
  });
  it('clears pointer motion when app or OS preferences change, and retires it on unmount', async () => {
    await browser.call('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'no-preference' }] });
    await browser.goto('?experience=off', 1280, 800);
    await browser.evaluate(`(async () => {
      const { createCinemaStage } = await import('/app/components/cinemaStage.js');
      const host = document.createElement('div'); host.style.cssText = 'position:fixed;left:20px;top:100px;width:400px;height:300px';
      document.body.append(host); window.__motionStage = createCinemaStage(host);
      window.__motionHost = host; window.__motionComposer = document.querySelector('.composer');
      window.__movePointers = () => {
        const button = __motionComposer.querySelector('.send-btn'); const rect = button.getBoundingClientRect();
        document.dispatchEvent(new PointerEvent('pointermove', {clientX:rect.x+rect.width/2+15,clientY:rect.y+rect.height/2}));
        host.dispatchEvent(new PointerEvent('pointermove', {clientX:350,clientY:220}));
      };
      __movePointers();
    })()`);
    await browser.waitFor("!!__motionComposer.querySelector('.send-btn').style.getPropertyValue('--mag-x') && !!__motionHost.querySelector('.cinema-portrait-wrap').style.transform");
    await browser.evaluate("document.documentElement.dataset.motion='reduced'; window.dispatchEvent(new Event('habla:accessibility-change'));");
    expect(await browser.evaluate("({mag:__motionComposer.querySelector('.send-btn').style.getPropertyValue('--mag-x'),tilt:__motionHost.querySelector('.cinema-portrait-wrap').style.transform})")).toEqual({ mag: '', tilt: '' });
    await browser.evaluate("document.documentElement.dataset.motion='system'; window.dispatchEvent(new Event('habla:accessibility-change')); __movePointers();");
    await browser.waitFor("!!__motionHost.querySelector('.cinema-portrait-wrap').style.transform");
    await browser.call('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] });
    await browser.waitFor("!__motionComposer.querySelector('.send-btn').style.getPropertyValue('--mag-x') && !__motionHost.querySelector('.cinema-portrait-wrap').style.transform");
    await browser.call('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'no-preference' }] });
    await browser.evaluate("__motionStage.destroy(); __chatFixture.unmount(); __movePointers();");
    await browser.evaluate("new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))");
    expect(await browser.evaluate("({mag:__motionComposer.querySelector('.send-btn').style.getPropertyValue('--mag-x'),tilt:__motionHost.querySelector('.cinema-portrait-wrap').style.transform})")).toEqual({ mag: '', tilt: '' });
  });
  it('uses the focused visual viewport for keyboard space while ignoring pinch zoom and cleaning up', async () => {
    await browser.goto('?empty=1', 390, 844);
    await browser.evaluate(`(() => {
      window.__viewportEvents = 0; document.addEventListener('hablaya:composer-viewport', () => __viewportEvents++);
      window.__simulatedViewport = {height:450,scale:1,offsetTop:0};
      for (const key of Object.keys(__simulatedViewport)) Object.defineProperty(visualViewport,key,{configurable:true,get:()=>__simulatedViewport[key]});
      document.querySelector('.composer-input').blur(); visualViewport.dispatchEvent(new Event('resize'));
    })()`);
    await browser.evaluate("new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))");
    expect(await browser.evaluate("document.querySelector('.chat-shell').hasAttribute('data-keyboard-open')")).toBe(false);
    await browser.evaluate("document.querySelector('.composer-input').focus();");
    await browser.waitFor("document.querySelector('.chat-shell').dataset.keyboardOpen==='true'");
    expect(await browser.evaluate("({height:parseFloat(document.querySelector('.chat-shell').style.getPropertyValue('--chat-visible-height'))>0,transform:document.querySelector('.composer').style.transform})")).toEqual({ height: true, transform: '' });
    await browser.evaluate("__simulatedViewport.scale=2; visualViewport.dispatchEvent(new Event('resize'));");
    await browser.waitFor("!document.querySelector('.chat-shell').hasAttribute('data-keyboard-open')");
    await browser.evaluate("__simulatedViewport.scale=1; visualViewport.dispatchEvent(new Event('resize'));");
    await browser.waitFor("document.querySelector('.chat-shell').dataset.keyboardOpen==='true'");
    await browser.evaluate("document.querySelector('.composer-input').blur();");
    await browser.waitFor("!document.querySelector('.chat-shell').hasAttribute('data-keyboard-open')");
    const events = await browser.evaluate("__chatFixture.unmount(); __viewportEvents");
    await browser.evaluate("visualViewport.dispatchEvent(new Event('resize')); window.dispatchEvent(new Event('orientationchange')); new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))");
    expect(await browser.evaluate('__viewportEvents')).toBe(events);
  });
  it.each([['en', 'es', 'light'], ['es', 'en', 'dark']])('keeps %s A0 Send, model help and mode controls usable with the keyboard open', async (native, target, theme) => {
    const tap = async (selector) => {
      const point = await browser.evaluate(`(() => { const r=document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect(); return {x:r.x+r.width/2,y:r.y+r.height/2}; })()`);
      await browser.call('Input.dispatchTouchEvent', {type:'touchStart',touchPoints:[point]});
      await browser.call('Input.dispatchTouchEvent', {type:'touchEnd',touchPoints:[]});
    };
    const css = process.env.HABLAYA_TEST_DIST_CSS === '1' ? '&css=dist' : '';
    await browser.goto(`?empty=1&lesson=recall&level=A0&lang=${native}&native=${native}&target=${target}&theme=${theme}${css}`, 390, 844);
    await browser.waitFor("!!document.querySelector('.lesson-model-reveal > summary')");
    await browser.evaluate(`(() => {
      window.__simulatedViewport = {height:450,width:390,scale:1,offsetTop:0,offsetLeft:0};
      for (const key of Object.keys(__simulatedViewport)) Object.defineProperty(visualViewport,key,{configurable:true,get:()=>__simulatedViewport[key]});
      const input=document.querySelector('.composer-input'); input.value=${JSON.stringify(target === 'en' ? 'Hello.' : 'Hola.')}; input.dispatchEvent(new Event('input',{bubbles:true})); input.focus();
      visualViewport.dispatchEvent(new Event('resize'));
    })()`);
    await browser.waitFor("document.querySelector('.chat-shell').dataset.keyboardOpen==='true'");
    await browser.evaluate("document.querySelector('.lesson-model-reveal > summary').scrollIntoView({block:'nearest'}); visualViewport.dispatchEvent(new Event('resize'));");
    await browser.evaluate("new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))");
    const controls = await browser.evaluate(`(() => ['.send-btn','.composer-actions-btn','.lesson-model-reveal > summary','#fixture-voice','#fixture-text'].map(selector => {
      const el=document.querySelector(selector), r=el.getBoundingClientRect(), x=r.x+r.width/2, y=r.y+r.height/2;
      return {selector,width:r.width,height:r.height,bounded:r.left>=0&&r.top>=0&&r.right<=visualViewport.width&&r.bottom<=visualViewport.height,
        hittable:el.contains(document.elementFromPoint(x,y)),disabled:!!el.disabled};
    }))()`);
    for (const control of controls) {
      expect(control, JSON.stringify(controls)).toMatchObject({bounded:true,hittable:true,disabled:false});
      expect(control.width,control.selector).toBeGreaterThanOrEqual(44);
      expect(control.height,control.selector).toBeGreaterThanOrEqual(44);
    }
    await tap('.lesson-model-reveal > summary');
    expect(await browser.evaluate("document.querySelector('.lesson-model-reveal').open")).toBe(true);
    await browser.evaluate("document.querySelector('.composer-input').focus(); visualViewport.dispatchEvent(new Event('resize'));");
    await browser.waitFor("document.querySelector('.chat-shell').dataset.keyboardOpen==='true'");
    await tap('.composer-actions-btn');
    await browser.evaluate("document.querySelector('.composer-input').focus(); visualViewport.dispatchEvent(new Event('resize'));");
    await browser.waitFor("document.querySelector('.chat-shell').dataset.keyboardOpen==='true'");
    const voiceSwitch = await browser.evaluate(`(() => {
      const el=document.querySelector('.quick-actions [data-i="0"]'), r=el.getBoundingClientRect();
      return {width:r.width,height:r.height,bounded:r.left>=0&&r.top>=0&&r.right<=visualViewport.width&&r.bottom<=visualViewport.height,
        top:r.top,bottom:r.bottom,hit:document.elementFromPoint(r.x+r.width/2,r.y+r.height/2)?.className,
        hittable:el.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2))};
    })()`);
    expect(voiceSwitch,JSON.stringify(voiceSwitch)).toMatchObject({bounded:true,hittable:true});
    expect(voiceSwitch.width).toBeGreaterThanOrEqual(44); expect(voiceSwitch.height).toBeGreaterThanOrEqual(44);
    await tap('.quick-actions [data-i="0"]');
    expect(await browser.evaluate('__chatFixture.navigations.at(-1)')).toMatchObject({route:'talk',params:{mode:'voice',lessonId:'a0-greetings-core'}});
  });
  it('repositions an open native menu across resized visual viewports without changing focus', async () => {
    await browser.goto('', 800, 700, '/tests/native-overlay-fixture.html');
    await browser.evaluate("document.querySelector('#menu-trigger').style.cssText='position:fixed;right:24px;bottom:24px'; document.querySelector('#menu-trigger').click();");
    expect(await browser.evaluate('document.activeElement.id')).toBe('menu-option');
    await browser.call('Emulation.setDeviceMetricsOverride', { width: 390, height: 450, deviceScaleFactor: 1, mobile: true });
    await browser.waitFor("document.querySelector('.ui-native-menu').getBoundingClientRect().right<=390");
    expect(await browser.evaluate("document.querySelector('.ui-native-menu').getBoundingClientRect().bottom<=450 && document.activeElement.id==='menu-option'")).toBe(true);
    await browser.evaluate(`(() => {
      for (const [key,value] of Object.entries({width:240,height:250,offsetLeft:40,offsetTop:60})) Object.defineProperty(visualViewport,key,{configurable:true,value});
      visualViewport.dispatchEvent(new Event('resize'));
    })()`);
    await browser.waitFor("document.querySelector('.ui-native-menu').getBoundingClientRect().right<=280");
    expect(await browser.evaluate("(() => {const r=document.querySelector('.ui-native-menu').getBoundingClientRect();return {bounded:r.left>=40&&r.top>=60&&r.bottom<=310,focus:document.activeElement.id};})()")).toEqual({ bounded: true, focus: 'menu-option' });
    await browser.evaluate("window.__retiredMenu=document.querySelector('.ui-native-menu'); __nativeMenu.cleanup(); window.__retiredStyle=__retiredMenu.style.cssText; visualViewport.dispatchEvent(new Event('resize')); window.dispatchEvent(new Event('orientationchange'));");
    await browser.evaluate("new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))");
    expect(await browser.evaluate("!__retiredMenu.isConnected && __retiredMenu.style.cssText===__retiredStyle")).toBe(true);
  });
  it('preserves persistent, actionable and focused notices through transient bursts without stale callbacks', async () => {
    await browser.goto('?empty=1');
    await browser.evaluate(`(async () => {
      const { showToast } = await import('/app/components/toast.js');
      window.__noticeCalls = []; window.__actionCalls = 0;
      window.__persistentNotice = showToast('Persistent', 'error', {duration:0});
      window.__actionNotice = showToast('Retry', 'error', {duration:5000,actions:[{label:'Retry',onClick:()=>__actionCalls++}]});
      window.__focusedNotice = showToast('Reading', 'info', {duration:180,onDismiss:r=>__noticeCalls.push('focused:'+r)});
      await new Promise(resolve=>requestAnimationFrame(resolve));
      __focusedNotice.querySelector('button').focus();
      window.__oldNotice = showToast('Old', 'info', {duration:180,onDismiss:r=>__noticeCalls.push('old:'+r)});
      for (let i=0;i<3;i++) showToast('New '+i, 'info', {duration:5000});
      const removed = showToast('Recovered', 'info', {duration:80,onDismiss:r=>__noticeCalls.push('removed:'+r)}); removed.remove();
      await new Promise(resolve=>setTimeout(resolve,300));
    })()`);
    expect(await browser.evaluate("({persistent:__persistentNotice.isConnected,action:__actionNotice.isConnected,focused:__focusedNotice.isConnected,old:__oldNotice.isConnected,calls:__noticeCalls})")).toEqual({ persistent: true, action: true, focused: true, old: false, calls: [] });
    expect(await browser.evaluate("(() => {const action=__actionNotice.querySelector('[data-action-i]');action.click();action.click();return __actionCalls;})()")).toBe(1);
    expect(await browser.evaluate("document.querySelectorAll('.toast:not(.toast-out)').length")).toBeLessThanOrEqual(5);
  });
  it('localizes toast dismissal through document i18n without a global translator', async () => {
    await browser.goto('?empty=1&lang=es');
    const translated = await browser.evaluate(`(async () => {
      delete window.__habla.t;
      const { showToast } = await import('/app/components/toast.js');
      const { t } = await import('/i18n/index.js');
      showToast('Aviso', 'info', {duration:0});
      return t('common.dismiss');
    })()`);
    expect(translated).toBeTruthy();
    expect(translated).not.toBe('Dismiss');
    await browser.waitFor(`document.querySelector('.toast-close')?.getAttribute('aria-label')===${JSON.stringify(translated)}`);
  });
});
