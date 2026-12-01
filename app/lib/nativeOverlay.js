import { measureInteraction } from './vitals.js';

// Preserve the existing wa-* markup while optional components load. Native
// dialog/popover surfaces remain usable when the vendor request fails offline.
export function bindNativeOverlay(options, upgrade) {
  const { element, trigger, initialFocus, onClose, canClose } = options;
  const doc = element.ownerDocument;
  const isMenu = element.localName === 'wa-dropdown';
  const panel = doc.createElement(isMenu ? 'div' : 'dialog');
  panel.className = isMenu ? 'ui-native-menu' : 'ui-native-dialog';
  panel.setAttribute('role', isMenu ? 'menu' : 'dialog');
  if (isMenu) panel.setAttribute('popover', 'manual');
  else panel.setAttribute('aria-modal', 'true');
  panel.setAttribute('aria-label', element.getAttribute('label') || 'Settings');
  panel.tabIndex = -1;
  const originalChildren = [...element.childNodes];
  const content = originalChildren.filter((node) => node.nodeType !== 1 || node.getAttribute('slot') !== 'trigger');
  content.forEach((node) => panel.appendChild(node));
  element.appendChild(panel);
  element.dataset.uiImplementation = 'native';
  panel.hidden = true;
  let open = false;
  let destroyed = false;
  let activeTrigger = null;
  let upgraded = null;
  const view = doc.defaultView;
  const viewport = view.visualViewport;
  let positionFrame = 0;
  const abort = new AbortController();
  const triggerElements = () => {
    const value = typeof trigger === 'function' ? trigger() : trigger;
    if (typeof value === 'string') return [...doc.querySelectorAll(value)];
    return value?.nodeType ? [value] : [...(value || [])];
  };
  const items = () => [...panel.querySelectorAll('wa-dropdown-item:not([disabled])')].filter((item) => !item.hidden && !item.closest('[hidden]'));
  const focus = (target) => { try { (target || panel).focus({ preventScroll: true }); } catch {} };
  const setState = (value) => {
    open = value;
    element.dataset.overlayState = value ? 'open' : 'closed';
    triggerElements().forEach((node) => node.setAttribute('aria-expanded', String(value)));
  };
  const event = (name, detail = {}) => element.dispatchEvent(new CustomEvent(name, { bubbles: true, detail }));
  function positionMenu() {
    positionFrame = 0;
    if (!isMenu || panel.hidden || destroyed) return;
    const rect = activeTrigger?.getBoundingClientRect?.();
    if (!rect) return;
    const leftEdge = viewport?.offsetLeft || 0;
    const topEdge = viewport?.offsetTop || 0;
    const availableWidth = viewport?.width || view.innerWidth;
    const availableHeight = viewport?.height || view.innerHeight;
    const width = Math.max(1, Math.min(320, availableWidth - 24));
    Object.assign(panel.style, {
      position: 'fixed', margin: '0', width: `${width}px`,
      maxHeight: `${Math.max(1, availableHeight - 24)}px`, overflowY: 'auto',
      left: `${Math.max(leftEdge + 12, Math.min(rect.left, leftEdge + availableWidth - width - 12))}px`,
    });
    const height = panel.getBoundingClientRect().height;
    const bottomEdge = topEdge + availableHeight - 12;
    const preferredTop = rect.bottom + 8 + height <= bottomEdge ? rect.bottom + 8 : rect.top - height - 8;
    panel.style.top = `${Math.max(topEdge + 12, Math.min(preferredTop, bottomEdge - height))}px`;
  }
  function scheduleMenuPosition() {
    if (open && !positionFrame) positionFrame = view.requestAnimationFrame(positionMenu);
  }
  function trackMenuPosition(enabled) {
    if (!isMenu) return;
    const method = enabled ? 'addEventListener' : 'removeEventListener';
    view[method]('resize', scheduleMenuPosition);
    view[method]('orientationchange', scheduleMenuPosition);
    view[method]('scroll', scheduleMenuPosition, true);
    viewport?.[method]('resize', scheduleMenuPosition);
    viewport?.[method]('scroll', scheduleMenuPosition);
    if (!enabled && positionFrame) { view.cancelAnimationFrame(positionFrame); positionFrame = 0; }
  }
  function close({ reason = 'dismiss', restoreFocus = true, notify = true } = {}) {
    if (!open || destroyed || (notify && canClose?.({ reason }) === false)) return;
    if (isMenu) { try { panel.hidePopover?.(); } catch {} }
    else panel.close?.();
    panel.hidden = true;
    setState(false);
    trackMenuPosition(false);
    if (restoreFocus && activeTrigger?.isConnected) focus(activeTrigger);
    if (notify) {
      onClose?.({ reason, source: activeTrigger });
      event('hablaya:overlay-close', { reason });
    }
  }
  const native = {
    get isOpen() { return open; },
    open(override) {
      if (destroyed || open) return;
      const finish = measureInteraction('overlay_open');
      activeTrigger = override || triggerElements()[0] || doc.activeElement;
      panel.hidden = false;
      if (isMenu) {
        try { panel.showPopover?.(); } catch {}
        positionMenu();
        trackMenuPosition(true);
      } else {
        try { panel.showModal(); } catch { panel.setAttribute('open', ''); }
      }
      setState(true);
      const desired = typeof initialFocus === 'function' ? initialFocus(element) : initialFocus;
      focus(typeof desired === 'string' ? panel.querySelector(desired) : desired || items()[0]);
      event('hablaya:overlay-open', { trigger: activeTrigger });
      finish();
    },
    close,
    toggle(override) { if (open) close({ reason: 'toggle' }); else native.open(override); },
    cleanup({ restoreFocus = false } = {}) {
      close({ reason: 'cleanup', restoreFocus, notify: false });
      destroyed = true;
      trackMenuPosition(false);
      abort.abort();
      originalChildren.forEach((node) => element.appendChild(node));
      panel.remove();
      delete element.dataset.uiImplementation;
    },
  };
  if (!isMenu) {
    const button = doc.createElement('button');
    button.type = 'button';
    button.className = 'btn-icon ui-native-close';
    button.textContent = '×';
    button.setAttribute('aria-label', 'Close');
    import('/i18n/index.js').then(({ t }) => {
      button.setAttribute('aria-label', t('common.dismiss') || 'Close');
      if (!element.getAttribute('label')) panel.setAttribute('aria-label', t('settings.title') || 'Settings');
    }).catch(() => {});
    button.addEventListener('click', () => close({ reason: 'close' }), { signal: abort.signal });
    panel.prepend(button);
    panel.addEventListener('cancel', (e) => { e.preventDefault(); close({ reason: 'escape' }); }, { signal: abort.signal });
  } else {
    panel.querySelectorAll('wa-dropdown-item').forEach((item) => {
      item.setAttribute('role', item.getAttribute('type') === 'checkbox' ? 'menuitemcheckbox' : 'menuitem');
      item.tabIndex = -1;
      if (item.getAttribute('slot') === 'submenu') item.hidden = true;
    });
    triggerElements().forEach((node) => node.addEventListener('click', (e) => { e.preventDefault(); native.toggle(node); }, { signal: abort.signal }));
    panel.addEventListener('click', (e) => {
      const item = e.target.closest('wa-dropdown-item:not([disabled])');
      if (!item) return;
      const submenu = [...item.children].filter((node) => node.getAttribute('slot') === 'submenu');
      if (submenu.length) {
        const expanded = item.getAttribute('aria-expanded') !== 'true';
        submenu.forEach((node) => { node.hidden = !expanded; });
        item.setAttribute('aria-expanded', String(expanded));
        scheduleMenuPosition();
        return;
      }
      if (item.getAttribute('type') === 'checkbox') {
        item.checked = !(item.checked ?? item.hasAttribute('checked'));
        item.toggleAttribute('checked', item.checked);
        item.setAttribute('aria-checked', String(item.checked));
      }
      event('wa-select', { item });
      if (item.getAttribute('type') !== 'checkbox') close({ reason: 'selection' });
    }, { signal: abort.signal });
  }
  element.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && open) { e.preventDefault(); close({ reason: 'escape' }); return; }
    if (!isMenu) return;
    if (['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(e.key)) {
      e.preventDefault();
      if (!open) native.open(e.target);
      const list = items();
      const index = list.indexOf(doc.activeElement);
      const next = e.key === 'Home' ? 0 : e.key === 'End' ? list.length - 1 : (index + (e.key === 'ArrowUp' ? -1 : 1) + list.length) % list.length;
      focus(list[next]);
    } else if (open && ['Enter', ' '].includes(e.key) && e.target.localName === 'wa-dropdown-item') {
      e.preventDefault(); e.target.click();
    } else if (open && e.key === 'Tab') close({ reason: 'tab', restoreFocus: false });
  }, { signal: abort.signal });
  doc.addEventListener('pointerdown', (e) => {
    if (open && !element.contains(e.target) && !triggerElements().some((node) => node.contains(e.target))) close({ reason: 'outside' });
  }, { signal: abort.signal });
  globalThis.customElements?.whenDefined(element.localName).then(() => {
    if (destroyed) return;
    const wasOpen = open;
    const previousTrigger = activeTrigger;
    const focused = doc.activeElement;
    native.cleanup();
    // Restore attributes used only for the unupgraded menu.
    element.querySelectorAll('wa-dropdown-item[slot="submenu"]').forEach((item) => { item.hidden = false; });
    upgraded = upgrade();
    if (wasOpen) { upgraded.open(previousTrigger); queueMicrotask(() => focus(focused)); }
  }).catch(() => {});
  return {
    get isOpen() { return (upgraded || native).isOpen; },
    open: (...args) => (upgraded || native).open(...args),
    close: (...args) => (upgraded || native).close(...args),
    toggle: (...args) => (upgraded || native).toggle(...args),
    cleanup: (...args) => (upgraded || native).cleanup(...args),
  };
}
