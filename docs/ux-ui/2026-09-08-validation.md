# HablaYa UX/UI implementation and validation

This local delivery implements the prioritized plan in [the consolidated audit](2026-09-08-audit-plan.md). It preserves native HTML/CSS/ES modules, Tailwind v4, existing content, authentication/provider boundaries, and the separate Course/Experience release gates. No new dependency, commit, push or deployment was introduced.

## Changes delivered

| Package | Actual behavior | Main files |
|---|---|---|
| Learning integrity | Per-exercise drafts/selections/focus survive redraw and recovery. Feedback stays on the answered exercise until Continue, including final feedback before Finish. Completion exposes one ranked primary action. Late responses cannot update another attempt. | `app/views/lesson.js` |
| Onboarding | Placement checkpoints are tied to their target language. Changing target invalidates the previous assessment. A0 resume and asynchronous outcomes respect the current view and language. | `app/views/onboarding.js`, `app/components/langPicker.js` |
| Keyboard word explanations | One word tab stop per message; arrows/Home/End explore words; Enter/Space opens the explanation. Dialog focus, Escape/Tab behavior and return focus are managed. A stale request cannot replace a newer explanation. Instructions translated in all 16 supported locales. | `app/lib/wordTokenizer.js`, `app/components/wordPopover.js`, `messageBubble.js`, `app/views/chat.js`, `i18n/*.json` |
| Shared responsive layout | Public section padding no longer accumulates in learner sections. Today/Progress widths fit their parent, including ordinary desktop scrollbars at narrow widths. Learn orientation and Practice missions use less incidental spacing. | `style.css`, `course-v3.css` |
| Café | Topic/header wrapping, at least 96px of independently scrolling transcript, and reachable composer actions at small widths/short heights. Enlarged text may grow the page instead of collapsing or overlapping the transcript. | `style.css` |
| Typography and color | Readable caption/label tokens, semantic success/warning/error text, stronger next-theme field borders, consistent next primary actions, and a darker default-dark action color for white text. | `design-tokens.css`, `style.css`, `course-v3.css`, `experience.css` |
| Motion and feedback | Combined OS/app reduced-motion preference updates mounted components. Focused/unzoomed visual viewport sizing handles simulated keyboards. Native menus reposition on viewport change. Toast bursts retain actionable/persistent/focused notices and retire stale timers. | `app/lib/motionPreference.js`, `motion.js`, `nativeOverlay.js`, `app/components/composer.js`, `cinemaStage.js`, `personaPortrait.js`, `toast.js` |
| Consistency and delivery | Earned rewards use the established button class. Talk intent preloads mode CSS without activating its cascade; mount still owns stylesheet readiness/errors. | `app/views/home.js`, `app/views/talk.js` |

The CSS changes refine source owners and existing tokens rather than adding another override file. The new motion helper replaces repeated preference logic. Tests protect behavioral failures in actual mounted components, alongside production-split layout fixtures.

Supporting files changed: `scripts/run-test-group.mjs`; `tests/course-v3-views.test.js`, `onboarding-contracts.test.js`, `motion-native.test.js`, `frontend-chat-runtime.test.js`, `frontend-responsive-render.test.js`, `native-overlay-fixture.html`, `helpers/chat-browser.js`, and `stubs/chat-runtime.js`. New regression files: `tests/lesson-runtime.test.js`, `lesson-runtime-fixture.html`, `lesson-runtime-stub.js`, `frontend-learning-accessibility.test.js`, `onboarding-runtime-fixture.html`, `stubs/onboarding-runtime.js`, `frontend-cafe-layout.test.js`, `cafe-layout-fixture.html`, and `frontend-ux-polish.test.js`. Paths after the first `tests/` in each list share that directory. Locale changes are one new word-navigation instruction in each of `ar/de/en/es/fr/hi/id/it/ja/ko/nl/pl/pt/ru/tr/zh.json`.

## Before and after evidence

Baseline is the production asset set found at the start of the audit, `build-f2430112b575`; the final local build is `build-a1b8dcf7ff49`. This is an artifact comparison, not a claim that either was deployed. Baseline Git was `3f4eae907687e8fe77691e4163f4106f5287094e` on `main`.

