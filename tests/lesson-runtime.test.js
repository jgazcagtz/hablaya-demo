import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { chromePath, startChatBrowser } from './helpers/chat-browser.js';

describe.skipIf(!chromePath)('mounted lesson response and feedback lifecycle', () => {
  let browser;
  beforeAll(async () => { browser = await startChatBrowser(); }, 40000);
  afterAll(async () => { await browser?.close(); });
  const open = (query = '') => browser.goto(query, 1024, 800, '/tests/lesson-runtime-fixture.html');
  const click = (action) => browser.evaluate(`document.querySelector('[data-act="${action}"]').click()`);
  const submit = () => browser.evaluate(`document.querySelector('[data-form="lesson-check"]').requestSubmit()`);
  const draft = (value) => browser.evaluate(`(() => { const input = document.querySelector('[name="answer"]'); input.focus(); input.value = ${JSON.stringify(value)}; input.dispatchEvent(new Event('input', { bubbles: true })); })()`);

  it.each(['default', 'next'])('preserves a text draft and caret during hint/audio updates with gate %s', async (gate) => {
    await open(`?experience=${gate}`);
    await draft('I am Ana, from Mexico.');
    await browser.evaluate("document.querySelector('[name=answer]').setSelectionRange(5, 8)");
    await click('exercise-hint');
    expect(await browser.evaluate("({value:document.querySelector('[name=answer]').value,start:document.activeElement.selectionStart,end:document.activeElement.selectionEnd,field:document.activeElement.name})"))
      .toEqual({ value: 'I am Ana, from Mexico.', start: 5, end: 8, field: 'answer' });
    await click('exercise-audio');
    await browser.waitFor('!!__lessonFixture.audio');
    await browser.evaluate('__lessonFixture.audio.onEnd()');
    expect(await browser.evaluate("document.querySelector('[name=answer]').value")).toBe('I am Ana, from Mexico.');
    await browser.evaluate('__lessonFixture.audioFailure = true');
    await click('exercise-audio');
    await browser.waitFor('__lessonFixture.toasts.length > 0');
    expect(await browser.evaluate("document.querySelector('[name=answer]').value")).toBe('I am Ana, from Mexico.');
    expect(await browser.evaluate("(() => {const input=document.querySelector('[name=answer]'); return document.getElementById(input.getAttribute('aria-labelledby')).textContent;})()"))
      .toBe('Introduce yourself in a full sentence.');
  });

  it.each(['choice', 'pairs', 'order'])('preserves %s selections when the lesson redraws', async (mode) => {
    await open(`?mode=${mode}`);
    const before = await browser.evaluate(`(() => {
      const controls=[...document.querySelectorAll('[data-form="lesson-check"] input, [data-form="lesson-check"] select')];
      controls.forEach((control, index) => { if(control.type==='radio') control.checked=index===1; else control.selectedIndex=index+1; control.dispatchEvent(new Event('change',{bubbles:true})); });
      controls.at(-1).focus();
      return controls.map(control=>({name:control.name,value:control.value,checked:control.checked===true}));
    })()`);
    await click('exercise-hint');
    expect(await browser.evaluate("[...document.querySelectorAll('[data-form=lesson-check] input, [data-form=lesson-check] select')].map(control=>({name:control.name,value:control.value,checked:control.checked===true}))")).toEqual(before);
  });

  it('retains a long response through provider failure and a server-authorized retry', async () => {
    await open('?mode=long');
    await draft('I am Ana. I live in Mexico City.');
    await browser.evaluate('__lessonFixture.gradeQueue.push({error:true}, {complete:false,correctness:false}, {complete:true,correctness:true})');
    await submit();
    await browser.waitFor('__lessonFixture.toasts.length === 1');
    expect(await browser.evaluate("document.querySelector('textarea').value")).toBe('I am Ana. I live in Mexico City.');
    await submit();
    await browser.waitFor("document.querySelector('[data-slot=feedback]').textContent.includes('Feedback for exercise-one')");
    expect(await browser.evaluate("({value:document.querySelector('textarea').value,prompt:document.querySelector('.lesson-exercise-prompt').textContent,continue:!!document.querySelector('[data-act=exercise-continue]')})"))
      .toEqual({ value: 'I am Ana. I live in Mexico City.', prompt: 'Introduce yourself in a full sentence.', continue: false });
    await draft('I am Ana and I live in Mexico City.');
    await submit();
    await browser.waitFor("!!document.querySelector('[data-act=exercise-continue]')");
    expect(await browser.evaluate("__lessonFixture.calls.filter(call=>call.path.endsWith('action=grade')).map(call=>call.body.answer)"))
      .toEqual(['I am Ana. I live in Mexico City.', 'I am Ana. I live in Mexico City.', 'I am Ana and I live in Mexico City.']);
  });

  it('keeps feedback on the answered question and requires Continue before the next question and Finish', async () => {
    await open('?experience=next');
    await draft('I am Ana.'); await submit();
    await browser.waitFor("!!document.querySelector('[data-act=exercise-continue]')");
    expect(await browser.evaluate("({prompt:document.querySelector('.lesson-exercise-prompt').textContent,value:document.querySelector('[name=answer]').value,disabled:document.querySelector('[name=answer]').disabled,feedback:document.activeElement.dataset.slot,finish:!!document.querySelector('[data-act=complete]')})"))
      .toEqual({ prompt: 'Introduce yourself in a full sentence.', value: 'I am Ana.', disabled: true, feedback: 'feedback', finish: false });
    await click('exercise-continue');
    expect(await browser.evaluate("({prompt:document.querySelector('.lesson-exercise-prompt').textContent,value:document.querySelector('[name=answer]').value,feedback:document.querySelector('[data-slot=feedback]').textContent.trim(),focus:document.activeElement.className})"))
      .toEqual({ prompt: 'Say where you live.', value: '', feedback: '', focus: 'lesson-exercise-prompt' });
    await draft('I live in Mexico.'); await submit();
    await browser.waitFor("!!document.querySelector('[data-act=exercise-continue]')");
    expect(await browser.evaluate("({prompt:document.querySelector('.lesson-exercise-prompt').textContent,feedback:document.querySelector('[data-slot=feedback]').textContent,finish:!!document.querySelector('[data-act=complete]'),completed:__lessonFixture.calls.some(call=>call.path.endsWith('action=complete'))})"))
      .toMatchObject({ prompt: 'Say where you live.', feedback: expect.stringContaining('Feedback for exercise-two'), finish: false, completed: false });
    await click('exercise-continue');
    expect(await browser.evaluate("document.activeElement.dataset.act")).toBe('complete');
    await click('complete');
    await browser.waitFor("!!document.querySelector('[data-act=next-action]')");
    expect(await browser.evaluate("({primary:[...document.querySelectorAll('.lesson-complete-actions .btn-primary')].map(button=>button.dataset.act),footer:document.querySelector('.lesson-v3-footer [data-act=next]').classList.contains('btn-secondary')})"))
      .toEqual({ primary: ['next-action'], footer: true });
    await click('next-action');
    expect(await browser.evaluate('__lessonFixture.navigations.at(-1)')).toEqual({ route: 'talk', params: { mode: 'text' } });
  });

  it('clears drafts on switching attempts and ignores the previous attempt response', async () => {
    await open(); await draft('Private draft from the old attempt');
    await browser.evaluate('__lessonFixture.gradeDeferred = true');
    await submit(); await browser.waitFor('__lessonFixture.gradePending.length === 1');
    await click('next'); await browser.waitFor('__lessonFixture.starts === 2 && !!document.querySelector("[name=answer]")');
    expect(await browser.evaluate("document.querySelector('[name=answer]').value")).toBe('');
    await draft('A new lesson draft');
    await browser.evaluate('__lessonFixture.gradePending.shift()()');
    expect(await browser.evaluate("({value:document.querySelector('[name=answer]').value,feedback:document.querySelector('[data-slot=feedback]').textContent.trim(),busy:document.querySelector('[type=submit]').disabled})"))
      .toEqual({ value: 'A new lesson draft', feedback: '', busy: false });
    await browser.evaluate('__lessonFixture.mount()');
    expect(await browser.evaluate("document.querySelector('[name=answer]').value")).toBe('');
  });

  it('locks the submitted response while grading and restores caret and focus after a network failure', async () => {
    await open(); await draft('I am Ana.');
    await browser.evaluate("__lessonFixture.gradeDeferred=true; __lessonFixture.gradeQueue.push({error:true}); document.querySelector('[name=answer]').setSelectionRange(2, 5)");
    await submit();
    await browser.waitFor('__lessonFixture.gradePending.length === 1');
    expect(await browser.evaluate("({disabled:document.querySelector('[name=answer]').disabled,busy:document.querySelector('[data-form=lesson-check]').getAttribute('aria-busy'),focus:document.activeElement.className})"))
      .toEqual({ disabled: true, busy: 'true', focus: 'lesson-exercise-prompt' });
    await browser.evaluate('__lessonFixture.gradePending.shift()()');
    await browser.waitFor('__lessonFixture.toasts.length === 1');
    expect(await browser.evaluate("({value:document.activeElement.value,start:document.activeElement.selectionStart,end:document.activeElement.selectionEnd,disabled:document.activeElement.disabled})"))
      .toEqual({ value: 'I am Ana.', start: 2, end: 5, disabled: false });
  });

  it('honors reduced motion when moving to the assessment', async () => {
    await open();
    await browser.evaluate(`(() => {document.documentElement.dataset.motion='reduced'; const button=document.createElement('button'); button.dataset.act='focus-check'; document.querySelector('#fixture-root').append(button); document.querySelector('.lesson-check-card').scrollIntoView=(options)=>{__lessonFixture.scroll=options}; button.click();})()`);
    expect(await browser.evaluate('__lessonFixture.scroll')).toEqual({ behavior: 'auto', block: 'center' });
  });
});
