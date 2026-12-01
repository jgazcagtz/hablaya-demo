# SEO/GEO foundation non-browser verification

Date: 2026-09-05. Local shared working tree; no deployment proof.

- Initial `npm test`: 192 suites; 190 passed, 2 failed. 2,001 tests passed, 2 failed, 10 skipped. Duration 343.73 seconds. Full output: `seo-growth-non-browser-2026-09-05.log`.
- Failures were the authorized landing copy checksum change, generated CTA expectations that still conflated interface locale with target language, and an editorial-generator setup hook limited to 30 seconds under concurrent load.
- Updated the landing checksum for the approved auth/brand/accessibility markup; independently confirmed homepage title and description still match HEAD. Added explicit localized auth accessibility checks and removal of the unsupported signup-duration promise.
- Generator owner updated CTA expectations and aligned the editorial hook with the existing 120-second non-browser timeout policy.
- Recovery: 9 suites / 107 tests passed, including both previously failed suites and all focused client acquisition suites. Duration 16.89 seconds. Full output: `seo-growth-non-browser-recovery-2026-09-05.log`.

All failures from the 192-suite run were subsequently closed by passing targeted verification. The full command was not rerun after these bounded test-contract changes. Browser/rendered checks and final report corrections are tracked separately by their owners.

## Final refresh repair and combined artifact

- Refresh, saved-history/D7 and Talk lifecycle verification: 4 focused suites / 69 tests passed.
- Real document reload of the actual Talk wrapper and restore/store modules: 1 selected browser test passed, 37 unrelated tests skipped. API responses and Chat/Voice delegates are controlled fixture boundaries. The test verifies the same existing run, GET-only recovery, unchanged consumed-intent lifetime, server A0/language context before delegation, and no request or delegate mount on wrong-account reload.
- `npm run build` and `npm run audit:release` passed for `build-8a1edeb55256`; final performance audit timestamp 2026-09-06T00:01:54.589Z. This supersedes local build `build-9f7914f8baa7`. The sitemap still contains 439 URLs, homepage title/description remain frozen, and the six growth candidates remain held.
- The historical English journey in `playwright/seo-en-foundation-2026-09-05.json` crossed builds and exposed the refresh defect. Its two durable text qualifications have no hotel origin, as recorded in `seo-growth-browser-en-ledger.json`; they do not prove hotel-run completion. Fresh authenticated EN/KO journey results on the combined artifact are separate and were pending when this addendum was written.

## Final measurement correction artifact

- The subsequent English and Korean actual browser journeys on `build-8a1edeb55256` each passed full reload before two real tutor exchanges. Independent anonymous ledgers confirm two qualified pairs attached to one completed A0 public exercise per account. These results are recorded in `playwright/seo-final-en-journey-2026-09-06.json` and `playwright/seo-final-ko-2026-09-06.json`; they do not retroactively change the earlier ordinary-text result.
- The sliding-session availability correction passes 3 suites / 48 tests. The actual REST duplicate-receipt acknowledgment correction passes 3 suites / 45 tests, including installed client wire behavior and immutable replay. These are focused runs, not another execution of the broad suite.
- Final combined `npm run build` and `npm run audit:release` pass on `build-7a6b19ff6857`; the final performance audit timestamp is 2026-09-06T00:41:57.518Z. Practice code is unchanged from the verified 8a journeys.
- The separate fresh 7a signup/reload availability and acknowledgment proof passes. Before/after anonymous reads retain exactly one signup receipt, available context, valid schema/clock bounds and both original clock fingerprints; the final read is at 2026-09-06T00:46:33.156Z. Two real-handler replays return200 with zero writes and the receipt unchanged. Browser queues are empty, relevant responses are200, no409 recurs and the QA harness records no Google Analytics collection requests. See `seo-growth-final-availability-before.json`, `seo-growth-final-availability-after.json` and `seo-growth-final-signup-replay.json`. No production release or Day0 is established by these local checks.

## Client implementation coverage

Current generated and legacy CTAs; target/UI-locale separation; provider aliases with paid-medium precedence; original sanitized attribution; same-ID signup recovery after network failure and reload; no duplicate GA conversion during recovery; account-switch isolation; GPC/DNT denial; matching-provider AI assistance within 30 minutes; existing signup semantics; localized auth strings; public mobile-header behavior.

## Independent report review delivered to the report owner

1. Apply `asOf` to legacy signup and first-practice snapshots too, so top-level legacy daily/segment counts cannot include evidence written after the requested cutoff.
2. Fail closed for missing or invalid attribution timestamps in the new qualified cohort. `NaN > cutoff` currently retains unknown-age context.
3. Derive target-language segments from an eligible receipt available by `asOf`, rather than unconditionally reading the mutable first-receipt document.

The reviewed `[0,24)` activation window, `[168,192)` D7 window, mature-only denominator, unknown-context handling, and explicit unavailable consent-eligible persistence rate are consistent with the selected KPI. No report files were edited by this reviewer.
