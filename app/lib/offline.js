// Online/offline detector with toast trigger + offline-queue drainer.
import { showToast } from '../components/toast.js';
import { t } from '/i18n/index.js';
import { currentUser } from '../auth.js';
import { drain, pendingCount } from './offlineQueue.js';

let _initialized = false;

export function initOffline() {
  if (_initialized || typeof navigator === 'undefined') return;
  _initialized = true;

  function announceOffline() {
    showToast(t('common.offline') || 'You are offline. Some features may not work.', 'error', { duration: 5000 });
  }

  function trackQueueEvent(type, meta = {}) {
    import('./analytics.js')
      .then(({ trackEvent }) => trackEvent(type, meta))
      .catch(() => {});
  }

  // drainSilently is the boot-time and auth-recovery flush — no "Back online"
  // toast (user wasn't necessarily offline), but we still surface a "Synced N
  // pending changes" toast if we actually replayed something.
  async function drainSilently() {
    try {
      if (!navigator.onLine) return;
      const ownerUid = String(currentUser()?.uid || '').trim();
      if (!ownerUid || (await pendingCount(ownerUid)) === 0) return;
      // Lazy import api() to avoid a cycle: api.js → offlineQueue.js, and we
      // need api() here to fire the replays.
      const { api } = await import('../api.js');
      const {
        drained,
        failed,
        deferred,
        results = [],
      } = await drain((url, opts, record) => {
        if (String(currentUser()?.uid || '').trim() !== record.ownerUid) {
          const error = new Error('offline_queue_owner_changed');
          error.code = 'offline_queue_owner_changed';
          error.status = 401;
          throw error;
        }
        return api(url, { ...opts, offlineQueue: false });
      }, { ownerUid });
      if (results.length) {
        window.dispatchEvent(new CustomEvent('habla:offline-queue-result', {
          detail: { drained, failed, dropped: 0, deferred, results },
        }));
      }
      if (drained > 0) {
        trackQueueEvent('activity_save_reconciled', {
          surface: 'offline_queue',
          value: drained,
        });
        showToast(
          (t('common.queueSynced', { n: drained }) || `Synced ${drained} pending change${drained === 1 ? '' : 's'}.`),
          'success',
          { duration: 3000 }
        );
      }
      if (failed > 0) {
        trackQueueEvent('activity_save_failed', {
          surface: 'offline_queue',
          value: failed,
          reason: 'permanent_error',
        });
        showToast(
          t('common.queueFailed', { n: failed })
            || `${failed} pending change${failed === 1 ? '' : 's'} could not be saved yet. It was retained for retry.`,
          'error',
          { duration: 10000 },
        );
        console.warn(`[offline] retained ${failed} failed queued requests for retry`);
      }
      if (deferred > 0) {
        showToast(
          t('common.queueDeferred', { n: deferred })
            || `${deferred} pending change${deferred === 1 ? '' : 's'} still waiting to sync.`,
          'info',
          { duration: 6000 },
        );
        console.warn(`[offline] deferred ${deferred} queued requests for next online event`);
      }
    } catch (e) {
      trackQueueEvent('activity_save_failed', {
        surface: 'offline_queue',
        reason: e?.name || 'drain_failed',
      });
      console.warn('[offline] drain failed', e?.message || e);
    }
  }

  async function announceOnline() {
    showToast(t('common.backOnline') || 'Back online.', 'success', { duration: 2500 });
    await drainSilently();
  }

  window.addEventListener('online',  announceOnline);
  window.addEventListener('offline', announceOffline);

  // Check initial state. If the queue has work from a prior session, drain it
  // on boot (no "back online" toast — the user wasn't necessarily offline).
  if (!navigator.onLine) {
    setTimeout(announceOffline, 1000);
  } else {
    setTimeout(() => { drainSilently(); }, 2500);
  }
}

export function isOnline() {
  return typeof navigator === 'undefined' ? true : navigator.onLine;
}
