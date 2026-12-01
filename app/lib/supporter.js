import { api } from '../api.js';
import { currentUser } from '../auth.js';
import { loadLearnerProfile } from './profilePrefs.js';
import { openModal } from '../components/modal.js';
import { showToast } from '../components/toast.js';
import { trackEvent } from './analytics.js';
import { t } from '/i18n/index.js';

const STRIPE_JS_URL = 'https://js.stripe.com/v3/';
const DONATION_PRESETS_CENTS = [100, 300, 500, 1000, 2500];

const DISMISSED_UNTIL_KEY = 'habla.ui.supportCoffee.dismissedUntil';
const PROMPT_COUNT_KEY = 'habla.ui.supportCoffee.promptCount';
export const SUPPORT_HOME_DISMISSED_UNTIL_KEY = 'habla.ui.supportCoffee.homeDismissedUntil';
const PROMPT_COOLDOWN_DAYS = 3;
const PROMPT_WINDOW_DAYS = 30;
const MAX_PROMPTS_PER_WINDOW = 5;
const HOME_BANNER_COOLDOWN_DAYS = 3;

const SUPPORT_PROMPT_DEFAULTS = Object.freeze({
  enabled: true,
  onboardingEnabled: false,
  cooldownDays: PROMPT_COOLDOWN_DAYS,
  windowDays: PROMPT_WINDOW_DAYS,
  maxPromptsPerWindow: MAX_PROMPTS_PER_WINDOW,
  homeBannerCooldownDays: HOME_BANNER_COOLDOWN_DAYS,
});

let _supporter = { active: false };
let _configPromise = null;
let _stripeScriptPromise = null;

function emitSupporterChange(supporter) {
  if (typeof window === 'undefined' || typeof window.dispatchEvent !== 'function') return;
  let event = null;
  if (typeof window.CustomEvent === 'function') {
    event = new window.CustomEvent('habla:supporter-change', { detail: { supporter } });
  } else if (typeof window.Event === 'function') {
    event = new window.Event('habla:supporter-change');
    event.detail = { supporter };
  }
  if (event) window.dispatchEvent(event);
}

function now() {
  return Date.now();
}

function daysFromNow(days) {
  return now() + days * 24 * 60 * 60 * 1000;
}

function safeGet(key, fallback = null) {
  try {
    const v = localStorage.getItem(key);
    return v == null ? fallback : v;
  } catch {
    return fallback;
  }
}

function safeSet(key, value) {
  try { localStorage.setItem(key, String(value)); } catch {}
}

function boundedInteger(value, fallback, min, max) {
  const parsed = Number(value);
  if (!Number.isFinite(parsed)) return fallback;
  return Math.min(max, Math.max(min, Math.round(parsed)));
}

function supportPromptPolicy() {
  // `support` is the production contract; `supporterPrompt` is retained as a
  // compatibility alias for previews created from the earlier feature branch.
  const raw = window.__habla?.config?.supporterPrompt || window.__habla?.config?.support || {};
  return {
    enabled: typeof raw.enabled === 'boolean' ? raw.enabled : SUPPORT_PROMPT_DEFAULTS.enabled,
    onboardingEnabled: raw.onboardingEnabled === true,
    cooldownDays: boundedInteger(raw.cooldownDays, SUPPORT_PROMPT_DEFAULTS.cooldownDays, 1, 90),
    windowDays: boundedInteger(raw.windowDays, SUPPORT_PROMPT_DEFAULTS.windowDays, 1, 365),
    maxPromptsPerWindow: boundedInteger(
      raw.maxPromptsPerWindow,
      SUPPORT_PROMPT_DEFAULTS.maxPromptsPerWindow,
      1,
      12,
    ),
    homeBannerCooldownDays: boundedInteger(
      raw.homeBannerCooldownDays,
      SUPPORT_PROMPT_DEFAULTS.homeBannerCooldownDays,
      1,
      90,
    ),
  };
}

function isVoiceCaptureActive() {
  if (typeof document === 'undefined') return false;
  return !!document.querySelector([
    '.voice2-shell[data-state="listening"]',
    '.voice2-shell[data-state="connecting"]',
    '.composer .mic-btn[data-listening="1"]',
    '.kara-record.is-recording',
    '.mirror-row-user .btn.is-recording',
  ].join(','));
}

