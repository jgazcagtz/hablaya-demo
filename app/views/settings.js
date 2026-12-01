// Settings view — language / theme / account.
import { linkedProviders, linkGoogle, getIdTokenForceRefresh } from '../auth.js';
import { setLang, getLang, t } from '/i18n/index.js';
import { LANG_LIST } from '../components/langPicker.js';
import { openModal } from '../components/modal.js';
import { showToast } from '../components/toast.js';
import { trackEvent } from '../lib/analytics.js';
import { googleIcon, languageIcon, personaIcon } from '../components/svgIcon.js';
import { firebaseErrorMessage, isUserCancellation } from '../lib/authErrors.js';
import { postSignin } from '../lib/postSignin.js';
import { guard } from '../lib/clickGuard.js';
import { mountPlacement, unmountPlacement } from './placement.js';
import { partnerPromosHTML } from '../components/partnerPromos.js';
import { api } from '../api.js';
import { signOutFlow } from '../lib/signOutFlow.js';
import { PERSONAS, getStoredPersona, setStoredPersona } from '../lib/personas.js';
import { currentUser, getIdToken } from '../auth.js';
import {
  getGoalsFor, isLanguageSpecificGoal, GOALS_VERSION, MAX_GOALS,
} from '/lib/languageGoals.js';
import { LANGUAGES } from '/lib/languages.js';
import { DEFAULT_LEVEL, HABLAYA_LEVELS, friendlyCefrLevelLabel } from '/lib/levels.js';
import { uiState } from '../lib/uiState.js';
import { isRtl, rovingIndexForKey } from '../lib/direction.js';
import { themeCrossfade } from '../lib/motion.js';
import {
  claimSupporterDonation,
  openSupportPage,
  setSupporterStatus,
  supportDonateLinkHTML,
} from '../lib/supporter.js';
import {
  LEARNING_REMINDER_CONSENT_VERSION,
  LEARNING_REMINDER_MAX_HOUR,
  LEARNING_REMINDER_MIN_HOUR,
  learningReminderActionConfirmed,
  learningReminderFeatureFlags,
  normalizeLearningReminderStatus,
  requestLearningReminderStatus,
  resolvedTimezone,
  startLearningReminders,
  stopLearningReminders,
  updateLearningReminders,
} from '../lib/learningReminders.js';

const LEVELS = HABLAYA_LEVELS;
const SETTINGS_SECTION_IDS = ['learning', 'tutor', 'comfort', 'account'];
const NEWSLETTER_CONSENT_VERSION = '2026-08-21';
const NEWSLETTER_STATES = new Set(['not_subscribed', 'pending', 'subscribed', 'unsubscribed']);
const NEWSLETTER_LAUNCH_LOCALES = new Set(['en', 'es']);
let _mountAbort = null;
let _learningReminderStatus = null;

function settingsSectionId(value) {
  const section = String(value || '').toLowerCase();
  return SETTINGS_SECTION_IDS.includes(section) ? section : 'learning';
}

function profileCardHTML() {
  return `
    <section class="ui-card card glass" data-slot="profile-card" data-hydration-state="loading" aria-busy="true">
      <h2 data-i18n="settings.profileTitle">Profile</h2>
      <div class="settings-form">
        <label class="settings-field">
          <span data-i18n="settings.displayName">Display name</span>
          <input type="text" data-slot="profile-displayName" maxlength="80" autocomplete="name" disabled>
        </label>
        <label class="settings-field">
          <span data-i18n="settings.photoURL">Photo URL (https://…)</span>
          <input type="url" data-slot="profile-photoURL" maxlength="512" autocomplete="photo" disabled>
        </label>
        <div class="settings-actions ui-action-row">
          <button type="button" class="btn btn-primary ui-ripple ui-haptic-press" data-act="save-profile" data-i18n="common.save" disabled>Save</button>
        </div>
      </div>
    </section>`;
}

function prefsCardHTML() {
  const langOptions = LANG_LIST.map((l) =>
    `<option value="${l.code}">${l.name}</option>`
  ).join('');
  const levelOptions = LEVELS.map((l) => `<option value="${l}">${friendlyCefrLevelLabel(l)}</option>`).join('');
  return `
    <section class="ui-card card glass" data-slot="prefs-card" data-hydration-state="loading" aria-busy="true">
      <h2 data-i18n="settings.prefsTitle">Learning preferences</h2>
      <p class="muted" data-i18n="settings.prefsBody">Used to tailor your plan, lessons, and tutor.</p>
      <div class="settings-form">
        <label class="settings-field">
          <span data-i18n="settings.nativeLanguage">Native language</span>
          <select data-slot="prefs-native" disabled>${langOptions}</select>
        </label>
        <label class="settings-field">
          <span data-i18n="settings.targetLanguage">Target language</span>
          <select data-slot="prefs-target" disabled>${langOptions}</select>
        </label>
        <div class="support-context-offer" data-slot="language-unlock-offer" hidden>
          <p data-i18n="support.accessOffer">${t('support.accessOffer') || 'Donate US$1+ once to switch practice languages and retake your placement test.'}</p>
          ${supportDonateLinkHTML({ act: 'support-language-donate', reason: 'settings_language_offer', label: t('support.donateUnlock') })}
        </div>
        <label class="settings-field">
          <span data-i18n="settings.cefrLevel">Current level</span>
          <select data-slot="prefs-level" disabled>${levelOptions}</select>
        </label>
        <label class="settings-field">
          <span data-i18n="settings.hoursPerWeek">Hours per week</span>
          <input type="number" min="1" max="50" step="1" data-slot="prefs-hours" disabled>
        </label>
        <div class="settings-actions ui-action-row">
          <button type="button" class="btn btn-primary ui-ripple ui-haptic-press" data-act="save-prefs" data-i18n="common.save" disabled>Save</button>
        </div>
      </div>
    </section>`;
}

function personaCardHTML() {
  const tiles = PERSONAS.map((p) => `
    <button type="button" class="persona-tile" data-persona="${p.id}" role="radio" aria-checked="false" aria-label="${p.name}" disabled>
      <span class="persona-flag" aria-hidden="true">${personaIcon(p.id)}</span>
      <span class="persona-name">${p.name}</span>
    </button>
  `).join('');
  return `
    <section class="ui-card card glass" data-slot="persona-card" data-hydration-state="loading" aria-busy="true">
      <h2 id="persona-card-title" data-i18n="settings.personaTitle">Tutor persona</h2>
      <p class="muted" data-i18n="settings.personaBody">Pick the voice and personality for your live tutor.</p>
      <div class="persona-row" data-slot="persona-tiles" role="radiogroup" aria-labelledby="persona-card-title">${tiles}</div>
    </section>`;
}

function voiceLabCardHTML() {
  return `
    <section class="ui-card card glass voice-lab-card" data-slot="voice-lab-card">
      <div class="voice-lab-copy">
        <p class="settings-eyebrow">${t('settings.voiceLabEyebrow') || 'ElevenLabs beta'}</p>
        <h2>${t('settings.voiceLabTitle') || 'My Voice Lab'}</h2>
        <p class="muted">${t('settings.voiceLabBody') || 'Record your own voice for private practice playback. Consent is required, sharing is disabled, and you can delete it any time.'}</p>
      </div>
      <figure class="voice-lab-visual" aria-hidden="true">
        <img src="/images/generated/voice-lab-private.webp" alt="" width="1536" height="960" loading="lazy" decoding="async">
      </figure>
      <div class="voice-lab-status" data-slot="voice-lab-status" role="status"></div>
      <div class="voice-lab-sample" data-slot="voice-lab-sample">${t('settings.voiceLabNoSample') || 'No sample recorded yet.'}</div>
      <div class="voice-lab-consent">
        <label class="toggle-row voice-lab-consent-row" for="voice-lab-consent-self">
          <span class="toggle-text">
            <strong>${t('settings.voiceLabConsentSelf') || 'This is my own voice.'}</strong>
            <small class="muted">${t('settings.voiceLabConsentNoThirdParty') || 'Do not record another person or a public figure.'}</small>
          </span>
          <input type="checkbox" id="voice-lab-consent-self" data-voice-lab-consent="self">
        </label>
        <label class="toggle-row voice-lab-consent-row" for="voice-lab-consent-private">
          <span class="toggle-text">
            <strong>${t('settings.voiceLabConsentPrivate') || 'Use it only for my private practice.'}</strong>
            <small class="muted">${t('settings.voiceLabConsentDelete') || 'I understand I can delete it and sharing stays disabled.'}</small>
          </span>
          <input type="checkbox" id="voice-lab-consent-private" data-voice-lab-consent="private">
        </label>
      </div>
      <div class="settings-actions ui-action-row voice-lab-actions">
        <button type="button" class="btn btn-ghost ui-ripple ui-haptic-press" data-act="voice-lab-record">
          <i class="fa-solid fa-microphone-lines" aria-hidden="true"></i>
          <span>${t('settings.voiceLabRecord') || 'Record sample'}</span>
        </button>
        <button type="button" class="btn btn-primary ui-ripple ui-haptic-press" data-act="voice-lab-create" disabled>
          <i class="fa-solid fa-wave-square" aria-hidden="true"></i>
          <span>${t('settings.voiceLabCreate') || 'Create private voice'}</span>
        </button>
        <button type="button" class="btn btn-danger ui-ripple ui-haptic-press" data-act="voice-lab-delete" hidden>
          <i class="fa-solid fa-trash" aria-hidden="true"></i>
          <span>${t('settings.voiceLabDelete') || 'Delete private voice'}</span>
        </button>
      </div>
    </section>`;
}

function supportCardHTML() {
  return `
    <section class="ui-card card glass support-card" data-slot="support-card">
      <h2>${t('support.settingsTitle') || 'Support HablaYa!'}</h2>
      <p class="muted" data-slot="support-card-body">${t('support.settingsBodyStripe') || 'Donate US$1+ (USD) with Stripe, or claim a donation to help keep HablaYa free for every learner.'}</p>
      <p class="support-safe-copy support-card-trust" data-slot="support-card-trust">
        <span class="support-platform-chip">
          <i class="fa-solid fa-shield-halved" aria-hidden="true"></i>
          <span>${t('support.secureStripe') || 'Secure payment by Stripe'}</span>
        </span>
        <span>${t('support.safePlatformStripe') || 'Official Stripe Checkout protects your payment details.'}</span>
      </p>
      <div class="support-card-status" data-slot="support-card-status"></div>
      <div class="settings-actions ui-action-row support-card-actions">
        ${supportDonateLinkHTML({ act: 'support-donate', reason: 'settings', label: t('support.impactCtaStripe') || t('support.donateUnlock') || 'Donate US$1+ (USD)' })}
        <button type="button" class="btn btn-ghost ui-ripple ui-haptic-press" data-act="support-claim">
          <i class="fa-solid fa-circle-check" aria-hidden="true"></i>
          <span>${t('support.iDonated') || 'I donated'}</span>
        </button>
      </div>
    </section>`;
}

function emailVerificationCardHTML() {
  return `
    <section class="ui-card card glass account-email-card" data-slot="account-email-card" data-verification-state="loading" aria-busy="true">
      <div class="account-email-heading">
        <div>
          <h2>${t('emailVerification.title') || 'Account email'}</h2>
          <p class="muted" id="account-email-purpose">${t('emailVerification.body') || 'Verify that you control your account email before enabling email features.'}</p>
        </div>
        <span class="account-email-status" data-slot="account-email-state" role="status" aria-live="polite">${t('emailVerification.checking') || 'Checking…'}</span>
      </div>
      <p class="account-email-separate-consent" id="account-email-separate-consent">
        <i class="fa-solid fa-circle-info" aria-hidden="true"></i>
        <span>${t('emailVerification.separateConsent') || 'Account verification protects your account. It does not subscribe you to the newsletter or the separate 7-day challenge.'}</span>
      </p>
      <div class="settings-actions ui-action-row account-email-actions">
        <button type="button" class="btn btn-primary ui-ripple ui-haptic-press" data-act="request-email-verification" aria-describedby="account-email-purpose account-email-separate-consent" disabled>${t('emailVerification.requestCta') || 'Send verification email'}</button>
      </div>
      <p class="account-email-live-status" data-slot="account-email-live-status" role="status" aria-live="polite"></p>
    </section>`;
}

