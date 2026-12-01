function normalizedRedirects(redirects) {
  return [...(redirects || [])]
    .map(({ source, destination }) => ({ source, destination }))
    .sort((left, right) => left.source.localeCompare(right.source));
}

export function editorialRedirectResponse(pathname, redirects) {
  const redirect = normalizedRedirects(redirects).find((entry) => entry.source === pathname);
  return redirect ? { statusCode: 301, location: redirect.destination } : null;
}

export function materializeVercelEditorialRedirects(vercelConfig, redirects, previousRedirects = []) {
  const previousSources = new Set(normalizedRedirects(previousRedirects).map(({ source }) => source));
  const next = normalizedRedirects(redirects);
  const nextBySource = new Map(next.map((entry) => [entry.source, entry]));
  const preserved = [];
  for (const entry of vercelConfig.redirects || []) {
    if (previousSources.has(entry.source)) continue;
    const requested = nextBySource.get(entry.source);
    if (!requested) {
      preserved.push(entry);
      continue;
    }
    const exactEditorialRule = entry.destination === requested.destination
      && entry.statusCode === 301
      && entry.permanent === undefined;
    if (!exactEditorialRule) {
      throw new Error(`[seo] Vercel redirect source is already owned outside the editorial manifest: ${entry.source}`);
    }
    // Adopt an exact rule into the generated editorial block even when a prior
    // redirect manifest is unavailable (for example, during the first deploy).
  }
  return {
    ...vercelConfig,
    redirects: [
      ...preserved,
      ...next.map(({ source, destination }) => ({ source, destination, statusCode: 301 })),
    ],
  };
}

export function assertVercelEditorialRedirectSync(vercelConfig, redirects, previousRedirects = []) {
  const expected = materializeVercelEditorialRedirects(vercelConfig, redirects, previousRedirects);
  if (JSON.stringify(expected) !== JSON.stringify(vercelConfig)) {
    throw new Error('[seo] vercel.json editorial redirects are stale; run the SEO generator locally and commit the synchronized config before deployment');
  }
  return true;
}
