import { beforeEach, describe, expect, it, vi } from 'vitest';
import { invoke } from './helpers/http.js';

const mocks = vi.hoisted(() => {
  const rows = new Map();
  const failedDeletes = new Set();
  let newsletterLatched = false;
  const beginNewsletterAccountDeletion = vi.fn();
  const deleteNewsletterResendContact = vi.fn();
  const deleteVoiceClone = vi.fn();
  const listExternalRefs = vi.fn();
  const consume = vi.fn();

  const snapshot = (path) => ({
    exists: rows.has(path),
    data: () => rows.get(path),
    id: path.split('/').at(-1),
  });
  const doc = (path) => ({
    path,
    id: path.split('/').at(-1),
    get: async () => snapshot(path),
    set: async (value, options = {}) => {
      rows.set(path, options.merge ? { ...(rows.get(path) || {}), ...value } : { ...value });
    },
    delete: async () => { if (failedDeletes.has(path)) throw new Error('delete temporarily unavailable'); return rows.delete(path); },
  });
  const database = {
    doc,
    recursiveDelete: vi.fn(),
  };

  return {
    rows,
    failedDeletes,
    database,
    beginNewsletterAccountDeletion,
    deleteNewsletterResendContact,
    deleteVoiceClone,
    listExternalRefs,
    consume,
    get newsletterLatched() { return newsletterLatched; },
    set newsletterLatched(value) { newsletterLatched = value; },
  };
});

vi.mock('../lib/auth-node.js', () => ({
  requireUser: vi.fn(async () => ({
    uid: 'user-1', claims: { auth_time: Math.floor(Date.now() / 1000) },
  })),
  corsHeaders: () => ({}),
  jsonResponse: (res, status, body, headers = {}) => {
    res.statusCode = status;
    for (const [key, value] of Object.entries(headers)) res.setHeader(key, value);
    res.setHeader('Content-Type', 'application/json');
    return res.end(JSON.stringify(body));
  },
  handleError: (res, error) => {
    res.statusCode = Number(error?.status || 500);
    return res.end(JSON.stringify({ error: error?.message || 'internal_error' }));
  },
}));

vi.mock('../lib/http.js', () => ({
  SMALL_MAX_BODY_BYTES: 16_384,
  readBody: vi.fn(async () => ({ confirm: 'DELETE' })),
}));

vi.mock('../lib/firebase-admin.js', () => ({
  db: () => mocks.database,
  adminAuth: () => ({ deleteUser: vi.fn() }),
  getAdminApp: () => ({}),
}));

vi.mock('../lib/ratelimit.js', () => ({
  consume: mocks.consume,
  RateLimitError: class RateLimitError extends Error {},
}));

vi.mock('../lib/elevenlabs.js', () => ({
  deleteVoiceClone: mocks.deleteVoiceClone,
}));

vi.mock('../lib/newsletter.js', () => ({
  beginNewsletterAccountDeletion: mocks.beginNewsletterAccountDeletion,
  deleteNewsletterResendContact: mocks.deleteNewsletterResendContact,
}));

vi.mock('../lib/external-refs.js', () => ({
  listExternalRefs: mocks.listExternalRefs,
  privacyDeletionJobId: (uid) => `hash-${uid}`,
  privacyDeletionJobDoc: (uid) => mocks.database.doc(`privacyDeletionJobs/hash-${uid}`),
}));

vi.mock('../lib/user-data-inventory.js', () => ({
  inventoryContract: () => ({ version: 1 }),
}));

vi.mock('../lib/logger.js', () => ({ logError: vi.fn(), logWarn: vi.fn() }));

vi.mock('firebase-admin/storage', () => ({
  getStorage: () => ({ bucket: () => ({ file: () => ({ delete: vi.fn() }) }) }),
}));

const handler = (await import('../api/delete-account.js')).default;

