import { showToast } from '../components/toast.js';
import { trackEvent } from './analytics.js';

const DISMISSED_AT_KEY = 'habla.pwa.installDismissedAt';
const COOLDOWN_MS = 14 * 24 * 60 * 60 * 1000;

let deferredPrompt = null;
let initialized = false;
let firstPracticeCompleted = false;

function isStandalone() {
  return window.matchMedia?.('(display-mode: standalone)').matches
    || window.navigator.standalone === true;
}

function inCooldown() {
  try {
    const dismissedAt = Number(localStorage.getItem(DISMISSED_AT_KEY) || 0);
    return dismissedAt > 0 && (Date.now() - dismissedAt) < COOLDOWN_MS;
  } catch {
    return false;
  }
}

function rememberDismissal() {
  try { localStorage.setItem(DISMISSED_AT_KEY, String(Date.now())); } catch {}
}

function isIosBrowser() {
  const ua = navigator.userAgent || '';
  return /iPad|iPhone|iPod/.test(ua) && !window.MSStream;
}

async function requestChromiumInstall() {
  const promptEvent = deferredPrompt;
  deferredPrompt = null;
  if (!promptEvent) return;
  await promptEvent.prompt();
  const choice = await promptEvent.userChoice.catch(() => ({ outcome: 'dismissed' }));
  if (choice?.outcome === 'accepted') {
    trackEvent('pwa_install_accepted', { surface: 'post_practice', result: 'accepted' });
  } else {
    rememberDismissal();
    trackEvent('pwa_install_dismissed', { surface: 'post_practice', result: 'dismissed' });
  }
}

function showInstallPrompt() {
  if (!firstPracticeCompleted || isStandalone() || inCooldown()) return;
  if (deferredPrompt) {
    let installSelected = false;
    trackEvent('pwa_install_prompt_shown', { surface: 'post_practice', kind: 'browser' });
    showToast('Install HablaYa for faster daily practice and an app-like home-screen experience.', 'info', {
      duration: 0,
      actions: [{ label: 'Install HablaYa', onClick: () => {
        installSelected = true;
        requestChromiumInstall().catch(() => {});
      } }],
      onDismiss: () => {
        if (installSelected) return;
        rememberDismissal();
        trackEvent('pwa_install_dismissed', { surface: 'post_practice', result: 'prompt_closed' });
      },
    });
    return;
  }
  if (isIosBrowser()) {
    trackEvent('pwa_install_prompt_shown', { surface: 'post_practice', kind: 'ios_manual' });
    showToast('Install HablaYa on iPhone or iPad: tap Share, then “Add to Home Screen”.', 'info', {
      duration: 9000,
      onDismiss: () => {
        rememberDismissal();
        trackEvent('pwa_install_dismissed', { surface: 'post_practice', result: 'ios_instructions_closed' });
      },
    });
  }
}

export function initInstallPrompt() {
  if (initialized || typeof window === 'undefined') return;
  initialized = true;
  window.addEventListener('beforeinstallprompt', (event) => {
    event.preventDefault();
    deferredPrompt = event;
    showInstallPrompt();
  });
  window.addEventListener('appinstalled', () => {
    deferredPrompt = null;
    try { localStorage.removeItem(DISMISSED_AT_KEY); } catch {}
    trackEvent('pwa_installed', { surface: 'post_practice', result: 'installed' });
  });
  window.addEventListener('habla:first-practice-complete', () => {
    firstPracticeCompleted = true;
    showInstallPrompt();
  });
}
