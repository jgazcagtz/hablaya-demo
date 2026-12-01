// Generic retry-with-exponential-backoff helper.
//
// Wrap any idempotent async operation that occasionally fails on transient
// network/database errors (Firestore writes, ElevenLabs streaming requests,
// admin SDK calls during cold starts). Default budget is 3 attempts at
// 200ms / 400ms / 800ms with jitter — total worst-case overhead ~1.4 s.
//
// Do NOT use this on user-mutating POSTs (chat, plan generation) — those
// are not safe to retry blindly and have their own provider-level failover.

export async function withRetry(fn, opts = {}) {
  const { tries = 3, base = 200, retryOn, label } = opts;
  let lastErr;
  for (let i = 0; i < tries; i++) {
    try {
      return await fn();
    } catch (err) {
      lastErr = err;
      if (retryOn && !retryOn(err)) throw err;
      if (i === tries - 1) break;
      const delay = base * 2 ** i + Math.floor(Math.random() * 100);
      if (label) console.warn(`[retry] ${label} attempt ${i + 1}/${tries} failed: ${err?.message || err}; retrying in ${delay}ms`);
      await new Promise((r) => setTimeout(r, delay));
    }
  }
  throw lastErr;
}
