// Firebase modular SDK wrapper. Cached id-token accessor.
import { initializeApp, getApps } from 'firebase/app';
import {
  getAuth,
  connectAuthEmulator,
  onAuthStateChanged,
  signOut as fbSignOut,
  GoogleAuthProvider,
  linkWithPopup,
} from 'firebase/auth';
import { clearAuthBroken } from './api.js';

let _auth = null;
let _user = null;
let _authResolved = false;
const _listeners = new Set();
const _readyWaiters = new Set();
let _tokenCache = { token: null, exp: 0 };

export async function initAuth(firebaseConfig) {
  if (!getApps().length) initializeApp(firebaseConfig);
  _auth = getAuth();
  // Explicit demo-only local QA. A production project/hostname can never use it.
  if (firebaseConfig.projectId === 'demo-hablaya-seo' && location.hostname === '127.0.0.1') {
    connectAuthEmulator(_auth, 'http://127.0.0.1:9099', { disableWarnings: true });
  }
  onAuthStateChanged(_auth, (u) => {
    _user = u;
    _authResolved = true;
    _tokenCache = { token: null, exp: 0 };
    _readyWaiters.forEach((resolve) => { try { resolve(_user); } catch {} });
    _readyWaiters.clear();
    _listeners.forEach((cb) => { try { cb(u); } catch (e) { console.error(e); } });
  });
}

// Re-fires synchronously only when auth has actually resolved. This avoids
// the "signin card flash" where the initial null callback (before Firebase
// restores the persisted session) is mistaken for a logged-out user.
export function onAuthChanged(cb) {
  _listeners.add(cb);
  if (_authResolved) cb(_user);
  return () => _listeners.delete(cb);
}

export function isAuthResolved() { return _authResolved; }

export function currentUser() { return _user; }

export async function waitForAuthReady({ timeoutMs = 5000 } = {}) {
  if (_authResolved) return _user;
  return await new Promise((resolve) => {
    let timer = null;
    const done = (user) => {
      if (timer) clearTimeout(timer);
      _readyWaiters.delete(done);
      resolve(user);
    };
    _readyWaiters.add(done);
    if (timeoutMs > 0) {
      timer = setTimeout(() => done(_user), timeoutMs);
    }
  });
}

export async function getIdToken() {
  if (!_user) return null;
  const now = Date.now();
  if (_tokenCache.token && now < _tokenCache.exp - 60_000) return _tokenCache.token;
  const token = await _user.getIdToken(/* forceRefresh */ false);
  _tokenCache = { token, exp: now + 50 * 60 * 1000 }; // ID tokens last 1h.
  return token;
}

// Force-refresh the cached ID token. Used by post-signin flows after account
// linking so the new provider claims show up in the JWT.
export async function getIdTokenForceRefresh() {
  if (!_user) return null;
  const token = await _user.getIdToken(true);
  _tokenCache = { token, exp: Date.now() + 50 * 60 * 1000 };
  return token;
}

// Returns the providers currently linked to the signed-in user.
// e.g. ['password'], ['google.com'], or ['password', 'google.com'].
export function linkedProviders() {
  if (!_user) return [];
  return (_user.providerData || []).map((p) => p.providerId);
}

// Link the signed-in user's account with Google. Used by the in-app settings
// flow so an existing email/password user can add Google sign-in as a second
// auth method.
export async function linkGoogle() {
  if (!_user) throw new Error('not_signed_in');
  const provider = new GoogleAuthProvider();
  provider.setCustomParameters({ prompt: 'select_account' });
  const result = await linkWithPopup(_user, provider);
  _tokenCache = { token: null, exp: 0 };
  await _user.getIdToken(true);
  return result;
}

// Graceful sign-out. Does NOT hard-redirect — onAuthStateChanged fires with
// null, the boot.js listener routes to the in-app signin view, and the SPA
// stays warm. Users who want to actually leave click the CTA which links to
// /index.html#signin.
//
// Resilient against being called before initAuth() resolved (e.g. config
// fetch failure → user smashes the sign-out button to escape the stuck
// loader). We treat "no _auth handle" as a successful no-op signOut so the
// caller can still proceed with storage cleanup + redirect.
export async function signOut() {
  if (_auth) {
    await fbSignOut(_auth);
  } else {
    console.warn('[auth] signOut called before initAuth resolved — treating as no-op');
  }
  _user = null;
  _tokenCache = { token: null, exp: 0 };
  // Clear the API "auth broken" flag so a previously-401'd state doesn't
  // bleed into the next signin.
  try { clearAuthBroken(); } catch {}
  // Tell the SW to drop cached API responses so the next user doesn't see
  // stale profile/progress data from a previous account.
  try { navigator.serviceWorker?.controller?.postMessage({ type: 'auth_changed' }); } catch {}
}
