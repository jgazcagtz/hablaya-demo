import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const source = readFileSync('app/views/voice2.js', 'utf8');

describe('Voice setup focus lifecycle', () => {
  it('moves focus into setup and restores it to the More Controls trigger', () => {
    const scheduler = source.slice(
      source.indexOf('function scheduleVoiceSetupFocus'),
      source.indexOf('function setSetupOpen'),
    );
    const setter = source.slice(
      source.indexOf('function setSetupOpen'),
      source.indexOf('function setStatus'),
    );

    expect(scheduler).toContain('[data-slot="setup-sheet"] [data-act="setup-close"]');
    expect(scheduler).toContain('[data-act="more-controls"]');
    expect(scheduler).toContain('Boolean(state.setupOpen) !== Boolean(open)');
    expect(setter).toContain('const wasOpen = Boolean(state.setupOpen);');
    expect(setter).toContain('if (state.setupOpen !== wasOpen)');
    expect(setter).toContain('scheduleVoiceSetupFocus(root, state.setupOpen);');
  });

  it('routes explicit, Escape, and connection close paths through the focus owner', () => {
    const keyboard = source.slice(
      source.indexOf('function bindKeyboardShortcuts'),
      source.indexOf('function unbindKeyboardShortcuts'),
    );
    const dock = source.slice(
      source.indexOf('function bindDock'),
      source.indexOf('function unbindDock'),
    );
    const connected = source.slice(
      source.indexOf('function markConnected'),
      source.indexOf('async function connect'),
    );

    expect(keyboard).toMatch(/if \(state\?\.setupOpen\)[\s\S]*?setSetupOpen\(root, false\);/);
    expect(dock).toContain("if (act === 'setup-close')  { setSetupOpen(root, false); return; }");
    expect(dock).toContain("if (act === 'setup-use')    { setSetupOpen(root, false); return; }");
    expect(connected).toContain('setSetupOpen(root, false, { track: false });');
  });
});