function newsletterCardHTML() {
  return `
    <section class="ui-card card glass newsletter-card" data-slot="newsletter-card" data-newsletter-state="loading" aria-busy="true">
      <div class="newsletter-card-heading">
        <div>
          <h2>${t('newsletter.title') || 'HablaYa Weekly'}</h2>
          <p class="muted newsletter-purpose" id="newsletter-purpose">${t('newsletter.purpose') || 'Get one practical speaking challenge, one learning tip, and occasional HablaYa news by email each week.'}</p>
        </div>
        <span class="newsletter-status-pill" data-slot="newsletter-state" role="status" aria-live="polite">${t('newsletter.stateLoading') || 'Loading preference…'}</span>
      </div>
      <label class="newsletter-consent" for="newsletter-opt-in">
        <input type="checkbox" id="newsletter-opt-in" data-act="newsletter-opt-in" aria-describedby="newsletter-purpose newsletter-opt-in-details newsletter-separate-consent" disabled>
        <span class="newsletter-consent-copy">
          <strong>${t('newsletter.optInTitle') || 'Yes, email me HablaYa Weekly.'}</strong>
          <small id="newsletter-opt-in-details">${t('newsletter.optInBody') || 'This optional newsletter requires a confirmation link before any newsletter is sent. I can withdraw at any time.'}</small>
        </span>
      </label>
      <p class="newsletter-separate-consent" id="newsletter-separate-consent">
        <i class="fa-solid fa-shield-halved" aria-hidden="true"></i>
        <span>${t('newsletter.separateConsent') || 'Creating or verifying an account and accepting the separate 7-day challenge do not subscribe you to this newsletter.'}</span>
      </p>
      <p class="newsletter-verification-note" data-slot="newsletter-verification-note" hidden>${t('newsletter.emailUnverified') || 'Verify your account email before requesting the newsletter.'}</p>
      <div class="newsletter-actions settings-actions ui-action-row">
        <button type="button" class="btn btn-primary ui-ripple ui-haptic-press" data-act="newsletter-subscribe" disabled>${t('newsletter.requestCta') || 'Send confirmation email'}</button>
        <button type="button" class="btn btn-ghost ui-ripple ui-haptic-press" data-act="newsletter-unsubscribe" hidden>${t('newsletter.withdrawCta') || 'Stop newsletter emails'}</button>
        <button type="button" class="btn btn-ghost btn-sm" data-act="newsletter-retry" hidden>${t('common.retry') || 'Retry'}</button>
      </div>
      <a class="newsletter-privacy-link" href="/privacy#email-communications">${t('newsletter.privacyLink') || 'How HablaYa handles email and consent'}</a>
    </section>`;
}

function learningRemindersCardHTML() {
  return `
    <section class="ui-card card glass learning-reminders-card" data-slot="learning-reminders-card" data-reminder-state="loading" data-consent-version="${LEARNING_REMINDER_CONSENT_VERSION}" aria-busy="true">
      <div class="learning-reminders-heading">
        <div>
          <h2>${t('learningReminders.title') || 'Smart Learning Reminders'}</h2>
          <p class="muted" id="learning-reminders-purpose">${t('learningReminders.settingsBody') || 'Get short practice reminders based on your saved progress and review needs.'}</p>
        </div>
        <span class="learning-reminders-status" data-slot="learning-reminders-state" role="status" aria-live="polite">${t('learningReminders.statusLoading') || 'Loading reminder settings…'}</span>
      </div>
      <p class="learning-reminders-separate-consent" id="learning-reminders-separate-consent">
        <i class="fa-solid fa-shield-halved" aria-hidden="true"></i>
        <span>${t('learningReminders.separateConsent') || 'This optional consent is only for Smart Learning Reminders. It is separate from HablaYa Weekly and the legacy 7-day challenge.'}</span>
      </p>
      <fieldset class="learning-reminders-frequency" aria-describedby="learning-reminders-purpose">
        <legend>${t('learningReminders.frequencyLabel') || 'Reminder frequency'}</legend>
        <label><input type="radio" name="learning-reminder-frequency" value="smart" data-act="learning-reminder-frequency" disabled><span><strong>${t('learningReminders.smart') || 'Smart'}</strong><small>${t('learningReminders.smartBody') || 'Only when a useful review is due.'}</small></span></label>
        <label><input type="radio" name="learning-reminder-frequency" value="weekly" data-act="learning-reminder-frequency" disabled><span><strong>${t('learningReminders.weekly') || 'Weekly'}</strong><small>${t('learningReminders.weeklyBody') || 'One reminder each week.'}</small></span></label>
        <label><input type="radio" name="learning-reminder-frequency" value="daily" data-act="learning-reminder-frequency" disabled><span><strong>${t('learningReminders.daily') || 'Daily'}</strong><small>${t('learningReminders.dailyBody') || 'One reminder on active learning days.'}</small></span></label>
      </fieldset>
      <label class="settings-field learning-reminders-time" for="learning-reminders-time">
        <span>${t('learningReminders.preferredTime') || 'Preferred local time'}</span>
        <input type="time" id="learning-reminders-time" data-act="learning-reminder-time" min="08:00" max="20:00" step="3600" value="18:00" disabled>
        <small>${t('learningReminders.timeHint') || 'HablaYa uses your current device timezone.'}</small>
      </label>
      <label class="learning-reminder-consent learning-reminders-settings-consent" for="learning-reminders-opt-in" data-slot="learning-reminders-consent">
        <input type="checkbox" id="learning-reminders-opt-in" data-act="learning-reminders-opt-in" aria-describedby="learning-reminders-separate-consent" disabled>
        <span>${t('learningReminders.settingsConsent') || 'Yes, email me Smart Learning Reminders. This does not subscribe me to HablaYa Weekly or the 7-day challenge.'}</span>
      </label>
      <p class="learning-reminders-next" data-slot="learning-reminders-next" role="status" aria-live="polite"></p>
      <div class="learning-reminders-actions settings-actions ui-action-row">
        <button type="button" class="btn btn-primary ui-ripple ui-haptic-press" data-act="learning-reminders-start" disabled>${t('learningReminders.enable') || 'Turn on reminders'}</button>
        <button type="button" class="btn btn-primary ui-ripple ui-haptic-press" data-act="learning-reminders-save" hidden disabled>${t('learningReminders.save') || 'Save reminder settings'}</button>
        <button type="button" class="btn btn-ghost ui-ripple ui-haptic-press" data-act="learning-reminders-pause" hidden disabled>${t('learningReminders.pause') || 'Pause reminders'}</button>
        <button type="button" class="btn btn-primary ui-ripple ui-haptic-press" data-act="learning-reminders-resume" hidden disabled>${t('learningReminders.resume') || 'Resume reminders'}</button>
        <button type="button" class="btn btn-ghost ui-ripple ui-haptic-press" data-act="learning-reminders-stop" hidden disabled>${t('learningReminders.stop') || 'Stop reminder emails'}</button>
        <button type="button" class="btn btn-ghost btn-sm" data-act="learning-reminders-retry" hidden>${t('common.retry') || 'Retry'}</button>
      </div>
      <p class="field-error learning-reminders-error" data-slot="learning-reminders-error" role="alert" aria-live="assertive" hidden></p>
      <a class="learning-reminders-privacy-link" href="/privacy#email-communications">${t('learningReminders.privacyLink') || 'How HablaYa handles email and consent'}</a>
    </section>`;
}

function accessibilityCardHTML() {
  return `
    <section class="card glass settings-accessibility-card">
      <h2>${t('settings.accessibilityTitle') || 'Comfort and accessibility'}</h2>
      <p class="muted">${t('settings.accessibilityBody') || 'Choose how this device uses motion, celebration, touch feedback, and decorative sound.'}</p>
      <label class="settings-field" for="motion-preference">
        <span>${t('settings.motionTitle') || 'Motion'}</span>
        <select id="motion-preference" data-act="motion-preference">
          <option value="system">${t('settings.motionSystem') || 'Use device setting'}</option>
          <option value="reduced">${t('settings.motionReduced') || 'Reduce motion'}</option>
        </select>
      </label>
      <label class="toggle-row" for="celebrations-toggle">
        <span class="toggle-text"><strong>${t('settings.celebrationsTitle') || 'Celebrations'}</strong><small class="muted">${t('settings.celebrationsBody') || 'Show visual rewards after achievements.'}</small></span>
        <input type="checkbox" id="celebrations-toggle" data-act="toggle-celebrations">
      </label>
      <label class="toggle-row" for="haptics-toggle">
        <span class="toggle-text"><strong>${t('settings.hapticsTitle') || 'Haptics'}</strong><small class="muted">${t('settings.hapticsBody') || 'Use gentle touch feedback on supported devices.'}</small></span>
        <input type="checkbox" id="haptics-toggle" data-act="toggle-haptics">
      </label>
      <label class="toggle-row" for="sound-effects-toggle">
        <span class="toggle-text"><strong>${t('settings.soundEffectsTitle') || 'Decorative sound effects'}</strong><small class="muted">${t('settings.soundEffectsBody') || 'Tutor speech and listening exercises stay on.'}</small></span>
        <input type="checkbox" id="sound-effects-toggle" data-act="toggle-sound-effects">
      </label>
    </section>`;
}

function shellHTML(requestedSection = 'learning') {
  const activeSection = settingsSectionId(requestedSection);
  const groups = {
    learning: t('settings.groupLearning') || 'Learning',
    tutor: t('settings.groupTutor') || 'Tutor and voice',
    comfort: t('settings.groupComfort') || 'Appearance and comfort',
    account: t('settings.groupAccount') || 'Account and privacy',
  };
  return `
    <div class="settings-shell ui-page-shell tw:mx-auto tw:w-full tw:max-w-5xl tw:min-w-0" data-active-settings-section="${activeSection}" data-hydration-state="loading">
      <h1 data-i18n="settings.title">Settings</h1>
      <nav class="settings-section-nav" aria-label="${t('settings.sections') || 'Settings sections'}">
        ${Object.entries(groups).map(([id, label]) => `<button type="button" id="settings-section-tab-${id}" class="btn btn-ghost btn-sm ${id === activeSection ? 'is-active' : ''}" data-settings-jump="${id}" aria-controls="settings-section-${id}" aria-pressed="${id === activeSection}">${label}</button>`).join('')}
      </nav>
      <div class="settings-hydration-status" data-slot="settings-hydration-status" data-state="loading" role="status" aria-live="polite">
        <span class="settings-hydration-indicator skel" aria-hidden="true"></span>
        <span data-slot="settings-hydration-copy">${t('common.loading') || 'Loading your saved settings...'}</span>
        <button type="button" class="btn btn-ghost btn-sm" data-act="retry-settings-hydration" hidden>${t('common.retry') || 'Retry'}</button>
      </div>

      <div id="settings-section-learning" class="settings-group" data-settings-section="learning" role="region" aria-labelledby="settings-section-tab-learning" ${activeSection === 'learning' ? '' : 'hidden'}>
        <p class="settings-group-title">${groups.learning}</p>
        ${prefsCardHTML()}
        <section class="card glass" data-slot="placement-card">
          <h2 data-i18n="settings.cefrTitle">Your level</h2>
          <div class="placement-retake-row">
            <div>
              <strong data-slot="cefr-current">—</strong>
              <p class="placement-retake-blurb" data-i18n="placement.retakeBlurb">Update your level — we'll adapt your plan and tutor.</p>
            </div>
            <button type="button" class="btn btn-primary ui-ripple ui-haptic-press" data-act="retake-placement" data-i18n="placement.retakeCta">Re-take placement test</button>
          </div>
        </section>
        <section class="card glass" data-slot="goals-refresh-card" hidden>
          <h2 data-i18n="onboarding.refreshGoalsBody">Refresh your goals</h2>
          <div class="placement-retake-row">
            <div><p class="placement-retake-blurb" data-slot="goals-refresh-blurb"></p></div>
            <div class="placement-retake-actions">
              <button type="button" class="btn btn-ghost ui-ripple ui-haptic-press" data-act="dismiss-goals-refresh" data-i18n="common.notNow">Not now</button>
              <button type="button" class="btn btn-primary ui-ripple ui-haptic-press" data-act="open-goals-refresh" data-slot="goals-refresh-cta">Refresh goals</button>
            </div>
          </div>
        </section>
        ${partnerPromosHTML()}
      </div>

      <div id="settings-section-tutor" class="settings-group" data-settings-section="tutor" role="region" aria-labelledby="settings-section-tab-tutor" ${activeSection === 'tutor' ? '' : 'hidden'}>
        <p class="settings-group-title">${groups.tutor}</p>
        ${personaCardHTML()}
        ${voiceLabCardHTML()}
      </div>

      <div id="settings-section-comfort" class="settings-group" data-settings-section="comfort" role="region" aria-labelledby="settings-section-tab-comfort" ${activeSection === 'comfort' ? '' : 'hidden'}>
        <p class="settings-group-title">${groups.comfort}</p>
        <section class="card glass">
          <h2 data-i18n="settings.language">Interface language</h2>
          <div class="lang-row" data-slot="lang"></div>
        </section>
        <section class="card glass">
          <h2 data-i18n="settings.theme">Theme</h2>
          <div class="theme-row">
            <button type="button" data-theme-preference="system" aria-pressed="false" class="btn btn-ghost ui-ripple ui-haptic-press"><i class="fa-solid fa-desktop" aria-hidden="true"></i> <span data-i18n="settings.themeSystem">System</span></button>
            <button type="button" data-theme-preference="light" aria-pressed="false" class="btn btn-ghost ui-ripple ui-haptic-press"><i class="fa-solid fa-sun" aria-hidden="true"></i> <span data-i18n="settings.themeLight">Light</span></button>
            <button type="button" data-theme-preference="dark" aria-pressed="false" class="btn btn-ghost ui-ripple ui-haptic-press"><i class="fa-solid fa-moon" aria-hidden="true"></i> <span data-i18n="settings.themeDark">Dark</span></button>
          </div>
          <label class="toggle-row" for="oled-toggle" data-slot="oled-row">
            <span class="toggle-text">
              <strong data-i18n="settings.oledTitle">AMOLED true black</strong>
              <small class="muted" data-i18n="settings.oledBody">Use pure #000 backgrounds. Saves battery on OLED phones.</small>
            </span>
            <input type="checkbox" id="oled-toggle" data-act="toggle-oled">
          </label>
        </section>
        ${accessibilityCardHTML()}
      </div>

      <div id="settings-section-account" class="settings-group" data-settings-section="account" role="region" aria-labelledby="settings-section-tab-account" ${activeSection === 'account' ? '' : 'hidden'}>
        <p class="settings-group-title">${groups.account}</p>
        ${profileCardHTML()}
        ${supportCardHTML()}
        <section class="card glass">
          <h2 data-i18n="settings.account">Account</h2>
          <div class="link-google-row" data-slot="link-google"></div>
          <a class="settings-contact-row" href="mailto:support@hablaya.cloud">
            <i class="fa-solid fa-life-ring" aria-hidden="true"></i>
            <span>
              <strong data-i18n="settings.contactSupportTitle">${t('settings.contactSupportTitle') || 'Need help? Contact support'}</strong>
              <small data-i18n="settings.contactSupportBody">${t('settings.contactSupportBody') || 'Email support@hablaya.cloud and we will help you.'}</small>
            </span>
          </a>
          <div class="row">
            <button type="button" class="btn btn-danger ui-ripple ui-haptic-press" data-act="signout" data-i18n="settings.signOut">Sign out</button>
          </div>
        </section>
        ${emailVerificationCardHTML()}
        ${learningRemindersCardHTML()}
        ${newsletterCardHTML()}
        <section class="card glass" data-slot="privacy-card">
          <h2 data-i18n="settings.privacyTitle">Privacy</h2>
          <p class="muted" data-i18n="settings.privacyBody">Download a copy of your data, or permanently delete your account.</p>
          <div class="row" style="margin-top: var(--s-3);">
            <button type="button" class="btn btn-ghost ui-ripple ui-haptic-press" data-act="data-export" data-i18n="settings.exportData">Export my data</button>
            <button type="button" class="btn btn-danger ui-ripple ui-haptic-press" data-act="delete-account" data-i18n="settings.deleteAccount">Delete my account</button>
          </div>
          <p class="muted settings-export-status" data-slot="export-status" role="status" aria-live="polite" hidden></p>
        </section>
      </div>
    </div>`;
}

