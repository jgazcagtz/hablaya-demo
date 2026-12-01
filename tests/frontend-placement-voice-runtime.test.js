import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { chromePath, startChatBrowser } from './helpers/chat-browser.js';

describe.skipIf(!chromePath)('mounted oral placement v2 browser behavior', () => {
  let browser;
  beforeAll(async () => { browser = await startChatBrowser(); }, 40000);
  afterAll(async () => { await browser?.close(); });
  const goto = (query = '', width = 390, height = 844) => browser.goto(query, width, height, '/tests/placement-voice-runtime-fixture.html');
  async function clickVisible(selector) {
    const query = JSON.stringify(selector);
    await browser.evaluate(`document.querySelector(${query})?.scrollIntoView({block:'center',inline:'nearest'})`);
    const point = await browser.evaluate(`(() => {const el=document.querySelector(${query});if(!el)throw Error('missing control');const r=el.getBoundingClientRect(),x=r.x+r.width/2,y=r.y+r.height/2;return {x,y,visible:r.width>0&&r.height>0&&r.top>=0&&r.left>=0&&r.bottom<=innerHeight&&r.right<=innerWidth&&!el.disabled&&el.contains(document.elementFromPoint(x,y))};})()`);
    expect(point.visible).toBe(true);
    await browser.call('Input.dispatchMouseEvent', { type: 'mousePressed', x: point.x, y: point.y, button: 'left', clickCount: 1 });
    await browser.call('Input.dispatchMouseEvent', { type: 'mouseReleased', x: point.x, y: point.y, button: 'left', clickCount: 1 });
  }
  async function recordAnswer() {
    await clickVisible('[data-act=record]');
    await browser.waitFor("__placementVoiceFixture.recorder?.state==='recording'");
    await clickVisible('[data-act=stop]');
  }

  it.each([['es', 390, 844], ['ar', 320, 568]])('renders oral controls and submits recorded audio at %s %sx%s', async (language, width, height) => {
    await goto(`?lang=${language}`, width, height);
    await browser.waitFor("!!document.querySelector('[data-act=record]')");
    const initial = await browser.evaluate(`({inputs:document.querySelectorAll('#fixture-root textarea,#fixture-root input').length,mic:__placementVoiceFixture.micRequests,overflow:document.documentElement.scrollWidth>innerWidth+1,dir:getComputedStyle(document.documentElement).direction,prompt:document.querySelector('[data-slot=speaking-prompt]').textContent})`);
    expect(initial).toMatchObject({ inputs: 0, mic: 0, overflow: false, dir: language === 'ar' ? 'rtl' : 'ltr' });
    expect(initial.prompt).toContain('Tell me your name');
    expect(await browser.evaluate("getComputedStyle(document.querySelector('[data-slot=speaking-prompt]')).direction")).toBe('ltr');
    await clickVisible('[data-act=play]');
    await browser.waitFor('__placementVoiceFixture.playbacks===1');
    await recordAnswer();
    await browser.waitFor('__placementVoiceFixture.index===1');
    expect(await browser.evaluate("document.querySelector('[data-slot=speaking-prompt]').textContent")).toContain('yesterday');
    const upload = await browser.evaluate("__placementVoiceFixture.calls.find(call=>call.path==='/api/placement/speaking/answer').body");
    expect(upload.audioBase64.length).toBeGreaterThan(0);
    expect(upload.transcript).toBeUndefined();
    expect(upload.mime).toBe('audio/webm;codecs=opus');
    expect(await browser.evaluate('({bitrate:__placementVoiceFixture.recorderBitrate,timeslice:__placementVoiceFixture.recorderTimeslice,stops:__placementVoiceFixture.trackStops,playbackStops:__placementVoiceFixture.playbackStops})')).toEqual({ bitrate: 64000, timeslice: 250, stops: 1, playbackStops: 1 });
  });

  it('completes four spoken turns, discloses provisional scope and offers donation for a blocked retake', async () => {
    await goto();
    for (let index = 0; index < 4; index++) {
      await browser.waitFor("!!document.querySelector('[data-act=record]')");
      await recordAnswer();
      await browser.waitFor(`__placementVoiceFixture.index===${index + 1}`);
    }
    await browser.waitFor("!!document.querySelector('.placement-result')");
    expect(await browser.evaluate("document.querySelector('.placement-result').textContent")).toContain('Estimación oral provisional');
    expect(await browser.evaluate("document.querySelectorAll('.placement-skill-row').length")).toBe(0);
    await clickVisible('[data-act=retake]');
    await browser.waitFor("!!document.querySelector('[data-act=donate]')");
    expect(await browser.evaluate("document.querySelector('.placement-error').textContent")).not.toContain('placement_retake_unlock_required');
    await clickVisible('[data-act=donate]');
    expect(await browser.evaluate('__placementVoiceFixture.donationReason')).toBe('placement_retake');
    await clickVisible('[data-act=skip]');
    await browser.waitFor("!!document.querySelector('.placement-result')");
    await clickVisible('[data-act=continue]');
    expect(await browser.evaluate('__placementVoiceFixture.completed')).toBe(1);
  });

  it('closes mid-capture without uploading or leaving the microphone active', async () => {
    await goto();
    await clickVisible('[data-act=record]');
    await browser.waitFor("__placementVoiceFixture.recorder?.state==='recording'");
    await clickVisible('[data-fixture-dismiss]');
    await browser.waitFor('__placementVoiceFixture.trackStops===1');
    expect(await browser.evaluate("({recording:__placementVoiceFixture.recorder.state,uploads:__placementVoiceFixture.calls.filter(call=>call.path==='/api/placement/speaking/answer').length,content:document.querySelector('#fixture-root').textContent})")).toEqual({ recording: 'inactive', uploads: 0, content: '' });
  });

  it('aborts an in-flight upload on close and ignores its late completion', async () => {
    await goto('?deferUpload=1');
    await recordAnswer();
    await browser.waitFor("typeof __placementVoiceFixture.resolveUpload==='function'");
    await clickVisible('[data-fixture-dismiss]');
    await browser.waitFor('__placementVoiceFixture.uploadAborts===1');
    await browser.evaluate('__placementVoiceFixture.resolveUpload()');
    expect(await browser.evaluate("({stops:__placementVoiceFixture.trackStops,content:document.querySelector('#fixture-root').textContent})")).toEqual({ stops: 1, content: '' });
  });

  it('shows recoverable microphone-permission instructions without advancing', async () => {
    await goto('?denyMic=1&lang=es');
    await clickVisible('[data-act=record]');
    await browser.waitFor("document.querySelector('[data-slot=speaking-status]').textContent.includes('Permite el acceso')");
    expect(await browser.evaluate('({index:__placementVoiceFixture.index,uploads:__placementVoiceFixture.calls.filter(call=>call.path===\'/api/placement/speaking/answer\').length})')).toEqual({ index: 0, uploads: 0 });
    await clickVisible('[data-act=skip]');
    expect(await browser.evaluate('__placementVoiceFixture.cancelled')).toBe(1);
  });
});
