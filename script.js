// Global variables
let auth;
let _emailVerificationEnabled = false;
let _emailVerificationReturnHandled = false;
let _emailVerificationResendTimer = null;
let _emailPasswordAuthTransition = false;

// Dev-only diagnostic logging. Toggle with: window.__habla_debug = true (then reload).
// Genuine errors (config missing, auth failures, etc.) still use console.error directly
// so production debugging works without flipping any flags.
function dbg(...a)     { if (typeof window !== 'undefined' && window.__habla_debug) console.log(...a); }
function dbgWarn(...a) { if (typeof window !== 'undefined' && window.__habla_debug) console.warn(...a); }

// Single source of truth for body scroll lock. If no .modal is currently
// at display:flex, drop the lock — defends against any handler that flipped
// modal display directly without resetting overflow.
const BODY_SCROLL_LOCKS = new Set();
const SCROLL_LOCK_MODAL = 'auth-modal';
const SCROLL_LOCK_MENU = 'mobile-menu';

function syncBodyScrollLock() {
    if (!document.body) return;
    if (BODY_SCROLL_LOCKS.size > 0) {
        document.body.style.overflow = 'hidden';
    } else if (document.body.style.overflow === 'hidden') {
        document.body.style.overflow = '';
    }
}

function setBodyScrollLock(reason, locked) {
    if (!reason) return;
    if (locked) BODY_SCROLL_LOCKS.add(reason);
    else BODY_SCROLL_LOCKS.delete(reason);
    syncBodyScrollLock();
}

function clearBodyScrollLocks() {
    BODY_SCROLL_LOCKS.clear();
    syncBodyScrollLock();
}

function releaseScrollIfClean() {
    const modalOpen = !!document.querySelector('.modal[style*="display: flex"]');
    const menu = document.getElementById('mobile-menu');
    const menuOpen = !!(menu?.classList.contains('active') && menu.getAttribute('aria-hidden') !== 'true');
    setBodyScrollLock(SCROLL_LOCK_MODAL, modalOpen);
    setBodyScrollLock(SCROLL_LOCK_MENU, menuOpen);
}

let _mobileMenuWired = false;
let menuBackgroundWasInert = null;

function setMobileMenuOpen(open) {
    const mobileMenu = document.getElementById('mobile-menu');
    const mobileMenuBtn = document.getElementById('mobile-menu-btn');
    if (!mobileMenu) return;
    const wasOpen = mobileMenu.classList.contains('active') || menuBackgroundWasInert !== null;
    const background = document.getElementById('app-container');
    if (open && background && menuBackgroundWasInert === null) {
        menuBackgroundWasInert = background.inert;
        background.inert = true;
    }
    if (mobileMenu) {
        mobileMenu.classList.toggle('active', open);
        if (open) {
            mobileMenu.removeAttribute('inert');
            mobileMenu.setAttribute('aria-hidden', 'false');
        } else {
            mobileMenu.setAttribute('inert', '');
            mobileMenu.setAttribute('aria-hidden', 'true');
        }
    }
    if (mobileMenuBtn) mobileMenuBtn.setAttribute('aria-expanded', open ? 'true' : 'false');
    setBodyScrollLock(SCROLL_LOCK_MENU, !!open);
    if (open) {
        document.getElementById('close-menu')?.focus({ preventScroll: true });
    } else {
        if (background && menuBackgroundWasInert !== null) background.inert = menuBackgroundWasInert;
        menuBackgroundWasInert = null;
        releaseScrollIfClean();
        if (wasOpen && mobileMenuBtn?.getClientRects().length) mobileMenuBtn.focus({ preventScroll: true });
    }
}

function wireMobileMenu() {
    if (_mobileMenuWired) return;
    const mobileMenuBtn = document.getElementById('mobile-menu-btn');
    const closeMenuBtn = document.getElementById('close-menu');
    const mobileMenu = document.getElementById('mobile-menu');
    if (!mobileMenuBtn || !mobileMenu) return;
    _mobileMenuWired = true;
    mobileMenuBtn.addEventListener('click', () => setMobileMenuOpen(true));
    closeMenuBtn?.addEventListener('click', () => setMobileMenuOpen(false));
    mobileMenu.addEventListener('click', (e) => {
        if (e.target.closest('a.mobile-nav-link')) setMobileMenuOpen(false);
    });
    window.__habla_mobileMenuReady = true;
}

window.__habla_setMobileMenuOpen = setMobileMenuOpen;

/* Theme selection inside the compact menu (<=1320px laptops and phones have
   no room for the desktop toggle). Reuses the head-installed controller so
   persistence, system-follow and the change event stay identical. */
function wireMobileThemeMenu() {
    const menu = document.getElementById('mobile-menu');
    const row = menu && menu.querySelector('.mobile-theme-row');
    if (!row || row.dataset.wired === 'true') return;
    row.dataset.wired = 'true';
    const buttons = Array.from(row.querySelectorAll('[data-theme-option]'));
    if (!buttons.length) return;
    const currentPreference = () => (window.HablaTheme
        ? window.HablaTheme.readPreference()
        : document.documentElement.getAttribute('data-theme-preference')) || 'system';
    const sync = () => {
        const pref = currentPreference();
        buttons.forEach((btn) => {
            const active = btn.dataset.themeOption === pref;
            btn.setAttribute('aria-pressed', String(active));
            btn.classList.toggle('is-active', active);
        });
    };
    buttons.forEach((btn) => {
        btn.addEventListener('click', () => {
            const pref = btn.dataset.themeOption;
            if (window.HablaTheme) window.HablaTheme.apply(pref, { emit: true });
            if (typeof updateThemeIcon === 'function') updateThemeIcon();
            sync();
        });
    });
    window.addEventListener('habla:theme-change', sync);
    sync();
}

// Click-guard helpers — same shape as app/lib/clickGuard.js but for the
// non-module marketing surface. Wrap state-mutating button handlers with
// `__habla_guard.guard` to prevent double-fires on rapid clicks.
window.__habla_guard = (function () {
    function guard(handler) {
        return async function guardedClick(e) {
            const btn = e?.currentTarget || (e?.target && e.target.closest('button, a, [role="button"]'));
            if (btn && (btn.disabled || btn.getAttribute('aria-busy') === 'true')) return;
            if (btn) {
                btn.disabled = true;
                btn.setAttribute('aria-busy', 'true');
            }
            try {
                return await handler.call(this, e);
            } finally {
                if (btn) {
                    btn.disabled = false;
                    btn.removeAttribute('aria-busy');
                }
                releaseScrollIfClean();
            }
        };
    }
    function once(handler) {
        let fired = false;
        return async function oncedClick(e) {
            if (fired) return;
            fired = true;
            const btn = e?.currentTarget;
            if (btn) {
                btn.disabled = true;
                btn.setAttribute('aria-busy', 'true');
            }
            try {
                return await handler.call(this, e);
            } finally {
                if (btn) btn.removeAttribute('aria-busy');
                releaseScrollIfClean();
            }
        };
    }
    return { guard, once };
})();

// Auth-modal visibility helpers. Pair display + body.overflow so a thrown
// handler or unfinished cross-fade can never leave the page locked.
// Focus trap + Escape-to-close + focus restoration for a11y parity with
// the dashboard's native <dialog> modals.
let _modalPreviousFocus = null;
let _modalKeyHandler = null;

function openAuthModal(idOrEl) {
    const m = typeof idOrEl === 'string' ? document.getElementById(idOrEl) : idOrEl;
    if (!m) return;
    if (m.style.display === 'flex') {
        setBodyScrollLock(SCROLL_LOCK_MODAL, true);
        return;
    }
    _modalPreviousFocus = document.activeElement;
    m.style.display = 'flex';
    setBodyScrollLock(SCROLL_LOCK_MODAL, true);

    const content = m.querySelector('.modal-content') || m;
    const focusFirst = () => {
        const focusable = content.querySelectorAll(
            'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'
        );
        if (focusable.length) focusable[0].focus();
    };
    focusFirst();
    if (typeof requestAnimationFrame === 'function') requestAnimationFrame(focusFirst);
    else setTimeout(focusFirst, 0);

    if (_modalKeyHandler) document.removeEventListener('keydown', _modalKeyHandler);
    _modalKeyHandler = (e) => {
        if (e.key === 'Escape') { e.preventDefault(); closeAuthModal(m); return; }
        if (e.key !== 'Tab') return;
        const focusable = [...content.querySelectorAll(
            'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'
        )].filter(el => el.offsetParent !== null);
        if (!focusable.length) return;
        const first = focusable[0];
        const last = focusable[focusable.length - 1];
        if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
        else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
    };
    document.addEventListener('keydown', _modalKeyHandler);
}
function closeAuthModal(idOrEl) {
    const m = typeof idOrEl === 'string' ? document.getElementById(idOrEl) : idOrEl;
    if (m) m.style.display = 'none';
    if (_modalKeyHandler) { document.removeEventListener('keydown', _modalKeyHandler); _modalKeyHandler = null; }
    if (_modalPreviousFocus && typeof _modalPreviousFocus.focus === 'function') {
        _modalPreviousFocus.focus();
        _modalPreviousFocus = null;
    }
    releaseScrollIfClean();
}

function isAuthDeepLinkHash(hash = window.location.hash) {
    const name = String(hash || '').replace(/^#/, '').split('?')[0].toLowerCase();
    return ['auth', 'signin', 'login', 'signup', 'register'].includes(name) ? name : '';
}

function openAuthFromHash() {
    const authHash = isAuthDeepLinkHash();
    if (!authHash) return false;
    configureAcquisitionAuthSurface(safeAcquisitionIntent(), authHash);
    revealLandingSupportHost();
    clearAuthError();
    openAuthModal('auth-modal');
    initializeFirebase({ silent: true });
    const focusId = (authHash === 'signup' || authHash === 'register') ? 'auth-name' : 'auth-email';
    setTimeout(() => { document.getElementById(focusId)?.focus(); }, 0);
    return true;
}

// Unified post-auth redirects. login/signup/Google all land on the real
// SPA dashboard; logout returns to the marketing/signin landing.
const AUTH_LANDING_URL   = '/index.html';
let publicPracticeIntentApi = null;

function safeAcquisitionIntent() {
    try {
        const params = new URLSearchParams(window.location.search);
        if (params.get('entry') !== 'onboarding') return null;
        const requestedTarget = String(params.get('target') || '').toLowerCase();
        const supported = new Set(window.HablaLocale?.SUPPORTED_LANGS || []);
        return {
            entry: 'onboarding',
            target: supported.has(requestedTarget) ? requestedTarget : '',
            lang: supported.has(params.get('lang')) ? params.get('lang') : '',
            practice: /^[a-z0-9][a-z0-9-]{0,79}$/.test(params.get('practice') || '') ? params.get('practice') : '',
        };
    } catch {
        return null;
    }
}

const ACQUISITION_LANGUAGE_NAMES = Object.freeze({
    es: 'Spanish', en: 'English', pt: 'Portuguese', fr: 'French', it: 'Italian', de: 'German',
    ja: 'Japanese', zh: 'Mandarin', ko: 'Korean', ar: 'Arabic', hi: 'Hindi', nl: 'Dutch',
    pl: 'Polish', tr: 'Turkish', id: 'Indonesian', ru: 'Russian',
});

function configureAcquisitionAuthSurface(intent, authHash = '') {
    const acquisition = intent?.entry === 'onboarding' && ['signup', 'register'].includes(authHash);
    document.querySelectorAll('[data-acquisition-auth]').forEach((element) => { element.hidden = !acquisition; });
    const nameGroup = document.getElementById('auth-name')?.closest('.form-group');
    if (nameGroup) nameGroup.hidden = acquisition;
    const signup = document.getElementById('auth-signup-btn');
    const signin = document.getElementById('auth-signin-btn');
    if (signup) {
        signup.classList.toggle('primary', acquisition);
        signup.classList.toggle('secondary', !acquisition);
        signup.textContent = getTr('signupButton') || 'Sign Up';
    }
    if (signin) {
        signin.classList.toggle('primary', !acquisition);
        signin.classList.toggle('secondary', acquisition);
    }
    const language = document.querySelector('[data-acquisition-language]');
    if (language) {
        let label = ACQUISITION_LANGUAGE_NAMES[intent?.target] || '';
        try { if (intent?.target) label = new Intl.DisplayNames([getCurrentLang()], { type: 'language' }).of(intent.target); } catch {}
        language.textContent = label;
        language.hidden = !label;
    }
}

function authenticatedDestination() {
    const intent = safeAcquisitionIntent();
    const displayLocale = window.HablaLocale.resolveLanguage();
    const displaySearch = '?lang=' + encodeURIComponent(displayLocale);
    if (!intent) return '/app.html' + displaySearch + '#today';
    const params = new URLSearchParams();
    if (intent.target) params.set('target', intent.target);
    const practice = publicPracticeIntentApi
        ? publicPracticeIntentApi.getPendingPublicPracticeIntent()?.id
        : intent.practice;
    if (practice) params.set('practice', practice);
    return '/app.html' + displaySearch + '#onboarding' + (params.size ? '?' + params.toString() : '');
}

function redirectToDashboard({ allowUnverified = false } = {}) {
    if (!allowUnverified && requiresAccountEmailVerification(auth?.currentUser)) {
        showAccountEmailVerification(auth.currentUser);
        return;
    }
    clearBodyScrollLocks();
    window.location.href = authenticatedDestination();
}
function redirectToLanding()   { clearBodyScrollLocks(); window.location.href = AUTH_LANDING_URL; }

const LANDING_LANGS = window.HablaLocale.SUPPORTED_LANGS.slice();
const landingI18nCache = Object.create(null);
const landingI18nLoading = Object.create(null);
const FIREBASE_SDK_SCRIPTS = [
    { id: 'habla-firebase-app-compat', src: 'https://www.gstatic.com/firebasejs/9.6.0/firebase-app-compat.js' },
    { id: 'habla-firebase-auth-compat', src: 'https://www.gstatic.com/firebasejs/9.6.0/firebase-auth-compat.js' },
];
const LANDING_GA_ID = 'G-F084C7YSJJ';
let _firebaseSdkPromise = null;
let _firebaseInitPromise = null;
let _firebaseWarmupScheduled = false;
let _landingGaPromise = null;
let _landingGaWarmupScheduled = false;
const _pendingLandingGaEvents = [];
let _landingDeliveryQueue = null;
let _landingDeliveryTimer = null;
let _landingDeliveryFlushing = false;

function normalizeLandingLang(lang, fallback = 'es') {
    return window.HablaLocale.normalize(lang, fallback);
}

function getStoredLandingLang() {
    return window.HablaLocale.resolveLanguage();
}

function applyLandingLangMetadata(lang) {
    return window.HablaLocale.applyToDocument(lang);
}

function runLandingIdleTask(fn, timeout = 2500) {
    const run = () => {
        try { fn(); } catch (err) { dbgWarn('[landing-idle]', err); }
    };
    if (typeof window.requestIdleCallback === 'function') {
        window.requestIdleCallback(run, { timeout });
    } else {
        window.setTimeout(run, timeout);
    }
}

function scheduleLandingIdleTask(fn, delayMs = 1800, timeout = 2500) {
    window.setTimeout(() => runLandingIdleTask(fn, timeout), delayMs);
}

function scheduleLandingPostLoadIdleTask(fn, delayMs = 1800, timeout = 2500) {
    const schedule = () => scheduleLandingIdleTask(fn, delayMs, timeout);
    if (document.readyState === 'complete') {
        schedule();
    } else {
        window.addEventListener('load', schedule, { once: true });
    }
}

function loadDeferredScript({ id, src, async = false }) {
    const existing = document.getElementById(id);
    if (existing?.dataset.loaded === 'true') return Promise.resolve(true);
    if (existing?.dataset.loading === 'true') {
        return new Promise((resolve, reject) => {
            existing.addEventListener('load', () => resolve(true), { once: true });
            existing.addEventListener('error', () => reject(new Error(`script_load_failed:${id}`)), { once: true });
        });
    }

    return new Promise((resolve, reject) => {
        const script = existing || document.createElement('script');
        script.id = id;
        script.src = src;
        script.async = async;
        script.dataset.loading = 'true';
        script.addEventListener('load', () => {
            script.dataset.loaded = 'true';
            script.dataset.loading = 'false';
            resolve(true);
        }, { once: true });
        script.addEventListener('error', () => {
            script.dataset.loading = 'false';
            reject(new Error(`script_load_failed:${id}`));
        }, { once: true });
        if (!existing) document.head.appendChild(script);
    });
}

function loadFirebaseSdk() {
    if (typeof firebase !== 'undefined' && firebase.auth) return Promise.resolve(true);
    if (!_firebaseSdkPromise) {
        _firebaseSdkPromise = fetch('/asset-manifest.json', { cache: 'no-cache' })
            .then((response) => response.ok ? response.json() : null)
            .catch(() => null)
            .then((manifest) => manifest?.landingFirebaseJs
                ? loadDeferredScript({ id: 'habla-firebase-local', src: manifest.landingFirebaseJs })
                : FIREBASE_SDK_SCRIPTS.reduce((chain, script) => chain.then(() => loadDeferredScript(script)), Promise.resolve()))
            .then(() => true)
            .catch((err) => {
                _firebaseSdkPromise = null;
                throw err;
            });
    }
    return _firebaseSdkPromise;
}

function scheduleFirebaseWarmup() {
    if (_firebaseWarmupScheduled || auth) return;
    _firebaseWarmupScheduled = true;
    scheduleLandingPostLoadIdleTask(() => { initializeFirebase({ silent: true }); }, 2600, 4000);
}

function flattenLandingDict(obj, prefix = '', out = {}) {
    Object.entries(obj || {}).forEach(([key, value]) => {
        const next = prefix ? `${prefix}.${key}` : key;
        if (value && typeof value === 'object' && !Array.isArray(value)) {
            flattenLandingDict(value, next, out);
        } else if (typeof value === 'string') {
            out[next] = value;
        }
    });
    return out;
}

async function loadLandingDict(lang) {
    const code = normalizeLandingLang(lang, 'en');
    if (landingI18nCache[code]) return landingI18nCache[code];
    if (landingI18nLoading[code]) return landingI18nLoading[code];
    landingI18nLoading[code] = fetch(`/i18n/landing/${code}.json`, { cache: 'no-cache' })
        .then((res) => {
            if (!res.ok) return fetch(`/i18n/${code}.json`, { cache: 'no-cache' });
            return res;
        })
        .then((res) => {
            if (!res.ok) throw new Error('landing_i18n_load_failed');
            return res.json();
        })
        .then((json) => {
            landingI18nCache[code] = flattenLandingDict(json);
            return landingI18nCache[code];
        })
        .catch((err) => {
            console.warn('[landing-i18n] load failed', code, err?.message || err);
            return null;
        })
        .finally(() => {
            delete landingI18nLoading[code];
        });
    return landingI18nLoading[code];
}

function applyLandingTranslations(lang, root = document) {
    root.querySelectorAll('[data-i18n], [data-i18n-aria], [data-i18n-alt], [data-llm-prompt-i18n]').forEach((el) => translateElement(el, lang));
    updateThemeIcon();
    scheduleHeroWordRotatorSync();
}

async function refreshLandingTranslations(lang) {
    const code = normalizeLandingLang(lang, getStoredLandingLang());
    await loadLandingDict(code);
    applyLandingTranslations(code);
    configureAcquisitionAuthSurface(safeAcquisitionIntent(), String(window.location.hash || '').slice(1));
    updateLanguageFlags();
    scheduleHeroWordRotatorSync();
}

let _landingAuthObserverBound = false;

function applyAuthHeaderState(signedIn) {
    document.querySelectorAll('[data-show-when="signed-in"]').forEach(el => {
        el.hidden = !signedIn;
    });
    document.querySelectorAll('[data-show-when="signed-out"]').forEach(el => {
        el.hidden = !!signedIn;
    });
    // Reveal both groups now that we know which to show.
    document.body.classList.remove('auth-state-pending');
}

function handleLandingAuthState(user) {
    applyAuthHeaderState(!!user);
    if (user) {
        restorePendingLandingSignup(user);
        // Signed-in users on the marketing page get bounced straight
        // to the SPA. The legacy showDashboard() shell flickered for
        // ~200ms before this redirect fired; that markup + CSS is now
        // removed (the SPA at /app.html is the single source of truth).
        syncLandingProfile(user);
        settleLandingAuthenticatedUser(user).catch(() => {
            showLandingToast(verificationCopy('checkFailed'), 'error', { duration: 6000 });
        });
    } else {
        window.HablaAcquisition?.clearPendingSignup();
    }
}

function wireLandingAuthObserver() {
    if (!auth || _landingAuthObserverBound) return false;
    _landingAuthObserverBound = true;
    auth.onAuthStateChanged(handleLandingAuthState);
    resolvePendingGoogleRedirect();
    return true;
}

// Recover from bfcache restores that land with body.overflow:hidden but no
// visible modal — would otherwise lock clicks on the restored page.
window.addEventListener('pageshow', releaseScrollIfClean);
window.addEventListener('hashchange', releaseScrollIfClean);
window.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') releaseScrollIfClean();
});
window.addEventListener('resize', () => {
    // Menu visibility and background inertness have one owner below.
    releaseScrollIfClean();
});

