import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { chromePath, startChatBrowser } from './helpers/chat-browser.js';

describe.skipIf(!chromePath)('learning controls keyboard and state behavior', () => {
  let browser;
  beforeAll(async () => { browser = await startChatBrowser(); }, 40000);
  afterAll(async () => { await browser?.close(); });
  const key = async (key, code = key, modifiers = 0) => {
    await browser.call('Input.dispatchKeyEvent', { type: 'keyDown', key, code, modifiers });
    await browser.call('Input.dispatchKeyEvent', { type: 'keyUp', key, code, modifiers });
  };
  const onboarding = () => browser.goto('', 1280, 900, '/tests/onboarding-runtime-fixture.html');
  async function selectLanguages() {
    await browser.evaluate(`document.querySelector('[data-slot="native-picker"] [data-code="es"]').click(); document.querySelector('[data-slot="target-picker"] [data-code="en"]').click(); document.querySelector('[data-act="next"]').click();`);
  }

  it('announces language selection and retains focus when the expanded picker repaints', async () => {
    await onboarding();
    expect(await browser.evaluate(`(() => {
      const tile=document.querySelector('[data-slot="native-picker"] [data-code="es"]'); tile.focus(); tile.click();
      return { code:document.activeElement.dataset.code, selected:document.activeElement.getAttribute('aria-pressed'), count:document.querySelectorAll('[data-slot="native-picker"] [aria-pressed="true"]').length };
    })()`)).toEqual({ code: 'es', selected: 'true', count: 1 });
  });

  it('clears completed placement after changing target and on stale resume', async () => {
    await onboarding(); await selectLanguages();
    await browser.evaluate(`document.querySelector('[data-act="check-placement"]').click(); document.querySelector('[data-fixture-placement]').click();`);
    await browser.waitFor("document.querySelector('[data-act=back]') && __onboardingFixture.snapshot()?.step===3");
    expect(await browser.evaluate('__onboardingFixture.snapshot().placementResult.targetLanguage')).toBe('en');
    await browser.evaluate(`document.querySelector('[data-act="back"]').click(); document.querySelector('[data-act="back"]').click(); document.querySelector('[data-slot="target-picker"] [data-code="fr"]').click(); document.querySelector('[data-act="next"]').click();`);
    expect(await browser.evaluate(`({ completed:__onboardingFixture.snapshot().placementCompleted, level:__onboardingFixture.snapshot().level, disabled:document.querySelector('[data-act="next"]').disabled, a0:!!document.querySelector('[data-act="start-a0"]') })`)).toEqual({ completed: false, level: '', disabled: true, a0: true });
    await browser.evaluate(`__onboardingFixture.restore({...__onboardingFixture.snapshot(),step:3,placementCompleted:true,level:'B1',placementResult:{cefrLevel:'B1',targetLanguage:'en'},goals:['travel']});`);
    expect(await browser.evaluate(`!!document.querySelector('[data-act="start-a0"]') && document.querySelector('[data-act="next"]').disabled`)).toBe(true);
    await browser.evaluate(`__onboardingFixture.restore({...__onboardingFixture.snapshot(),step:3,placementCompleted:true,level:'B1',placementResult:{cefrLevel:'B1'},goals:['travel']});`);
    expect(await browser.evaluate(`!!document.querySelector('[data-act="start-a0"]') && document.querySelector('[data-act="next"]').disabled`)).toBe(true);
    expect(await browser.evaluate(`__onboardingFixture.calls.some(call=>call.path==='/api/plan')`)).toBe(false);
  });

  it('preserves an explicit A0 start for the selected language through resume', async () => {
    await onboarding(); await selectLanguages();
    await browser.evaluate(`document.querySelector('[data-act="start-a0"]').click();`);
    await browser.waitFor("__onboardingFixture.snapshot()?.step===3");
    expect(await browser.evaluate(`({result:__onboardingFixture.snapshot().placementResult,body:__onboardingFixture.calls.find(x=>x.path==='/api/me').body})`)).toMatchObject({ result: { cefrLevel: 'A0', targetLanguage: 'en', source: 'a0_self_start' }, body: { targetLanguage: 'en', cefrLevel: 'A0' } });
    await browser.evaluate(`__onboardingFixture.remount(); document.querySelector('[data-act="back"]').click();`);
    expect(await browser.evaluate(`!!document.querySelector('[data-act="retake-placement"]') && !document.querySelector('[data-act="next"]').disabled`)).toBe(true);
  });

  it('ignores a delayed A0 response after changing the target language', async () => {
    await onboarding(); await selectLanguages();
    await browser.evaluate(`__onboardingFixture.deferA0=true; document.querySelector('[data-act="start-a0"]').click(); document.querySelector('[data-act="back"]').click(); document.querySelector('[data-slot="target-picker"] [data-code="fr"]').click(); __onboardingFixture.resolveA0({});`);
    expect(await browser.evaluate(`({language:__onboardingFixture.snapshot().targetLanguage,completed:__onboardingFixture.snapshot().placementCompleted})`)).toEqual({ language: 'fr', completed: false });
  });

  it('discards a delayed A0 rejection after unmount without affecting the next view', async () => {
    await onboarding(); await selectLanguages();
    await browser.evaluate(`__onboardingFixture.deferA0=true; document.querySelector('[data-act="start-a0"]').click();`);
    await browser.waitFor("typeof __onboardingFixture.rejectA0==='function'");
    const outcome = await browser.evaluate(`(async () => {
      const errors=[];
      const onUnhandled=(event)=>{errors.push(String(event.reason?.message||event.reason));event.preventDefault();};
      window.addEventListener('unhandledrejection',onUnhandled);
      const onboarding=await import('/app/views/onboarding.js');
      onboarding.unmount();
      const root=document.querySelector('#fixture-root');
      root.innerHTML='<section data-fixture-next-view><label>Next view draft<input data-fixture-next-input value="Keep this draft"></label><button type="button" data-fixture-next-action disabled>Next view action</button></section>';
      const input=root.querySelector('[data-fixture-next-input]');input.focus();
      const before=root.innerHTML,checkpoint=sessionStorage.getItem('habla.onboarding');
      let mutations=0;
      const observer=new MutationObserver((records)=>{mutations+=records.length;});
      observer.observe(root,{subtree:true,childList:true,attributes:true,characterData:true});
      __onboardingFixture.rejectA0(new Error('Delayed A0 fixture rejection'));
      // Let the rejected API promise propagate through the async click path
      // and through the browser's unhandledrejection reporting turn.
      await new Promise(resolve=>setTimeout(resolve,75));
      observer.disconnect();window.removeEventListener('unhandledrejection',onUnhandled);
      return {errors,mutations,unchanged:root.innerHTML===before,checkpointUnchanged:sessionStorage.getItem('habla.onboarding')===checkpoint,
        draft:input.value,focused:document.activeElement===input,actionDisabled:root.querySelector('[data-fixture-next-action]').disabled,
        toasts:document.querySelectorAll('#toast-root .toast').length};
    })()`);
    expect(outcome).toEqual({ errors: [], mutations: 0, unchanged: true, checkpointUnchanged: true, draft: 'Keep this draft', focused: true, actionDisabled: true, toasts: 0 });
  });

  it.each(['on', 'off'])('explains words by keyboard with one stop per message and restores focus, gate %s', async (gate) => {
    await browser.goto(`?experience=${gate}`, 1280, 900);
    await browser.waitFor("document.querySelectorAll('.bubble-assistant .word-token').length>2");
    expect(await browser.evaluate("document.querySelectorAll('.bubble-assistant .word-token[tabindex=\"0\"]').length")).toBe(1);
    await browser.evaluate("document.querySelector('.bubble-assistant .word-token').focus();");
    await key('ArrowRight');
    expect(await browser.evaluate('document.activeElement.dataset.word')).toBe('went');
    for (const [pressed, expected] of [['ArrowDown', 'home'], ['ArrowUp', 'went'], ['End', 'next'], ['Home', 'You'], ['ArrowRight', 'went']]) {
      await key(pressed);
      expect(await browser.evaluate(`({word:document.activeElement.dataset.word,token:document.activeElement.matches('.bubble-assistant .word-token'),stops:document.querySelectorAll('.bubble-assistant .word-token[tabindex="0"]').length})`), `${gate}: ${pressed}`)
        .toEqual({ word: expected, token: true, stops: 1 });
    }
    await key('Enter');
    await browser.waitFor("document.querySelector('.word-popover-translation')?.textContent==='Meaning: went'");
    expect(await browser.evaluate("document.activeElement.classList.contains('word-popover-close')")).toBe(true);
    expect(await browser.evaluate("document.querySelector('.word-popover-body').getAttribute('aria-busy')")).toBe('false');
    await key('Tab', 'Tab', 8);
    expect(await browser.evaluate("document.activeElement.dataset.act")).toBe('speak');
    await key('Tab');
    expect(await browser.evaluate("document.activeElement.classList.contains('word-popover-close')")).toBe(true);
    await key('Escape');
    expect(await browser.evaluate("({closed:!document.querySelector('.word-popover'),word:document.activeElement.dataset.word})")).toEqual({ closed: true, word: 'went' });
    await key(' ', 'Space');
    await browser.waitFor("document.querySelector('.word-popover-translation')?.textContent==='Meaning: went'");
    expect(await browser.evaluate("document.activeElement.classList.contains('word-popover-close')")).toBe(true);
    await key('Escape');
    expect(await browser.evaluate("({closed:!document.querySelector('.word-popover'),word:document.activeElement.dataset.word})")).toEqual({ closed: true, word: 'went' });
  });

  it('announces explanation failure and discards results after close or unmount', async () => {
    await browser.goto();
    await browser.evaluate("__chatFixture.explainFailure=true; document.querySelector('.bubble-assistant .word-token').click();");
    await browser.waitFor("!!document.querySelector('.word-popover-body[role=alert]')");
    await key('Escape');
    await browser.evaluate("__chatFixture.explainFailure=false; __chatFixture.explainDeferred=true; document.querySelector('.bubble-assistant .word-token').click();");
    await browser.waitFor("typeof __chatFixture.resolveExplanation==='function'");
    await browser.evaluate("__chatFixture.unmount(); __chatFixture.resolveExplanation();");
    expect(await browser.evaluate("document.querySelector('.word-popover')===null")).toBe(true);
  });
});
