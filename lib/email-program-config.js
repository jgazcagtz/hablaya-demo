const FIRST_PARTY_EMAIL_ORIGINS = new Set([
  'https://hablaya.cloud',
  'https://www.hablaya.cloud',
]);

export const HABLAYA_SUPPORT_EMAIL = 'support@hablaya.cloud';

/**
 * Resolve an email action-link origin without allowing credentials, alternate
 * ports, paths, queries, fragments, or non-HablaYa hosts. Returning an empty
 * string lets each email program fail closed in its own configuration helper.
 */
export function firstPartyEmailSiteOrigin(value) {
  const raw = String(value || '').trim();
  if (!raw) return '';
  try {
    const url = new URL(raw);
    if (
      url.protocol !== 'https:'
      || url.username
      || url.password
      || url.port
      || url.search
      || url.hash
      || (url.pathname && url.pathname !== '/')
      || !FIRST_PARTY_EMAIL_ORIGINS.has(url.origin)
    ) return '';
    return url.origin;
  } catch {
    return '';
  }
}

/**
 * Accept a plain mailbox or display-name mailbox only when it belongs to the
 * verified HablaYa domain family. CR/LF rejection prevents header injection.
 */
export function hablayaEmailSender(value) {
  const sender = String(value || '').trim();
  if (!sender || sender.length > 320 || /[\r\n]/.test(sender)) return '';
  const bracketed = sender.match(/^[^<>]*<([^<>]+)>$/);
  const address = bracketed?.[1] || sender;
  if (/[<>]/.test(address)) return '';
  return /^[^\s@<>]+@(?:[a-z0-9-]+\.)*hablaya\.cloud$/i.test(address) ? sender : '';
}

/**
 * Marketing/nurture mail must carry a real postal or business address. Keep it
 * server-side, single-line, and bounded so it can be rendered safely in both
 * text and escaped HTML footers. An empty string keeps the program fail-closed.
 */
export function emailPostalAddress(value) {
  const address = String(value || '').trim();
  if (address.length < 10 || address.length > 300 || /[\r\n\u0000-\u001f\u007f]/.test(address)) return '';
  if (!/[\p{L}]/u.test(address) || !/\d/.test(address)) return '';
  return address;
}