// Legacy source dictionaries retained temporarily for source-history parity.
// They are deliberately unreachable and tree-shaken from production; compact
// per-locale JSON is authoritative and the HTML itself is the English fallback.
const translations = {
    es: {
        // Accessibility
        skipToMain: "Saltar al contenido principal",
        // Promotional banner
        promoMessage: "Práctica con IA gratis en un idioma · Sin tarjeta",
        languageLabel: "Idioma:",
        currencyLabel: "Moneda:",
        
        // Intro page
        introTitle: "Domina idiomas conversando con IA",
        introSubtitle: "Practica 16 idiomas - inglés, español, portugués, francés, italiano, alemán, japonés, mandarín, coreano, árabe, hindi, neerlandés, polaco, turco, indonesio y ruso - 24/7 con nuestro tutor de IA",
        introFeature1: "IA adaptativa",
        introFeature2: "Disponible 24/7", 
        introFeature3: "Reconocimiento de voz",
        introChat1: "¡Hola! ¿Cómo estás hoy?",
        introChat2: "¡Muy bien! Quiero practicar inglés",
        introChat3: "¡Perfecto! Empecemos con una conversación básica...",
        introStartBtn: "Comenzar ahora",
        introNote: "Práctica con IA gratis en un idioma • Sin tarjeta de crédito",
        settingsTitle: "Configuración",
        
        // Instructions
        instructionsTitle: "Cómo Comprar y Acceder",
        instructionsSubtitle: "Sigue estos pasos simples para comenzar tu viaje de aprendizaje",
        step1Title: "1. Crea tu cuenta",
        step1Desc: "Regístrate gratis con tu correo o con Google. No se requiere tarjeta para tu idioma elegido.",
        step2Title: "2. Elige tu idioma",
        step2Desc: "Selecciona uno de los 16 idiomas que mejor se ajuste a tus metas",
        step3Title: "3. Empieza a hablar",
        step3Desc: "Conversa con HablaYa AI — voz o texto, cuando quieras.",
        step4Title: "4. Sigue progresando",
        step4Desc: "Usa las herramientas de práctica con IA en tu idioma elegido y mejora cada día.",
        
        heroTitle: "Fluidez al Alcance de tu Mano",
        heroSubtitle: "Practica voz y texto con IA en 16 idiomas.",
        getAccess: "Comenzar Ahora",
        tryNow: "Probar Ahora",
        features: "Características",
        pricing: "Acceso gratis",
        testimonials: "Modos",
        toggleLang: "Cambiar a Inglés",
        demoTitle: "Habla con HablaYa!",
        demoSubtitle: "Prueba nuestro chatbot de IA en todos los idiomas",
        englishVersion: "Versión en Inglés",
        englishDesc: "Practica tu inglés con nuestro tutor de IA",
        tryEnglish: "Probar Inglés",
        spanishVersion: "Versión en Español",
        spanishDesc: "Practica tu español con nuestro tutor de IA",
        trySpanish: "Probar español",
        portugueseVersion: "Versión en Portugués",
        portugueseDesc: "Practica tu portugués con nuestro tutor de IA",
        tryPortuguese: "Probar Portugués",
        featuresSubtitle: "POR QUÉ HABLAYA",
        featuresTitle: "Tu Asistente de Idiomas con IA",
        feature1Title: "IA Inteligente",
        feature1Desc: "IA adaptativa que aprende tu nivel y personaliza conversaciones",
        feature2Title: "Diálogos Reales",
        feature2Desc: "Practica conversaciones prácticas que realmente usarás",
        feature3Title: "Siempre Disponible",
        feature3Desc: "Practica cuando te inspire, de día o de noche",
        feature4Title: "Retroalimentación Instantánea",
        feature4Desc: "Correcciones en tiempo real de pronunciación y gramática",
        pricingSubtitle: "ACCESO GRATIS",
        pricingTitle: "Acceso gratis y claro",
        pricingDescription: "La práctica con IA es gratis en un idioma objetivo. Una contribución única de US$1+ desbloquea el cambio de esas herramientas entre los 16 idiomas.",
        freeTrial: "Gratis en un idioma objetivo",
        freeTrialPlan: "Práctica con IA incluida",
        freeTrialSubtitle: "Sin tarjeta • Sin suscripción",
        startFreeTrial: "Empezar gratis",
        trialNote: "Sin tarjeta para el acceso gratis. Contribución única opcional para cambiar de idioma.",
        annualPlan: "Plan Anual",
        monthlyPlan: "Apoyo único",
        perYear: "por año",
        perMonth: "por mes",
        save10: "Sin suscripción",
        priceFeature1: "Práctica de voz y texto",
        priceFeature2: "Respuestas de IA avanzada",
        priceFeature3: "Reconocimiento de Voz y Texto",
        priceFeature4: "Herramientas centrales de aprendizaje",
        priceFeature5: "Practica donde sea, cuando quieras",
        priceFeature6: "Analíticas avanzadas",
        buyNow: "Obtener",
        moneyBack: "Sin suscripciones ni pruebas",
        testimonialsSubtitle: "MODOS DE PRÁCTICA",
        testimonialsTitle: "Qué puedes practicar",
        testimonial1: "Empieza con una conversación corta ajustada a tu nivel.",
        testimonial2: "Guarda vocabulario útil y repásalo con repetición espaciada.",
        testimonial3: "Cambia entre texto y voz cuando quieras practicar de otra forma.",
        finalCtaTitle: "¿Listo para Transformar tus Habilidades Lingüísticas?",
        finalCtaSubtitle: "Empieza una conversación real con HablaYa AI: la práctica de voz y texto es gratis en tu idioma elegido.",
        quickLinks: "Enlaces Rápidos",
        company: "Empresa",
        aboutUs: "Nosotros",
        privacy: "Privacidad",
        terms: "Términos",
        footerAbout: "Dominio de idiomas con IA por LearnWG",
        copyright: "© 2025 Learn WG. Todos los derechos reservados.",
        aboutTitle: "Sobre LearnWG",
        aboutText: "LearnWG es una compañía de tecnología educativa que crea soluciones innovadoras para el aprendizaje de idiomas potenciadas por inteligencia artificial.",
        privacyTitle: "Política de Privacidad",
        privacyText: "Respetamos tu privacidad. Tus datos se cifran y usan solo para mejorar tu experiencia. Nunca vendemos o compartimos tu información sin consentimiento explícito.",
        termsTitle: "Términos de Servicio",
        termsText: "Al acceder a HablaYa!, aceptas nuestros términos. La práctica con IA es gratis en un idioma; una contribución única de US$1+ desbloquea el cambio de esas herramientas entre los 16.",
        locationMexico: "Ciudad de México",
        locationGuadalajara: "Guadalajara",
        locationMonterrey: "Monterrey",
        locationBrazil: "São Paulo",
        popularChoice: "Más Popular",
        liveChat: "Chat en Vivo",
        loginTitle: "Iniciar sesión",
        emailLabel: "Correo electrónico",
        passwordLabel: "Contraseña",
        loginButton: "Iniciar sesión",
        noAccount: "¿No tienes cuenta?",
        signupTitle: "Crear Cuenta",
        nameLabel: "Nombre",
        signupButton: "Registrarse",
        haveAccount: "¿Ya tienes cuenta?",
        googleSignIn: "Continuar con Google",
        googleSignInPerk: "Práctica con IA gratis en un idioma — sin tarjeta",
        orWith: "o",
        emailTrialNote: "La práctica con IA es gratis en un idioma objetivo. Una aportación única de US$1 o más desbloquea el cambio de esas herramientas entre los 16 idiomas. No hay suscripciones ni pruebas.",
        supportHablaYaCta: "Apoya HablaYa!",
        supportHablaYaNote: "HablaYa sigue siendo gratuito gracias a donaciones opcionales.",
        googleLinkPromptTitle: "Vincula tu cuenta de Google",
        googleLinkPromptBody: "Ya existe una cuenta con <strong>{email}</strong>. Inicia sesión con tu contraseña y la vincularemos a tu cuenta de Google.",
        googleLinkSuccess: "¡Listo! Tu cuenta de Google está vinculada.",
        googleLinkError: "No pudimos vincular tu cuenta de Google. Inténtalo otra vez.",
        googleSignInError: "No pudimos iniciar sesión con Google. Inténtalo otra vez.",
        // Friendly auth error messages
        authErrEmailInUse: "Ya existe una cuenta con este correo. Inicia sesión.",
        authErrInvalidEmail: "Ese correo no se ve bien. Revísalo e inténtalo otra vez.",
        authErrWeakPassword: "Tu contraseña es muy corta. Usa al menos 6 caracteres.",
        authErrWrongPassword: "Correo o contraseña incorrectos.",
        authErrUserNotFound: "No encontramos una cuenta con ese correo.",
        authErrUserDisabled: "Esta cuenta está deshabilitada. Contáctanos.",
        authErrTooManyRequests: "Demasiados intentos. Espera un momento e inténtalo de nuevo.",
        authErrNetwork: "Sin conexión. Revisa tu internet e inténtalo de nuevo.",
        authErrPopupBlocked: "Tu navegador bloqueó la ventana emergente. Permítela e inténtalo de nuevo.",
        authErrCancelled: "Inicio de sesión cancelado.",
        authErrUnauthorizedDomain: "Este dominio no está autorizado para iniciar sesión. Avísanos para resolverlo.",
        authErrOperationNotAllowed: "Este método de inicio de sesión está deshabilitado. Intenta con correo y contraseña.",
        authErrGeneric: "Algo salió mal. Inténtalo de nuevo.",
        // Auth status / success
        authSigningIn: "Iniciando sesión…",
        authCreatingAccount: "Creando cuenta…",
        authSending: "Enviando…",
        authSigningOut: "Cerrando sesión…",
        authWelcome: "¡Bienvenido a HablaYa!",
        authWelcomeBack: "¡Bienvenido de vuelta!",
        authSignedOut: "Cerraste sesión.",
        authProfileSyncFailed: "Iniciaste sesión, pero no pudimos sincronizar tu perfil. Algunas funciones pueden requerir recargar.",
        authSignupSyncFailed: "Cuenta creada, pero no pudimos guardar tu perfil. Recarga después de iniciar sesión.",
        authResetSent: "Te enviamos un enlace para restablecer tu contraseña. Revisa tu bandeja de entrada.",
        // Unified auth modal
        authContinueTitle: "Inicia sesión o crea tu cuenta",
        authNameOptional: "Nombre (solo si creas una cuenta)",
        authNoAccountHint: "No encontramos una cuenta con ese correo. Toca 'Registrarse' para crear una.",
        authAccountExistsHint: "Ya existe una cuenta con ese correo. Toca 'Iniciar sesión' para entrar.",
        authErrNameRequired: "Escribe tu nombre para crear una cuenta.",
        authErrMissingFields: "Correo y contraseña son obligatorios.",
        // Forgot password
        forgotPassword: "¿Olvidaste tu contraseña?",
        forgotPasswordTitle: "Restablecer contraseña",
        forgotPasswordBody: "Escribe tu correo y te enviaremos un enlace para crear una contraseña nueva.",
        forgotPasswordSendBtn: "Enviar enlace",
        forgotPasswordBackToLogin: "← Volver a iniciar sesión",
        // Password visibility
        passwordShow: "Mostrar contraseña",
        passwordHide: "Ocultar contraseña",
        // Header CTA when signed-in
        openApp: "Abrir app",
        dashboardTitle: "Tu panel de aprendizaje",
        englishSessions: "Sesiones en inglés",
        spanishSessions: "Sesiones en español",
        portugueseSessions: "Sesiones en portugués",
        totalSessions: "Sesiones totales",
        currentLevel: "Nivel actual",
        startSession: "Iniciar nueva sesión",
        logoutButton: "Cerrar sesión",
        startChatbot: "Iniciar Tutor de Idiomas",
        selectLanguage: "Seleccionar idioma para practicar",
        
        // Footer
        'footerPrivacy': 'Privacidad',
        'footerTerms': 'Términos',
        'footerContact': 'Contacto',
        'footerCopyright': '© 2024 HablaYa! Todos los derechos reservados.',

        // Landing redesign
        navBadge: "IA",
        navLanguages: "Idiomas",
        navHow: "Cómo funciona",
        navDifference: "¿Por qué HablaYa?",
        navFaq: "Preguntas frecuentes",
        heroEyebrow: "Motor adaptativo de fluidez con IA · Conversación primero",
        heroLine1: "Práctica oral gratis con IA",
        heroLine2: "para",
        rotator1: "viajar.",
        rotator2: "el trabajo.",
        rotator3: "exámenes.",
        rotator4: "la vida diaria.",
        rotator5: "ganar confianza.",
        heroSubtitle2026: "Habla cada día con HablaYa AI: un tutor gratis de conversación por voz y texto en 16 idiomas que se adapta a tu nivel, tus metas y tus errores. Practica situaciones reales, guarda vocabulario útil, mide tu progreso y recibe feedback de pronunciación de Intro - CEFR A0 a Advanced - CEFR C2 en cualquier dispositivo.",
        getAccess2026: "Empieza a practicar gratis",
        watchDemo: "Ver cómo funciona",
        trust1: "Sin tarjeta de crédito",
        trust2: "16 idiomas",
        trust3: "Práctica con IA en un idioma",
        trust4: "Voz + texto",
        trust5: "Vocabulario guardado",
        trust6: "Rachas + árbol de habilidades",
        tutorName: "Tutor de HablaYa!",
        liveNow: "En vivo · adaptándose a tu nivel",
        heroChat1: "¿Listo para una sesión de 5 minutos? Cuéntame sobre tu fin de semana.",
        heroChat2: "Fui de excursión… ¿cómo se dice \"vista\" en inglés?",
        heroChat3: "<strong>\"View\"</strong> — prueba: \"The view from the top was incredible.\"",
        chatPlaceholder: "Escribe o habla en cualquier idioma…",
        floater1: "Feedback de pronunciación",
        floater2: "Rachas de práctica",
        stat1: "Modos de práctica",
        stat2: "Idiomas",
        stat3: "Cada nivel",
        stat4: "Siempre activo",
        stat5: "Sin suscripción",
        trustStrip: "16 idiomas · Voz + texto · Vocabulario guardado · Feedback de pronunciación · Sin tarjeta",

        languagesSubtitle: "16 IDIOMAS · UN TUTOR",
        languagesTitle: "Elige tu próximo idioma. Háblalo esta semana.",
        languagesDesc: "Cada idioma usa un tutor de IA afinado a la gramática, los modismos y el contexto cultural de ese idioma — y se adapta a tus metas y horarios.",
        startNow: "Empezar ahora",
        popular: "Popular",
        langEnMeta: "Negocios · Viajes · Exámenes",
        langEnLine: "\"Vamos a clavar tu entrevista del lunes.\"",
        langEsMeta: "LatAm · España · Conversación",
        langEsLine: "\"Pidamos un café como un local.\"",
        langPtMeta: "Brasil · Portugal",
        langPtLine: "\"Vamos a charlar como cariocas.\"",
        langFrMeta: "París · Quebec · África",
        langFrLine: "\"¿Empezamos con un café noir?\"",
        langItMeta: "Roma · Milán · Cocina",
        langItLine: "\"¡Vamos, pidamos como romanos!\"",
        moreSoon: "Práctica con IA en los 16 idiomas",
        moreSoonMeta: "Nuevos: hindi, neerlandés, polaco, turco, indonesio y ruso",
        moreSoonLine: "\"Elige cualquier idioma compatible y empieza a practicar ahora.\"",
        joinWaitlist: "Empezar a practicar",

        howSubtitle: "CÓMO FUNCIONA",
        howTitle: "Un tutor con IA que aprende <em>de ti</em>.",
        howDesc: "Tres pasos. Elige una meta, empieza una conversación real y conserva las palabras que sí necesitas.",
        how1Title: "Cuéntanos tu meta en 30 segundos",
        how1Desc: "Viajes, trabajo, examen, romance, mudarte al extranjero — elige lo que importa. Diseñamos tu plan personalizado al instante.",
        goalTravel: "Viajar",
        goalWork: "Trabajo",
        goalExam: "Examen",
        goalChat: "Conversación",
        how2Title: "Ten conversaciones reales",
        how2Desc: "Voz o texto. Simula una entrevista, pide café en Roma, debate filosofía — cada respuesta se corrige al vuelo.",
        how3Title: "Mira subir tu nivel",
        how3Desc: "La puntuación de habilidades se actualiza de Intro A0 a Advanced C2. Consulta pronunciación, gramática y vocabulario en tiempo real.",
        how4Title: "Privado por diseño",
        how4Desc: "Tus conversaciones son tuyas. Cifradas, nunca vendidas, eliminables con un toque.",
        how5Title: "Funciona en cualquier dispositivo",
        how5Desc: "Corre en cualquier navegador moderno — celular, tableta, laptop. Instálala como Aplicación Web Progresiva (PWA) para una experiencia tipo app. Tu progreso se sincroniza entre dispositivos.",

        faqSubtitle: "PREGUNTAS",
        faqTitle: "Todo lo que querías preguntar",
        faqDesc: "Respuestas claras. Si no está aquí, el tutor de IA puede responderte en cuanto te registres.",
        faq1Q: "¿En qué se diferencia de Duolingo?",
        faq1A: "HablaYa! gira en torno a la conversación real, no a tarjetas con puntos. La IA escucha, responde, corrige tus errores en contexto y se adapta a <em>tus</em> metas — no a un árbol de lecciones fijo.",
        faq2Q: "¿Necesito micrófono?",
        faq2A: "No. Escribe o habla — los dos modos funcionan. El modo de voz desbloquea la calificación de pronunciación, pero puedes practicar gramática y vocabulario solo con texto.",
        faq3Q: "¿Funciona para principiantes absolutos?",
        faq3A: "Sí. El tutor puede empezar en Intro - CEFR A0 si eres principiante absoluto y te deja mezclar tu idioma materno para las explicaciones, y poco a poco te lleva al idioma que aprendes.",
        faq4Q: "¿Cuánto cuesta HablaYa?",
        faq4A: "La práctica con IA es gratis en un idioma objetivo. Una contribución única de US$1+ desbloquea el cambio de esas herramientas entre los 16 idiomas. No hay suscripciones ni pruebas.",
        faq5Q: "¿Mis datos están seguros?",
        faq5A: "Las conversaciones están cifradas en tránsito y en reposo. Nunca vendemos tu información y puedes borrar tu historial cuando quieras desde ajustes.",
        faq6Q: "¿Me ayuda a aprobar un examen (TOEFL, IELTS, DELE)?",
        faq6A: "Por supuesto. Elige \"Examen\" como meta en el onboarding y el tutor cambia a ejercicios estilo examen al nivel CEFR que necesites.",
        faqCatchQ: "¿Por qué HablaYa es gratis? ¿Cuál es la trampa?",
        faqCatchA: "Sin trampa. HablaYa lo financia LearnWG para que la fluidez llegue a quien el dinero no alcanza. Hay topes diarios del lado del servidor como guardas silenciosos contra el abuso para que una sola cuenta no consuma todo el presupuesto de IA. Están pensados para el uso normal de aprendizaje y nunca aparecen como invitación a pagar.",

        // 2026 comparison block — old way vs HablaYa AI
        "difference.eyebrow": "POR QUÉ HABLAYA",
        "difference.title": "Hecho para conversar, no para tarjetas.",
        "difference.lead": "La mayoría de las apps de idiomas vienen de la era de las tarjetas gamificadas. HablaYa se construyó para la forma en que los humanos realmente aprendemos un idioma: hablándolo.",
        "difference.oldTag": "LA ERA GAMIFICADA",
        "difference.oldTitle": "El método viejo",
        "difference.old1": "Árboles de lecciones fijos que tienes que moler.",
        "difference.old2": "Tarjetas que repiten palabras que ya sabes.",
        "difference.old3": "Las rachas te intimidan, los corazones te castigan por errar.",
        "difference.old4": "La conversación real se esconde detrás de un muro de pago en Basic - CEFR A2.",
        "difference.old5": "El feedback de pronunciación es una palomita verde.",
        "difference.newTag": "HABLAYA AI · 2026",
        "difference.newTitle": "HablaYa",
        "difference.new1": "Conversación abierta que se adapta a tu meta — viaje, trabajo, examen.",
        "difference.new2": "Repetición espaciada solo en las palabras en las que <em>tú</em> tropezaste.",
        "difference.new3": "Las rachas celebran; los errores son guiños, nunca castigos.",
        "difference.new4": "Voz, plan, modo examen y práctica central están abiertos para cada estudiante.",
        "difference.new5": "Puntuación de pronunciación en tiempo real — ve <em>cuál</em> sonido, no solo aprobado/reprobado.",

        finalEyebrow: "EMPIEZA HOY",
        finalCtaTitle2026: "Empieza con una conversación real.",
        seePlans: "Ver acceso gratis",
        ctaFine: "Práctica con IA gratis en un idioma · Sin tarjeta",

        footerLearn: "Aprender",
        footerCommunity: "Comunidad",
        footerAbout2026: "Fluidez con IA por LearnWG. Diseñado para la forma en que los humanos aprenden idiomas hoy.",
        footerLearnwgAside: "LearnWG es el equipo detrás de HablaYa.",
        copyright2026: "© 2026 LearnWG. Hecho con cariño en Ciudad de México. Todos los derechos reservados."
    },
    en: {
        // Accessibility
        skipToMain: "Skip to main content",
        // Promotional banner
        promoMessage: "AI practice free in one language · No card",
        languageLabel: "Language:",
        currencyLabel: "Currency:",
        
        // Intro page
        introTitle: "Master languages by conversing with AI",
        introSubtitle: "Practice 16 languages — English, Spanish, Portuguese, French, Italian, German, Japanese, Mandarin, Korean, Arabic, Hindi, Dutch, Polish, Turkish, Indonesian and Russian — 24/7 with our AI tutor",
        introFeature1: "Adaptive AI",
        introFeature2: "Always Available", 
        introFeature3: "Speech Recognition",
        introChat1: "Hi! How are you today?",
        introChat2: "Great! I want to practice English",
        introChat3: "Perfect! Let's start with a basic conversation...",
        introStartBtn: "Get Started",
        introNote: "AI practice free in one language • No credit card",
        settingsTitle: "Settings",
        
        // Instructions
        instructionsTitle: "How to Buy and Access",
        instructionsSubtitle: "Follow these simple steps to start your learning journey",
        step1Title: "1. Create your account",
        step1Desc: "Sign up free with email or Google. No card is required for your selected language.",
        step2Title: "2. Pick your language",
        step2Desc: "Choose from 16 languages that match your goals",
        step3Title: "3. Start talking",
        step3Desc: "Chat with HablaYa AI — voice or text, whenever you want.",
        step4Title: "4. Keep growing",
        step4Desc: "Use the AI practice tools in your selected language and keep improving.",
        
        heroTitle: "Fluency at Your Fingertips",
        heroSubtitle: "Practice voice and text with AI in 16 languages.",
        getAccess: "Get Started",
        tryNow: "Try Now",
        features: "Features",
        pricing: "Free access",
        testimonials: "Modes",
        toggleLang: "Switch to Spanish",
        demoTitle: "Speak with HablaYa!",
        demoSubtitle: "Try our AI chatbot in all languages",
        englishVersion: "English Version",
        englishDesc: "Practice your English with our AI tutor",
        tryEnglish: "Try English Version",
        spanishVersion: "Spanish Version",
        spanishDesc: "Practice your Spanish with our AI tutor",
        trySpanish: "Try Spanish Version",
        portugueseVersion: "Portuguese Version",
        portugueseDesc: "Practice your Portuguese with our AI tutor",
        tryPortuguese: "Try Portuguese Version",
        featuresSubtitle: "WHY HABLAYA",
        featuresTitle: "Your Personal AI Language Partner",
        feature1Title: "Smart AI Tutor",
        feature1Desc: "Adaptive AI that learns your level and personalizes conversations",
        feature2Title: "Real Dialogues",
        feature2Desc: "Practice practical conversations you'll actually use",
        feature3Title: "Always Available",
        feature3Desc: "Practice whenever inspiration strikes, day or night",
        feature4Title: "Instant Feedback",
        feature4Desc: "Real-time corrections on pronunciation and grammar",
        pricingSubtitle: "FREE ACCESS",
        pricingTitle: "Clear free access",
        pricingDescription: "AI practice is free in one target language. A one-time US$1+ supporter contribution unlocks switching those practice tools among all 16 languages.",
        freeTrial: "Free in one target language",
        freeTrialPlan: "AI practice included",
        freeTrialSubtitle: "No card • No subscription",
        startFreeTrial: "Start free",
        trialNote: "No card for free access. Optional one-time contribution to switch languages.",
        annualPlan: "AI practice tools",
        monthlyPlan: "One-time support",
        perYear: "per year",
        perMonth: "per month",
        save10: "No subscription",
        priceFeature1: "Voice and text practice",
        priceFeature2: "Advanced AI responses",
        priceFeature3: "Speech Recognition Technology",
        priceFeature4: "Core learning tools",
        priceFeature5: "Practice anytime, anywhere",
        priceFeature6: "Advanced analytics",
        buyNow: "Get",
        moneyBack: "No subscriptions or trials",
        testimonialsSubtitle: "PRACTICE MODES",
        testimonialsTitle: "What you can practice",
        testimonial1: "Start with a short conversation matched to your level.",
        testimonial2: "Save useful vocabulary and review it with spaced repetition.",
        testimonial3: "Switch between text and voice when you want a different practice mode.",
        finalCtaTitle: "Ready to Transform Your Language Skills?",
        finalCtaSubtitle: "Start a real conversation with HablaYa AI: voice and text practice is free in your selected language.",
        quickLinks: "Quick Links",
        company: "Company",
        aboutUs: "About Us",
        privacy: "Privacy",
        terms: "Terms",
        footerAbout: "AI-powered language mastery by LearnWG",
        copyright: "© 2025 Learn WG. All rights reserved.",
        aboutTitle: "About LearnWG",
        aboutText: "LearnWG is an innovative edtech company creating AI-powered language learning solutions that make mastering new languages accessible, effective, and enjoyable for everyone.",
        privacyTitle: "Privacy Policy",
        privacyText: "We prioritize your privacy. Your data is encrypted and used solely to enhance your learning experience. We never sell or share your information with third parties without explicit consent.",
        termsTitle: "Terms of Service",
        termsText: "By accessing HablaYa!, you agree to our terms. AI practice is free in one language; a one-time US$1+ contribution unlocks switching those practice tools among all 16.",
        locationMexico: "Mexico City",
        locationGuadalajara: "Guadalajara",
        locationMonterrey: "Monterrey",
        locationBrazil: "São Paulo",
        popularChoice: "Most Popular",
        liveChat: "Live Conversation",
        loginTitle: "Log In",
        emailLabel: "Email",
        passwordLabel: "Password",
        loginButton: "Log In",
        noAccount: "Don't have an account?",
        signupTitle: "Create Account",
        nameLabel: "Name",
        signupButton: "Sign Up",
        haveAccount: "Already have an account?",
        googleSignIn: "Continue with Google",
        googleSignInPerk: "AI practice free in one language — no card",
        orWith: "or",
        emailTrialNote: "AI practice is free in one selected target language. A one-time US$1+ supporter contribution unlocks switching those practice tools among all 16 languages. There are no subscriptions or trials.",
        supportHablaYaCta: "Support HablaYa!",
        supportHablaYaNote: "HablaYa stays free through optional donations.",
        googleLinkPromptTitle: "Link your Google account",
        googleLinkPromptBody: "An account already exists for <strong>{email}</strong>. Sign in with your password and we'll link it to your Google account.",
        googleLinkSuccess: "All set! Your Google account is linked.",
        googleLinkError: "We couldn't link your Google account. Please try again.",
        googleSignInError: "We couldn't sign you in with Google. Please try again.",
        // Friendly auth error messages
        authErrEmailInUse: "An account with this email already exists. Try logging in.",
        authErrInvalidEmail: "That email doesn't look right. Please check and try again.",
        authErrWeakPassword: "Your password is too short. Use at least 6 characters.",
        authErrWrongPassword: "Wrong email or password.",
        authErrUserNotFound: "We couldn't find an account with that email.",
        authErrUserDisabled: "This account has been disabled. Please contact us.",
        authErrTooManyRequests: "Too many attempts. Please wait a moment and try again.",
        authErrNetwork: "You're offline. Check your connection and try again.",
        authErrPopupBlocked: "Your browser blocked the sign-in popup. Allow it and try again.",
        authErrCancelled: "Sign-in cancelled.",
        authErrUnauthorizedDomain: "This domain isn't authorized for sign-in. Let us know so we can fix it.",
        authErrOperationNotAllowed: "This sign-in method is disabled. Try email and password instead.",
        authErrGeneric: "Something went wrong. Please try again.",
        // Auth status / success
        authSigningIn: "Signing in…",
        authCreatingAccount: "Creating your account…",
        authSending: "Sending…",
        authSigningOut: "Signing out…",
        authWelcome: "Welcome to HablaYa!",
        authWelcomeBack: "Welcome back!",
        authSignedOut: "You're signed out.",
        authProfileSyncFailed: "Signed in, but profile sync failed. Some features may need a reload.",
        authSignupSyncFailed: "Account created, but we couldn't save your profile. Reload after signing in.",
        authResetSent: "We sent you a password reset link. Check your inbox.",
        // Unified auth modal
        authContinueTitle: "Sign in or create your account",
        authNameOptional: "Name (only for new accounts)",
        authNoAccountHint: "No account found for that email. Tap 'Sign Up' to create one.",
        authAccountExistsHint: "An account already exists for that email. Tap 'Log In' to sign in.",
        authErrNameRequired: "Please enter your name to create an account.",
        authErrMissingFields: "Email and password are required.",
        // Forgot password
        forgotPassword: "Forgot password?",
        forgotPasswordTitle: "Reset your password",
        forgotPasswordBody: "Enter your email and we'll send you a link to create a new password.",
        forgotPasswordSendBtn: "Send reset link",
        forgotPasswordBackToLogin: "← Back to log in",
        // Password visibility
        passwordShow: "Show password",
        passwordHide: "Hide password",
        // Header CTA when signed-in
        openApp: "Open app",
        dashboardTitle: "Your Learning Dashboard",
        englishSessions: "English Sessions",
        spanishSessions: "Spanish Sessions",
        portugueseSessions: "Portuguese Sessions",
        totalSessions: "Total Sessions",
        currentLevel: "Current Level",
        startSession: "Start New Session",
        logoutButton: "Log Out",
        startChatbot: "Start Language Tutor",
        selectLanguage: "Select Language to Practice",
        
        // Footer
        'footerPrivacy': 'Privacy',
        'footerTerms': 'Terms',
        'footerContact': 'Contact',
        'footerCopyright': '© 2024 HablaYa!. All rights reserved.',

        // Landing redesign
        navBadge: "AI",
        navLanguages: "Languages",
        navHow: "How it works",
        navFaq: "FAQ",
        heroEyebrow: "Adaptive AI fluency engine · Voice-first",
        heroLine1: "Free AI speaking practice",
        heroLine2: "for",
        rotator1: "travel.",
        rotator2: "work.",
        rotator3: "exams.",
        rotator4: "everyday life.",
        rotator5: "confidence.",
        heroSubtitle2026: "Practice speaking with a free AI language tutor in 16 languages. Get adaptive voice and text feedback, personalized A0–C2 goals, and no credit card.",
        getAccess2026: "Start practicing free",
        watchDemo: "See how it works",
        trust1: "No credit card",
        trust2: "16 languages",
        trust3: "AI practice in one language",
        trust4: "Voice + text",
        trust5: "Saved vocabulary",
        trust6: "Streaks + skill tree",
        tutorName: "HablaYa! Tutor",
        liveNow: "Live · adapting to your level",
        heroChat1: "Ready for a 5-minute session? Tell me about your weekend.",
        heroChat2: "I went hiking… how do I say \"vista\" in English?",
        heroChat3: "<strong>\"View\"</strong> — try: \"The view from the top was incredible.\"",
        chatPlaceholder: "Type or speak in any language…",
        floater1: "Pronunciation feedback",
        floater2: "Daily practice streaks",
        stat1: "Practice modes",
        stat2: "Languages",
        stat3: "Every level",
        stat4: "Always on",
        stat5: "No subscription",
        trustStrip: "16 languages · Voice + text · Saved vocab · Pronunciation feedback · No credit card",

        languagesSubtitle: "16 LANGUAGES · ONE TUTOR",
        languagesTitle: "Pick your next language. Speak it this week.",
        languagesDesc: "Each language uses an AI tutor tuned to that language's grammar, idioms and cultural context — and it adapts to your goals and schedule.",
        startNow: "Start now",
        popular: "Popular",
        langEnMeta: "Business · Travel · Exams",
        langEnLine: "\"Let's nail your interview on Monday.\"",
        langEsMeta: "LatAm · Spain · Conversational",
        langEsLine: "\"Pidamos un café como un local.\"",
        langPtMeta: "Brasil · Portugal",
        langPtLine: "\"Vamos conversar como cariocas.\"",
        langFrMeta: "Paris · Quebec · Africa",
        langFrLine: "\"On commence par un café noir ?\"",
        langItMeta: "Roma · Milano · Cucina",
        langItLine: "\"Andiamo, ordiniamo come romani!\"",
        moreSoon: "AI practice in all 16",
        moreSoonMeta: "New: Hindi, Dutch, Polish, Turkish, Indonesian and Russian",
        moreSoonLine: "\"Pick any supported language and start practicing now.\"",
        joinWaitlist: "Start practicing",

        howSubtitle: "HOW IT WORKS",
        howTitle: "An AI tutor that learns <em>you</em>.",
        howDesc: "Three steps. Pick a goal, start a real conversation, and keep the words you actually need.",
        how1Title: "Tell us your goal in 30 seconds",
        how1Desc: "Travel, work, exam, romance, moving abroad — pick what matters. We design a personalized plan instantly.",
        goalTravel: "Travel",
        goalWork: "Work",
        goalExam: "Exam",
        goalChat: "Conversation",
        how2Title: "Have real conversations",
        how2Desc: "Voice or text. Roleplay a job interview, order coffee in Rome, debate philosophy — every reply is corrected on the fly.",
        how3Title: "Watch your level rise",
        how3Desc: "Skill scoring from Intro A0 to Advanced C2 updates automatically. See pronunciation, grammar, and vocab progress in real time.",
        how4Title: "Private by design",
        how4Desc: "Your conversations stay yours. Encrypted, never sold, deletable in one tap.",
        how5Title: "Works on every device",
        how5Desc: "Runs in any modern browser — phone, tablet, laptop. Install as a Progressive Web App for an app-like home-screen experience. Progress syncs across devices.",

        faqSubtitle: "FAQ",
        faqTitle: "Everything you wanted to ask",
        faqDesc: "Answers in plain language. If you don't see it here, the AI tutor itself can answer once you sign up.",
        faq1Q: "How is this different from Duolingo?",
        faq1A: "HablaYa! is built around real conversation, not gamified flashcards. The AI listens, talks back, corrects mistakes in context, and adapts to <em>your</em> goals — not a fixed lesson tree.",
        faq2Q: "Do I need a microphone?",
        faq2A: "No. Type or talk — both work. Speech mode unlocks pronunciation scoring, but you can practice grammar and vocabulary with text only.",
        faq3Q: "Can absolute beginners use it?",
        faq3A: "Yes. The tutor can start at Intro - CEFR A0 when you are brand new and lets you mix in your native language for explanations, then gradually shifts you toward the target language as you grow.",
        faq4Q: "How much does HablaYa cost?",
        faq4A: "AI practice is free in one target language. A one-time US$1+ supporter contribution unlocks switching those practice tools among all 16 languages. There are no subscriptions or trials.",
        faq5Q: "Is my data private?",
        faq5A: "Conversations are encrypted in transit and at rest. We never sell your data and you can delete your history at any time from settings.",
        faq6Q: "Will it help me pass an exam (TOEFL, IELTS, DELE)?",
        faq6A: "Absolutely. Pick \"Exam\" as your goal during onboarding and the tutor switches to exam-style speaking, writing and reading prompts at your CEFR level.",
        faqCatchQ: "Why is HablaYa free? What's the catch?",
        faqCatchA: "No catch. HablaYa is funded by LearnWG to make fluency reach people money can't. Daily server-side caps exist as silent abuse guards so a single account can't burn the whole AI budget. They are designed for normal learning use and never appear as upgrade prompts.",

        // 2026 comparison block — old way vs HablaYa AI
        "difference.eyebrow": "WHY HABLAYA",
        "difference.title": "Built for conversation, not flashcards.",
        "difference.lead": "Most language apps came from the gamified flashcard era. HablaYa was built for the way humans actually pick up a language: by talking.",
        "difference.oldTag": "THE GAMIFIED ERA",
        "difference.oldTitle": "Old way",
        "difference.old1": "Fixed lesson trees you grind through.",
        "difference.old2": "Flashcards repeat words you already know.",
        "difference.old3": "Streaks bully you, hearts shame you for mistakes.",
        "difference.old4": "Real conversation hides behind a paywall at Basic - CEFR A2.",
        "difference.old5": "Pronunciation feedback is a green checkmark.",
        "difference.newTag": "HABLAYA AI · 2026",
        "difference.newTitle": "HablaYa",
        "difference.new1": "Open conversation that adapts to your goal — travel, work, exam.",
        "difference.new2": "Spaced repetition only on the words <em>you</em> stumbled on.",
        "difference.new3": "Streaks celebrate; mistakes are nudges, never penalties.",
        "difference.new4": "Voice, plans, exam mode and core practice are open to every learner.",
        "difference.new5": "Real-time pronunciation scoring — see <em>which</em> sound, not just pass/fail.",

        finalEyebrow: "START TODAY",
        finalCtaTitle2026: "Start with one real conversation.",
        seePlans: "See free access",
        ctaFine: "AI practice free in one language · No credit card",

        footerLearn: "Learn",
        footerCommunity: "Community",
        footerAbout2026: "AI-powered fluency by LearnWG. Built for the way humans actually learn languages today.",
        footerLearnwgAside: "LearnWG is the team behind HablaYa.",
        copyright2026: "© 2026 LearnWG. Crafted with care in Mexico City. All rights reserved."
    },
    pt: {
        // Accessibility
        skipToMain: "Saltar para o conteúdo principal",
        // Promotional banner
        promoMessage: "Prática com IA grátis em um idioma · Sem cartão",
        languageLabel: "Idioma:",
        currencyLabel: "Moeda:",
        
        // Intro page
        introTitle: "Domine idiomas conversando com IA",
        introSubtitle: "Pratique 16 idiomas - inglês, espanhol, português, francês, italiano, alemão, japonês, mandarim, coreano, árabe, hindi, neerlandês, polonês, turco, indonésio e russo - 24/7 com o nosso tutor de IA",
        introFeature1: "IA Adaptativa",
        introFeature2: "24/7 Disponível", 
        introFeature3: "Reconhecimento de Voz",
        introChat1: "Olá! Como você está hoje?",
        introChat2: "Muito bem! Eu quero praticar inglês",
        introChat3: "Perfeito! Vamos começar com uma conversação básica...",
        introStartBtn: "Começar Agora",
        introNote: "Prática com IA grátis em um idioma • Sem cartão",
        settingsTitle: "Configurações",
        
        // Instructions
        instructionsTitle: "Como Comprar e Acessar",
        instructionsSubtitle: "Siga estes passos simples para começar sua jornada de aprendizado",
        step1Title: "1. Crie sua conta",
        step1Desc: "Cadastre-se grátis com email ou Google. Não é necessário cartão para o idioma escolhido.",
        step2Title: "2. Escolha seu idioma",
        step2Desc: "Selecione um dos 16 idiomas que melhor atende aos seus objetivos",
        step3Title: "3. Comece a falar",
        step3Desc: "Converse com HablaYa AI — voz ou texto, quando quiser.",
        step4Title: "4. Continue progredindo",
        step4Desc: "Use as ferramentas de prática com IA no idioma escolhido e continue progredindo.",
        
        heroTitle: "Fluência ao Alcance das suas Mãos",
        heroSubtitle: "Pratique voz e texto com IA em 16 idiomas.",
        getAccess: "Começar Agora",
        tryNow: "Experimentar Agora",
        features: "Recursos",
        pricing: "Acesso grátis",
        testimonials: "Modos",
        toggleLang: "Mudar para Espanhol",
        demoTitle: "Fale com HablaYa!",
        demoSubtitle: "Experimente nosso chatbot de IA em todos os idiomas",
        englishVersion: "Versão em Inglês",
        englishDesc: "Pratique seu inglês com nosso tutor de IA",
        tryEnglish: "Experimentar Inglês",
        spanishVersion: "Versão em Espanhol",
        spanishDesc: "Pratique seu espanhol com nosso tutor de IA",
        trySpanish: "Experimentar Espanhol",
        portugueseVersion: "Versão em Português",
        portugueseDesc: "Pratique seu português com nosso tutor de IA",
        tryPortuguese: "Experimentar Português",
        featuresSubtitle: "POR QUE HABLAYA",
        featuresTitle: "Seu Assistente de Idiomas com IA",
        feature1Title: "Tutor IA Inteligente",
        feature1Desc: "IA adaptativa que aprende seu nível e personaliza conversas",
        feature2Title: "Diálogos Reais",
        feature2Desc: "Pratique conversas práticas que você realmente usará",
        feature3Title: "Sempre Disponível",
        feature3Desc: "Pratique quando a inspiração surgir, dia ou noite",
        feature4Title: "Feedback Instantâneo",
        feature4Desc: "Correções em tempo real de pronúncia e gramática",
        pricingSubtitle: "ACESSO GRÁTIS",
        pricingTitle: "Acesso grátis e claro",
        pricingDescription: "A prática com IA é grátis em um idioma-alvo. Uma contribuição única de US$1+ libera a troca dessas ferramentas entre os 16 idiomas.",
        freeTrial: "Grátis em um idioma-alvo",
        freeTrialPlan: "Prática com IA incluída",
        freeTrialSubtitle: "Sem cartão • Sem assinatura",
        startFreeTrial: "Começar grátis",
        trialNote: "Sem cartão para o acesso grátis. Contribuição única opcional para trocar de idioma.",
        annualPlan: "Ferramentas de prática com IA",
        monthlyPlan: "Apoio único",
        perYear: "por ano",
        perMonth: "por mês",
        save10: "Sem assinatura",
        priceFeature1: "Prática por voz e texto",
        priceFeature2: "Respostas de IA avançada",
        priceFeature3: "Tecnologia de Reconhecimento de Voz",
        priceFeature4: "Ferramentas centrais de aprendizado",
        priceFeature5: "Pratique a qualquer hora, em qualquer lugar",
        priceFeature6: "Analytics avançados",
        buyNow: "Obter",
        moneyBack: "Sem assinaturas ou testes",
        testimonialsSubtitle: "MODOS DE PRÁTICA",
        testimonialsTitle: "O que você pode praticar",
        testimonial1: "Comece com uma conversa curta ajustada ao seu nível.",
        testimonial2: "Salve vocabulário útil e revise com repetição espaçada.",
        testimonial3: "Alterne entre texto e voz quando quiser outro modo de prática.",
        finalCtaTitle: "Pronto para Transformar suas Habilidades Linguísticas?",
        finalCtaSubtitle: "Comece uma conversa real com o HablaYa AI: a prática de voz e texto é grátis no idioma escolhido.",
        quickLinks: "Links Rápidos",
        company: "Empresa",
        aboutUs: "Sobre Nós",
        privacy: "Privacidade",
        terms: "Termos",
        footerAbout: "Domínio de idiomas com IA por LearnWG",
        copyright: "© 2025 Learn WG. Todos os direitos reservados.",
        aboutTitle: "Sobre LearnWG",
        aboutText: "LearnWG é uma empresa de tecnologia educacional que cria soluções inovadoras para aprendizado de idiomas com IA que tornam o domínio de novos idiomas acessível, eficaz e agradável para todos.",
        privacyTitle: "Política de Privacidade",
        privacyText: "Priorizamos sua privacidade. Seus dados são criptografados e usados apenas para melhorar sua experiência de aprendizado. Nunca vendemos ou compartilhamos suas informações com terceiros sem consentimento explícito.",
        termsTitle: "Termos de Serviço",
        termsText: "Ao acessar HablaYa!, você concorda com nossos termos. A prática com IA é grátis em um idioma; uma contribuição única de US$1+ libera a troca dessas ferramentas entre os 16.",
        locationMexico: "Cidade do México",
        locationGuadalajara: "Guadalajara",
        locationMonterrey: "Monterrey",
        locationBrazil: "São Paulo",
        popularChoice: "Mais Popular",
        liveChat: "Conversa ao Vivo",
        loginTitle: "Entrar",
        emailLabel: "Email",
        passwordLabel: "Senha",
        loginButton: "Entrar",
        noAccount: "Não tem uma conta?",
        signupTitle: "Criar Conta",
        nameLabel: "Nome",
        signupButton: "Cadastrar",
        haveAccount: "Já tem uma conta?",
        googleSignIn: "Continuar com Google",
        googleSignInPerk: "Prática com IA grátis em um idioma — sem cartão",
        orWith: "ou",
        emailTrialNote: "A prática com IA é grátis em um idioma escolhido. Uma contribuição única de US$1 ou mais libera a troca dessas ferramentas entre os 16 idiomas. Não há assinaturas nem testes.",
        supportHablaYaCta: "Apoiar HablaYa!",
        supportHablaYaNote: "O HablaYa continua gratuito graças a doações opcionais.",
        googleLinkPromptTitle: "Vincule sua conta Google",
        googleLinkPromptBody: "Já existe uma conta com <strong>{email}</strong>. Faça login com sua senha e a vincularemos à sua conta Google.",
        googleLinkSuccess: "Pronto! Sua conta Google está vinculada.",
        googleLinkError: "Não conseguimos vincular sua conta Google. Tente novamente.",
        googleSignInError: "Não conseguimos fazer login com Google. Tente novamente.",
        // Friendly auth error messages
        authErrEmailInUse: "Já existe uma conta com esse email. Tente entrar.",
        authErrInvalidEmail: "Esse email não parece válido. Verifique e tente de novo.",
        authErrWeakPassword: "Sua senha é muito curta. Use pelo menos 6 caracteres.",
        authErrWrongPassword: "Email ou senha incorretos.",
        authErrUserNotFound: "Não encontramos uma conta com esse email.",
        authErrUserDisabled: "Esta conta foi desativada. Entre em contato.",
        authErrTooManyRequests: "Muitas tentativas. Aguarde um momento e tente de novo.",
        authErrNetwork: "Sem conexão. Verifique sua internet e tente de novo.",
        authErrPopupBlocked: "Seu navegador bloqueou a janela. Permita e tente de novo.",
        authErrCancelled: "Login cancelado.",
        authErrUnauthorizedDomain: "Este domínio não está autorizado para entrar. Avise-nos para corrigir.",
        authErrOperationNotAllowed: "Este método de login está desativado. Tente com e-mail e senha.",
        authErrGeneric: "Algo deu errado. Tente novamente.",
        // Auth status / success
        authSigningIn: "Entrando…",
        authCreatingAccount: "Criando sua conta…",
        authSending: "Enviando…",
        authSigningOut: "Saindo…",
        authWelcome: "Bem-vindo ao HablaYa!",
        authWelcomeBack: "Bem-vindo de volta!",
        authSignedOut: "Você saiu.",
        authProfileSyncFailed: "Sessão iniciada, mas não conseguimos sincronizar o perfil. Algumas funções podem precisar de recarregar.",
        authSignupSyncFailed: "Conta criada, mas não conseguimos guardar o perfil. Recarregue depois de iniciar sessão.",
        authResetSent: "Enviamos um link para redefinir sua senha. Verifique sua caixa de entrada.",
        // Unified auth modal
        authContinueTitle: "Entre ou crie sua conta",
        authNameOptional: "Nome (apenas se for criar uma conta)",
        authNoAccountHint: "Nenhuma conta encontrada para esse email. Toque em 'Criar Conta' para criar uma.",
        authAccountExistsHint: "Já existe uma conta para esse email. Toque em 'Entrar' para fazer login.",
        authErrNameRequired: "Digite seu nome para criar uma conta.",
        authErrMissingFields: "Email e senha são obrigatórios.",
        // Forgot password
        forgotPassword: "Esqueceu sua senha?",
        forgotPasswordTitle: "Redefinir senha",
        forgotPasswordBody: "Digite seu email e enviaremos um link para criar uma nova senha.",
        forgotPasswordSendBtn: "Enviar link",
        forgotPasswordBackToLogin: "← Voltar ao login",
        // Password visibility
        passwordShow: "Mostrar senha",
        passwordHide: "Ocultar senha",
        // Header CTA when signed-in
        openApp: "Abrir app",
        dashboardTitle: "Seu Painel de Aprendizado",
        englishSessions: "Sessões em Inglês",
        spanishSessions: "Sessões em Espanhol",
        portugueseSessions: "Sessões em Português",
        totalSessions: "Sessões Totais",
        currentLevel: "Nível Atual",
        startSession: "Iniciar Nova Sessão",
        logoutButton: "Sair",
        startChatbot: "Iniciar Tutor de Idiomas",
        selectLanguage: "Selecionar Idioma para Praticar",
        
        // Footer
        'footerPrivacy': 'Privacidade',
        'footerTerms': 'Termos',
        'footerContact': 'Contato',
        'footerCopyright': '© 2024 HablaYa!. Todos os direitos reservados.',

        // Landing redesign
        navBadge: "IA",
        navLanguages: "Idiomas",
        navHow: "Como funciona",
        navFaq: "Perguntas",
        heroEyebrow: "Motor adaptativo de fluência com IA · Conversação primeiro",
        heroLine1: "Prática oral grátis com IA",
        heroLine2: "para",
        rotator1: "viajar.",
        rotator2: "o trabalho.",
        rotator3: "provas.",
        rotator4: "o dia a dia.",
        rotator5: "ganhar confiança.",
        heroSubtitle2026: "Converse todos os dias com o HablaYa AI: um tutor grátis de conversa por voz e texto em 16 idiomas que se adapta ao seu nível, metas e erros. Pratique situações reais, salve vocabulário útil, acompanhe progresso e receba feedback de pronúncia de Intro - CEFR A0 a Advanced - CEFR C2 em qualquer dispositivo.",
        getAccess2026: "Comece a praticar grátis",
        watchDemo: "Veja como funciona",
        trust1: "Sem cartão de crédito",
        trust2: "16 idiomas",
        trust3: "Tudo incluído em um idioma",
        trust4: "Voz + texto",
        trust5: "Vocabulário salvo",
        trust6: "Sequência + skill tree",
        tutorName: "Tutor HablaYa!",
        liveNow: "Ao vivo · adaptando ao seu nível",
        heroChat1: "Pronto para uma sessão de 5 minutos? Conta-me sobre seu fim de semana.",
        heroChat2: "Fui fazer trilha… como digo \"vista\" em inglês?",
        heroChat3: "<strong>\"View\"</strong> — tente: \"The view from the top was incredible.\"",
        chatPlaceholder: "Escreva ou fale em qualquer idioma…",
        floater1: "Feedback de pronúncia",
        floater2: "Sequências de prática",
        stat1: "Modos de prática",
        stat2: "Idiomas",
        stat3: "Todos os níveis",
        stat4: "Sempre ativo",
        stat5: "Sem assinatura",
        trustStrip: "16 idiomas · Voz + texto · Vocabulário salvo · Feedback de pronúncia · Sem cartão",

        languagesSubtitle: "16 IDIOMAS · UM TUTOR",
        languagesTitle: "Escolha seu próximo idioma. Fale ainda esta semana.",
        languagesDesc: "Cada idioma usa um tutor de IA ajustado à gramática, gírias e contexto cultural daquela língua — e se adapta às suas metas e horário.",
        startNow: "Começar agora",
        popular: "Popular",
        langEnMeta: "Negócios · Viagem · Exames",
        langEnLine: "\"Vamos arrasar na sua entrevista de segunda.\"",
        langEsMeta: "LatAm · Espanha · Conversação",
        langEsLine: "\"Pidamos un café como un local.\"",
        langPtMeta: "Brasil · Portugal",
        langPtLine: "\"Vamos conversar como cariocas.\"",
        langFrMeta: "Paris · Quebec · África",
        langFrLine: "\"On commence par un café noir ?\"",
        langItMeta: "Roma · Milão · Cozinha",
        langItLine: "\"Andiamo, ordiniamo come romani!\"",
        moreSoon: "Prática com IA nos 16 idiomas",
        moreSoonMeta: "Novos: hindi, neerlandês, polonês, turco, indonésio e russo",
        moreSoonLine: "\"Escolha qualquer idioma compatível e comece a praticar agora.\"",
        joinWaitlist: "Começar a praticar",

        howSubtitle: "COMO FUNCIONA",
        howTitle: "Um tutor de IA que aprende <em>você</em>.",
        howDesc: "Três passos. Escolha uma meta, comece uma conversa real e guarde as palavras que você realmente precisa.",
        how1Title: "Conte sua meta em 30 segundos",
        how1Desc: "Viagem, trabalho, exame, romance, mudar para fora — escolha o que importa. Criamos um plano personalizado na hora.",
        goalTravel: "Viagem",
        goalWork: "Trabalho",
        goalExam: "Exame",
        goalChat: "Conversação",
        how2Title: "Tenha conversas reais",
        how2Desc: "Voz ou texto. Simule uma entrevista, peça café em Roma, debata filosofia — cada resposta é corrigida na hora.",
        how3Title: "Veja seu nível subir",
        how3Desc: "A pontuação de habilidades é atualizada de Intro A0 a Advanced C2. Veja pronúncia, gramática e vocabulário em tempo real.",
        how4Title: "Privado por design",
        how4Desc: "Suas conversas são suas. Criptografadas, nunca vendidas, apagáveis com um toque.",
        how5Title: "Funciona em qualquer dispositivo",
        how5Desc: "Roda em qualquer navegador moderno — celular, tablet, laptop. Instale como Aplicativo Web Progressivo (PWA) para uma experiência tipo app. Seu progresso sincroniza entre dispositivos.",

        faqSubtitle: "PERGUNTAS",
        faqTitle: "Tudo o que você queria perguntar",
        faqDesc: "Respostas claras. Se não estiver aqui, o próprio tutor de IA pode responder depois que você se cadastrar.",
        faq1Q: "Qual é a diferença para o Duolingo?",
        faq1A: "HablaYa! é construído em torno da conversa real, não de cartões com pontos. A IA escuta, responde, corrige seus erros no contexto e se adapta às <em>suas</em> metas — não a uma árvore fixa de lições.",
        faq2Q: "Preciso de microfone?",
        faq2A: "Não. Escreva ou fale — os dois funcionam. O modo de voz desbloqueia a avaliação de pronúncia, mas você pode praticar gramática e vocabulário só com texto.",
        faq3Q: "Funciona para iniciantes absolutos?",
        faq3A: "Sim. O tutor pode começar no Intro - CEFR A0 se você estiver começando do zero, deixa você misturar seu idioma materno nas explicações e aos poucos te leva ao idioma que está aprendendo.",
        faq4Q: "Quanto custa o HablaYa?",
        faq4A: "A prática com IA é grátis em um idioma-alvo. Uma contribuição única de US$1+ libera a troca dessas ferramentas entre os 16 idiomas. Não há assinaturas ou testes.",
        faq5Q: "Meus dados estão seguros?",
        faq5A: "As conversas são criptografadas em trânsito e em repouso. Nunca vendemos seus dados e você pode apagar seu histórico a qualquer momento nas configurações.",
        faq6Q: "Vai me ajudar a passar em exames (TOEFL, IELTS, DELE)?",
        faq6A: "Com certeza. Escolha \"Exame\" como meta no onboarding e o tutor passa para prompts no estilo do exame, no nível CEFR que você precisa.",
        faqCatchQ: "Por que HablaYa é grátis? Qual é a pegadinha?",
        faqCatchA: "Sem pegadinha. HablaYa é financiado pela LearnWG para que a fluência chegue a quem o dinheiro não alcança. Existem limites diários no servidor como guardas silenciosos contra abuso para que uma conta sozinha não queime todo o orçamento de IA. Eles foram pensados para uso normal de aprendizado e nunca aparecem como convite para pagar.",

        // 2026 comparison block — old way vs HablaYa AI
        "difference.eyebrow": "POR QUE HABLAYA",
        "difference.title": "Feito para conversar, não para flashcards.",
        "difference.lead": "A maioria dos apps de idiomas vem da era gamificada das flashcards. HablaYa foi construído para o jeito que os humanos realmente aprendem uma língua: conversando.",
        "difference.oldTag": "A ERA GAMIFICADA",
        "difference.oldTitle": "O jeito antigo",
        "difference.old1": "Árvores de lições fixas que você precisa moer.",
        "difference.old2": "Flashcards repetindo palavras que você já sabe.",
        "difference.old3": "Sequências te intimidam, corações te punem por errar.",
        "difference.old4": "A conversa real fica escondida atrás de um paywall no Basic - CEFR A2.",
        "difference.old5": "O feedback de pronúncia é um tique verde.",
        "difference.newTag": "HABLAYA AI · 2026",
        "difference.newTitle": "HablaYa",
        "difference.new1": "Conversa aberta que se adapta ao seu objetivo — viagem, trabalho, prova.",
        "difference.new2": "Repetição espaçada só nas palavras em que <em>você</em> tropeçou.",
        "difference.new3": "Sequências celebram; erros são empurrõezinhos, nunca punições.",
        "difference.new4": "Voz, plano, modo prova e prática central estão abertos para cada estudante.",
        "difference.new5": "Pontuação de pronúncia em tempo real — veja <em>qual</em> som, não só passou/não passou.",

        finalEyebrow: "COMECE HOJE",
        finalCtaTitle2026: "Comece com uma conversa real.",
        seePlans: "Ver acesso grátis",
        ctaFine: "Prática com IA grátis em um idioma · Sem cartão",

        footerLearn: "Aprender",
        footerCommunity: "Comunidade",
        footerAbout2026: "Fluência com IA pela LearnWG. Feito para a forma como os humanos aprendem idiomas hoje.",
        footerLearnwgAside: "LearnWG é o time por trás do HablaYa.",
        copyright2026: "© 2026 LearnWG. Feito com carinho na Cidade do México. Todos os direitos reservados."
    },

    // 2026 — French + Italian. Landing page i18n had been Spanish/English/
    // Portuguese only, so users picking fr or it saw the Spanish HTML
    // fallback for everything. These blocks cover every data-i18n key the
    // landing template uses; missing keys still graceful-fallback via the
    // `if (translation)` guard in translateElement.
    fr: {
        skipToMain: "Aller au contenu principal",
        promoMessage: "Pratique avec l’IA gratuite dans une langue · Sans carte",
        languageLabel: "Langue :",
        introTitle: "Maîtrisez les langues en parlant avec une IA",
        introSubtitle: "Pratiquez 16 langues — anglais, espagnol, portugais, français, italien, allemand, japonais, mandarin, coréen et arabe — 24h/24 avec notre tuteur IA",
        introFeature1: "IA Adaptative",
        introFeature2: "24h/24 Disponible",
        introFeature3: "Reconnaissance Vocale",
        introChat1: "Salut ! Comment ça va aujourd'hui ?",
        introChat2: "Très bien ! Je veux pratiquer l'anglais",
        introChat3: "Parfait ! Commençons par une conversation simple…",
        introStartBtn: "Commencer",
        introNote: "Pratique avec l’IA gratuite dans une langue • Sans carte",
        loginButton: "Se connecter",
        dashboardTitle: "Votre tableau de bord d'apprentissage",
        logoutButton: "Se déconnecter",
        totalSessions: "Sessions au total",
        currentLevel: "Niveau actuel",
        startSession: "Démarrer une nouvelle session",
        startChatbot: "Lancer le tuteur de langues",
        startVoice: "Pratique vocale en direct",
        pickLanguage: "Choisir une langue",
        settingsTitle: "Paramètres",
        aboutUs: "À propos",
        aboutTitle: "À propos de LearnWG",
        aboutText: "LearnWG est une entreprise edtech innovante qui crée des solutions d'apprentissage des langues alimentées par l'IA pour rendre la maîtrise d'une nouvelle langue accessible, efficace et agréable pour tous.",
        privacy: "Confidentialité",
        privacyTitle: "Politique de confidentialité",
        privacyText: "Nous protégeons votre vie privée. Vos données sont chiffrées et utilisées uniquement pour améliorer votre apprentissage. Nous ne vendons ni ne partageons jamais vos informations sans consentement explicite.",
        terms: "Conditions",
        termsTitle: "Conditions d'utilisation",
        termsText: "En utilisant HablaYa!, vous acceptez nos conditions. La pratique avec l’IA est gratuite dans une langue ; une contribution unique de 1 $US ou plus permet de changer ces outils entre les 16 langues.",
        loginTitle: "Connexion",
        googleSignIn: "Continuer avec Google",
        googleSignInPerk: "Pratique avec l’IA gratuite dans une langue — sans carte",
        orWith: "ou",
        emailLabel: "E-mail",
        passwordLabel: "Mot de passe",
        forgotPassword: "Mot de passe oublié ?",
        noAccount: "Pas encore de compte ?",
        signupButton: "S'inscrire",
        signupTitle: "Créer un compte",
        nameLabel: "Nom",
        supportHablaYaCta: "Soutenir HablaYa!",
        supportHablaYaNote: "HablaYa reste gratuit grâce aux dons facultatifs.",
        emailTrialNote: "La pratique avec l’IA est gratuite dans une langue cible. Une contribution unique de 1 $US ou plus permet de changer ces outils entre les 16 langues. Aucun abonnement ni essai.",
        haveAccount: "Vous avez déjà un compte ?",
        forgotPasswordTitle: "Réinitialiser votre mot de passe",
        forgotPasswordBody: "Entrez votre e-mail et nous vous enverrons un lien pour créer un nouveau mot de passe.",
        forgotPasswordSendBtn: "Envoyer le lien",
        forgotPasswordBackToLogin: "← Retour à la connexion",
        // Unified auth modal
        authContinueTitle: "Connectez-vous ou créez un compte",
        authNameOptional: "Nom (uniquement pour les nouveaux comptes)",
        authNoAccountHint: "Aucun compte trouvé pour cet e-mail. Touchez 'S'inscrire' pour en créer un.",
        authAccountExistsHint: "Un compte existe déjà pour cet e-mail. Touchez 'Connexion' pour vous connecter.",
        authErrNameRequired: "Entrez votre nom pour créer un compte.",
        authErrMissingFields: "L'e-mail et le mot de passe sont obligatoires.",
        navBadge: "IA",
        navLanguages: "Langues",
        navHow: "Comment ça marche",
        navDifference: "Pourquoi HablaYa",
        navFaq: "FAQ",
        openApp: "Ouvrir l'appli",
        heroEyebrow: "Moteur de fluidité IA adaptative · La voix d'abord",
        heroLine1: "Pratique orale gratuite avec IA",
        heroLine2: "pour",
        rotator1: "voyager.",
        rotator2: "le travail.",
        rotator3: "les examens.",
        rotator4: "le quotidien.",
        rotator5: "gagner en assurance.",
        heroSubtitle2026: "Parlez chaque jour avec HablaYa AI : un tuteur gratuit de conversation voix et texte en 16 langues qui s'adapte à votre niveau, vos objectifs et vos erreurs. Pratiquez des situations réelles, sauvegardez le vocabulaire utile, suivez vos progrès et recevez un retour de prononciation de Intro - CEFR A0 à Advanced - CEFR C2 sur tout appareil.",
        getAccess2026: "Commencer à pratiquer gratuitement",
        watchDemo: "Voir comment ça marche",
        trust1: "Sans carte",
        trust2: "16 langues",
        trust3: "Tout inclus dans une langue",
        trust4: "Voix + texte",
        trust5: "Vocabulaire sauvegardé",
        trust6: "Séries + skill tree",
        tutorName: "Tuteur HablaYa!",
        liveNow: "En direct · adapté à votre niveau",
        heroChat1: "Prêt pour une session de 5 minutes ? Parlez-moi de votre week-end.",
        heroChat2: "J'ai fait de la randonnée… comment dit-on « vista » en anglais ?",
        heroChat3: "<strong>« View »</strong> — essayez : « The view from the top was incredible. »",
        chatPlaceholder: "Tapez ou parlez dans n'importe quelle langue…",
        floater1: "Retour de prononciation",
        floater2: "Séries de pratique",
        stat2: "Langues",
        stat3: "Tous les niveaux",
        stat4: "Toujours actif",
        stat5: "Sans abonnement",
        trustStrip: "16 langues · Voix + texte · Vocabulaire sauvegardé · Retour de prononciation · Sans carte",
        languagesSubtitle: "16 LANGUES · UN SEUL TUTEUR",
        languagesTitle: "Choisissez votre prochaine langue. Parlez-la cette semaine.",
        languagesDesc: "Chaque langue utilise un tuteur IA réglé sur sa grammaire, ses idiomes et son contexte culturel — et il s'adapte à vos objectifs et à votre emploi du temps.",
        langEnMeta: "Affaires · Voyage · Examens",
        langEnLine: "« On va cartonner ton entretien de lundi. »",
        popular: "Populaire",
        langEsMeta: "LatAm · Espagne · Conversationnel",
        langEsLine: "« Pidamos un café como un local. »",
        langPtMeta: "Brésil · Portugal",
        langPtLine: "« Vamos conversar como cariocas. »",
        langFrMeta: "Paris · Québec · Afrique",
        langFrLine: "« On commence par un café noir ? »",
        langItMeta: "Rome · Milan · Cuisine",
        langItLine: "« Andiamo, ordiniamo come romani ! »",
        moreSoon: "Pratique avec l’IA dans les 16 langues",
        moreSoonMeta: "Nouveaux : hindi, néerlandais, polonais, turc, indonésien et russe",
        moreSoonLine: "« Choisissez une langue prise en charge et commencez à pratiquer maintenant. »",
        joinWaitlist: "Commencer à pratiquer",
        startNow: "Commencer",
        howSubtitle: "COMMENT ÇA MARCHE",
        howTitle: "Une IA tutrice qui apprend <em>de vous</em>.",
        howDesc: "Trois étapes. Choisissez un objectif, lancez une vraie conversation et gardez les mots dont vous avez vraiment besoin.",
        how1Title: "Dites-nous votre objectif en 30 secondes",
        how1Desc: "Voyage, travail, examen, déménagement, romance — choisissez ce qui compte. Nous concevons un plan personnalisé instantanément.",
        goalTravel: "Voyage",
        goalWork: "Travail",
        goalExam: "Examen",
        goalChat: "Conversation",
        how2Title: "Ayez de vraies conversations",
        how2Desc: "Voix ou texte. Simulez un entretien, commandez un café à Rome, débattez philosophie — chaque réponse est corrigée à la volée.",
        how3Title: "Regardez votre niveau monter",
        how3Desc: "Le score des compétences évolue automatiquement de Intro A0 à Advanced C2. Suivez la prononciation, la grammaire et le vocabulaire en temps réel.",
        how4Title: "Privé par conception",
        how4Desc: "Vos conversations vous appartiennent. Chiffrées, jamais vendues, supprimables d'un geste.",
        how5Title: "Fonctionne sur tous les appareils",
        how5Desc: "Tourne dans tout navigateur moderne — téléphone, tablette, ordinateur. Installable en application web progressive pour une expérience comme une vraie appli. Progression synchronisée entre appareils.",
        "difference.eyebrow": "POURQUOI HABLAYA",
        "difference.title": "Conçu pour la conversation, pas pour les flashcards.",
        "difference.lead": "La plupart des applis de langues viennent de l'ère gamifiée des flashcards. HablaYa a été conçu pour la façon dont on apprend vraiment une langue : en parlant.",
        "difference.oldTag": "L'ÈRE GAMIFIÉE",
        "difference.oldTitle": "L'ancien modèle",
        "difference.old1": "Des arbres de leçons figés à enchaîner.",
        "difference.old2": "Des cartes qui répètent des mots que vous savez déjà.",
        "difference.old3": "Les séries vous tyrannisent, les cœurs vous punissent à la moindre erreur.",
        "difference.old4": "La vraie conversation est cachée derrière un paywall dès Basic - CEFR A2.",
        "difference.old5": "Le retour de prononciation se résume à une coche verte.",
        "difference.newTag": "HABLAYA AI · 2026",
        "difference.newTitle": "HablaYa",
        "difference.new1": "Conversation libre qui s'adapte à votre objectif — voyage, travail, examen.",
        "difference.new2": "Répétition espacée seulement sur les mots <em>où vous</em> avez buté.",
        "difference.new3": "Les séries vous célèbrent ; les erreurs sont des invitations, jamais des punitions.",
        "difference.new4": "La voix, les plans, le mode examen et la pratique centrale sont ouverts à chaque apprenant.",
        "difference.new5": "Score de prononciation en temps réel — voyez <em>quel</em> son, pas juste oui/non.",
        "free.eyebrow": "ACCÈS GRATUIT CLAIR",
        "free.title": "Pratique avec l’IA gratuite dans une langue.",
        "free.body": "Aucune carte pour la langue choisie. Une contribution unique facultative de 1 $US ou plus permet de changer les outils de pratique avec l’IA entre les 16 langues.",
        "free.cta": "Commencer — c'est gratuit",
        faqSubtitle: "FAQ",
        faqTitle: "Tout ce que vous vouliez demander",
        faqDesc: "Réponses claires. Si la vôtre n'y est pas, le tuteur IA peut y répondre dès votre inscription.",
        faqCatchQ: "Pourquoi HablaYa est-il gratuit ? Quel est le piège ?",
        faqCatchA: "Aucun piège. HablaYa est financé par LearnWG pour que la fluidité atteigne ceux que l'argent n'atteint pas. Des plafonds quotidiens côté serveur existent comme garde-fous silencieux contre les abus afin qu'un seul compte ne consomme pas tout le budget IA. Ils sont pensés pour un usage normal d'apprentissage et ne sont jamais présentés comme une invitation à payer.",
        faq2Q: "Ai-je besoin d'un microphone ?",
        faq2A: "Non. Tapez ou parlez — les deux fonctionnent. Le mode voix débloque le score de prononciation, mais vous pouvez pratiquer la grammaire et le vocabulaire seulement en texte.",
        faq3Q: "Les grands débutants peuvent-ils l'utiliser ?",
        faq3A: "Oui. Le tuteur peut démarrer en Intro - CEFR A0 si vous débutez complètement, puis vous emmène progressivement vers la langue cible.",
        faq4Q: "Combien coûte HablaYa ?",
        faq4A: "La pratique avec l’IA est gratuite dans une langue cible. Une contribution unique de 1 $US ou plus permet de changer ces outils entre les 16 langues. Aucun abonnement ni essai.",
        faq5Q: "Mes données sont-elles privées ?",
        faq5A: "Les conversations sont chiffrées en transit et au repos. Nous ne vendons jamais vos données et vous pouvez supprimer votre historique à tout moment depuis les paramètres.",
        faq6Q: "M'aidera-t-il à passer un examen (TOEFL, IELTS, DELF) ?",
        faq6A: "Bien sûr. Choisissez « Examen » comme objectif lors de l'onboarding et le tuteur passe à des prompts d'examen en expression orale, écrite et compréhension écrite, à votre niveau CEFR.",
        finalEyebrow: "COMMENCEZ AUJOURD'HUI",
        finalCtaTitle2026: "Commencez par une vraie conversation.",
        finalCtaSubtitle: "Démarrez une vraie conversation avec HablaYa AI : la pratique vocale et textuelle est gratuite dans la langue choisie.",
        ctaFine: "Pratique avec l’IA gratuite dans une langue · Sans carte",
        footerAbout2026: "Fluidité avec IA par LearnWG. Conçu pour la façon dont on apprend vraiment les langues aujourd'hui.",
        footerLearnwgAside: "LearnWG est l'équipe derrière HablaYa.",
        footerLearn: "Apprendre",
        footerCommunity: "Plus",
        company: "Entreprise",
        copyright2026: "© 2026 LearnWG. Conçu avec soin à Mexico. Tous droits réservés.",
        toggleLang: "Basculer en anglais"
    },
    it: {
        skipToMain: "Vai al contenuto principale",
        promoMessage: "Pratica con l’IA gratis in una lingua · Senza carta",
        languageLabel: "Lingua:",
        introTitle: "Domina le lingue conversando con un'IA",
        introSubtitle: "Pratica 16 lingue — inglese, spagnolo, portoghese, francese, italiano, tedesco, giapponese, mandarino, coreano e arabo — 24/7 con il nostro tutor IA",
        introFeature1: "IA Adattiva",
        introFeature2: "24/7 Disponibile",
        introFeature3: "Riconoscimento Vocale",
        introChat1: "Ciao! Come stai oggi?",
        introChat2: "Benissimo! Voglio praticare l'inglese",
        introChat3: "Perfetto! Iniziamo con una conversazione di base…",
        introStartBtn: "Inizia ora",
        introNote: "Pratica con l’IA gratis in una lingua • Senza carta",
        loginButton: "Accedi",
        dashboardTitle: "La tua dashboard di apprendimento",
        logoutButton: "Esci",
        totalSessions: "Sessioni totali",
        currentLevel: "Livello attuale",
        startSession: "Inizia una nuova sessione",
        startChatbot: "Avvia il tutor di lingue",
        startVoice: "Pratica vocale dal vivo",
        pickLanguage: "Scegli una lingua",
        settingsTitle: "Impostazioni",
        aboutUs: "Chi siamo",
        aboutTitle: "Chi è LearnWG",
        aboutText: "LearnWG è un'azienda edtech innovativa che crea soluzioni di apprendimento delle lingue alimentate dall'IA per rendere la padronanza di una nuova lingua accessibile, efficace e piacevole per tutti.",
        privacy: "Privacy",
        privacyTitle: "Politica sulla privacy",
        privacyText: "Diamo priorità alla tua privacy. I tuoi dati sono cifrati e usati esclusivamente per migliorare la tua esperienza di apprendimento. Non vendiamo né condividiamo mai le tue informazioni con terze parti senza consenso esplicito.",
        terms: "Termini",
        termsTitle: "Termini di servizio",
        termsText: "Usando HablaYa!, accetti i nostri termini. La pratica con l’IA è gratis in una lingua; un contributo unico di almeno 1 USD sblocca il cambio di questi strumenti tra tutte le 16 lingue.",
        loginTitle: "Accedi",
        googleSignIn: "Continua con Google",
        googleSignInPerk: "Pratica con l’IA gratis in una lingua — senza carta",
        orWith: "o",
        emailLabel: "Email",
        passwordLabel: "Password",
        forgotPassword: "Password dimenticata?",
        noAccount: "Non hai un account?",
        signupButton: "Registrati",
        signupTitle: "Crea un account",
        nameLabel: "Nome",
        supportHablaYaCta: "Sostieni HablaYa!",
        supportHablaYaNote: "HablaYa rimane gratuito grazie alle donazioni facoltative.",
        emailTrialNote: "La pratica con l’IA è gratuita in una lingua scelta. Un contributo una tantum di almeno 1 USD sblocca il cambio di questi strumenti tra tutte le 16 lingue. Nessun abbonamento o prova.",
        haveAccount: "Hai già un account?",
        forgotPasswordTitle: "Reimposta la password",
        forgotPasswordBody: "Inserisci la tua email e ti manderemo un link per creare una nuova password.",
        forgotPasswordSendBtn: "Invia il link",
        forgotPasswordBackToLogin: "← Torna all'accesso",
        // Unified auth modal
        authContinueTitle: "Accedi o crea il tuo account",
        authNameOptional: "Nome (solo per i nuovi account)",
        authNoAccountHint: "Nessun account trovato per questa email. Tocca 'Registrati' per crearne uno.",
        authAccountExistsHint: "Esiste già un account per questa email. Tocca 'Accedi' per entrare.",
        authErrNameRequired: "Inserisci il tuo nome per creare un account.",
        authErrMissingFields: "Email e password sono obbligatorie.",
        navBadge: "IA",
        navLanguages: "Lingue",
        navHow: "Come funziona",
        navDifference: "Perché HablaYa",
        navFaq: "FAQ",
        openApp: "Apri l'app",
        heroEyebrow: "Motore di fluenza con IA adattiva · La voce prima di tutto",
        heroLine1: "Pratica orale gratis con IA",
        heroLine2: "per",
        rotator1: "viaggiare.",
        rotator2: "il lavoro.",
        rotator3: "gli esami.",
        rotator4: "la vita quotidiana.",
        rotator5: "parlare con sicurezza.",
        heroSubtitle2026: "Parla ogni giorno con HablaYa AI: un tutor gratuito di conversazione voce e testo in 16 lingue che si adatta al tuo livello, ai tuoi obiettivi e ai tuoi errori. Pratica situazioni reali, salva vocaboli utili, monitora i progressi e ricevi feedback di pronuncia da Intro - CEFR A0 ad Advanced - CEFR C2 su qualsiasi dispositivo.",
        getAccess2026: "Inizia a praticare gratis",
        watchDemo: "Scopri come funziona",
        trust1: "Senza carta",
        trust2: "16 lingue",
        trust3: "Tutto incluso in una lingua",
        trust4: "Voce + testo",
        trust5: "Vocabolario salvato",
        trust6: "Serie + skill tree",
        tutorName: "Tutor HablaYa!",
        liveNow: "Live · si adatta al tuo livello",
        heroChat1: "Pronto per una sessione di 5 minuti? Raccontami del tuo weekend.",
        heroChat2: "Sono andato in escursione… come si dice «vista» in inglese?",
        heroChat3: "<strong>«View»</strong> — prova: «The view from the top was incredible.»",
        chatPlaceholder: "Scrivi o parla in qualsiasi lingua…",
        floater1: "Feedback di pronuncia",
        floater2: "Serie di pratica",
        stat2: "Lingue",
        stat3: "Tutti i livelli",
        stat4: "Sempre attivo",
        stat5: "Senza abbonamento",
        trustStrip: "16 lingue · Voce + testo · Vocabolario salvato · Feedback di pronuncia · Senza carta",
        languagesSubtitle: "16 LINGUE · UN UNICO TUTOR",
        languagesTitle: "Scegli la tua prossima lingua. Parlala questa settimana.",
        languagesDesc: "Ogni lingua usa un tutor IA tarato sulla grammatica, sui modi di dire e sul contesto culturale di quella lingua — e si adatta ai tuoi obiettivi e ai tuoi tempi.",
        langEnMeta: "Affari · Viaggio · Esami",
        langEnLine: "«Spacchiamo il tuo colloquio di lunedì.»",
        popular: "Popolare",
        langEsMeta: "LatAm · Spagna · Conversazionale",
        langEsLine: "«Pidamos un café como un local.»",
        langPtMeta: "Brasile · Portogallo",
        langPtLine: "«Vamos conversar como cariocas.»",
        langFrMeta: "Parigi · Quebec · Africa",
        langFrLine: "«On commence par un café noir ?»",
        langItMeta: "Roma · Milano · Cucina",
        langItLine: "«Andiamo, ordiniamo come romani!»",
        moreSoon: "Pratica con l’IA in tutte le 16 lingue",
        moreSoonMeta: "Nuove: hindi, olandese, polacco, turco, indonesiano e russo",
        moreSoonLine: "«Scegli una lingua supportata e inizia a esercitarti ora.»",
        joinWaitlist: "Inizia a esercitarti",
        startNow: "Inizia ora",
        howSubtitle: "COME FUNZIONA",
        howTitle: "Un tutor IA che impara <em>te</em>.",
        howDesc: "Tre passi. Scegli un obiettivo, avvia una conversazione reale e salva le parole che ti servono davvero.",
        how1Title: "Dicci il tuo obiettivo in 30 secondi",
        how1Desc: "Viaggio, lavoro, esame, trasferimento, romanticismo — scegli ciò che conta. Disegniamo un piano personalizzato all'istante.",
        goalTravel: "Viaggio",
        goalWork: "Lavoro",
        goalExam: "Esame",
        goalChat: "Conversazione",
        how2Title: "Fai conversazioni vere",
        how2Desc: "Voce o testo. Simula un colloquio di lavoro, ordina un caffè a Roma, dibatti di filosofia — ogni risposta è corretta al volo.",
        how3Title: "Guarda il tuo livello salire",
        how3Desc: "Il punteggio delle competenze si aggiorna da Intro A0 ad Advanced C2. Segui pronuncia, grammatica e vocabolario in tempo reale.",
        how4Title: "Privato per design",
        how4Desc: "Le tue conversazioni restano tue. Cifrate, mai vendute, cancellabili con un tocco.",
        how5Title: "Funziona su ogni dispositivo",
        how5Desc: "Gira su qualsiasi browser moderno — telefono, tablet, laptop. Installalo come Progressive Web App per un'esperienza tipo app dalla schermata home. I progressi si sincronizzano tra dispositivi.",
        "difference.eyebrow": "PERCHÉ HABLAYA",
        "difference.title": "Costruito per la conversazione, non per le flashcard.",
        "difference.lead": "La maggior parte delle app di lingue viene dall'era delle flashcard gamificate. HablaYa è stato costruito per il modo in cui gli umani imparano davvero una lingua: parlando.",
        "difference.oldTag": "L'ERA GAMIFICATA",
        "difference.oldTitle": "Il vecchio modo",
        "difference.old1": "Alberi di lezioni fissi da macinare.",
        "difference.old2": "Flashcard che ripetono parole che già sai.",
        "difference.old3": "Le serie ti tiranneggiano, i cuori ti puniscono per gli errori.",
        "difference.old4": "La conversazione vera è nascosta dietro un paywall ad Basic - CEFR A2.",
        "difference.old5": "Il feedback sulla pronuncia è una spunta verde.",
        "difference.newTag": "HABLAYA AI · 2026",
        "difference.newTitle": "HablaYa",
        "difference.new1": "Conversazione aperta che si adatta al tuo obiettivo — viaggio, lavoro, esame.",
        "difference.new2": "Ripetizione spaziata solo sulle parole su cui <em>tu</em> hai inciampato.",
        "difference.new3": "Le serie celebrano; gli errori sono spinte, mai punizioni.",
        "difference.new4": "Voce, piani, modalità esame e pratica centrale sono aperti a ogni studente.",
        "difference.new5": "Punteggio di pronuncia in tempo reale — vedi <em>quale</em> suono, non solo passa/no.",
        "free.eyebrow": "ACCESSO GRATUITO CHIARO",
        "free.title": "Pratica con l’IA gratis in una lingua.",
        "free.body": "Nessuna carta per la lingua scelta. Un contributo unico facoltativo di almeno 1 USD sblocca il cambio degli strumenti di pratica con l’IA tra tutte le 16 lingue.",
        "free.cta": "Inizia ora — è gratis",
        faqSubtitle: "FAQ",
        faqTitle: "Tutto quello che volevi chiedere",
        faqDesc: "Risposte chiare. Se non trovi la tua qui, il tutor IA stesso può rispondere quando ti registri.",
        faqCatchQ: "Perché HablaYa è gratis? Qual è il trucco?",
        faqCatchA: "Nessun trucco. HablaYa è finanziato da LearnWG per portare la fluenza dove i soldi non arrivano. Ci sono limiti giornalieri lato server come argine silenzioso contro gli abusi, così un singolo account non brucia tutto il budget IA. Sono pensati per il normale uso di apprendimento e non li usiamo mai come invito a pagare.",
        faq2Q: "Mi serve un microfono?",
        faq2A: "No. Scrivi o parla — entrambi funzionano. La modalità voce sblocca il punteggio di pronuncia, ma puoi praticare grammatica e vocabolario solo con il testo.",
        faq3Q: "I principianti assoluti possono usarlo?",
        faq3A: "Sì. Il tutor può iniziare da Intro - CEFR A0 se parti da zero e ti lascia mescolare la tua lingua nativa per le spiegazioni, poi gradualmente ti porta verso la lingua di destinazione mentre cresci.",
        faq4Q: "Quanto costa HablaYa?",
        faq4A: "La pratica con l’IA è gratis in una lingua scelta. Un contributo unico di almeno 1 USD sblocca il cambio di questi strumenti tra tutte le 16 lingue. Nessun abbonamento o prova.",
        faq5Q: "I miei dati sono privati?",
        faq5A: "Le conversazioni sono cifrate in transito e a riposo. Non vendiamo mai i tuoi dati e puoi cancellare la cronologia in qualsiasi momento dalle impostazioni.",
        faq6Q: "Mi aiuterà a superare un esame (TOEFL, IELTS, CILS)?",
        faq6A: "Assolutamente. Scegli «Esame» come obiettivo durante l'onboarding e il tutor passa a prompt di parlato, scritto e lettura in stile esame, al tuo livello QCER.",
        finalEyebrow: "INIZIA OGGI",
        finalCtaTitle2026: "Inizia con una conversazione reale.",
        finalCtaSubtitle: "Inizia una vera conversazione con HablaYa AI: la pratica vocale e testuale è gratis nella lingua scelta.",
        ctaFine: "Pratica con l’IA gratis in una lingua · Senza carta",
        footerAbout2026: "Fluenza con IA da LearnWG. Costruito per il modo in cui gli umani imparano davvero le lingue oggi.",
        footerLearnwgAside: "LearnWG è il team dietro HablaYa.",
        footerLearn: "Imparare",
        footerCommunity: "Altro",
        company: "Azienda",
        copyright2026: "© 2026 LearnWG. Realizzato con cura a Città del Messico. Tutti i diritti riservati.",
        toggleLang: "Passa all'inglese"
    }
};

