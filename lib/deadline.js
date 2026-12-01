// Wall-clock budget helper for Node-runtime route handlers.
//
// Vercel kills a function at its `maxDuration` and returns a plain-text 504.
// That response is unparseable for our clients (they expect JSON or SSE), so a
// handler must always finish — with a retryable JSON error — before the
// platform deadline. Deriving every downstream timeout from one deadline keeps
// the total I/O budget inside the route budget instead of multiplying it per
// sequential external call.
//
// The clock is injectable so tests can advance time without waiting.

export function createDeadline(budgetMs, now = () => Date.now()) {
  const startedAt = now();
  const budget = Math.max(0, Number(budgetMs) || 0);
  const deadlineAt = startedAt + budget;
  return {
    budgetMs: budget,
    startedAt,
    deadlineAt,
    elapsedMs: () => now() - startedAt,
    remainingMs: () => Math.max(0, deadlineAt - now()),
    hasAtLeast: (ms) => (deadlineAt - now()) >= (Number(ms) || 0),
  };
}

// Clamp a per-call timeout to the remaining budget, never above the caller's
// own ceiling: a derived timeout may only ever *shrink* the wait.
export function budgetedTimeout(deadline, ceilingMs, { reserveMs = 0, floorMs = 2000 } = {}) {
  const ceiling = Math.max(0, Number(ceilingMs) || 0);
  const remaining = Math.max(0, deadline.remainingMs() - Math.max(0, Number(reserveMs) || 0));
  return Math.max(Number(floorMs) || 0, Math.min(ceiling, remaining));
}