const _voiceLab = {
  status: null,
  recorder: null,
  stream: null,
  chunks: [],
  blob: null,
  recording: false,
};

function voiceLabConsent(root) {
  const self = root.querySelector('[data-voice-lab-consent="self"]')?.checked === true;
  const privatePractice = root.querySelector('[data-voice-lab-consent="private"]')?.checked === true;
  return {
    ready: self && privatePractice,
    payload: {
      consentSelfVoice: self,
      consentPrivatePractice: privatePractice,
      consentDeleteable: privatePractice,
      noThirdPartyVoice: self,
    },
  };
}

function updateVoiceLabButtons(root) {
  const status = _voiceLab.status || {};
  const enabled = status.enabled === true;
  const hasClone = status.hasClone === true;
  const consent = voiceLabConsent(root);
  const recordBtn = root.querySelector('[data-act="voice-lab-record"]');
  const createBtn = root.querySelector('[data-act="voice-lab-create"]');
  const deleteBtn = root.querySelector('[data-act="voice-lab-delete"]');
  if (recordBtn) {
    recordBtn.disabled = !enabled || hasClone;
    const label = recordBtn.querySelector('span');
    if (label) label.textContent = _voiceLab.recording
      ? (t('settings.voiceLabStop') || 'Stop recording')
      : (t('settings.voiceLabRecord') || 'Record sample');
  }
  if (createBtn) createBtn.disabled = !enabled || hasClone || !_voiceLab.blob || !consent.ready || _voiceLab.recording;
  if (deleteBtn) deleteBtn.hidden = !hasClone;
}

function renderVoiceLabStatus(root, status = _voiceLab.status || {}) {
  _voiceLab.status = status || {};
  const slot = root.querySelector('[data-slot="voice-lab-status"]');
  if (!slot) return;
  const enabled = _voiceLab.status.enabled === true;
  const hasClone = _voiceLab.status.hasClone === true;
  const label = !enabled
    ? (t('settings.voiceLabDisabled') || 'Voice cloning is off for this account.')
    : hasClone
      ? (t('settings.voiceLabReady') || 'Private practice voice is ready.')
      : (t('settings.voiceLabReadyToRecord') || 'Record a clear 30-60 second sample to start.');
  slot.innerHTML = `
    <span class="voice-lab-pill ${enabled ? 'is-enabled' : 'is-disabled'}">
      <i class="fa-solid ${enabled ? 'fa-shield-halved' : 'fa-lock'}" aria-hidden="true"></i>
      <span>${label}</span>
    </span>`;
  updateVoiceLabButtons(root);
}

async function loadVoiceLab(root) {
  try {
    const status = await api('/api/voice/clone', { method: 'GET' });
    renderVoiceLabStatus(root, status);
  } catch {
    renderVoiceLabStatus(root, { enabled: false, hasClone: false });
  }
}

async function blobToBase64(blob) {
  const reader = new FileReader();
  return await new Promise((resolve, reject) => {
    reader.onloadend = () => resolve(String(reader.result || '').split(',')[1] || '');
    reader.onerror = reject;
    reader.readAsDataURL(blob);
  });
}

async function toggleVoiceLabRecording(root) {
  if (_voiceLab.recording) {
    const blob = await new Promise((resolve) => {
      _voiceLab.recorder.onstop = () => resolve(new Blob(_voiceLab.chunks || [], { type: _voiceLab.recorder?.mimeType || 'audio/webm' }));
      try { _voiceLab.recorder.stop(); } catch { resolve(null); }
    });
    _voiceLab.recording = false;
    _voiceLab.stream?.getTracks?.().forEach((track) => track.stop());
    _voiceLab.stream = null;
    if (blob?.size) {
      _voiceLab.blob = blob;
      const sample = root.querySelector('[data-slot="voice-lab-sample"]');
      if (sample) sample.textContent = t('settings.voiceLabSampleReady') || 'Sample ready. Check the consent boxes, then create your private voice.';
    }
    updateVoiceLabButtons(root);
    return;
  }
  try {
    _voiceLab.stream = await navigator.mediaDevices.getUserMedia({
      audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
    });
    _voiceLab.chunks = [];
    const recorderOptions = MediaRecorder.isTypeSupported?.('audio/webm') ? { mimeType: 'audio/webm' } : {};
    _voiceLab.recorder = new MediaRecorder(_voiceLab.stream, recorderOptions);
    _voiceLab.recorder.ondataavailable = (event) => {
      if (event.data?.size) _voiceLab.chunks.push(event.data);
    };
    _voiceLab.recorder.start();
    _voiceLab.recording = true;
    const sample = root.querySelector('[data-slot="voice-lab-sample"]');
    if (sample) sample.textContent = t('settings.voiceLabRecording') || 'Recording... read a few natural sentences.';
    updateVoiceLabButtons(root);
  } catch {
    showToast(t('mirror.micDenied') || 'Microphone access is required.', 'error');
  }
}

async function createVoiceLabClone(root) {
  if (!_voiceLab.blob) {
    showToast(t('settings.voiceLabNeedSample') || 'Record a sample first.', 'warning');
    return;
  }
  const consent = voiceLabConsent(root);
  if (!consent.ready) {
    showToast(t('settings.voiceLabNeedConsent') || 'Confirm the consent checkboxes first.', 'warning');
    return;
  }
  const createBtn = root.querySelector('[data-act="voice-lab-create"]');
  if (createBtn) { createBtn.disabled = true; createBtn.setAttribute('aria-busy', 'true'); }
  try {
    const audioBase64 = await blobToBase64(_voiceLab.blob);
    const status = await api('/api/voice/clone', {
      method: 'POST',
      timeoutMs: 70000,
      body: {
        audioBase64,
        mime: _voiceLab.blob.type || 'audio/webm',
        removeBackgroundNoise: true,
        ...consent.payload,
      },
    });
    _voiceLab.blob = null;
    renderVoiceLabStatus(root, status);
    showToast(t('settings.voiceLabCreated') || 'Private practice voice created.', 'success');
  } catch (e) {
    const code = e?.body?.error || e?.message || 'error';
    showToast(`${t('settings.voiceLabCreateFailed') || 'Could not create private voice.'} (${code})`, 'error');
  } finally {
    if (createBtn) { createBtn.removeAttribute('aria-busy'); }
    updateVoiceLabButtons(root);
  }
}

async function deleteVoiceLabClone(root) {
  const btn = root.querySelector('[data-act="voice-lab-delete"]');
  if (btn) { btn.disabled = true; btn.setAttribute('aria-busy', 'true'); }
  try {
    const status = await api('/api/voice/clone', { method: 'DELETE', timeoutMs: 70000 });
    renderVoiceLabStatus(root, status);
    showToast(t('settings.voiceLabDeleted') || 'Private practice voice deleted.', 'success');
  } catch (e) {
    const code = e?.body?.error || e?.message || 'error';
    showToast(`${t('settings.voiceLabDeleteFailed') || 'Could not delete private voice.'} (${code})`, 'error');
  } finally {
    if (btn) { btn.disabled = false; btn.removeAttribute('aria-busy'); }
    updateVoiceLabButtons(root);
  }
}

function renderLinkGoogleRow(host) {
  if (!host) return;
  const providers = linkedProviders();
  const hasGoogle = providers.includes('google.com');
  if (hasGoogle) {
    host.innerHTML = `
      <div class="link-google-linked">
        ${googleIcon()}
        <span data-i18n="settings.linkGoogleAlready">${t('settings.linkGoogleAlready') || 'Google account is linked.'}</span>
      </div>`;
    return;
  }
  host.innerHTML = `
    <div class="link-google-cta ui-tilt">
      <div class="link-google-text">
        <h3 data-i18n="settings.linkGoogleTitle">${t('settings.linkGoogleTitle') || 'Link Google account'}</h3>
        <p class="muted" data-i18n="settings.linkGoogleBody">${t('settings.linkGoogleBody') || 'Sign in faster next time with Google.'}</p>
      </div>
      <button type="button" class="btn btn-google ui-ripple ui-haptic-press" data-act="link-google">
        ${googleIcon()}
        <span data-i18n="settings.linkGoogleCta">${t('settings.linkGoogleCta') || 'Link Google'}</span>
      </button>
    </div>`;
}

async function handleLinkGoogle(host) {
  const btn = host?.querySelector('[data-act="link-google"]');
  if (btn) { btn.disabled = true; btn.setAttribute('aria-busy', 'true'); }
  try {
    await linkGoogle();
    // Sync the new provider claims to the server. Retry on transient
    // failure; surface a soft toast if it stays broken — the link itself
    // succeeded so we don't unwind.
    const result = await postSignin(getIdTokenForceRefresh, {});
    if (!result.ok) {
      console.warn('[settings] post-signin after link failed', result.error);
      showToast(
        t('settings.linkGoogleSyncFailed') || 'Linked, but profile sync failed. Try again later.',
        'error',
        { duration: 5000 },
      );
    }
    renderLinkGoogleRow(host);
    showToast(t('settings.linkGoogleSuccess') || 'Google linked.', 'success');
  } catch (err) {
    console.error('[link-google]', err);
    if (isUserCancellation(err)) return;
    if (err?.code === 'auth/credential-already-in-use' ||
        err?.code === 'auth/email-already-in-use') {
      showToast(
        t('settings.linkGoogleAlreadyInUse') || 'That Google account is already used by a different HablaYa account.',
        'error',
        { duration: 6000 },
      );
    } else {
      showToast(
        firebaseErrorMessage(err, t) || t('settings.linkGoogleError') || 'Could not link Google.',
        'error',
      );
    }
  } finally {
    if (btn) { btn.disabled = false; btn.removeAttribute('aria-busy'); }
  }
}

// Sign-out is delegated to the shared signOutFlow module so the avatar menu
// (boot.js) and this Settings tab share one well-traced implementation. Kept
// as a re-export so any external callers continue to work.
export const confirmSignOut = signOutFlow;

