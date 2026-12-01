# HablaYa Authenticated Learner Dashboard CSS Audit

Date: 2026-08-08

Primary scope: the authenticated learner dashboard in `app.html`, including Today, Learn, Talk, Practice, Games, Vocab, Progress/Settings, onboarding handoff, and shared learner chrome. Public and admin CSS appear below only where the build audit measures them.

## Executive Status

The dashboard modernization keeps the current native ES-module/CSS stack. It does not introduce a framework rewrite.

- Tailwind v4.3.2 remains a prefixed utility layer over HablaYa semantic tokens; native CSS still owns components and responsive behavior.
- `design-tokens.css` is the canonical semantic-token and shared-primitive layer. The authoritative card radius is 12px.
- Web Awesome 3.2.1 is intentionally bounded to selected dashboard overlays and menus. It is not a whole-app component-system migration.
- Production CSS is split into shared, base-app, route, and Talk-mode assets. Text and Voice no longer ship together in initial learner CSS.
- Route-sensitive layout uses `.app-main[data-active-view]`; Talk additionally uses `data-talk-mode="text|voice"`. Hidden route DOM no longer activates another route's layout through ancestor `:has()` selectors.
- The final local production report, build `build-fece9d2cab73`, passes every recorded CSS, startup, service-worker, font, and asset-reference budget.

The source stylesheet is still large and cascade-sensitive. The production delivery architecture, strict audit, and focused responsive tests contain that debt without pretending it has disappeared.

## Current Styling Stack

### Tailwind v4 and semantic tokens

`tailwind.css` uses:

- Tailwind and CLI version 4.3.2;
- `prefix(tw)` so utility classes cannot collide with legacy/native classes;
- `source(none)` plus explicit source paths;
- theme and utilities layers only, with no Tailwind preflight reset;
- `@theme inline` mappings from `--hy-*` colors, spacing, radii, shadows, fonts, and type sizes to prefixed Tailwind utilities.

Tailwind is therefore an opt-in layout/utility tool, not a competing design system. Native component CSS remains authoritative.

`design-tokens.css` currently provides:

- semantic color, typography, spacing, elevation, focus, control-size, and layout tokens;
- `--hy-radius-card: 12px`, plus control and pill radii;
- standard content widths of 1180px, 980px, and 720px;
- shared `.ui-card`, `.ui-page-shell`, `.ui-page-header`, `.ui-section-card`, and `.ui-action-row` primitives;
- a global reduced-motion contract.

### Native CSS ownership

- `style.css` is the readable source of truth for public and learner surfaces. Explicit `@surface:*` markers and selector classification drive production output.
- `course-v3.css` remains a separate learner-course stylesheet because its cascade and release lifecycle are independent.
- `admin.css` remains admin-only.
- `style.min.css` is a generated local compatibility artifact. Production HTML uses fingerprinted split assets from `dist/assets`.

### Bounded Web Awesome 3.2.1

The production build imports only Web Awesome's cascade layers, color tokens, palettes, and default theme. `native.css` and `utilities.css` are explicitly excluded so the dependency cannot reset or broadly restyle HablaYa HTML.

Current Web Awesome usage is limited to selected authenticated-dashboard overlay primitives:

- the avatar/user dropdown;
- the Voice overflow dropdown;
- the Chat history drawer;
- the Chat settings dialog and their menu items.

HablaYa maps Web Awesome variables and exposed component parts back to `--hy-*` and `--app-*` tokens. Navigation, dashboard cards, forms, learning activities, progress surfaces, and page layout remain native. Any future Web Awesome adoption should stay component-by-component and must not add `native.css`, global utilities, or an unbounded reset.

## Dashboard Modernization Recorded Here

- Primary navigation is the five-destination learner loop: Today, Learn, Talk, Practice, and Progress. Games and Vocab remain routable secondary destinations reached from contextual learner actions.
- Shared page/card/action primitives and the 12px card token now normalize the visual hierarchy without flattening route-specific identity.
- Settings renders one query-addressable category at a time, contains long localized support/payment copy, and protects Profile/Learning/persona fields until `/api/me` hydration succeeds. Loading and error states expose status and retry UI.
- Progress mounts the existing curriculum/topic renderer and keeps the current course story full-width before secondary analytics.
- Practice, Games, and Vocab put the recommended or due action before browse catalogs. Secondary catalogs use disclosures; the empty Vocab state is compact and actionable.
- Skeletons have a theme-aware animation and a static reduced-motion form.
- Programmatically focused headings suppress the synthetic ring, while interactive controls retain the global `:focus-visible` treatment.
- Phone Today stats use two columns rather than a cramped three-up layout.
- Shared session summaries expose no more than three completion actions.

