import { jsonResponse } from '../../lib/auth-node.js';
import { HABLAYA_SUPPORT_EMAIL } from '../../lib/email-program-config.js';
import { readBody, SMALL_MAX_BODY_BYTES } from '../../lib/http.js';
import {
  inspectLearningReminderUnsubscribeToken,
  unsubscribeLearningReminderToken,
} from '../../lib/learning-reminders.js';

function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, (char) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  })[char]);
}

function responseHeaders(res, contentType = '') {
  if (contentType) res.setHeader('Content-Type', contentType);
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('X-Robots-Tag', 'noindex, nofollow');
  res.setHeader(
    'Content-Security-Policy',
    "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'",
  );
}

function htmlResponse(res, status, title, message, form = '') {
  res.statusCode = status;
  responseHeaders(res, 'text/html; charset=utf-8');
  const support = escapeHtml(HABLAYA_SUPPORT_EMAIL);
  res.end(`<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>${escapeHtml(title)}</title><body style="font-family:system-ui;max-width:42rem;margin:4rem auto;padding:0 1.25rem"><h1>${escapeHtml(title)}</h1><p>${escapeHtml(message)}</p>${form}<p><a href="/">Return to HablaYa</a></p><p>Support: <a href="mailto:${support}">${support}</a></p></body></html>`);
}

function confirmationResponse(res, token) {
  const action = `/api/learning-reminders/unsubscribe?token=${encodeURIComponent(token)}&confirm=1`;
  const form = `<form method="post" action="${escapeHtml(action)}"><button type="submit" style="font:inherit;padding:.7rem 1rem;cursor:pointer">Stop learning reminders</button></form>`;
  return htmlResponse(
    res,
    200,
    'Stop learning reminders?',
    'Confirm that you no longer want these learning reminder emails.',
    form,
  );
}

function emptyResponse(res, status = 200) {
  res.statusCode = status;
  responseHeaders(res);
  return res.end();
}

export default async function handler(req, res) {
  if (req.method !== 'GET' && req.method !== 'POST') {
    return jsonResponse(res, 405, { error: 'method_not_allowed' });
  }
  try {
    const url = new URL(req.url, 'http://x');
    const queryToken = url.searchParams.get('token') || '';
    if (req.method === 'GET') {
      let normalized;
      try {
        normalized = inspectLearningReminderUnsubscribeToken(queryToken);
      } catch (error) {
        if (error?.status !== 400) throw error;
        return htmlResponse(
          res,
          400,
          'Link unavailable',
          'This unsubscribe link is invalid. Contact support@hablaya.cloud if you need help.',
        );
      }
      return confirmationResponse(res, normalized);
    }
    const body = !queryToken
      ? await readBody(req, { maxBytes: SMALL_MAX_BODY_BYTES })
      : {};
    const token = queryToken || body.token || '';
    const result = await unsubscribeLearningReminderToken(token);
    if (url.searchParams.get('confirm') === '1') {
      return htmlResponse(
        res,
        200,
        'Learning reminders stopped',
        'You will not receive more Smart Learning Reminder emails.',
      );
    }
    if (queryToken) return emptyResponse(res);
    return jsonResponse(res, 200, result);
  } catch (error) {
    const status = error?.status || 500;
    const url = new URL(req.url, 'http://x');
    if (req.method === 'GET' || url.searchParams.get('confirm') === '1') {
      return htmlResponse(
        res,
        status,
        status === 404 ? 'Link not found' : 'Could not unsubscribe',
        'This link is invalid or unavailable. Contact support@hablaya.cloud if you need help.',
      );
    }
    return jsonResponse(res, status, {
      error: status >= 500 ? 'learning_reminders_unavailable' : (error?.message || 'invalid_request'),
    });
  }
}
