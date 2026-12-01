import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  api: vi.fn(),
  openModal: vi.fn(),
  showToast: vi.fn(),
  signOutFlow: vi.fn(),
  openSupportPage: vi.fn(),
}));

vi.mock('/i18n/index.js', () => ({
  getLang: () => 'en',
  setLang: vi.fn(),
  t: () => undefined,
}));
vi.mock('/lib/languageGoals.js', () => ({
  getGoalsFor: () => ({
    universal: [{ id: 'travel', icon: 'plane' }],
    exams: [],
    cultural: [],
    regional: [],
    dialectChoice: null,
  }),
  isLanguageSpecificGoal: () => true,
  GOALS_VERSION: 2,
  MAX_GOALS: 4,
}));
vi.mock('/lib/languages.js', () => ({
  LANGUAGES: [{ code: 'en', name: 'English', english: 'English' }],
}));
vi.mock('/lib/levels.js', () => ({
  DEFAULT_LEVEL: 'A1',
  HABLAYA_LEVELS: ['A1', 'A2'],
  friendlyCefrLevelLabel: (value) => value,
}));
vi.mock('../app/auth.js', () => ({
  linkedProviders: () => [],
  linkGoogle: vi.fn(),
  getIdTokenForceRefresh: vi.fn(),
  currentUser: () => null,
  getIdToken: vi.fn(),
}));
vi.mock('../app/api.js', () => ({ api: mocks.api }));
vi.mock('../app/components/langPicker.js', () => ({ LANG_LIST: [] }));
vi.mock('../app/components/modal.js', () => ({ openModal: mocks.openModal }));
vi.mock('../app/components/toast.js', () => ({ showToast: mocks.showToast }));
vi.mock('../app/components/svgIcon.js', () => ({
  googleIcon: () => '',
  languageIcon: () => '',
  personaIcon: () => '',
}));
vi.mock('../app/lib/authErrors.js', () => ({
  firebaseErrorMessage: () => 'error',
  isUserCancellation: () => false,
}));
vi.mock('../app/lib/postSignin.js', () => ({ postSignin: vi.fn() }));
vi.mock('../app/lib/clickGuard.js', async () => {
  const actual = await vi.importActual('../app/lib/clickGuard.js');
  return actual;
});
vi.mock('../app/views/placement.js', () => ({ mountPlacement: vi.fn(), unmountPlacement: vi.fn() }));
vi.mock('../app/lib/signOutFlow.js', () => ({ signOutFlow: mocks.signOutFlow }));
vi.mock('../app/lib/personas.js', () => ({
  PERSONAS: [],
  getStoredPersona: () => null,
  setStoredPersona: vi.fn(),
}));
vi.mock('../app/lib/uiState.js', () => ({
  uiState: {
    getMotionPreference: () => 'system',
    getCelebrationsOn: () => true,
    getHapticsOn: () => true,
    getSoundEffectsOn: () => true,
  },
}));
vi.mock('../app/lib/direction.js', () => ({ isRtl: () => false, rovingIndexForKey: () => 0 }));
vi.mock('../app/lib/motion.js', () => ({ themeCrossfade: vi.fn() }));
vi.mock('../app/lib/supporter.js', () => ({
  claimSupporterDonation: vi.fn(),
  openSupportPage: mocks.openSupportPage,
  setSupporterStatus: vi.fn(),
  supportDonateLinkHTML: () => '<a href="/support">Support</a>',
}));

class FakeBody {
  constructor() {
    this._html = '';
    this.listeners = new Map();
    this.status = { textContent: '', hidden: true };
    this.input = {
      value: '',
      focus: vi.fn(),
      setAttribute: vi.fn(),
      removeAttribute: vi.fn(),
    };
    this.goal = { focus: vi.fn() };
  }

  set innerHTML(value) { this._html = value; }
  get innerHTML() { return this._html; }
  set className(value) { this._className = value; }
  get className() { return this._className || ''; }

  querySelector(selector) {
    if (selector === '[data-slot="settings-modal-error"]') return this.status;
    if (selector === '[data-slot="delete-confirm"]') return this.input;
    if (selector === '[data-goal]') return this.goal;
    return null;
  }

  querySelectorAll() { return []; }
  addEventListener(type, handler) { this.listeners.set(type, handler); }
}

globalThis.document = {
  createElement: () => new FakeBody(),
  querySelector: () => null,
};

const { __settingsTest } = await import('../app/views/settings.js');
const { guard } = await import('../app/lib/clickGuard.js');

function latestModal() {
  return mocks.openModal.mock.results.at(-1).value;
}

function latestPrimaryAction() {
  const config = mocks.openModal.mock.calls.at(-1)[0];
  return config.actions.at(-1);
}

