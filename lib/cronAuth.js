// Shared Vercel Cron bearer-token auth.
//
// Vercel sends `Authorization: Bearer $CRON_SECRET` to configured cron
// endpoints. Missing or mismatched secrets should fail inside the handler so
// the function returns a clean 401 instead of crashing during module import.

import { timingSafeEqual } from 'node:crypto';
import { logWarn } from './logger.js';

function readBearer(req) {
  const h = req.headers?.authorization || req.headers?.Authorization || '';
  const m = /^Bearer\s+(.+)$/.exec(h);
  return m ? m[1] : '';
}

function secretsEqual(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string') return false;
  const ab = Buffer.from(a, 'utf8');
  const bb = Buffer.from(b, 'utf8');
  if (ab.length !== bb.length) return false;
  return timingSafeEqual(ab, bb);
}

// `extra` lets a caller attach non-secret request context (user agent, path) to
// the authorization warning — a rejected caller is otherwise unattributable.
export function isCronAuthorized(req, scope = 'cron', extra = null) {
  const fields = (base) => (extra && typeof extra === 'object' ? { ...base, ...extra } : base);
  const expected = process.env.CRON_SECRET || '';
  const provided = readBearer(req);
  if (!expected) {
    logWarn(scope, 'cron_secret_missing', fields({ hasBearer: Boolean(provided) }));
    return false;
  }
  if (!provided || !secretsEqual(provided, expected)) {
    logWarn(scope, 'cron_unauthorized', fields({ hasBearer: Boolean(provided) }));
    return false;
  }
  return true;
}
