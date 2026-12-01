import { api } from '../api.js';
import { currentUser } from '../auth.js';
import { showToast } from '../components/toast.js';
import { t } from '/i18n/index.js';
import { trackEvent } from './analytics.js';

let initialized = false;
let promptShown = false;
const RETENTION_CONSENT_VERSION = '2026-08-15';

function requestId() {
  try { return crypto.randomUUID(); }
  catch { return `retention-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`; }
}

function timezone() {
  try { return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC'; }
  catch { return 'UTC'; }
}

async function startChallenge(meta = {}) {
  try {
    const result = await api('/api/retention', {
      method: 'POST',
      body: {
        action: 'start',
        consent: true,
        consentVersion: RETENTION_CONSENT_VERSION,
        requestId: requestId(),
        targetLanguage: meta.targetLanguage || meta.language || undefined,
        timezone: timezone(),
      },
    });
    const delivery = String(result?.delivery || '').trim().toLowerCase();
    const eventMeta = {
      surface: 'post_practice',
      language: result?.targetLanguage || meta.targetLanguage || meta.language || '',
    };

    if (delivery === 'sent' || delivery === 'delivered') {
      trackEvent('retention_challenge_started', {
        ...eventMeta,
        result: result?.replay ? 'replay' : 'started',
      });
      showToast(
        t('retentionChallenge.ready') || 'Your 7-day speaking challenge is ready. Check your inbox for day 1.',
        'success',
        { duration: 6000 },
      );
      return;
    }

    if (['queued', 'backoff', 'daily_cap', 'sending'].includes(delivery)) {
      trackEvent('retention_challenge_queued', { ...eventMeta, result: delivery });
      showToast(
        t('retentionChallenge.queued') || 'Your 7-day challenge is queued. We will email day 1 when it is ready.',
        'info',
        { duration: 6000 },
      );
      return;
    }

    trackEvent('retention_challenge_start_failed', {
      ...eventMeta,
      result: delivery || 'unavailable',
    });
    showToast(
      t('retentionChallenge.unavailable') || 'We could not start email reminders. Your learning progress is still saved.',
      'error',
      { duration: 6000 },
    );
  } catch (error) {
    trackEvent('retention_challenge_start_failed', {
      surface: 'post_practice',
      result: error?.status ? `http_${error.status}` : 'failed',
    });
    showToast(t('retentionChallenge.unavailable') || 'We could not start email reminders. Your learning progress is still saved.', 'error', {
      duration: 6000,
    });
  }
}

export function initRetentionChallenge() {
  if (initialized || typeof window === 'undefined') return;
  if (window.__habla?.config?.retention?.emailChallengeEnabled !== true) return;
  initialized = true;
  window.addEventListener('habla:first-practice-complete', (event) => {
    // Auth restoration finishes after this module is initialized on a cold
    // load. Check eligibility at the earned moment, when a signed-in learner
    // actually completes practice, instead of permanently returning during
    // boot while currentUser() is still null.
    if (currentUser()?.emailVerified !== true) return;
    if (promptShown) return;
    promptShown = true;
    const meta = event.detail || {};
    trackEvent('retention_challenge_prompt_shown', {
      surface: 'post_practice',
      language: meta.targetLanguage || meta.language || '',
    });
    showToast(t('retentionChallenge.prompt') || 'Want a 7-day speaking challenge? Get four short reminders. Progress stays in your account; unsubscribe anytime.', 'info', {
      duration: 0,
      actions: [{ label: t('retentionChallenge.cta') || 'Email me the challenge', onClick: () => { startChallenge(meta); } }],
    });
  });
}