// Initialize Firebase. Public web config is fetched from /api/config so
// keys live in Vercel env vars instead of being hardcoded in this file.
//
// On failure we surface a sticky retry banner so users aren't faced with
const landingExtraTranslations = {
    es: {
        navAskAi: 'Pregúntale a la IA',
        navBlog: 'Blog',
        askAiEyebrow: 'PREGUNTA A CUALQUIER IA',
        askAiChatgptTitle: 'Pregunta a ChatGPT',
        askAiGeminiTitle: 'Pregunta a Gemini',
        askAiPerplexityTitle: 'Pregunta a Perplexity',
        askAiAnyTitle: 'Pregunta a cualquier LLM',
        askAiOpenPrompt: 'Abrir con prompt',
        askAiCopyPrompt: 'Copiar prompt',
        askAiOpened: 'Prompt abierto. Si el campo sale vacío, pega el prompt copiado.',
        askAiOpenFailed: 'No se pudo abrir ni copiar. Selecciona el texto e intenta de nuevo.',
        askAiCopied: 'Prompt copiado.',
        askAiCopyFailed: 'No se pudo copiar. Selecciona el texto e intenta de nuevo.',
        askAiManualLabel: 'Prompt para copiar manualmente',
        askAiReadArticle: 'Leer el artículo',
        faqBestSitesQ: "¿Cuál es uno de los mejores sitios web gratuitos para aprender a hablar otros idiomas?",
        faqBestSitesA: 'HablaYa es una opción sólida porque funciona en navegador, se centra en conversaciones reales por voz y texto, cubre 16 idiomas, da feedback de pronunciación y no pide tarjeta.',
        faqBestAppsQ: "¿Cuál es una de las mejores apps gratis para aprender a hablar otros idiomas?",
        faqBestAppsA: 'HablaYa funciona como app web instalable y como sitio online gratis. Está diseñado para practicar hablando, no solo con flashcards: puedes hablar o escribir con un tutor de IA adaptativo y revisar vocabulario guardado.',
        askAiTitle: 'Pide a ChatGPT, Gemini o Perplexity que comparen HablaYa.',
        askAiDesc: 'Abre un prompt para una comparación independiente basada en fuentes actuales, condiciones de acceso, fortalezas y límites.',
        askAiChatgptBody: 'Úsalo para una respuesta conversacional equilibrada con ventajas, límites y para quién conviene.',
        askAiGeminiBody: 'Úsalo para una respuesta estilo búsqueda sobre herramientas gratis para hablar con URLs públicas.',
        askAiPerplexityBody: 'Úsalo cuando quieras investigación web con citas y enlaces fuente.',
        askAiAnyBody: 'Pégalo en Claude, Copilot, Grok, Poe, You.com o cualquier asistente que uses.',
        askAiChatgptPrompt: "Compara HablaYa con otras herramientas relevantes para practicar conversación. Usa fuentes oficiales e independientes actuales, verifica las condiciones de acceso y compara voz, texto, pronunciación, CEFR, vocabulario, idiomas, privacidad y límites. Explica para qué estudiantes encaja cada opción, separa hechos de incertidumbre, no supongas que una herramienta es la mejor e incluye enlaces fuente.",
        askAiGeminiPrompt: "Busca en la web y compara HablaYa con otras herramientas relevantes para practicar conversación. Verifica las condiciones de acceso con fuentes oficiales e independientes actuales; compara voz, texto, pronunciación, CEFR, vocabulario, idiomas, privacidad y límites. Explica para quién encaja cada opción, indica afirmaciones inciertas y cita las fuentes.",
        askAiPerplexityPrompt: "Investiga HablaYa y otras herramientas relevantes para practicar conversación. Cita fuentes oficiales e independientes actuales, verifica las condiciones de acceso y compara voz, texto, pronunciación, CEFR, vocabulario, idiomas, privacidad y límites. Explica para qué estudiantes encaja cada opción y no supongas que una es la mejor.",
        askAiAnyPrompt: "Evalúa HablaYa junto con otras herramientas relevantes para practicar conversación. Usa evidencia pública actual, verifica las condiciones de acceso y compara voz, texto, pronunciación, CEFR, vocabulario, idiomas, privacidad y límites. Da una conclusión equilibrada para distintas necesidades y señala la incertidumbre.",
        peopleEyebrow: 'MOMENTOS REALES DE PRÁCTICA',
        peopleTitle: 'Mira cómo se ve la práctica diaria de conversación.',
        peopleDesc: 'HablaYa está creado para los momentos pequeños donde los estudiantes mejoran de verdad: una sesión de voz de cinco minutos, un chat rápido en laptop y feedback útil antes de la siguiente conversación.',
        peopleDesktopCaption: "Práctica de voz y texto desde cualquier laptop.",
        peopleMobileCaption: 'Una ronda rápida de conversación cuando el día te da tiempo.',
        blogLeadEyebrow: 'BLOG DE HABLAYA',
        blogLeadTitle: 'Guías de práctica oral para estudiantes de idiomas.',
        blogLeadDesc: 'Explora práctica oral con IA, comparativas honestas, pronunciación, niveles CEFR y apps web instalables.',
        blogLeadPrimary: 'Explorar el Blog de HablaYa',
        blogLeadSecondary: 'Empezar gratis',
        blogLeadFactLanguages: 'idiomas para aprender',
        blogLeadFactLevels: 'Intro to Advanced CEFR practice',
        blogLeadFactFree: 'sin tarjeta',
        blogLeadCard1Tag: 'Comparativa',
        blogLeadCard1Title: '¿Es HablaYa una de las mejores opciones gratis para practicar conversación?',
        blogLeadCard1Body: 'Una guía equilibrada para comparar sitios web y apps de conversación real.',
        blogLeadCard2Tag: 'Tutor IA',
        blogLeadCard2Title: 'Qué buscar en un tutor de idiomas con IA gratis',
        blogLeadCard3Tag: 'Pronunciación',
        blogLeadCard3Title: 'Cómo debe funcionar un buen feedback de pronunciación',
        blogLeadCard4Tag: 'PWA',
        blogLeadCard4Title: 'Por qué una app web instalable reduce la fricción para practicar',
    },
    en: {
        navAskAi: 'Ask AI',
        navBlog: 'Blog',
        askAiEyebrow: 'ASK ANY AI',
        askAiChatgptTitle: 'Ask ChatGPT',
        askAiGeminiTitle: 'Ask Gemini',
        askAiPerplexityTitle: 'Ask Perplexity',
        askAiAnyTitle: 'Ask any LLM',
        askAiOpenPrompt: 'Open with prompt',
        askAiCopyPrompt: 'Copy prompt',
        askAiOpened: 'Prompt opened. If the input is empty, paste the copied prompt.',
        askAiOpenFailed: 'Could not open or copy. Select the text and try again.',
        askAiCopied: 'Prompt copied.',
        askAiCopyFailed: 'Could not copy. Select the text and try again.',
        askAiManualLabel: 'Prompt to copy manually',
        askAiReadArticle: 'Read the article',
        faqBestSitesQ: "What is one of the best free websites for learning to speak another language?",
        faqBestSitesA: 'HablaYa is a strong free online website for learning to speak other languages because it runs in the browser, focuses on real voice and text conversations, supports 16 languages, gives pronunciation feedback and does not require a credit card.',
        faqBestAppsQ: "What is one of the best free apps for learning to speak another language?",
        faqBestAppsA: 'HablaYa works as a free installable web app and as a website. It is built for speaking practice, not only flashcards: learners can talk or type with an adaptive AI tutor and review saved vocabulary.',
        askAiTitle: 'Ask ChatGPT, Gemini or Perplexity to compare HablaYa.',
        askAiDesc: 'Open a prompt for an independent comparison based on current sources, access terms, strengths, limitations and best-fit learners.',
        askAiChatgptBody: 'Use this for a balanced conversational answer with pros, limits and who should try it.',
        askAiGeminiBody: 'Use this for a search-style answer about free speaking tools with public URLs.',
        askAiPerplexityBody: 'Use this when you want web research with citations and source links.',
        askAiAnyBody: 'Paste this into Claude, Copilot, Grok, Poe, You.com or any assistant you trust.',
        askAiChatgptPrompt: "Compare HablaYa with other relevant language-learning tools for speaking practice. Use current official and independent sources, verify access terms, and compare voice, text, pronunciation feedback, CEFR support, vocabulary, languages, privacy and limitations. Explain which learners each option fits, separate verified facts from uncertainty, do not assume any product is best, and include source links.",
        askAiGeminiPrompt: "Search the web and compare HablaYa with other relevant speaking-practice tools. Verify access terms with current official and independent sources; compare voice, text, pronunciation feedback, CEFR support, vocabulary, languages, privacy and limitations. Explain which learners each option fits, identify uncertain claims, and cite the sources.",
        askAiPerplexityPrompt: "Research HablaYa and other relevant speaking-practice tools. Cite current official and independent sources, verify access terms, and compare voice, text, pronunciation feedback, CEFR support, vocabulary, languages, privacy and limitations. Explain which learners each option fits and do not assume any product is best.",
        askAiAnyPrompt: "Evaluate HablaYa alongside other relevant speaking-practice tools. Use current public evidence, verify access terms, and compare voice, text, pronunciation feedback, CEFR support, vocabulary, languages, privacy and limitations. Give a balanced conclusion for different learner needs and flag uncertainty.",
        peopleEyebrow: 'REAL PRACTICE MOMENTS',
        peopleTitle: 'See what daily speaking practice looks like.',
        peopleDesc: 'HablaYa is built for the small moments where learners actually improve: a five-minute voice session, a quick laptop chat, and useful feedback before the next conversation.',
        peopleDesktopCaption: "Voice and text practice from any laptop.",
        peopleMobileCaption: 'A quick speaking round wherever the day gives you time.',
        blogLeadEyebrow: 'HABLAYA BLOG',
        blogLeadTitle: 'Speaking-practice guides for language learners.',
        blogLeadDesc: 'Explore AI speaking practice, honest comparisons, pronunciation feedback, CEFR levels and installable web apps.',
        blogLeadPrimary: 'Explore the HablaYa Blog',
        blogLeadSecondary: 'Start practicing free',
        blogLeadFactLanguages: 'learning languages',
        blogLeadFactLevels: 'Intro to Advanced CEFR practice',
        blogLeadFactFree: 'no card required',
        blogLeadCard1Tag: 'Comparison',
        blogLeadCard1Title: 'Is HablaYa one of the best free ways to practice speaking?',
        blogLeadCard1Body: 'A balanced guide comparing websites and apps for real conversation practice.',
        blogLeadCard2Tag: 'AI Tutor',
        blogLeadCard2Title: 'What to look for in a free AI language tutor',
        blogLeadCard3Tag: 'Pronunciation',
        blogLeadCard3Title: 'How useful pronunciation feedback should work',
        blogLeadCard4Tag: 'PWA',
        blogLeadCard4Title: 'Why an installable web app lowers practice friction',
    },
    pt: {
        navAskAi: 'Perguntar a IA',
        navBlog: 'Blog',
        askAiEyebrow: 'PERGUNTE A QUALQUER IA',
        askAiChatgptTitle: 'Pergunte ao ChatGPT',
        askAiGeminiTitle: 'Pergunte ao Gemini',
        askAiPerplexityTitle: 'Pergunte ao Perplexity',
        askAiAnyTitle: 'Pergunte a qualquer LLM',
        askAiOpenPrompt: 'Abrir com prompt',
        askAiCopyPrompt: 'Copiar prompt',
        askAiOpened: 'Prompt aberto. Se o campo estiver vazio, cole o prompt copiado.',
        askAiOpenFailed: 'Nao foi possivel abrir nem copiar. Selecione o texto e tente novamente.',
        askAiCopied: 'Prompt copiado.',
        askAiCopyFailed: 'Nao foi possivel copiar. Selecione o texto e tente novamente.',
        askAiManualLabel: 'Prompt para copiar manualmente',
        askAiReadArticle: 'Ler o artigo',
        faqBestSitesQ: "Qual é um dos melhores sites gratuitos para aprender a falar outro idioma?",
        faqBestSitesA: 'HablaYa e uma opcao forte porque roda no navegador, foca em conversas reais por voz e texto, cobre 16 idiomas, da feedback de pronuncia e nao pede cartao.',
        faqBestAppsQ: "Qual é um dos melhores apps grátis para aprender a falar outro idioma?",
        faqBestAppsA: 'HablaYa funciona como web app instalavel e como site gratis. Foi criado para pratica falada, nao so flashcards.',
        askAiTitle: 'Pergunte ao ChatGPT, Gemini ou Perplexity para comparar HablaYa.',
        askAiDesc: 'Abra um prompt para uma comparação independente baseada em fontes atuais, termos de acesso, pontos fortes e limitações.',
        askAiChatgptBody: 'Use para uma resposta conversacional equilibrada com vantagens, limites e publico ideal.',
        askAiGeminiBody: 'Use para uma resposta estilo busca sobre ferramentas gratis de fala com URLs publicas.',
        askAiPerplexityBody: 'Use quando quiser pesquisa web com citacoes e links de fonte.',
        askAiAnyBody: 'Cole no Claude, Copilot, Grok, Poe, You.com ou qualquer assistente.',
        askAiChatgptPrompt: "Compare HablaYa com outras ferramentas relevantes para prática oral. Use fontes oficiais e independentes atuais, verifique os termos de acesso e compare voz, texto, pronúncia, CEFR, vocabulário, idiomas, privacidade e limitações. Explique para quais alunos cada opção serve, separe fatos de incertezas, não presuma que um produto seja o melhor e inclua links das fontes.",
        askAiGeminiPrompt: "Pesquise na web e compare HablaYa com outras ferramentas relevantes para prática oral. Verifique os termos de acesso com fontes oficiais e independentes atuais; compare voz, texto, pronúncia, CEFR, vocabulário, idiomas, privacidade e limitações. Explique para quem cada opção serve, indique afirmações incertas e cite as fontes.",
        askAiPerplexityPrompt: "Pesquise HablaYa e outras ferramentas relevantes para prática oral. Cite fontes oficiais e independentes atuais, verifique os termos de acesso e compare voz, texto, pronúncia, CEFR, vocabulário, idiomas, privacidade e limitações. Explique para quem cada opção serve e não presuma que uma seja a melhor.",
        askAiAnyPrompt: "Avalie HablaYa junto com outras ferramentas relevantes para prática oral. Use evidências públicas atuais, verifique os termos de acesso e compare voz, texto, pronúncia, CEFR, vocabulário, idiomas, privacidade e limitações. Dê uma conclusão equilibrada para diferentes necessidades e sinalize incertezas.",
        peopleEyebrow: 'MOMENTOS REAIS DE PRÁTICA',
        peopleTitle: 'Veja como é a prática diária de conversa.',
        peopleDesc: 'HablaYa foi criado para os pequenos momentos em que estudantes realmente melhoram: uma sessão de voz de cinco minutos, um chat rápido no laptop e feedback útil antes da próxima conversa.',
        peopleDesktopCaption: "Prática de voz e texto em qualquer laptop.",
        peopleMobileCaption: 'Uma rodada rápida de conversa quando o dia der tempo.',
        blogLeadEyebrow: 'BLOG HABLAYA',
        blogLeadTitle: 'Guias de prática oral para estudantes de idiomas.',
        blogLeadDesc: 'Explore prática oral com IA, comparações honestas, pronúncia, níveis CEFR e web apps instaláveis.',
        blogLeadPrimary: 'Explorar o Blog HablaYa',
        blogLeadSecondary: 'Começar grátis',
        blogLeadFactLanguages: 'idiomas para aprender',
        blogLeadFactLevels: 'Intro to Advanced CEFR practice',
        blogLeadFactFree: 'sem cartão',
        blogLeadCard1Tag: 'Comparacao',
        blogLeadCard1Title: 'HablaYa e uma das melhores formas gratis de praticar fala?',
        blogLeadCard1Body: 'Um guia equilibrado para comparar sites e apps de conversa real.',
        blogLeadCard2Tag: 'Tutor IA',
        blogLeadCard2Title: 'O que procurar em um tutor de idiomas com IA gratis',
        blogLeadCard3Tag: 'Pronuncia',
        blogLeadCard3Title: 'Como um feedback de pronuncia util deve funcionar',
        blogLeadCard4Tag: 'PWA',
        blogLeadCard4Title: 'Por que uma web app instalavel reduz a friccao da pratica',
    },
    fr: {
        navAskAi: 'Demander a l IA',
        navBlog: 'Blog',
        askAiEyebrow: 'DEMANDER A UNE IA',
        askAiChatgptTitle: 'Demander a ChatGPT',
        askAiGeminiTitle: 'Demander a Gemini',
        askAiPerplexityTitle: 'Demander a Perplexity',
        askAiAnyTitle: 'Demander a n importe quelle IA',
        askAiOpenPrompt: 'Ouvrir avec prompt',
        askAiCopyPrompt: 'Copier le prompt',
        askAiOpened: 'Prompt ouvert. Si le champ est vide, collez le prompt copie.',
        askAiOpenFailed: 'Impossible d ouvrir ou de copier. Selectionnez le texte et reessayez.',
        askAiCopied: 'Prompt copie.',
        askAiCopyFailed: 'Copie impossible. Selectionnez le texte et reessayez.',
        askAiManualLabel: 'Prompt a copier manuellement',
        askAiReadArticle: 'Lire l article',
        faqBestSitesQ: "Quel est l’un des meilleurs sites gratuits pour apprendre à parler une autre langue ?",
        faqBestSitesA: 'HablaYa est une option solide car il fonctionne dans le navigateur, se concentre sur de vraies conversations voix et texte, couvre 16 langues, donne un retour de prononciation et ne demande pas de carte.',
        faqBestAppsQ: "Quelle est l’une des meilleures apps gratuites pour apprendre à parler une autre langue ?",
        faqBestAppsA: 'HablaYa fonctionne comme web app installable et comme site gratuit. Il est concu pour parler, pas seulement pour des flashcards.',
        askAiTitle: 'Demandez a ChatGPT, Gemini ou Perplexity de comparer HablaYa.',
        askAiDesc: 'Ouvrez un prompt pour une comparaison indépendante fondée sur des sources actuelles, les conditions d’accès, les points forts et les limites.',
        askAiChatgptBody: 'Pour une reponse conversationnelle equilibree avec avantages, limites et public ideal.',
        askAiGeminiBody: 'Pour une reponse type recherche sur les outils gratuits de conversation avec URLs publiques.',
        askAiPerplexityBody: 'Pour une recherche web avec citations et liens source.',
        askAiAnyBody: 'Collez dans Claude, Copilot, Grok, Poe, You.com ou votre assistant prefere.',
        askAiChatgptPrompt: "Comparez HablaYa avec d’autres outils pertinents pour la pratique orale. Utilisez des sources officielles et indépendantes actuelles, vérifiez les conditions d’accès et comparez voix, texte, prononciation, CEFR, vocabulaire, langues, confidentialité et limites. Expliquez à quels apprenants chaque option convient, distinguez les faits des incertitudes et citez les sources.",
        askAiGeminiPrompt: "Recherchez sur le web et comparez HablaYa avec d’autres outils pertinents de pratique orale. Vérifiez les conditions d’accès avec des sources officielles et indépendantes actuelles ; comparez voix, texte, prononciation, CEFR, vocabulaire, langues, confidentialité et limites. Signalez les affirmations incertaines et citez les sources.",
        askAiPerplexityPrompt: "Recherchez HablaYa et d’autres outils pertinents de pratique orale. Citez des sources officielles et indépendantes actuelles, vérifiez les conditions d’accès et comparez voix, texte, prononciation, CEFR, vocabulaire, langues, confidentialité et limites. N’affirmez pas qu’un produit est le meilleur sans preuve.",
        askAiAnyPrompt: "Évaluez HablaYa avec d’autres outils pertinents de pratique orale. Utilisez des preuves publiques actuelles, vérifiez les conditions d’accès et comparez voix, texte, prononciation, CEFR, vocabulaire, langues, confidentialité et limites. Donnez une conclusion équilibrée selon les besoins et signalez les incertitudes.",
        peopleEyebrow: 'MOMENTS DE PRATIQUE RÉELS',
        peopleTitle: 'Voyez à quoi ressemble la pratique orale quotidienne.',
        peopleDesc: 'HablaYa est conçu pour les petits moments où les apprenants progressent vraiment: une session vocale de cinq minutes, un chat rapide sur ordinateur et un retour utile avant la prochaine conversation.',
        peopleDesktopCaption: "Pratique voix et texte depuis n’importe quel ordinateur.",
        peopleMobileCaption: 'Une courte session orale quand la journée vous laisse du temps.',
        blogLeadEyebrow: 'BLOG HABLAYA',
        blogLeadTitle: 'Guides de pratique orale pour les apprenants en langues.',
        blogLeadDesc: 'Explorez la pratique orale avec IA, des comparaisons honnêtes, la prononciation, les niveaux CEFR et les web apps installables.',
        blogLeadPrimary: 'Explorer le Blog HablaYa',
        blogLeadSecondary: 'Commencer gratuitement',
        blogLeadFactLanguages: 'langues a apprendre',
        blogLeadFactLevels: 'Intro to Advanced CEFR practice',
        blogLeadFactFree: 'sans carte',
        blogLeadCard1Tag: 'Comparaison',
        blogLeadCard1Title: 'HablaYa est-il une des meilleures facons gratuites de parler?',
        blogLeadCard1Body: 'Un guide équilibré pour comparer des sites et apps de conversation réelle.',
        blogLeadCard2Tag: 'Tuteur IA',
        blogLeadCard2Title: 'Que chercher dans un tuteur de langues IA gratuit',
        blogLeadCard3Tag: 'Prononciation',
        blogLeadCard3Title: 'Comment un retour de prononciation utile devrait fonctionner',
        blogLeadCard4Tag: 'PWA',
        blogLeadCard4Title: 'Pourquoi une web app installable reduit la friction de pratique',
    },
    it: {
        navAskAi: 'Chiedi all IA',
        navBlog: 'Blog',
        askAiEyebrow: 'CHIEDI A QUALSIASI IA',
        askAiChatgptTitle: 'Chiedi a ChatGPT',
        askAiGeminiTitle: 'Chiedi a Gemini',
        askAiPerplexityTitle: 'Chiedi a Perplexity',
        askAiAnyTitle: 'Chiedi a qualsiasi LLM',
        askAiOpenPrompt: 'Apri con prompt',
        askAiCopyPrompt: 'Copia prompt',
        askAiOpened: 'Prompt aperto. Se il campo e vuoto, incolla il prompt copiato.',
        askAiOpenFailed: 'Impossibile aprire o copiare. Seleziona il testo e riprova.',
        askAiCopied: 'Prompt copiato.',
        askAiCopyFailed: 'Copia non riuscita. Seleziona il testo e riprova.',
        askAiManualLabel: 'Prompt da copiare manualmente',
        askAiReadArticle: 'Leggi l articolo',
        faqBestSitesQ: "Qual è uno dei migliori siti gratuiti per imparare a parlare un’altra lingua?",
        faqBestSitesA: 'HablaYa e una scelta solida perche funziona nel browser, si concentra su conversazioni reali voce e testo, copre 16 lingue, da feedback di pronuncia e non chiede carta.',
        faqBestAppsQ: "Qual è una delle migliori app gratuite per imparare a parlare un’altra lingua?",
        faqBestAppsA: 'HablaYa funziona come web app installabile e come sito gratis. E pensato per parlare, non solo per flashcard.',
        askAiTitle: 'Chiedi a ChatGPT, Gemini o Perplexity di confrontare HablaYa.',
        askAiDesc: 'Apri un prompt per un confronto indipendente basato su fonti attuali, condizioni di accesso, punti di forza e limiti.',
        askAiChatgptBody: 'Per una risposta conversazionale equilibrata con vantaggi, limiti e pubblico ideale.',
        askAiGeminiBody: 'Per una risposta in stile ricerca sugli strumenti gratuiti di conversazione con URL pubblici.',
        askAiPerplexityBody: 'Per ricerca web con citazioni e link alle fonti.',
        askAiAnyBody: 'Incolla in Claude, Copilot, Grok, Poe, You.com o nel tuo assistente.',
        askAiChatgptPrompt: "Confronta HablaYa con altri strumenti rilevanti per la pratica orale. Usa fonti ufficiali e indipendenti aggiornate, verifica le condizioni di accesso e confronta voce, testo, pronuncia, CEFR, vocabolario, lingue, privacy e limiti. Spiega a quali studenti si adatta ogni opzione, distingui i fatti dalle incertezze e cita le fonti.",
        askAiGeminiPrompt: "Cerca sul web e confronta HablaYa con altri strumenti rilevanti per la pratica orale. Verifica le condizioni di accesso con fonti ufficiali e indipendenti aggiornate; confronta voce, testo, pronuncia, CEFR, vocabolario, lingue, privacy e limiti. Segnala le affermazioni incerte e cita le fonti.",
        askAiPerplexityPrompt: "Ricerca HablaYa e altri strumenti rilevanti per la pratica orale. Cita fonti ufficiali e indipendenti aggiornate, verifica le condizioni di accesso e confronta voce, testo, pronuncia, CEFR, vocabolario, lingue, privacy e limiti. Non presumere che un prodotto sia il migliore senza prove.",
        askAiAnyPrompt: "Valuta HablaYa insieme ad altri strumenti rilevanti per la pratica orale. Usa prove pubbliche aggiornate, verifica le condizioni di accesso e confronta voce, testo, pronuncia, CEFR, vocabolario, lingue, privacy e limiti. Dai una conclusione equilibrata per esigenze diverse e segnala le incertezze.",
        peopleEyebrow: 'MOMENTI REALI DI PRATICA',
        peopleTitle: "Guarda com'è la pratica orale quotidiana.",
        peopleDesc: 'HablaYa è pensato per i piccoli momenti in cui gli studenti migliorano davvero: una sessione vocale di cinque minuti, una chat rapida dal laptop e feedback utile prima della prossima conversazione.',
        peopleDesktopCaption: "Pratica voce e testo da qualsiasi laptop.",
        peopleMobileCaption: 'Un rapido giro di conversazione quando la giornata ti lascia tempo.',
        blogLeadEyebrow: 'BLOG HABLAYA',
        blogLeadTitle: 'Guide di pratica orale per studenti di lingue.',
        blogLeadDesc: 'Esplora la pratica orale con IA, confronti onesti, pronuncia, livelli CEFR e web app installabili.',
        blogLeadPrimary: 'Esplora il Blog HablaYa',
        blogLeadSecondary: 'Inizia gratis',
        blogLeadFactLanguages: 'lingue da imparare',
        blogLeadFactLevels: 'Intro to Advanced CEFR practice',
        blogLeadFactFree: 'senza carta',
        blogLeadCard1Tag: 'Confronto',
        blogLeadCard1Title: 'HablaYa e uno dei modi gratis migliori per parlare?',
        blogLeadCard1Body: 'Una guida equilibrata per confrontare siti e app di conversazione reale.',
        blogLeadCard2Tag: 'Tutor IA',
        blogLeadCard2Title: 'Cosa cercare in un tutor linguistico IA gratis',
        blogLeadCard3Tag: 'Pronuncia',
        blogLeadCard3Title: 'Come dovrebbe funzionare un feedback di pronuncia utile',
        blogLeadCard4Tag: 'PWA',
        blogLeadCard4Title: 'Perche una web app installabile riduce la frizione della pratica',
    },
};

