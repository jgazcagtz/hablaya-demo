import { afterEach, describe, expect, it, vi } from 'vitest';

const signOutMocks = vi.hoisted(() => ({
  currentUser: vi.fn(),
  signOut: vi.fn(),
  openModal: vi.fn(),
}));

vi.mock('../app/auth.js', () => ({
  currentUser: signOutMocks.currentUser,
  signOut: signOutMocks.signOut,
}));
vi.mock('../app/components/modal.js', () => ({ openModal: signOutMocks.openModal }));
vi.mock('../app/components/toast.js', () => ({ showToast: vi.fn() }));
vi.mock('/i18n/index.js', () => ({ t: () => undefined }));

import {
  clearUserScopedStorage,
  learningReminderPromptStorageKey,
  legacyLearningReminderPromptStorageKey,
} from '../app/lib/sessionCleanup.js';

const { signOutFlow } = await import('../app/lib/signOutFlow.js');

function memoryStorage(entries = {}) {
  const values = new Map(Object.entries(entries));
  return {
    get length() { return values.size; },
    key: vi.fn((index) => [...values.keys()][index] ?? null),
    getItem: vi.fn((key) => values.get(key) ?? null),
    setItem: vi.fn((key, value) => { values.set(key, String(value)); }),
    removeItem: vi.fn((key) => { values.delete(key); }),
  };
}

describe('user-scoped reminder storage cleanup', () => {
  afterEach(() => {
    delete globalThis.localStorage;
    delete globalThis.sessionStorage;
    delete globalThis.window;
    signOutMocks.currentUser.mockReset();
    signOutMocks.signOut.mockReset();
    signOutMocks.openModal.mockReset();
  });

  it('removes only the signing-out account reminder keys, including its legacy reversible key', () => {
    const currentUid = 'current-user@example.test';
    const otherUid = 'other-user@example.test';
    const currentKey = learningReminderPromptStorageKey(currentUid);
    const currentLegacyKey = legacyLearningReminderPromptStorageKey(currentUid);
    const otherKey = learningReminderPromptStorageKey(otherUid);
    const otherLegacyKey = legacyLearningReminderPromptStorageKey(otherUid);
    const unrelatedKey = 'third-party.preference';
    globalThis.localStorage = memoryStorage({
      [currentKey]: '{"lastShownAt":1}',
      [currentLegacyKey]: '{"lastShownAt":1}',
      [otherLegacyKey]: '{"lastShownAt":2}',
      [unrelatedKey]: 'keep',
    });

    expect(clearUserScopedStorage({ uid: currentUid })).toBe(3);
    expect(localStorage.getItem(currentKey)).toBeNull();
    expect(localStorage.getItem(currentLegacyKey)).toBeNull();
    expect(localStorage.getItem(otherKey)).toBe('{"lastShownAt":2}');
    expect(localStorage.getItem(otherLegacyKey)).toBeNull();
    expect(localStorage.getItem(unrelatedKey)).toBe('keep');
  });

  it('removes a reversible reminder key even when its opaque migration write fails', () => {
    const otherUid = 'quota-limited-other@example.test';
    const otherKey = learningReminderPromptStorageKey(otherUid);
    const otherLegacyKey = legacyLearningReminderPromptStorageKey(otherUid);
    globalThis.localStorage = memoryStorage({
      [otherLegacyKey]: '{"lastShownAt":2}',
      'third-party.preference': 'keep',
    });
    localStorage.setItem.mockImplementation(() => { throw new Error('quota'); });

    expect(clearUserScopedStorage({ uid: 'current@example.test' })).toBe(1);
    expect(localStorage.getItem(otherLegacyKey)).toBeNull();
    expect(localStorage.getItem(otherKey)).toBeNull();
    expect(localStorage.getItem('third-party.preference')).toBe('keep');
  });

  it('passes the authenticated UID through the real sign-out flow before Firebase clears it', async () => {
    const currentUid = 'current-user@example.test';
    const otherUid = 'other-user@example.test';
    const currentKey = learningReminderPromptStorageKey(currentUid);
    const otherKey = learningReminderPromptStorageKey(otherUid);
    globalThis.localStorage = memoryStorage({
      [currentKey]: '{"lastShownAt":1}',
      [otherKey]: '{"lastShownAt":2}',
      'third-party.preference': 'keep',
    });
    globalThis.sessionStorage = memoryStorage();
    globalThis.window = { location: { href: '' }, confirm: vi.fn(() => true) };
    signOutMocks.currentUser.mockReturnValue({ uid: currentUid });
    signOutMocks.signOut.mockResolvedValue(undefined);
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});

    await signOutFlow();
    warn.mockRestore();

    expect(signOutMocks.currentUser).toHaveBeenCalled();
    expect(signOutMocks.signOut).toHaveBeenCalledOnce();
    expect(localStorage.getItem(currentKey)).toBeNull();
    expect(localStorage.getItem(otherKey)).toBe('{"lastShownAt":2}');
    expect(localStorage.getItem('third-party.preference')).toBe('keep');
    expect(window.location.href).toBe('/index.html');
  });

  it('keeps the active account cooldown when Firebase sign-out fails', async () => {
    const currentUid = 'still-signed-in@example.test';
    const currentKey = learningReminderPromptStorageKey(currentUid);
    globalThis.localStorage = memoryStorage({
      [currentKey]: '{"lastShownAt":1,"nextEligibleAt":2}',
    });
    globalThis.sessionStorage = memoryStorage();
    globalThis.window = { location: { href: '' }, confirm: vi.fn(() => true) };
    signOutMocks.currentUser.mockReturnValue({ uid: currentUid });
    signOutMocks.signOut.mockRejectedValue(new Error('offline'));
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});

    await signOutFlow();
    warn.mockRestore();
    error.mockRestore();

    expect(localStorage.getItem(currentKey)).toBe('{"lastShownAt":1,"nextEligibleAt":2}');
    expect(sessionStorage.getItem('habla.justSignedOut')).toBeNull();
    expect(window.location.href).toBe('');
  });
});
