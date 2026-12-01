// Capacitor native-shim — exposes haptic / status-bar / push helpers that
// no-op on the web. We talk to plugins via the global `window.Capacitor.Plugins`
// surface that the native shell injects, so this module needs zero npm deps
// at runtime — the same source works for our no-build web app.
//
// Detection: `window.Capacitor.isNativePlatform()` returns true only inside
// the iOS/Android wrapper.

import { nonCritical } from './errors.js';

let _platform = null;

export function isNative() {
  if (_platform !== null) return _platform;
  _platform = !!(typeof window !== 'undefined'
    && window.Capacitor
    && typeof window.Capacitor.isNativePlatform === 'function'
    && window.Capacitor.isNativePlatform());
  return _platform;
}

export function platform() {
  if (!isNative()) return 'web';
  return window.Capacitor.getPlatform?.() || 'web';
}

function plugin(name) {
  if (!isNative()) return null;
  return window.Capacitor?.Plugins?.[name] || null;
}

/**
 * Haptic feedback. Style: 'light' | 'medium' | 'heavy' | 'success' | 'error'.
 * Web: no-op.
 */
export async function haptic(style = 'light') {
  try {
    if (localStorage.getItem('habla.ui.accessibility.haptics') === '0') return;
  } catch {}
  const Haptics = plugin('Haptics');
  if (!Haptics) return;
  try {
    if (style === 'success') return Haptics.notification({ type: 'SUCCESS' });
    if (style === 'error')   return Haptics.notification({ type: 'ERROR' });
    return Haptics.impact({
      style: style === 'heavy' ? 'HEAVY' : style === 'medium' ? 'MEDIUM' : 'LIGHT',
    });
  } catch (err) { nonCritical(err, 'native.haptic'); }
}

/**
 * Apply the current app theme to the native status bar so the system chrome
 * matches dark/light mode without flicker.
 */
export async function syncStatusBar() {
  const StatusBar = plugin('StatusBar');
  if (!StatusBar) return;
  try {
    const dark = (document.documentElement.dataset.theme || 'dark') === 'dark';
    await StatusBar.setStyle({ style: dark ? 'DARK' : 'LIGHT' });
    await StatusBar.setBackgroundColor({ color: dark ? '#121c1b' : '#f8f7f2' })
      .catch((err) => nonCritical(err, 'native.statusBar.bg'));
  } catch (err) { nonCritical(err, 'native.statusBar'); }
}

/**
 * Register for push notifications. On success, POSTs the device token to
 * `/api/push/register` (which the server can store under users/{uid}/devices).
 * Both halves are best-effort — never throws.
 */
export async function registerPush(getIdToken) {
  const Push = plugin('PushNotifications');
  if (!Push) return;
  try {
    const perm = await Push.requestPermissions();
    if (perm?.receive !== 'granted') return;
    Push.addListener?.('registration', async (token) => {
      try {
        const idToken = await getIdToken?.();
        const res = await fetch('/api/push/register', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            ...(idToken ? { 'Authorization': `Bearer ${idToken}` } : {}),
          },
          body: JSON.stringify({ token: token?.value, platform: platform() }),
        });
        if (!res.ok) {
          const err = new Error(`push_register_failed_${res.status}`);
          err.status = res.status;
          nonCritical(err, 'native.push.register');
        }
      } catch (err) {
        nonCritical(err, 'native.push.register');
      }
    });
    Push.addListener?.('registrationError', (err) => {
      nonCritical(err, 'native.push.registrationError');
    });
    await Push.register();
  } catch (err) {
    nonCritical(err, 'native.push.init');
  }
}

/**
 * Hook the native back button (Android) so the in-app router gets a chance
 * to handle it before the WebView dismisses.
 */
export async function bindBackButton(onBack) {
  const App = plugin('App');
  if (!App) return;
  try { App.addListener?.('backButton', () => onBack?.()); }
  catch (err) { nonCritical(err, 'native.backButton'); }
}

/**
 * Initialize Capacitor-only side effects (status bar tinting, optional push).
 * Call from boot once auth + theme have been resolved.
 */
export async function initNative({ getIdToken, requestPush = false } = {}) {
  if (!isNative()) return;
  await syncStatusBar();
  // Re-sync when theme changes.
  window.addEventListener('habla:theme-change', () => syncStatusBar());
  if (requestPush) {
    registerPush(getIdToken).catch((err) => nonCritical(err, 'native.initRegisterPush'));
  }
}
