import { beforeEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { isAllowedAnalyticsEvent } from '../lib/analytics-events.js';

const state = vi.hoisted(() => ({ rows: new Map(), failTransactions: 0, tail: Promise.resolve(), clock: 1788609600000 }));
const stamp = { serverTimestamp: true };
function ref(path) { return { path, id: path.split('/').pop(), get: async () => snap(path), delete: async () => state.rows.delete(path) }; }
function snap(path) {
  const row = state.rows.get(path);
  return { ...ref(path), ref: ref(path), exists: Boolean(row), createTime: row?.createTime, data: () => row?.data };
}
function resolve(value, now) {
  if (value?.serverTimestamp === true) return new Date(now);
  if (value instanceof Date) return value;
  if (Array.isArray(value)) return value.map((item) => resolve(item, now));
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, resolve(item, now)]));
  return value;
}
function writer(operations) {
  return {
    set: (document, data, options = {}) => operations.push({ document, data, options }),
    delete: (document) => operations.push({ document, remove: true }),
  };
}
function apply(operations) {
  const now = ++state.clock;
  for (const operation of operations) {
    const { document, data, options, remove } = operation;
    if (remove) { state.rows.delete(document.path); continue; }
    const prior = state.rows.get(document.path);
    state.rows.set(document.path, {
      createTime: prior?.createTime || new Date(now),
      data: options.merge ? { ...prior?.data, ...resolve(data, now) } : resolve(data, now),
    });
  }
}
const database = {
  doc: ref,
  collection: (path) => ({ limit: (limit) => ({ get: async () => ({ docs: [...state.rows.keys()].filter((key) => key.startsWith(`${path}/`)).slice(0, limit).map(snap) }) }) }),
  batch: () => {
    const operations = [];
    return { ...writer(operations), commit: async () => apply(operations) };
  },
  runTransaction: (callback) => {
    const task = state.tail.then(async () => {
      const operations = [];
      const result = await callback({ ...writer(operations), get: async (document) => snap(document.path) });
      if (state.failTransactions > 0) { state.failTransactions--; throw new Error('transaction_commit_failed'); }
      apply(operations);
      return result;
    });
    state.tail = task.catch(() => {});
    return task;
  },
};
vi.mock('../lib/firebase-admin.js', () => ({ db: () => database }));
vi.mock('firebase-admin/firestore', () => ({ FieldValue: { serverTimestamp: () => ({ serverTimestamp: true }) } }));
vi.mock('../lib/logger.js', () => ({ logWarn: vi.fn() }));
const {
  appendQualifiedPracticeOutbox,
  recordQualifiedPractice,
  tryRecordQualifiedPractice,
  reconcileQualifiedPractice,
} = await import('../lib/qualified-practice.js');

const BASE = Date.parse('2026-09-05T10:00:00Z');
function put(path, data, at = BASE) { state.rows.set(path, { data, createTime: new Date(at) }); }
function chat({ uid = 'u1', language = 'en', conversationId = 'c1', turnId = 't1', at = BASE } = {}) {
  const path = `users/${uid}/languageTracks/${language}/conversations/${conversationId}`;
  put(`${path}/turns/${turnId}`, { status: 'complete', qualificationPolicyVersion: 1 }, at - 100);
  put(`${path}/messages/${turnId}:user`, {
    role: 'user', content: 'I have a question.', turnId, source: 'chat', turnStatus: 'complete', qualificationPolicyVersion: 1,
    ts: new Date(at + 9999), // Mutable timestamp is deliberately not the clock.
  }, at);
  put(`${path}/messages/${turnId}:assistant`, {
    role: 'assistant', content: 'What would you like to ask?', turnId, source: 'chat', completionStatus: 'complete', qualificationPolicyVersion: 1,
  }, at + 5);
  return { input: { uid, language, evidence: { kind: 'chat_exchange', conversationId, turnId } }, path };
}
function voice({ uid = 'u1', language = 'fr', id = 'v1', at = BASE } = {}) {
  const path = `users/${uid}/languageTracks/${language}/voiceSessions/${id}`;
  put(path, { voiceSessionId: id, status: 'ending', qualified: true, qualificationPolicyVersion: 1, turnIds: ['t1'], endedAt: new Date(at) });
  put(`${path}/turns/t1`, { turnId: 't1' });
  return { input: { uid, language, evidence: { kind: 'voice_session', voiceSessionId: id } }, path };
}
function receipts() { return [...state.rows].filter(([path]) => path.includes('/qualifiedPractice/')).map(([, row]) => row.data); }
function milestone(uid = 'u1') { return state.rows.get(`users/${uid}/events/first_qualified_practice_v1`)?.data; }
async function enqueue(input) {
  const batch = database.batch();
  appendQualifiedPracticeOutbox(batch, input);
  await batch.commit();
}
beforeEach(() => { state.rows.clear(); state.failTransactions = 0; state.tail = Promise.resolve(); state.clock = 1788609600000; });