describe('account deletion email safety', () => {
  beforeEach(() => {
    mocks.rows.clear();
    mocks.failedDeletes.clear();
    mocks.database.recursiveDelete.mockReset().mockImplementation(async ref => {
      for (const path of [...mocks.rows.keys()]) if (path === ref.path || path.startsWith(`${ref.path}/`)) mocks.rows.delete(path);
    });
    mocks.newsletterLatched = false;
    mocks.beginNewsletterAccountDeletion.mockReset().mockImplementation(async (uid, { jobPatch }) => {
      mocks.newsletterLatched = true;
      mocks.rows.set(`privacyDeletionJobs/hash-${uid}`, { ...jobPatch });
      mocks.rows.set('newsletterReconcileState/providerCensus', {
        complete: false, zeroFailures: false, restartRequired: true,
      });
    });
    mocks.deleteVoiceClone.mockReset().mockImplementation(async () => {
      expect(mocks.newsletterLatched).toBe(true);
      throw new Error('voice provider unavailable');
    });
    mocks.deleteNewsletterResendContact.mockReset();
    mocks.listExternalRefs.mockReset().mockResolvedValue([]);
    mocks.consume.mockReset().mockResolvedValue({});
    mocks.rows.set('users/user-1/private/privateVoiceClone', {
      providerVoiceId: 'voice-1', status: 'ready',
    });
  });

  it('durably revokes newsletter authority before voice cleanup can fail', async () => {
    const out = await invoke(handler, { method: 'POST', body: JSON.stringify({ confirm: 'DELETE' }) });

    expect(out.statusCode).toBe(502);
    expect(out.json).toMatchObject({
      error: 'voice_clone_delete_failed', retryable: true, deletionPending: true,
    });
    expect(mocks.beginNewsletterAccountDeletion).toHaveBeenCalledTimes(1);
    expect(mocks.deleteVoiceClone).toHaveBeenCalledWith({ voiceId: 'voice-1' });
    expect(mocks.rows.get('newsletterReconcileState/providerCensus')).toMatchObject({
      complete: false, zeroFailures: false, restartRequired: true,
    });
    expect(mocks.rows.get('privacyDeletionJobs/hash-user-1')).toMatchObject({
      stage: 'provider_cleanup_failed', lastError: 'voice_clone_delete_failed', retryable: true,
    });
    expect(mocks.deleteNewsletterResendContact).not.toHaveBeenCalled();
  });

  it('removes pending qualification evidence before the receipts and user tree, including a stale drained reference', async () => {
    mocks.rows.delete('users/user-1/private/privateVoiceClone');
    const queuePath = 'pending_qualified_practice/pending-1';
    mocks.rows.set(queuePath, { uid: 'user-1', evidence: { kind: 'chat_exchange' } });
    mocks.rows.set('users/user-1/qualifiedPractice/receipt-1', { type: 'qualified_practice_v1' });
    mocks.rows.set('users/user-1/events/first_qualified_practice_v1', { type: 'first_qualified_practice_v1' });
    mocks.rows.set('users/user-2/qualifiedPractice/receipt-2', { type: 'qualified_practice_v1' });
    mocks.listExternalRefs.mockResolvedValue([
      { path: queuePath, kind: 'pending_qualified_practice' },
      { path: 'pending_qualified_practice/already-drained', kind: 'pending_qualified_practice' },
    ]);
    const recursive = mocks.database.recursiveDelete.getMockImplementation();
    mocks.database.recursiveDelete.mockImplementation(async ref => {
      expect(mocks.rows.has(queuePath)).toBe(false);
      return recursive(ref);
    });
    const out = await invoke(handler, { method: 'POST', body: JSON.stringify({ confirm: 'DELETE' }) });
    expect(out.statusCode).toBe(200);
    expect(out.json.deleted).toBe(true);
    expect([...mocks.rows.keys()].some(path => path.startsWith('users/user-1/'))).toBe(false);
    expect(mocks.rows.has(queuePath)).toBe(false);
    expect(mocks.rows.has('users/user-2/qualifiedPractice/receipt-2')).toBe(true);
  });

  it('retains the user tree and retries when deleting its pending qualification fails', async () => {
    mocks.rows.delete('users/user-1/private/privateVoiceClone');
    const path = 'pending_qualified_practice/pending-1';
    mocks.rows.set(path, { uid: 'user-1' });
    mocks.rows.set('users/user-1/qualifiedPractice/receipt-1', { type: 'qualified_practice_v1' });
    mocks.failedDeletes.add(path);
    mocks.listExternalRefs.mockResolvedValue([{ path, kind: 'pending_qualified_practice' }]);
    const failure = await invoke(handler, { method: 'POST', body: JSON.stringify({ confirm: 'DELETE' }) });
    expect(failure.statusCode).toBe(500);
    expect(failure.json).toMatchObject({ error: 'external_data_delete_failed', deletionPending: true, retryable: true });
    expect(mocks.database.recursiveDelete).not.toHaveBeenCalled();
    expect(mocks.rows.has(path)).toBe(true);
    mocks.failedDeletes.clear();
    const retry = await invoke(handler, { method: 'POST', body: JSON.stringify({ confirm: 'DELETE' }) });
    expect(retry.statusCode).toBe(200);
    expect(mocks.rows.has(path)).toBe(false);
    expect(mocks.rows.has('users/user-1/qualifiedPractice/receipt-1')).toBe(false);
  });
});
