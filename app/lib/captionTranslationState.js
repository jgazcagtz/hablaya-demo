const DEFAULT_MAX_ENTRIES = 80;
const VALID_STATUSES = new Set(['pending', 'ready', 'unavailable']);

function cleanId(value) {
  return String(value || '').trim().slice(0, 160);
}

function snapshot(record) {
  if (!record) return null;
  const { revision, ...publicRecord } = record;
  return { ...publicRecord };
}

/**
 * Revisioned translation state keyed by spoken-caption segment ID.
 * A request token can settle only the revision it started, preventing an old
 * request from overwriting a newer translation for a reused segment ID.
 */
export function createCaptionTranslationRegistry({ maxEntries = DEFAULT_MAX_ENTRIES, onChange } = {}) {
  const entries = new Map();
  let revision = 0;

  function notify(record) {
    try { onChange?.(snapshot(record)); } catch {}
  }

  function touch(id, record) {
    entries.delete(id);
    entries.set(id, record);
    while (entries.size > Math.max(1, Number(maxEntries) || DEFAULT_MAX_ENTRIES)) {
      entries.delete(entries.keys().next().value);
    }
    notify(record);
  }

  function begin({ segmentId, sourceText = '', from = '', to = '' } = {}) {
    const id = cleanId(segmentId);
    if (!id) return null;
    const existing = entries.get(id);
    if (existing
        && existing.status === 'pending'
        && existing.sourceText === String(sourceText || '')
        && existing.from === String(from || '')
        && existing.to === String(to || '')) {
      return { segmentId: id, revision: existing.revision };
    }
    const record = {
      segmentId: id,
      sourceText: String(sourceText || ''),
      from: String(from || ''),
      to: String(to || ''),
      language: String(to || ''),
      status: 'pending',
      translation: '',
      revision: ++revision,
    };
    touch(id, record);
    return { segmentId: id, revision: record.revision };
  }

  function settle(token, { status, translation = '', language } = {}) {
    const id = cleanId(token?.segmentId);
    const current = id ? entries.get(id) : null;
    if (!current || current.revision !== token?.revision) return false;
    const nextStatus = VALID_STATUSES.has(status) ? status : (translation ? 'ready' : 'unavailable');
    const record = {
      ...current,
      language: String(language || current.to || ''),
      status: nextStatus,
      translation: nextStatus === 'ready' ? String(translation || '') : '',
    };
    touch(id, record);
    return true;
  }

  function set(segmentId, {
    status,
    translation = '',
    sourceText = '',
    from = '',
    to = '',
    language = '',
  } = {}) {
    const id = cleanId(segmentId);
    if (!id) return false;
    const existing = entries.get(id);
    const nextStatus = VALID_STATUSES.has(status) ? status : (translation ? 'ready' : 'unavailable');
    const record = {
      segmentId: id,
      sourceText: String(sourceText || existing?.sourceText || ''),
      from: String(from || existing?.from || ''),
      to: String(to || existing?.to || language || ''),
      language: String(language || existing?.language || to || ''),
      status: nextStatus,
      translation: nextStatus === 'ready' ? String(translation || '') : '',
      revision: ++revision,
    };
    touch(id, record);
    return true;
  }

  return {
    begin,
    settle,
    set,
    get(segmentId) { return snapshot(entries.get(cleanId(segmentId))); },
    delete(segmentId) { return entries.delete(cleanId(segmentId)); },
    clear() { entries.clear(); },
    size() { return entries.size; },
  };
}
