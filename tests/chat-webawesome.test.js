import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';

const read = (path) => readFileSync(path, 'utf8');

describe('Chat Web Awesome integration contracts', () => {
  it('pins Web Awesome and keeps vendor loading behind the local adapter', () => {
    const pkg = JSON.parse(read('package.json'));
    const adapter = read('app/lib/uiPrimitives.js');

    expect(pkg.dependencies['@awesome.me/webawesome']).toBe('3.2.1');
    expect(adapter).toContain("drawer: {");
    expect(adapter).toContain("dialog: {");
    expect(adapter).toContain("dropdown: {");
    expect(adapter).toContain('/dist/components/drawer/drawer.js');
    expect(adapter).toContain('/dist/components/dialog/dialog.js');
    expect(adapter).toContain('/dist/styles/themes/default.css');
    expect(adapter).not.toContain('/dist/styles/native.css');
    expect(adapter).not.toContain('/dist/styles/utilities.css');
    expect(adapter).toContain("return 'zh-cn';");
    expect(adapter).toContain("new LocaleObserver(() => syncLocale(element))");
    expect(adapter).not.toMatch(/import\([^)]*\.css/);
  });

  it('uses stable drawer/dialog hosts and removes manual Chat overlay state', () => {
    const chat = read('app/views/chat.js');

    expect(chat).toContain('<wa-drawer id="chat-history-drawer"');
    expect(chat).toContain("label=\"${escAttr(t('chat.history.title') || 'Conversation history')}\"");
    expect(chat).toContain('data-ui-overlay="chat-history"');
    expect(chat).toContain('data-slot="history-drawer-content"');
    expect(chat).toContain('<wa-dialog id="chat-settings-dialog"');
    expect(chat).toContain("label=\"${escAttr(t('voice2.changeSettings') || 'Settings')}\"");
    expect(chat).toContain('data-ui-overlay="chat-settings"');
    expect(chat).toContain("prepareUiPrimitives(['drawer', 'dialog'])");
    expect(chat).not.toContain("await prepareUiPrimitives");
    expect(chat).toContain('bindChatOverlays(root, signal)');
    expect(chat).toContain("historyOverlay?.close({ reason: cid ? 'conversation-selection' : 'new-chat' })");
    expect(chat).toContain('cleanupChatOverlays();');
    expect(chat).not.toContain("classList.toggle('history-open')");
    expect(chat).not.toContain('class="chat-settings-backdrop"');
  });

  it('lets the conversation list close its compact container without losing inline history', () => {
    const list = read('app/components/conversationList.js');
    const chat = read('app/views/chat.js');

    expect(list).toContain("typeof opts.onDismiss === 'function' && opts.onDismiss() !== false");
    expect(chat).toContain("const HISTORY_COMPACT_MEDIA = '(max-width: 1023px), (max-height: 640px)';");
    expect(chat).toContain("shell.dataset.historyMode = inDrawer ? 'compact' : 'inline';");
    expect(chat).toContain("dataset.historyMode !== 'compact'");
    expect(chat).toContain("convList.el.dataset.historyContext = inDrawer ? 'drawer' : 'sidebar';");
    expect(chat).toContain('(inDrawer ? drawerHost : desktopHost).appendChild(convList.el);');
  });
});
