// IndexedDB-backed queue for POST requests that the user fired while offline.
//
// Why: the SW caches GET responses for the shell + read APIs but never POSTs
// (correct — POSTs aren't cacheable). That means a learner who saves a vocab
// card on a flaky train tunnel has the request silently fail and lose data.
// This queue catches whitelisted POSTs while offline, replays them when the
// browser comes back online, and reports drain results via a toast.
//
// Scope: intentionally narrow. Only endpoints that are
//   1. idempotent or safe to retry (server already accepts requestId for dedup), and
//   2. user-data writes the learner expects to persist
// are whitelisted. Streaming endpoints (chat, voice) and one-shot mutations
// (placement answer) are NOT queued — those are interactive and a stale replay
// would surprise the user.

const DB_NAME = 'habla-offline';
const STORE   = 'pending';
const VERSION = 1;

// URL-prefix allowlist. Match by `url.startsWith(prefix)` to keep it simple.
// Tighten by adding more entries; do NOT widen without thinking about replay
// semantics (the request fires when the user is doing something else, not
// during the original click-to-action flow).
const QUEUEABLE = [
  '/api/vocab',
  '/api/gamification',
  '/api/track',
  // Mission steps, drill answers, and lesson completions are all
  // replay-safe: deterministic attempt ids and request-ledger dedup mean a
  // replayed submit returns the stored result instead of double-crediting.
  '/api/missions',
  '/api/drills',
];

let _dbPromise = null;

function openDB() {
  if (_dbPromise) return _dbPromise;
  _dbPromise = new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') return reject(new Error('idb_unavailable'));
    const req = indexedDB.open(DB_NAME, VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE)) {
        db.createObjectStore(STORE, { keyPath: 'id', autoIncrement: true });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  return _dbPromise;
}

export function isQueueableUrl(url, method, body = null) {
  if ((method || 'GET').toUpperCase() !== 'POST') return false;
  if (String(url || '').startsWith('/api/vocab?action=listen_start')) return false;
  if (String(url || '').startsWith('/api/vocab?action=review')
      && (body?.mode === 'listen' || body?.attemptId || body?.questStep === 'review')) {
    return false;
  }
  const path = String(url || '').split('?')[0];
  // Lesson completions are attempt-gated and replay-aware, but lesson starts
  // mint fresh server attempts — only completions may ever replay.
  if (path === '/api/lessons') return String(url).includes('action=complete');
  return QUEUEABLE.some((p) => path === p || path.startsWith(p + '?') || path.startsWith(p + '/'));
}

export async function enqueue(record) {
  // Reject body shapes IndexedDB can't structured-clone reliably AND that
  // would lose semantics across a tab close/reopen. Plain objects, arrays,
  // strings, numbers, and null are safe; FormData/Blob/File/Stream are not
  // (they hold references to user-selected files that won't survive the
  // serialization round-trip and produce silent replay failures).
  const body = record.body;
  if (body !== null && body !== undefined) {
    const bad =
      (typeof FormData    !== 'undefined' && body instanceof FormData)    ||
      (typeof Blob        !== 'undefined' && body instanceof Blob)        ||
      (typeof File        !== 'undefined' && body instanceof File)        ||
      (typeof ReadableStream !== 'undefined' && body instanceof ReadableStream) ||
      (typeof ArrayBuffer !== 'undefined' && body instanceof ArrayBuffer);
    if (bad) {
      console.warn('[offlineQueue] refusing to enqueue non-JSON body type', body?.constructor?.name);
      return null;
    }
  }
  const ownerUid = String(record?.ownerUid || '').trim();
  if (!ownerUid) {
    console.warn('[offlineQueue] refusing to enqueue an ownerless authenticated write');
    return null;
  }
  try {
    const db = await openDB();
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(STORE, 'readwrite');
      const req = tx.objectStore(STORE).add({
        url: record.url,
        method: record.method || 'POST',
        body: body || null,
        ownerUid,
        createdAt: Date.now(),
        attempts: 0,
        syncState: 'pending',
        nextAttemptAt: 0,
      });
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  } catch (e) {
    // Common in private-browsing on Safari/Firefox where IDB is blocked or
    // capped. Caller pattern is fire-and-forget, so we degrade gracefully.
    console.warn('[offlineQueue] enqueue failed', e?.message || e);
    return null;
  }
}

async function readAll() {
  const db = await openDB();
  return await new Promise((resolve, reject) => {
    const tx = db.transaction(STORE, 'readonly');
    const req = tx.objectStore(STORE).getAll();
    req.onsuccess = () => resolve(req.result || []);
    req.onerror = () => reject(req.error);
  });
}

async function remove(id) {
  const db = await openDB();
  return await new Promise((resolve, reject) => {
    const tx = db.transaction(STORE, 'readwrite');
    const req = tx.objectStore(STORE).delete(id);
    req.onsuccess = () => resolve();
    req.onerror = () => reject(req.error);
  });
}

async function updateRecord(id, updates = {}) {
  const db = await openDB();
  return await new Promise((resolve, reject) => {
    const tx = db.transaction(STORE, 'readwrite');
    const store = tx.objectStore(STORE);
    const getReq = store.get(id);
    getReq.onsuccess = () => {
      const rec = getReq.result;
      if (!rec) return resolve();
      Object.assign(rec, updates);
      const putReq = store.put(rec);
      putReq.onsuccess = () => resolve();
      putReq.onerror = () => reject(putReq.error);
    };
    getReq.onerror = () => reject(getReq.error);
  });
}

