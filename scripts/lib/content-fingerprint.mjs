import { createHash } from 'node:crypto';

export const CONTENT_FINGERPRINT_ALGORITHM = 'sha256';
export const CONTENT_FINGERPRINT_INPUTS_VERSION = 4;

function canonicalize(value) {
  if (Array.isArray(value)) return value.map(canonicalize);
  if (!value || typeof value !== 'object') return value;
  return Object.fromEntries(
    Object.keys(value).sort().map((key) => [key, canonicalize(value[key])])
  );
}

export function stableEditorialJson(value) {
  return JSON.stringify(canonicalize(value));
}

export function contentFingerprint(material) {
  return createHash(CONTENT_FINGERPRINT_ALGORITHM)
    .update(stableEditorialJson({
      inputsVersion: CONTENT_FINGERPRINT_INPUTS_VERSION,
      material,
    }))
    .digest('hex');
}

export function reconcileFingerprintEntry({ previous, digest, modified, label = 'content' }) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(modified || '')) {
    throw new Error(`[seo] ${label} needs a YYYY-MM-DD editorial modified date`);
  }
  if (!/^[a-f0-9]{64}$/.test(digest || '')) {
    throw new Error(`[seo] ${label} has an invalid ${CONTENT_FINGERPRINT_ALGORITHM} fingerprint`);
  }
  if (!previous) {
    return { changed: true, entry: { digest, lastmod: modified } };
  }
  if (!/^[a-f0-9]{64}$/.test(previous.digest || '') || !/^\d{4}-\d{2}-\d{2}$/.test(previous.lastmod || '')) {
    throw new Error(`[seo] ${label} has an invalid prior fingerprint entry`);
  }
  if (previous.digest === digest) {
    return { changed: false, entry: { digest: previous.digest, lastmod: previous.lastmod } };
  }
  if (modified <= previous.lastmod) {
    throw new Error(`[seo] ${label} changed materially; set modified later than ${previous.lastmod}`);
  }
  return { changed: true, entry: { digest, lastmod: modified } };
}