function readPromptWindow(windowDays = PROMPT_WINDOW_DAYS) {
  const fallback = { start: now(), count: 0 };
  const raw = safeGet(PROMPT_COUNT_KEY, '');
  if (!raw) return fallback;
  const legacyCount = Number(raw);
  if (Number.isFinite(legacyCount)) return { start: now(), count: Math.max(0, legacyCount) };
  try {
    const parsed = JSON.parse(raw);
    const start = Number(parsed?.start);
    const count = Number(parsed?.count);
    if (Number.isFinite(start) && Number.isFinite(count)) {
      const age = now() - start;
      if (age >= 0 && age <= windowDays * 24 * 60 * 60 * 1000) {
        return { start, count: Math.max(0, count) };
      }
    }
  } catch {}
  return fallback;
}

function writePromptWindow(windowState) {
  safeSet(PROMPT_COUNT_KEY, JSON.stringify({
    start: Number(windowState?.start) || now(),
    count: Number(windowState?.count) || 0,
  }));
}

export function setSupporterStatus(supporter) {
  _supporter = supporter && typeof supporter === 'object' ? supporter : { active: false };
  emitSupporterChange(_supporter);
  return _supporter;
}

export function getSupporterStatus() {
  return _supporter;
}

export function isSupporterActive(supporter = _supporter) {
  return !!supporter?.active;
}

export async function refreshSupporterStatus({ timeoutMs = 5000 } = {}) {
  const owner = currentUser()?.uid;
  const me = await loadLearnerProfile({ timeoutMs, force: true });
  if (currentUser()?.uid !== owner) return getSupporterStatus();
  return setSupporterStatus(me?.supporter || { active: false });
}

function escapeHtml(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) => (
    { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]
  ));
}

function centsLabel(cents, currency = 'usd') {
  const code = String(currency || 'usd').toUpperCase();
  const amount = Number(cents || 0) / 100;
  const formatted = Number.isFinite(amount)
    ? amount.toLocaleString(undefined, {
      minimumFractionDigits: cents % 100 === 0 ? 0 : 2,
      maximumFractionDigits: cents % 100 === 0 ? 0 : 2,
    })
    : '1';
  return `${code} ${formatted}`;
}

async function loadDonationConfig() {
  const existing = window.__habla?.config?.stripe;
  if (existing) return existing;
  if (!_configPromise) {
    _configPromise = fetch('/api/config', { cache: 'no-store' })
      .then((r) => {
        if (!r.ok) throw new Error('config_unavailable');
        return r.json();
      })
      .then((cfg) => {
        window.__habla = window.__habla || {};
        window.__habla.config = { ...(window.__habla.config || {}), ...cfg };
        return cfg.stripe || {};
      }).catch((error) => {
        _configPromise = null;
        throw error;
      });
  }
  return _configPromise;
}

async function loadStripeJs() {
  if (window.Stripe) return window.Stripe;
  if (!_stripeScriptPromise) {
    _stripeScriptPromise = new Promise((resolve, reject) => {
      const existing = document.querySelector(`script[src="${STRIPE_JS_URL}"]`);
      const script = existing || document.createElement('script');
      const finish = (error) => {
        clearTimeout(timer);
        script.removeEventListener('load', loaded);
        script.removeEventListener('error', failed);
        if (error) { script.remove(); reject(error); }
        else resolve(window.Stripe);
      };
      const loaded = () => finish(typeof window.Stripe === 'function' ? null : new Error('stripe_js_unavailable'));
      const failed = () => finish(new Error('stripe_js_failed'));
      const timer = setTimeout(() => finish(new Error('stripe_js_timeout')), 12000);
      script.addEventListener('load', loaded, { once: true });
      script.addEventListener('error', failed, { once: true });
      script.src = STRIPE_JS_URL;
      script.async = true;
      if (!existing) document.head.appendChild(script);
    }).catch((error) => {
      _stripeScriptPromise = null;
      throw error;
    });
  }
  return _stripeScriptPromise;
}

function clampDonationCents(value, cfg = {}) {
  const min = Math.max(100, Math.round(Number(cfg.donationMinCents || 100)));
  const max = Math.max(min, Math.round(Number(cfg.donationMaxCents || 50000)));
  const cents = Math.round(Number(value || 0));
  if (!Number.isFinite(cents) || cents < min || cents > max) return null;
  return cents;
}

