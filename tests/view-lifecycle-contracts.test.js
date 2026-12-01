import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const root = process.cwd();
const read = (file) => fs.readFileSync(path.join(root, file), 'utf8');

describe('route remount lifecycle contracts', () => {
  it('Settings aborts its previous mount and owns global listeners', () => {
    const source = read('app/views/settings.js');
    expect(source).toContain('_mountAbort?.abort()');
    expect(source).toContain('_mountAbort = new AbortController()');
    expect(source).toContain("window.addEventListener('habla:theme-change', syncOledRowVisibility, { signal: _mountAbort.signal })");
    expect(source).toMatch(/export function unmount\(\)[\s\S]*?_mountAbort\?\.abort\(\)[\s\S]*?_mountAbort = null/);
  });

  it('Talk remounts by unmounting the active text or voice implementation', () => {
    const source = read('app/views/talk.js');
    expect(source.match(/_active\.unmount\(\)/g)?.length).toBeGreaterThanOrEqual(2);
    expect(source).toMatch(/export function unmount\(\)[\s\S]*?_active = null[\s\S]*?_activeMode = null/);
    expect(source).toContain("manifest?.modeCss?.talk?.[mode]");
    expect(source).toContain("setAttribute('data-talk-mode', mode)");
    expect(source).toMatch(/export function unmount\(\)[\s\S]*?removeAttribute\('data-talk-mode'\)[\s\S]*?disableTalkModeCss\(\)/);
  });

  it('Voice releases keyboard, dock, audio, media, and stage ownership', () => {
    const source = read('app/views/voice2.js');
    expect(source).toMatch(/export function unmount\(\)[\s\S]*?unbindKeyboardShortcuts\(\)[\s\S]*?unbindDock\(\)[\s\S]*?cleanup\(\)/);
    expect(source).toContain("state.turnController?.abort?.('voice_cleanup')");
    expect(source).toContain('stage.destroy()');
    expect(source).toMatch(/function cleanup\(\)[\s\S]*?micStream\.getTracks\(\)\.forEach/);
  });

  it('Practice aborts listeners and stops audio and microphone tracks', () => {
    const source = read('app/views/practice.js');
    expect(source).toMatch(/export function unmount\(\)[\s\S]*?_mountSeq\+\+[\s\S]*?_hubAbort\?\.abort\(\)[\s\S]*?_mixedAbort\?\.abort\(\)/);
    expect(source).toContain('_mixed?.audioHandle?.stop?.()');
    expect(source).toContain('_mixed?.micStream?.getTracks?.().forEach((track) => track.stop())');
    expect(source).toContain('shouldAbortMount(seq, _mountSeq, root.isConnected)');
    expect(source).toContain('async function mountHub(root, seq)');
    expect(source).toContain("signal,");
    expect(source).toContain("}, { signal });");
    expect(source).toMatch(/async function mountHub\(root, seq\)[\s\S]*?await resolveUserPrefs\(\{\s*signal,[\s\S]*?\}\)[\s\S]*?await api\([\s\S]*?signal[\s\S]*?root\.addEventListener\('click',[\s\S]*?\{ signal \}\)/);
    expect(source).toContain("data-practice-route=\"you\"");
    expect(source).toContain('recommendationHasTopicHref(recommendation)');
  });

  it('Games clears timers, stops audio, aborts work, and invalidates stale loads', () => {
    const source = read('app/views/games.js');
    expect(source).toMatch(/export function unmount\(\)[\s\S]*?clearTimer\(\)[\s\S]*?audioHandle\?\.stop\?\.\(\)[\s\S]*?_abort\?\.abort\(\)[\s\S]*?_loadSeq\+\+/);
    expect(source).toContain('seq !== _loadSeq || !root.isConnected');
  });

  it('Vocab aborts listeners and invalidates stale async writes', () => {
    const source = read('app/views/vocab.js');
    expect(source).toMatch(/export function unmount\(\)[\s\S]*?_viewAbort\?\.abort\(\)[\s\S]*?_loadSeq\+\+[\s\S]*?resetSession\(\)/);
    expect(source).toContain('seq !== _loadSeq || !root?.isConnected');
    expect(source).toContain("}, { signal: _viewAbort.signal });");
  });
});
