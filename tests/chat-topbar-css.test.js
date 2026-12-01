import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';

const css = readFileSync('style.css', 'utf8').replace(/\r\n/g, '\n');

function ruleBody(selector) {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const match = css.match(new RegExp(`(?:^|\\n)\\s*${escaped}\\s*\\{([\\s\\S]*?)\\n\\}`));
  return match?.[1] || '';
}

describe('Chat topbar language picker CSS', () => {
  it('lets the compact language dropdown escape the rounded topbar', () => {
    const body = ruleBody('.app-shell .chat-topbar-2026');

    expect(body).toContain('overflow: visible;');
    expect(body).toContain('z-index: var(--z-sticky, 50);');
    expect(body).not.toContain('overflow: hidden;');
  });

  it('keeps the prompt library modal closable and isolated from the chat surface', () => {
    const chat = readFileSync('app/views/chat.js', 'utf8');

    expect(chat).toContain('role="dialog" aria-modal="true" aria-hidden="true" aria-labelledby="chat-prompts-title"');
    expect(chat).toContain("if (open && state.promptsOpen) setPromptsOpen(root, false);");
    expect(chat).toContain("if (e.key === 'Escape')");
    expect(chat).toContain('node.inert = true;');
    expect(chat).toContain('focusTarget.focus({ preventScroll: true })');
    expect(chat).toContain('function dismissPrompts(root, reason');
    expect(chat).toContain("dismissPrompts(state.promptsRoot, 'route-change')");
    expect(chat).toContain("dismissPrompts(state.promptsRoot, 'unmount')");
    expect(chat).toContain("sheet.setAttribute('aria-hidden', 'true')");
    expect(chat).toContain("sheet.dataset.open = 'false'");
    expect(chat).toContain("state.promptsTrigger?.setAttribute?.('aria-controls', 'chat-prompts-dialog')");
    expect(chat).not.toContain("promptsSheet?.addEventListener('click', closePrompts");
    expect(css).toContain('html.chat-prompts-open,');
    expect(css).toContain('body.app-shell .chat-prompts-backdrop');
    expect(css).toContain('z-index: calc(var(--z-modal, 1000) - 1);');
    expect(css).toContain('pointer-events: auto;');
    expect(css).toContain('body.app-shell .chat-prompts-sheet[hidden]');
    expect(css).toContain('max-inline-size: min(720px, calc(100vw - 48px));');
    expect(css).toContain('transform: translate(-50%, -50%);');
  });

  it('uses the shared SVG registry for prompt controls after Font Awesome removal', () => {
    const chat = readFileSync('app/views/chat.js', 'utf8');
    const promptSurface = chat.slice(chat.indexOf('function promptCardHTML'), chat.indexOf('async function loadPrompts'));

    expect(promptSurface).toContain("svgIcon('keyboard'");
    expect(promptSurface).toContain("svgIcon('microphone'");
    expect(promptSurface).toContain("svgIcon('layers'");
    expect(chat).toContain("svgIcon('close'");
    expect(promptSurface).not.toContain('fa-solid');
    expect(css).toContain('body.app-shell .chat-prompt-kicker .svg-icon');
    expect(css).toContain('grid-auto-rows: max-content;');
    expect(css).toContain('grid-template-columns: repeat(auto-fit, minmax(min(100%, 240px), 1fr));');
    expect(css).toContain('body.app-shell .chat-prompt-card {\n    flex: 0 0 auto;');
  });

  it('keeps the decorative topbar layer clipped to the rounded shape', () => {
    const body = ruleBody('.app-shell .chat-topbar-2026::before');

    expect(body).toContain('border-radius: inherit;');
    expect(body).toContain('pointer-events: none;');
  });

  it('keeps the language picker in the bounded Web Awesome settings dialog', () => {
    const host = ruleBody('body.app-shell wa-dialog.chat-settings-sheet');
    const dialog = ruleBody('body.app-shell wa-dialog.chat-settings-sheet::part(dialog)');
    const content = ruleBody('body.app-shell .chat-settings-content');

    expect(host).toContain('inline-size: 0;');
    expect(css).toContain('body.app-shell wa-dialog.chat-settings-sheet {\n  --width: min(420px, calc(100vw - 24px));');
    expect(dialog).toContain('overflow: hidden;');
    expect(dialog).toContain('border-radius: var(--hy-radius-card, 12px);');
    expect(content).toContain('display: grid;');
    expect(content).toContain('inline-size: 100%;');
    expect(css).toContain('body.app-shell .chat-settings-row .chat-lang-picker,\nbody.app-shell .chat-settings-row .lang-picker-trigger,\nbody.app-shell .chat-settings-sheet .chat-level-chip');
    expect(css).toContain('width: 100%;');
    expect(css).toContain('@media (max-width: 640px) and (min-height: 501px)');
    expect(css).toContain('max-block-size: min(78dvh, 560px);');
    expect(css).not.toContain('body.app-shell .chat-settings-backdrop');
  });

  it('keeps the ultra-minimal settings button icon-sized in the topbar grid', () => {
    const body = ruleBody('body.app-shell .chat-shell-2026b[data-density="ultra-minimal"] .chat-settings-btn');

    expect(body).toContain('grid-column: 3;');
    expect(body).toContain('justify-self: end;');
    expect(body).toContain('width: 44px;');
    expect(body).toContain('height: 44px;');
  });

  it('keeps ultra-minimal composer actions docked to the composer', () => {
    const body = ruleBody('body.app-shell .chat-shell-2026b[data-density="ultra-minimal"] .quick-actions');

    expect(body).toContain('position: absolute;');
    expect(body).toContain('bottom: calc(100% + 8px);');
    expect(body).not.toContain('position: fixed;');
    expect(css).toContain('body.app-shell .chat-shell-2026b[data-density="ultra-minimal"] .quick-actions[hidden]');
    expect(css).toContain('body.app-shell .chat-shell-2026b[data-density="ultra-minimal"] .composer-actions-btn');
  });
});