function donationReturnPath() {
  return `${location.pathname || '/app.html'}${location.search || ''}${location.hash || '#today'}`;
}

function clearDonationReturn(params) {
  params.delete('stripeDonation');
  params.delete('session_id');
  const cleanSearch = params.toString();
  const cleanUrl = `${location.pathname}${cleanSearch ? `?${cleanSearch}` : ''}${location.hash || ''}`;
  try { history.replaceState(null, '', cleanUrl); } catch {}
}

export async function handleStripeDonationReturn() {
  const params = new URLSearchParams(location.search || '');
  if (params.get('stripeDonation') !== 'complete') return false;
  const sessionId = params.get('session_id');
  const owner = currentUser()?.uid;
  if (!owner) return false;
  try {
    let supporter;
    for (let attempt = 0; attempt < 3; attempt += 1) {
      if (currentUser()?.uid !== owner) return false;
      if (attempt) await new Promise((resolve) => setTimeout(resolve, 1500));
      if (currentUser()?.uid !== owner) return false;
      if (sessionId) {
        const result = await api(`/api/stripe/checkout-session?session_id=${encodeURIComponent(sessionId)}`, { method: 'GET', timeoutMs: 8000 });
        if (currentUser()?.uid !== owner) return false;
        supporter = setSupporterStatus(result?.supporter || { active: false });
        if (result?.paymentStatus === 'refunded' || result?.status === 'expired') {
          // Post-return verification failed terminally — the funnel's
          // abandonment signal (started without a completed unlock).
          trackEvent('checkout_abandoned', {
            flow: 'donation',
            result: result.paymentStatus === 'refunded' ? 'refunded' : 'expired',
          });
          clearDonationReturn(params);
          const message = result.paymentStatus === 'refunded'
            ? (t('support.claimInactiveStripe') || 'This donation was refunded. Contact support@hablaya.cloud if this looks wrong.')
            : (t('support.donationFailed') || 'Could not open Stripe checkout. Try again.');
          showToast(message, 'info', { duration: 6500 });
          return true;
        }
      } else {
        supporter = await refreshSupporterStatus({ timeoutMs: 8000 });
      }
      if (supporter?.active) break;
    }
    if (currentUser()?.uid !== owner) return false;
    if (supporter?.active) {
      // Server-verified completion via the checkout-session GET return check.
      trackEvent('checkout_completed', { flow: 'donation', result: 'verified' });
      clearDonationReturn(params);
      // Refresh language/placement access as well as the supporter badge.
      loadLearnerProfile({ timeoutMs: 8000, force: true }).catch(() => {});
      showToast(t('support.claimMatched') || 'Thank you. You can now switch your AI-practice language among all 16 languages.', 'success', { duration: 6000 });
    } else {
      showToast(t('support.processing') || 'Thanks. Stripe is confirming your donation; your unlock should appear shortly.', 'info', { duration: 6500 });
    }
  } catch {
    if (currentUser()?.uid !== owner) return false;
    showToast(t('support.claimFailed') || 'Could not refresh supporter status. Try again.', 'error');
  }
  return true;
}

export function handleDonationIntent() {
  const params = new URLSearchParams(location.search || '');
  if (params.get('donate') !== '1') return false;
  params.delete('donate');
  const cleanSearch = params.toString();
  const cleanUrl = `${location.pathname}${cleanSearch ? `?${cleanSearch}` : ''}${location.hash || '#today'}`;
  try { history.replaceState(null, '', cleanUrl); } catch {}
  setTimeout(() => openSupportPage('landing_support_cta'), 0);
  return true;
}

