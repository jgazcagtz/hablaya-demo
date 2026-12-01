# HablaYa SEO/GEO implementation status

Last updated: 2026-09-06 UTC. This file is the operational handoff for the daily task.

The foundation is live on https://hablaya.cloud.
**Day 0: 2026-09-06T01:08:01.089Z (September 5, 19:08 in Mexico City).**
The initial verified foundation is commit
`aa368e0fc8171a8733b9a3ab74ec9f890ea60715`, Vercel deployment
`dpl_FBt98XpqLubrPzMszVZDckE1jqNT`, client `build-7a6b19ff6857`.
All 48 public production checks pass. The protected aggregate report successfully
read production Firebase Auth and Firestore using its dedicated report token.
Immutable release evidence is in `content/seo-growth/evidence/foundation-release.json`.
Later evidence/documentation commits preserve this original Day0.

### September 6 locale incident

A reported unexpected homepage language exposed an interaction between the new
localized signup links and the existing locale resolver: reading URL `lang`
silently replaced the saved device preference. The same URL could also undo a
later explicit picker choice. The correction separates navigation language from
the saved preference, carries display language through authentication and app
reloads, and preserves legacy practice target parameters. Existing saved choices
are retained; affected visitors can select their preferred interface language
once in the language picker. The user's specific stored preference could not be
read because the browser connection timed out.

The correction's local artifact is `build-ed69bf9185c9`. Four focused suites
passed38 tests, a separate five-suite regression run passed114 tests, and both
rendered locale cases passed in an isolated Chrome profile. Build, release audit
and exact compiled-resolver checks pass. See
`output/seo-locale-regression-2026-09-06.json` for the observed flows and limits.

The locale repair was verified in production at `2026-09-06T02:14:51.736Z`:
commit `7617fdac929c5ee67c51eec7933a93b77abda4d6`, deployment
`dpl_24vGEYp5ZDtVyPpyfQpp6ZnYeUMo`, with all 48 public checks passing.
The September 6 heartbeat independently reconfirmed that same production identity.

Treat the production verification of this correction as the earliest start of
the seven consecutive healthy days; do not count the interrupted period toward
baseline eligibility. The original Day0 and foundation evidence remain immutable.
The growth content and homepage experiment gates remain closed.

### September 6 first partial health observation

At `2026-09-06T15:01:56.690Z`, the fixed Auth registration cohort from Day0
contained two registrations, both attributed to Organic Search. Independent
availability receipts and signup attribution were present for 2/2 permitted
available contexts: 100%, 95% Wilson interval 34.24%–100%. There were no unavailable
or unobserved contexts in this two-registration sample. Neither 24-hour window
had matured; activation and D7 rates remain unavailable, not zero.

Read-only Firestore count queries at 15:09:16Z found three qualified practice
receipts across all accounts, zero pending qualification receipts and zero
pending message persists. Receipt count is not unique or newly activated users;
empty queues describe that instant and do not establish uninterrupted delivery.
The report and ledger snapshots are in `health/2026-09-06-acquisition.json` and
`health/2026-09-06-ledger.json`. This is stabilization evidence, not a baseline
or a growth result. Fewer than 24 hours had elapsed after the locale repair, so
zero complete consecutive healthy days can yet be credited.

The starting production/source checkout was main at
`32aa341077410d2a0b624d7a3cf5cff2cd7cb3b0`.

## Implemented foundation

- Shared, versioned acquisition classification; current and legacy generated CTA
  recognition; acknowledged signup delivery with bounded session recovery.
- Display language remains independent of learning target. Existing account
  target, native language and placement override incoming practice preferences.
- Allowlisted public exercise registry; 24-hour, account-bound pending intent;
  deterministic retries; text fallback and saved-conversation return actions.
- Server-owned `qualified_practice_v1` receipts and first-qualified milestone.
  Text requires a durable completed learner/tutor exchange. Voice uses existing
  server evidence and nonzero turns. An atomic outbox supports reconciliation.
  The milestone preserves the first recorded qualifying receipt immutably;
  reporting uses the earliest valid receipt by evidence time. An earlier receipt
  delivered late can repair activation totals without rewriting that milestone.
- Reproducible aggregate reporting with Auth registration clocks, mature24h/D7
  cohorts, Wilson intervals, source/landing/locale/device/target segments, known
  Ask AI returns, explicit unavailable attribution, and no personal identifiers.
- Shared CTA contrast, truthful account/access copy, HablaYa/LearnWG entity
  separation, and viewport-covering auth modal with an internally scrolling form.

## Verified external cleanup