| Measurement | Before | After | Meaning |
|---|---:|---:|---|
| Lesson content width at a 390px desktop-emulated viewport with a 15px scrollbar | 255px | 327px | 72px / 28.2% more useful reading and answer width |
| Today containment at that viewport | Child right edge 386px, main right edge 375px | Fits inside the main container | Removes inner clipping missed by document-only overflow checks |
| Initial learner CSS, gzip | 52,175 bytes | 52,296 bytes | +121 bytes / 0.23%; within the 61,440-byte budget |
| Talk Text / Voice static JS dependency requests | 44 / 40 | 44 / 40 | No request-count increase |
| Talk Text JavaScript, gzip | 182,189 bytes | 184,209 bytes | +2,020 bytes; within the 225,280-byte budget |
| Talk Voice JavaScript, gzip | 204,708 bytes | 206,315 bytes | +1,607 bytes; within the 225,280-byte budget |
| External font stylesheet requests | 0 | 0 | Existing local font strategy preserved |

Screenshots: `output/playwright/ux-dist-before-*.png` and `ux-dist-after-*.png` cover Today mobile/desktop, Learn, Lesson and Practice. Budget artifacts: `output/playwright/ux-performance-before.json` and `ux-performance-after.json`. These are synthetic learner fixtures using production CSS, with local configuration limitations visible where applicable.

Static transfer budgets are measured compressed bytes, not user-perceived latency. The repository's INP/LCP/CLS thresholds remain targets; no field or physical-device performance improvement is claimed.

## Validation record

| Check | Result / evidence |
|---|---|
| `npm test -- --maxWorkers=2` | **213 files, 2,337 tests passed**, 316.06 seconds. `output/ux-tests-sequential.log` |
| `npm run audit:release` | Passed toolchain freshness, CSS, strict CSS ownership, i18n (16 locales / 1,313 learner-visible keys), content structure, access policy and shipped performance budgets. `output/ux-audit-final.log` |
| `npm run build` | Passed content structure, production bundling and all asset/startup budgets; final local build `build-a1b8dcf7ff49`. `output/ux-build-final.log` |
| `npm run test:browser -- --maxWorkers=1 --reporter=verbose` | All eight files executed: **112 passed, 3 initial-position assertions failed, 1 authentication case skipped**, 968.82 seconds. Follow-up below resolves the three assertions. `output/ux-browser-sequential.log` |
| `npx vitest run tests/frontend-responsive-render.test.js -t "Games arcade\|Practice and Vocab\|You progress" --maxWorkers=1 --reporter=verbose` | **3 passed**, preserving all 46 original viewport/theme combinations, 85.97 seconds. These replace the three failed initial-position assertions above. `output/ux-browser-reachability.log` |
| JavaScript syntax and whitespace | 23 changed/new production and shared test modules checked with `node --check`; `git diff --check` passed. New focused fixtures/tests also received syntax checks. |
| Standalone lint/typecheck | No such package scripts exist. Repository audits and the production esbuild build are the available checks; no standalone lint/typecheck success is claimed. |

Earlier focused checks established lesson, onboarding, word explanation, Chat, motion, and Café behavior. Issues caught and repaired during validation included a toast/i18n import dependency in Node, a higher-specificity mobile font override, collapsed Café transcript rows, and word-navigation events bubbling into message navigation. A stale A0 error callback also received a view/target guard and a focused regression case.

The three broad-browser failures above were test-contract problems, not inaccessible controls: after scrolling, the same Practice, Games and Progress targets were inside the usable viewport and hit-testable. The existing main container retained its 90px end padding. The updated assertions retain all original widths and content/target checks, then verify every relevant rendered action plus the final visible action after scrolling, focus where enabled, bounds against the fixed bars, and center hit testing. No CSS was padded to satisfy incidental first-screen coordinates. Collapsed disclosure children are excluded using actual visibility, and disabled game answers are checked for visibility without expecting focus.