function newCheckoutRequestId() {
  return crypto?.randomUUID?.() || `checkout-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

export function openDonationModal(reason = 'manual') {
  trackEvent('support_prompt_donate', { reason });

  const body = document.createElement('div');
  body.className = 'support-modal-body support-donation-body';
  body.innerHTML = `
    <div class="support-modal-icon" aria-hidden="true"><i class="fa-solid fa-lock"></i></div>
    <p><strong>${t('support.accessOffer') || t('support.unlockLead') || 'Donate US$1+ (USD) to switch your AI-practice language among all 16 languages.'}</strong></p>
    <p>${t('support.firstPlacementFree') || 'Your first placement test and practice in your selected language are free.'}</p>
    <p>${t('support.unlockBody') || 'Choose any amount starting at US$1 (USD). Stripe handles the secure payment; HablaYa never sees your card details.'}</p>
    <p class="support-currency-note">${t('support.currencyNotice') || 'All donation amounts are in USD.'}</p>
    <div class="support-amount-grid" role="group" aria-label="${escapeHtml(t('support.amountLabel') || 'Donation amount')}">
      ${DONATION_PRESETS_CENTS.map((cents, idx) => `
        <button type="button" class="btn ${idx === 2 ? 'btn-primary' : 'btn-ghost'} support-amount-btn" aria-pressed="${idx === 2 ? 'true' : 'false'}" data-amount-cents="${cents}">
          ${escapeHtml(centsLabel(cents))}
        </button>`).join('')}
    </div>
    <label class="support-custom-amount">
      <span>${t('support.customAmount') || 'Custom amount'}</span>
      <input type="number" min="1" max="500" step="0.01" inputmode="decimal" value="5" required data-support-custom-amount>
    </label>
    <p class="support-safe-copy">
      <span class="support-platform-chip">
        <i class="fa-solid fa-shield-halved" aria-hidden="true"></i>
        <span>${t('support.secureStripe') || 'Secure payment by Stripe'}</span>
      </span>
      <span>${t('support.unlockHint') || 'Use the same signed-in account; the unlock applies automatically after payment.'}</span>
    </p>
    <div class="support-checkout-status muted" data-support-checkout-status role="status" aria-live="polite"></div>
    <div class="support-checkout-mount" data-support-checkout-mount hidden></div>
    <div class="support-inline-actions">
      <button type="button" class="btn btn-primary ui-ripple ui-haptic-press" data-act="stripe-donate-start">
        <i class="fa-solid fa-credit-card" aria-hidden="true"></i>
        <span>${t('support.startStripeDonation') || 'Continue securely'}</span>
      </button>
    </div>`;

  const dlg = openModal({
    title: t('support.modalTitle') || 'Support HablaYa',
    closeLabel: t('common.dismiss') || 'Close',
    body,
    actions: [
      {
        label: t('common.notNow') || 'Not now',
        kind: 'ghost',
        onClick: () => trackEvent('support_prompt_dismissed', { reason }),
      },
    ],
  });

  let selectedCents = 500;
  let checkout = null;
  let checkoutRequestId = newCheckoutRequestId();
  const status = body.querySelector('[data-support-checkout-status]');
  const mount = body.querySelector('[data-support-checkout-mount]');
  const custom = body.querySelector('[data-support-custom-amount]');
  const start = body.querySelector('[data-act="stripe-donate-start"]');
  const amountButtons = Array.from(body.querySelectorAll('[data-amount-cents]'));

  function setSelected(cents) {
    if (selectedCents !== cents) {
      checkoutRequestId = newCheckoutRequestId();
    }
    selectedCents = cents;
    amountButtons.forEach((btn) => {
      const active = Number(btn.dataset.amountCents) === cents;
      btn.classList.toggle('btn-primary', active);
      btn.classList.toggle('btn-ghost', !active);
      btn.setAttribute('aria-pressed', active ? 'true' : 'false');
    });
    if (custom && cents % 100 === 0) custom.value = String(cents / 100);
  }

  amountButtons.forEach((btn) => {
    btn.addEventListener('click', () => setSelected(Number(btn.dataset.amountCents)));
  });
  custom?.addEventListener('input', () => {
    const dollars = Number(custom.value || 0);
    if (Number.isFinite(dollars) && dollars > 0) setSelected(Math.round(dollars * 100));
  });

  start?.addEventListener('click', async () => {
    if (start.disabled) return;
    if (custom && !custom.reportValidity()) return;
    const ownerUid = currentUser()?.uid;
    const checkoutStillCurrent = () => dlg.open && currentUser()?.uid === ownerUid;
    start.disabled = true;
    start.setAttribute('aria-busy', 'true');
    if (status) status.textContent = t('support.openingStripe') || 'Opening secure Stripe checkout...';
    try {
      const cfg = await loadDonationConfig();
      if (!checkoutStillCurrent()) return;
      if (!cfg.publishableKey) throw new Error('stripe_publishable_key_missing');
      if (custom) {
        custom.min = String(Math.max(100, Number(cfg.donationMinCents) || 100) / 100);
        custom.max = String((Number(cfg.donationMaxCents) || 50000) / 100);
        if (!custom.reportValidity()) { start.disabled = false; start.removeAttribute('aria-busy'); return; }
      }
      const amountCents = clampDonationCents(selectedCents, cfg);
      if (!amountCents) throw new Error('invalid_donation_amount');
      amountButtons.forEach((button) => { button.disabled = true; });
      if (custom) custom.disabled = true;
      const session = await api('/api/stripe/checkout-session', {
        method: 'POST',
        timeoutMs: 15000,
        body: { amountCents, reason, returnPath: donationReturnPath(), requestId: checkoutRequestId },
      });
      if (!checkoutStillCurrent()) return;
      // Funnel: a server-created session is a started checkout even if the
      // learner never completes the embedded Stripe widget. Amount rides the
      // whitelisted value key (cents).
      trackEvent('checkout_started', { flow: 'donation', value: amountCents });
      const Stripe = await loadStripeJs();
      if (!checkoutStillCurrent()) return;
      if (typeof Stripe !== 'function') throw new Error('stripe_js_unavailable');
      checkout = await Stripe(cfg.publishableKey).initEmbeddedCheckout({
        clientSecret: session.clientSecret,
      });
      if (!checkoutStillCurrent()) { checkout?.destroy?.(); return; }
      body.querySelector('.support-amount-grid')?.setAttribute('hidden', '');
      body.querySelector('.support-custom-amount')?.setAttribute('hidden', '');
      body.querySelector('.support-inline-actions')?.setAttribute('hidden', '');
      if (mount) {
        mount.hidden = false;
        checkout.mount(mount);
      }
      if (status) status.textContent = t('support.secureStripe') || 'Secure payment by Stripe';
    } catch (err) {
      if (!checkoutStillCurrent()) return;
      const code = err?.body?.error || err?.message || 'donation_failed';
      const message = code === 'auth_required'
        ? (t('support.signInToDonate') || 'Sign in to donate and switch your AI-practice language among all 16 languages.')
        : (t('support.donationFailed') || 'Could not open Stripe checkout. Try again.');
      showToast(message, 'error');
      if (status) status.textContent = message;
      if (code !== 'checkout_provider_unavailable') {
        checkoutRequestId = newCheckoutRequestId();
      }
      start.disabled = false;
      start.removeAttribute('aria-busy');
      amountButtons.forEach((button) => { button.disabled = false; });
      if (custom) custom.disabled = false;
    }
  });

  dlg.addEventListener('close', () => {
    try { checkout?.destroy?.(); } catch {}
  }, { once: true });

  return dlg;
}

export function openSupportPage(reason = 'manual') {
  if (document.querySelector('dialog[open]')) {
    setTimeout(() => openDonationModal(reason), 0);
    return null;
  }
  return openDonationModal(reason);
}

export function supportDonateLinkHTML({ act, reason, label } = {}) {
  return `
    <button type="button" class="btn btn-primary ui-ripple ui-haptic-press" data-act="${act || 'support-donate'}" data-support-reason="${reason || 'manual'}">
      <i class="fa-solid fa-credit-card" aria-hidden="true"></i>
      <span>${label || t('support.donateUnlock') || 'Donate US$1+ (USD) to switch AI-practice language'}</span>
    </button>`;
}

function supportPlatformHTML() {
  return `
    <p class="support-safe-copy">
      <span class="support-platform-chip">
        <i class="fa-solid fa-shield-halved" aria-hidden="true"></i>
        <span>${t('support.secureStripe') || 'Secure payment by Stripe'}</span>
      </span>
      <span>${t('support.safePlatformStripe') || 'Official Stripe Checkout protects your payment details.'}</span>
      <span>${t('support.currencyNotice') || 'All donation amounts are in USD.'}</span>
    </p>`;
}

function setPromptCooldown(days = PROMPT_COOLDOWN_DAYS) {
  safeSet(DISMISSED_UNTIL_KEY, String(daysFromNow(days)));
}

function shouldPrompt(reason, policy) {
  if (!policy.enabled) return false;
  if (reason === 'onboarding_complete' && !policy.onboardingEnabled) return false;
  if (isSupporterActive()) return false;
  if (isVoiceCaptureActive()) return false;
  const dismissedUntil = Number(safeGet(DISMISSED_UNTIL_KEY, '0'));
  if (Number.isFinite(dismissedUntil) && dismissedUntil > now()) return false;
  const windowState = readPromptWindow(policy.windowDays);
  if (windowState.count >= policy.maxPromptsPerWindow) return false;
  return true;
}

function recordPromptShown(policy) {
  const windowState = readPromptWindow(policy.windowDays);
  writePromptWindow({ start: windowState.start, count: windowState.count + 1 });
  setPromptCooldown(policy.cooldownDays);
}

export function maybeShowSupportPrompt(reason = 'value_moment') {
  const policy = supportPromptPolicy();
  if (!shouldPrompt(reason, policy)) return false;
  recordPromptShown(policy);
  trackEvent('support_prompt_shown', { reason });
  // The voice end-of-session summary is HablaYa's peak donate moment — the
  // dedicated impression event the revenue funnel measures from.
  if (reason === 'voice_session_end') trackEvent('voice_summary_donate');

  const body = document.createElement('div');
  body.className = 'support-modal-body';
  body.innerHTML = `
    <div class="support-modal-icon" aria-hidden="true"><i class="fa-solid fa-lock"></i></div>
    <p><strong>${t('support.modalLead') || 'HablaYa! is free for every learner.'}</strong></p>
    <p>${t('support.modalBodyStripe') || 'If HablaYa helped today, donate any amount from US$1 (USD) to switch your AI-practice language among all 16 languages and help cover voice, chat, practice, and server costs. Structured courses are separate.'}</p>
    <p class="muted">${t('support.modalHintStripe') || 'Stripe handles the secure payment. Your unlock applies to this signed-in account.'}</p>`;

  openModal({
    title: t('support.modalTitle') || 'Keep HablaYa! free',
    body,
    actions: [
      {
        label: t('support.donateUnlock') || 'Donate US$1+ (USD)',
        kind: 'primary',
        onClick: () => openSupportPage(reason),
      },
      {
        label: t('common.notNow') || 'Not now',
        kind: 'ghost',
        onClick: () => trackEvent('support_prompt_dismissed', { reason }),
      },
    ],
  });
  return true;
}

export function shouldShowHomeSupportBanner() {
  if (!supportPromptPolicy().enabled) return false;
  if (isSupporterActive()) return false;
  const dismissedUntil = Number(safeGet(SUPPORT_HOME_DISMISSED_UNTIL_KEY, '0'));
  return !(Number.isFinite(dismissedUntil) && dismissedUntil > now());
}

export function dismissHomeSupportBanner(days = null) {
  const cooldownDays = days == null
    ? supportPromptPolicy().homeBannerCooldownDays
    : boundedInteger(days, HOME_BANNER_COOLDOWN_DAYS, 1, 90);
  safeSet(SUPPORT_HOME_DISMISSED_UNTIL_KEY, String(daysFromNow(cooldownDays)));
  trackEvent('support_prompt_dismissed', { reason: 'home_banner' });
}

export function homeSupportBannerHTML() {
  return `
    <div class="support-inline-banner" data-kind="support">
      <div class="support-inline-copy">
        <strong>${t('support.homeBannerTitle') || 'Help keep HablaYa! free'}</strong>
        <p>${t('support.homeBannerBodyStripe') || 'Optional donations keep practice running. Donate US$1+ (USD) to switch your AI-practice language among all 16 languages. Structured courses are separate.'}</p>
        ${supportPlatformHTML()}
      </div>
      <div class="support-inline-actions">
        ${supportDonateLinkHTML({ act: 'support-banner-donate', reason: 'home_banner' })}
        <button type="button" class="btn btn-ghost ui-ripple ui-haptic-press" data-act="support-banner-claim">
          <i class="fa-solid fa-circle-check" aria-hidden="true"></i>
          <span>${t('support.iDonated') || 'I donated'}</span>
        </button>
        <button type="button" class="icon-btn support-inline-dismiss ui-ripple" data-act="support-banner-dismiss" aria-label="${t('common.dismiss') || 'Dismiss'}">
          <i class="fa-solid fa-xmark" aria-hidden="true"></i>
        </button>
      </div>
    </div>`;
}

export function supportImpactCardHTML({ variant = 'today' } = {}) {
  const isProgress = variant === 'progress';
  const title = isProgress
    ? (t('support.progressTitle') || t('support.impactTitle') || 'Keep your practice powered')
    : (t('support.impactTitle') || 'Help keep HablaYa free');
  const body = isProgress
    ? (t('support.progressBodyStripe') || t('support.impactBody') || 'Optional donations help cover the AI voice, chat, pronunciation, and practice tools you use every day. Supporters can switch their AI-practice language among all 16 languages; structured courses are separate.')
    : (t('support.impactBodyStripe') || 'HablaYa runs on optional donations. Donate US$1+ (USD) to switch your AI-practice language among all 16 languages and help pay for voice, chat, pronunciation, practice, and servers. Structured courses are separate.');
  const act = isProgress ? 'support-progress-donate' : 'support-impact-donate';
  const claimAct = isProgress ? 'support-progress-claim' : 'support-impact-claim';
  const reason = isProgress ? 'progress_support_card' : 'today_support_card';

  return `
    <div class="support-impact-card ${isProgress ? 'support-impact-card-compact' : ''}" data-kind="support-impact">
      <div class="support-impact-icon" aria-hidden="true">
        <i class="fa-solid fa-lock"></i>
      </div>
      <div class="support-impact-copy">
        <h2>${title}</h2>
        <p>${body}</p>
        ${supportPlatformHTML()}
      </div>
      <div class="support-impact-actions">
        ${supportDonateLinkHTML({ act, reason, label: t('support.impactCtaStripe') || t('support.donateUnlock') || 'Donate US$1+ (USD)' })}
        <button type="button" class="btn btn-ghost ui-ripple ui-haptic-press" data-act="${claimAct}">
          <i class="fa-solid fa-circle-check" aria-hidden="true"></i>
          <span>${t('support.impactClaim') || t('support.iDonated') || 'I donated'}</span>
        </button>
      </div>
    </div>`;
}

export async function claimSupporterDonation() {
  const owner = currentUser()?.uid;
  const accountChanged = () => ({ ok: false, matched: false, claimStatus: 'account_changed', supporter: getSupporterStatus() });
  trackEvent('support_claim_click');
  try {
    const result = await api('/api/support/claim', { method: 'POST', body: {}, timeoutMs: 8000 });
    if (currentUser()?.uid !== owner) return accountChanged();
    const supporter = setSupporterStatus(result?.supporter || { active: false });
    const claimStatus = String(result?.claimStatus || (supporter.active ? 'matched' : 'not_found'));
    const analyticsMeta = {
      method: 'signed_in_account',
      result: claimStatus,
    };
    if (supporter.active) {
      trackEvent('support_claim_matched', analyticsMeta);
      showToast(
        t('support.claimMatched') || 'Thank you. You can now switch your AI-practice language among all 16 languages.',
        'success',
        { duration: 5000 },
      );
    } else {
      trackEvent('support_claim_unmatched', analyticsMeta);
      const message = claimStatus === 'inactive'
        ? (t('support.claimInactiveStripe') || 'We found the donation, but it is inactive or refunded. Contact support@hablaya.cloud if this looks wrong.')
        : (t('support.claimUnmatchedStripe') || 'No matching Stripe donation yet. Claims use the email on your signed-in account; if payment just finished, wait a moment and try again.');
      showToast(message, 'info', { duration: 7000 });
    }
    return result;
  } catch (err) {
    if (currentUser()?.uid !== owner) return accountChanged();
    const code = normalizeClaimErrorCode(err);
    trackEvent('support_claim_failed', { code, method: 'signed_in_account' });
    const message = code === 'auth_required'
      ? (t('support.signInToDonate') || 'Sign in to claim a donation made with the same account email.')
      : (t('support.claimFailed') || 'Could not check supporter status. Try again.');
    showToast(message, 'error', { duration: 6000 });
    return {
      ok: false,
      matched: false,
      claimStatus: 'request_failed',
      supporter: getSupporterStatus(),
    };
  }
}

function normalizeClaimErrorCode(err) {
  const raw = String(err?.body?.error || err?.code || '').trim().toLowerCase();
  if (raw === 'auth_required' || raw === 'auth_not_ready') return 'auth_required';
  if (raw === 'email_required') return 'email_required';
  if (raw === 'timeout' || Number(err?.status) === 0) return 'network_or_timeout';
  if (Number(err?.status) === 429) return 'rate_limited';
  if (Number(err?.status) >= 500) return 'service_unavailable';
  return 'request_failed';
}
