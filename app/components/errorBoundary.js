// Recovery card painted into a view's root when its `mount()` throws.
// Without this, a failed view leaves an empty <section> and the user has
// no obvious next step. The card gives a one-click reload + a sign-in-again
// escape hatch (handles the case where a stale token is the underlying
// cause of the failure).
//
// Wired from app/router.js performSwap() catch block.

function escapeHtml(s) {
  return String(s ?? '').replace(/[&<>"']/g, (ch) => (
    { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]
  ));
}

export function renderRouterError(root, { error, viewName } = {}) {
  if (!root) return;
  const code = error?.status ? `${error.status}` : (error?.code || error?.name || '');
  const msg = error?.message || 'Something went wrong loading this section.';
  const safeView = escapeHtml(viewName || 'page');

  root.innerHTML = `
    <div class="router-error glass" role="alert">
      <span class="router-error-icon" aria-hidden="true"><i class="fa-solid fa-triangle-exclamation"></i></span>
      <h2 class="router-error-title">We couldn't load ${safeView}</h2>
      <p class="router-error-msg">${escapeHtml(msg)}</p>
      ${code ? `<p class="router-error-code muted small">${escapeHtml(code)}</p>` : ''}
      <div class="router-error-actions">
        <button type="button" class="btn btn-primary" data-act="reload">
          <i class="fa-solid fa-rotate-right" aria-hidden="true"></i>
          <span>Reload</span>
        </button>
        <button type="button" class="btn btn-ghost" data-act="signin-again">
          <i class="fa-solid fa-right-to-bracket" aria-hidden="true"></i>
          <span>Sign in again</span>
        </button>
      </div>
    </div>`;

  root.querySelector('[data-act="reload"]')?.addEventListener('click', () => {
    location.reload();
  });
  root.querySelector('[data-act="signin-again"]')?.addEventListener('click', () => {
    // Clear all caches so a stale SW or auth token can't keep masking the
    // problem after the user re-signs-in.
    if ('caches' in window) {
      caches.keys()
        .then((keys) => Promise.all(keys.map((k) => caches.delete(k))))
        .catch(() => {})
        .finally(() => {
          location.href = '/index.html#signin';
        });
    } else {
      location.href = '/index.html#signin';
    }
  });
}
