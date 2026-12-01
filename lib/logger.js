// Structured JSON logger. Vercel ingests stdout/stderr lines and indexes JSON
// fields automatically — by emitting one JSON object per line we get free
// search and filtering (`scope:chat`, `code:provider_failover`, etc).
//
// Usage:
//   import { logError, logInfo, logWarn } from './logger.js';
//   logError('chat', 'persist_failed', { uid, convId, err: e?.message });
//
// Drop-in replacement for `console.warn`/`console.error` calls scattered
// across api/* and lib/*. Production-grade observability without bringing in
// Sentry just yet — that becomes worth it once error volume warrants the cost.

function _emit(level, scope, code, fields) {
  const payload = {
    at: 'log',
    level,
    scope,
    code,
    ts: new Date().toISOString(),
    ...sanitize(fields),
  };
  const stream = level === 'error' ? console.error : level === 'warn' ? console.warn : console.log;
  // Single line, JSON-encoded so Vercel parses it as structured fields. We
  // do NOT pretty-print — that would split a single log row across many.
  stream(JSON.stringify(payload));
}

// Strip nested cycles and unhelpfully large blobs so we don't blow Vercel's
// log line limits. Errors get serialized as { message, code, stack? }.
function sanitize(fields) {
  if (!fields || typeof fields !== 'object') return {};
  const out = {};
  for (const [k, v] of Object.entries(fields)) {
    if (v instanceof Error) {
      out[k] = {
        message: String(v.message || '').slice(0, 500),
        code: v.code || v.errorInfo?.code || null,
      };
    } else if (typeof v === 'string') {
      out[k] = v.length > 1000 ? v.slice(0, 1000) + '…' : v;
    } else if (typeof v === 'number' || typeof v === 'boolean' || v === null) {
      out[k] = v;
    } else {
      try {
        const s = JSON.stringify(v);
        out[k] = s && s.length > 800 ? s.slice(0, 800) + '…' : v;
      } catch {
        out[k] = '[unserializable]';
      }
    }
  }
  return out;
}

export function logError(scope, code, fields) { _emit('error', scope, code, fields); }
export function logWarn(scope, code, fields)  { _emit('warn',  scope, code, fields); }
export function logInfo(scope, code, fields)  { _emit('info',  scope, code, fields); }
