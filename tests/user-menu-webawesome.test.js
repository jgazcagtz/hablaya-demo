import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';

const read = (path) => readFileSync(path, 'utf8').replaceAll('\r\n', '\n');

describe('authenticated Web Awesome user menu contracts', () => {
  it('renders a lazy authenticated dropdown with the existing localized actions', () => {
    const html = read('app.html');
    const start = html.indexOf('<wa-dropdown id="user-menu-dropdown"');
    const end = html.indexOf('</wa-dropdown>', start);
    const menu = html.slice(start, end);

    expect(start).toBeGreaterThan(0);
    expect(menu).toContain('data-ui-overlay="user-menu"');
    expect(menu).toContain('slot="trigger"');
    expect(menu).toContain('data-i18n-aria="nav.you"');
    expect(menu).toContain('value="settings" data-action="open-settings"');
    expect(menu).toContain('data-i18n="nav.settings"');
    expect(menu).toContain('value="support" data-action="support-hablaya"');
    expect(menu).toContain('data-i18n="support.menuDonate"');
    expect(menu).toContain('value="theme" data-action="theme-toggle"');
    expect(menu).toContain('data-i18n="settings.theme"');
    expect(menu).toContain('data-theme-state>System</span>');
    expect(menu).toContain('value="signout" variant="danger" data-action="signout"');
    expect(menu).toContain('data-i18n="settings.signOut"');
    expect(menu).not.toContain('user-menu-popover');

    const topbar = html.slice(html.indexOf('<header class="app-topbar'), html.indexOf('</header>'));
    expect((topbar.match(/data-action="theme-toggle"/g) || [])).toHaveLength(1);
    expect(topbar).not.toContain('data-action="fullscreen-toggle"');
  });

  it('paints identity synchronously, keeps a native fallback, then upgrades through the adapter', () => {
    const boot = read('app/boot.js');
    const paint = boot.slice(boot.indexOf('function paintUserChip'), boot.indexOf('function paintSupporterStatus'));

    expect(boot).toContain("loadUiPrimitives(['dropdown'])");
    expect(boot).toContain('function bindNativeUserMenu(dropdown, trigger)');
    expect(boot).toContain("nativePanel.id = 'user-menu-native-panel';");
    expect(boot).toContain("nativePanel.dataset.uiFallbackPanel = 'user-menu';");
    expect(boot).toContain("nativePanel.setAttribute('role', 'menu');");
    expect(boot).toContain('trigger.setAttribute(\'aria-controls\', nativePanel.id);');
    expect(boot).toContain("nativePanel.style.display = open ? '' : 'none';");
    expect(boot).toContain("nativePanel.className = 'user-menu-native-panel';");
    expect(boot).toContain("nativePanel.setAttribute('role', 'menu');");
    expect(boot).toContain('menuContent.forEach((child) => nativePanel.appendChild(child));');
    expect(boot).toContain("dropdown.dataset.uiImplementation = 'native';");
    expect(boot).toContain("_userMenuImplementation = 'webawesome';");
    expect(boot).toContain("dropdown.dataset.uiImplementation = 'webawesome';");
    expect(boot).toContain("customElements.whenDefined('wa-dropdown')");
    expect(boot).toContain('await Promise.race([');
    expect(boot).toContain('bindOverlay({\n      element: dropdown,\n      trigger,');
    expect(boot).toContain("dropdown.addEventListener('wa-select'");
    expect(boot).toContain('performGlobalAction(item, event)');
    expect(boot).toContain("userMenu?.dataset.uiImplementation === 'webawesome'");
    expect(boot).toContain("trigger.addEventListener('keydown'");
    expect(boot).toContain("!['ArrowDown', 'ArrowUp'].includes(event.key)");
    expect(boot).toContain("['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)");
    expect(boot).toContain("event.key === 'Escape'");
    expect(boot).toContain("document.addEventListener('pointerdown'");
    expect(boot).toContain("window.addEventListener('beforeunload', () => cleanupUserMenu()");
    expect(paint).toContain('menu.hidden = false;');
    expect(paint).toContain('chip.hidden = false;');
    expect(paint).toContain('installNativeUserMenu();');
    expect(paint).toContain("void ensureUserMenu().catch((err) => nonCritical(err, 'boot.userMenu'));");
    expect(paint.indexOf('chip.hidden = false;')).toBeLessThan(paint.indexOf('ensureUserMenu()'));
    expect(boot).toContain('paintUserChip(user);');
    expect(boot).not.toContain('await paintUserChip(user);');
    expect(boot).toMatch(/if \(!user\) \{[\s\S]*?cleanupUserMenu\(\)/);
    expect(boot).not.toContain("document.getElementById('user-menu-popover')");
    expect(boot).not.toContain("const wrap = e.target.closest('.user-menu-wrap')");
    expect(boot).not.toContain('Complete the WAI menu-button keyboard model for the avatar menu');
    expect(boot).not.toContain('function bindMobileMoreMenu');

    const css = read('style.css');
    expect(css).toContain('body.app-shell .user-menu-dropdown[data-ui-implementation="native"]');
    expect(css).toContain('body.app-shell .user-menu-native-panel');
    expect(css).toContain('inline-size: min(240px, calc(100vw - 24px));');
  });

  it('keeps theme and supporter state accessible to dropdown keyboard navigation', () => {
    const boot = read('app/boot.js');

    expect(boot).toContain("$$('[data-theme-state]').forEach((item) => {");
    expect(boot).toContain("item.textContent = t(preferenceKey) || preferenceFallback;");
    expect(boot).toContain("toggle.setAttribute('data-theme-preference', preference);");
    expect(boot).toContain("el.toggleAttribute('disabled', active);");
    expect(boot).toContain("if (customElements.get('wa-dropdown-item')) el.disabled = active;");
  });

  it('keeps the consolidated flagship desktop learner navigation', () => {
    const html = read('app.html');
    const sidenav = html.slice(html.indexOf('<nav class="app-sidenav'), html.indexOf('</nav>', html.indexOf('<nav class="app-sidenav')));
    const destinations = [
      'href="#talk"',
      'href="#today"',
      'href="#learn"',
      'href="#practice"',
      'href="#you?tab=progress"',
    ];
    const positions = destinations.map((destination) => sidenav.indexOf(destination));

    expect(positions.every((position) => position >= 0)).toBe(true);
    expect(positions).toEqual([...positions].sort((a, b) => a - b));
    expect(sidenav).not.toContain('href="#vocab"');
  });
});
