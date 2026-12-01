// Shared Firebase auth error mapping.
//
// Used by both the landing page (script.js, Compat SDK v10) and the app
// (modular SDK v10). Both share identical err.code values, so a single map
// is sufficient.
//
// This module does NOT translate strings — translation is delegated to the
// caller. The landing page passes its sync `getTr()`; the app passes the
// async-aware `t()` from /i18n/index.js. Returning keys lets each side use
// its own i18n stack without coupling.

export const FIREBASE_ERR_KEY = {
  'auth/email-already-in-use':       'authErrEmailInUse',
  'auth/invalid-email':              'authErrInvalidEmail',
  'auth/weak-password':              'authErrWeakPassword',
  'auth/wrong-password':             'authErrWrongPassword',
  'auth/invalid-credential':         'authErrWrongPassword',
  'auth/invalid-login-credentials':  'authErrWrongPassword',
  'auth/user-not-found':             'authErrUserNotFound',
  'auth/user-disabled':              'authErrUserDisabled',
  'auth/too-many-requests':          'authErrTooManyRequests',
  'auth/network-request-failed':     'authErrNetwork',
  'auth/popup-blocked':              'authErrPopupBlocked',
  'auth/popup-closed-by-user':       'authErrCancelled',
  'auth/cancelled-popup-request':    'authErrCancelled',
  'auth/unauthorized-domain':        'authErrUnauthorizedDomain',
  'auth/operation-not-allowed':      'authErrOperationNotAllowed',
  'auth/internal-error':             'authErrGeneric',
};

export const DEFAULT_FALLBACK_MESSAGE = 'Something went wrong. Please try again.';

export function firebaseErrorKey(err) {
  return FIREBASE_ERR_KEY[err?.code] || 'authErrGeneric';
}

// translate: (key) => string|null|undefined
export function firebaseErrorMessage(err, translate) {
  const key = firebaseErrorKey(err);
  if (typeof translate === 'function') {
    const out = translate(key);
    if (out) return out;
  }
  return DEFAULT_FALLBACK_MESSAGE;
}

export function isUserCancellation(err) {
  const c = err?.code;
  return c === 'auth/popup-closed-by-user' || c === 'auth/cancelled-popup-request';
}

export function isTransientNetworkError(err) {
  const c = err?.code;
  return c === 'auth/network-request-failed' || c === 'auth/internal-error';
}
