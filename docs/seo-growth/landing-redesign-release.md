# Main landing redesign release candidate

Date: 2026-09-10 UTC. Production publication authorized by the owner.
Candidate build: `build-699b8b1d55eb`.

## Scope and preservation

The homepage now uses a separately fingerprinted, homepage-only stylesheet.
The existing static HTML/JavaScript build is retained; no rendering framework,
new imagery, hydration dependency or third-party animation runtime was added.

The redesign covers the image-led hero, existing practice photographs, Voice
showcase, language cards, method/comparison sections, article cards, FAQ,
navigation and footer. Mobile galleries use native scroll snapping. Mobile
article cards retain their complete text and original images in a compact list.

The pre-change fixture preserves 434 normalized text runs, 79 link contracts,
40 image contracts and 291 localization keys, together with metadata, canonical
and alternate links and JSON-LD. The original raw hashes of 23 protected files
remain recorded; assertions additionally use CRLF-to-LF-only normalization for
portable Windows/Linux checks. No other whitespace or content is normalized
when comparing these protected files.

`app.html`, its noindex contract, `app/head-landing.js`, shared source CSS,
robots, sitemap, SEO generator, release baseline and all 16 dictionaries remain
unchanged. Preserving these contracts does not guarantee unchanged rankings.

## Defects closed during rendered validation

- Restored trust-strip contrast in light and dark themes.
- Centralized menu state so its early and fully initialized controls share the
  same background-inertness and focus handling.
- Escape, anchor navigation and desktop resize restore interaction correctly,
  while preserving an already-existing background lock.
- The language trigger no longer closes its own popup on the initiating click.
  The popup is viewport-contained, focuses a control and supports Escape with
  focus restoration. Mobile menu-to-language and menu-to-auth transitions work.
- Removed inherited oversized carousel widths and the old featured-card span.
- Kept the hero image visible at mobile sizes while preserving image overlap,
  layout containment and responsive-source constraints.
- Reduced short-landscape spacing and mobile article-card height without
  deleting, truncating or hiding the original article text.

## Final local acceptance evidence

| Check | Result |
| --- | --- |
| `npm run build` | PASS |
| Focused landing/i18n/SEO foundation/growth/release tests | 44 passed |
| `npm run test:responsive-landing` | 15 passed, 28 skipped by the selected group |
| `npm run audit:release` | PASS |
| Homepage CSS | 5,962 gzip bytes; loaded only by the homepage |
| First-party startup estimate | PASS against the 250 KiB budget |
| Responsive browser coverage | 320-1440 px, short landscape, light/dark, all 16 mobile locales and RTL |
| Keyboard regressions | Menu focus cycle, Escape, resize, prior inert state and language popup |
| Motion/text stress | Reduced-motion rotator and 125% root-text-size case passed |
| Manual browser checks | ES-to-AR selection; menu-to-auth open/close; desktop/mobile visual review |

The responsive suite's historical-layout expectations were updated only where
the approved design intentionally changed: visible mobile photography, desktop
grids and a taller image-led hero whose primary CTAs remain in the desktop first
fold. Overflow, image overlap, analytics-once, full content, focus, short-height
and article-section-size checks were retained or strengthened.

The explicitly authenticated emulator test is not claimed as executed. No real
signup was submitted. Full product/provider/audio testing, physical-device
testing, native browser zoom and field Core Web Vitals are outside this evidence.
The startup estimate is not a field LCP/INP/CLS measurement.

## Additional changes audited and accepted

Commit `594bd82a7` separately records September 6 SEO health and exploratory GEO
observations. All 24 D+1 rows agree with the main benchmark manifest; all seven
completed raw-capture hashes and all three health snapshot hashes were verified.
D0 rows were preserved. The documented denominators are seven completed,
twelve login-gated and five pending responses, with zero answer-body mentions
and one separate related-source card. No citation-growth or activation uplift
is inferred. The private repository evidence contains aggregate acquisition
data, not user identifiers or learner transcripts; the sensitive-pattern scan
found no credentials or email addresses.

The Git attributes changes preserve LF bytes for hashed health/benchmark JSON.
Local browser profiles, screenshots, logs, backups and unrelated output remain
outside the commits. The evidence directories are excluded from CDN uploads by
the existing deployment configuration.

## Publication and rollback boundary

The linked project is `prj_fUUip2u63Ol7Rjlkbpp3gqysvXgF` in the existing team.
The current production pipeline is Git-backed and uses `main`. Its confirmed
aliases are `hablaya.cloud`, `hablayaia.vercel.app`,
`hablayaia-jorges-projects-d707efc3.vercel.app` and
`hablayaia-git-main-jorges-projects-d707efc3.vercel.app`.

Publication acceptance requires the pushed SHA, Vercel production metadata,
live build/asset identity and public SEO checks to agree. Those post-deploy
results are recorded separately; this candidate document does not assert a
deployment was already verified before its commit existed.

If rollback is required, revert only the redesign commit after checking later
changes, preserving the independent historical SEO/GEO evidence commit. Do not
blindly restore the local pre-redesign backups over newer work.