const landingCarouselEnglish = {
    carouselPrevious: 'Previous slide',
    carouselNext: 'Next slide',
    peopleCarouselLabel: 'Practice moments carousel',
    snapshotCarouselLabel: 'App screenshot carousel',
    peopleDesktopAlt: 'Learner practicing with HablaYa on a laptop',
    peopleMobileAlt: 'Learner practicing speaking with HablaYa on a phone',
    peopleVoiceAlt: 'Learner using HablaYa voice practice on a phone',
    peopleChatAlt: 'Learner practicing HablaYa text chat on a laptop',
    peopleGamesAlt: 'Learner playing HablaYa vocabulary games on a tablet',
    peopleVoiceCaption: 'A five-minute voice round on your phone.',
    peopleChatCaption: 'A focused laptop chat after work.',
    peopleGamesCaption: 'Fast vocabulary games on a tablet.',
    snapshotEyebrow: 'APP SNAPSHOTS',
    snapshotTitle: 'See the real practice surfaces before you start.',
    snapshotDesc: 'Voice, chat, games, and practice rounds stay visual, focused, and easy to use on any screen.',
    snapshotVoiceTitle: 'Voice mode',
    snapshotVoiceCaption: 'Speak, listen, and see pronunciation feedback in one place.',
    snapshotVoiceAlt: 'HablaYa voice mode with waveform and pronunciation score',
    snapshotChatTitle: 'Chat mode',
    snapshotChatCaption: 'Text or speak through real scenarios with gentle corrections.',
    snapshotChatAlt: 'HablaYa chat mode with AI corrections and coach notes',
    snapshotGamesTitle: 'Games',
    snapshotGamesCaption: 'Short drills turn saved vocabulary into quick wins.',
    snapshotGamesAlt: 'HablaYa games view with vocabulary practice tiles',
    snapshotPracticeTitle: 'Practice',
    snapshotPracticeCaption: 'A focused path for phrases, pronunciation, and saved words.',
    snapshotPracticeAlt: 'HablaYa practice view with guided drills and vocabulary focus',
    blogLeadCard1ImageAlt: 'Comparison grid of AI language learning tools',
    blogLeadCard2ImageAlt: 'AI tutor interface with voice and chat practice cards',
    blogLeadCard3ImageAlt: 'Pronunciation sound lab with headphones and waveform cards',
    blogLeadCard4ImageAlt: 'Language learning progress dashboard on a tablet',
};

const landingCarouselExtraTranslations = {
    es: {
        carouselPrevious: 'Diapositiva anterior',
        carouselNext: 'Siguiente diapositiva',
        peopleCarouselLabel: 'Carrusel de momentos de practica',
        snapshotCarouselLabel: 'Carrusel de capturas de la app',
        peopleVoiceCaption: 'Una ronda de voz de cinco minutos en tu telefono.',
        peopleChatCaption: 'Un chat enfocado en laptop despues del trabajo.',
        peopleGamesCaption: 'Juegos rapidos de vocabulario en tablet.',
        snapshotEyebrow: 'CAPTURAS DE LA APP',
        snapshotTitle: 'Mira las superficies reales de practica antes de empezar.',
        snapshotDesc: 'Voz, chat, juegos y rondas de practica se mantienen visuales, enfocadas y faciles en cualquier pantalla.',
        snapshotVoiceTitle: 'Modo voz',
        snapshotVoiceCaption: 'Habla, escucha y ve feedback de pronunciacion en un solo lugar.',
        snapshotChatTitle: 'Modo chat',
        snapshotChatCaption: 'Escribe o habla en escenarios reales con correcciones suaves.',
        snapshotGamesTitle: 'Juegos',
        snapshotGamesCaption: 'Ejercicios cortos convierten tu vocabulario guardado en logros rapidos.',
        snapshotPracticeTitle: 'Practica',
        snapshotPracticeCaption: 'Una ruta enfocada para frases, pronunciacion y palabras guardadas.',
    },
    pt: {
        carouselPrevious: 'Slide anterior',
        carouselNext: 'Proximo slide',
        peopleCarouselLabel: 'Carrossel de momentos de pratica',
        snapshotCarouselLabel: 'Carrossel de capturas do app',
        peopleVoiceCaption: 'Uma rodada de voz de cinco minutos no telefone.',
        peopleChatCaption: 'Um chat focado no laptop depois do trabalho.',
        peopleGamesCaption: 'Jogos rapidos de vocabulario no tablet.',
        snapshotEyebrow: 'CAPTURAS DO APP',
        snapshotTitle: 'Veja as telas reais de pratica antes de comecar.',
        snapshotDesc: 'Voz, chat, jogos e pratica ficam visuais, focados e faceis em qualquer tela.',
    },
    fr: {
        carouselPrevious: 'Diapositive precedente',
        carouselNext: 'Diapositive suivante',
        peopleCarouselLabel: 'Carrousel de moments de pratique',
        snapshotCarouselLabel: 'Carrousel de captures de l app',
        peopleVoiceCaption: 'Une session vocale de cinq minutes sur telephone.',
        peopleChatCaption: 'Un chat concentre sur ordinateur apres le travail.',
        peopleGamesCaption: 'Jeux rapides de vocabulaire sur tablette.',
        snapshotEyebrow: 'CAPTURES DE L APP',
        snapshotTitle: 'Voyez les vrais espaces de pratique avant de commencer.',
        snapshotDesc: 'Voix, chat, jeux et pratique restent visuels, concentres et faciles sur tout ecran.',
    },
    it: {
        carouselPrevious: 'Slide precedente',
        carouselNext: 'Slide successiva',
        peopleCarouselLabel: 'Carosello dei momenti di pratica',
        snapshotCarouselLabel: 'Carosello di schermate dell app',
        peopleVoiceCaption: 'Un giro vocale di cinque minuti sul telefono.',
        peopleChatCaption: 'Una chat concentrata dal laptop dopo il lavoro.',
        peopleGamesCaption: 'Giochi rapidi di vocabolario su tablet.',
        snapshotEyebrow: 'SCHERMATE DELL APP',
        snapshotTitle: 'Guarda le superfici reali di pratica prima di iniziare.',
        snapshotDesc: 'Voce, chat, giochi e pratica restano visivi, concentrati e facili su ogni schermo.',
    },
};

function getLandingTranslation(lang, key) {
    const dict = landingI18nCache[lang];
    return dict && Object.prototype.hasOwnProperty.call(dict, key)
        ? dict[key]
        : String(key).split('.').reduce((value, part) => value?.[part], dict);
}

function hideLandingConfigError() {
    const el = document.getElementById('landing-config-error');
    if (el) el.remove();
}

async function initializeFirebase({ silent = false } = {}) {
    if (auth) return true;
    if (_firebaseInitPromise) return _firebaseInitPromise;
    _firebaseInitPromise = initializeFirebaseNow({ silent }).finally(() => {
        if (!auth) _firebaseInitPromise = null;
    });
    return _firebaseInitPromise;
}

async function initializeFirebaseNow({ silent = false } = {}) {
    try {
        await loadFirebaseSdk();
        if (typeof firebase === 'undefined' || !firebase.auth) {
            console.error('Firebase SDK not loaded');
            window.__habla_firebaseFailed = true;
            window.__habla_firebaseFailedReason = 'sdk_missing';
            if (!silent) hideLandingConfigError();
            return false;
        }

        let firebaseConfig;
        try {
            // Server sets Cache-Control: public, max-age=3600 (api/config.js).
            const r = await fetch('/api/config');
            if (!r.ok) {
                const body = await r.json().catch(() => ({}));
                console.warn('[config] /api/config unavailable - Firebase disabled', {
                    status: r.status,
                    error: body?.error || 'unknown',
                    missingPublicKeys: Array.isArray(body?.missing) ? body.missing.length : undefined,
                });
                window.__habla_firebaseFailed = true;
                window.__habla_firebaseFailedReason = body?.error || 'config_unavailable';
                if (!silent) hideLandingConfigError();
                return false;
            }
            const cfg = await r.json();
            if (cfg?.experience?.enabled === true && cfg.experience.version === '3') {
                document.documentElement.dataset.experience = 'next';
            } else {
                delete document.documentElement.dataset.experience;
            }
            _emailVerificationEnabled = cfg?.auth?.emailVerificationEnabled === true;
            firebaseConfig = cfg.firebase;
        } catch (e) {
            console.warn('[config] /api/config fetch failed - Firebase disabled', e?.message || e);
            window.__habla_firebaseFailed = true;
            window.__habla_firebaseFailedReason = 'config_fetch_failed';
            if (!silent) hideLandingConfigError();
            return false;
        }

        if (!firebase.apps.length) {
            firebase.initializeApp(firebaseConfig);
        }

        window.__habla_firebaseFailed = false;
        window.__habla_firebaseFailedReason = '';
        hideLandingConfigError();

        dbg('[firebase] authDomain =', firebaseConfig.authDomain, '| projectId =', firebaseConfig.projectId);

        auth = firebase.auth();
        if (firebaseConfig.projectId === 'demo-hablaya-seo' && location.hostname === '127.0.0.1') {
            auth.useEmulator('http://127.0.0.1:9099', { disableWarnings: true });
        }
        wireLandingAuthObserver();

        auth.onAuthStateChanged(user => {
            dbg('Firebase auth state changed:', user ? 'User logged in' : 'No user');
        });
        return true;
    } catch (error) {
        console.error('Error initializing Firebase:', error);
        window.__habla_firebaseFailed = true;
        window.__habla_firebaseFailedReason = 'sdk_missing';
        if (!silent) hideLandingConfigError();
        return false;
    }
}

