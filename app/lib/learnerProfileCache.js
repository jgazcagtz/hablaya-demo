// Session-only cache. Nothing personal is written to browser or SW storage.
export function createLearnerProfileCache({ owner, load, now = Date.now, ttlMs = 30_000 }) {
  let uid = '';
  let generation = 0;
  const values = new Map();
  const pending = new Map();
  function invalidate() {
    generation += 1;
    values.clear();
    pending.clear();
  }
  function scope() {
    const next = String(owner() || '');
    if (uid !== next) { invalidate(); uid = next; }
    return uid;
  }
  function peek(track = '') {
    if (!scope()) return null;
    const record = values.get(track);
    return record && now() - record.at < ttlMs ? record.value : null;
  }
  async function get({ track = '', force = false, ...options } = {}) {
    const requestedUid = scope();
    if (!requestedUid) return null;
    const cached = peek(track);
    if (!force && cached) return cached;
    if (pending.has(track)) return pending.get(track);
    const version = generation;
    const request = Promise.resolve().then(() => load(options)).then((value) => {
      if (scope() !== requestedUid || generation !== version) return null;
      if (value) values.set(track, { value, at: now() });
      return value;
    }).finally(() => { if (pending.get(track) === request) pending.delete(track); });
    pending.set(track, request);
    return request;
  }
  return { get, peek, invalidate };
}
