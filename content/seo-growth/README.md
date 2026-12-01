# Qualified acquisition growth release

The six revisions in `candidates.json` are staged content, not published pages.
The current public article bodies and EN/FR/KO hubs remain in use while the
release is pending. Shared CTA, accessibility, identity and evidence-label
corrections do not claim a new content experiment or human language review.

## Publish only a reviewed selection

1. Record the verified foundation production SHA, Vercel deployment ID, canonical
   alias and verification time in `release.json`. Save a privacy-safe evidence
   artifact under `evidence/` and record its relative `evidencePath` and byte SHA-256.
   The artifact must contain matching `gitSha`, `deploymentId`, `productionAlias`
   and `verifiedAtUtc` fields. A build or a boolean is not production evidence.
2. After seven days of stabilization, collect a complete 28-day baseline. Record
   exact UTC start/end, qualification/classification versions and verification
   time. Its independently saved evidence JSON must match these fields and its
   byte hash. Keep raw analytics/Firebase exports outside the repository; reference
   them from the privacy-safe verification summary. The generator verifies the
   saved artifact bytes and matching metadata, not the truth of an operator's
   external dashboard observations.
3. A real human reviewer reads the selected candidate and its served-context
   preview. Record their name, `kind: human`, native locale, review timestamp,
   decision and the SHA-256 from `growthContentHash(candidateEntry)`. Do not fill
   these fields for an agent, automated check, guessed identity or generic team.
   A changed candidate invalidates its prior review. FR/KO may remain pending
   while a reviewed English selection is released.
4. List only approved exact URLs in `selectedUrls`. Refresh `candidatesHash` with
   `growthContentHash(candidates)`. Record a real release approval time and change
   state to `approved` only after the complete baseline and 36 elapsed days from
   the verified Day 0 timestamp. Seven stabilization days plus 28 baseline days
   leave a one-day release buffer; eligibility uses elapsed UTC time, not a
   calendar-day label or the local midnight.
   This is an operator action; passage of time never publishes content.
5. Run focused tests and generation, inspect the generated diff, and verify the
   approved artifact on the actual production alias after a separately authorized
   release. Preserve the previous version for rollback. The homepage title and
   description remain outside this content release.

Isolated generation is available with `HABLAYA_SEO_OUTPUT_DIR`. It writes generated
pages and the next fingerprint ledger there without changing `index.html`, the
source fingerprint ledger, or Vercel routing. Review candidates as JSON/briefs
until actual approval; do not bypass the gate to create a public preview.

The shared responsive suite checks public pages at 320, 390, 412, 768 and 1366
CSS pixels. Its auth integration case additionally checks the full backdrop,
inner scrolling, native Tab/Escape behavior and 200% text size. It requires the
demo-only emulators and `scripts/seo-emulator-server.mjs` on port 4310; set
`HABLAYA_AUTH_QA_BASE_URL=http://127.0.0.1:4310` when running that case. It is
explicitly skipped in a static-only run because this integration case selects
the isolated auth runtime. Text resizing is not a claim of native browser-zoom
or real-device QA.

## Observed evidence

`observed-evidence.json` deliberately contains no runs. A published run needs a
real timestamp, exact build SHA, operator and affiliation, language/level/mode,
device/browser, original prompt/response, observed correction/retry/continuation,
pass or fail, limitations, consent, and a captured image under `/images/evidence/`.
Include its byte SHA-256. A human review records a hash of the full run excluding
the `review` property. The generator rejects missing files, changed captures,
incomplete records, future dates and fixture capture paths.

The twelve initial sessions and three next-day repeats are planned in
`evidence-protocol.json`; they do not become evidence until actually completed.
Use consenting adult testers and fictional details. A product-flow observation is
not evidence of fluency, certified pronunciation accuracy or comparative superiority.
No public learner aggregate is permitted below the existing 100-user privacy rule.

## Historical experiments

The August baseline and release-experiment snapshot are preserved in `history/`.
The active source records mark that cohort superseded because overlapping changes
and missing exports prevent a clean causal claim. French is not a valid unchanged
control. Keep all old holdout membership and source observations intact.