The additive Firestore rules compiled and deployed to `hablaya-79760` on
2026-09-05, verified at23:18:53Z. Rule SHA256:
`710bd67818937740b1ecb572156e5714156fda94eb333c3785041a059dbb708a`.
The verified application release above completes the foundation release.

The erroneous `https://hablaya.cloud/` HTML sitemap submission was removed from
Google Search Console. A subsequent live check on2026-09-05 showed exactly one
submission: `https://hablaya.cloud/sitemap.xml`, status **Correcto**,439 discovered
pages, last read2026-08-30. No canonical pages were removed or mass-submitted.

## Staged, not published

`content/seo-growth/candidates.json` contains the six approved existing URL
candidates. `release.json` remains pending with verified foundation evidence,
no reviewer approvals and no baseline evidence. Current public article/hub copy remains active
apart from factual routing, attribution, accessibility and evidence-label repairs.
The homepage title and description remain fixed. French is not an unchanged
control in the future content package; the old experiment records are preserved.
The exact future description and conditional Day64 rules are recorded separately
in `content/seo-growth/homepage-description-experiment.json` and do not alter HTML.

See [review packet](REVIEW-PACKET.md), [evidence protocol](EVIDENCE-RECORDING-PACKET.md),
[GEO protocol](GEO-BENCHMARK-PACKET.md), and the six destination-specific submission
drafts in this directory. No outreach has been sent. Human review remains required
for the selected English growth copy; French and Korean require native human
approval. No observed voice or learner research evidence has been invented.

## Current verification evidence

- Broad non-browser run:192 suites,2 initial failing suites and2001 passing tests;
  bounded recovery rerun passed9 suites/107 tests and closed those failures.
- Protected reporting and acquisition dimensions:5 suites/88 tests pass after
  historical-cutoff, AI-assistance provenance, fixed registration-window,
  strict calendar-date and export allowlist repairs. Arbitrary client labels
  and unknown URL paths are bucketed; no raw identifiers are exported.
- Server qualification/public practice:15 unique focused suites/162 tests passed
  before the final deletion/export integration review.
- Foundation public-page checks pass320,390,412,768 and1366px; desktop navigation
  regression also passes1440px. These responsive checks preceded the final
  availability and refresh repairs. Build and release audits pass performance,
  asset-reference, CSS,16-language i18n/content and access-policy checks.
- Actual auth backdrop scrolling, keyboard Tab/Escape and200% text-resize tests
  pass at the five target widths. This is not native browser zoom or a physical device.
- Final foundation build before the locale repair: `build-7a6b19ff6857`, including refresh recovery,
  the sliding-session availability correction and REST receipt acknowledgment.
  It supersedes `build-8a1edeb55256` and `build-9f7914f8baa7`.
  `npm run build` and `npm run audit:release` both passed; the final performance
  audit was generated at2026-09-06T00:41:57.518Z. Generated homepage title/description remain frozen,
  the sitemap contains439 URLs, and all six growth candidates remain held.
  The final build changes measurement only relative to the EN/KO practice proof
  on `build-8a1edeb55256`; the verified practice behavior is unchanged. The fresh
  signup/reload availability and acknowledgment check on the new artifact passes.
- Sliding-session availability correction:3 suites/48 tests pass, including a
  renewed nine-minute session and the separate fixed30-minute retry marker.
- REST acknowledgment correction:3 suites/45 tests pass, including the actual
  installed Firestore REST client's duplicate409 response, immutable signup
  replay200, availability create races, and generic503 for other/private errors.
  These are focused additions; no second broad-suite run is claimed.
- Fresh signup/reload measurement proof on `build-7a6b19ff6857` passes. Anonymous
  server reads before and after reload show exactly one signup receipt, available
  context with the correct schema recorded within30 minutes of Auth, and unchanged
  original signup/availability clock fingerprints. The final read was at
  2026-09-06T00:46:33.156Z; see `output/seo-growth-final-availability-before.json`
  and `output/seo-growth-final-availability-after.json`. Two actual handler replays
  return200 with zero writes and preserve the original receipt; see
  `output/seo-growth-final-signup-replay.json`. The actual browser reports empty
  retry queues, all relevant responses200, no409 and no Google Analytics collection
  requests under the isolated harness. This remains local emulator evidence.
- Refresh/D7 client checks pass4 suites/69 tests. A separate real-document-reload
  browser fixture passes1 selected test (37 unrelated tests skipped): the fresh
  Talk module restores the same existing run before delegation using GET only,
  preserves its original session lifetime, applies server A0/language context,
  and blocks a wrong-account reload without mounting or issuing a request.
  The fixture uses controlled API/delegate boundaries; authenticated whole-journey
  results are recorded separately below.