async function loadCurrentCefr(root) {
  // Best-effort fetch of the user's current cefrLevel from /api/me, so the
  // settings card shows the right starting point. Falls back silently.
  try {
    const me = await api('/api/me', { method: 'GET' });
    const lvl = me?.cefrLevel || me?.profile?.cefrLevel || null;
    const slot = root.querySelector('[data-slot="cefr-current"]');
    if (slot) slot.textContent = lvl ? friendlyCefrLevelLabel(lvl) : (t('placement.notSet') || '—');
  } catch {
    // ignore — the card still shows the dash placeholder
  }
}

function renderSupportCard(root, supporter = { active: false }) {
  const offer = root.querySelector('[data-slot="language-unlock-offer"]');
  if (offer) offer.hidden = !!supporter?.active;
  const card = root.querySelector('[data-slot="support-card"]');
  if (!card) return;
  const active = !!supporter?.active;
  const body = card.querySelector('[data-slot="support-card-body"]');
  const status = card.querySelector('[data-slot="support-card-status"]');
  const donate = card.querySelector('[data-act="support-donate"]');
  const claim = card.querySelector('[data-act="support-claim"]');
  card.classList.toggle('is-supporter', active);
  if (body) {
    body.textContent = active
      ? (t('support.settingsActiveBody') || 'Thank you for helping keep HablaYa free. Donation prompts stay off for this account.')
      : (t('support.settingsBodyStripe') || 'Donate US$1+ (USD) with Stripe, or claim a donation to help keep HablaYa free for every learner.');
  }
  if (status) {
    status.innerHTML = active
      ? `<span class="supporter-status-pill"><i class="fa-solid fa-lock-open" aria-hidden="true"></i>${t('support.active') || 'Supporter active'}</span>`
      : `<span class="supporter-status-muted">${t('support.notActive') || 'No supporter donation matched yet.'}</span>`;
  }
  if (donate) donate.hidden = active;
  if (claim) claim.hidden = active;
}

function renderEmailVerification(root, { verified = false, busy = false, message = '' } = {}) {
  const card = root.querySelector('[data-slot="account-email-card"]');
  if (!card) return;
  const status = card.querySelector('[data-slot="account-email-state"]');
  const liveStatus = card.querySelector('[data-slot="account-email-live-status"]');
  const request = card.querySelector('[data-act="request-email-verification"]');
  card.dataset.verificationState = verified ? 'verified' : 'unverified';
  card.setAttribute('aria-busy', String(busy));
  if (status) status.textContent = verified
    ? (t('emailVerification.verified') || 'Verified')
    : (t('emailVerification.unverified') || 'Verification required');
  if (request) {
    request.hidden = verified;
    request.disabled = verified || busy;
  }
  if (liveStatus) liveStatus.textContent = message;
}

async function refreshEmailVerification(root) {
  const user = currentUser();
  if (!user) return false;
  try { await user.reload?.(); } catch {}
  const verified = currentUser()?.emailVerified === true;
  renderEmailVerification(root, { verified });
  return verified;
}

async function requestEmailVerification(root) {
  const verified = currentUser()?.emailVerified === true;
  renderEmailVerification(root, { verified, busy: true });
  try {
    const result = await api('/api/auth/request-email-verification', {
      method: 'POST',
      body: {},
      silent: true,
    });
    if (result?.status === 'already_verified' || result?.status === 'not_required') {
      await refreshEmailVerification(root);
      renderEmailVerification(root, {
        verified: currentUser()?.emailVerified === true || result?.status === 'already_verified',
        message: t('emailVerification.alreadyVerified') || 'Your account email is already verified.',
      });
      await loadNewsletterPreference(root);
      return;
    }
    renderEmailVerification(root, {
      verified: false,
      message: result?.status === 'cooldown'
        ? (t('emailVerification.cooldown') || 'A recent request is already processing. Check your inbox or try again later.')
        : (t('emailVerification.sent') || 'If verification is needed, check your inbox for the secure link.'),
    });
  } catch (error) {
    const limited = error?.status === 429 || String(error?.body?.error || '').includes('rate_limit');
    renderEmailVerification(root, {
      verified: currentUser()?.emailVerified === true,
      message: limited
        ? (t('emailVerification.cooldown') || 'A recent request is already processing. Check your inbox or try again later.')
        : (t('emailVerification.failed') || 'Could not request verification. Try again later.'),
    });
  }
}

function normalizeNewsletterState(payload = {}) {
  const raw = String(
    payload?.newsletter?.status
    || payload?.subscription?.status
    || payload?.status
    || payload?.state
    || '',
  ).trim().toLowerCase();
  const aliases = {
    none: 'not_subscribed',
    inactive: 'not_subscribed',
    pending_confirmation: 'pending',
    confirmed: 'subscribed',
    active: 'subscribed',
    withdrawn: 'unsubscribed',
  };
  const state = aliases[raw] || raw;
  return NEWSLETTER_STATES.has(state) ? state : 'not_subscribed';
}

function newsletterEmailVerified(payload = {}) {
  const value = payload?.emailVerified
    ?? payload?.account?.emailVerified
    ?? payload?.newsletter?.emailVerified
    ?? currentUser()?.emailVerified;
  return value === true ? true : value === false ? false : null;
}

function newsletterStateText(state) {
  const labels = {
    not_subscribed: t('newsletter.stateNotSubscribed') || 'Not subscribed',
    pending: t('newsletter.statePending') || 'Confirmation pending — check your inbox',
    subscribed: t('newsletter.stateSubscribed') || 'Subscribed',
    unsubscribed: t('newsletter.stateUnsubscribed') || 'Unsubscribed',
    unavailable: t('newsletter.stateUnavailable') || 'Preference unavailable — try again',
  };
  return labels[state] || labels.not_subscribed;
}

function renderNewsletterCard(root, payload = {}) {
  const card = root.querySelector('[data-slot="newsletter-card"]');
  if (!card) return;
  const locale = String(getLang() || 'en').trim().toLowerCase().split('-')[0];
  const localeAvailable = NEWSLETTER_LAUNCH_LOCALES.has(locale);
  const serviceUnavailable = payload?.unavailable === true || payload?.available === false;
  const unavailable = serviceUnavailable || !localeAvailable;
  const persistedState = normalizeNewsletterState(payload);
  // Provider/config outages must never hide or disable withdrawal. Preserve
  // an existing pending/subscribed state and use "unavailable" only for a
  // learner who is not currently enrolled.
  const state = unavailable && !['pending', 'subscribed'].includes(persistedState)
    ? 'unavailable'
    : persistedState;
  const emailVerified = newsletterEmailVerified(payload);
  const active = state === 'pending' || state === 'subscribed';
  const withdrawalAvailable = active || payload?.withdrawalAvailable === true;
  const canRequest = !unavailable && !active && emailVerified !== false;
  const checkbox = card.querySelector('[data-act="newsletter-opt-in"]');
  const request = card.querySelector('[data-act="newsletter-subscribe"]');
  const withdraw = card.querySelector('[data-act="newsletter-unsubscribe"]');
  const retry = card.querySelector('[data-act="newsletter-retry"]');
  const stateSlot = card.querySelector('[data-slot="newsletter-state"]');
  const verificationNote = card.querySelector('[data-slot="newsletter-verification-note"]');

  card.dataset.newsletterState = state;
  card.dataset.emailVerified = emailVerified === null ? 'unknown' : String(emailVerified);
  card.dataset.localeAvailable = String(localeAvailable);
  card.setAttribute('aria-busy', 'false');
  if (stateSlot) stateSlot.textContent = newsletterStateText(state);
  if (checkbox) {
    checkbox.checked = state === 'subscribed';
    checkbox.disabled = !canRequest;
  }
  if (request) {
    request.hidden = active;
    request.disabled = !canRequest || checkbox?.checked !== true;
  }
  if (withdraw) {
    withdraw.hidden = !withdrawalAvailable;
    withdraw.disabled = !withdrawalAvailable;
  }
  if (retry) {
    retry.hidden = !serviceUnavailable || !localeAvailable;
    retry.disabled = !serviceUnavailable || !localeAvailable;
  }
  if (verificationNote) verificationNote.hidden = emailVerified !== false;
}

function setNewsletterBusy(root, busy) {
  const card = root.querySelector('[data-slot="newsletter-card"]');
  if (!card) return;
  card.setAttribute('aria-busy', String(busy));
  card.querySelectorAll('[data-act^="newsletter-"]').forEach((control) => {
    if (control instanceof HTMLInputElement || control instanceof HTMLButtonElement) control.disabled = busy;
  });
}

function newsletterSnapshot(root) {
  const card = root.querySelector('[data-slot="newsletter-card"]');
  const state = card?.dataset?.newsletterState;
  const verified = card?.dataset?.emailVerified;
  return {
    status: NEWSLETTER_STATES.has(state) ? state : 'not_subscribed',
    known: NEWSLETTER_STATES.has(state),
    emailVerified: verified === 'true' ? true : verified === 'false' ? false : undefined,
  };
}

async function loadNewsletterPreference(root) {
  setNewsletterBusy(root, true);
  try {
    const preference = await api('/api/newsletter', {
      method: 'GET',
      silent: true,
      signal: _mountAbort?.signal,
    });
    if (!_mountAbort?.signal.aborted) renderNewsletterCard(root, preference || {});
  } catch (error) {
    if (_mountAbort?.signal.aborted || error?.name === 'AbortError') return;
    // Never make withdrawal depend on a successful preference read. Preserve
    // a known active state; on first-load failure expose a safe stop action
    // because the server-side unsubscribe endpoint is idempotent.
    renderNewsletterCard(root, {
      ...newsletterSnapshot(root),
      unavailable: true,
      withdrawalAvailable: true,
    });
  }
}

async function requestNewsletter(root) {
  const checkbox = root.querySelector('[data-act="newsletter-opt-in"]');
  if (checkbox?.checked !== true) {
    showToast(t('newsletter.consentRequired') || 'Check the newsletter consent box first.', 'warning');
    return;
  }
  const previous = newsletterSnapshot(root);
  setNewsletterBusy(root, true);
  try {
    const preference = await api('/api/newsletter', {
      method: 'POST',
      body: {
        action: 'subscribe',
        consentVersion: NEWSLETTER_CONSENT_VERSION,
        locale: getLang() || 'en',
      },
    });
    renderNewsletterCard(root, preference || { status: 'pending' });
    showToast(t('newsletter.requestedToast') || 'Check your inbox and confirm your newsletter subscription.', 'success');
  } catch (error) {
    const code = error?.body?.error || error?.code || '';
    if (code === 'verified_email_required' || code === 'email_verification_required') {
      renderNewsletterCard(root, { ...previous, emailVerified: false });
    } else {
      renderNewsletterCard(root, previous);
    }
    showToast(t('newsletter.requestFailed') || 'Could not request the newsletter. Try again.', 'error');
  }
}

async function withdrawNewsletter(root) {
  const previous = newsletterSnapshot(root);
  setNewsletterBusy(root, true);
  try {
    const preference = await api('/api/newsletter', {
      method: 'POST',
      body: { action: 'unsubscribe' },
    });
    renderNewsletterCard(root, preference || { status: 'unsubscribed' });
    showToast(t('newsletter.withdrawnToast') || 'Newsletter emails stopped.', 'success');
  } catch {
    renderNewsletterCard(root, previous);
    showToast(t('newsletter.withdrawFailed') || 'Could not update the newsletter preference. Try again.', 'error');
  }
}

function learningReminderStateText(status = {}) {
  if (status.neverAsk && status.state === 'not_started') {
    return t('learningReminders.statusNeverAsk') || "Suggestions off — you won't be asked again";
  }
  const labels = {
    not_started: t('learningReminders.statusOff') || 'Reminders off',
    active: t('learningReminders.statusActive') || 'Reminders active',
    paused: t('learningReminders.statusPaused') || 'Reminders paused',
    paused_auto: t('learningReminders.statusPausedAuto') || 'Reminders paused for safety',
    stopped: t('learningReminders.statusStopped') || 'Reminder consent withdrawn',
    completed: t('learningReminders.statusCompleted') || 'Reminder plan completed',
    unsubscribed: t('learningReminders.statusStopped') || 'Reminder consent withdrawn',
    suppressed: t('learningReminders.statusUnavailable') || 'Reminders unavailable for this email',
    unavailable: t('learningReminders.statusUnavailable') || 'Reminder service unavailable',
  };
  return labels[status.state] || labels.unavailable;
}

function learningReminderErrorText(error, fallbackKey = 'learningReminders.errorAction') {
  if (error?.code === 'offline' || (typeof navigator !== 'undefined' && navigator.onLine === false)) {
    return t('learningReminders.errorOffline') || 'You are offline. Reminder settings were not changed.';
  }
  return t(fallbackKey) || (fallbackKey.endsWith('Load')
    ? 'Could not load reminder settings. Try again.'
    : 'We could not update reminders. Nothing was changed; try again.');
}