## Route and Talk-Mode CSS Delivery

### State contract

`.app-main` is the authoritative state owner:

- boot uses `data-active-view="loader|signin"`;
- the router writes authenticated route names;
- Talk writes `data-talk-mode="text|voice"`;
- leaving Talk clears `data-talk-mode`.

Route CSS must use those attributes for shell/layout state. Route detection through `body:has(...)`, `.app-main:has(...)`, or hidden child DOM is forbidden. Component-internal `:has()` remains allowed where it describes a component's own child state rather than navigation.

### Production split

The production manifest contains:

- `sharedCss`: order-safe tokens and shared foundations;
- `appCss`: initial authenticated app foundations;
- `routeCss`: Today, Learn, Lesson, Talk shell, Practice, Games, Vocab, You, and Onboarding assets;
- `modeCss.talk.text` and `modeCss.talk.voice`: independent Talk implementation assets.

The router loads the route stylesheet before mounting a route. Talk loads and awaits the selected `modeCss` asset before importing/mounting Chat or Voice, disables the previous mode asset, and clears mode state on unmount. The service worker includes route and mode assets in its lazy CSS inventory.

### Selector safeguards

The splitter and strict audit protect against four common production failures:

1. Mixed `:is()`/`:where()` alternatives stay in base app CSS when one alternative is global and another is route-specific. A route token cannot accidentally remove global input, glass, or control foundations.
2. Explicit `[data-talk-mode]` selectors are assigned to the matching Talk mode asset. Ambiguous selectors remain in the safe base asset instead of leaking into the wrong mode.
3. The strict audit rejects unsafe route-ancestor `:has()` selectors and any media rule that restores a two-column Progress layout after the authoritative 720px container rule.
4. Source-aware selector pruning emits a selector only when its meaningful class/id tokens exist in the owned surface corpus; ownership tests prevent route or mode extraction from silently dropping required foundations.

The current strict result reports 11 balanced surface markers, `splitOwnershipPass: true`, no unsafe route-ancestor selectors, and no intermediate Progress conflicts.

## Current Source Metrics

Measured by `npm run audit:css` on 2026-08-08 across a 285-file source corpus:

| Source | Size | Lines | Media blocks / unique | Container queries | Keyframes | `!important` total / necessary | Hardcoded hex | Physical directional props |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| `style.css` | 942.7 KiB | 32,421 | 252 / 72 | 20 | 81 | 116 / 60 | 0 | 9 |
| `course-v3.css` | 40.3 KiB | 1,942 | 12 / 10 | 0 | 0 | 5 / 1 | 0 | 0 |
| `admin.css` | 28.9 KiB | 1,664 | 4 / 4 | 0 | 2 | 2 / 2 | 0 | 2 |
| `design-tokens.css` | 6.7 KiB | 206 | 1 / 1 | 1 | 0 | 5 / 0 | 0 | 0 |
| `tailwind.css` | 2.1 KiB | 53 | 0 / 0 | 0 | 0 | 0 / 0 | 0 | 0 |

Additional source observations:

- no audited stylesheet uses `transition: all`;
- the strict `style.css` budgets allow 72 unique media conditions, 61 necessary `!important` declarations, zero hardcoded consumer colors, and 10 physical directional declarations; the current source is within every limit;
- `style.css` has 13 container owners and 20 container queries;
- the audit currently flags seven apparently unused keyframes: `pp-settle-aura`, `tapRingExpand`, `listenPulse`, `auraShimmer`, `rimSweep`, `celebrateGlow`, and `summarySlideIn`. Treat this as a cleanup candidate, not proof that removal is safe, until generated/dynamic class use is checked.

## Final Production Build Metrics

Source: `dist/performance-budget-report.json`, generated 2026-08-08T20:41:48.043Z. Build ID: `build-fece9d2cab73`. All values below are gzip bytes unless stated otherwise.

### Initial assets

| Asset | Actual | Budget | Result |
| --- | ---: | ---: | --- |
| Shared CSS | 6,550 B | 15,360 B | Pass |
| Public CSS | 29,126 B | 76,800 B | Pass |
| Base learner-app CSS | 40,226 B | 79,872 B | Pass |
| Initial learner CSS delivery | 47,463 B | 61,440 B | Pass |
| App bootstrap JavaScript | 8,723 B | 46,080 B | Pass |

The initial learner figure includes the shared/base learner foundation needed before any lazy route or Talk-mode stylesheet.

### Route CSS

Every route has an individual 20,480 B budget.

