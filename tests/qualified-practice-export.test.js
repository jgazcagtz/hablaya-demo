import { beforeEach, describe, expect, it, vi } from 'vitest';
import { Writable } from 'node:stream';
import { gunzipSync } from 'node:zlib';
import { invoke } from './helpers/http.js';
import { inventoryContract } from '../lib/user-data-inventory.js';

const state = vi.hoisted(() => ({ rows: new Map(), bytes: [] }));
function doc(path) {
  return { path, id: path.split('/').at(-1), get: async () => snapshot(path),
    set: async (data, options = {}) => state.rows.set(path, options.merge ? { ...state.rows.get(path), ...data } : data),
  };
}
function snapshot(path) { return { id: path.split('/').at(-1), ref: doc(path), exists: state.rows.has(path), data: () => state.rows.get(path) }; }
function collection(path, filters = [], limit = 250, after = '') {
  return { orderBy: () => collection(path, filters, limit, after),
    where: (field, operator, value) => collection(path, [...filters, [field, operator, value]], limit, after),
    limit: value => collection(path, filters, value, after), startAfter: value => collection(path, filters, limit, value.id),
    get: async () => ({ docs: [...state.rows.keys()].filter(key => key.startsWith(`${path}/`)
      && !key.slice(path.length + 1).includes('/') && key.split('/').at(-1) > after
      && filters.every(([field, operator, value]) => operator === '==' && state.rows.get(key)?.[field] === value))
      .sort().slice(0, limit).map(snapshot) }),
  };
}
vi.mock('../lib/firebase-admin.js', () => ({ db: () => ({ doc, collection }), getAdminApp: () => ({}) }));
vi.mock('firebase-admin/firestore', () => ({ FieldPath: { documentId: () => '__name__' },
  FieldValue: { serverTimestamp: () => 'server-time', delete: () => null },
}));
vi.mock('../lib/activity-attempts.js', () => ({ activityAttemptExportProjection: value => value }));
vi.mock('firebase-admin/storage', () => ({ getStorage: () => ({ bucket: () => ({
  exists: async () => [true], file: () => ({
    createWriteStream: () => new Writable({ write(chunk, _encoding, callback) { state.bytes.push(Buffer.from(chunk)); callback(); } }),
    getSignedUrl: async () => ['https://example.test/isolated-export'],
  }),
}) }) }));
const handler = (await import('../api/data-export-worker.js')).default;

beforeEach(() => {
  state.rows.clear(); state.bytes.length = 0;
  vi.stubEnv('CRON_SECRET', 'isolated-test-secret');
  vi.stubEnv('PUBLIC_FIREBASE_STORAGE_BUCKET', 'demo-hablaya-seo.appspot.com');
});

describe('qualified practice privacy export', () => {
  it('exports receipts, the first milestone, and owned pending evidence through the real export worker', async () => {
    state.rows.set('dataExportJobs/test-job', { uid: 'u1', status: 'queued' });
    state.rows.set('users/u1', { targetLanguage: 'ko' });
    state.rows.set('users/u1/qualifiedPractice/receipt-1', { type: 'qualified_practice_v1', policyVersion: 1, targetLanguage: 'ko' });
    state.rows.set('users/u1/events/first_qualified_practice_v1', { type: 'first_qualified_practice_v1', receiptId: 'receipt-1' });
    state.rows.set('users/u1/externalRefs/pending', { path: 'pending_qualified_practice/pending-1', kind: 'pending_qualified_practice' });
    state.rows.set('users/u1/externalRefs/drained', { path: 'pending_qualified_practice/already-drained', kind: 'pending_qualified_practice' });
    state.rows.set('pending_qualified_practice/pending-1', { uid: 'u1', language: 'ko', evidence: { kind: 'chat_exchange', turnId: 'turn-1' } });
    state.rows.set('users/u2/qualifiedPractice/private-receipt', { type: 'qualified_practice_v1' });
    state.rows.set('pending_qualified_practice/private-pending', { uid: 'u2' });
    const output = await invoke(handler, { method: 'POST', headers: { authorization: 'Bearer isolated-test-secret' } });
    expect(output.statusCode).toBe(200);
    expect(output.json.processed).toEqual([expect.objectContaining({ jobId: 'test-job', status: 'ready' })]);
    const rows = gunzipSync(Buffer.concat(state.bytes)).toString('utf8').trim().split('\n').map(line => JSON.parse(line));
    expect(rows).toEqual(expect.arrayContaining([
      expect.objectContaining({ type: 'document', path: 'users/u1/qualifiedPractice/receipt-1' }),
      expect.objectContaining({ type: 'document', path: 'users/u1/events/first_qualified_practice_v1' }),
      expect.objectContaining({ type: 'external', path: 'pending_qualified_practice/pending-1', kind: 'pending_qualified_practice' }),
    ]));
    expect(rows.some(row => row.path?.includes('private-'))).toBe(false);
    const inventory = inventoryContract();
    expect(inventory).toMatchObject({ version: 5 });
    expect(inventory.rootCollections).toContain('qualifiedPractice');
    expect(inventory.externalKinds).toContain('pending_qualified_practice');
  });
});
