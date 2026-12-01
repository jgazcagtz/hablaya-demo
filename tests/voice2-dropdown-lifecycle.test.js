import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const source = readFileSync('app/views/voice2.js', 'utf8');

describe('Voice Web Awesome dropdown lifecycle', () => {
  it('starts optional dropdown loading without delaying the native usable shell', () => {
    const mount = source.slice(source.indexOf('export async function mount'));

    expect(source.includes("import { bindOverlay, prepareUiPrimitives } from '../lib/uiPrimitives.js';")).toBe(true);
    expect(mount.includes("prepareUiPrimitives(['dropdown']);")).toBe(true);
    expect(mount.includes('await loadUiPrimitives')).toBe(false);
    expect(mount.indexOf("prepareUiPrimitives(['dropdown']);")).toBeLessThan(mount.indexOf('root.innerHTML = shellHTML();'));
    expect(mount).toContain('bindMoreControlsDropdown(root);');
  });

  it('uses one nested Web Awesome menu with checkable language and caption items', () => {
    expect(source).toContain('<wa-dropdown class="voice2-more-dropdown dock-more"');
    expect(source).toContain('<wa-dropdown-item slot="submenu" type="checkbox" value="language:');
    expect(source).toContain('<wa-dropdown-item slot="submenu" type="checkbox" value="captions:');
    expect(source).toContain('<wa-dropdown-item type="checkbox" value="mute" data-act="mute"');
    expect(source).toContain('<wa-dropdown-item type="checkbox" value="captions" data-act="captions"');
    expect(source).toContain("dropdown.addEventListener('wa-select', _moreControlsSelectHandler);");
    expect(source).toContain('b.checked = active;');
    expect(source).toContain("b.toggleAttribute('checked', active);");
    expect(source).not.toContain('role="menuitemcheckbox"');
    expect(source).not.toContain('data-slot="live-lang-menu"');
    expect(source).not.toContain('data-slot="caption-menu"');
  });

  it('closes layered UI before Escape can end a connected session', () => {
    const keyboard = source.slice(
      source.indexOf('function bindKeyboardShortcuts'),
      source.indexOf('function unbindKeyboardShortcuts'),
    );
    const closeDropdown = keyboard.indexOf("closeVoiceMenus(root, { reason: 'escape', restoreFocus: true })");
    const closeSetup = keyboard.indexOf('if (state?.setupOpen)');
    const endConnected = keyboard.indexOf('if (state?.connected)');

    expect(closeDropdown).toBeGreaterThan(-1);
    expect(closeDropdown).toBeLessThan(closeSetup);
    expect(closeSetup).toBeLessThan(endConnected);
    expect(keyboard).toContain("endSession(root, 'keyboard');");
    expect(keyboard).toContain("if (target?.closest?.('wa-dropdown')) return;");
  });

  it('closes and destroys dropdown state during unmount', () => {
    const unmount = source.slice(source.indexOf('export function unmount'));

    expect(source).toContain('_moreControlsOverlay = bindOverlay({');
    expect(source).toContain("_moreControlsDropdown.removeEventListener('wa-select', _moreControlsSelectHandler);");
    expect(unmount).toContain("closeVoiceMenus(_dockRoot, { reason: 'unmount' });");
    expect(unmount).toContain('cleanupMoreControlsDropdown();');
    expect(unmount.indexOf('cleanupMoreControlsDropdown();')).toBeLessThan(unmount.indexOf('cleanup();'));
  });

  it('keeps the shared summary to one primary and at most two secondary actions', () => {
    const summary = source.slice(source.indexOf('const summary = createSessionSummary'), source.indexOf('stageHost.appendChild(summary);'));

    expect(summary).toContain('(actions || summary).appendChild(continueChatBtn);');
    expect(summary.match(/\(actions \|\| summary\)\.appendChild/g)).toHaveLength(1);
    expect(summary).not.toContain('echoRushBtn');
    expect(summary).not.toContain('savePhraseBtn');
    expect(summary).not.toContain('donateBtn');
    expect(source).not.toContain('cinema-summary-donate');
    expect(source.indexOf("maybeShowSupportPrompt('voice_session_end')")).toBeGreaterThan(source.indexOf('stageHost.appendChild(summary);'));
  });
});