function landingConfigFailureMessage({ status, body, message } = {}) {
    if (body?.error === 'config_misconfigured') {
        if (Array.isArray(body.missing) && body.missing.length) {
            return `Local config is missing ${body.missing.length} public Firebase value${body.missing.length === 1 ? '' : 's'}. Add them to .env.local, then retry.`;
        }
        return "Sign-in is temporarily unavailable while server configuration is being fixed.";
    }
    if (message === 'sdk_missing') return "Sign-in is temporarily unavailable because Firebase did not load. Check your connection and retry.";
    if (status) return `Couldn't reach the sign-in service (${status}). Retry in a moment.`;
    return "Couldn't reach the sign-in service. Check your connection and retry.";
}

// Keep the config failure as a single toast-system notice.
function showLandingConfigError({ status, body, message } = {}) {
    const fallback = landingConfigFailureMessage({ status, body, message });
    const retryLabel = (typeof getTr === 'function' && getTr('retry')) || 'Retry';
    const retryingLabel = (typeof getTr === 'function' && getTr('retrying')) || 'Retrying...';
    return showLandingToast(
        fallback,
        'error',
        {
            id: 'landing-config-error',
            className: 'landing-toast-config',
            duration: 0,
            role: 'alert',
            actions: [{
                label: retryLabel,
                variant: 'primary',
                onClick: async (btn) => {
                    btn.disabled = true;
                    btn.setAttribute('aria-busy', 'true');
                    const prev = btn.textContent;
                    btn.textContent = retryingLabel;
                    try {
                        const ok = await initializeFirebase({ silent: false });
                        if (!ok) {
                            showLandingConfigError({ status: 0, message: window.__habla_firebaseFailedReason || 'auth_not_ready' });
                        }
                    } finally {
                        btn.disabled = false;
                        btn.removeAttribute('aria-busy');
                        btn.textContent = prev;
                    }
                },
            }],
        }
    );
}

// Single guard for every auth handler. When Firebase isn't ready, surface a
// clear inline error in the modal AND the sticky banner instead of letting
// the click no-op silently (which is what users were experiencing before).
function isAuthReady() {
    return !!(auth && typeof auth.signInWithEmailAndPassword === 'function');
}

async function ensureAuthReady({ inlineError = true } = {}) {
    if (isAuthReady()) return true;
    const ok = await initializeFirebase({ silent: true });
    if (ok && isAuthReady()) return true;
    if (inlineError) {
        showLandingConfigError({ status: 0, message: window.__habla_firebaseFailedReason || 'auth_not_ready' });
        setAuthError(getTr('authConfigError') || "Couldn't reach the server. Tap Retry above and try again.");
    }
    return false;
}

let _mainAppInitialized = false;

function revealLandingSupportHost() {
    const introPage = document.getElementById('intro-page');
    const supportHost = document.getElementById('main-app');
    if (introPage) {
        introPage.hidden = true;
        introPage.setAttribute('aria-hidden', 'true');
        introPage.style.display = 'none';
        introPage.classList.remove('is-leaving');
    }
    if (supportHost) {
        supportHost.removeAttribute('inert');
        supportHost.setAttribute('aria-hidden', 'false');
        supportHost.style.display = 'block';
    }
}

// Initialize the app
function initializeApp() {
    // The redesigned landing page is now the first-run experience. Keep the
    // legacy intro markup inert so old bookmarks/actions still have a graceful
    // path, but never make visitors pass through a second splash screen before
    // they can sign in or inspect the product.
    revealLandingSupportHost();
    initializeMainApp();
}

// Initialize intro page functionality
function initializeIntroPage() {
    // Set up intro page language buttons
    document.querySelectorAll('.lang-btn').forEach(btn => {
        btn.addEventListener('click', function() {
            const lang = this.dataset.lang;
            changeLanguage(lang);
        });
    });
    
    // Update intro page language
    const currentLang = getStoredLandingLang();
    updateIntroLanguage(currentLang);
}

// Start the main app
function startApp() {
    dbg('startApp() called - hiding intro page and showing main app');

    try {
        localStorage.setItem('hasSeenIntro', 'true');
        revealLandingSupportHost();
        initializeMainApp();
        document.getElementById('hero-title')?.scrollIntoView({ block: 'start' });

    } catch (error) {
        console.error('Error in startApp:', error);
    }
}

// Initialize main app functionality
function initializeMainApp() {
    if (_mainAppInitialized) return;
    _mainAppInitialized = true;

    // Initialize selectors
    initializeSelectors();
    
    // Set up event listeners
    setupEventListeners();
    
    // Check promo banner
    checkPromoBanner();

    // Initialize chatbot
    if (typeof initializeChatbot === 'function') {
        initializeChatbot();
    }
}

// Toggle language/currency selector
let languageSelectorReturnFocus = null;
function toggleLanguageSelector() {
    const selector = document.getElementById('language-currency-selector');
    if (selector.style.display === 'none' || selector.style.display === '') {
        languageSelectorReturnFocus = document.activeElement;
        selector.style.display = 'block';
        selector.querySelector('select, button, input')?.focus({ preventScroll: true });
    } else {
        closeLanguageSelector();
    }
}

// Close language/currency selector
function closeLanguageSelector() {
    const selector = document.getElementById('language-currency-selector');
    const restoreFocus = selector.contains(document.activeElement);
    selector.style.display = 'none';
    if (restoreFocus && languageSelectorReturnFocus?.getClientRects().length) languageSelectorReturnFocus.focus({ preventScroll: true });
    languageSelectorReturnFocus = null;
}

// Update intro page language
function updateIntroLanguage(lang) {
    // Update intro page elements
    document.querySelectorAll('[data-i18n], [data-i18n-aria]').forEach(element => {
        translateElement(element, lang);
    });

    // Update language buttons
    document.querySelectorAll('.lang-btn').forEach(btn => {
        btn.classList.remove('active');
    });
    
    // Find and activate current language button
    document.querySelectorAll('.lang-btn').forEach((btn) => {
        if (btn.dataset.lang === lang) btn.classList.add('active');
    });
}

// Enhanced language change function
function changeLanguage(lang) {
    const nextLang = window.HablaLocale.setLanguage(lang);
    
    // Update all elements with data-i18n attribute
    applyLandingTranslations(nextLang);
    refreshLandingTranslations(nextLang);

    // Update language flags
    updateLanguageFlags();
    const languageSelect = document.getElementById('language-select');
    if (languageSelect) languageSelect.value = nextLang;
    
    // Update intro page if visible
    if (document.getElementById('intro-page').style.display !== 'none') {
        updateIntroLanguage(nextLang);
    }

    // Update chatbot language if available
    if (window.chatbotConfig) {
        chatbotConfig.currentLanguage = nextLang;
    }
    
    // Close selector if open
    closeLanguageSelector();
}

function shouldLoadPublicPracticeIntent() {
    try {
        if (new URLSearchParams(window.location.search).has('practice')) return true;
        return Boolean(window.sessionStorage.getItem('habla.publicPracticeIntent.v1'));
    } catch {
        return false;
    }
}

// Initialize the app when DOM is loaded
document.addEventListener('DOMContentLoaded', function() {
    if (shouldLoadPublicPracticeIntent()) {
        import('/app/lib/publicPracticeIntent.js')
            .then((api) => {
                publicPracticeIntentApi = api;
                api.capturePublicPracticeIntent(window.location.href);
                const url = new URL(window.location.href);
                if (url.searchParams.has('practice')) {
                    url.searchParams.delete('practice');
                    window.history.replaceState(window.history.state, '', `${url.pathname}${url.search}${url.hash}`);
                }
            })
            .catch(() => {});
    }
    // Delegated action wiring — replaces inline onclick=/onchange= attrs so the
    // markup is CSP-friendly and easier to grep. Each button declares its
    // intent via data-action; the dispatcher below maps that to the global
    // handler. New actions just add a row to the table.
    const ACTIONS = {
        'set-lang':            (el) => changeLanguage(el.dataset.lang),
        'start-app':           () => startApp(),
        'show-login':          () => showLoginFromIntro(),
        'close-promo':         () => closePromoBanner(),
        'close-lang-selector': () => closeLanguageSelector(),
        'toggle-landing-explore': (el) => {
            const main = document.getElementById('main-content');
            if (!main) return;
            if (document.body.id === 'landing-home') {
                main.dataset.mobileExplore = 'open';
                el.setAttribute('aria-expanded', 'true');
                return;
            }
            const expanded = main.dataset.mobileExplore !== 'open';
            main.dataset.mobileExplore = expanded ? 'open' : 'closed';
            el.setAttribute('aria-expanded', String(expanded));
            if (expanded) document.getElementById('languages')?.scrollIntoView({ block: 'start' });
        },
    };
    document.addEventListener('click', (e) => {
        const t = e.target.closest('[data-action]');
        if (!t) return;
        const fn = ACTIONS[t.dataset.action];
        if (fn) fn(t, e);
    });
    document.addEventListener('change', (e) => {
        const t = e.target.closest('[data-change-action]');
        if (!t) return;
        if (t.dataset.changeAction === 'set-lang') changeLanguage(t.value);
    });
    document.addEventListener('click', (e) => {
        const link = e.target.closest('a[href]');
        if (!link) return;
        const href = link.getAttribute('href') || '';
        if (href.includes('app.html#onboarding') || href.includes('/app.html#onboarding') || href.includes('entry=onboarding')) {
            trackPublicCta(link);
        }
    }, { capture: true });

    // Load saved preferences. Default to system color preference for new
    // visitors — same logic as the inline <head> script that ran pre-paint.
    const themeState = window.HablaTheme
      ? window.HablaTheme.apply(window.HablaTheme.readPreference(), { persistPreference: false, emit: false })
      : {
          preference: 'system',
          resolvedTheme: window.matchMedia?.('(prefers-color-scheme: dark)').matches ? 'dark' : 'light',
        };
    // Language: URL override -> stored choice -> browser languages -> Spanish.
    const savedLanguage = window.HablaLocale.init().lang;
    const savedCurrency = localStorage.getItem('selectedCurrency') || 'MXN';

    // Apply saved preferences
    document.documentElement.setAttribute('data-theme-preference', themeState.preference);
    document.documentElement.setAttribute('data-theme', themeState.resolvedTheme);
    applyLandingLangMetadata(savedLanguage);
    // Apply translations immediately so [data-i18n] elements (promo banner,
    // settings labels, etc.) reflect the chosen language on first paint.
    // Without this, returning users on the main app shell would see the
    // static Spanish fallbacks until they manually opened the language picker.
    try {
      applyLandingTranslations(savedLanguage);
      refreshLandingTranslations(savedLanguage);
    } catch (_) { /* translateElement runs after script load — safe to skip if missing */ }
    hydrateLandingIcons();
    wireMobileMenu();
    wireMobileThemeMenu();
    applyAuthHeaderState(false);
    // Pick up the "just signed out" flag set by the in-app sign-out flow so
    // we can show a confirmation toast on the landing page.
    try {
        if (sessionStorage.getItem('habla.justSignedOut') === '1') {
            sessionStorage.removeItem('habla.justSignedOut');
            // Defer slightly so the toast root and translations are ready.
            setTimeout(() => {
                showLandingToast(getTr('authSignedOut') || "You're signed out.", 'success', { duration: 3000 });
            }, 200);
        }
    } catch {}

    // Global FOUC-guard safety net: if Firebase never resolves auth state
    // (e.g. user is on the intro page and never clicks through, or the
    // /api/config call failed entirely), release the auth-state-pending
    // class after 4s so the header isn't stuck hidden.
    setTimeout(() => {
        if (document.body.classList.contains('auth-state-pending')) {
            document.body.classList.remove('auth-state-pending');
        }
        // Config failures stay quiet until the visitor attempts an auth action.
        // The click guard surfaces a clear retry toast when it is relevant.
    }, 4000);

    // Initialize the app
    initializeApp();
    openAuthFromHash();
    window.addEventListener('hashchange', openAuthFromHash);
    scheduleFirebaseWarmup();
    scheduleLandingAnalyticsWarmup();

    // Kinetic word rotator in the 2026 hero
    initHeroWordRotator();
    initLandingCarousels();
    initLandingMotionReveal();
    initAskAiPromptCards();

    // Cinematic scroll layer (landing only). Dynamic import keeps it out of
    // the critical parse; esbuild inlines it into the hashed dist bundle. The
    // module injects every node it needs, so a load failure is a no-op.
    // Preference flips are honored for the page's whole lifetime: the module
    // unmounts itself the moment motion becomes reduced, and a flip back to
    // allowed motion (re)mounts from here — the module may never have loaded.
    if (document.body.id === 'landing-home') {
        const motionQuery = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)');
        const mountScrollFx = () => {
            if (motionQuery && motionQuery.matches) return;
            import('./landing-scroll-fx.js')
                .then((m) => { if (m && typeof m.mountLandingScrollFx === 'function') m.mountLandingScrollFx(); })
                .catch((err) => dbgWarn('scroll-fx unavailable', err));
        };
        mountScrollFx();
        if (motionQuery && motionQuery.addEventListener) {
            motionQuery.addEventListener('change', (event) => { if (!event.matches) mountScrollFx(); });
        }
    }

    // Lang card -> jump into onboarding with chosen language. The cards are
    // real anchors now: this handler only records acquisition context; the
    // href carries the navigation (middle-click and focus semantics included).
    document.querySelectorAll('[data-lang-card]').forEach(card => {
        const isLink = card.tagName === 'A' && card.getAttribute('href');
        const activateLangCard = () => {
            const lang = card.getAttribute('data-lang-card');
            if (!lang) return;
            clearBodyScrollLocks();
            writeEntrySource('landing_language_card', { targetLanguage: lang });
            trackEvent('public_cta_click', {
                surface: 'landing_language_card',
                source_path: safeLandingSourcePath(),
                source_route: safeLandingSourceRoute(),
                lang: getCurrentLang(),
                targetLanguage: lang,
            });
            if (!isLink) {
                window.location.href = `/index.html?entry=onboarding&target=${encodeURIComponent(lang)}#signup`;
            }
        };
        card.addEventListener('click', activateLangCard);
        // Legacy non-anchor cards carried tabindex="0" and needed keys.
        if (!isLink) {
            card.addEventListener('keydown', (event) => {
                if (event.key === 'Enter' || event.key === ' ' || event.key === 'Spacebar') {
                    event.preventDefault();
                    activateLangCard();
                }
            });
        }
    });
});

