// A convenience preference only: never store conversation or learning context.
const PREFIX = 'hablaya:talk-mode:v1:';

function normalizeMode(value) {
  const mode = String(value || '').toLowerCase();
  return mode === 'voice' || mode === 'text' ? mode : null;
}

function preferenceKey(uid) {
  return typeof uid === 'string' && uid.trim() ? `${PREFIX}${encodeURIComponent(uid)}` : null;
}

function browserStorage() {
  try { return globalThis.localStorage; } catch { return null; }
}

export function preferredTalkMode(params = {}, uid = null, storage = browserStorage()) {
  const explicit = normalizeMode(params.mode);
  if (explicit) return explicit;
  const key = preferenceKey(uid);
  try {
    if (key) return normalizeMode(storage?.getItem(key)) || 'voice';
  } catch {}
  return 'voice';
}

export function rememberTalkMode(mode, uid, storage = browserStorage()) {
  const key = preferenceKey(uid);
  const normalized = normalizeMode(mode);
  if (!key || !normalized) return;
  try { storage?.setItem(key, normalized); } catch {}
}
