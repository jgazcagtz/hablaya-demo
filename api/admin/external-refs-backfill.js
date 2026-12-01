import { timingSafeEqual } from 'node:crypto';
import { jsonResponse } from '../../lib/auth-node.js';
import { readBody } from '../../lib/http.js';
import { backfillExternalRefs } from '../../lib/external-refs-backfill.js';
import { getAdminApp } from '../../lib/firebase-admin.js';

function matchesSecret(req, names) {
  const provided = Buffer.from(String(req.headers?.authorization || '').replace(/^Bearer\s+/i, ''));
  const candidates = names.map((name) => process.env[name])
    .map((value) => Buffer.from(String(value || '')))
    .filter((value) => value.length > 0 && value.length === provided.length);
  return candidates.some((expected) => timingSafeEqual(expected, provided));
}

function authorized(req) {
  return matchesSecret(req, ['CRON_SECRET', 'EXTERNAL_REFS_MIGRATION_SECRET']);
}

async function provisionDefaultStorage() {
  const projectId = process.env.FIREBASE_ADMIN_PROJECT_ID || process.env.PUBLIC_FIREBASE_PROJECT_ID;
  if (!projectId) throw new Error('firebase_project_id_missing');
  const credential = getAdminApp().options.credential;
  const access = await credential.getAccessToken();
  const response = await fetch(`https://firebasestorage.googleapis.com/v1alpha/projects/${encodeURIComponent(projectId)}/defaultBucket`, {
    method: 'POST',
    headers: {
      authorization: `Bearer ${access.access_token}`,
      'content-type': 'application/json',
    },
    body: JSON.stringify({ location: 'US-CENTRAL1' }),
  });
  const body = await response.json().catch(() => ({}));
  if (!response.ok) {
    const error = new Error('firebase_storage_provision_failed');
    error.status = response.status;
    error.providerCode = body?.error?.status || null;
    error.providerMessage = body?.error?.message || null;
    throw error;
  }
  return { name: body.name || null, location: body.location || 'US-CENTRAL1', bucket: body.bucket?.name || null };
}

async function enableStorageApi() {
  const projectNumber = process.env.PUBLIC_FIREBASE_MSG_SENDER_ID;
  if (!/^\d+$/.test(String(projectNumber || ''))) throw new Error('firebase_project_number_missing');
  const credential = getAdminApp().options.credential;
  const access = await credential.getAccessToken();
  const response = await fetch(`https://serviceusage.googleapis.com/v1/projects/${projectNumber}/services/firebasestorage.googleapis.com:enable`, {
    method: 'POST',
    headers: {
      authorization: `Bearer ${access.access_token}`,
      'content-type': 'application/json',
    },
    body: '{}',
  });
  let body = await response.json().catch(() => ({}));
  if (!response.ok) {
    const error = new Error('firebase_storage_api_enable_failed');
    error.providerCode = body?.error?.status || null;
    error.providerMessage = body?.error?.message || null;
    throw error;
  }
  if (body.name) {
    for (let attempt = 0; attempt < 30 && !body.done; attempt += 1) {
      await new Promise((resolve) => setTimeout(resolve, 2000));
      const poll = await fetch(`https://serviceusage.googleapis.com/v1/${body.name}`, {
        headers: { authorization: `Bearer ${access.access_token}` },
      });
      body = await poll.json().catch(() => body);
      if (body.error) {
        const error = new Error('firebase_storage_api_enable_failed');
        error.providerCode = body.error.status || null;
        error.providerMessage = body.error.message || null;
        throw error;
      }
    }
  }
  return { service: 'firebasestorage.googleapis.com', enabled: Boolean(body.done), operation: body.name || null };
}

export default async function handler(req, res) {
  if (req.method !== 'POST') return jsonResponse(res, 405, { error: 'method_not_allowed' });
  if (!authorized(req)) return jsonResponse(res, 401, { error: 'unauthorized' });
  try {
    const body = await readBody(req);
    if (body.action === 'enable_storage_api') {
      if (!matchesSecret(req, ['EXTERNAL_REFS_MIGRATION_SECRET'])) return jsonResponse(res, 403, { error: 'migration_secret_required' });
      const service = await enableStorageApi();
      return jsonResponse(res, 200, { ok: true, service });
    }
    if (body.action === 'provision_storage') {
      if (!matchesSecret(req, ['EXTERNAL_REFS_MIGRATION_SECRET'])) return jsonResponse(res, 403, { error: 'migration_secret_required' });
      const storage = await provisionDefaultStorage();
      return jsonResponse(res, 200, { ok: true, storage });
    }
    const result = await backfillExternalRefs({ apply: body.apply === true });
    return jsonResponse(res, 200, { ok: true, ...result });
  } catch (error) {
    console.error('[external-refs-backfill]', error?.message || error);
    return jsonResponse(res, 500, {
      error: ['firebase_storage_provision_failed', 'firebase_storage_api_enable_failed'].includes(error?.message)
        ? error.message
        : 'external_refs_backfill_failed',
      ...(error?.providerCode ? { providerCode: error.providerCode } : {}),
      ...(error?.providerMessage ? { providerMessage: error.providerMessage } : {}),
    });
  }
}

export const __externalRefsBackfillTest = { authorized, matchesSecret, provisionDefaultStorage, enableStorageApi };