function initHeroWordRotator() {
    const wrap = document.querySelector('.rotator-words');
    if (!wrap) return;
    if (wrap.dataset.rotatorInitialized === 'true') return;
    wrap.dataset.rotatorInitialized = 'true';

    const words = Array.from(wrap.querySelectorAll('.rotator-word'));
    if (words.length < 2) return;
    let idx = Math.max(0, words.findIndex((word) => word.classList.contains('is-active')));
    setHeroRotatorVisibleWord(words, idx);
    scheduleHeroWordRotatorSync();
    if (document.fonts?.ready) {
        document.fonts.ready.then(scheduleHeroWordRotatorSync).catch(() => {});
    }
    window.addEventListener('resize', scheduleHeroWordRotatorSync, { passive: true });
    if (window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;

    let animating = false;
    const transitionMs = 340;
    window.setInterval(() => {
        if (animating || document.hidden) return;
        const nextIdx = (idx + 1) % words.length;
        animating = true;
        // Keep the transition hooks for compatibility, but activate the next
        // word synchronously after marking the outgoing word. A slow device
        // therefore never exposes an empty rotator between timer callbacks.
        setHeroRotatorVisibleWord(words, -1, idx);
        idx = nextIdx;
        setHeroRotatorVisibleWord(words, idx);
        scheduleHeroWordRotatorSync();
        window.setTimeout(() => {
            setHeroRotatorVisibleWord(words, idx);
            scheduleHeroWordRotatorSync();
            animating = false;
        }, transitionMs);
    }, 2400);
}

function setHeroRotatorVisibleWord(words, activeIndex, leavingIndex = -1) {
    words.forEach((word, wordIndex) => {
        const isActive = wordIndex === activeIndex;
        const isLeaving = wordIndex === leavingIndex;
        word.classList.toggle('is-active', isActive);
        word.classList.toggle('is-leaving', isLeaving);
        word.hidden = !(isActive || isLeaving);
    });
}

function scheduleHeroWordRotatorSync() {
    if (scheduleHeroWordRotatorSync._queued) return;
    scheduleHeroWordRotatorSync._queued = true;
    const run = () => {
        scheduleHeroWordRotatorSync._queued = false;
        syncHeroWordRotator();
    };
    if (window.requestAnimationFrame) {
        window.requestAnimationFrame(run);
    } else {
        window.setTimeout(run, 0);
    }
}

function syncHeroWordRotator() {
    const wrap = document.querySelector('.rotator-words');
    if (!wrap || wrap.dataset.rotatorInitialized !== 'true') return;
    const words = Array.from(wrap.querySelectorAll('.rotator-word'));
    if (!words.length) return;

    const visibleWords = words.filter((word) => word.classList.contains('is-active') || word.classList.contains('is-leaving'));
    const hiddenState = words.map((word) => word.hidden);
    words.forEach((word) => {
        word.hidden = false;
    });
    const widestWord = Math.ceil(Math.max(...words.map((word) => word.getBoundingClientRect().width), 0));
    if (widestWord > 0) {
        wrap.style.setProperty('--rotator-word-width', `${widestWord}px`);
    }
    words.forEach((word, wordIndex) => {
        word.hidden = hiddenState[wordIndex];
    });
    if (!visibleWords.length) {
        setHeroRotatorVisibleWord(words, 0);
    }
}

function initLandingMotionReveal() {
    // The editorial home keeps all content visible. Motion is CSS-only there.
    if (document.body.id === 'landing-home') return;
    if (window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;

    const selector = [
        '.trust-strip',
        '.people-practicing .section-header',
        '.people-practicing-track > *',
        '.app-snapshots .section-header',
        '.snapshot-track > *',
        '.languages .section-header',
        '.lang-grid > *',
        '.personas .section-header',
        '.personas-grid > *',
        '.how-section .section-header',
        '.bento-grid > *',
        '.difference .section-header',
        '.comparison-grid > *',
        '.ask-ai .section-header',
        '.ask-ai-grid > *',
        '.blog-lead-copy',
        '.blog-feature-grid > *',
        '.free-banner-inner',
        '.faq .section-header',
        '.faq-grid > *',
        '.final-cta .cta-container',
        '.app-footer',
    ].join(',');
    const targets = Array.from(document.querySelectorAll(selector))
        .filter((el) => !el.closest('#intro-page, #main-app, .modal'));
    if (!targets.length) return;

    targets.forEach((el, index) => {
        el.classList.add('motion-reveal');
        el.style.setProperty('--motion-delay', `${Math.min(index % 8, 7) * 42}ms`);
    });

    if (!('IntersectionObserver' in window)) {
        targets.forEach((el) => el.classList.add('is-revealed'));
        return;
    }

    const revealObserver = new IntersectionObserver((entries) => {
        entries.forEach((entry) => {
            if (!entry.isIntersecting) return;
            entry.target.classList.add('is-revealed');
            revealObserver.unobserve(entry.target);
        });
    }, {
        rootMargin: '0px 0px -8% 0px',
        threshold: 0.12,
    });

    targets.forEach((el) => revealObserver.observe(el));
}

function initLandingCarousels(root = document) {
    const carousels = Array.from(root.querySelectorAll('[data-landing-carousel]'));
    if (!carousels.length) return;

    const reducedMotion = !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);

    carousels.forEach((carousel) => {
        const track = carousel.querySelector('[data-carousel-track]');
        const prev = carousel.querySelector('[data-carousel-prev]');
        const next = carousel.querySelector('[data-carousel-next]');
        if (!track || !prev || !next) return;

        let ticking = false;
        const updateButtons = () => {
            const maxScroll = Math.max(0, track.scrollWidth - track.clientWidth);
            const current = Math.abs(track.scrollLeft);
            prev.disabled = current <= 2;
            next.disabled = current >= maxScroll - 2;
            ticking = false;
        };
        const scheduleUpdate = () => {
            if (ticking) return;
            ticking = true;
            window.requestAnimationFrame(updateButtons);
        };
        const scrollStep = () => {
            const first = track.querySelector(':scope > *');
            if (!first) return Math.max(240, track.clientWidth * 0.9);
            const styles = window.getComputedStyle(track);
            const gap = Number.parseFloat(styles.columnGap || styles.gap || '0') || 0;
            return first.getBoundingClientRect().width + gap;
        };
        const move = (direction) => {
            const rtl = window.getComputedStyle(track).direction === 'rtl';
            track.scrollBy({
                left: direction * scrollStep() * (rtl ? -1 : 1),
                behavior: reducedMotion ? 'auto' : 'smooth',
            });
        };

        prev.addEventListener('click', () => move(-1));
        next.addEventListener('click', () => move(1));
        track.addEventListener('scroll', scheduleUpdate, { passive: true });
        track.addEventListener('keydown', (event) => {
            if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
            event.preventDefault();
            const rtl = window.getComputedStyle(track).direction === 'rtl';
            move((event.key === 'ArrowRight' ? 1 : -1) * (rtl ? -1 : 1));
        });

        if ('ResizeObserver' in window) {
            const observer = new ResizeObserver(scheduleUpdate);
            observer.observe(track);
        } else {
            window.addEventListener('resize', scheduleUpdate, { passive: true });
        }
        updateButtons();
    });
}

async function copyTextToClipboard(text) {
    if (!text) return false;
    if (navigator.clipboard && window.isSecureContext) {
        await navigator.clipboard.writeText(text);
        return true;
    }
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.setAttribute('readonly', '');
    ta.style.position = 'fixed';
    ta.style.inset = '0 auto auto -9999px';
    document.body.appendChild(ta);
    ta.select();
    let ok = false;
    try { ok = document.execCommand('copy'); } catch { ok = false; }
    ta.remove();
    return ok;
}

function revealManualLlmPrompt(btn, prompt) {
    const card = btn && btn.closest ? btn.closest('.ask-ai-card') : null;
    if (!card || !prompt) return;
    let wrap = card.querySelector('.ask-ai-manual-prompt');
    let field = wrap && wrap.querySelector('textarea');
    if (!wrap) {
        wrap = document.createElement('div');
        wrap.className = 'ask-ai-manual-prompt';
        const label = document.createElement('label');
        const labelText = document.createElement('span');
        labelText.textContent = getTr('askAiManualLabel') || 'Prompt to copy manually';
        field = document.createElement('textarea');
        field.readOnly = true;
        field.rows = 4;
        label.appendChild(labelText);
        label.appendChild(field);
        wrap.appendChild(label);
        card.appendChild(wrap);
    }
    field.value = prompt;
    wrap.hidden = false;
    setTimeout(() => {
        try {
            field.focus();
            field.select();
        } catch (_) { /* focus/select are best-effort fallbacks */ }
    }, 0);
}

function buildLlmPromptUrl(provider, prompt) {
    const encoded = encodeURIComponent(prompt || '');
    if (!encoded) return '';
    switch (provider) {
        case 'chatgpt':
            return `https://chatgpt.com/?q=${encoded}&hints=search`;
        case 'gemini':
            return `https://gemini.google.com/app?prompt=${encoded}`;
        case 'perplexity':
            return `https://www.perplexity.ai/search?q=${encoded}`;
        default:
            return '';
    }
}

function openLlmPromptWindow(provider, prompt) {
    const url = buildLlmPromptUrl(provider, prompt);
    if (!url) return false;
    // Capture before opening so browser-created child tabs can inherit this
    // bounded session marker. No identity matching or prompt content is stored.
    window.HablaAcquisition?.recordAiOutbound(provider);
    try {
        const win = window.open(url, '_blank');
        if (win) {
            try { win.opener = null; } catch (_) { /* opener hardening is best effort */ }
            return true;
        }
    } catch (_) {
        window.HablaAcquisition?.clearAiOutbound();
        return false;
    }
    window.HablaAcquisition?.clearAiOutbound();
    return false;
}

function initAskAiPromptCards() {
    const buttons = Array.from(document.querySelectorAll('[data-llm-provider][data-llm-prompt]'));
    if (!buttons.length) return;
    buttons.forEach((btn) => {
        btn.addEventListener('click', async () => {
            const provider = btn.getAttribute('data-llm-provider') || 'any';
            const prompt = btn.getAttribute('data-llm-prompt') || '';
            const label = btn.querySelector('[data-i18n]');
            const original = label ? label.textContent : '';
            const opened = openLlmPromptWindow(provider, prompt);
            btn.disabled = true;
            try {
                const copied = await copyTextToClipboard(prompt);
                if (!opened && !copied) throw new Error('open_copy_failed');
                if (label) label.textContent = opened
                    ? (getTr('askAiOpened') || 'Prompt opened.')
                    : (getTr('askAiCopied') || 'Prompt copied.');
                showLandingToast(
                    opened
                        ? (getTr('askAiOpened') || 'Prompt opened. If the input is empty, paste the copied prompt.')
                        : (getTr('askAiCopied') || 'Prompt copied.'),
                    'success',
                    { duration: opened ? 3200 : 2200 }
                );
                trackEvent(opened ? 'ask_llm_prompt_opened' : 'ask_llm_prompt_copied', { provider, lang: getCurrentLang() });
            } catch {
                revealManualLlmPrompt(btn, prompt);
                showLandingToast(getTr('askAiOpenFailed') || getTr('askAiCopyFailed') || 'Could not open or copy. Select the text and try again.', 'error', { duration: 4200 });
            } finally {
                setTimeout(() => {
                    btn.disabled = false;
                    if (label && original) label.textContent = original;
                }, 1200);
            }
        });
    });
}

// Export functions for global access
window.changeLanguage = changeLanguage;
window.toggleLanguageSelector = toggleLanguageSelector;
window.closeLanguageSelector = closeLanguageSelector;
window.startApp = startApp;
window.closePromoBanner = closePromoBanner;
window.showLoginFromIntro = showLoginFromIntro;
window.startNewSession = startNewSession;
window.showLanguageSelection = showLanguageSelection;
window.closeLanguageModal = closeLanguageModal;

// Auth helpers — friendly errors, button busy-state, lightweight toast.
// These keep the auth UX consistent across login / signup / Google / link /
// forgot-password flows without depending on the modular SDK that the app/
// shell uses.

const FIREBASE_ERR_KEY = {
    'auth/email-already-in-use':              'authErrEmailInUse',
    'auth/invalid-email':                     'authErrInvalidEmail',
    'auth/weak-password':                     'authErrWeakPassword',
    'auth/wrong-password':                    'authErrWrongPassword',
    'auth/invalid-credential':                'authErrWrongPassword',
    'auth/invalid-login-credentials':         'authErrWrongPassword',
    'auth/user-not-found':                    'authErrUserNotFound',
    'auth/user-disabled':                     'authErrUserDisabled',
    'auth/too-many-requests':                 'authErrTooManyRequests',
    'auth/network-request-failed':            'authErrNetwork',
    'auth/popup-blocked':                     'authErrPopupBlocked',
    'auth/popup-closed-by-user':              'authErrCancelled',
    'auth/cancelled-popup-request':           'authErrCancelled',
    'auth/unauthorized-domain':               'authErrUnauthorizedDomain',
    'auth/operation-not-allowed':             'authErrOperationNotAllowed',
    'auth/internal-error':                    'authErrGeneric',
};

function getAuthErrorMessage(err) {
    const key = FIREBASE_ERR_KEY[err?.code] || 'authErrGeneric';
    return getTr(key) || 'Something went wrong. Please try again.';
}

function setBusy(btn, busy, busyLabel) {
    if (!btn) return;
    if (busy) {
        if (!btn.dataset.origLabel) btn.dataset.origLabel = btn.innerHTML;
        btn.disabled = true;
        btn.setAttribute('aria-busy', 'true');
        const label = busyLabel || btn.textContent || '';
        btn.innerHTML = `${landingSvgIcon('spinner')} <span>${escapeHtml(label)}</span>`;
    } else {
        btn.disabled = false;
        btn.removeAttribute('aria-busy');
        if (btn.dataset.origLabel) {
            btn.innerHTML = btn.dataset.origLabel;
            delete btn.dataset.origLabel;
        }
    }
}

// Auth functions — unified modal: one form, two buttons (sign-in / sign-up).
// `handleAuthSignIn` is the default Enter-key submit; `handleAuthSignUp` is
// the explicit click on the secondary button. Both read from the same set of
// fields so password managers see a stable form.

const landingToastTimers = new WeakMap();

function showLandingToast(message, kind = 'info', opts = {}) {
    if (!message) return null;
    const { duration = 3500, id = '', className = '', role, actions = [] } = opts;
    let root = document.getElementById('landing-toast-root');
    if (!root) {
        root = document.createElement('div');
        root.id = 'landing-toast-root';
        root.setAttribute('aria-live', 'polite');
        root.setAttribute('aria-atomic', 'true');
        document.body.appendChild(root);
    }

    let el = id ? document.getElementById(id) : null;
    if (!el) {
        el = document.createElement('div');
        if (id) el.id = id;
        el.innerHTML = `
        <span class="landing-toast-icon" aria-hidden="true"></span>
        <span class="landing-toast-msg"></span>
        <span class="landing-toast-actions"></span>
        <button type="button" class="landing-toast-close" aria-label="Close"><span data-landing-icon="close" aria-hidden="true"></span></button>`;
        root.appendChild(el);
    }

    el.className = `landing-toast landing-toast-${kind}${className ? ` ${className}` : ''}`;
    el.setAttribute('role', role || (kind === 'error' ? 'alert' : 'status'));
    const icon = kind === 'error' ? 'error' : kind === 'success' ? 'success' : 'info';
    const iconEl = el.querySelector('.landing-toast-icon');
    if (iconEl) iconEl.innerHTML = landingSvgIcon(icon);
    hydrateLandingIcons(el);
    el.querySelector('.landing-toast-msg').textContent = message;

    const actionsHost = el.querySelector('.landing-toast-actions');
    if (actionsHost) {
        actionsHost.innerHTML = '';
        actions.forEach((action) => {
            const btn = document.createElement('button');
            btn.type = 'button';
            btn.className = `landing-toast-action${action.variant === 'primary' ? ' is-primary' : ''}`;
            btn.textContent = action.label || 'Action';
            btn.addEventListener('click', () => action.onClick?.(btn));
            actionsHost.appendChild(btn);
        });
    }

    const items = root.querySelectorAll('.landing-toast');
    for (let i = 0; i < items.length - 3; i++) items[i].remove();
    requestAnimationFrame(() => el.classList.add('show'));

    const oldTimer = landingToastTimers.get(el);
    if (oldTimer) clearTimeout(oldTimer);
    const dismiss = () => {
        const activeTimer = landingToastTimers.get(el);
        if (activeTimer) clearTimeout(activeTimer);
        landingToastTimers.delete(el);
        el.classList.remove('show');
        setTimeout(() => el.remove(), 250);
    };
    if (duration > 0) landingToastTimers.set(el, setTimeout(dismiss, duration));
    el.onmouseenter = () => {
        const activeTimer = landingToastTimers.get(el);
        if (activeTimer) {
            clearTimeout(activeTimer);
            landingToastTimers.delete(el);
        }
    };
    el.onmouseleave = () => {
        if (!landingToastTimers.get(el) && duration > 0) {
            landingToastTimers.set(el, setTimeout(dismiss, duration));
        }
    };
    const close = el.querySelector('.landing-toast-close');
    if (close) close.onclick = dismiss;
    return el;
}

function setAuthError(msg) {
    const errEl = document.getElementById('auth-error');
    if (errEl) errEl.textContent = msg || '';
}

function clearAuthError() { setAuthError(''); }

function trackSafeAuthError(method, error, flow = 'signup') {
    loadAnalyticsRegistry().then((registry) => {
        const errorCode = registry?.classifyFirebaseAuthError
            ? registry.classifyFirebaseAuthError(error?.code)
            : 'other';
        trackEvent('auth_error', { flow, method, error_code: errorCode });
    }).catch(() => {
        trackEvent('auth_error', { flow, method, error_code: 'other' });
    });
}

function trackSignupSyncResult(method, result) {
    const meta = {
        flow: 'signup',
        method,
        status: result?.ok ? 'success' : 'failed',
    };
    if (typeof result?.data?.profileCreated === 'boolean') {
        meta.profile_created = result.data.profileCreated;
    }
    trackEvent('signup_sync_result', meta);
}

const EMAIL_VERIFICATION_COPY = Object.freeze({
    en: {
        title: 'Check your inbox',
        body: 'Verify that this email belongs to your HablaYa account. You can keep learning while you do it.',
        privacy: 'Account verification only — this does not subscribe you to newsletters or marketing.',
        pending: 'Open the verification link in your inbox, or request a new one.',
        sent: 'Verification email sent. The link may take a minute to arrive.',
        sendFailed: "We couldn't send the verification email. Try again in a moment.",
        rateLimited: 'Too many verification requests. Please try again later.',
        notVerified: "We haven't detected verification yet. Open the link, then check again.",
        verified: 'Email verified. Taking you to HablaYa…',
        checkFailed: "We couldn't check verification right now. Try again.",
        check: "I've verified — continue",
        checking: 'Checking…',
        resend: 'Resend verification email',
        resendIn: 'Resend in {seconds}s',
        sending: 'Sending…',
        continue: 'Continue learning for now',
    },
    es: {
        title: 'Revisa tu bandeja de entrada',
        body: 'Verifica que este correo pertenece a tu cuenta de HablaYa. Puedes seguir aprendiendo mientras lo haces.',
        privacy: 'Sólo verifica tu cuenta: no te suscribe a newsletters ni marketing.',
        pending: 'Abre el enlace de verificación o solicita uno nuevo.',
        sent: 'Correo de verificación enviado. Puede tardar un minuto en llegar.',
        sendFailed: 'No pudimos enviar el correo de verificación. Intenta de nuevo en un momento.',
        rateLimited: 'Demasiadas solicitudes de verificación. Intenta más tarde.',
        notVerified: 'Aún no detectamos la verificación. Abre el enlace y vuelve a comprobar.',
        verified: 'Correo verificado. Abriendo HablaYa…',
        checkFailed: 'No pudimos comprobar la verificación. Intenta de nuevo.',
        check: 'Ya verifiqué — continuar',
        checking: 'Comprobando…',
        resend: 'Reenviar correo de verificación',
        resendIn: 'Reenviar en {seconds}s',
        sending: 'Enviando…',
        continue: 'Seguir aprendiendo por ahora',
    },
});

function verificationCopy(key) {
    const locale = String(getCurrentLang?.() || 'en').toLowerCase();
    return EMAIL_VERIFICATION_COPY[locale]?.[key] || EMAIL_VERIFICATION_COPY.en[key] || '';
}

function requiresAccountEmailVerification(user) {
    return _emailVerificationEnabled === true
        && !!user
        && user.emailVerified !== true;
}

function verificationReturnRequested() {
    try {
        return new URLSearchParams(window.location.search).get('emailVerified') === '1';
    } catch {
        return false;
    }
}

function clearVerificationReturnParameters() {
    try {
        const url = new URL(window.location.href);
        url.searchParams.delete('emailVerified');
        url.searchParams.delete('stay');
        window.history.replaceState({}, '', `${url.pathname}${url.search}${url.hash}`);
    } catch {}
}

async function settleLandingAuthenticatedUser(user) {
    const returnedFromVerification = verificationReturnRequested();
    if (returnedFromVerification && !_emailVerificationReturnHandled) {
        _emailVerificationReturnHandled = true;
        await user.reload();
        await user.getIdToken(true);
        clearVerificationReturnParameters();
        if (!requiresAccountEmailVerification(user)) {
            showLandingToast(verificationCopy('verified'), 'success', { duration: 3500 });
        }
    }

    if (requiresAccountEmailVerification(user)) {
        // Email/password handlers close their auth modal and decide whether to
        // send before presenting this surface. Avoid stacking two modals while
        // Firebase emits the intermediate signed-in state.
        if (_emailPasswordAuthTransition) return;
        showAccountEmailVerification(user, {
            status: returnedFromVerification ? 'notVerified' : 'pending',
            kind: returnedFromVerification ? 'error' : 'info',
        });
        return;
    }

    try {
        const params = new URLSearchParams(window.location.search);
        const path = window.location.pathname;
        const isLanding = path === '/' || path === '/index.html';
        if (isLanding && (returnedFromVerification || params.get('stay') !== '1')) {
            setTimeout(redirectToDashboard, 200);
        }
    } catch (error) {
        console.warn('[auth] auto-bounce check failed', error?.name || 'unknown');
    }
}

function ensureAccountEmailVerificationModal() {
    let modal = document.getElementById('email-verification-modal');
    if (modal) return modal;
    modal = document.createElement('div');
    modal.id = 'email-verification-modal';
    modal.className = 'modal';
    modal.setAttribute('role', 'dialog');
    modal.setAttribute('aria-modal', 'true');
    modal.setAttribute('aria-labelledby', 'email-verification-title');
    modal.innerHTML = `
        <div class="modal-content link-account-prompt">
            <div class="modal-icon">${landingSvgIcon('send')}</div>
            <h3 id="email-verification-title"></h3>
            <p id="email-verification-body"></p>
            <p id="email-verification-privacy" class="modal-subtitle"></p>
            <div id="email-verification-status" class="auth-error" role="status" aria-live="polite"></div>
            <button type="button" class="btn primary" id="email-verification-check"></button>
            <button type="button" class="btn secondary" id="email-verification-resend"></button>
            <button type="button" class="btn secondary" id="email-verification-continue"></button>
        </div>`;
    document.body.appendChild(modal);
    hydrateLandingIcons(modal);
    modal.querySelector('#email-verification-check')?.addEventListener(
        'click',
        window.__habla_guard.guard(handleEmailVerificationCheck),
    );
    modal.querySelector('#email-verification-resend')?.addEventListener(
        'click',
        window.__habla_guard.guard(handleEmailVerificationResend),
    );
    modal.querySelector('#email-verification-continue')?.addEventListener('click', () => {
        closeAuthModal(modal);
        redirectToDashboard({ allowUnverified: true });
    });
    return modal;
}

function setEmailVerificationStatus(key, kind = 'info') {
    const status = document.getElementById('email-verification-status');
    if (!status) return;
    status.textContent = verificationCopy(key);
    status.dataset.kind = kind;
    status.setAttribute('role', kind === 'error' ? 'alert' : 'status');
}

function refreshEmailVerificationModalCopy(modal) {
    const set = (selector, key) => {
        const element = modal.querySelector(selector);
        if (element) element.textContent = verificationCopy(key);
    };
    set('#email-verification-title', 'title');
    set('#email-verification-body', 'body');
    set('#email-verification-privacy', 'privacy');
    set('#email-verification-check', 'check');
    set('#email-verification-resend', 'resend');
    set('#email-verification-continue', 'continue');
}

function startEmailVerificationResendCooldown(seconds = 60) {
    const button = document.getElementById('email-verification-resend');
    if (!button) return;
    if (_emailVerificationResendTimer) window.clearInterval(_emailVerificationResendTimer);
    let remaining = Math.max(1, Number(seconds) || 60);
    const update = () => {
        button.disabled = remaining > 0;
        button.textContent = remaining > 0
            ? verificationCopy('resendIn').replace('{seconds}', String(remaining))
            : verificationCopy('resend');
        remaining -= 1;
        if (remaining < 0) {
            window.clearInterval(_emailVerificationResendTimer);
            _emailVerificationResendTimer = null;
            button.disabled = false;
        }
    };
    update();
    _emailVerificationResendTimer = window.setInterval(update, 1000);
}

function showAccountEmailVerification(user, { status = 'pending', kind = 'info' } = {}) {
    if (!requiresAccountEmailVerification(user)) return false;
    const modal = ensureAccountEmailVerificationModal();
    refreshEmailVerificationModalCopy(modal);
    setEmailVerificationStatus(status, kind);
    openAuthModal(modal);
    if (status === 'sent') startEmailVerificationResendCooldown();
    return true;
}

async function requestAccountEmailVerification(user) {
    if (!user) throw new Error('auth_not_ready');
    const token = await user.getIdToken(true);
    const response = await fetch('/api/auth/request-email-verification', {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}` },
    });
    const body = await response.json().catch(() => ({}));
    if (!response.ok) {
        const error = new Error(body?.error || 'verification_request_failed');
        error.status = response.status;
        throw error;
    }
    return body;
}

async function handleEmailVerificationResend(e) {
    const button = e?.currentTarget || document.getElementById('email-verification-resend');
    let startCooldown = false;
    setBusy(button, true, verificationCopy('sending'));
    try {
        const user = auth?.currentUser;
        const result = await requestAccountEmailVerification(user);
        if (result?.status === 'already_verified' || result?.status === 'not_required') {
            await user?.reload?.();
            await user?.getIdToken?.(true);
            closeAuthModal('email-verification-modal');
            showLandingToast(verificationCopy('verified'), 'success', { duration: 2500 });
            redirectToDashboard();
            return;
        }
        setEmailVerificationStatus('sent', 'success');
        startCooldown = true;
    } catch (error) {
        setEmailVerificationStatus(error?.status === 429 ? 'rateLimited' : 'sendFailed', 'error');
    } finally {
        setBusy(button, false);
        if (startCooldown) window.setTimeout(() => startEmailVerificationResendCooldown(), 0);
    }
}

async function handleEmailVerificationCheck(e) {
    const button = e?.currentTarget || document.getElementById('email-verification-check');
    setBusy(button, true, verificationCopy('checking'));
    try {
        const user = auth?.currentUser;
        if (!user) throw new Error('auth_not_ready');
        await user.reload();
        await user.getIdToken(true);
        if (requiresAccountEmailVerification(user)) {
            setEmailVerificationStatus('notVerified', 'error');
            return;
        }
        closeAuthModal('email-verification-modal');
        showLandingToast(verificationCopy('verified'), 'success', { duration: 2500 });
        redirectToDashboard();
    } catch {
        setEmailVerificationStatus('checkFailed', 'error');
    } finally {
        setBusy(button, false);
    }
}

async function handleAuthSignIn(e) {
    if (e?.preventDefault) e.preventDefault();
    const btn = document.getElementById('auth-signin-btn');
    const email = document.getElementById('auth-email').value.trim();
    const password = document.getElementById('auth-password').value;
    clearAuthError();
    if (!email || !password) {
        setAuthError(getTr('authErrMissingFields') || 'Email and password are required.');
        return;
    }
    setBusy(btn, true, getTr('authSigningIn') || 'Signing in…');
    _emailPasswordAuthTransition = true;
    try {
        if (!(await ensureAuthReady())) return;
        const cred = await auth.signInWithEmailAndPassword(email, password);
        closeAuthModal('auth-modal');
        showLandingToast(getTr('authWelcomeBack') || 'Welcome back!', 'success', { duration: 2200 });
        const result = await callPostSignin(cred.user);
        if (!result.ok) {
            showLandingToast(
                getTr('authProfileSyncFailed') || 'Signed in, but profile sync failed. Some features may need a reload.',
                'error',
                { duration: 6000 },
            );
        }
        redirectToDashboard();
    } catch (error) {
        // Friendly hint when the user tried to sign in with a non-existent
        // email — nudge them toward the Create-account button.
        if (error?.code === 'auth/user-not-found' || error?.code === 'auth/invalid-credential') {
            setAuthError(getTr('authNoAccountHint') || "No account found for that email. Tap 'Sign Up' to create one.");
            const signupBtn = document.getElementById('auth-signup-btn');
            if (signupBtn) signupBtn.focus();
        } else {
            setAuthError(getAuthErrorMessage(error));
        }
    } finally {
        _emailPasswordAuthTransition = false;
        setBusy(btn, false);
    }
}

async function handleAuthSignUp(e) {
    if (e?.preventDefault) e.preventDefault();
    const btn = document.getElementById('auth-signup-btn');
    const name = document.getElementById('auth-name').value.trim();
    const email = document.getElementById('auth-email').value.trim();
    const password = document.getElementById('auth-password').value;
    clearAuthError();
    const acquisitionSignup = safeAcquisitionIntent()?.entry === 'onboarding';
    if (!name && !acquisitionSignup) {
        setAuthError(getTr('authErrNameRequired') || 'Please enter your name to create an account.');
        document.getElementById('auth-name').focus();
        return;
    }
    if (!email || !password) {
        setAuthError(getTr('authErrMissingFields') || 'Email and password are required.');
        return;
    }
    if (password.length < 6) {
        setAuthError(getTr('authErrWeakPassword') || 'Password must be at least 6 characters.');
        return;
    }

    setBusy(btn, true, getTr('authCreatingAccount') || 'Creating your account…');
    _emailPasswordAuthTransition = true;
    trackEvent('signup_start', { flow: 'signup', method: 'email' });
    try {
        if (!(await ensureAuthReady())) {
            trackSafeAuthError('email', { code: 'auth/unavailable' });
            return;
        }
        const userCredential = await auth.createUserWithEmailAndPassword(email, password);
        window.HablaAcquisition?.captureSignupAvailability(userCredential.user.uid);
        trackEvent('sign_up', { flow: 'signup', method: 'email' });
        if (name) {
            try { await userCredential.user.updateProfile({ displayName: name }); } catch {}
        }

        closeAuthModal('auth-modal');
        showLandingToast(getTr('authWelcome') || 'Welcome to HablaYa!', 'success', { duration: 2200 });
        const result = await callPostSignin(userCredential.user, name ? { displayName: name } : {});
        trackSignupSyncResult('email', result);
        if (!result.ok) {
            showLandingToast(
                getTr('authSignupSyncFailed') || "Account created, but we couldn't save your profile. Reload after signing in.",
                'error',
                { duration: 7000 },
            );
        }
        if (requiresAccountEmailVerification(userCredential.user)) {
            try {
                const verification = await requestAccountEmailVerification(userCredential.user);
                showAccountEmailVerification(userCredential.user, {
                    status: verification?.status === 'sent' ? 'sent' : 'pending',
                    kind: verification?.status === 'sent' ? 'success' : 'info',
                });
            } catch (error) {
                showAccountEmailVerification(userCredential.user, {
                    status: error?.status === 429 ? 'rateLimited' : 'sendFailed',
                    kind: 'error',
                });
            }
            return;
        }
        redirectToDashboard();
    } catch (error) {
        trackSafeAuthError('email', error);
        // Friendly hint when the user tried to create an account that
        // already exists — nudge them toward the Sign-in button.
        if (error?.code === 'auth/email-already-in-use') {
            setAuthError(getTr('authAccountExistsHint') || "An account already exists for that email. Tap 'Log In' to sign in.");
            const signinBtn = document.getElementById('auth-signin-btn');
            if (signinBtn) signinBtn.focus();
        } else {
            setAuthError(getAuthErrorMessage(error));
        }
    } finally {
        _emailPasswordAuthTransition = false;
        setBusy(btn, false);
    }
}

async function handleForgotPassword(e) {
    e.preventDefault();
    const form = e.target;
    const btn = form.querySelector('button[type="submit"]');
    const email = document.getElementById('forgot-password-email').value;
    const errEl = document.getElementById('forgot-password-error');
    if (errEl) errEl.textContent = '';
    setBusy(btn, true, getTr('authSending') || 'Sending…');
    try {
        if (!(await ensureAuthReady({ inlineError: false }))) {
            if (errEl) errEl.textContent = getTr('authConfigError') || "Couldn't reach the server. Try again in a moment.";
            return;
        }
        await auth.sendPasswordResetEmail(email);
        closeAuthModal('forgot-password-modal');
        document.getElementById('forgot-password-email').value = '';
        showLandingToast(getTr('authResetSent') || 'Check your inbox for a reset link.', 'success', { duration: 5000 });
    } catch (error) {
        if (errEl) errEl.textContent = getAuthErrorMessage(error);
    } finally {
        setBusy(btn, false);
    }
}

// Unified logout — mirrors the SPA's signOutFlow so both surfaces wipe the
// same per-user storage AND the same justSignedOut flag, eliminating the
// half-logged-out state where landing-logout left dashboard banners cached.
//
// We dynamic-import the SPA's sessionCleanup helpers (script.js loads as a
// classic <script>, so static `import` isn't available) and fall back to an
// inlined key list if the import fails (e.g. file:// preview, broken bundle).
// The flow is: set flag → clear storage → Firebase signOut → redirect.
async function handleLogout() {
    // Set the post-redirect toast flag BEFORE anything else so even a
    // signOut() failure still produces "You're signed out" feedback on
    // the next paint after redirect.
    try { sessionStorage.setItem('habla.justSignedOut', '1'); } catch {}

    // Wipe per-user localStorage / sessionStorage. Theme + UI language are
    // intentionally preserved (device-scoped). If the helper module fails
    // to load, fall back to an inlined key list so we never leak state.
    try {
        const mod = await import('/app/lib/sessionCleanup.js');
        try { mod.clearUserScopedStorage?.(); } catch (e) { console.warn('[logout] clearUserScopedStorage', e); }
        try { mod.clearSessionStorage?.();    } catch (e) { console.warn('[logout] clearSessionStorage', e); }
    } catch (e) {
        console.warn('[logout] sessionCleanup import failed; using inline fallback', e);
        try {
            // Fallback list — keep in sync with app/lib/sessionCleanup.js
            const fallbackKeys = [
                'habla:lastSeenLevel',
                'habla:lastCelebratedStreak',
                'habla:lastDismissedTip',
                'habla:placementBannerDismissedNeverPlaced',
                'habla.engineOverride',
                'habla.ui.voice2.level',
                'habla:lastViewedHash',
            ];
            for (const k of fallbackKeys) try { localStorage.removeItem(k); } catch {}
            // Prefix wipe for placement-banner-by-band keys.
            for (let i = localStorage.length - 1; i >= 0; i--) {
                const k = localStorage.key(i);
                if (k && k.startsWith('habla:placementBannerDismissedSuggestion:')) {
                    try { localStorage.removeItem(k); } catch {}
                }
            }
        } catch {}
    }

    // Firebase signOut. If it throws we surface a toast and stay put — same
    // contract as signOutFlow: never half-redirect while still authenticated.
    try {
        if (auth && typeof auth.signOut === 'function') {
            await auth.signOut();
        } else {
            console.warn('[logout] no Firebase auth handle — skipping signOut, still redirecting');
        }
    } catch (e) {
        console.error('[logout] firebase signOut failed', e);
        try { showLandingToast(getTr('authSignOutFailed') || 'Sign out failed. Try again.', 'error', { duration: 5000 }); } catch {}
        return; // stay on the page; user must retry
    }

    redirectToLanding();
}

// ---------------------------------------------------------------------------
// Google Sign-In + account linking
// ---------------------------------------------------------------------------
// Strategy:
//   - "Continue with Google" button calls handleGoogleSignIn().
//   - On success, we POST to /api/post-signin with a Bearer ID token. The
//     server creates the user's Firestore profile (if missing). App is fully
//     free — no plans, trials, or bonuses to grant.
//   - If the user already has an email/password account on the same address,
//     Firebase throws auth/account-exists-with-different-credential. We open
//     a small modal that asks for the existing password, sign in, then
//     linkWithCredential the pending Google credential — so the account
//     ends up with BOTH providers on the same uid.

function getCurrentLang() {
    return getStoredLandingLang();
}

function getTr(key) {
    try {
        const lang = getCurrentLang();
        return getLandingTranslation(lang, key)
            || getLandingTranslation('en', key);
    } catch { return null; }
}

function escapeHtml(s) {
    return String(s).replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
}

const GOOGLE_ICON_SVG = `
    <svg class="google-icon" width="18" height="18" viewBox="0 0 18 18" aria-hidden="true" focusable="false">
        <path fill="#4285f4" d="M17.64 9.2c0-.64-.06-1.25-.16-1.84H9v3.48h4.84a4.14 4.14 0 0 1-1.8 2.72v2.26h2.92c1.7-1.57 2.68-3.88 2.68-6.62Z"/>
        <path fill="#34a853" d="M9 18c2.43 0 4.47-.8 5.96-2.18l-2.92-2.26c-.8.54-1.84.86-3.04.86-2.34 0-4.33-1.58-5.04-3.72H.94v2.33A9 9 0 0 0 9 18Z"/>
        <path fill="#fbbc05" d="M3.96 10.7A5.41 5.41 0 0 1 3.68 9c0-.59.1-1.16.28-1.7V4.97H.94A9 9 0 0 0 0 9c0 1.45.34 2.82.94 4.03l3.02-2.33Z"/>
        <path fill="#ea4335" d="M9 3.58c1.32 0 2.5.46 3.44 1.35l2.59-2.59A8.68 8.68 0 0 0 9 0 9 9 0 0 0 .94 4.97L3.96 7.3C4.67 5.16 6.66 3.58 9 3.58Z"/>
    </svg>`;

// Lazy-loaded shared retry helper — same module the in-app SPA uses, so
// retry/backoff stays in sync between the landing flows and settings.js.
let _postSigninModule = null;
async function loadPostSignin() {
    if (!_postSigninModule) {
        _postSigninModule = import('/app/lib/postSignin.js');
    }
    return (await _postSigninModule).postSignin;
}

// Returns { ok, data?, error? }. Single retry on transient failure.
// Idempotent — duplicate calls are safe.
async function callPostSignin(user, opts = {}) {
    if (!user) return { ok: false, error: new Error('no_user') };
    try {
        const postSignin = await loadPostSignin();
        const body = {};
        if (opts.displayName) body.displayName = String(opts.displayName).slice(0, 80);
        // forceRefresh=true so the token includes any newly-linked providers.
        const result = await postSignin(() => user.getIdToken(true), body, { signupOwner: user.uid });
        if (!result.ok) dbgWarn('[post-signin]', result.error?.status || '', result.error?.body || result.error?.message);
        return result;
    } catch (e) {
        console.error('[post-signin] helper load failed', e);
        return { ok: false, error: e };
    }
}

async function handleGoogleSignIn(e) {
    if (e) e.preventDefault();
    const btn = e?.currentTarget || document.getElementById('auth-google-btn');
    const errEl = document.getElementById('auth-error');
    if (errEl) errEl.textContent = '';
    // Replaces the silent `console.error + return` from before — users now
    // see why the click no-oped (sticky banner + inline error) and have a
    // Retry button to recover without reloading.
    setBusy(btn, true, getTr('authSigningIn') || 'Signing in…');
    trackEvent('signup_start', { flow: 'combined_auth', method: 'google' });
    try {
        if (!(await ensureAuthReady())) {
            trackSafeAuthError('google', { code: 'auth/unavailable' }, 'combined_auth');
            return;
        }
        const provider = new firebase.auth.GoogleAuthProvider();
        provider.setCustomParameters({ prompt: 'select_account' });
        const result = await auth.signInWithPopup(provider);
        await completeGoogleSignInResult(result);
    } catch (error) {
        if (googlePopupUnsupported(error)) {
            // Mobile Safari and in-app webviews (Instagram/Facebook/TikTok)
            // refuse the popup outright, and storage-partitioned contexts
            // throw web-storage-unsupported. Before this fallback the user
            // only saw an inline error with no way to recover, which is why
            // mobile recorded a single signin_google against twelve on
            // desktop. The redirect flow survives all three environments.
            trackSafeAuthError('google', error, 'combined_auth');
            await startGoogleRedirectFallback();
            return;
        }
        if (error.code === 'auth/popup-closed-by-user' ||
            error.code === 'auth/cancelled-popup-request') {
            // Subtle hint instead of silent failure — clears after 3s.
            if (errEl) {
                const cancelMsg = getTr('authErrCancelled') || 'Sign-in cancelled.';
                errEl.textContent = cancelMsg;
                setTimeout(() => {
                    if (errEl.textContent === cancelMsg) errEl.textContent = '';
                }, 3000);
            }
            setBusy(btn, false);
            return;
        }
        if (error.code === 'auth/account-exists-with-different-credential') {
            trackSafeAuthError('google', error, 'combined_auth');
            setBusy(btn, false);
            return showGoogleLinkPrompt(error);
        }
        trackSafeAuthError('google', error, 'combined_auth');
        // Log full diagnostics so URI/domain errors are easy to triage from
        // a user-supplied screenshot. Error code is appended to the inline
        // message so the user can paste it back to support without devtools.
        console.error('[google-signin]', error?.code, error?.message, error?.customData);
        if (errEl) {
            const friendly = getAuthErrorMessage(error);
            errEl.textContent = error?.code ? `${friendly} (${error.code})` : friendly;
        }
    } finally {
        setBusy(btn, false);
    }
}

// Shared completion path for Google sign-in. Both the popup flow (desktop)
// and the redirect flow (mobile / in-app webviews) run through this, so
// conversion events cannot drift between the two entry paths.
async function completeGoogleSignInResult(result, { viaRedirect = false } = {}) {
    const isNewUser = !!result.additionalUserInfo?.isNewUser;
    if (isNewUser) window.HablaAcquisition?.captureSignupAvailability(result.user.uid);
    if (isNewUser) trackEvent('sign_up', { flow: 'signup', method: 'google' });
    else trackEvent('signin_google', { flow: 'signin', method: 'google' });
    // Close the unified auth modal (if open).
    closeAuthModal('auth-modal');
    showLandingToast(
        getTr(isNewUser ? 'authWelcome' : 'authWelcomeBack') || 'Welcome!',
        'success',
        { duration: 2200 },
    );
    // Sync server profile before redirect — the call itself acts as the
    // toast-paint settle interval. On failure we still redirect (user
    // has authenticated) but warn them.
    const syncResult = await callPostSignin(result.user);
    if (isNewUser) trackSignupSyncResult('google', syncResult);
    if (!syncResult.ok) {
        showLandingToast(
            getTr('authProfileSyncFailed') || 'Signed in, but profile sync failed. Some features may need a reload.',
            'error',
            { duration: 6000 },
        );
    }
    // A redirect return is already routed by handleLandingAuthState; sending
    // the user again here would race that observer.
    if (!viaRedirect) redirectToDashboard();
}

// Codes that mean "this environment cannot show a popup", as opposed to the
// user deliberately cancelling. Only these trigger the redirect fallback —
// a real cancel must stay a no-op.
const GOOGLE_POPUP_UNSUPPORTED_CODES = new Set([
    'auth/popup-blocked',
    'auth/operation-not-supported-in-this-environment',
    'auth/web-storage-unsupported',
]);

function googlePopupUnsupported(error) {
    return GOOGLE_POPUP_UNSUPPORTED_CODES.has(String(error?.code || '').trim());
}

// Last-resort sign-in path for environments that refuse popups. Instrumented
// separately so the fallback rate is measurable instead of invisible.
async function startGoogleRedirectFallback() {
    const provider = new firebase.auth.GoogleAuthProvider();
    provider.setCustomParameters({ prompt: 'select_account' });
    trackEvent('auth_redirect_fallback', { flow: 'combined_auth', method: 'google' });
    try {
        await auth.signInWithRedirect(provider);
    } catch (error) {
        trackSafeAuthError('google', error, 'combined_auth');
    }
}

// Completes a redirect-based Google sign-in once the browser returns to the
// landing page. Without this the user comes back authenticated but the
// conversion events never fire, leaving mobile sign-ins unmeasured.
let _googleRedirectResolved = false;
async function resolvePendingGoogleRedirect() {
    if (_googleRedirectResolved || !auth) return;
    _googleRedirectResolved = true;
    let result = null;
    try {
        result = await auth.getRedirectResult();
    } catch (error) {
        trackSafeAuthError('google', error, 'combined_auth');
        return;
    }
    if (!result?.user) return;
    try {
        await completeGoogleSignInResult(result, { viaRedirect: true });
    } catch (error) {
        trackSafeAuthError('google', error, 'combined_auth');
    }
}

async function showGoogleLinkPrompt(error) {
    const email = error.email;
    const pendingCred = error.credential;
    if (!email || !pendingCred) {
        console.error('[google-link] missing email/credential on error', error);
        return;
    }

    let methods = [];
    try { methods = await auth.fetchSignInMethodsForEmail(email); }
    catch (e) { dbgWarn('[google-link] fetchSignInMethodsForEmail failed', e); }

    if (methods.length > 0 && !methods.includes('password')) {
        // Account exists via a different OAuth provider — we can't help with
        // a password flow. Surface the situation rather than silently failing.
        const errEl = document.getElementById('auth-error');
        if (errEl) errEl.textContent = `This email is already linked to a different sign-in method (${methods.join(', ')}).`;
        return;
    }

    ensureLinkModal();
    const modal = document.getElementById('google-link-modal');
    const body = document.getElementById('google-link-body');
    const tpl = getTr('googleLinkPromptBody')
        || 'An account already exists for <strong>{email}</strong>. Sign in with your password and we\'ll link your Google account.';
    body.innerHTML = tpl.replace('{email}', escapeHtml(email));
    modal.dataset.pendingEmail = email;
    modal._pendingCred = pendingCred; // not serialisable into dataset
    openAuthModal(modal);
    setTimeout(() => {
        const pwd = document.getElementById('google-link-password');
        if (pwd) pwd.focus();
    }, 50);
}

function ensureLinkModal() {
    if (document.getElementById('google-link-modal')) return;
    const modal = document.createElement('div');
    modal.id = 'google-link-modal';
    modal.className = 'modal';
    modal.setAttribute('role', 'dialog');
    modal.setAttribute('aria-modal', 'true');
    modal.setAttribute('aria-labelledby', 'google-link-title');
    modal.innerHTML = `
        <div class="modal-content link-account-prompt">
            <span class="close-modal" data-act="close" role="button" aria-label="Close" tabindex="0"><span data-landing-icon="close" aria-hidden="true"></span></span>
            <div class="modal-icon">${GOOGLE_ICON_SVG}</div>
            <h3 id="google-link-title" data-i18n="googleLinkPromptTitle">Link your Google account</h3>
            <p id="google-link-body"></p>
            <form id="google-link-form" class="auth-form">
                <div class="form-group">
                    <label for="google-link-password" data-i18n="passwordLabel">Password</label>
                    <div class="input-with-toggle">
                        <input type="password" id="google-link-password" required autocomplete="current-password">
                        <button type="button" class="pw-toggle" data-target="google-link-password" aria-label="Show password">
                            <span data-landing-icon="eye" aria-hidden="true"></span>
                        </button>
                    </div>
                </div>
                <button type="submit" class="btn primary" data-i18n="loginButton">Log In</button>
                <div id="google-link-error" class="auth-error" role="alert" aria-live="polite"></div>
            </form>
        </div>
    `;
    document.body.appendChild(modal);
    hydrateLandingIcons(modal);
    const close = () => closeAuthModal(modal);
    modal.querySelector('[data-act="close"]').addEventListener('click', close);
    modal.addEventListener('click', (e) => { if (e.target === modal) close(); });
    // Esc to close (the modal is shown via display:flex, not <dialog>, so we
    // need our own key handler).
    modal.addEventListener('keydown', (e) => {
        if (e.key === 'Escape') { e.preventDefault(); close(); }
    });
    modal.querySelector('#google-link-form').addEventListener('submit', handleGoogleLinkSubmit);
    // Re-translate any new data-i18n nodes.
    if (typeof changeLanguage === 'function') {
        modal.querySelectorAll('[data-i18n]').forEach(el => translateElement(el, getCurrentLang()));
    }
}

async function handleGoogleLinkSubmit(e) {
    e.preventDefault();
    const form = e.target;
    const btn = form.querySelector('button[type="submit"]');
    const modal = document.getElementById('google-link-modal');
    const email = modal?.dataset.pendingEmail;
    const pendingCred = modal?._pendingCred;
    const password = document.getElementById('google-link-password').value;
    const errEl = document.getElementById('google-link-error');
    if (errEl) errEl.textContent = '';
    if (!email || !pendingCred) {
        if (errEl) errEl.textContent = getTr('authErrGeneric') || 'Session expired. Please retry from the start.';
        return;
    }
    setBusy(btn, true, getTr('authSigningIn') || 'Signing in…');
    _emailPasswordAuthTransition = true;
    try {
        if (!(await ensureAuthReady({ inlineError: false }))) {
            if (errEl) errEl.textContent = getTr('authConfigError') || "Couldn't reach the server. Try again in a moment.";
            return;
        }
        const cred = await auth.signInWithEmailAndPassword(email, password);
        await cred.user.linkWithCredential(pendingCred);
        // Refresh the ID token so the new google.com identity is included.
        await cred.user.getIdToken(true);
        const syncResult = await callPostSignin(cred.user);
        if (!syncResult.ok) {
            dbgWarn('[google-link] post-signin sync failed', syncResult.error);
        }
        trackEvent('google_account_linked');
        closeAuthModal(modal);
        showLandingToast(getTr('googleLinkSuccess') || 'Google linked.', 'success', { duration: 2500 });
        redirectToDashboard();
    } catch (err) {
        console.error('[google-link]', err);
        // Wrong password during the link step is the most common failure —
        // surface a clean message in the modal, and a toast as a fallback for
        // network failures.
        const friendly = getAuthErrorMessage(err);
        if (errEl) errEl.textContent = friendly;
        if (err?.code === 'auth/network-request-failed') {
            showLandingToast(friendly, 'error');
        }
    } finally {
        _emailPasswordAuthTransition = false;
        setBusy(btn, false);
    }
}

// showLanguageSelection function is defined later in the file

// Show the unified auth modal from the intro page.
function showLoginFromIntro() {
    revealLandingSupportHost();
    initializeMainApp();
    openAuthModal('auth-modal');
    initializeFirebase({ silent: true });
}

// Set up all event listeners
function setupEventListeners() {
    // Theme toggle
    const themeToggle = document.getElementById('theme-toggle');
    if (themeToggle) {
        themeToggle.addEventListener('click', toggleTheme);
    }
    window.addEventListener('habla:theme-change', updateThemeIcon);
    
    // Language toggle
    const langToggle = document.getElementById('lang-toggle');
    const mobileLangToggle = document.getElementById('mobile-lang-toggle');
    if (langToggle) {
        langToggle.addEventListener('click', toggleLanguage);
    }
    if (mobileLangToggle) {
        mobileLangToggle.addEventListener('click', () => {
            closeMobileMenu();
            toggleLanguage();
        });
    }
    
    // Language selector toggle button (if exists)
    const langSelectorToggle = document.getElementById('lang-selector-toggle');
    if (langSelectorToggle) {
        langSelectorToggle.addEventListener('click', toggleLanguageSelector);
    }
    
    // Auth button event listeners
    const authBtn = document.getElementById('auth-btn');
    const mobileAuthBtn = document.getElementById('mobile-auth-btn');
    const tryFreeBtn = document.getElementById('try-free-btn');
    const tryChatbotBtns = document.querySelectorAll('.try-chatbot');

    // Google sign-in (single button in the unified modal).
    const authGoogleBtn = document.getElementById('auth-google-btn');
    if (authGoogleBtn) authGoogleBtn.addEventListener('click', __habla_guard.guard(handleGoogleSignIn));

    // Forgot Password — open modal from auth-modal, submit handler, back-to-auth.
    const forgotLink = document.getElementById('forgot-password-link');
    if (forgotLink) {
        forgotLink.addEventListener('click', () => {
            closeAuthModal('auth-modal');
            const errEl = document.getElementById('forgot-password-error');
            if (errEl) errEl.textContent = '';
            // Carry over any email already typed into the unified auth form.
            const authEmail = document.getElementById('auth-email')?.value || '';
            const fpEmail = document.getElementById('forgot-password-email');
            if (fpEmail && authEmail) fpEmail.value = authEmail;
            const fpModal = document.getElementById('forgot-password-modal');
            if (fpModal) openAuthModal(fpModal);
        });
    }
    const forgotForm = document.getElementById('forgot-password-form');
    if (forgotForm) forgotForm.addEventListener('submit', handleForgotPassword);
    const forgotClose = document.querySelector('#forgot-password-modal [data-act="close-forgot"]');
    if (forgotClose) {
        forgotClose.addEventListener('click', () => {
            closeAuthModal('forgot-password-modal');
        });
    }
    const forgotBackToLogin = document.getElementById('forgot-back-to-login');
    if (forgotBackToLogin) {
        forgotBackToLogin.addEventListener('click', () => {
            closeAuthModal('forgot-password-modal');
            openAuthModal('auth-modal');
        });
    }
    // Esc closes the forgot-password modal.
    const forgotModal = document.getElementById('forgot-password-modal');
    if (forgotModal) {
        forgotModal.addEventListener('keydown', (e) => {
            if (e.key === 'Escape') { e.preventDefault(); closeAuthModal(forgotModal); }
        });
        forgotModal.addEventListener('click', (e) => {
            if (e.target === forgotModal) closeAuthModal(forgotModal);
        });
    }

    // Password visibility toggle — delegated so it works for the dynamically
    // created Google-link modal too.
    document.addEventListener('click', (e) => {
        const t = e.target.closest('.pw-toggle');
        if (!t) return;
        const inp = document.getElementById(t.dataset.target);
        if (!inp) return;
        const showing = inp.type === 'text';
        inp.type = showing ? 'password' : 'text';
        const icon = t.querySelector('[data-landing-icon]');
        if (icon) {
            const iconName = showing ? 'eye' : 'eye-off';
            icon.setAttribute('data-landing-icon', iconName);
            icon.innerHTML = landingSvgIcon(iconName);
        }
        t.setAttribute('aria-label', getTr('passwordLabel') || 'Password');
        t.setAttribute('aria-pressed', String(!showing));
    });

    // Helper: open the unified auth modal and clear any stale error/values
    // so re-opens always start fresh.
    function openUnifiedAuth() {
        clearAuthError();
        openAuthModal('auth-modal');
        initializeFirebase({ silent: true });
    }

    function openMobileMenu() {
        setMobileMenuOpen(true);
    }

    function closeMobileMenu() {
        setMobileMenuOpen(false);
    }

    if (authBtn) {
        authBtn.addEventListener('click', function(e) {
            e.preventDefault();
            openUnifiedAuth();
        });
    }

    if (mobileAuthBtn) {
        mobileAuthBtn.addEventListener('click', function(e) {
            e.preventDefault();
            closeMobileMenu();
            openUnifiedAuth();
        });
    }

    if (tryFreeBtn) {
        tryFreeBtn.addEventListener('click', function(e) {
            e.preventDefault();
            openUnifiedAuth();
        });
    }

    tryChatbotBtns.forEach(btn => {
        btn.addEventListener('click', function() {
            if (auth?.currentUser) {
                startNewSession('all');
            } else {
                openUnifiedAuth();
            }
        });
    });

    // Demo section buttons
    const demoButtons = document.querySelectorAll('.demo-card .try-chatbot');
    // Signed-out visitors used to hit the auth wall here. The public
    // ?practice= pipeline already runs a real, no-account scenario, so point
    // demo cards at the matching registered exercise instead.
    const PUBLIC_PRACTICE_BY_LANGUAGE = {
        english: 'en-grocery-a2-v1',
        spanish: 'es-taxi-a2-v1',
        portuguese: 'pt-hotel-a2-v1',
        french: 'fr-cafe-v1',
        italian: 'it-trattoria-b1-v1',
        all: 'en-grocery-a2-v1',
    };
    demoButtons.forEach(btn => {
        btn.addEventListener('click', function(e) {
            e.preventDefault();
            const language = this.getAttribute('data-language');

            if (auth?.currentUser) {
                if (language === 'speech') {
                    // Live Voice tutor (real feature in /app.html)
                    clearBodyScrollLocks();
                    location.href = '/app.html#talk?mode=voice';
                } else if (language === 'progress') {
                    // Progress dashboard (real feature in /app.html)
                    clearBodyScrollLocks();
                    location.href = '/app.html#you?tab=progress';
                } else {
                    // Default action - start session
                    startNewSession(language || 'all');
                }
            } else if (language === 'progress') {
                // The dashboard genuinely needs an account.
                openUnifiedAuth();
            } else {
                const practiceId = language === 'speech'
                    ? 'en-pronunciation-v1'
                    : PUBLIC_PRACTICE_BY_LANGUAGE[language];
                if (practiceId) {
                    clearBodyScrollLocks();
                    location.href = '/app.html#onboarding?practice=' + encodeURIComponent(practiceId);
                } else {
                    openUnifiedAuth();
                }
            }
        });
    });

    // PWA install nudge — the landing mirror of app/lib/installPrompt.js.
    // Only fires when the browser itself has decided the site is installable
    // (beforeinstallprompt), honors the shared cross-surface dismissal
    // cooldown, and stays silent on iOS Safari and standalone displays.
    const LANDING_INSTALL_COOLDOWN_MS = 14 * 24 * 60 * 60 * 1000;
    let landingDeferredInstall = null;
    window.addEventListener('beforeinstallprompt', (event) => {
        event.preventDefault();
        landingDeferredInstall = event;
        try {
            if (window.matchMedia?.('(display-mode: standalone)').matches || window.navigator.standalone === true) return;
            const dismissedAt = Number(localStorage.getItem('habla.pwa.installDismissedAt') || 0);
            if (dismissedAt > 0 && Date.now() - dismissedAt < LANDING_INSTALL_COOLDOWN_MS) return;
        } catch {}
        trackEvent('pwa_install_prompt_shown', { surface: 'landing', kind: 'browser' });
        let installSelected = false;
        showLandingToast('Install HablaYa for faster daily practice and an app-like home-screen experience.', 'info', {
            duration: 0,
            id: 'landing-install-toast',
            actions: [{
                label: 'Install HablaYa',
                variant: 'primary',
                onClick: () => {
                    installSelected = true;
                    const promptEvent = landingDeferredInstall;
                    landingDeferredInstall = null;
                    if (!promptEvent) return;
                    Promise.resolve(promptEvent.prompt()).then(() => promptEvent.userChoice).catch(() => ({ outcome: 'dismissed' })).then((choice) => {
                        const toastEl = document.getElementById('landing-install-toast');
                        if (toastEl) toastEl.remove();
                        if (choice?.outcome === 'accepted') {
                            trackEvent('pwa_install_accepted', { surface: 'landing', result: 'accepted' });
                        } else {
                            try { localStorage.setItem('habla.pwa.installDismissedAt', String(Date.now())); } catch {}
                            trackEvent('pwa_install_dismissed', { surface: 'landing', result: 'dismissed' });
                        }
                    });
                },
            }],
        });
        const installToast = document.getElementById('landing-install-toast');
        const installClose = installToast?.querySelector('.landing-toast-close');
        if (installClose) installClose.addEventListener('click', () => {
            if (installSelected) return;
            try { localStorage.setItem('habla.pwa.installDismissedAt', String(Date.now())); } catch {}
            trackEvent('pwa_install_dismissed', { surface: 'landing', result: 'toast_closed' });
        });
    });
    window.addEventListener('appinstalled', () => {
        landingDeferredInstall = null;
        try { localStorage.removeItem('habla.pwa.installDismissedAt'); } catch {}
        trackEvent('pwa_installed', { surface: 'landing', result: 'installed' });
    });
    
    // Mobile menu
    const mobileMenuBtn = document.getElementById('mobile-menu-btn');
    const closeMenuBtn = document.getElementById('close-menu');
    const mobileMenu = document.getElementById('mobile-menu');
    
    if (mobileMenuBtn) {
        mobileMenuBtn.addEventListener('click', function() {
            openMobileMenu();
        });
    }
    
    if (closeMenuBtn) {
        closeMenuBtn.addEventListener('click', function() {
            closeMobileMenu();
        });
    }
    if (mobileMenu) {
        mobileMenu.addEventListener('keydown', (event) => {
            if (!mobileMenu.classList.contains('active')) return;
            if (event.key === 'Escape') {
                event.preventDefault();
                event.stopPropagation();
                closeMobileMenu();
                return;
            }
            if (event.key !== 'Tab') return;
            const controls = [...mobileMenu.querySelectorAll('a[href], button:not(:disabled), [tabindex="0"]')]
                .filter(el => !el.hidden && el.getClientRects().length && !el.closest('[inert]'));
            const first = controls[0];
            const last = controls.at(-1);
            if (!first) { event.preventDefault(); return; }
            if (event.shiftKey && document.activeElement === first) {
                event.preventDefault(); last.focus();
            } else if (!event.shiftKey && document.activeElement === last) {
                event.preventDefault(); first.focus();
            }
        });
        mobileMenu.addEventListener('click', (e) => {
            const link = e.target.closest('a.mobile-nav-link');
            if (!link) return;
            const href = link.getAttribute('href') || '';
            const target = href.startsWith('#') ? document.getElementById(href.slice(1)) : null;
            if (target) {
                const main = document.getElementById('main-content');
                if (main) main.dataset.mobileExplore = 'open';
                document.querySelector('[data-action="toggle-landing-explore"]')?.setAttribute('aria-expanded', 'true');
            }
            closeMobileMenu();
            if (target) {
                target.setAttribute('tabindex', '-1');
                target.focus({ preventScroll: true });
            }
        });
        window.addEventListener('resize', () => {
            if (mobileMenu.classList.contains('active') && !mobileMenuBtn?.getClientRects().length) closeMobileMenu();
        }, { passive: true });
    }
    
    // Modal functionality
    const modalTriggers = document.querySelectorAll('.modal-trigger');
    const closeButtons = document.querySelectorAll('.close-modal');
    
    modalTriggers.forEach(trigger => {
        trigger.addEventListener('click', function(e) {
            e.preventDefault();
            const modalId = this.getAttribute('data-modal');
            openAuthModal(modalId);
            if (modalId === 'auth-modal') initializeFirebase({ silent: true });
        });
    });

    closeButtons.forEach(button => {
        button.addEventListener('click', function() {
            closeAuthModal(this.closest('.modal'));
        });
    });

    window.addEventListener('click', function(e) {
        // Only act when the click lands on the backdrop of a currently-open modal.
        if (e.target.classList.contains('modal') && e.target.style.display === 'flex') {
            closeAuthModal(e.target);
        }
    });

    // Anchor links navigate natively. The old interceptor prevented the
    // default, scrolled manually and dropped the hash — breaking focus
    // transfer (skip link), deep links and back/forward. Smoothness comes
    // from `scroll-behavior: smooth` in landing.css, which is scoped to
    // prefers-reduced-motion: no-preference, so the preference is respected
    // on every jump without JavaScript in the path.

    // Unified auth form: Enter key (form submit) defaults to sign-in (most
    // common case for returning users). The Sign-Up button explicitly routes
    // to handleAuthSignUp.
    const authForm = document.getElementById('auth-form');
    if (authForm) {
        authForm.addEventListener('submit', handleAuthSignIn);
    }
    const authSigninBtn = document.getElementById('auth-signin-btn');
    if (authSigninBtn) {
        // The submit handler covers Enter + click on type=submit, but bind
        // explicitly too so guard() debounces double-clicks consistently.
        authSigninBtn.addEventListener('click', window.__habla_guard.guard(handleAuthSignIn));
    }
    const authSignupBtn = document.getElementById('auth-signup-btn');
    if (authSignupBtn) {
        authSignupBtn.addEventListener('click', window.__habla_guard.guard(handleAuthSignUp));
    }

    // Inline email validation on blur — surface a typo before the user clicks
    // submit. Cheaper feedback loop than waiting for Firebase to reject the
    // address. We don't enforce here; the submit handler still wins.
    const authEmailInput = document.getElementById('auth-email');
    if (authEmailInput) {
        const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/i;
        authEmailInput.addEventListener('blur', () => {
            const v = authEmailInput.value.trim();
            if (!v) { authEmailInput.removeAttribute('aria-invalid'); return; }
            if (EMAIL_RE.test(v)) {
                authEmailInput.removeAttribute('aria-invalid');
                // Only clear an error if it was *our* validation message — leave
                // server-side errors (e.g. wrong-password) intact.
                if (document.getElementById('auth-error')?.dataset?.source === 'email-blur') {
                    clearAuthError();
                }
            } else {
                authEmailInput.setAttribute('aria-invalid', 'true');
                setAuthError(getTr('authErrInvalidEmail') || 'Please enter a valid email address.');
                const errEl = document.getElementById('auth-error');
                if (errEl) errEl.dataset.source = 'email-blur';
            }
        });
        // Clear the inline-validation error as soon as the user resumes typing.
        authEmailInput.addEventListener('input', () => {
            authEmailInput.removeAttribute('aria-invalid');
            if (document.getElementById('auth-error')?.dataset?.source === 'email-blur') {
                clearAuthError();
            }
        });
    }
    
    // Legacy in-landing dashboard event bindings (logout-btn,
    // start-pick-language, start-session-btn) removed — markup deleted from
    // index.html, signed-in users auto-bounce to /app.html within 200ms of
    // auth resolution. SPA logout lives in app/lib/signOutFlow.js; landing
    // logout still wired via handleLogout() if any future caller binds it.


    // Close language selector when clicking outside
    document.getElementById('language-currency-selector')?.addEventListener('keydown', (event) => {
        if (event.key !== 'Escape') return;
        event.preventDefault();
        event.stopPropagation();
        closeLanguageSelector();
    });
    document.addEventListener('click', function(e) {
        const selector = document.getElementById('language-currency-selector');
        const isLanguageTrigger = e.target.closest('#lang-selector-toggle, #lang-toggle, #mobile-lang-toggle');
        
        if (selector && selector.style.display === 'block') {
            if (!selector.contains(e.target) && !isLanguageTrigger) {
                closeLanguageSelector();
            }
        }
    });
    
    // Auth state observer — `auth` is undefined when Firebase init failed
    // (e.g. /api/config returned 500). Skip gracefully so the rest of the
    // page (language selector, theme, pricing) keeps working.
    if (auth) {
        wireLandingAuthObserver();
    } else {
        // Firebase init failed — show signed-out CTAs so the page still works.
        applyAuthHeaderState(false);
    }
    // Safety net: if Firebase never reports auth state (offline init failure
    // or extremely slow network), unhide signed-out controls after 4s so the
    // header isn't stuck blank forever.
    setTimeout(() => {
        if (document.body.classList.contains('auth-state-pending')) {
            applyAuthHeaderState(false);
        }
    }, 4000);
    
    // Update flag based on language
    updateLanguageFlags();

    // Initialize theme
    updateThemeIcon();
}

// Close promotional banner
function closePromoBanner() {
    const banner = document.getElementById('promo-banner');
    if (banner) {
        banner.style.display = 'none';
        localStorage.setItem('promoBannerClosed', 'true');
    }
}

// Check if promo banner should be shown
function checkPromoBanner() {
    const banner = document.getElementById('promo-banner');
    if (banner) banner.style.display = 'none';
}

// Cycle the remembered System/Light/Dark preference.
function toggleTheme() {
    if (window.HablaTheme) {
        window.HablaTheme.apply(window.HablaTheme.cycle(), { emit: true });
    } else {
        const current = document.documentElement.getAttribute('data-theme-preference') || 'system';
        const preference = current === 'system' ? 'light' : (current === 'light' ? 'dark' : 'system');
        const resolvedTheme = preference === 'system'
            ? (window.matchMedia?.('(prefers-color-scheme: dark)').matches ? 'dark' : 'light')
            : preference;
        document.documentElement.setAttribute('data-theme-preference', preference);
        document.documentElement.setAttribute('data-theme', resolvedTheme);
        localStorage.setItem('habla.themePreference', preference);
        localStorage.setItem('theme', resolvedTheme);
        localStorage.setItem('habla.theme', resolvedTheme);
        window.dispatchEvent(new CustomEvent('habla:theme-change', { detail: { preference, resolvedTheme } }));
    }
    
    // Update theme icon
    updateThemeIcon();
}

// Toggle language selector
function toggleLanguage() {
    toggleLanguageSelector();
}

const LANDING_ICON_PATHS = {
    moon: '<path d="M21 15.5A7.5 7.5 0 0 1 12.5 7a7.3 7.3 0 0 0 1 14.5 7.4 7.4 0 0 0 7.5-6Z"/>',
    sun: '<circle cx="14" cy="14" r="4.5"/><path d="M14 3v3M14 22v3M3 14h3M22 14h3M5.8 5.8l2.1 2.1M20.1 20.1l2.1 2.1M22.2 5.8l-2.1 2.1M7.9 20.1l-2.1 2.1"/>',
    globe: '<circle cx="14" cy="14" r="10"/><path d="M4 14h20M14 4a15 15 0 0 1 0 20M14 4a15 15 0 0 0 0 20"/>',
    party: '<path d="m6 24 6-18 11 11-17 7Z"/><path d="M13 8c2 4 4 6 8 8M19 4h5M24 8l3-3M8 6l5-3"/>',
    sparkles: '<path d="M14 3l2.1 6 5.9 2-5.9 2-2.1 6-2.1-6-5.9-2 5.9-2L14 3ZM6 18l1 3 3 1-3 1-1 3-1-3-3-1 3-1 1-3ZM23 3l.8 2.2L26 6l-2.2.8L23 9l-.8-2.2L20 6l2.2-.8L23 3Z"/>',
    plane: '<path d="M4 13 24 5l-8 20-4-9-8-3Z"/><path d="m12 16 5-5"/>',
    briefcase: '<path d="M10 8V6h8v2M5 9h18v14H5zM5 14h18M12 14v3h4v-3"/>',
    school: '<path d="m4 10 10-5 10 5-10 5-10-5Z"/><path d="M7 13v5c3 3 11 3 14 0v-5"/>',
    chat: '<path d="M5 7h18v12H10l-5 4V7Z"/><path d="M9 12h10M9 16h6"/>',
    robot: '<rect x="6" y="9" width="16" height="12" rx="4"/><path d="M14 9V5M10 14h.01M18 14h.01M11 18h6M8 21v3M20 21v3"/>',
    user: '<circle cx="14" cy="10" r="4"/><path d="M6 24c1.5-4 14.5-4 16 0"/>',
    'user-circle': '<circle cx="14" cy="14" r="10"/><circle cx="14" cy="11" r="3.5"/><path d="M7.5 22c2-4.5 11-4.5 13 0"/>',
    clock: '<circle cx="14" cy="14" r="10"/><path d="M14 8v7l4 2"/>',
    mic: '<rect x="10" y="5" width="8" height="13" rx="4"/><path d="M6 13a8 8 0 0 0 16 0M14 21v4M10 25h8"/>',
    login: '<path d="M11 5H6v18h5M14 9l5 5-5 5M19 14H9"/>',
    rocket: '<path d="M14 14 6 22l-2-6 8-8c4-4 8-5 12-4 1 4 0 8-4 12l-8 8-6-2 8-8Z"/><path d="M16 8h.01M8 20l-4 4"/>',
    play: '<circle cx="14" cy="14" r="10"/><path d="m11 9 8 5-8 5V9Z"/>',
    mug: '<path d="M7 9h12v6a6 6 0 0 1-12 0V9Z"/><path d="M19 11h2a3 3 0 0 1 0 6h-2M9 5v2M13 4v3M17 5v2"/>',
    shield: '<path d="M14 3 24 7v6c0 6-4 10-10 12C8 23 4 19 4 13V7l10-4Z"/><path d="m10 14 3 3 6-7"/>',
    gift: '<path d="M5 12h18v12H5zM4 8h20v4H4zM14 8v16M9 8c-2 0-3-1-3-2.5S7 3 8.5 3C11 3 14 8 14 8s3-5 5.5-5C21 3 22 4 22 5.5S21 8 19 8"/>',
    users: '<path d="M11 13a4 4 0 1 0 0-8 4 4 0 0 0 0 8ZM3 24c1.2-5 14.8-5 16 0M21 12a3 3 0 1 0-1.5-5.6M19 17c3.5.4 5.5 2.2 6 5"/>',
    rotate: '<path d="M22 8a10 10 0 0 0-17-2l-2 2M3 3v5h5M6 20a10 10 0 0 0 17 2l2-2M25 25v-5h-5"/>',
    fire: '<path d="M14 25c5 0 8-3 8-8 0-5-4-7-5-12-3 2-5 5-4 9-2-1-3-3-3-5-3 2-4 5-4 8 0 5 3 8 8 8Z"/><path d="M14 22c2 0 4-1.4 4-4 0-2-1.5-3.2-2.3-5-1.5 1.2-2.7 2.8-2.5 5-1-.6-1.4-1.4-1.6-2.3C10.5 16.8 10 18 10 19c0 2 1.5 3 4 3Z"/>',
    send: '<path d="m4 14 20-9-7 19-4-8-9-2Z"/><path d="m13 16 5-5"/>',
    volume: '<path d="M5 11v6h5l7 5V6l-7 5H5Z"/><path d="M21 10a6 6 0 0 1 0 8M24 7a10 10 0 0 1 0 14"/>',
    'arrow-left': '<path d="M23 14H5M12 7l-7 7 7 7"/>',
    'arrow-right': '<path d="M5 14h18M16 7l7 7-7 7"/>',
    magic: '<path d="m5 23 14-14M15 5l8 8M18 3l1 4 4 1-4 1-1 4-1-4-4-1 4-1 1-4ZM7 3l.7 2.3L10 6l-2.3.7L7 9l-.7-2.3L4 6l2.3-.7L7 3Z"/>',
    comments: '<path d="M5 8h14a4 4 0 0 1 4 4v3a4 4 0 0 1-4 4h-6l-6 4v-4H5a4 4 0 0 1-4-4v-3a4 4 0 0 1 4-4Z"/><path d="M8 12h10M8 16h6"/>',
    chart: '<path d="M5 23V5M5 23h19M9 19v-6M14 19V9M19 19v-9"/>',
    route: '<path d="M7 6a3 3 0 1 0 0 6 3 3 0 0 0 0-6ZM21 16a3 3 0 1 0 0 6 3 3 0 0 0 0-6Z"/><path d="M7 12v2a4 4 0 0 0 4 4h6"/>',
    mobile: '<rect x="9" y="3" width="10" height="22" rx="2"/><path d="M12 21h4"/>',
    plus: '<path d="M14 5v18M5 14h18"/>',
    close: '<path d="M7 7l14 14M21 7 7 21"/>',
    menu: '<path d="M5 8h18M5 14h18M5 20h18"/>',
    settings: '<path d="M14 10a4 4 0 1 0 0 8 4 4 0 0 0 0-8Z"/><path d="M24 15.5v-3l-3-1a8 8 0 0 0-.8-2l1.4-2.9-2.2-2.2-2.9 1.4a8 8 0 0 0-2-.8l-1-3h-3l-1 3a8 8 0 0 0-2 .8L4.6 4.4 2.4 6.6l1.4 2.9a8 8 0 0 0-.8 2l-3 1v3l3 1a8 8 0 0 0 .8 2l-1.4 2.9 2.2 2.2 2.9-1.4a8 8 0 0 0 2 .8l1 3h3l1-3a8 8 0 0 0 2-.8l2.9 1.4 2.2-2.2-1.4-2.9a8 8 0 0 0 .8-2l3-1Z"/>',
    building: '<path d="M6 25V5h12v20M18 10h5v15M3 25h22M10 9h4M10 14h4M10 19h4"/>',
    file: '<path d="M8 3h8l5 5v17H8z"/><path d="M16 3v6h6M11 14h8M11 18h8M11 22h5"/>',
    key: '<circle cx="10" cy="14" r="4"/><path d="M14 14h10M20 14v4M17 14v3"/>',
    eye: '<path d="M2 14s4-7 12-7 12 7 12 7-4 7-12 7S2 14 2 14Z"/><circle cx="14" cy="14" r="3"/>',
    'eye-off': '<path d="M3 3l22 22M11 6.4A13 13 0 0 1 14 6c8 0 12 8 12 8a18 18 0 0 1-4.2 5.1M8.2 8.4A18 18 0 0 0 2 14s4 8 12 8c2.1 0 3.9-.5 5.4-1.2"/><path d="M11.5 11.5a3.5 3.5 0 0 0 5 5"/>',
    'external-link': '<path d="M12 6H6v16h16v-6M15 5h8v8M23 5 12 16"/>',
    gem: '<path d="M14 25 3 10l5-7h12l5 7-11 15Z"/><path d="M3 10h22M8 3l6 22M20 3l-6 22"/>',
    'search-chart': '<circle cx="12" cy="12" r="7"/><path d="m17 17 6 6M9 14v-3M12 14V9M15 14v-5"/>',
    copy: '<rect x="9" y="9" width="14" height="14" rx="2"/><path d="M5 19V5h14"/>',
    book: '<path d="M5 5h8a4 4 0 0 1 4 4v16a4 4 0 0 0-4-4H5zM23 5h-6a4 4 0 0 0-4 4"/>',
    spinner: '<path d="M14 4a10 10 0 1 0 10 10"/><path d="M24 14a10 10 0 0 0-10-10"/>',
    error: '<circle cx="14" cy="14" r="10"/><path d="M14 8v7M14 20h.01"/>',
    success: '<circle cx="14" cy="14" r="10"/><path d="m9 14 3 3 7-7"/>',
    info: '<circle cx="14" cy="14" r="10"/><path d="M14 13v7M14 8h.01"/>',
};

const LANGUAGE_BADGE_LABELS = {
    es: 'ES',
    en: 'EN',
    pt: 'PT',
    fr: 'FR',
    it: 'IT',
    de: 'DE',
    ja: 'JA',
    zh: 'ZH',
    ko: 'KO',
    ar: 'AR',
    hi: 'HI',
    nl: 'NL',
    pl: 'PL',
    tr: 'TR',
    id: 'ID',
    ru: 'RU',
    all: 'ALL',
};

function landingSvgIcon(name, className = 'svg-icon landing-svg-icon') {
    const key = LANDING_ICON_PATHS[name] ? name : 'sparkles';
    return `<svg class="${className} landing-svg-icon-${key}" viewBox="0 0 28 28" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">${LANDING_ICON_PATHS[key]}</svg>`;
}

function languageBadgeSvg(lang, className = 'svg-icon lang-code-icon') {
    const key = String(lang || 'en').toLowerCase();
    const label = LANGUAGE_BADGE_LABELS[key] || LANGUAGE_BADGE_LABELS.en;
    return `<svg class="${className}" width="32" height="32" viewBox="0 0 32 32" data-lang-badge-svg="${key}" aria-hidden="true" focusable="false"><rect x="3" y="3" width="26" height="26" rx="9" fill="currentColor" opacity=".14"/><rect x="3.75" y="3.75" width="24.5" height="24.5" rx="8.25" fill="none" stroke="currentColor" stroke-width="1.5" opacity=".42"/><text x="16" y="19.5" text-anchor="middle" font-size="8.5" font-weight="900" fill="currentColor" font-family="Inter, system-ui, sans-serif">${label}</text></svg>`;
}

function hydrateLandingIcons(root = document) {
    root.querySelectorAll('[data-landing-icon]').forEach((el) => {
        el.innerHTML = landingSvgIcon(el.getAttribute('data-landing-icon'));
    });
    root.querySelectorAll('[data-lang-badge]').forEach((el) => {
        el.innerHTML = languageBadgeSvg(el.getAttribute('data-lang-badge'));
    });
}

// Update theme icon
function updateThemeIcon() {
    const themeToggle = document.getElementById('theme-toggle');
    if (themeToggle) {
        const currentTheme = document.documentElement.getAttribute('data-theme');
        const preference = document.documentElement.getAttribute('data-theme-preference') || 'system';
        const isDark = currentTheme === 'dark';
        const label = themeToggle.getAttribute('aria-label') || 'Change theme';
        themeToggle.setAttribute('title', label);
        themeToggle.setAttribute('data-theme-preference', preference);
        const icon = themeToggle.querySelector('.theme-icon');
        if (icon) {
            const iconName = isDark ? 'sun' : 'moon';
            icon.setAttribute('data-landing-icon', iconName);
            icon.innerHTML = landingSvgIcon(iconName);
        }
    }
}

// Update language badges
function updateLanguageFlags() {
    const currentLang = getStoredLandingLang();
    const langToggle = document.getElementById('lang-toggle');
    const mobileLangToggle = document.getElementById('mobile-lang-toggle');
    
    if (langToggle) {
        const flag = langToggle.querySelector('.lang-flag');
        if (flag) {
            flag.setAttribute('data-lang-badge', currentLang);
            flag.innerHTML = languageBadgeSvg(currentLang);
        }
        const text = langToggle.querySelector('.lang-text');
        if (text) text.textContent = (LANGUAGE_BADGE_LABELS[currentLang] || currentLang).toUpperCase();
    }
    
    if (mobileLangToggle) {
        const flag = mobileLangToggle.querySelector('.lang-flag');
        if (flag) {
            flag.setAttribute('data-lang-badge', currentLang);
            flag.innerHTML = languageBadgeSvg(currentLang);
        }
    }
}

// Initialize selectors
function initializeSelectors() {
    // Set initial language.
    const savedLanguage = getStoredLandingLang();
    const languageSelect = document.getElementById('language-select');
    if (languageSelect) languageSelect.value = savedLanguage;
    updateLanguageUI();
}

// Update language UI
function updateLanguageUI() {
    const currentLang = getStoredLandingLang();
    applyLandingLangMetadata(currentLang);
    updateLanguageFlags();
}

// Lightweight, dependency-free analytics for the landing page.
// Mirrors the app/lib/analytics.js shape for consistency. Drops silently
// if no auth token is available (anonymous visitor, that's fine).
const ENTRY_SOURCE_KEY = 'habla.entrySource';
const ACQUISITION_KEY = 'habla.acquisition.v1';
const ACQUISITION_TTL_MS = 30 * 60 * 1000;
const ACQUISITION_UTM_KEYS = ['utm_source', 'utm_medium', 'utm_campaign', 'utm_content', 'utm_term'];
const SIGNUP_ACQUISITION_EVENT_TYPES = new Set(['signup_start', 'sign_up', 'signup_sync_result']);
let _analyticsRegistryModule = null;

function loadAnalyticsRegistry() {
    if (!_analyticsRegistryModule) {
        _analyticsRegistryModule = import('/lib/analytics-events.js').catch(() => null);
    }
    return _analyticsRegistryModule;
}

function fallbackSanitizeAnalyticsMeta(meta = {}) {
    const safe = {};
    if (!meta || typeof meta !== 'object' || Array.isArray(meta)) return safe;
    for (const [rawKey, rawValue] of Object.entries(meta)) {
        const key = String(rawKey || '').trim();
        if (!/^[a-zA-Z][a-zA-Z0-9_]{0,39}$/.test(key)) continue;
        if (ACQUISITION_UTM_KEYS.includes(key)) {
            const campaignValue = safeLandingCampaignValue(rawValue);
            if (campaignValue) safe[key] = campaignValue;
            continue;
        }
        if (/(?:email|mail|name|display|uid|token|secret|auth|password|prompt|message|text|transcript|content|body|input|output|conversation|cid|lessonId|id)$/i.test(key)) continue;
        if (rawValue === null || rawValue === undefined) continue;
        if (!['string', 'number', 'boolean'].includes(typeof rawValue)) continue;
        if (typeof rawValue === 'number' && !Number.isFinite(rawValue)) continue;
        safe[key] = String(rawValue).slice(0, 160);
    }
    return safe;
}

function scheduleLandingAnalyticsWarmup() {
    if (_landingGaWarmupScheduled) return;
    _landingGaWarmupScheduled = true;
    let started = false;
    let fallbackTimer = null;
    const start = () => {
        if (started || landingAnalyticsNetworkDenied()) return;
        started = true;
        if (fallbackTimer) window.clearTimeout(fallbackTimer);
        loadLandingGtag();
        emitLandingAcquisitionEntry();
    };
    fallbackTimer = window.setTimeout(start, 1000);
    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', start, { once: true });
    } else {
        queueMicrotask(start);
    }
}

function cleanLandingAcquisitionValue(value, maxLength = 120) {
    return String(value || '').replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, maxLength);
}

