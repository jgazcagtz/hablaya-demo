import {
  consumeEmailVerificationWrapperToken,
  inspectEmailVerificationWrapperToken,
} from '../../lib/account-email-verification.js';
import { HABLAYA_SUPPORT_EMAIL } from '../../lib/email-program-config.js';
import { emailVerificationConfiguration } from '../../lib/email-verification-config.js';

function escapeHtml(value) {
  return String(value || '').replace(/[&<>"']/g, (character) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  })[character]);
}

function setSecurityHeaders(res) {
  res.setHeader('Cache-Control', 'no-store, max-age=0');
  res.setHeader('Content-Security-Policy', "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'");
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
}

function htmlResponse(res, status, title, message, form = '') {
  setSecurityHeaders(res);
  res.statusCode = status;
  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  const supportEmail = escapeHtml(HABLAYA_SUPPORT_EMAIL);
  res.end(`<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${escapeHtml(title)}</title></head><body style="font-family:Arial,Helvetica,sans-serif;max-width:42rem;margin:4rem auto;padding:0 1.25rem;color:#172033"><main><h1>${escapeHtml(title)}</h1><p>${escapeHtml(message)}</p>${form}<p>Support: <a href="mailto:${supportEmail}">${supportEmail}</a></p></main></body></html>`);
}

function tokenFromRequest(req) {
  try {
    return new URL(req.url || '/', 'https://hablaya.cloud').searchParams.get('token') || '';
  } catch {
    return '';
  }
}

export default async function handler(req, res) {
  if (!['GET', 'POST'].includes(req.method)) {
    return htmlResponse(res, 405, 'Method unavailable', 'Use the verification link from your HablaYa email.');
  }
  const configuration = emailVerificationConfiguration();
  if (!configuration.ready) {
    return htmlResponse(res, 503, 'Verification unavailable', 'Please return to HablaYa and try again later.');
  }
  const token = tokenFromRequest(req);
  try {
    if (req.method === 'GET') {
      await inspectEmailVerificationWrapperToken(token, configuration);
      const action = `/api/auth/confirm-email-verification?token=${encodeURIComponent(token)}`;
      const form = `<form method="post" action="${escapeHtml(action)}"><button type="submit" style="border:0;border-radius:10px;background:#6d4aff;color:#fff;font:700 16px Arial,Helvetica,sans-serif;padding:13px 20px;cursor:pointer">Verify my email</button></form>`;
      return htmlResponse(
        res,
        200,
        'Verify your HablaYa email',
        'Continue only if you requested this verification for your HablaYa account.',
        form,
      );
    }
    const { firebaseUrl, alreadyVerified } = await consumeEmailVerificationWrapperToken(token, configuration);
    if (alreadyVerified) {
      return htmlResponse(
        res,
        200,
        'Email already verified',
        'Your HablaYa email is already verified. You can safely return to HablaYa.',
      );
    }
    setSecurityHeaders(res);
    res.statusCode = 303;
    res.setHeader('Location', firebaseUrl);
    return res.end();
  } catch (error) {
    const status = Number(error?.status || 400);
    if (status === 410) {
      return htmlResponse(res, 410, 'Verification expired', 'Return to HablaYa and request a new verification email.');
    }
    return htmlResponse(res, status >= 500 ? 503 : 400, 'Link unavailable', 'This verification link is invalid or unavailable.');
  }
}

export const __emailVerificationConfirmTest = { tokenFromRequest };
