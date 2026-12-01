// Single source of truth for the sign-out user flow.
//
// Reused by both the avatar-menu sign-out (boot.js) and the Settings tab
// sign-out button (views/settings.js). Replaces the previous
// dynamic-import-and-optional-call indirection that could silently no-op
// when the settings module loaded with a missing export.
//
// Phases are individually traced via console.info so a failed sign-out is
// always diagnosable from the console; failures surface as visible toasts
// (no silent catches). On Firebase signOut() failure the user stays on the
// app — we do NOT navigate away while the session is still authenticated.

import { currentUser, signOut } from '../auth.js';
import { showToast } from '../components/toast.js';
import { openModal } from '../components/modal.js';
import { clearUserScopedStorage, clearSessionStorage } from './sessionCleanup.js';
import { t } from '/i18n/index.js';

async function performSignOut() {
  console.info('[signout] start');
  const ownerUid = String(currentUser()?.uid || '').trim();

  // Firebase sign-out. If this throws, surface the error and do NOT navigate
  // or erase the still-authenticated learner's local cooldown.
  try {
    await signOut();
    console.info('[signout] firebase signOut resolved');
  } catch (err) {
    console.error('[signout] firebase signOut failed', err);
    showToast(t('errors.signOutFailed') || 'Sign out failed. Try again.', 'error', { duration: 5000 });
    throw err;
  }

  // Firebase has confirmed that the account is signed out, so its captured
  // UID can now be used to remove only that learner's client state. Theme +
  // UI language are device-scoped and intentionally preserved.
  try {
    const removedLs = clearUserScopedStorage({ uid: ownerUid });
    console.info('[signout] cleared localStorage', removedLs);
  } catch (err) {
    console.warn('[signout] clearUserScopedStorage failed', err);
    showToast('Could not clear all local data; signing out anyway.', 'info', { duration: 3000 });
  }
  try {
    const removedSs = clearSessionStorage();
    console.info('[signout] cleared sessionStorage', removedSs);
  } catch (err) {
    console.warn('[signout] clearSessionStorage failed', err);
  }

  // Flag the post-redirect toast on the landing page (script.js:1645 reads
  // this and shows the "You're signed out" confirmation).
  try {
    sessionStorage.setItem('habla.justSignedOut', '1');
  } catch (err) {
    console.warn('[signout] could not set justSignedOut flag', err);
  }

  // Hard-redirect to the landing page. The landing-page boot reads the
  // sessionStorage flag set above and renders the success toast there —
  // toasts on the SPA root are wiped on navigation.
  console.info('[signout] redirecting to /index.html');
  window.location.href = '/index.html';
}

// Public entry point — opens the confirmation modal, then calls
// performSignOut() if confirmed. Falls back to native window.confirm() if
// the <dialog> path fails.
export async function signOutFlow() {
  const title = t('settings.signOutConfirmTitle') || 'Sign out?';
  const bodyText = t('settings.signOutConfirmBody') || "You'll need to sign back in to keep practicing.";
  const ctaLabel = t('settings.signOutConfirmCta') || 'Sign out';
  const cancelLabel = t('common.cancel') || 'Cancel';

  // Primary path: native <dialog> modal with cancel + danger buttons.
  let opened = null;
  try {
    const body = document.createElement('div');
    body.innerHTML = `<p></p>`;
    body.querySelector('p').textContent = bodyText;
    opened = openModal({
      title,
      body,
      actions: [
        { label: cancelLabel, kind: 'ghost' },
        { label: ctaLabel, kind: 'danger', onClick: performSignOut },
      ],
    });
  } catch (err) {
    console.warn('[signout] modal failed; falling back to native confirm', err);
  }

  // Fallback: if openModal threw or the dialog never went modal, use the
  // native confirm() so the user always has a way out.
  if (!opened || !opened.open) {
    try {
      const ok = window.confirm(`${title}\n\n${bodyText}`);
      if (ok) {
        await performSignOut();
      }
    } catch (err) {
      console.error('[signout] native confirm path also failed', err);
      showToast(t('errors.signOutFailed') || 'Sign out failed. Try again.', 'error', { duration: 5000 });
    }
  }

  return opened;
}