function formatReminderDate(value) {
  if (!value) return '';
  try {
    return new Intl.DateTimeFormat(getLang() || undefined, {
      dateStyle: 'medium',
      timeStyle: 'short',
    }).format(new Date(value));
  } catch {
    return '';
  }
}

function setLearningRemindersError(root, message = '') {
  const slot = root.querySelector('[data-slot="learning-reminders-error"]');
  if (!slot) return;
  slot.textContent = message;
  slot.hidden = !message;
}

function setLearningRemindersBusy(root, busy) {
  const card = root.querySelector('[data-slot="learning-reminders-card"]');
  if (!card) return;
  card.setAttribute('aria-busy', String(busy));
  if (busy) {
    card.querySelectorAll('input, button').forEach((control) => { control.disabled = true; });
  } else if (_learningReminderStatus) {
    renderLearningRemindersCard(root, _learningReminderStatus);
  }
}

function learningReminderFormValues(root) {
  const frequency = root.querySelector('input[name="learning-reminder-frequency"]:checked')?.value || 'smart';
  const rawTime = String(root.querySelector('[data-act="learning-reminder-time"]')?.value || '18:00');
  const preferredHour = Math.max(
    LEARNING_REMINDER_MIN_HOUR,
    Math.min(LEARNING_REMINDER_MAX_HOUR, Number(rawTime.split(':')[0]) || 18),
  );
  return {
    frequency,
    preferredHour,
    preferredWeekday: _learningReminderStatus?.preferredWeekday ?? 1,
    timezone: resolvedTimezone(),
  };
}

function renderLearningRemindersCard(root, payload = {}, { errorMessage = '' } = {}) {
  const card = root.querySelector('[data-slot="learning-reminders-card"]');
  if (!card) return;
  const status = normalizeLearningReminderStatus(payload);
  _learningReminderStatus = status;
  const flags = learningReminderFeatureFlags();
  const serviceAvailable = flags.enabled && status.enabled;
  const state = status.state;
  const active = state === 'active';
  const paused = state === 'paused';
  const pausedAuto = state === 'paused_auto';
  const enrolled = active || paused || pausedAuto;
  const running = active || paused;
  const blocked = ['suppressed', 'unsubscribed', 'unavailable'].includes(state);
  const restartable = !blocked && (['not_started', 'paused_auto', 'stopped', 'completed'].includes(state) || status.neverAsk);
  const canConfigure = serviceAvailable && !blocked && !paused;
  const canResume = serviceAvailable && !blocked && paused;
  const stateSlot = card.querySelector('[data-slot="learning-reminders-state"]');
  const nextSlot = card.querySelector('[data-slot="learning-reminders-next"]');
  const consent = card.querySelector('[data-slot="learning-reminders-consent"]');
  const consentInput = card.querySelector('[data-act="learning-reminders-opt-in"]');
  const start = card.querySelector('[data-act="learning-reminders-start"]');
  const save = card.querySelector('[data-act="learning-reminders-save"]');
  const pause = card.querySelector('[data-act="learning-reminders-pause"]');
  const resume = card.querySelector('[data-act="learning-reminders-resume"]');
  const stop = card.querySelector('[data-act="learning-reminders-stop"]');
  const retry = card.querySelector('[data-act="learning-reminders-retry"]');
  const time = card.querySelector('[data-act="learning-reminder-time"]');

  card.dataset.reminderState = state;
  card.dataset.neverAsk = String(status.neverAsk);
  card.setAttribute('aria-busy', 'false');
  if (stateSlot) stateSlot.textContent = (errorMessage || (!serviceAvailable && !enrolled))
    ? (t('learningReminders.statusUnavailable') || 'Reminder service unavailable')
    : learningReminderStateText(status);

  card.querySelectorAll('input[name="learning-reminder-frequency"]').forEach((input) => {
    input.checked = input.value === status.frequency;
    input.disabled = !canConfigure;
  });
  if (time) {
    time.value = `${String(status.preferredHour).padStart(2, '0')}:00`;
    time.disabled = !canConfigure;
  }
  if (consent) consent.hidden = running || !restartable;
  if (consentInput) {
    consentInput.checked = false;
    consentInput.disabled = !serviceAvailable || !restartable;
  }
  if (start) {
    start.hidden = !restartable || running;
    start.disabled = !serviceAvailable || consentInput?.checked !== true;
    start.textContent = state === 'not_started' && !status.neverAsk
      ? (t('learningReminders.enable') || 'Turn on reminders')
      : (t('learningReminders.reenable') || 'Re-enable reminders');
  }
  if (save) {
    save.hidden = !active;
    save.disabled = !canConfigure || !active;
  }
  if (pause) {
    pause.hidden = !active;
    pause.disabled = !canConfigure || !active;
  }
  if (resume) {
    resume.hidden = !paused;
    resume.disabled = !canResume;
  }
  if (stop) {
    stop.hidden = !enrolled;
    // Consent withdrawal must remain available when prompting/configuration is
    // disabled. The authenticated stop endpoint is the source of truth.
    stop.disabled = false;
  }
  if (retry) {
    retry.hidden = !errorMessage;
    retry.disabled = false;
  }
  if (nextSlot) {
    const formatted = formatReminderDate(status.nextSendAt);
    nextSlot.textContent = formatted
      ? (t('learningReminders.nextSend', { date: formatted }) || `Next reminder: ${formatted}`)
      : (pausedAuto && status.pauseReason
        ? (t('learningReminders.pausedAutoBody') || 'Delivery is paused until it is safe to continue.')
        : '');
  }
  setLearningRemindersError(root, errorMessage);
}

async function loadLearningReminders(root) {
  setLearningRemindersBusy(root, true);
  try {
    const status = await requestLearningReminderStatus({ signal: _mountAbort?.signal });
    if (_mountAbort?.signal.aborted) return;
    renderLearningRemindersCard(root, status);
  } catch (error) {
    if (_mountAbort?.signal.aborted || error?.name === 'AbortError') return;
    const fallback = _learningReminderStatus || normalizeLearningReminderStatus({ state: 'unavailable' });
    renderLearningRemindersCard(root, fallback, {
      errorMessage: learningReminderErrorText(error, 'learningReminders.errorLoad'),
    });
  }
}

async function mutateLearningReminders(root, operation) {
  const previous = _learningReminderStatus || normalizeLearningReminderStatus({ state: 'unavailable' });
  const consent = root.querySelector('[data-act="learning-reminders-opt-in"]');
  setLearningRemindersError(root);
  if (operation === 'start' && consent?.checked !== true) {
    setLearningRemindersError(root, t('learningReminders.consentRequired') || 'Check the reminder consent box first.');
    consent?.focus?.();
    return;
  }
  if (operation === 'start' && (!learningReminderFeatureFlags().enabled || _learningReminderStatus?.enabled !== true)) {
    setLearningRemindersError(root, t('learningReminders.statusUnavailable') || 'Reminder service unavailable');
    return;
  }

  setLearningRemindersBusy(root, true);
  try {
    const values = learningReminderFormValues(root);
    let result;
    let confirmed = false;
    if (operation === 'start') {
      result = await startLearningReminders(values);
      confirmed = learningReminderActionConfirmed('start', result);
    } else if (operation === 'save') {
      result = await updateLearningReminders(values);
      confirmed = learningReminderActionConfirmed('update', result)
        && normalizeLearningReminderStatus(result).state === 'active';
    } else if (operation === 'pause') {
      result = await updateLearningReminders({ paused: true });
      confirmed = learningReminderActionConfirmed('update', result)
        && normalizeLearningReminderStatus(result).state === 'paused';
    } else if (operation === 'resume') {
      result = await updateLearningReminders({ paused: false });
      confirmed = learningReminderActionConfirmed('update', result)
        && normalizeLearningReminderStatus(result).state === 'active';
    } else if (operation === 'stop') {
      result = await stopLearningReminders();
      confirmed = learningReminderActionConfirmed('stop', result);
    }
    if (!confirmed) throw new Error(`learning_reminder_${operation}_not_confirmed`);
    const status = normalizeLearningReminderStatus(result);
    trackEvent(operation === 'start'
      ? 'learning_reminder_program_started'
      : 'learning_reminder_settings_action', {
      surface: 'settings',
      action: operation,
      frequency: status.frequency,
      result: status.state,
    });
    renderLearningRemindersCard(root, status);
    const toastKey = operation === 'start' ? 'learningReminders.started'
      : operation === 'save' ? 'learningReminders.saved'
        : operation === 'pause' ? 'learningReminders.pausedToast'
          : operation === 'resume' ? 'learningReminders.resumedToast'
            : 'learningReminders.stoppedToast';
    const fallback = operation === 'start' ? 'Smart Learning Reminders are on.'
      : operation === 'save' ? 'Reminder settings saved.'
        : operation === 'pause' ? 'Reminder emails paused.'
          : operation === 'resume' ? 'Reminder emails resumed.'
            : 'Reminder emails stopped.';
    showToast(t(toastKey) || fallback, 'success');
  } catch (error) {
    trackEvent('learning_reminder_settings_action', {
      surface: 'settings',
      action: operation,
      result: 'failed',
    });
    renderLearningRemindersCard(root, previous, {
      errorMessage: learningReminderErrorText(error),
    });
  }
}

// Hydrate the Profile + Learning prefs cards from /api/me. One call covers
// both since /api/me returns the full profile shape.
const PROFILE_HYDRATION_CARD_SLOTS = ['profile-card', 'prefs-card', 'persona-card'];

function setProfileHydrationState(root, state) {
  const shell = root.querySelector('.settings-shell');
  if (!shell) return;
  const ready = state === 'ready';
  shell.dataset.hydrationState = state;

  PROFILE_HYDRATION_CARD_SLOTS.forEach((slot) => {
    const card = root.querySelector(`[data-slot="${slot}"]`);
    if (!card) return;
    card.dataset.hydrationState = state;
    card.setAttribute('aria-busy', String(state === 'loading'));
    card.querySelectorAll('input, select, button').forEach((control) => {
      control.disabled = !ready;
    });
  });

  const status = root.querySelector('[data-slot="settings-hydration-status"]');
  if (!status) return;
  const copy = status.querySelector('[data-slot="settings-hydration-copy"]');
  const indicator = status.querySelector('.settings-hydration-indicator');
  const retry = status.querySelector('[data-act="retry-settings-hydration"]');
  status.dataset.state = state;
  status.hidden = ready;
  status.setAttribute('role', state === 'error' ? 'alert' : 'status');
  if (copy) {
    copy.textContent = state === 'error'
      ? (t('settings.loadFailed') || "Couldn't load your settings. Your saved values are protected until you retry.")
      : (t('common.loading') || 'Loading your saved settings...');
  }
  if (indicator) indicator.hidden = state !== 'loading';
  if (retry) retry.hidden = state !== 'error';
}

function profileHydrationReady(root) {
  return root.querySelector('.settings-shell')?.dataset.hydrationState === 'ready';
}

async function loadProfileForms(root) {
  const shell = root.querySelector('.settings-shell');
  if (!shell) return false;
  setProfileHydrationState(root, 'loading');
  let me = null;
  try { me = await api('/api/me', { method: 'GET' }); }
  catch {
    if (!shell.isConnected || !root.contains(shell)) return false;
    setProfileHydrationState(root, 'error');
    showToast(t('settings.loadFailed') || "Couldn't load your settings — check your connection.", 'error', { duration: 5000 });
    return false;
  }
  if (!shell.isConnected || !root.contains(shell)) return false;
  setSupporterStatus(me?.supporter || { active: false });
  renderSupportCard(root, me?.supporter || { active: false });
  const retake = root.querySelector('[data-act="retake-placement"]');
  if (retake) {
    const locked = me?.placementAccess?.retakeRequiresDonation === true;
    const key = locked ? 'support.retakeDonate' : 'placement.retakeCta';
    retake.dataset.i18n = key;
    retake.textContent = t(key) || (locked ? 'Donate to retake the test' : 'Re-take placement test');
  }
  const setVal = (sel, v) => {
    const el = root.querySelector(sel);
    if (el && v != null) el.value = v;
  };
  const active = me.activeTrack || {};
  setVal('[data-slot="profile-displayName"]', me.displayName || '');
  setVal('[data-slot="profile-photoURL"]', me.photoURL || '');
  setVal('[data-slot="prefs-native"]', active.nativeLanguage || me.nativeLanguage || getLang() || 'es');
  setVal('[data-slot="prefs-target"]', active.targetLanguage || me.activeTargetLanguage || me.targetLanguage || 'en');
  setVal('[data-slot="prefs-level"]', active.cefrLevel || me.cefrLevel || DEFAULT_LEVEL);
  setVal('[data-slot="prefs-hours"]', active.hoursPerWeek || me.hoursPerWeek || 5);
  setProfileHydrationState(root, 'ready');
  return true;
}