export function canReplayRecord(record, ownerUid, now = Date.now()) {
  const expectedOwner = String(ownerUid || '').trim();
  const recordOwner = String(record?.ownerUid || '').trim();
  if (!expectedOwner || !recordOwner || recordOwner !== expectedOwner) return false;
  if (record?.syncState === 'quarantined') return false;
  return Number(record?.nextAttemptAt || 0) <= now;
}

export async function pendingCount(ownerUid) {
  const expectedOwner = String(ownerUid || '').trim();
  if (!expectedOwner) return 0;
  try {
    const records = await readAll();
    for (const record of records) {
      if (!String(record?.ownerUid || '').trim() && record?.syncState !== 'quarantined') {
        await updateRecord(record.id, {
          syncState: 'quarantined',
          quarantinedAt: Date.now(),
          lastError: 'missing_owner',
        });
      }
    }
    return records.filter((record) => (
      String(record?.ownerUid || '').trim() === expectedOwner
      && record?.syncState !== 'quarantined'
    )).length;
  } catch {
    return 0;
  }
}

let _draining = false;

/**
 * Replay queued requests. Call when navigator.onLine flips to true.
 *
 * @param {Function} sender — async (url, opts) => Response. Pass `api` from app/api.js.
 *                            We import lazily to avoid a cycle.
 * The owner UID is mandatory; failures are retained for retry.
 * @returns {Promise<{ drained: number, failed: number, deferred: number, quarantined: number }>}
 */
export async function drain(sender, { ownerUid } = {}) {
  const expectedOwner = String(ownerUid || '').trim();
  const emptyResult = {
    drained: 0,
    failed: 0,
    dropped: 0,
    deferred: 0,
    quarantined: 0,
    results: [],
  };
  if (!expectedOwner || typeof sender !== 'function' || _draining) return emptyResult;
  _draining = true;
  let drained = 0;
  let failed = 0;
  let deferred = 0;
  let quarantined = 0;
  const results = [];
  try {
    const records = await readAll();
    for (const rec of records) {
      const recordOwner = String(rec?.ownerUid || '').trim();
      if (!recordOwner) {
        await updateRecord(rec.id, {
          syncState: 'quarantined',
          quarantinedAt: Date.now(),
          lastError: 'missing_owner',
        });
        quarantined += 1;
        continue;
      }
      // Queues are device-local but authentication can change. Never replay
      // another account's record with the currently active bearer token.
      if (recordOwner !== expectedOwner) continue;
      if (!canReplayRecord(rec, expectedOwner)) {
        deferred += 1;
        results.push({
          queueId: rec.id,
          requestId: String(rec.body?.requestId || ''),
          url: rec.url,
          status: 'deferred',
          attempts: Number(rec.attempts || 0),
          retryAt: Number(rec.nextAttemptAt || 0),
        });
        continue;
      }
      try {
        const response = await sender(
          rec.url,
          { method: rec.method || 'POST', body: rec.body },
          { ownerUid: recordOwner, queueId: rec.id },
        );
        await remove(rec.id);
        drained += 1;
        results.push({
          queueId: rec.id,
          requestId: String(rec.body?.requestId || ''),
          url: rec.url,
          status: 'synced',
          xpDelta: Number(response?.completion?.xpDelta || 0),
        });
      } catch (e) {
        const status = e?.status;
        const attempts = (rec.attempts || 0) + 1;
        if (status && status >= 400 && status < 500 && status !== 401 && status !== 408 && status !== 429) {
          // Permanent client error — don't keep retrying a request the server
          // will never accept immediately. Retain it with a long cooldown. (401 is transient: token
          // expiry. 408/429 are transient too.)
          const retryAt = Date.now() + 24 * 60 * 60 * 1000;
          await updateRecord(rec.id, {
            attempts,
            syncState: 'failed',
            failedAt: Date.now(),
            nextAttemptAt: retryAt,
            lastError: `http_${status}`,
          });
          failed += 1;
          results.push({
            queueId: rec.id,
            requestId: String(rec.body?.requestId || ''),
            url: rec.url,
            status: 'failed',
            reason: 'permanent_error',
            httpStatus: status,
            retained: true,
            retryAt,
          });
          console.warn('[offlineQueue] retaining failed queued request', { url: rec.url, status });
        } else {
          if (attempts >= 5) {
            const retryAt = Date.now() + 6 * 60 * 60 * 1000;
            await updateRecord(rec.id, {
              attempts,
              syncState: 'failed',
              failedAt: Date.now(),
              nextAttemptAt: retryAt,
              lastError: String(e?.code || e?.name || 'max_attempts'),
            });
            failed += 1;
            results.push({
              queueId: rec.id,
              requestId: String(rec.body?.requestId || ''),
              url: rec.url,
              status: 'failed',
              reason: 'max_attempts',
              retained: true,
              retryAt,
            });
            console.warn('[offlineQueue] retaining after max attempts', { url: rec.url, attempts });
          } else {
            const retryAt = Date.now() + Math.min(30 * 60 * 1000, 15_000 * (2 ** (attempts - 1)));
            await updateRecord(rec.id, {
              attempts,
              syncState: 'deferred',
              nextAttemptAt: retryAt,
              lastError: String(e?.code || e?.name || 'transient_error'),
            });
            deferred += 1;
            results.push({
              queueId: rec.id,
              requestId: String(rec.body?.requestId || ''),
              url: rec.url,
              status: 'deferred',
              attempts,
              retryAt,
            });
          }
        }
      }
    }
  } finally {
    _draining = false;
  }
  return {
    drained,
    failed,
    dropped: 0,
    deferred,
    quarantined,
    results,
  };
}