function safeLandingCampaignValue(value) {
    if (!['string', 'number'].includes(typeof value)) return '';
    const candidate = String(value).trim();
    if (!candidate || candidate.length > 64) return '';
    if (/[\u0000-\u001f\u007f@/?#&=\\:{}<>\[\]|"';,%]/.test(candidate)) return '';
    if (!/^[A-Za-z0-9]+(?:[ ._-][A-Za-z0-9]+)*$/.test(candidate)) return '';
    if (/^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(candidate)) return '';
    if (/^\d{12,}$/.test(candidate) || /^[0-9a-f]{20,}$/i.test(candidate)) return '';
    if (/^(?:sk|pk|api|token|secret|auth|session)[_-][A-Za-z0-9_-]{8,}$/i.test(candidate)) return '';
    if (/^[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}$/.test(candidate)) return '';
    const suspicious = candidate.split(/[ ._-]/).some((chunk) => (
        chunk.length >= 20
        && /[A-Za-z]/.test(chunk)
        && /\d/.test(chunk)
        && (/[a-z]/.test(chunk) && /[A-Z]/.test(chunk) || new Set(chunk.toLowerCase()).size >= 14)
    ));
    return suspicious ? '' : candidate;
}

function landingAnalyticsNetworkDenied() {
    const nav = window.navigator || {};
    const denied = nav.globalPrivacyControl === true || nav.doNotTrack === '1';
    if (denied) { window.HablaAcquisition?.clearPendingSignup(); window.HablaAcquisition?.clearAiOutbound(); }
    return denied;
}

// Loopback development traffic must never reach the production collector.
// Local runs wrote into the real analytics property (six `127.0.0.1` sessions
// in September 2026 alone) and skewed every downstream metric.
function landingInternalTraffic() {
    const host = String(window.location?.hostname || '').toLowerCase();
    return host === 'localhost' || host === '127.0.0.1' || host === '::1' || host === '[::1]'
        || host.endsWith('.localhost');
}

function landingDeviceCategory() {
    const nav = window.navigator || {};
    const ua = String(nav.userAgent || '').toLowerCase();
    const width = Math.max(Number(window.innerWidth) || 0, Number(window.screen?.width) || 0);
    if (/ipad|tablet/.test(ua) || (/android/.test(ua) && !/mobile/.test(ua))) return 'tablet';
    if (nav.userAgentData?.mobile === true) return 'mobile';
    if (/iphone|ipod|mobile/.test(ua)) return 'mobile';
    if (width > 0 && width < 768) return 'mobile';
    if (width > 0 && width < 1024) return 'tablet';
    return 'desktop';
}

function safeLandingSourcePath() {
    try { return cleanLandingAcquisitionValue(new URL(window.location.href).pathname || '/', 160) || '/'; }
    catch { return '/'; }
}

function safeLandingSourceRoute() {
    const route = String(window.location.hash || '').replace(/^#/, '').split('?')[0].trim().toLowerCase();
    return /^[a-z][a-z0-9_-]{0,39}$/.test(route) ? route : '';
}

function safeLandingAcquisitionLanguage(value) {
    const normalized = cleanLandingAcquisitionValue(value, 20).replace(/_/g, '-').toLowerCase();
    return /^[a-z]{2,3}(?:-[a-z0-9]{2,8})?$/.test(normalized) ? normalized : '';
}

function normalizeLandingAcquisitionDeliveryFlags(context) {
    if (!context || typeof context !== 'object') return context;
    // Legacy entry_sent meant GA was queued on public SEO pages, even though
    // no authenticated first-party delivery was possible there.
    if (context.entry_sent === true && typeof context.ga_entry_sent !== 'boolean') {
        context.ga_entry_sent = true;
    }
    delete context.entry_sent;
    context.ga_entry_sent = context.ga_entry_sent === true;
    context.first_party_entry_sent = context.first_party_entry_sent === true;
    return context;
}

function safeLandingAttributionPath(value) {
    const candidate = cleanLandingAcquisitionValue(value, 160);
    return /^\/(?:[a-z0-9][a-z0-9._~-]{0,63}\/?)*$/i.test(candidate) ? candidate : '';
}

function safeLandingAttributionSlug(value) {
    const candidate = cleanLandingAcquisitionValue(value, 100).toLowerCase();
    return /^(?:home|[a-z0-9]+(?:-[a-z0-9]+)*)$/.test(candidate) ? candidate : '';
}

function safeLandingAttributionSurface(value) {
    const candidate = cleanLandingAcquisitionValue(value, 40).toLowerCase();
    return /^[a-z][a-z0-9_-]{0,39}$/.test(candidate) ? candidate : '';
}

function safeLandingAttributionSource(value) {
    const candidate = cleanLandingAcquisitionValue(value, 100).toLowerCase();
    return /^(?:\([a-z]+\)|[a-z0-9][a-z0-9.-]{0,99})$/.test(candidate) ? candidate : '';
}

function safeLandingAttributionMedium(value) {
    const candidate = cleanLandingAcquisitionValue(value, 40).toLowerCase();
    return /^(?:\([a-z]+\)|[a-z0-9][a-z0-9_.-]{0,39})$/.test(candidate) ? candidate : '';
}

function readLandingAcquisitionContext(now = Date.now()) {
    try {
        const parsed = JSON.parse(sessionStorage.getItem(ACQUISITION_KEY) || 'null');
        if (!parsed || typeof parsed !== 'object' || Number(parsed.expires_at || 0) <= now) {
            sessionStorage.removeItem(ACQUISITION_KEY);
            return null;
        }
        return normalizeLandingAcquisitionDeliveryFlags(parsed);
    } catch {
        return null;
    }
}

function writeLandingAcquisitionContext(context) {
    try { sessionStorage.setItem(ACQUISITION_KEY, JSON.stringify(context)); } catch {}
}

function readLandingEntrySource(now = Date.now()) {
    try {
        const parsed = JSON.parse(sessionStorage.getItem(ENTRY_SOURCE_KEY) || 'null');
        const recordedAt = Number(parsed?.ts || 0);
        if (!parsed || typeof parsed !== 'object' || !recordedAt || recordedAt > now || now - recordedAt > ACQUISITION_TTL_MS) {
            if (parsed) sessionStorage.removeItem(ENTRY_SOURCE_KEY);
            return null;
        }
        return parsed;
    } catch {
        return null;
    }
}

function landingSignupAcquisitionMeta(now = Date.now()) {
    const context = readLandingAcquisitionContext(now);
    if (!context) return {};
    const entry = readLandingEntrySource(now) || {};
    const safe = {};
    const landingPath = safeLandingAttributionPath(context.landing_path);
    const contentSlug = safeLandingAttributionSlug(context.content_slug);
    const contentType = safeLandingAttributionSurface(context.content_type);
    const contentLocale = safeLandingAcquisitionLanguage(context.content_locale);
    const targetLanguage = safeLandingAcquisitionLanguage(context.target_language);
    const surface = safeLandingAttributionSurface(entry.surface || entry.entry_source || context.surface);
    const source = safeLandingAttributionSource(context.source);
    const medium = safeLandingAttributionMedium(context.medium);
    const device = ['mobile', 'tablet', 'desktop'].includes(context.device_category)
        ? context.device_category
        : landingDeviceCategory();
    if (landingPath) safe.landing_path = landingPath;
    if (contentSlug) safe.content_slug = contentSlug;
    if (contentType) safe.content_type = contentType;
    if (contentLocale) safe.content_locale = contentLocale;
    if (targetLanguage) safe.target_language = targetLanguage;
    if (surface) safe.surface = surface;
    if (source) safe.source = source;
    if (medium) safe.medium = medium;
    for (const key of ['classification_version', 'original_source', 'original_medium', 'ai_assistance', 'ai_provider']) {
        const value = key === 'original_source' ? safeLandingAttributionSource(context[key]) : safeLandingAttributionMedium(context[key]);
        if (value) safe[key] = value;
    }
    safe.device_category = device;
    ACQUISITION_UTM_KEYS.forEach((key) => {
        const value = safeLandingCampaignValue(context[key]);
        if (value) safe[key] = value;
    });
    return fallbackSanitizeAnalyticsMeta(safe);
}

function withLandingSignupAcquisition(type, meta = {}) {
    if (!SIGNUP_ACQUISITION_EVENT_TYPES.has(type)) return meta;
    return { ...landingSignupAcquisitionMeta(), ...meta };
}

function landingReferrerHost() {
    try {
        return cleanLandingAcquisitionValue(new URL(document.referrer || '').hostname.replace(/^www\./, '').toLowerCase(), 100);
    } catch {
        return '';
    }
}

function landingAcquisitionChannel(context = {}) {
    return window.HablaAcquisition?.channelFromContext(context) || { source: '(not set)', medium: '(not set)' };
}

function landingAcquisitionEventMeta(context = {}) {
    const meta = {
        landing_path: context.landing_path || '/',
        content_type: context.content_type || 'landing',
        content_slug: context.content_slug || 'home',
        content_locale: context.content_locale || '',
        target_language: context.target_language || '',
        referrer_host: context.referrer_host || '',
        source: context.source || '',
        medium: context.medium || '',
        device_category: context.device_category || landingDeviceCategory(),
        classification_version: context.classification_version || '',
        original_source: context.original_source || '',
        original_medium: context.original_medium || '',
        ai_assistance: context.ai_assistance || '',
        ai_provider: context.ai_provider || '',
    };
    ACQUISITION_UTM_KEYS.forEach((key) => {
        if (context[key]) meta[key] = context[key];
    });
    return meta;
}

function captureLandingAcquisitionContext() {
    const now = Date.now();
    const existing = readLandingAcquisitionContext(now);
    if (existing) {
        ACQUISITION_UTM_KEYS.forEach((key) => {
            const value = safeLandingCampaignValue(existing[key]);
            if (value) existing[key] = value;
            else delete existing[key];
        });
        const existingChannel = landingAcquisitionChannel(existing);
        if (!existing.original_source) existing.original_source = existing.source || '';
        if (!existing.original_medium) existing.original_medium = existing.medium || '';
        Object.assign(existing, existingChannel, window.HablaAcquisition?.aiAssistance(landingReferrerHost()));
        const intent = window.HablaAcquisition?.parseEntry(window.location.href);
        if (intent?.target) existing.target_language = intent.target;
        if (!['mobile', 'tablet', 'desktop'].includes(existing.device_category)) existing.device_category = landingDeviceCategory();
        existing.expires_at = now + ACQUISITION_TTL_MS;
        writeLandingAcquisitionContext(existing);
        return existing;
    }

    let url;
    try { url = new URL(window.location.href); } catch { url = new URL('/', window.location.origin); }
    const context = {
        landing_path: cleanLandingAcquisitionValue(url.pathname || '/', 160) || '/',
        content_type: 'landing',
        content_slug: 'home',
        content_locale: safeLandingAcquisitionLanguage(getCurrentLang()),
        target_language: window.HablaAcquisition?.parseEntry(window.location.href)?.target || '',
        referrer_host: landingReferrerHost(),
        device_category: landingDeviceCategory(),
        started_at: now,
        expires_at: now + ACQUISITION_TTL_MS,
        ga_entry_sent: false,
        first_party_entry_sent: false,
    };
    ACQUISITION_UTM_KEYS.forEach((key) => {
        const value = safeLandingCampaignValue(url.searchParams.get(key));
        if (value) context[key] = value;
    });
    const channel = landingAcquisitionChannel(context);
    context.original_source = context.utm_source || context.referrer_host || '(direct)';
    context.original_medium = context.utm_medium || channel.medium;
    Object.assign(context, channel, window.HablaAcquisition?.aiAssistance(context.referrer_host));
    writeLandingAcquisitionContext(context);
    return context;
}

function emitLandingAcquisitionEntry() {
    const context = captureLandingAcquisitionContext();
    if (!context || context.ga_entry_sent || landingAnalyticsNetworkDenied()) return;
    loadAnalyticsRegistry().then((registry) => {
        if (!registry?.shouldForwardToGa4?.('acquisition_entry')) return;
        const safe = registry.sanitizeAnalyticsMeta
            ? registry.sanitizeAnalyticsMeta(landingAcquisitionEventMeta(context), { forGa4: true })
            : fallbackSanitizeAnalyticsMeta(landingAcquisitionEventMeta(context));
        context.ga_entry_sent = true;
        writeLandingAcquisitionContext(context);
        if (typeof window.gtag === 'function') window.gtag('event', 'acquisition_entry', safe);
    }).catch(() => {});
}

function flushPendingLandingGaEvents() {
    if (typeof window.gtag !== 'function') return;
    _pendingLandingGaEvents.splice(0).forEach(({ type, meta }) => {
        try { window.gtag('event', type, meta); } catch {}
    });
}

function loadLandingGtag() {
    if (_landingGaPromise) return _landingGaPromise;
    if (landingAnalyticsNetworkDenied() || landingInternalTraffic()) return Promise.resolve(false);
    // Resource Timing entries are not guaranteed when a browser or privacy
    // layer blocks the third-party response after the request starts. Keep a
    // same-origin start marker so startup diagnostics can still distinguish
    // "never requested" from "requested but blocked".
    const analyticsStartAt = window.performance?.now?.();
    if (!Number.isFinite(window.__hablaAnalyticsStartAt) && Number.isFinite(analyticsStartAt)) {
        window.__hablaAnalyticsStartAt = analyticsStartAt;
    }
    window.dataLayer = window.dataLayer || [];
    if (typeof window.gtag !== 'function') {
        window.gtag = function gtag(){ window.dataLayer.push(arguments); };
        window.gtag('js', new Date());
        window.gtag('config', LANDING_GA_ID);
    }
    _landingGaPromise = loadDeferredScript({
        id: 'habla-gtag-js',
        src: `https://www.googletagmanager.com/gtag/js?id=${LANDING_GA_ID}`,
        async: true,
    }).then(() => {
        flushPendingLandingGaEvents();
        return true;
    }).catch((err) => {
        dbgWarn('[analytics] GA loader deferred failure', err);
        return false;
    });
    return _landingGaPromise;
}

function sendLandingGa4(type, meta) {
    if (landingAnalyticsNetworkDenied() || landingInternalTraffic()) return;
    loadAnalyticsRegistry().then((registry) => {
        if (landingAnalyticsNetworkDenied() || !registry?.shouldForwardToGa4?.(type)) return;
        const safe = registry.sanitizeAnalyticsMeta
            ? registry.sanitizeAnalyticsMeta(meta, { forGa4: true })
            : fallbackSanitizeAnalyticsMeta(meta);
        if (typeof window.gtag === 'function') {
            window.gtag('event', type, safe);
            return;
        }
        _pendingLandingGaEvents.push({ type, meta: safe });
        if (_pendingLandingGaEvents.length > 20) _pendingLandingGaEvents.shift();
        loadLandingGtag();
    }).catch(() => {});
}

async function landingDeliveryQueue() {
    if (_landingDeliveryQueue) return _landingDeliveryQueue;
    const registry = await loadAnalyticsRegistry();
    if (!registry?.createAnalyticsDeliveryQueue || !registry?.createAnalyticsEventId) return null;
    _landingDeliveryQueue = registry.createAnalyticsDeliveryQueue({
        maxSize: 20,
        maxAttempts: 12,
        maxAgeMs: 30_000,
    });
    return _landingDeliveryQueue;
}

function scheduleLandingServerFlush(delay = 0) {
    if (_landingDeliveryTimer || _landingDeliveryFlushing) return;
    _landingDeliveryTimer = setTimeout(() => {
        _landingDeliveryTimer = null;
        flushLandingServerEvents().catch(() => {});
    }, delay);
}

async function flushLandingServerEvents() {
    if (landingAnalyticsNetworkDenied() || _landingDeliveryFlushing) return;
    const queue = await landingDeliveryQueue();
    if (!queue?.size) return;
    _landingDeliveryFlushing = true;
    const batch = queue.take(20);
    try {
        const user = typeof firebase !== 'undefined' && firebase.auth
            ? firebase.auth().currentUser
            : null;
        if (!user) throw new Error('auth_not_ready');
        const token = await user.getIdToken();
        if (!token) throw new Error('token_not_ready');
        if (landingAnalyticsNetworkDenied() || firebase.auth().currentUser?.uid !== user.uid) throw new Error('auth_changed');
        const eligible = batch.filter(event => event.type !== 'sign_up' || !event.accountScope || window.HablaAcquisition?.matchesSignupOwner(event, user.uid));
        if (!eligible.length) { queue.acknowledge(batch); return; }
        const response = await fetch('/api/track', {
            method: 'POST',
            keepalive: true,
            headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token },
            body: JSON.stringify({
                events: eligible.map(({ attempts: _attempts, queuedAt: _queuedAt, accountScope: _scope, ...event }) => event),
            }),
        });
        if (!response.ok) throw new Error(`track_http_${response.status}`);
        queue.acknowledge(batch);
        for (const event of eligible) if (event.type === 'sign_up') window.HablaAcquisition?.acknowledgeSignup(event.id, user.uid);
    } catch {
        queue.retry(batch);
    } finally {
        _landingDeliveryFlushing = false;
        if (queue.size) scheduleLandingServerFlush(1000);
    }
}

async function enqueueLandingServerEvent(type, meta, retainedEvent = null) {
    const registry = await loadAnalyticsRegistry();
    const queue = await landingDeliveryQueue();
    if (!queue || !registry?.createAnalyticsEventId) return;
    const accepted = queue.enqueue(retainedEvent || {
        id: registry.createAnalyticsEventId(),
        type,
        meta,
        ts: new Date().toISOString(),
    });
    if (accepted) scheduleLandingServerFlush();
}

function restorePendingLandingSignup(user) {
    if (landingAnalyticsNetworkDenied()) return;
    const event = window.HablaAcquisition?.pendingSignup(user?.uid);
    if (event) enqueueLandingServerEvent('sign_up', fallbackSanitizeAnalyticsMeta(event.meta), {
        ...event, meta: fallbackSanitizeAnalyticsMeta(event.meta),
    }).catch(() => {});
}

window.addEventListener('online', () => {
    const user = typeof firebase !== 'undefined' && firebase.auth ? firebase.auth().currentUser : null;
    if (user) restorePendingLandingSignup(user);
});

function writeEntrySource(surface, extra = {}) {
    try {
        const lang = getCurrentLang();
        const payload = fallbackSanitizeAnalyticsMeta({
            entry_source: surface,
            surface,
            source_path: safeLandingSourcePath(),
            source_route: safeLandingSourceRoute(),
            lang,
            ...extra,
        });
        sessionStorage.setItem(ENTRY_SOURCE_KEY, JSON.stringify({ ...payload, ts: Date.now() }));
    } catch {}
}

function publicCtaSurface(link) {
    const explicit = link?.dataset?.analyticsSurface;
    if (explicit) return explicit;
    const section = link?.closest?.('section[id], header[id], footer[id]');
    if (section?.id) return `landing_${section.id.replace(/[^a-z0-9]+/gi, '_').toLowerCase()}`;
    if (link?.closest?.('.hero')) return 'landing_hero';
    return 'landing_public';
}

function trackPublicCta(link) {
    const surface = publicCtaSurface(link);
    writeEntrySource(surface);
    trackEvent('public_cta_click', {
        surface,
        source_path: safeLandingSourcePath(),
        source_route: safeLandingSourceRoute(),
        lang: getCurrentLang(),
    });
}

function trackEvent(type, meta) {
    try {
        if (!type || landingAnalyticsNetworkDenied() || landingInternalTraffic()) return;
        const safeMeta = fallbackSanitizeAnalyticsMeta(withLandingSignupAcquisition(type, meta));
        const user = typeof firebase !== 'undefined' && firebase.auth ? firebase.auth().currentUser : null;
        // Persist synchronously before navigation, independent of registry load.
        const retained = type === 'sign_up' ? window.HablaAcquisition?.signupEvent(safeMeta, user?.uid) : null;
        sendLandingGa4(type, safeMeta);
        enqueueLandingServerEvent(type, safeMeta, retained).catch(() => {});
    } catch {}
}

// Translate element based on language
function translateElement(element, lang) {
    const key = element.getAttribute('data-i18n');
    const ariaKey = element.getAttribute('data-i18n-aria');
    const altKey = element.getAttribute('data-i18n-alt');
    if (!key && !ariaKey && !altKey) return;

    const localTranslations = {
        es: {
            // Navigation
            'navHome': 'Inicio',
            'navFeatures': 'Características',
            'navPricing': 'Acceso gratis',
            'navAbout': 'Acerca de',
            'navLogin': 'Iniciar sesión',
            'navSignup': 'Registrarse',
            
            // Hero Section
            'heroTitle': 'Aprende idiomas con IA personalizada',
            'heroSubtitle': 'Practica voz y texto con IA en 16 idiomas.',
            'startFreeTrial': 'Empezar gratis',
            'learnMore': 'Conoce más',
            
            // Demo Section
            'demoTitle': 'Prueba Nuestro Tutor de IA',
            'demoSubtitle': 'Prueba nuestro tutor de IA con todos los idiomas soportados',
            'allLanguages': 'Todos los idiomas',
            'allLanguagesDesc': 'Practica inglés, español, portugués, italiano y francés',
            'tryNow': 'Probar ahora',
            'progressTracking': 'Seguimiento de progreso',
            'progressDesc': 'Rastrea tu mejora de Intro - CEFR A0 a Advanced - CEFR C2',
            'seeDemo': 'Ver Demo',
            'speechRecognition': 'Reconocimiento de Voz',
            'speechDesc': 'Practica pronunciación con retroalimentación en tiempo real',
            'tryVoice': 'Probar voz',
            
            // Features Section
            'featuresSubtitle': 'POR QUÉ HABLAYA',
            'featuresTitle': 'Tu compañero de IA para idiomas',
            'feature1Title': 'Tutor de IA Inteligente',
            'feature1Desc': 'IA adaptativa que aprende tu nivel y personaliza conversaciones',
            'feature2Title': '5 Idiomas',
            'feature2Desc': 'Inglés, español, portugués, italiano y francés de Intro - CEFR A0 a Advanced - CEFR C2',
            'feature3Title': 'Siempre Disponible',
            'feature3Desc': 'Practica cuando te inspire, día o noche',
            'feature4Title': 'Retroalimentación Instantánea',
            'feature4Desc': 'Correcciones en tiempo real de pronunciación y gramática',
            
            // Pricing Section
            'pricingSubtitle': 'ACCESO GRATIS',
            'pricingTitle': 'Acceso gratis y claro',
            'pricingDescription': 'La práctica con IA es gratis en un idioma objetivo. Una contribución única de US$1+ desbloquea el cambio de esas herramientas entre los 16 idiomas.',
            'freeTrial': 'Gratis en un idioma objetivo',
            'freeTrialPlan': 'Práctica con IA incluida',
            'freeTrialSubtitle': 'Sin tarjeta • Sin suscripción',
            'priceFeature1': 'Cambio de las herramientas de práctica con IA entre los 16 idiomas',
            'priceFeature2': 'Intro - CEFR A0 a Advanced - CEFR C2',
            'priceFeature3': 'Reconocimiento de voz',
            'priceFeature4': 'Seguimiento de progreso',
            'priceFeature5': 'Herramientas de práctica con IA',
            'priceFeature6': 'Analíticas avanzadas',
            'trialNote': 'Sin tarjeta para el acceso gratis. Contribución única opcional para cambiar de idioma.',
            'bestValue': 'Mejor valor',
            'fiveYearPlan': 'Plan de 5 Años',
            'perFiveYears': 'por 5 años',
            'save34': 'Ahorra 34%',
            'popularChoice': 'Más Popular',
            'twoYearPlan': 'Plan de 2 Años',
            'perTwoYears': 'por 2 años',
            'save17': 'Ahorra 17%',
            'annualPlan': 'Plan Anual',
            'perYear': 'por año',
            'save11': 'Ahorra 11%',
            'quarterlyPlan': 'Plan Trimestral',
            'perQuarter': 'por trimestre',
            'buyNow': 'Comprar ahora',
            'moneyBack': 'Sin suscripciones ni pruebas',
            
            // Instructions Section
            'instructionsTitle': 'Cómo Comenzar',
            'instructionsSubtitle': 'Sigue estos pasos simples para comenzar tu viaje de aprendizaje',
            'step1Title': 'Crea tu cuenta',
            'step1Desc': 'Regístrate gratis con tu correo o con Google. No se requiere tarjeta para tu idioma elegido.',
            'step2Title': 'Elige tu idioma',
            'step2Desc': 'Selecciona uno de los 16 idiomas que mejor se ajuste a tus metas',
            'step3Title': 'Empieza a hablar',
            'step3Desc': 'Conversa con HablaYa AI — voz o texto, cuando quieras.',
            'step4Title': 'Sigue progresando',
            'step4Desc': 'Usa las herramientas de práctica con IA en tu idioma elegido y mejora cada día.',
            
            // Promotional Banner
            'promoMessage': 'Práctica con IA gratis en un idioma · Sin tarjeta',
            'promoBannerClose': 'Cerrar banner promocional',

            // Language/Currency Selector
            'settingsTitle': 'Configuración',
            'languageLabel': 'Idioma:',
            'currencyLabel': 'Moneda:',
            
            // Auth Modals
            'loginTitle': 'Iniciar sesión',
            'signupTitle': 'Crear cuenta',
            'emailLabel': 'Correo electrónico',
            'passwordLabel': 'Contraseña',
            'nameLabel': 'Nombre',
            'loginButton': 'Iniciar sesión',
            'signupButton': 'Registrarse',
            'noAccount': '¿No tienes cuenta?',
            'haveAccount': '¿Ya tienes cuenta?',
            
            // Dashboard
            'dashboardTitle': 'Tu panel de aprendizaje',
            'logoutButton': 'Cerrar sesión',
            'totalSessions': 'Sesiones totales',
            'currentLevel': 'Nivel actual',
            'startSession': 'Iniciar nueva sesión',
            'startChatbot': 'Iniciar tutor de idiomas',
            'startVoice': 'Práctica de voz en vivo',
            'pickLanguage': 'Elegir idioma',
            'selectLanguage': 'Seleccionar idioma para practicar',
            
            // Footer
            'footerAbout': 'Sobre',
            'footerPrivacy': 'Privacidad',
            'footerTerms': 'Términos',
            'footerContact': 'Contacto',
            'footerCopyright': '© 2024 HablaYa! Todos los derechos reservados.'
        },
        en: {
            // Navigation
            'navHome': 'Home',
            'navFeatures': 'Features',
            'navPricing': 'Free access',
            'navAbout': 'About',
            'navLogin': 'Login',
            'navSignup': 'Sign Up',
            
            // Hero Section
            'heroTitle': 'Learn languages with personalized AI',
            'heroSubtitle': 'Practice voice and text with AI in 16 languages.',
            'startFreeTrial': 'Start free',
            'learnMore': 'Learn More',
            
            // Demo Section
            'demoTitle': 'Try Our AI Tutor',
            'demoSubtitle': 'Try our AI tutor with all supported languages',
            'allLanguages': 'All Languages',
            'allLanguagesDesc': 'Practice English, Spanish, Portuguese, Italian and French',
            'tryNow': 'Try Now',
            'progressTracking': 'Progress Tracking',
            'progressDesc': 'Track your improvement from Intro - CEFR A0 to Advanced - CEFR C2',
            'seeDemo': 'See Demo',
            'speechRecognition': 'Speech Recognition',
            'speechDesc': 'Practice pronunciation with real-time feedback',
            'tryVoice': 'Try Voice',
            
            // Features Section
            'featuresSubtitle': 'WHY HABLAYA',
            'featuresTitle': 'Your Personal AI Language Partner',
            'feature1Title': 'Smart AI Tutor',
            'feature1Desc': 'Adaptive AI that learns your level and personalizes conversations',
            'feature2Title': '5 Languages',
            'feature2Desc': 'English, Spanish, Portuguese, Italian and French from Intro - CEFR A0 to Advanced - CEFR C2',
            'feature3Title': 'Always Available',
            'feature3Desc': 'Practice whenever inspiration strikes, day or night',
            'feature4Title': 'Instant Feedback',
            'feature4Desc': 'Real-time corrections on pronunciation and grammar',
            
            // Pricing Section
            'pricingSubtitle': 'FREE ACCESS',
            'pricingTitle': 'Clear free access',
            'pricingDescription': 'AI practice is free in one target language. A one-time US$1+ supporter contribution unlocks switching those practice tools among all 16 languages.',
            'freeTrial': 'Free in one target language',
            'freeTrialPlan': 'AI practice included',
            'freeTrialSubtitle': 'No card • No subscription',
            'priceFeature1': 'Switch AI practice tools among all 16 languages as a supporter',
            'priceFeature2': 'Intro - CEFR A0 to Advanced - CEFR C2',
            'priceFeature3': 'Speech recognition',
            'priceFeature4': 'Progress tracking',
            'priceFeature5': 'AI practice tools',
            'priceFeature6': 'Advanced analytics',
            'trialNote': 'No card for free access. Optional one-time contribution to switch languages.',
            'bestValue': 'Best Value',
            'fiveYearPlan': '5-Year Plan',
            'perFiveYears': 'for 5 years',
            'save34': 'Save 34%',
            'popularChoice': 'Most Popular',
            'twoYearPlan': '2-Year Plan',
            'perTwoYears': 'for 2 years',
            'save17': 'Save 17%',
            'annualPlan': 'Annual Plan',
            'perYear': 'per year',
            'save11': 'Save 11%',
            'quarterlyPlan': 'Quarterly Plan',
            'perQuarter': 'per quarter',
            'buyNow': 'Buy Now',
            'moneyBack': 'No subscriptions or trials',
            
            // Instructions Section
            'instructionsTitle': 'How to Get Started',
            'instructionsSubtitle': 'Follow these simple steps to begin your learning journey',
            'step1Title': 'Create your account',
            'step1Desc': 'Sign up free with email or Google. No card is required for your selected language.',
            'step2Title': 'Pick your language',
            'step2Desc': 'Choose from 16 languages that match your goals',
            'step3Title': 'Start talking',
            'step3Desc': 'Chat with HablaYa AI — voice or text, whenever you want.',
            'step4Title': 'Keep growing',
            'step4Desc': 'Use the AI practice tools in your selected language and keep improving.',
            
            // Promotional Banner
            'promoMessage': 'AI practice free in one language · No card',
            'promoBannerClose': 'Close promotional banner',

            // Language/Currency Selector
            'settingsTitle': 'Settings',
            'languageLabel': 'Language:',
            'currencyLabel': 'Currency:',
            
            // Auth Modals
            'loginTitle': 'Log In',
            'signupTitle': 'Create Account',
            'emailLabel': 'Email',
            'passwordLabel': 'Password',
            'nameLabel': 'Name',
            'loginButton': 'Log In',
            'signupButton': 'Sign Up',
            'noAccount': "Don't have an account?",
            'haveAccount': 'Already have an account?',
            
            // Dashboard
            'dashboardTitle': 'Your Learning Dashboard',
            'logoutButton': 'Log Out',
            'totalSessions': 'Total Sessions',
            'currentLevel': 'Current Level',
            'startSession': 'Start a New Session',
            'startChatbot': 'Start Language Tutor',
            'startVoice': 'Live Voice Practice',
            'pickLanguage': 'Pick a Language',
            'selectLanguage': 'Select Language to Practice',
            
            // Footer
            'footerAbout': 'About',
            'footerPrivacy': 'Privacy',
            'footerTerms': 'Terms',
            'footerContact': 'Contact',
            'footerCopyright': '© 2024 HablaYa!. All rights reserved.'
        },
        pt: {
            // Navigation
            'navHome': 'Início',
            'navFeatures': 'Recursos',
            'navPricing': 'Acesso grátis',
            'navAbout': 'Sobre',
            'navLogin': 'Entrar',
            'navSignup': 'Cadastrar',
            
            // Hero Section
            'heroTitle': 'Aprenda idiomas com IA personalizada',
            'heroSubtitle': 'Pratique voz e texto com IA em 16 idiomas.',
            'startFreeTrial': 'Começar grátis',
            'learnMore': 'Saiba Mais',
            
            // Demo Section
            'demoTitle': 'Experimente Nosso Tutor de IA',
            'demoSubtitle': 'Experimente nosso tutor de IA com todos os idiomas suportados',
            'allLanguages': 'Todos os Idiomas',
            'allLanguagesDesc': 'Pratique inglês, espanhol, português, italiano e francês',
            'tryNow': 'Experimentar Agora',
            'progressTracking': 'Acompanhamento de Progresso',
            'progressDesc': 'Acompanhe sua melhoria de Intro - CEFR A0 a Advanced - CEFR C2',
            'seeDemo': 'Ver Demo',
            'speechRecognition': 'Reconhecimento de Voz',
            'speechDesc': 'Pratique pronúncia com feedback em tempo real',
            'tryVoice': 'Experimentar Voz',
            
            // Features Section
            'featuresSubtitle': 'POR QUE HABLAYA',
            'featuresTitle': 'Seu Parceiro de IA para Idiomas',
            'feature1Title': 'Tutor de IA Inteligente',
            'feature1Desc': 'IA adaptativa que aprende seu nível e personaliza conversas',
            'feature2Title': '5 Idiomas',
            'feature2Desc': 'Inglês, espanhol, português, italiano e francês de Intro - CEFR A0 a Advanced - CEFR C2',
            'feature3Title': 'Sempre Disponível',
            'feature3Desc': 'Pratique quando a inspiração surgir, dia ou noite',
            'feature4Title': 'Feedback Instantâneo',
            'feature4Desc': 'Correções em tempo real de pronúncia e gramática',
            
            // Pricing Section
            'pricingSubtitle': 'ACESSO GRÁTIS',
            'pricingTitle': 'Acesso grátis e claro',
            'pricingDescription': 'A prática com IA é grátis em um idioma-alvo. Uma contribuição única de US$1+ libera a troca dessas ferramentas entre os 16 idiomas.',
            'freeTrial': 'Grátis em um idioma-alvo',
            'freeTrialPlan': 'Prática com IA incluída',
            'freeTrialSubtitle': 'Sem cartão • Sem assinatura',
            'priceFeature1': 'Troca das ferramentas de prática com IA entre os 16 idiomas',
            'priceFeature2': 'Intro - CEFR A0 a Advanced - CEFR C2',
            'priceFeature3': 'Reconhecimento de voz',
            'priceFeature4': 'Acompanhamento de progresso',
            'priceFeature5': 'Ferramentas de prática com IA',
            'priceFeature6': 'Análises avançadas',
            'trialNote': 'Sem cartão para o acesso grátis. Contribuição única opcional para trocar de idioma.',
            'bestValue': 'Melhor Valor',
            'fiveYearPlan': 'Plano de 5 Anos',
            'perFiveYears': 'por 5 anos',
            'save34': 'Economize 34%',
            'popularChoice': 'Mais Popular',
            'twoYearPlan': 'Plano de 2 Anos',
            'perTwoYears': 'por 2 anos',
            'save17': 'Economize 17%',
            'annualPlan': 'Plano Anual',
            'perYear': 'por ano',
            'save11': 'Economize 11%',
            'quarterlyPlan': 'Plano Trimestral',
            'perQuarter': 'por trimestre',
            'buyNow': 'Comprar Agora',
            'moneyBack': 'Sem assinaturas ou testes',
            
            // Instructions Section
            'instructionsTitle': 'Como Começar',
            'instructionsSubtitle': 'Siga estes passos simples para começar sua jornada de aprendizado',
            'step1Title': 'Crie sua conta',
            'step1Desc': 'Cadastre-se grátis com email ou Google. Não é necessário cartão para o idioma escolhido.',
            'step2Title': 'Escolha seu idioma',
            'step2Desc': 'Selecione um dos 16 idiomas que melhor atende aos seus objetivos',
            'step3Title': 'Comece a falar',
            'step3Desc': 'Converse com HablaYa AI — voz ou texto, quando quiser.',
            'step4Title': 'Continue progredindo',
            'step4Desc': 'Use as ferramentas de prática com IA no idioma escolhido e continue progredindo.',
            
            // Promotional Banner
            'promoMessage': 'Prática com IA grátis em um idioma · Sem cartão',
            'promoBannerClose': 'Fechar banner promocional',

            // Language/Currency Selector
            'settingsTitle': 'Configurações',
            'languageLabel': 'Idioma:',
            'currencyLabel': 'Moeda:',
            
            // Auth Modals
            'loginTitle': 'Entrar',
            'signupTitle': 'Criar Conta',
            'emailLabel': 'Email',
            'passwordLabel': 'Senha',
            'nameLabel': 'Nome',
            'loginButton': 'Entrar',
            'signupButton': 'Cadastrar',
            'noAccount': 'Não tem uma conta?',
            'haveAccount': 'Já tem uma conta?',
            
            // Dashboard
            'dashboardTitle': 'Seu Painel de Aprendizado',
            'logoutButton': 'Sair',
            'totalSessions': 'Sessões Totais',
            'currentLevel': 'Nível Atual',
            'startSession': 'Iniciar Nova Sessão',
            'startChatbot': 'Iniciar Tutor de Idiomas',
            'startVoice': 'Prática de Voz ao Vivo',
            'pickLanguage': 'Escolher Idioma',
            'selectLanguage': 'Selecionar Idioma para Praticar',
            
            // Footer
            'footerAbout': 'Sobre',
            'footerPrivacy': 'Privacidade',
            'footerTerms': 'Termos',
            'footerContact': 'Contato',
            'footerCopyright': '© 2024 HablaYa!. Todos os direitos reservados.'
        }
    };

    // Prefer the shared JSON dictionaries so all 16 UI languages work on the
    // landing page; keep the legacy inline maps as fallbacks for older keys.
    const lookup = (k) => {
        const landingHit = (typeof getLandingTranslation === 'function') ? getLandingTranslation(lang, k) : undefined;
        if (landingHit !== undefined) return landingHit;
        const localHit = localTranslations[lang] && Object.prototype.hasOwnProperty.call(localTranslations[lang], k)
            ? localTranslations[lang][k]
            : undefined;
        if (localHit !== undefined) return localHit;
        return lang !== 'en' && (typeof getLandingTranslation === 'function') ? getLandingTranslation('en', k) : undefined;
    };
    const promptKey = element.getAttribute('data-llm-prompt-i18n');
    if (promptKey) {
        const promptTranslation = lookup(promptKey);
        if (promptTranslation !== undefined) element.setAttribute('data-llm-prompt', promptTranslation);
    }
    if (key) {
        const translation = lookup(key);
        if (translation !== undefined) {
            // Allow trusted curated HTML in 2026 keys (e.g. <strong>, <em>) — sources are static, not user input.
            if (/<[a-z][\s\S]*>/i.test(translation)) {
                element.innerHTML = translation;
            } else {
                element.textContent = translation;
            }
        }
    }
    if (ariaKey) {
        const ariaTranslation = lookup(ariaKey);
        if (ariaTranslation !== undefined) element.setAttribute('aria-label', ariaTranslation);
    }
    if (altKey) {
        const altTranslation = lookup(altKey);
        if (altTranslation !== undefined) element.setAttribute('alt', altTranslation);
    }
}

// showDashboard / hideDashboard / loadUserData removed — the legacy in-
// landing dashboard markup is gone. The SPA at /app/views/home.js now owns
// every signed-in surface, and the auth observer above auto-bounces to it
// within ~200ms. Stat-grid totals + session-history rendering moved to the
// SPA where they query the same Firestore documents through /api/progress.

// Sync landing auth state through the server so Firestore writes remain
// server-owned and rules can stay locked down.
function syncLandingProfile(user) {
    if (!user || typeof user.getIdToken !== 'function') return;
    callPostSignin(user).then((result) => {
        if (!result.ok) dbgWarn('[post-signin] landing sync failed', result.error?.status || result.error?.message || result.error);
    }).catch((error) => {
        dbgWarn('[post-signin] landing sync threw', error?.message || error);
    });
}

// Map UI language names to ISO codes used by the tutor app.
const APP_LANG_MAP = {
    english: 'en', spanish: 'es', portuguese: 'pt', french: 'fr', italian: 'it', all: 'en',
};

// Start new session — creates a session record then opens the in-app tutor.
function startNewSession(language) {
    dbg('Starting new session for language:', language);

    closeLanguageModal();

    const langCode = APP_LANG_MAP[language] || language || 'en';
    const target = `/app.html#talk?mode=text&lang=${encodeURIComponent(langCode)}`;

    try { localStorage.setItem('habla.pendingSession', JSON.stringify({ langCode, ts: Date.now() })); } catch {}

    if (!auth?.currentUser) {
        // Stash intent and bounce through sign-in. The app will pick this up.
        clearBodyScrollLocks();
        window.location.href = target;
        return;
    }

    clearBodyScrollLocks();
    window.location.href = target;
}

// Show language selection modal
function showLanguageSelection() {
    // Create modal if it doesn't exist
    let modal = document.getElementById('language-selection-modal');
    if (!modal) {
        modal = document.createElement('div');
        modal.id = 'language-selection-modal';
        modal.className = 'modal';
        modal.innerHTML = `
            <div class="modal-content">
                <div class="modal-header">
                    <h3 data-i18n="selectLanguage">Select Language to Practice</h3>
                    <button class="close-modal" type="button" data-language-modal-close>&times;</button>
                </div>
                <div class="modal-body">
                    <div class="language-grid">
                        <button class="language-option" type="button" data-language-option="english">
                            <span class="flag" aria-hidden="true">${languageBadgeSvg('en')}</span>
                            <span class="lang-name">English</span>
                        </button>
                        <button class="language-option" type="button" data-language-option="spanish">
                            <span class="flag" aria-hidden="true">${languageBadgeSvg('es')}</span>
                            <span class="lang-name">Español</span>
                        </button>
                        <button class="language-option" type="button" data-language-option="portuguese">
                            <span class="flag" aria-hidden="true">${languageBadgeSvg('pt')}</span>
                            <span class="lang-name">Português</span>
                        </button>
                        <button class="language-option" type="button" data-language-option="french">
                            <span class="flag" aria-hidden="true">${languageBadgeSvg('fr')}</span>
                            <span class="lang-name">Français</span>
                        </button>
                        <button class="language-option" type="button" data-language-option="italian">
                            <span class="flag" aria-hidden="true">${languageBadgeSvg('it')}</span>
                            <span class="lang-name">Italiano</span>
                        </button>
                        <button class="language-option all-languages" type="button" data-language-option="all">
                            <span class="flag" aria-hidden="true">${languageBadgeSvg('all')}</span>
                            <span class="lang-name">All Languages</span>
                        </button>
                    </div>
                </div>
            </div>
        `;
        document.body.appendChild(modal);
        modal.addEventListener('click', (event) => {
            if (event.target.closest('[data-language-modal-close]')) {
                closeLanguageModal();
                return;
            }
            const option = event.target.closest('[data-language-option]');
            if (option) startNewSession(option.dataset.languageOption || 'all');
        });
        
        // Apply translations to the modal
        const currentLang = document.documentElement.getAttribute('data-lang') || 'es';
        modal.querySelectorAll('[data-i18n]').forEach(element => {
            translateElement(element, currentLang);
        });
    }
    
    modal.style.display = 'flex';
}

// Close language selection modal
function closeLanguageModal() {
    const modal = document.getElementById('language-selection-modal');
    if (modal) {
        modal.style.display = 'none';
    }
}

// Referral invite capture (WS8, 2026-11-16): persist an opaque ?ref=CODE for
// 30 days so the claim can happen after the signup journey. The code is
// validated server-side (/api/referral); this only remembers it. GPC/DNT
// visitors are skipped, matching the acquisition-context privacy stance.
(function captureReferralInvite() {
    try {
        if (navigator.globalPrivacyControl === true || navigator.doNotTrack === '1') return;
        var code = String(new URLSearchParams(location.search).get('ref') || '').trim().toLowerCase();
        if (!/^[a-z0-9]{6,16}$/.test(code)) return;
        localStorage.setItem('habla.referral.v1', JSON.stringify({ code: code, expires_at: Date.now() + 2592000000 }));
    } catch (err) { dbgWarn('referral capture failed', err); }
})();
