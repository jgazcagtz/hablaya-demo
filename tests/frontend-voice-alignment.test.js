import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { chromePath, startChatBrowser } from './helpers/chat-browser.js';

describe.skipIf(!chromePath)('real V2 Voice metered REST alignment', () => {
  let browser;
  beforeAll(async () => { browser = await startChatBrowser(); }, 40000);
  afterAll(async () => { await browser?.close(); });
  const begin = async (mode) => {
    await browser.goto(`?alignment=${mode}`, 390, 844, '/tests/voice-runtime-fixture.html');
    await browser.waitFor("document.querySelector('[data-voice-pref=inputMode]').value==='push-to-talk'");
    await browser.evaluate("document.querySelector('[data-act=connect]').click();");
    await browser.waitFor("!document.querySelector('[data-act=voice-help-answer]').disabled");
    await browser.evaluate("document.querySelector('[data-act=voice-help-answer]').click();");
    await browser.waitFor("__voiceFixture.calls.some(call=>call.path==='/api/tts')");
  };
  it('uses provider timing to move word highlights with the audio clock and records only heard text', async () => {
    await begin('timing');
    await browser.waitFor("document.querySelector('.caption-now').textContent==='Hello world.' && __voiceFixture.audioElements.length===1");
    expect(await browser.evaluate("__voiceFixture.calls.find(call=>call.path==='/api/tts').body")).toMatchObject({ timestamps: true, latencyMode: 'low', speechSpeed: 0.85 });
    await browser.evaluate('__voiceFixture.audioElements[0].currentTime=2.5;');
    await browser.waitFor("document.querySelector('.caption-now .word-token--current')?.textContent==='Hello'");
    await browser.evaluate('__voiceFixture.audioElements[0].currentTime=4.3;');
    await browser.waitFor("document.querySelector('.caption-now .word-token--current')?.textContent==='world'");
    await browser.evaluate('__voiceFixture.audioElements[0].onended();');
    await browser.waitFor("__voiceFixture.calls.some(call=>call.path==='/api/voice/turn-played' && call.body.heardContent==='Hello world.')");
    expect(await browser.evaluate("__voiceFixture.calls.some(call=>call.path==='/api/voice/tts-token')")).toBe(false);
    await browser.evaluate('__voiceFixture.unmount();');
  });
  it('cancels an unfinished timestamp body before any audio or heard-text receipt', async () => {
    await begin('cancel'); await browser.waitFor("typeof __voiceFixture.deliverAudio==='function'");
    await browser.evaluate("document.querySelector('.voice2-compact-portrait').click();");
    await browser.waitFor('__voiceFixture.audioStreamCancels===1');
    expect(await browser.evaluate("({plays:__voiceFixture.playbackStarts,heard:__voiceFixture.calls.some(call=>call.path==='/api/voice/turn-played' && !!call.body.heardContent)})")).toEqual({ plays: 0, heard: false });
    await browser.evaluate('__voiceFixture.unmount();');
  });
  it('falls back once to ordinary quota-metered REST when timestamp synthesis is unavailable', async () => {
    await begin('fallback');
    await browser.waitFor('__voiceFixture.playbackStarts===1');
    expect(await browser.evaluate("__voiceFixture.calls.filter(call=>call.path==='/api/tts').map(call=>!!call.body.timestamps)")).toEqual([true, false]);
    expect(await browser.evaluate("__voiceFixture.calls.some(call=>call.path==='/api/voice/tts-token')")).toBe(false);
    await browser.evaluate('__voiceFixture.unmount();');
  });
  it('rejects a truncated timestamp stream without playback or a completed heard-text receipt', async () => {
    await begin('truncated');
    await browser.waitFor("document.querySelector('.voice2-shell').dataset.state==='idle'");
    expect(await browser.evaluate("({plays:__voiceFixture.playbackStarts,heard:__voiceFixture.calls.some(call=>call.path==='/api/voice/turn-played' && !!call.body.heardContent),assistant:__voiceFixture.getConversation().messages.some(message=>message.role==='assistant')})")).toEqual({ plays: 0, heard: false, assistant: false });
    expect(await browser.evaluate("__voiceFixture.calls.filter(call=>call.path==='/api/tts').length")).toBe(1);
    await browser.evaluate('__voiceFixture.unmount();');
  });
});
