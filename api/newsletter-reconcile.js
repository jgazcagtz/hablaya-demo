import { jsonResponse } from '../lib/auth-node.js';
import { isCronAuthorized } from '../lib/cronAuth.js';
import { reconcileNewsletterProjections } from '../lib/newsletter.js';

const authorized = (req) => isCronAuthorized(req, 'newsletter-reconcile');

export default async function handler(req, res) {
  if (req.method !== 'GET' && req.method !== 'POST') {
    return jsonResponse(res, 405, { error: 'method_not_allowed' });
  }
  if (!authorized(req)) return jsonResponse(res, 401, { error: 'unauthorized' });
  try {
    return jsonResponse(res, 200, await reconcileNewsletterProjections());
  } catch (error) {
    console.error('[newsletter-reconcile]', error?.message || error);
    return jsonResponse(res, 503, { error: 'newsletter_reconcile_unavailable' });
  }
}

export const __newsletterReconcileTest = { authorized };