describe('Settings modal retry contracts', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.clearAllMocks();
    mocks.openModal.mockImplementation(() => ({ close: vi.fn(), addEventListener: vi.fn() }));
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('offers donation on a blocked preference save and preserves the selected language', async () => {
    const offer = { hidden: true };
    const values = {
      '.settings-shell': { dataset: { hydrationState: 'ready' } },
      '[data-slot="prefs-native"]': { value: 'es' },
      '[data-slot="prefs-target"]': { value: 'fr' },
      '[data-slot="prefs-level"]': { value: 'A1' },
      '[data-slot="prefs-hours"]': { value: '5' },
      '[data-slot="language-unlock-offer"]': offer,
    };
    mocks.api.mockRejectedValueOnce({ status: 403, body: { error: 'language_unlock_required' } });
    await __settingsTest.savePrefs({ querySelector: (selector) => values[selector] });
    expect(mocks.api).toHaveBeenCalledWith('/api/me', expect.objectContaining({ method: 'PATCH', body: expect.objectContaining({ targetLanguage: 'fr' }) }));
    expect(offer.hidden).toBe(false);
    expect(mocks.openSupportPage).toHaveBeenCalledWith('settings_language_locked');
    expect(mocks.showToast).toHaveBeenCalledWith(expect.stringContaining('Donate'), 'info');
    expect(values['[data-slot="prefs-target"]'].value).toBe('fr');
  });

  it('keeps Delete Account open for invalid confirmation and every recoverable API failure', async () => {
    __settingsTest.openDeleteAccountModal();
    const invalidAction = latestPrimaryAction();
    const invalidDialog = latestModal();
    const invalidBody = mocks.openModal.mock.calls.at(-1)[0].body;

    expect(invalidAction.close).toBe(false);
    expect(invalidAction.lockDismissalWhilePending).toBe(true);
    expect(invalidBody.innerHTML).toContain('role="alert"');
    await invalidAction.onClick();
    expect(mocks.api).not.toHaveBeenCalled();
    expect(invalidDialog.close).not.toHaveBeenCalled();
    expect(invalidBody.status.hidden).toBe(false);
    expect(invalidBody.input.focus).toHaveBeenCalled();

    const failures = [
      { status: 401, body: { error: 'reauth_required' } },
      { status: 429, body: {} },
      { status: 500, body: { deletionPending: true } },
      new Error('network'),
    ];

    for (const failure of failures) {
      mocks.api.mockRejectedValueOnce(failure);
      __settingsTest.openDeleteAccountModal();
      const action = latestPrimaryAction();
      const dialog = latestModal();
      const body = mocks.openModal.mock.calls.at(-1)[0].body;
      body.input.value = 'DELETE';
      await action.onClick();
      expect(dialog.close).not.toHaveBeenCalled();
      expect(body.status.hidden).toBe(false);
      expect(body.status.textContent.length).toBeGreaterThan(0);
    }
  });

  it('closes Delete Account only after a successful request', async () => {
    mocks.api.mockResolvedValueOnce({ ok: true });
    __settingsTest.openDeleteAccountModal();
    const action = latestPrimaryAction();
    const dialog = latestModal();
    const body = mocks.openModal.mock.calls.at(-1)[0].body;
    body.input.value = 'DELETE';
    await action.onClick();
    expect(dialog.close).toHaveBeenCalledTimes(1);
  });

  it('keeps plan regeneration open on failure and closes it on success', async () => {
    mocks.api.mockRejectedValueOnce(new Error('offline'));
    __settingsTest.offerPlanRegen({ targetLanguage: 'en' });
    let action = latestPrimaryAction();
    let dialog = latestModal();
    let body = mocks.openModal.mock.calls.at(-1)[0].body;
    expect(action.close).toBe(false);
    expect(action.lockDismissalWhilePending).toBe(true);
    await action.onClick();
    expect(dialog.close).not.toHaveBeenCalled();
    expect(body.status.hidden).toBe(false);

    mocks.api.mockResolvedValueOnce({ ok: true });
    __settingsTest.offerPlanRegen({ targetLanguage: 'en' });
    action = latestPrimaryAction();
    dialog = latestModal();
    await action.onClick();
    expect(dialog.close).toHaveBeenCalledTimes(1);
  });

  it('preserves goal drafts for validation and PATCH failures, then closes after success', async () => {
    __settingsTest.openGoalsRefreshModal({ goals: [], activeTargetLanguage: 'en', cefrLevel: 'A2' });
    let action = latestPrimaryAction();
    let dialog = latestModal();
    let body = mocks.openModal.mock.calls.at(-1)[0].body;
    expect(action.close).toBe(false);
    expect(action.lockDismissalWhilePending).toBe(true);
    await action.onClick();
    expect(mocks.api).not.toHaveBeenCalled();
    expect(dialog.close).not.toHaveBeenCalled();
    expect(body.goal.focus).toHaveBeenCalled();

    mocks.api.mockRejectedValueOnce(new Error('offline'));
    __settingsTest.openGoalsRefreshModal({ goals: ['travel'], activeTargetLanguage: 'en', cefrLevel: 'A2' });
    action = latestPrimaryAction();
    dialog = latestModal();
    body = mocks.openModal.mock.calls.at(-1)[0].body;
    await action.onClick();
    expect(dialog.close).not.toHaveBeenCalled();
    expect(body.status.hidden).toBe(false);

    mocks.api.mockResolvedValueOnce({ ok: true });
    __settingsTest.openGoalsRefreshModal({ goals: ['travel'], activeTargetLanguage: 'en', cefrLevel: 'A2' });
    action = latestPrimaryAction();
    dialog = latestModal();
    await action.onClick();
    expect(dialog.close).toHaveBeenCalledTimes(1);
  });

  it('prevents a second guarded submit while the first request is pending', async () => {
    let release;
    const pending = new Promise((resolve) => { release = resolve; });
    const handler = vi.fn(() => pending);
    const guarded = guard(handler);
    const button = {
      disabled: false,
      setAttribute: vi.fn(),
      removeAttribute: vi.fn(),
    };
    const event = { currentTarget: button };

    const first = guarded(event);
    const second = guarded(event);
    expect(handler).toHaveBeenCalledTimes(1);
    expect(button.disabled).toBe(true);
    release();
    await Promise.all([first, second]);
    expect(button.disabled).toBe(false);
  });
});