- Isolated Firebase project: `demo-hablaya-seo`, Auth9099, Firestore8085. Real API
  handlers and actual model calls are exercised by the local harness. This is
  not authenticated production, physical-device or external Google OAuth proof.
- English, French and Korean real-provider API cases pass registration, trusted
  practice creation, durable qualification, replay and client-write-denial checks.
  The initial Korean Auth Emulator token-revocation failure remains recorded;
  a fresh isolated Korean run passes in `output/seo-growth-isolated-qa-ko.json`.
- Actual generated EN hotel CTA -> email signup -> onboarding preserved the
  exercise, display language and target. Onboarding then exposed a real missing
  scenario-definition contract in the practice card. It is repaired; focused tests
  and actual EN/FR/KO handoff component browser tests pass. The preserved English
  journey now shows the promised hotel exercise on Today and launches voice with
  account placement A0. Microphone permission is denied in the browser. Continue
  in chat succeeded after the existing API wrapper refreshed a token following
  one401: anonymous server inspection confirmed the voice run superseded and the
  matching text run started with the same hotel origin and A0 level. No exercise
  loss or client fallback defect was found in the mode switch. A later hard reload
  exposed a separate missing run-hydration path: two real tutor exchanges persisted
  and qualified as ordinary text, but did not advance the hotel run. That refresh
  repair now passes the69 focused tests and real document-reload fixture above.
  Those earlier two qualifications remain ordinary-text evidence, not hotel-run
  completion evidence.
- Fresh English email signup and hotel practice on `build-8a1edeb55256` now pass
  the actual generated CTA, A0 placement, full document reload before the first
  turn, authenticated recovery of the existing run, and two real tutor exchanges.
  Anonymous server inspection confirms two durable hotel-bound pairs and the
  same one completed A0 run; only one practice-creation POST occurred. See
  `output/playwright/seo-final-en-journey-2026-09-06.json` and its linked ledgers.
  This is isolated Auth/Firestore emulator plus real-provider evidence. It is
  not production, external Google OAuth or physical-microphone evidence. The
  fresh signup check of the final availability/acknowledgment corrections remains
  separate from this verified practice journey.
- Fresh Korean Google-provider Auth Emulator signup and restaurant practice on
  `build-8a1edeb55256` also pass the generated CTA, Korean locale/target, A0 roadmap,
  full reload, existing-run GET200 and two actual tutor exchanges. Independent
  anonymous server inspection confirms two durable restaurant-bound qualified
  pairs and one completed A0 run, with no pending qualification queue/reference.
  See `output/playwright/seo-final-ko-2026-09-06.json` and its linked ledger.
  This is emulator Google-provider UI, not real Google OAuth. Availability on
  this historical artifact was unavailable; the corrected measurement path is
  verified separately by the fresh signup on `build-7a6b19ff6857` described above.
- The new global outbox now uses atomic external references for account deletion
  and cleanup. Receipt/export inventory v5 and six suites/76 tests pass. An
  independent second review closed this privacy finding.

Raw local test logs are under `output/seo-growth-*`. The aggregate real-handler
result is `output/seo-growth-isolated-qa.json` when the full run finishes. Browser
sessions and raw network data remain local and are excluded from Git/deployment.

QA isolation note: the initial localhost browser run attempted real Google
Analytics requests (one tag-script and four collection resources observed in the
Korean case). Ingestion was not verified. The local harness now uses a verified
CSP to block those hosts while retaining demo `/api/track`; three focused tests
pass. Existing browser documents must reload after its restart. Treat2026-09-05 localhost
GA traffic as QA and filter analytics by the production hostname. Firebase QA
registrations/qualification are in the demo project and never enter production
Auth cohorts. These isolated runs predate Day0 and do not enter the new baseline.

## GEO measurement status

The first benchmark attempt contains24 day-one slots:2 completed English discovery
answers,6 Copilot login-gated runs, and16 unsubmitted/transport-blocked runs.
The two completed responses contained no HablaYa mention. They do not establish
a zero-mention24-response result. Google citation URL fidelity is explicitly
incomplete. Raw evidence and limitations are preserved in
`benchmark-results/2026-09-05-d0/`.

The September 6 D+1 attempt recorded seven complete answers: all six Google AI
Mode rows and ChatGPT's English discovery row. Twelve slots were unavailable
behind observed Perplexity/Copilot login gates. Five ChatGPT rows remain pending:
two were submitted but their answers could not be captured after repeated browser
transport failures; three were not submitted. Preserve the original submission
clocks when recovering those two conversations; later submissions need their
actual date and must not be backdated into this panel.

