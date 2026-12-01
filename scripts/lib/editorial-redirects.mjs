export function validateEditorialRedirects(redirects, { site, publishedPaths }) {
  const origin = new URL(site).origin;
  const published = new Set(publishedPaths);
  const bySource = new Map();
  for (const redirect of redirects) {
    const source = String(redirect.source || '');
    if (!/^\/blog\/[a-z]{2}\/[a-z0-9-]+\/$/.test(source)) {
      throw new Error(`[seo] invalid editorial redirect source ${source}`);
    }
    if (bySource.has(source)) throw new Error(`[seo] duplicate editorial redirect source ${source}`);
    let destination;
    try {
      destination = new URL(redirect.destination, site);
    } catch {
      throw new Error(`[seo] invalid editorial redirect destination ${redirect.destination}`);
    }
    if (destination.origin !== origin || destination.search || destination.hash
      || !/^\/blog\/[a-z]{2}\/[a-z0-9-]+\/$/.test(destination.pathname)) {
      throw new Error(`[seo] editorial redirect ${source} must target a normalized same-origin article path`);
    }
    if (source === destination.pathname) throw new Error(`[seo] editorial redirect ${source} cannot target itself`);
    if (!published.has(destination.pathname)) {
      throw new Error(`[seo] editorial redirect ${source} targets a non-published article ${destination.pathname}`);
    }
    bySource.set(source, destination.pathname);
  }
  for (const [source, destination] of bySource) {
    if (bySource.has(destination)) {
      throw new Error(`[seo] editorial redirect chains or loops are not allowed: ${source} -> ${destination}`);
    }
  }
  return [...bySource].map(([source, destination]) => ({ source, destination, permanent: true }));
}
