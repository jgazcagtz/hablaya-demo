import { jsonResponse } from '../../lib/auth-node.js';
import { HABLAYA_SUPPORT_EMAIL } from '../../lib/email-program-config.js';
import {
  confirmNewsletterToken,
  inspectNewsletterConfirmationToken,
} from '../../lib/newsletter.js';

function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, (char) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  })[char]);
}

function responseHeaders(res, contentType = 'text/html; charset=utf-8') {
  res.setHeader('Content-Type', contentType);
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('X-Robots-Tag', 'noindex, nofollow');
  res.setHeader('Content-Security-Policy', "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'");
}

function htmlResponse(res, status, title, message, form = '') {
  res.statusCode = status;
  responseHeaders(res);
  const supportEmail = escapeHtml(HABLAYA_SUPPORT_EMAIL);
  res.end(`<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>${escapeHtml(title)}</title><body style="font-family:system-ui;max-width:42rem;margin:4rem auto;padding:0 1.25rem;color:#172033"><h1>${escapeHtml(title)}</h1><p>${escapeHtml(message)}</p>${form}<p><a href="/app.html#you?tab=settings&amp;section=account">Return to HablaYa settings</a></p><p>Support: <a href="mailto:${supportEmail}">${supportEmail}</a></p></body></html>`);
}

function tokenFromRequest(req) {
  try {
    return new URL(req.url || '/', 'https://hablaya.cloud').searchParams.get('token') || '';
  } catch {
    return '';
  }
}

function confirmationPage(res, token) {
  const action = `/api/newsletter/confirm?token=${encodeURIComponent(token)}`;
  const form = `<form method="post" action="${escapeHtml(action)}"><button type="submit" style="font:inherit;padding:.75rem 1rem;cursor:pointer">Confirm subscription</button></form>`;
  return htmlResponse(
    res,
    200,
    'Confirm HablaYa Weekly?',
    'This explicit confirmation subscribes the verified address that requested HablaYa Weekly.',
    form,
  );
}

export default async function handler(req, res) {
  if (req.method !== 'GET' && req.method !== 'POST') {
    return jsonResponse(res, 405, { error: 'method_not_allowed' });
  }
  const token = tokenFromRequest(req);
  if (req.method === 'GET') {
    const inspection = await inspectNewsletterConfirmationToken(token);
    if (inspection.status === 'pending') return confirmationPage(res, token);
    if (inspection.status === 'confirmed') {
      return htmlResponse(res, 200, 'Subscription confirmed', 'This confirmation link has already been used.');
    }
    if (inspection.status === 'expired') {
      return htmlResponse(res, 410, 'Confirmation expired', 'Return to HablaYa settings to request a new confirmation email.');
    }
    return htmlResponse(res, 400, 'Link unavailable', 'This confirmation link is invalid or no longer available.');
  }
  try {
    const result = await confirmNewsletterToken(token);
    if (result.status === 'subscribed') {
      return htmlResponse(res, 200, 'You are subscribed', 'HablaYa Weekly is now enabled for your verified email address.');
    }
    return htmlResponse(res, 409, 'Subscription unavailable', 'This address cannot be subscribed. Return to settings to review your email preferences.');
  } catch (error) {
    const status = Number(error?.status || 500);
    if (status >= 500) console.error('[newsletter-confirm]', error?.message || error);
    const title = status === 410 ? 'Confirmation expired'
      : status >= 500 ? 'Try again later'
        : 'Confirmation unavailable';
    const message = status === 410
      ? 'Return to HablaYa settings to request a new confirmation email.'
      : status >= 500
        ? 'The confirmation could not be completed right now. No additional email will be sent automatically.'
        : 'This link cannot subscribe the current address.';
    return htmlResponse(res, status, title, message);
  }
}

export const __newsletterConfirmTest = { tokenFromRequest };
