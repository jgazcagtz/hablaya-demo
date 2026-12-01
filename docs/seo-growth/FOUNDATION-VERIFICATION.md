# Foundation production verification

This local runner makes public GET requests only to `https://hablaya.cloud`. It does not deploy, authenticate, read learner data, run provider probes, or update the growth release manifest.

Before running, the release operator must independently verify the exact Git SHA, Vercel deployment ID, production alias and local build ID. Local `HEAD` and `dist/asset-manifest.json` must match those supplied identities. A frontend build ID alone does not identify backend changes.

```powershell
node scripts/verify-seo-foundation.mjs --git-sha $verifiedSha --deployment-id $verifiedDeploymentId --build-id $verifiedBuildId
```

The first command prints an anonymous pass/fail report without creating foundation evidence. After the operator has confirmed the deployment identity and all required release checks, repeat it with `--write-evidence`:

```powershell
node scripts/verify-seo-foundation.mjs --git-sha $verifiedSha --deployment-id $verifiedDeploymentId --build-id $verifiedBuildId --write-evidence
```

Only a fully passing run writes `content/seo-growth/evidence/foundation-release.json`; an existing artifact is never overwritten. The command returns its byte SHA-256, `evidence/foundation-release.json` and observed `verifiedAtUtc` for the release operator to place in `release.json.foundation`, together with the verified SHA, deployment ID and production alias. The runner does not invent or backdate Day0.

Checks compare served manifest, entry assets and app shell bytes with the local build; freeze the homepage title/description; verify the six approved CTA target/reading-language/preset combinations; compare canonical and actual eligible hreflang clusters; require 439 unique owned sitemap URLs; and check public health plus unauthorized report `401`/`no-store`. Current hreflang clusters are intentionally selective, so no universal 16-alternate requirement is imposed. No authenticated practice or microphone success is implied.

The service-worker check records `localRawSha256`, `expectedProductionSha256` and `servedSha256`, plus the exact cache declarations and policy reason. It first validates the entire local worker against the existing build generator and course manifest, then derives the expected production worker using the same generator. The sole permitted environment difference is the `COURSE_CONTENT_CACHE` declaration changing from the current content version's `preview` suffix to `release`; a local release worker needs no change. Remote bytes are compared unchanged against the expected production hash. A served preview cache, wrong version or any unrelated worker mutation fails verification; no blanket normalization is applied.

The script is excluded from manual Vercel upload. This document is also excluded. The evidence artifact lives under `content/seo-growth/evidence/`, which is available to future build-time release gates and is not copied into the public site. Keep `release.json.state` pending until the baseline, elapsed Day36 window and actual human reviews are complete.