describe('server-qualified practice ledger', () => {
  it('registers pending evidence for deletion/export atomically and removes its reference when drained', async () => {
    const { input } = chat();
    const pending = database.batch();
    appendQualifiedPracticeOutbox(pending, input);
    expect([...state.rows.keys()].some(path => path.includes('/externalRefs/'))).toBe(false);
    await pending.commit();
    const externalRows = [...state.rows].filter(([path]) => path.startsWith('users/u1/externalRefs/'));
    expect(externalRows).toHaveLength(1);
    const external = externalRows[0][1].data;
    expect(external).toMatchObject({ kind: 'pending_qualified_practice', metadata: { language: 'en', policyVersion: 1 } });
    expect(state.rows.has(external.path)).toBe(true);
    state.failTransactions = 1;
    expect(await tryRecordQualifiedPractice(input)).toMatchObject({ pending: true });
    expect(state.rows.has(external.path)).toBe(true);
    expect(state.rows.has(externalRows[0][0])).toBe(true);
    await recordQualifiedPractice(input);
    expect(state.rows.has(external.path)).toBe(false);
    expect(state.rows.has(externalRows[0][0])).toBe(false);
  });

  it('keeps neither a queue nor privacy reference when an evidence transaction fails', async () => {
    const { input } = chat();
    state.failTransactions = 1;
    await expect(database.runTransaction(async tx => appendQualifiedPracticeOutbox(tx, input))).rejects.toThrow('transaction_commit_failed');
    expect([...state.rows.keys()].some(path => path.startsWith('pending_qualified_practice/') || path.includes('/externalRefs/'))).toBe(false);
  });

  it('removes privacy references with rejected or malformed queued evidence', async () => {
    const { input, path } = chat();
    await enqueue(input);
    state.rows.delete(`${path}/messages/t1:assistant`);
    await recordQualifiedPractice(input);
    expect([...state.rows.keys()].some(key => key.startsWith('pending_qualified_practice/') || key.includes('/externalRefs/'))).toBe(false);
    await enqueue(input);
    const [, queued] = [...state.rows].find(([key]) => key.startsWith('pending_qualified_practice/'));
    queued.data.policyVersion = 999;
    expect(await reconcileQualifiedPractice()).toMatchObject({ rejected: 1 });
    expect([...state.rows.keys()].some(key => key.startsWith('pending_qualified_practice/') || key.includes('/externalRefs/'))).toBe(false);
  });

  it('uses actual pair createTime, excludes transcripts from receipts, and exposes one stable first milestone', async () => {
    const { input } = chat();
    await enqueue(input);
    const result = await recordQualifiedPractice(input);
    expect(result).toMatchObject({ qualified: true, first: true, replay: false, mode: 'text', qualifiedAt: new Date(BASE + 5).toISOString() });
    expect(receipts()).toHaveLength(1);
    expect(milestone()).toMatchObject({ type: 'first_qualified_practice_v1', policyVersion: 1, targetLanguage: 'en', qualifiedAt: new Date(BASE + 5) });
    expect(JSON.stringify(receipts())).not.toContain('I have a question');
    expect([...state.rows.keys()].some((path) => path.startsWith('pending_qualified_practice/'))).toBe(false);
  });

  it('concurrent duplicate submissions create one receipt and do not reset original clocks', async () => {
    const { input } = chat();
    const results = await Promise.all(Array.from({ length: 5 }, () => recordQualifiedPractice(input)));
    expect(results.filter((result) => !result.replay)).toHaveLength(1);
    expect(receipts()).toHaveLength(1);
    const original = milestone();
    await enqueue(input);
    await recordQualifiedPractice(input);
    expect(milestone()).toEqual(original);
  });

  it('preserves the first recorded milestone when earlier evidence arrives out of order', async () => {
    const later = chat({ turnId: 'later', at: BASE + 60_000 }).input;
    const earlier = chat({ turnId: 'earlier', at: BASE }).input;
    await recordQualifiedPractice(later);
    const originalMilestone = structuredClone(milestone());
    const results = await Promise.all([recordQualifiedPractice(earlier), recordQualifiedPractice(earlier), recordQualifiedPractice(later)]);
    expect(receipts()).toHaveLength(2);
    expect(results.slice(0, 2).every(result => result.first === false)).toBe(true);
    expect(milestone()).toEqual(originalMilestone);
    expect(milestone().qualifiedAt).toEqual(new Date(BASE + 60_000 + 5));
    expect(milestone().turnId).toBe('later');
    expect(Math.min(...receipts().map(receipt => receipt.qualifiedAt.getTime()))).toBe(BASE + 5);
    const originalReceipts = structuredClone(receipts());
    await enqueue(earlier);
    await reconcileQualifiedPractice();
    expect(receipts()).toEqual(originalReceipts);
    expect(milestone()).toEqual(originalMilestone);
  });

  it('does not overwrite an existing malformed first milestone while preserving valid receipts', async () => {
    const existing = { type: 'first_qualified_practice_v1', recordedAt: new Date(BASE - 1), qualifiedAt: null };
    put('users/u1/events/first_qualified_practice_v1', existing);
    const result = await recordQualifiedPractice(chat().input);
    expect(result).toMatchObject({ qualified: true, first: false });
    expect(receipts()).toHaveLength(1);
    expect(milestone()).toEqual(existing);
  });

  it('repairs a missing first milestone from an existing receipt without rerecording the receipt', async () => {
    const { input } = chat();
    await recordQualifiedPractice(input);
    const original = receipts()[0];
    state.rows.delete('users/u1/events/first_qualified_practice_v1');
    await recordQualifiedPractice(input);
    expect(receipts()[0]).toEqual(original);
    expect(milestone().qualifiedAt).toEqual(original.qualifiedAt);
  });

  it('durable outbox recovers ledger failure after message timestamps are overwritten on replay', async () => {
    const { input, path } = chat();
    await enqueue(input);
    state.failTransactions = 1;
    expect(await tryRecordQualifiedPractice(input)).toEqual({ qualified: false, pending: true });
    expect(receipts()).toHaveLength(0);
    const batch = database.batch();
    batch.set(ref(`${path}/messages/t1:assistant`), { ts: stamp }, { merge: true });
    await batch.commit();
    expect(await reconcileQualifiedPractice()).toEqual({ processed: 1, qualified: 1, pending: 0, rejected: 0 });
    expect(milestone().qualifiedAt).toEqual(new Date(BASE + 5));
  });

  it.each(['en', 'fr', 'ko'])('keeps %s evidence isolated to the authenticated account and target', async (language) => {
    const { input } = chat({ language });
    expect((await recordQualifiedPractice({ ...input, uid: 'other' })).qualified).toBe(false);
    expect((await recordQualifiedPractice({ ...input, language: language === 'ko' ? 'en' : 'ko' })).qualified).toBe(false);
    expect((await recordQualifiedPractice(input)).targetLanguage).toBe(language);
  });

  it.each([
    ['missing tutor', (path) => state.rows.delete(`${path}/messages/t1:assistant`)],
    ['whitespace learner', (path) => { state.rows.get(`${path}/messages/t1:user`).data.content = '  \n '; }],
    ['empty tutor', (path) => { state.rows.get(`${path}/messages/t1:assistant`).data.content = ''; }],
    ['stopped learner', (path) => { state.rows.get(`${path}/messages/t1:user`).data.turnStatus = 'stopped'; }],
    ['failed tutor', (path) => { state.rows.get(`${path}/messages/t1:assistant`).data.completionStatus = 'failed'; }],
    ['wrong turn', (path) => { state.rows.get(`${path}/messages/t1:assistant`).data.turnId = 'another'; }],
    ['voice transcript', (path) => { state.rows.get(`${path}/messages/t1:assistant`).data.source = 'voice'; }],
    ['old policy', (path) => { delete state.rows.get(`${path}/messages/t1:assistant`).data.qualificationPolicyVersion; }],
    ['no server clock', (path) => { state.rows.get(`${path}/messages/t1:assistant`).createTime = undefined; }],
  ])('does not qualify %s', async (_label, change) => {
    const { input, path } = chat();
    change(path);
    expect((await recordQualifiedPractice(input)).qualified).toBe(false);
    expect(receipts()).toHaveLength(0);
  });

  it('records nonzero qualified voice independently of optional XP and summary fields', async () => {
    const { input } = voice();
    expect(await recordQualifiedPractice(input)).toMatchObject({ qualified: true, mode: 'voice', qualifiedAt: new Date(BASE).toISOString() });
    expect(receipts()[0]).not.toHaveProperty('conversationId');
  });

  it.each(['zero', 'missing', 'unqualified', 'old'])('rejects %s voice evidence', async (kind) => {
    const { input, path } = voice();
    const session = state.rows.get(path).data;
    if (kind === 'zero') session.turnIds = [];
    if (kind === 'missing') state.rows.delete(`${path}/turns/t1`);
    if (kind === 'unqualified') session.qualified = false;
    if (kind === 'old') delete session.qualificationPolicyVersion;
    expect((await recordQualifiedPractice(input)).qualified).toBe(false);
  });

  it('does not accept unknown kinds, arbitrary paths, client times, or completion flags', async () => {
    expect((await recordQualifiedPractice({ uid: 'u1', language: 'en', evidence: { kind: 'client_event', qualified: true, qualifiedAt: BASE } })).qualified).toBe(false);
    expect((await recordQualifiedPractice({ ...chat().input, evidence: { kind: 'chat_exchange', conversationId: '../other', turnId: 't1' } })).qualified).toBe(false);
    expect(isAllowedAnalyticsEvent('qualified_practice_v1')).toBe(false);
    expect(isAllowedAnalyticsEvent('first_qualified_practice_v1')).toBe(false);
    const rules = readFileSync('firestore.rules', 'utf8');
    expect(rules).toMatch(/match \/qualifiedPractice\/\{receiptId\}\s*\{\s*allow read, write: if false;/);
    expect(rules).toMatch(/match \/pending_qualified_practice\/\{receiptId\}\s*\{\s*allow read, write: if false;/);
    expect(rules).toMatch(/match \/events\/\{eid\}\s*\{\s*allow read: if isOwner\(uid\);\s*allow write: if false;/);
  });
});