function paintActivePersona(root, activeId) {
  root.querySelectorAll('[data-persona]').forEach((tile) => {
    const on = tile.dataset.persona === activeId;
    tile.classList.toggle('is-active', on);
    tile.setAttribute('aria-checked', String(on));
    tile.tabIndex = on ? 0 : -1;
  });
}

async function savePersona(root, id) {
  if (!profileHydrationReady(root)) return;
  setStoredPersona(id);
  paintActivePersona(root, id);
  // Best-effort server sync — local already updated so chat/talk pick it up.
  try {
    await api('/api/me', { method: 'PATCH', body: { persona: id } });
  } catch (e) {
    console.warn('[settings] persona_sync_failed', e?.message || e);
  }
}

async function saveProfile(root) {
  if (!profileHydrationReady(root)) return;
  const displayName = root.querySelector('[data-slot="profile-displayName"]')?.value || '';
  const photoURL = root.querySelector('[data-slot="profile-photoURL"]')?.value || '';
  const body = {};
  if (displayName.trim()) body.displayName = displayName.trim();
  if (photoURL.trim()) body.photoURL = photoURL.trim();
  else body.photoURL = null;
  if (body.displayName === undefined && body.photoURL === undefined) {
    showToast(t('settings.nothingToSave') || 'Nothing to save.', 'info');
    return;
  }
  try {
    await api('/api/me', { method: 'PATCH', body });
    showToast(t('settings.profileSaved') || 'Profile saved.', 'success');
  } catch (e) {
    if (e?.status === 403 && e?.body?.error === 'language_unlock_required') {
      showToast(t('support.unlockLanguagesToast') || 'Donate US$1+ (USD) to unlock AI practice in all 16 languages.', 'info');
      openSupportPage('settings_language_locked');
      return;
    }
    const msg = e?.body?.details?.[0] || e?.body?.error || e?.message || 'error';
    showToast(`${t('settings.saveFailed') || 'Could not save.'} (${msg})`, 'error');
  }
}

async function savePrefs(root) {
  if (!profileHydrationReady(root)) return;
  const native = root.querySelector('[data-slot="prefs-native"]')?.value;
  const target = root.querySelector('[data-slot="prefs-target"]')?.value;
  const level = root.querySelector('[data-slot="prefs-level"]')?.value;
  const hoursRaw = root.querySelector('[data-slot="prefs-hours"]')?.value;
  const hours = Number(hoursRaw);
  if (native && target && native === target) {
    showToast(t('settings.langClash') || 'Native and target language must differ.', 'error');
    return;
  }
  const body = {};
  if (native) body.nativeLanguage = native;
  if (target) body.targetLanguage = target;
  if (LEVELS.includes(level)) body.cefrLevel = level;
  if (Number.isFinite(hours) && hours >= 1 && hours <= 50) body.hoursPerWeek = Math.round(hours);
  if (Object.keys(body).length === 0) {
    showToast(t('settings.nothingToSave') || 'Nothing to save.', 'info');
    return;
  }
  try {
    const result = await api('/api/me', { method: 'PATCH', body });
    showToast(t('settings.prefsSaved') || 'Preferences saved.', 'success');
    // Server flagged the active plan stale — offer to regenerate.
    if (result?.planStale) offerPlanRegen(body);
  } catch (e) {
    if (e?.status === 403 && e?.body?.error === 'language_unlock_required') {
      const offer = root.querySelector('[data-slot="language-unlock-offer"]');
      if (offer) offer.hidden = false;
      showToast(t('support.unlockLanguagesToast') || 'Donate US$1+ (USD) to switch your practice language.', 'info');
      openSupportPage('settings_language_locked');
      return;
    }
    const msg = e?.body?.details?.[0] || e?.body?.error || e?.message || 'error';
    showToast(`${t('settings.saveFailed') || 'Could not save.'} (${msg})`, 'error');
  }
}