Across the seven captured D+1 answers, HablaYa had zero answer-body mentions,
zero visible inline citations and one related-source card for the English
pronunciation guide in Google AI Mode. The card is not a recommendation, and no
HablaYa access claim was available to assess. Only one completed row matches
across dates (Google English discovery); neither answer mentions HablaYa. This
does not establish a citation increase or acquisition impact. Prompt reviews
remain pending, Google model IDs were undisclosed, and the completed ChatGPT
response used 6 Pro while the two uncaptured submissions used GPT-5.6 Sol with
Search. See `benchmark-results/2026-09-06-d1/summary.json` for exact denominators,
full captured answer regions, visible URLs and recovery metadata. The 28-day
repeat remains due; record actual dates and compare only comparable rows.

## Follow-up and release rules

The daily09:00 thread heartbeat `hablaya-90-day-activation-plan` is active. It must
remain quiet without actionable change. It reads this status and the release
manifest before proceeding, and does not invent a release date or review.

1. Preserve the initial foundation evidence and Day0 above. The deployment SHA,
   alias, served assets, production course-cache policy, unauthorized report
   rejection and authorized aggregate report have been verified. Do not reset
   Day0 when saving metadata or making a later repair; annotate any interruption
   and restart the consecutive healthy-day count when appropriate.
2. Observe seven consecutive healthy days. The≥95% attribution requirement uses
   independent, versioned new-signup availability receipts from the existing
   post-signin bootstrap, compared with the separate signup-attribution receipt.
   DNT/GPC and disallowed sessions omit this optional receipt. Report observed
   available context, unavailable context and unobserved registrations separately,
   with observation coverage and Wilson intervals. The persistence rate among
   observed available contexts must never be extrapolated to unobserved sessions.
   Missing context is not evidence of denied consent or direct traffic.
3. Collect28 complete baseline days; retain immutable aggregate report snapshots.
   Stage human-reviewed copy and authentic12-session/3-follow-up evidence.
4. Content publication requires real foundation/baseline artifacts and matching
   hashes, human reviews, explicit selection/approval and at least36 elapsed days
   after verified Day0. A late locale gets its own observation window.
5. After the content observation, consider the description-only test on Day64
   only if usable; preserve the approved title/hero. Do not overlap experiments.
6. Report mature rates and95% Wilson intervals weekly. Fewer than20 qualified
   users in either period means extend observation, not statistical power. Keep
   uncertain promising changes under observation up to56 days; follow the
   approved deterioration and immediate-correctness rollback rules.

Run the aggregate report through the protected read-only server endpoint. This
keeps the non-exportable Firebase private key inside Vercel. The wrapper prefers
the server-only `ACQUISITION_REPORT_SECRET`, sent only as an HTTPS authorization
header to `GET /api/admin/acquisition-report`; this token grants aggregate reads
only. Existing `CRON_SECRET` authorization remains a compatibility fallback.
Use a distinct report token in the production environment, without a `PUBLIC_`
prefix. An encrypted, exportable Vercel variable lets `vercel env run` provide
this scoped token transiently to the command without an environment file or
exporting the protected cron or Firebase credentials:

```powershell
npm run report:acquisition:production -- --days=28 --tz=America/Mexico_City --as-of=<ISO-timestamp> --qualified-since=<verified-Day0-ISO>
```

Use `--qualified-since=2026-09-06T01:08:01.089Z`. Historical
client events remain separate and cannot establish the new baseline. Production
credential names are configured in Vercel; its sensitive private key intentionally
cannot be exported. The preview configuration shares production Firebase and is
not the isolated test environment. The command is operational in production.
`output/seo-growth-production-report-check.json` is a plumbing check made just
before Day0, with a provisional measurement cutoff; it is not baseline evidence.
It returned one historical registration with attribution and no eligible mature
qualified cohort. No growth or activation-rate conclusion follows from that check.

For baseline/content comparisons, supply paired `--cohort-start=<ISO>` and
`--cohort-end=<ISO>` (end exclusive, at most90 elapsed days). These fix the Auth
registration cohort independently of `--as-of`, so the same cohort can be read
after24-hour and D7 outcomes mature. The legacy complete-calendar-day summary
still follows `--days`; the qualified section explicitly labels its own window.
Full-window activation matures at end+24h; D7 at end+192h. Save dated aggregate
JSON artifacts and their hashes; an as-of query is not an immutable database snapshot.
