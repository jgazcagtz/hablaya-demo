import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ api: vi.fn(), profile: vi.fn(), toast: vi.fn(), uid: 'learner-a' }));
vi.mock('../app/api.js', () => ({ api: mocks.api }));
vi.mock('../app/auth.js', () => ({ currentUser: () => mocks.uid ? { uid: mocks.uid } : null }));
vi.mock('../app/lib/profilePrefs.js', () => ({ loadLearnerProfile: mocks.profile }));
vi.mock('../app/components/modal.js', () => ({ openModal: vi.fn() }));
vi.mock('../app/components/toast.js', () => ({ showToast: mocks.toast }));
vi.mock('../app/lib/analytics.js', () => ({ trackEvent: vi.fn() }));
vi.mock('/i18n/index.js', () => ({ t: () => undefined }));
import { handleStripeDonationReturn, refreshSupporterStatus, claimSupporterDonation, setSupporterStatus, getSupporterStatus } from '../app/lib/supporter.js';

describe('Stripe donation return recovery', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.useFakeTimers();
    mocks.uid = 'learner-a';
    mocks.profile.mockResolvedValue({ supporter: { active: true } });
    vi.stubGlobal('window', {});
    vi.stubGlobal('history', { replaceState: vi.fn() });
    vi.stubGlobal('location', { pathname: '/app.html', search: '?stripeDonation=complete&session_id=cs_test_paid', hash: '#you' });
  });
  afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

  it('verifies the session on the server before reporting an unlock', async () => {
    mocks.api.mockResolvedValueOnce({ supporter: { active: true }, fulfilled: true });
    expect(await handleStripeDonationReturn()).toBe(true);
    expect(mocks.api).toHaveBeenCalledWith('/api/stripe/checkout-session?session_id=cs_test_paid', expect.objectContaining({ method: 'GET' }));
    expect(history.replaceState).toHaveBeenCalledWith(null, '', '/app.html#you');
    expect(mocks.toast).toHaveBeenCalledWith(expect.stringContaining('Thank you'), 'success', expect.any(Object));
  });

  it('retains pending session information and never reports an unpaid session as unlocked', async () => {
    mocks.api.mockResolvedValue({ supporter: { active: false }, fulfilled: false });
    const pending = handleStripeDonationReturn();
    await vi.runAllTimersAsync();
    await pending;
    expect(mocks.api).toHaveBeenCalledTimes(3);
    expect(history.replaceState).not.toHaveBeenCalled();
    expect(mocks.toast).toHaveBeenCalledWith(expect.stringContaining('confirming'), 'info', expect.any(Object));
  });

  it('keeps recovery available after a failed verification request', async () => {
    mocks.api.mockRejectedValueOnce({ status: 503 });
    await handleStripeDonationReturn();
    expect(history.replaceState).not.toHaveBeenCalled();
    expect(mocks.toast).toHaveBeenCalledWith(expect.any(String), 'error');
  });

  it.each([
    { paymentStatus: 'refunded', status: 'complete' },
    { paymentStatus: 'unpaid', status: 'expired' },
  ])('stops retrying terminal checkout states: %j', async (state) => {
    mocks.api.mockResolvedValueOnce({ ...state, supporter: { active: false } });
    await handleStripeDonationReturn();
    expect(mocks.api).toHaveBeenCalledTimes(1);
    expect(history.replaceState).toHaveBeenCalledWith(null, '', '/app.html#you');
    expect(mocks.toast).not.toHaveBeenCalledWith(expect.stringContaining('confirming'), expect.anything(), expect.anything());
  });

  it('does not grant another account the result of an in-flight verification', async () => {
    let finish;
    mocks.api.mockImplementationOnce(() => new Promise((resolve) => { finish = resolve; }));
    const pending = handleStripeDonationReturn();
    mocks.uid = 'learner-b';
    finish({ supporter: { active: true } });
    expect(await pending).toBe(false);
    expect(history.replaceState).not.toHaveBeenCalled();
    expect(mocks.toast).not.toHaveBeenCalled();
  });

  it('bypasses stale profile cache when refreshing a donation', async () => {
    mocks.profile.mockResolvedValueOnce({ supporter: { active: true } });
    expect(await refreshSupporterStatus()).toEqual({ active: true });
    expect(mocks.profile).toHaveBeenCalledWith({ timeoutMs: 5000, force: true });
  });

  it('does not apply an old account claim after switching accounts', async () => {
    let finish;
    mocks.api.mockImplementationOnce(() => new Promise((resolve) => { finish = resolve; }));
    setSupporterStatus({ active: false });
    const pending = claimSupporterDonation();
    mocks.uid = 'learner-b';
    finish({ supporter: { active: true }, claimStatus: 'matched' });
    expect((await pending).claimStatus).toBe('account_changed');
    expect(getSupporterStatus()).toEqual({ active: false });
    expect(mocks.toast).not.toHaveBeenCalled();
  });

  it('does not overwrite the new account while an old profile refresh resolves', async () => {
    let finish;
    mocks.profile.mockImplementationOnce(() => new Promise((resolve) => { finish = resolve; }));
    const pending = refreshSupporterStatus();
    mocks.uid = 'learner-b';
    setSupporterStatus({ active: true });
    finish(null);
    await pending;
    expect(getSupporterStatus()).toEqual({ active: true });
  });
});