Final coverage is **2,337 general tests and 115 distinct browser cases verified**, with **one real-authentication case not run**. The browser total combines the full run's 112 passes with the three corrected targeted reruns; it is not a claim that the original full command exited green. Only those three tests changed after the full browser run, and production code/assets did not change afterward.

| Journey / surface | Browser evidence and boundaries |
|---|---|
| Public entry and navigation | Production CSS, 16 locales, RTL, responsive menus, persisted locale choice, public exercise reload and handoff. Real authenticated acquisition test requires `HABLAYA_AUTH_QA_BASE_URL` and was skipped. |
| Onboarding and word explanations | Eight mounted cases: selected-language semantics/focus, target change and resume, explicit A0, stale success/error callbacks, Enter/Space/arrows/Home/End, dialog Tab/Escape/focus return and failed/stale explanation. Auth/API are fixture adapters. |
| Lessons | Ten mounted cases: text/choice/pairs/order drafts, hints/audio, grading lock, provider error/retry, final feedback, next action, attempt isolation and reduced motion. Existing course tests and production-rendered lesson states also passed. |
| Chat | Fifteen mounted cases: localized actions, IME, streaming drafts/scroll, stale requests, history search, both gates, preference changes, simulated keyboard/zoom, menu reposition and persistent/localized toasts. |
| Voice | Eleven mounted controls/caption cases plus four timing/stream cases; Japanese/Arabic, simulated PTT/cancellation, repeat/interrupt/help, timing fallback and truncated streams. No physical microphone or live provider proof. |
| Café | Twenty layout/control cases: four sizes, both themes, RTL, 80-character topics, 200% text, loading/error slots, scrollable transcript and reachable input/Send/Retry. |
| Shared styling | Seven new browser cases across five viewports and both gates/themes, including parent containment with desktop scrollbars, enlarged text, semantic status contrast and inactive mode-CSS prefetch. Existing broad checks include forced colors, drawers/dialogs, Practice, Vocab, Progress, admin and public route isolation. |

Screenshots were captured through Playwright CLI and visually compared; regression assertions use the repository's Chrome/CDP fixtures. Desktop/mobile emulation does not reproduce physical browser chrome or assistive-technology behavior.

The machine has 16GB RAM. An unconstrained test launch and a later concurrent run exhausted available resources; timed-out runs are retained as diagnostic logs, not counted as passing. The test-group runner accepts forwarded worker limits without removing test files. Verification uses bounded concurrency.

## Remaining limitations and next work

| Item | Impact / next action |
|---|---|
| Agent availability | Eight independent agents ran before the tool rejected a ninth. Performance and benchmarking were separate additional passes: ten audit areas, not ten independent agents. |
| Authenticated services and physical devices | Fixtures and local Chrome do not prove Firebase persistence, live grading/AI, microphone permission/recovery, Safari, Android/iOS keyboards or screen-reader output. Validate these on an authorized authenticated staging account and physical devices before release. |
| Experience cohort | Default and next rendering are tested; server cohort activation is unchanged. This work does not enable the next experience in production. |
| Mixed/mastery session resume (F1) | Route exit can still lose unfinished session work. Implement a user/language/attempt-bound checkpoint only after confirming server retrieval and expiry contracts. |
| Streaming Markdown (P2) | Whole-content rendering remains. Profile long provider replies before changing incremental parsing and word-tokenization timing. |
| Deep Voice CSS ownership (D3) | Some legacy selectors remain. Refactor gradually with full Voice regression coverage. |
| Teaching hierarchy (H2) | Incidental spacing reduced; guidance remains. Any disclosure/removal needs pedagogical review. |
| Accessibility scope | Keyboard, contrast, reflow, targets and reduced-motion checks cover the changed paths. This is not a WCAG conformance certification or a completed assistive-technology audit. |

Existing `.gitattributes` and SEO changes were left in place and excluded from this work. Generated build output is reproducible with `npm run build`. To reverse this delivery, revert only the implementation/test/document paths listed here after reviewing the working diff; do not reset the entire dirty worktree.
