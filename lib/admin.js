// Admin email allowlist — single source of truth for the
// HABLAYA_ADMIN_EMAILS env var. Previously parsed independently in
// whoami.js and admin-diag.js (two nearly-identical
// copies) which made it easy to drift. Centralising in one helper keeps
// the parsing rules (case-insensitive, trim, drop empties) consistent.

function parseAdminEmails() {
  return (process.env.HABLAYA_ADMIN_EMAILS || '')
    .split(',')
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);
}

export function adminEmails() {
  return parseAdminEmails();
}

export function isAdminEmail(email) {
  if (!email || typeof email !== 'string') return false;
  const normalized = email.trim().toLowerCase();
  if (!normalized) return false;
  return parseAdminEmails().includes(normalized);
}

export function hasAdminClaim(claims = {}) {
  if (!claims || typeof claims !== 'object') return false;
  return claims.hablayaAdmin === true
    || claims.masterAdmin === true
    || claims.admin === true
    || claims.role === 'admin'
    || claims.role === 'master_admin';
}

export function adminClaimRequired() {
  return process.env.HABLAYA_ADMIN_REQUIRE_CLAIM === '1'
    || process.env.HABLAYA_ADMIN_REQUIRE_CLAIM === 'true';
}

export function adminAccessDeniedReason(email, claims = {}) {
  if (!isAdminEmail(email)) return 'email_not_allowlisted';
  if (adminClaimRequired() && !hasAdminClaim(claims)) return 'admin_claim_required';
  return null;
}

export function isAdminUser(email, claims = {}) {
  return adminAccessDeniedReason(email, claims) === null;
}

export function assertAdminUid(uid) {
  const clean = String(uid || '').trim();
  if (!clean || clean.length > 128) {
    const err = new Error('uid_required');
    err.status = 400;
    throw err;
  }
  if (/[\/\\\u0000-\u001f\u007f]/.test(clean)) {
    const err = new Error('uid_invalid');
    err.status = 400;
    throw err;
  }
  return clean;
}
