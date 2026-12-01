// Best-effort POST to /api/post-signin with one retry on transient failure.
//
// The endpoint is idempotent — it ensures users/{uid} exists and bumps
// lastLogin. Server creates the profile lazily on the next protected call
// too, so a duplicate run after a perceived failure is harmless.
//
// Usage from script.js (Compat SDK):
//   import('/app/lib/postSignin.js').then(({ postSignin }) => ...)
//   await postSignin(() => user.getIdToken(true), { displayName });
//
// Usage from app/* (modular SDK):
//   import { postSignin } from '../lib/postSignin.js';
//   import { getIdTokenForceRefresh } from '../auth.js';
//   await postSignin(getIdTokenForceRefresh, { displayName });
//
// Returns { ok: true, data, attempts } or { ok: false, error, attempts }.

const RETRY_DELAYS_MS = [0, 1500];   // immediate try, one retry after 1.5s

export async function postSignin(getToken, body = {}, { signupOwner = '' } = {}) {
  let lastErr = null;

  for (let attempt = 0; attempt < RETRY_DELAYS_MS.length; attempt++) {
    if (RETRY_DELAYS_MS[attempt] > 0) {
      await new Promise((r) => setTimeout(r, RETRY_DELAYS_MS[attempt]));
    }

    try {
      const token = await getToken();
      if (!token) {
        lastErr = new Error('no_token');
        continue;   // try again — token may not yet be available
      }

      // Re-check privacy/owner/TTL on every retry. This snapshot is independent
      // of /api/track delivery and never contains the attribution context itself.
      const acquisition = globalThis.window?.HablaAcquisition;
      const availability = signupOwner ? acquisition?.pendingSignupAvailability?.(signupOwner) : null;
      const requestBody = { ...body };
      delete requestBody.acquisitionContextAvailabilityV1;
      if (availability) requestBody.acquisitionContextAvailabilityV1 = availability;
      const r = await fetch('/api/post-signin', {
        method: 'POST',
        headers: {
          'Authorization': 'Bearer ' + token,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(requestBody),
      });

      // Retry on transient server failures (5xx) and rate limits (429).
      // 4xx is a client/auth problem — surface immediately, don't retry.
      if (r.status >= 500 || r.status === 429) {
        const detail = await r.json().catch(() => ({}));
        lastErr = new Error('http_' + r.status);
        lastErr.status = r.status;
        lastErr.body = detail;
        continue;
      }

      if (!r.ok) {
        const detail = await r.json().catch(() => ({}));
        const err = new Error('http_' + r.status);
        err.status = r.status;
        err.body = detail;
        return { ok: false, error: err, attempts: attempt + 1 };
      }

      const data = await r.json();
      if (availability && data.acquisitionContextAvailabilityAcknowledged === true) {
        acquisition?.acknowledgeSignupAvailability?.(signupOwner);
      }
      return { ok: true, data, attempts: attempt + 1 };
    } catch (e) {
      lastErr = e;
      // Network failure — fall through to retry.
    }
  }

  return { ok: false, error: lastErr, attempts: RETRY_DELAYS_MS.length };
}