async function exportMyDataLegacy() {
  // /api/data-export returns a JSON attachment, not the api()-wrapped JSON
  // shape — go via fetch directly so the download stream is preserved.
  let token;
  try { token = await getIdToken(); }
  catch { showToast(t('settings.exportFailed') || 'Could not export data.', 'error'); return; }
  let res;
  try {
    res = await fetch('/api/data-export', {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}` },
    });
  } catch {
    showToast(t('settings.exportFailed') || 'Could not export data.', 'error');
    return;
  }
  if (!res.ok) {
    if (res.status === 429) showToast(t('chat.rateLimit') || 'Too many requests. Try again later.', 'error');
    else showToast(t('settings.exportFailed') || 'Could not export data.', 'error');
    return;
  }
  const blob = await res.blob();
  const cd = res.headers.get('content-disposition') || '';
  const m = /filename="([^"]+)"/.exec(cd);
  const filename = m ? m[1] : 'hablaya-export.json';
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  setTimeout(() => { URL.revokeObjectURL(url); a.remove(); }, 1000);
  showToast(t('settings.exportReady') || 'Your export is downloading.', 'success');
}

function setExportStatus(root, message) {
  const status = root?.querySelector?.('[data-slot="export-status"]');
  if (!status) return;
  status.textContent = message || '';
  status.hidden = !message;
}

async function waitForExport(root, jobId) {
  const deadline = Date.now() + 12 * 60 * 1000;
  while (Date.now() < deadline) {
    const job = await api(`/api/data-export?jobId=${encodeURIComponent(jobId)}`, { method: 'GET', timeoutMs: 15000 });
    if (job.status === 'ready' && job.downloadUrl) return job;
    if (job.status === 'failed') throw Object.assign(new Error(job.error || 'export_failed'), { retryable: true });
    if (job.status === 'expired') throw new Error('export_expired');
    setExportStatus(root, t('settings.exportPreparing') || 'Preparing your private export. You can keep using HablaYa.');
    await new Promise((resolve) => setTimeout(resolve, 5000));
  }
  throw new Error('export_timeout');
}

async function exportMyData(root) {
  setExportStatus(root, t('settings.exportPreparing') || 'Preparing your private export...');
  const started = await api('/api/data-export', { method: 'POST', body: {} });
  const job = started.status === 'ready' ? started : await waitForExport(root, started.jobId);
  const a = document.createElement('a');
  a.href = job.downloadUrl;
  a.rel = 'noopener';
  a.download = `hablaya-export-${new Date().toISOString().slice(0, 10)}.jsonl.gz`;
  document.body.appendChild(a);
  a.click();
  setTimeout(() => a.remove(), 1000);
  setExportStatus(root, t('settings.exportReady') || 'Your export is ready. The link expires in 24 hours.');
  showToast(t('settings.exportReady') || 'Your export is ready.', 'success');
}

function settingsModalErrorHTML(id) {
  return `<p class="field-error settings-modal-error" id="${id}" data-slot="settings-modal-error" role="alert" aria-live="assertive" hidden></p>`;
}

function setSettingsModalError(body, message = '') {
  const status = body?.querySelector?.('[data-slot="settings-modal-error"]');
  if (!status) return;
  status.textContent = message;
  status.hidden = !message;
}

function openDeleteAccountModal() {
  const body = document.createElement('div');
  body.innerHTML = `
    <p>${t('settings.deleteAccountWarn') || 'This permanently deletes your account, plan, lessons, vocab, conversations, and progress. This cannot be undone.'}</p>
    <label class="settings-field" style="margin-top: var(--s-3);">
      <span data-i18n="settings.typeDelete">Type DELETE to confirm</span>
      <input type="text" data-slot="delete-confirm" autocomplete="off" autocapitalize="characters" aria-describedby="delete-account-error">
    </label>
    ${settingsModalErrorHTML('delete-account-error')}`;
  const dlg = openModal({
    title: t('settings.deleteAccountTitle') || 'Delete account',
    body,
    actions: [
      { label: t('common.cancel') || 'Cancel', kind: 'ghost' },
      {
        label: t('settings.deleteAccount') || 'Delete my account',
        kind: 'danger',
        close: false,
        lockDismissalWhilePending: true,
        onClick: async () => {
          const input = body.querySelector('[data-slot="delete-confirm"]');
          const value = (input?.value || '').trim();
          if (value !== 'DELETE') {
            const message = t('settings.deleteConfirmInvalid') || 'Type DELETE to confirm.';
            input?.setAttribute('aria-invalid', 'true');
            setSettingsModalError(body, message);
            showToast(message, 'error');
            input?.focus();
            return;
          }
          input?.removeAttribute('aria-invalid');
          setSettingsModalError(body);
          try {
            await api('/api/delete-account', { method: 'POST', body: { confirm: 'DELETE' } });
            try { dlg.close(); } catch {}
            showToast(t('settings.accountDeleted') || 'Account deleted. Signing out…', 'success');
            // Sign out and route home; user is gone server-side already.
            setTimeout(() => signOutFlow(), 800);
          } catch (e) {
            let message = '';
            let duration;
            if (e?.status === 401 && e?.body?.error === 'reauth_required') {
              message = t('settings.reauthRequired') || 'Please sign out and sign back in, then try again.';
              duration = 6000;
            } else if (e?.status === 429) {
              message = t('chat.rateLimit') || 'Too many requests. Please wait and try again.';
            } else if (e?.body?.deletionPending) {
              message = t('settings.deletionPartialFailure') || 'Deletion is incomplete. Your account is preserved for a safe retry.';
              duration = 7000;
            } else {
              message = t('settings.deleteFailed') || 'Could not delete account.';
            }
            setSettingsModalError(body, message);
            showToast(message, 'error', duration ? { duration } : undefined);
            input?.focus();
          }
        },
      },
    ],
  });
}

function offerPlanRegen(prefs) {
  const body = document.createElement('div');
  body.innerHTML = `
    <p>${t('settings.planStaleBody') || 'Your plan is out of date. Regenerate it now?'}</p>
    ${settingsModalErrorHTML('plan-regeneration-error')}`;
  const dlg = openModal({
    title: t('settings.planStaleTitle') || 'Update your plan',
    body,
    actions: [
      { label: t('common.notNow') || 'Not now', kind: 'ghost' },
      {
        label: t('settings.regeneratePlan') || 'Regenerate plan',
        kind: 'primary',
        close: false,
        lockDismissalWhilePending: true,
        onClick: async () => {
          setSettingsModalError(body);
          try {
            await api('/api/plan', { method: 'POST', body: prefs });
            try { dlg.close(); } catch {}
            showToast(t('placement.planUpdated') || 'Plan updated.', 'success');
          } catch (e) {
            const message = t('placement.planUpdateFailed') || 'Could not update plan.';
            setSettingsModalError(body, message);
            showToast(message, 'error');
          }
        },
      },
    ],
  });
}

async function openRetakeModal(root) {
  // Open the modal immediately with a loading state so the user sees feedback.
  const body = document.createElement('div');
  body.className = 'placement-modal-body';
  const dlg = openModal({
    title: t('placement.title') || 'Placement test',
    body,
    actions: [],
    dismissible: true,
  });
  dlg.addEventListener('close', () => unmountPlacement(body), { once: true });

  // Fetch language prefs while the modal is already visible.
  let targetLanguage = 'en';
  let nativeLanguage = getLang() || 'es';
  try {
    const me = await api('/api/me', { method: 'GET' });
    if (!dlg.open) return;
    if (me?.placementAccess?.retakeRequiresDonation) {
      dlg.close();
      openSupportPage('settings_placement_retake');
      return;
    }
    const active = me?.activeTrack || me?.profile?.activeTrack || {};
    if (active?.targetLanguage) targetLanguage = active.targetLanguage;
    else if (me?.targetLanguage) targetLanguage = me.targetLanguage;
    else if (me?.profile?.targetLanguage) targetLanguage = me.profile.targetLanguage;
    if (active?.nativeLanguage) nativeLanguage = active.nativeLanguage;
    else if (me?.nativeLanguage) nativeLanguage = me.nativeLanguage;
    else if (me?.profile?.nativeLanguage) nativeLanguage = me.profile.nativeLanguage;
  } catch {
    // fall through to defaults
  }

  if (!dlg.open) return;

  mountPlacement({
    host: body,
    targetLanguage,
    nativeLanguage,
    regeneratePlanOnConfirm: true,
    surface: 'settings_retake',
    onComplete: async (result) => {
      try { dlg.close(); } catch {}
      // Refresh the card.
      await loadCurrentCefr(root);
      const slot = root.querySelector('[data-slot="cefr-current"]');
      if (slot && result?.cefrLevel) slot.textContent = friendlyCefrLevelLabel(result.cefrLevel);
      showToast(`${t('placement.youAre') || 'Your level:'} ${friendlyCefrLevelLabel(result.cefrLevel)}`, 'success');
      showToast(t('placement.planUpdated') || 'Plan updated.', 'success');
    },
    onSkip: () => { try { dlg.close(); } catch {} },
  });
}

// Localized name for a language code, used in the "Refresh goals for X" CTA.
function languageDisplayName(code) {
  const lang = LANGUAGES[code];
  if (!lang) return code || '';
  return lang.name || lang.english || code;
}

// Decide whether to show the legacy-goals refresh card. Returns true when
// the user is on goalsVersion < 2 OR has no language-specific goal yet
// (any user with only universal goals would benefit from picking exam /
// cultural / regional ones for their target language).
function shouldShowGoalsRefresh(profile) {
  if (!profile) return false;
  if (uiState.getGoalsRefreshDismissed?.()) return false;
  const targetLang = profile.activeTrack?.targetLanguage || profile.activeTargetLanguage || profile.targetLanguage;
  if (!targetLang) return false;
  const ver = Number(profile.goalsVersion || 0);
  if (ver < GOALS_VERSION) return true;
  const goals = Array.isArray(profile.goals) ? profile.goals : [];
  if (goals.length === 0) return false;
  return !goals.some((id) => isLanguageSpecificGoal(targetLang, id));
}

async function loadGoalsRefreshCard(root) {
  let me = null;
  try { me = await api('/api/me', { method: 'GET' }); }
  catch { return; }
  const profile = me?.profile || me || {};
  if (!shouldShowGoalsRefresh(profile)) return;
  const card = root.querySelector('[data-slot="goals-refresh-card"]');
  if (!card) return;
  card.hidden = false;
  const blurb = card.querySelector('[data-slot="goals-refresh-blurb"]');
  const cta = card.querySelector('[data-slot="goals-refresh-cta"]');
  const langName = languageDisplayName(profile.targetLanguage);
  if (blurb) blurb.textContent =
    t('onboarding.refreshGoalsBody')
    || 'We added language-specific goals. Want to fine-tune yours?';
  if (cta) cta.textContent =
    (t('onboarding.refreshGoalsCta', { language: langName }))
    || `Refresh goals for ${langName}`;
  card.addEventListener('click', (e) => {
    if (e.target.closest('[data-act="dismiss-goals-refresh"]')) {
      uiState.setGoalsRefreshDismissed?.(true);
      card.hidden = true;
      return;
    }
    if (e.target.closest('[data-act="open-goals-refresh"]')) {
      openGoalsRefreshModal(profile);
    }
  });
}

// Mini step-4-style modal: section-grouped chips + dialect/register radio.
// On save, PATCHes /api/me with the new goals and offers to regenerate the
// plan via /api/plan (uses the existing offerPlanRegen flow).
function openGoalsRefreshModal(profile) {
  const targetLang = profile.activeTrack?.targetLanguage || profile.activeTargetLanguage || profile.targetLanguage || 'en';
  const groups = getGoalsFor(targetLang);
  // Working copy of state — not committed until the user clicks Save.
  const draft = {
    goals: Array.isArray(profile.goals) ? [...profile.goals] : [],
    dialectChoice: profile.dialectChoice || groups.dialectChoice?.default || null,
  };
  const body = document.createElement('div');
  body.className = 'goals-refresh-modal';
  const escAttr = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  })[c]);
  const goalChip = (group, goal) => {
    const isUniv = group === 'universal';
    const i18nKey = isUniv ? `goals.universal.${goal.id}` : `goals.${targetLang}.${goal.id}`;
    const fallback = goal.id.replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());
    const label = t(i18nKey) || fallback;
    const active = draft.goals.includes(goal.id);
    const recommended = group === 'exams'
      && Array.isArray(goal.levels)
      && goal.levels.includes(profile.cefrLevel || DEFAULT_LEVEL);
    return `
      <button type="button" data-goal="${escAttr(goal.id)}"
              class="chip ${active ? 'active' : ''} ${recommended ? 'goal-chip-recommended' : ''}"
              aria-pressed="${active}">
        <i class="fa-solid fa-${escAttr(goal.icon || 'star')}" aria-hidden="true"></i>
        <span class="chip-label">${escAttr(label)}</span>
        ${recommended ? `<span class="chip-badge">${t('onboarding.recommended') || 'Recommended'}</span>` : ''}
      </button>`;
  };
  const section = (id, label, items) => items?.length ? `
    <fieldset class="goal-section" data-section="${id}">
      <legend class="goal-section-label">${escAttr(label)}</legend>
      <div class="chip-group">${items.map((g) => goalChip(id, g)).join('')}</div>
    </fieldset>` : '';
  const dialect = groups.dialectChoice ? (() => {
    const dc = groups.dialectChoice;
    const sectionLabel = dc.key === 'register'
      ? (t('onboarding.registerLabel') || 'Speech register')
      : dc.key === 'script'
        ? (t('onboarding.scriptLabel')   || 'Script preference')
        : (t('onboarding.dialectLabel')  || 'Dialect / regional flavor');
    const opts = dc.options.map((opt) => {
      const i18nKey = `goals.${targetLang}.${dc.key}.${opt}`;
      const label = t(i18nKey) || opt;
      const checked = draft.dialectChoice === opt;
      return `
        <label class="dialect-pill ${checked ? 'active' : ''}">
          <input type="radio" name="dialect-choice" value="${escAttr(opt)}" ${checked ? 'checked' : ''} />
          <span>${escAttr(label)}</span>
        </label>`;
    }).join('');
    return `
      <fieldset class="goal-section" data-section="dialect">
        <legend class="goal-section-label">${escAttr(sectionLabel)}</legend>
        <div class="dialect-row" role="radiogroup">${opts}</div>
      </fieldset>`;
  })() : '';
  body.innerHTML = `
    <div class="goal-sections">
      ${section('universal', t('onboarding.section_universal') || 'Universal',                    groups.universal)}
      ${section('exams',     t('onboarding.section_exams')     || 'Exams & certifications',       groups.exams)}
      ${section('cultural',  t('onboarding.section_cultural')  || 'Culture & media',              groups.cultural)}
      ${section('regional',  t('onboarding.section_regional')  || 'Regional / lifestyle',         groups.regional)}
      ${dialect}
    </div>
    ${settingsModalErrorHTML('goals-refresh-error')}`;

  body.addEventListener('click', (e) => {
    const tgt = e.target.closest('[data-goal]');
    if (!tgt) return;
    const id = tgt.dataset.goal;
    const has = draft.goals.includes(id);
    if (has) {
      draft.goals = draft.goals.filter((g) => g !== id);
    } else {
      if (draft.goals.length >= MAX_GOALS) {
        showToast(t('onboarding.goalsCap', { max: MAX_GOALS }) || `You can pick up to ${MAX_GOALS} goals.`, 'warning');
        return;
      }
      draft.goals.push(id);
    }
    const active = draft.goals.includes(id);
    tgt.classList.toggle('active', active);
    tgt.setAttribute('aria-pressed', String(active));
    setSettingsModalError(body);
  });
  body.addEventListener('change', (e) => {
    if (e.target?.name === 'dialect-choice') {
      draft.dialectChoice = e.target.value;
      body.querySelectorAll('.dialect-pill').forEach((pill) => {
        const inp = pill.querySelector('input');
        pill.classList.toggle('active', !!(inp && inp.checked));
      });
    }
  });

  const dlg = openModal({
    title: t('onboarding.refreshGoalsCta', { language: languageDisplayName(targetLang) })
      || `Refresh goals for ${languageDisplayName(targetLang)}`,
    body,
    actions: [
      { label: t('common.cancel') || 'Cancel', kind: 'ghost' },
      {
        label: t('common.save') || 'Save',
        kind: 'primary',
        close: false,
        lockDismissalWhilePending: true,
        onClick: async () => {
          if (draft.goals.length === 0) {
            const message = t('onboarding.goalsRequired') || 'Pick at least one goal.';
            setSettingsModalError(body, message);
            showToast(message, 'warning');
            body.querySelector('[data-goal]')?.focus();
            return;
          }
          setSettingsModalError(body);
          try {
            await api('/api/me', {
              method: 'PATCH',
              body: {
                goals: draft.goals,
                dialectChoice: draft.dialectChoice || null,
                goalsVersion: GOALS_VERSION,
              },
            });
            try { dlg.close(); } catch {}
            // Hide the card — the user is now on goalsVersion 2 with their
            // own selections; the dismissed flag isn't needed.
            const card = document.querySelector('[data-slot="goals-refresh-card"]');
            if (card) card.hidden = true;
            showToast(t('settings.prefsSaved') || 'Saved', 'success');
            // Offer to regenerate the plan with the new goals.
            offerPlanRegen({
              goals: draft.goals,
              dialectChoice: draft.dialectChoice || null,
              targetLanguage: targetLang,
            });
          } catch (e) {
            const msg = e?.body?.details?.[0] || e?.body?.error || e?.message || 'error';
            const message = `${t('settings.saveFailed') || 'Could not save.'} (${msg})`;
            setSettingsModalError(body, message);
            showToast(message, 'error');
          }
        },
      },
    ],
  });
}

function activateSettingsSection(root, requestedSection, { updateHistory = false } = {}) {
  const sectionId = settingsSectionId(requestedSection);
  const target = root.querySelector(`[data-settings-section="${sectionId}"]`);
  if (!target) return false;
  root.querySelector('.settings-shell')?.setAttribute('data-active-settings-section', sectionId);
  root.querySelectorAll('[data-settings-section]').forEach((section) => {
    section.hidden = section.dataset.settingsSection !== sectionId;
  });
  root.querySelectorAll('[data-settings-jump]').forEach((button) => {
    const active = button.dataset.settingsJump === sectionId;
    button.classList.toggle('is-active', active);
    button.setAttribute('aria-pressed', String(active));
  });
  if (updateHistory) {
    const nextHash = `#you?tab=settings&section=${encodeURIComponent(sectionId)}`;
    if (location.hash !== nextHash) history.pushState(null, '', nextHash);
  }
  target.scrollIntoView?.({ block: 'nearest', inline: 'nearest', behavior: 'auto' });
  return true;
}

export async function mount(root, params = {}) {
  _mountAbort?.abort();
  _mountAbort = new AbortController();
  _learningReminderStatus = null;
  const activeSection = settingsSectionId(params?.section);
  root.innerHTML = shellHTML(activeSection);

  root.querySelector('.settings-section-nav')?.addEventListener('click', (event) => {
    const button = event.target.closest('[data-settings-jump]');
    if (!button) return;
    activateSettingsSection(root, button.dataset.settingsJump, { updateHistory: true });
  });

  const motionPreference = root.querySelector('[data-act="motion-preference"]');
  const celebrationsToggle = root.querySelector('[data-act="toggle-celebrations"]');
  const hapticsToggle = root.querySelector('[data-act="toggle-haptics"]');
  const soundEffectsToggle = root.querySelector('[data-act="toggle-sound-effects"]');
  if (motionPreference) motionPreference.value = uiState.getMotionPreference();
  if (celebrationsToggle) celebrationsToggle.checked = uiState.getCelebrationsOn();
  if (hapticsToggle) hapticsToggle.checked = uiState.getHapticsOn();
  if (soundEffectsToggle) soundEffectsToggle.checked = uiState.getSoundEffectsOn();

  const syncThemeChoiceControls = () => {
    const current = document.documentElement.dataset.themePreference || 'system';
    root.querySelectorAll('.theme-row [data-theme-preference]').forEach((button) => {
      const active = button.dataset.themePreference === current;
      button.setAttribute('aria-pressed', String(active));
      button.classList.toggle('active', active);
    });
  };
  syncThemeChoiceControls();
  window.addEventListener('habla:theme-change', syncThemeChoiceControls, { signal: _mountAbort.signal });

  // AMOLED toggle — only meaningful in dark theme; toggles data-oled on
  // <html> so the OLED-tier surface tokens take over. Hidden when in light
  // theme so users don't toggle a setting that has no visible effect.
  try {
    const oledCb = root.querySelector('#oled-toggle');
    const oledRow = root.querySelector('[data-slot="oled-row"]');
    if (oledCb) oledCb.checked = localStorage.getItem('habla.oled') === '1';
    const syncOledRowVisibility = () => {
      const dark = (document.documentElement.dataset.theme || 'dark') === 'dark';
      if (oledRow) oledRow.hidden = !dark;
    };
    syncOledRowVisibility();
    window.addEventListener('habla:theme-change', syncOledRowVisibility, { signal: _mountAbort.signal });
  } catch {}

  // Hydrate Profile + Learning prefs cards from /api/me.
  const retryHydrationBtn = root.querySelector('[data-act="retry-settings-hydration"]');
  if (retryHydrationBtn) {
    retryHydrationBtn.addEventListener('click', guard(() => loadProfileForms(root)));
  }
  void loadProfileForms(root);

  // Account verification and newsletter consent are separate server-owned
  // states. The newsletter checkbox is intentionally rendered unchecked;
  // existing state is painted only after the authenticated endpoint responds.
  void (async () => {
    await refreshEmailVerification(root);
    await loadNewsletterPreference(root);
  })();
  // Smart Learning Reminders are a separate, purpose-bound consent surface.
  // Status hydration is independent from newsletter hydration so one email
  // program cannot accidentally enable, disable, or mask the other.
  void loadLearningReminders(root);
  const requestEmailVerificationBtn = root.querySelector('[data-act="request-email-verification"]');
  if (requestEmailVerificationBtn) {
    requestEmailVerificationBtn.addEventListener('click', () => { void requestEmailVerification(root); });
  }
  const newsletterCheckbox = root.querySelector('[data-act="newsletter-opt-in"]');
  const newsletterSubscribe = root.querySelector('[data-act="newsletter-subscribe"]');
  const newsletterUnsubscribe = root.querySelector('[data-act="newsletter-unsubscribe"]');
  const newsletterRetry = root.querySelector('[data-act="newsletter-retry"]');
  if (newsletterCheckbox && newsletterSubscribe) {
    newsletterCheckbox.addEventListener('change', () => {
      const state = root.querySelector('[data-slot="newsletter-card"]')?.dataset?.newsletterState;
      newsletterSubscribe.disabled = newsletterCheckbox.checked !== true
        || !['not_subscribed', 'unsubscribed'].includes(state);
    });
  }
  if (newsletterSubscribe) newsletterSubscribe.addEventListener('click', () => { void requestNewsletter(root); });
  if (newsletterUnsubscribe) newsletterUnsubscribe.addEventListener('click', () => { void withdrawNewsletter(root); });
  if (newsletterRetry) newsletterRetry.addEventListener('click', () => { void loadNewsletterPreference(root); });

  const reminderConsent = root.querySelector('[data-act="learning-reminders-opt-in"]');
  const reminderStart = root.querySelector('[data-act="learning-reminders-start"]');
  const reminderSave = root.querySelector('[data-act="learning-reminders-save"]');
  const reminderPause = root.querySelector('[data-act="learning-reminders-pause"]');
  const reminderResume = root.querySelector('[data-act="learning-reminders-resume"]');
  const reminderStop = root.querySelector('[data-act="learning-reminders-stop"]');
  const reminderRetry = root.querySelector('[data-act="learning-reminders-retry"]');
  reminderConsent?.addEventListener('change', () => {
    const status = _learningReminderStatus;
    const restartable = status && (['not_started', 'paused_auto', 'stopped', 'completed'].includes(status.state) || status.neverAsk);
    if (reminderStart) reminderStart.disabled = reminderConsent.checked !== true
      || learningReminderFeatureFlags().enabled !== true
      || status.enabled !== true
      || !restartable;
  });
  reminderStart?.addEventListener('click', () => { void mutateLearningReminders(root, 'start'); });
  reminderSave?.addEventListener('click', () => { void mutateLearningReminders(root, 'save'); });
  reminderPause?.addEventListener('click', () => { void mutateLearningReminders(root, 'pause'); });
  reminderResume?.addEventListener('click', () => { void mutateLearningReminders(root, 'resume'); });
  reminderStop?.addEventListener('click', () => { void mutateLearningReminders(root, 'stop'); });
  reminderRetry?.addEventListener('click', () => { void loadLearningReminders(root); });

  // Persona picker — paint active from local cache, save on click or arrow keys.
  paintActivePersona(root, getStoredPersona().id);
  const personaTiles = root.querySelector('[data-slot="persona-tiles"]');
  if (personaTiles) {
    personaTiles.addEventListener('click', (e) => {
      const tile = e.target.closest('[data-persona]');
      if (tile) savePersona(root, tile.dataset.persona);
    });
    personaTiles.addEventListener('keydown', (e) => {
      if (!['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End'].includes(e.key)) return;
      const tiles = Array.from(personaTiles.querySelectorAll('[data-persona]'));
      if (!tiles.length) return;
      const current = Math.max(0, tiles.findIndex((tile) => tile === document.activeElement));
      const next = rovingIndexForKey({
        key: e.key,
        currentIndex: current,
        itemCount: tiles.length,
        rtl: isRtl(personaTiles),
      });
      if (next == null) return;
      e.preventDefault();
      tiles[next].focus();
      savePersona(root, tiles[next].dataset.persona);
    });
  }

  // Profile + Learning prefs save buttons.
  const saveProfileBtn = root.querySelector('[data-act="save-profile"]');
  if (saveProfileBtn) saveProfileBtn.addEventListener('click', guard(() => saveProfile(root)));
  const savePrefsBtn = root.querySelector('[data-act="save-prefs"]');
  if (savePrefsBtn) savePrefsBtn.addEventListener('click', guard(() => savePrefs(root)));
  const supportDonateBtn = root.querySelector('[data-act="support-donate"]');
  root.querySelector('[data-act="support-language-donate"]')?.addEventListener('click', () => openSupportPage('settings_language_offer'));
  window.addEventListener('habla:supporter-change', (event) => {
    renderSupportCard(root, event.detail?.supporter);
    if (event.detail?.supporter?.active) {
      const retake = root.querySelector('[data-act="retake-placement"]');
      if (retake) { retake.dataset.i18n = 'placement.retakeCta'; retake.textContent = t('placement.retakeCta') || 'Re-take placement test'; }
    }
  }, { signal: _mountAbort.signal });
  if (supportDonateBtn) {
    supportDonateBtn.addEventListener('click', (e) => {
      e.preventDefault();
      openSupportPage(supportDonateBtn.dataset.supportReason || 'settings');
    });
  }
  const supportClaimBtn = root.querySelector('[data-act="support-claim"]');
  if (supportClaimBtn) {
    supportClaimBtn.addEventListener('click', guard(async () => {
      const result = await claimSupporterDonation();
      renderSupportCard(root, result?.supporter || { active: false });
    }));
  }

  loadVoiceLab(root);
  const voiceRecordBtn = root.querySelector('[data-act="voice-lab-record"]');
  if (voiceRecordBtn) voiceRecordBtn.addEventListener('click', guard(() => toggleVoiceLabRecording(root)));
  const voiceCreateBtn = root.querySelector('[data-act="voice-lab-create"]');
  if (voiceCreateBtn) voiceCreateBtn.addEventListener('click', guard(() => createVoiceLabClone(root)));
  const voiceDeleteBtn = root.querySelector('[data-act="voice-lab-delete"]');
  if (voiceDeleteBtn) voiceDeleteBtn.addEventListener('click', guard(() => deleteVoiceLabClone(root)));
  root.querySelectorAll('[data-voice-lab-consent]').forEach((input) => {
    input.addEventListener('change', () => updateVoiceLabButtons(root));
  });

  // Show the user's current CEFR level + re-take button.
  loadCurrentCefr(root);
  // Adaptive-goals refresh card — surfaces only for legacy-goals users
  // (goalsVersion < 2 or no language-specific goal yet).
  loadGoalsRefreshCard(root);
  const retakeBtn = root.querySelector('[data-act="retake-placement"]');
  if (retakeBtn) {
    retakeBtn.addEventListener('click', guard(async () => {
      await openRetakeModal(root);
    }));
  }

  // Link Google account row.
  const linkGoogleHost = root.querySelector('[data-slot="link-google"]');
  renderLinkGoogleRow(linkGoogleHost);

  // Language tiles.
  const langSlot = root.querySelector('[data-slot="lang"]');
  langSlot.innerHTML = LANG_LIST.map((l) => {
    const active = l.code === getLang();
    return `<button type="button" data-lang="${l.code}" class="lang-tile ${active ? 'active' : ''}" aria-pressed="${active}"><span class="lang-flag" aria-hidden="true">${languageIcon(l.code)}</span><span class="lang-name">${l.name}</span></button>`;
  }).join('');
  langSlot.addEventListener('click', async (e) => {
    const tile = e.target.closest('[data-lang]');
    if (!tile) return;
    await setLang(tile.dataset.lang);
    langSlot.querySelectorAll('[data-lang]').forEach((button) => {
      const active = button.dataset.lang === tile.dataset.lang;
      button.classList.toggle('active', active);
      button.setAttribute('aria-pressed', String(active));
    });
  });

  // Theme + link-google still go through delegation (cheap, multi-target).
  root.addEventListener('click', (e) => {
    const th = e.target.closest('[data-theme-preference]');
    if (th) {
      const next = th.dataset.themePreference;
      const applyTheme = () => {
        if (window.HablaTheme) window.HablaTheme.apply(next, { emit: true });
        else {
          const resolvedTheme = next === 'system'
            ? (window.matchMedia?.('(prefers-color-scheme: dark)').matches ? 'dark' : 'light')
            : next;
          document.documentElement.dataset.themePreference = next;
          document.documentElement.dataset.theme = resolvedTheme;
          localStorage.setItem('habla.themePreference', next);
          localStorage.setItem('habla.theme', resolvedTheme);
          localStorage.setItem('theme', resolvedTheme);
          window.dispatchEvent(new CustomEvent('habla:theme-change', { detail: { preference: next, resolvedTheme } }));
        }
      };
      themeCrossfade(applyTheme, e).catch(() => {
        if (document.documentElement.dataset.themePreference !== next) applyTheme();
      });
      return;
    }
    const lg = e.target.closest('[data-act="link-google"]');
    if (lg) {
      handleLinkGoogle(linkGoogleHost);
      return;
    }
  });

  // Sign-out: bind directly on the rendered button. Direct binding avoids
  // the bubbling/delegation edge cases that made the previous handler
  // appear inert in some sessions, and `guard()` handles disable/restore
  // cleanly (replacing the old hand-rolled aria-busy + setTimeout).
  const signoutBtn = root.querySelector('[data-act="signout"]');
  if (signoutBtn) {
    signoutBtn.addEventListener('click', guard(async () => {
      await signOutFlow();
    }));
  }

  // Privacy: GDPR data-export + account-delete.
  const exportBtn = root.querySelector('[data-act="data-export"]');
  if (exportBtn) exportBtn.addEventListener('click', guard(async () => {
    try {
      await exportMyData(root);
    } catch (error) {
      setExportStatus(root, error?.message === 'export_expired'
        ? (t('settings.exportExpired') || 'That export expired. Request a new one tomorrow.')
        : (t('settings.exportRetry') || 'The export could not be prepared. Please retry.'));
      showToast(t('settings.exportFailed') || 'Could not export data.', 'error');
    }
  }));
  const deleteBtn = root.querySelector('[data-act="delete-account"]');
  if (deleteBtn) deleteBtn.addEventListener('click', () => openDeleteAccountModal());

  // Engine override toggle persists to localStorage; chat view reads on mount.
  // AMOLED toggle persists 'habla.oled' and applies data-oled on <html> so
  // the OLED palette overrides take effect immediately (no reload required).
  root.addEventListener('change', (e) => {
    const motion = e.target.closest('[data-act="motion-preference"]');
    if (motion) {
      uiState.setMotionPreference(motion.value);
      window.dispatchEvent(new CustomEvent('habla:accessibility-change'));
      return;
    }
    const celebrations = e.target.closest('[data-act="toggle-celebrations"]');
    if (celebrations) {
      uiState.setCelebrationsOn(celebrations.checked);
      window.dispatchEvent(new CustomEvent('habla:accessibility-change'));
      return;
    }
    const haptics = e.target.closest('[data-act="toggle-haptics"]');
    if (haptics) {
      uiState.setHapticsOn(haptics.checked);
      window.dispatchEvent(new CustomEvent('habla:accessibility-change'));
      return;
    }
    const sounds = e.target.closest('[data-act="toggle-sound-effects"]');
    if (sounds) {
      uiState.setSoundEffectsOn(sounds.checked);
      window.dispatchEvent(new CustomEvent('habla:accessibility-change'));
      return;
    }
    const oled = e.target.closest('[data-act="toggle-oled"]');
    if (oled) {
      try {
        if (oled.checked) {
          localStorage.setItem('habla.oled', '1');
          document.documentElement.dataset.oled = '1';
        } else {
          localStorage.removeItem('habla.oled');
          delete document.documentElement.dataset.oled;
        }
      } catch {}
    }
  });
}

export function unmount() {
  _mountAbort?.abort();
  _mountAbort = null;
  _learningReminderStatus = null;
  try { if (_voiceLab.recording) _voiceLab.recorder?.stop?.(); } catch {}
  try { _voiceLab.stream?.getTracks?.().forEach((track) => track.stop()); } catch {}
  _voiceLab.recording = false;
  _voiceLab.stream = null;
  _voiceLab.recorder = null;
  _voiceLab.chunks = [];
  _voiceLab.blob = null;
}

export const __settingsTest = Object.freeze({
  savePrefs,
  renderShell: (section = 'learning') => shellHTML(section),
  sectionId: settingsSectionId,
  openDeleteAccountModal,
  offerPlanRegen,
  openGoalsRefreshModal,
});