| Route asset | Actual | Result |
| --- | ---: | --- |
| Today | 7,462 B | Pass |
| Learn | 3,410 B | Pass |
| Lesson | 3,314 B | Pass |
| Talk shell | 1,314 B | Pass |
| Practice | 6,321 B | Pass |
| Games | 2,972 B | Pass |
| Vocab | 3,015 B | Pass |
| You / Progress / Settings | 5,210 B | Pass |
| Onboarding | 3,405 B | Pass |

### Talk mode CSS

Each mode has an individual 20,480 B budget.

| Mode asset | Actual | Result |
| --- | ---: | --- |
| Talk text / Chat | 10,199 B | Pass |
| Talk Voice | 17,653 B | Pass |

Voice is the closest route/mode asset to its ceiling, with 2,827 B remaining. New Voice styling should consolidate existing rules or move genuinely shared foundations into the correct shared/base asset rather than raising the mode budget reflexively.

### Other enforced build evidence

- Service worker: 26 entries, 161,647 compressed bytes against a 768,000 B budget.
- Landing initial transfer: 222,701 B against 256,000 B; the selected compact locale contributes 9,813 B gzip.
- Signed-out JavaScript requests: 6 against a budget of 7.
- Signed-out transfer: 223,327 B against 256,000 B.
- Route chunks: 110.
- External font audit: pass; no external font files.
- Asset-reference audit: pass; no missing references.

## Verification Evidence

Verified against the current source/build:

- `npm run audit:css` completed and produced the source metrics above.
- `npm run audit:css:strict` passed with no failures, no unsafe route `:has()` selectors, no Progress intermediate conflict, balanced markers, and passing split ownership.
- The final `dist/performance-budget-report.json` records `pass: true` with no failures for build `build-fece9d2cab73`.
- The matching `dist/asset-manifest.json` contains fingerprinted shared/app CSS, all nine route assets, and both `modeCss.talk` assets.

Focused regression evidence from the dashboard modernization:

- CSS contracts: 73/73 passed.
- Learner-view contracts: 211/211 passed.
- Visual and Progress contracts: 51/51 passed.
- The persistent-DOM dashboard fixture passed Talk Voice -> Talk text -> Progress -> Today -> Settings at 320px, 390px, 700px, and 1024px, including Progress-tab separation and real Settings support-card containment.

The responsive fixture is local/no-auth evidence. It proves computed layout and state sequencing in the fixture environment, not successful Firebase authentication, live learner data, production API hydration, or a physical-device session.

## Deferred or Not Yet Proven

- A deployed authenticated production walkthrough with real `/api/me`, plan, curriculum, supporter, and activity data is not established by the local build report.
- Physical iOS Safari, Android Chrome, keyboard/screen-reader combinations, and 200% zoom remain separate device/accessibility evidence.
- The complete long browser matrix should still be run before release when timing permits; focused tests are not a substitute for every route/state combination.
- Learn/Course V3 hero and beta messaging can still consume too much of the first mobile fold. That work belongs in the Course V3 surface rather than another global dashboard override.
- The source stylesheet remains 942.7 KiB with 252 media blocks. Continue bounded, fixture-backed consolidation; do not perform a wholesale cascade/layer rewrite during product work.
- The seven audit-reported unused keyframes require dynamic-use review before deletion.
- Further Web Awesome migration is deliberately deferred. Expand only where a specific native overlay/control has lifecycle or accessibility debt and the production cost is measured.
- A passing local `dist` report is not deployment or cache-propagation proof. Release verification must confirm the deployed manifest/build ID and hashed assets.

## Maintenance Checklist

For future authenticated-dashboard CSS changes:

1. Use semantic `--hy-*`/`--app-*` tokens and existing `.ui-*` primitives before adding route-local literals.
2. Keep route state on `.app-main[data-active-view]`; keep Talk mode on `.app-main[data-talk-mode]`.
3. Do not add route detection through ancestor `:has()` or body mirrors.
4. Put shared foundations in shared/base CSS, route-only rules in the route asset, and Chat/Voice-only rules in the matching Talk mode asset.
5. Preserve mixed functional selectors when they contain global alternatives.
6. Run `npm run audit:css` and `npm run audit:css:strict`.
7. Run the focused CSS, learner-view, visual, and responsive contracts for the touched routes.
8. Run `npm run build`; inspect `dist/asset-manifest.json` and `dist/performance-budget-report.json` rather than assuming the source size predicts production delivery.
9. Verify deployed fingerprinted assets and cache state before calling the change released.

## Recommendation

Keep the current Tailwind v4 + semantic-token + native CSS/container-query architecture. The meaningful modernization is now in place: state-safe selectors, bounded Web Awesome overlays, shared dashboard primitives, and granular route/mode delivery. The next work should be small, measured, and route-owned—especially Course V3 first-fold refinement and Voice-mode budget consolidation—not another styling-stack rewrite.
