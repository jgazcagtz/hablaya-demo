# HablaYa retention, voice and learning audit

Audit date: 2026-09-09. Work started under the 2026-09-08 workspace date.
Base commit: `2d7aacbb2`. Review branch: `codex/retention-voice-2026-09-08`.
Scope: existing dashboard, Voice, Chat, provider use, learning continuity and measurement.
Three independent agents reviewed Voice, dashboard/Chat, and providers/research while the main agent reviewed analytics, learning evidence and browser behavior.

This is a local implementation. No commit, push, deployment, production rollout change, account creation, email or paid inference was performed. Existing unrelated SEO changes, `.gitattributes` and browser artifacts were preserved.

## Current journey and system

| Surface | Current behavior and source | Evidence boundary |
|---|---|---|
| First visit / authentication | Public signup flows into the authenticated app; `app/views/onboarding.js` establishes language, goals and placement context. | Production anonymous Voice URL redirected to the sign-in dialog in Chrome. No learner login was performed. |
| Dashboard | `app/views/home.js` independently hydrates profile, progress and recommendations. `lib/next-action-policy.js` ranks a next action using existing evidence. | Source review; mounted and responsive validation recorded below. |
| Courses / games | Existing course attempts, canonical context, repair activities, practice runs and game routes form the learning progression. | Inspected as entry/return dependencies, not a claim to have played every game or reviewed every course lesson. |
| Chat | `app/views/chat.js` streams `/api/chat`, preserves drafts, maintains shared conversation state and supports saved history and message help. | Mocked API and mounted browser coverage; no live generated tutoring-quality evaluation. |
| Voice capture | `app/views/voice2.js` owns microphone permission, recording, capture epochs, turn controllers, interruption, rearming and cleanup. Realtime STT has a recorded-audio fallback. | Direct lifecycle regressions plus mounted Chrome tests; physical microphones are separate. |
| Voice response | `/api/chat` streams model text; `voiceTurnPipeline.js` and `audio.js` coordinate synthesis lookahead and playback. Captions and durable heard text are distinct. | Mocked-provider and browser evidence; synthetic audio does not establish field latency. |
| Pedagogy | `lib/prompts.js`, `lib/interaction-policy.js` and the server correction ledger provide level scaffolding, goals, assistance actions and timing preferences. | Prompt contract inspection verifies instructions, not model compliance or learning gains. |
| Memory / privacy | `/api/chat` reconstructs canonical history, injects bounded summaries and per-track context; analytics strips transcript/audio/content identifiers. Existing user and language-track boundaries remain in place. | Source and regression coverage; no new raw audio or conversation-memory store. |
| Providers | Live Voice and foreground Chat route to Cerebras; DeepSeek handles background work and caption translation; ElevenLabs supplies speech services. | See the dated provider research document for current official capability/billing evidence and account-access limits. |

Existing standalone prompt categories, roleplay, hints, replay, speech-speed controls, correction summaries and course-linked practice are present. This audit does not treat them as missing features.

## Prioritized implementation

Each item is an independently reviewable change; reverting its files restores the prior behavior without migrating stored learning progress.

| Priority / problem | Evidence | Expected benefit and components | Cost / acceptance / rollback |
|---|---|---|---|
| P1: interrupted fallback transcription can submit later | `voice2.js`: pending `/api/stt` precedes the model turn controller; interrupt originally did not invalidate its capture ownership. A second reproduced race submitted audio when interrupt preceded the recorder's queued stop event. | Cancel obsolete requests, discard pending recordings and prevent stale speech from entering a later turn. Voice capture and interruption lifecycle. | No added calls; avoids downstream generation for cancelled work. Pass late-STT, queued-stop, next-valid-recording and cleanup regressions. Revert lifecycle changes and their tests together. |
| P1: resume Voice loses the saved conversation | `next-action-policy.js`: the text resume href carried `cid`; the Voice action omitted it. Voice hydration lacked generic saved-history restoration. Selecting Chat B while the hash still named A also restored the wrong conversation. | Resume the intended history, language pair and level; preserve the currently selected tutor. Recommendation href, mode-toggle context and Voice hydration. | Reuse bounded authenticated conversation loading. Mounted tests verify cold resume, sidebar B selection and New Chat; native language survives fresh profile loading without weakening entitlement checks. Revert resume changes together. The history API does not return the historical tutor persona. |
| P1: end-session summary is clipped | Mounted mobile Chrome showed the summary inheriting a 72 x 72 portrait container with hidden overflow. Short landscape could hide it completely. | Make session results and all three next-step actions readable and reachable. Scoped `experience.css` summary-mode exceptions. | No API cost. Five start/end cases cover 320px RTL, mobile, tablet, desktop and short landscape, including clipping and button hit tests. Revert the summary-mode CSS and corresponding tests together. |
| P2: session close incorrectly means first completed practice | `app/lib/analytics.js` included `voice2_session_end` in completion milestones; `endSession()` emitted it before server confirmation. Reproduction: an empty session generated one completion. | Emit `voice2_session_completed` after the server confirms `qualified: true`; preserve the close event as lifecycle telemetry. Prevent premature completion UI triggers. | One small event per qualified session, no model calls. Empty/failed closure must emit zero completion milestones; confirmed completion emits one first milestone. Revert registry, producer and consumer together. Historical proxy events remain historical. |
| P2: summary invents pronunciation evidence | `sessionSummary.js` used `Number(null)`, rendering a missing score as 0%; mounted Chrome reproduced 0% after an empty session. `/api/pronunciation` computes transcription alignment and timing, not phoneme accuracy. | Hide absent/invalid scores; label valid values as speaking practice with a localized explanation of the proxy; use a clear Continue action. | No API cost. Validate null, invalid and genuine zero values; retain 16 locales. Revert component and its locale strings together. |
| P2: conflicting A0 Chat instructions | `lib/prompts.js` combined mandatory correction/open questions with native-language beginner scaffolds and inconsistent choice counts. | Preserve a small, supported learner response with consistent corrections and choices. | No extra inference. Validate A0 and higher-level prompt contracts; live quality review remains required. Revert prompt change and tests. |
| P2: caption translation inherits reasoning | `lib/providers.js` disabled DeepSeek V4 thinking only for JSON-schema calls; plain caption translation uses a tight foreground deadline. | Explicit non-thinking translation while retaining existing deeper-analysis behavior. | No new provider or call; expected lower reasoning usage, unmeasured live. Assert outbound payload and unchanged other tasks. Revert task-specific option. |
| P2: D1 and D30 are absent from qualified reporting | `scripts/lib/qualified-acquisition.mjs` read eight days and reported only D7. | Add elapsed-day D1/D30, maturity and Wilson intervals using the existing server qualification ledger. | Read-only report can read up to 31 days of projected receipts instead of eight; no new writes or model calls. Validate boundaries, duplicate receipts, late evidence, cohort stability and privacy. Revert report/test changes; no data migration. |

## Baseline observed in production

Read-only source: existing protected `/api/admin/acquisition-report` through `npm run report:acquisition:production`. The scoped credential stayed in the process environment and authorization header. Export: `output/retention-production-baseline.json`.

Observation clock: `2026-09-09T23:22:30Z`.
Fixed Firebase Auth registration cohort: `[2026-09-06T01:08:01.089Z, 2026-09-06T15:01:56.690Z)`.

| Measure | Actual result | Interpretation |
|---|---|---|
| Registrations in that fixed cohort | 2 | Not the entire user population. |
| Mature 24-hour registrations | 2 | Both activation windows have closed. |
| Qualified practice within 24 hours | 1/2 | 50%, 95% Wilson interval 9.45%-90.55%; too small for product conclusions. |
| Mature D7 activated users | 0 | D7 rate is unavailable, not 0%. |
| D1 / D30 output in deployed report | Absent | Added locally; these results were not obtained from production. |
| Broader Auth registrations | 183 during complete local days Aug 12-Sep 8 | Acquisition volume, not completed learning or retention. |

No complete production denominator was obtained for dashboard-to-practice conversion, successful Voice starts, pipeline latency or full per-session provider cost. Do not claim a measured latency, cost or retention improvement from this work.

## Measurement contract

- New-user activation: at least one server-qualified practice receipt within `[0,24)` elapsed hours from Firebase Auth account creation. Client `first_practice_complete` is a UX proxy, not the source of truth.
- Activated-user repeat practice: another server-qualified receipt in D1 `[24,48)`, D7 `[168,192)`, or D30 `[720,744)` hours from account creation. Count users once per window; include only windows whose end has elapsed. Denominators are activated users with mature windows, not all registrations. These are activated-user repeat rates, not whole-population retention.
- Fixed cohorts: keep `--cohort-start`, `--cohort-end`, `--qualified-since` constant; advance only `--as-of`. Save aggregate snapshots. `recordedAt` excludes late evidence unavailable at the observation time; missing data stays unavailable.
- Returning-user engagement: report qualified sessions per active learner and successful return-to-saved-practice separately from signup activation. Do not merge all returning learners into new-user cohorts.
- Dashboard conversion: use `today_viewed` followed by a real practice start, deduplicated by account and visit in the protected analytics source. A causal visit-level funnel needs a verified visit/join contract; current counters alone cannot establish it.
- Voice success: distinguish connection, transcript commit, first audible audio, confirmed session completion and aborted session. `voice2_session_start`, `voice2_turn_complete`, `voice2_session_completed`, `voice2_session_end`, error and latency events serve different purposes.
- Learning evidence: communicative practice-run completion, correction reuse/self-repair and later retrieval are distinct from time connected, XP and informal CEFR estimates. Existing pronunciation proxy scores must not be promoted to certified proficiency or phonetic assessment.
- Privacy: use existing authenticated first-party events and server receipts; honor current analytics-denial signals. Do not export identifiers, messages or audio to the report or GA4. Existing client milestone markers are not retroactively reset.

## Latency, cost and quality evaluation

Existing stage telemetry in `voice2_latency_summary` and the Voice pipeline distinguishes committed input, provider headers/first token, TTS first byte, first audible sound and microphone rearm. Physical speech end and mobile audio restrictions require device evidence. Intentional thinking time is separate from processing delay.

Before release, collect matched control/candidate sessions across A0/A1, B1 and C1/C2; English/Spanish, one RTL and one CJK pair; fresh and long histories; hints/corrections; permission denial, silence, interruption and provider failure. Use synthetic authored conversations, not user conversation exports. Report p50/p95 with sample counts and failure denominators. Set relative improvement targets only after that baseline exists; earlier repository latency budgets are targets, not measured outcomes.

Count text input/output/reasoning tokens, cache hits, transcription duration, TTS characters or provider credit units, retries and background analysis. The cancellation fix prevents eligible future work but cannot refund already processed STT or synthesis. Caption non-thinking is a configuration change, not proof of cheaper sessions. No additional DeepSeek Pro call is justified for every turn without a blinded quality/cost comparison.

## Product choices and remaining work

| Opportunity | Learner / return mechanism | Reuse / effort / cost | Decision / success measure |
|---|---|---|---|
| Reliable resume and interruption | Any learner; preserve investment in a conversation and control over speaking | Existing history, capture and recommendation flow; small scoped changes; no new model pass | Implement now; resume intended history, zero stale submissions in regression scenarios. |
| Correction-to-retrieval loop | Learners with a prior useful correction; return to use it in a fresh communicative task | Existing correction ledger, vocabulary/SRS, practice runs and next-action policy; medium integration effort; bounded history, avoid a second scoring call | Next candidate after matched tutoring review; measure later correct reuse and task completion, then repeat practice. |
| More tutors / modes | Interview or topic-specific learners | Existing personas and prompt categories can already express many cases; new content review and live language QA required | Defer duplicate personas and disconnected modes. First establish a learner gap; assess task success and perceived relevance, not feature count. |
| Dashboard daily phrase / native gloss | Learners whose UI, native and target languages differ | Current `home.js` contains fixed starter glosses and UI-localized daily phrases; requires a coherent target/native catalog | Open finding. Verify native gloss and target phrase by language pair before expanding content. |
| Deeper pronunciation claims outside Voice summary | Learners using pronunciation activities, grading or progress | Existing endpoint uses STT alignment/timing; broader UI and curriculum contracts need an explicit proxy policy | Open finding. This delivery corrects the Voice summary, not every historic pronunciation label or grading rule. |

Competitor functionality and applied-linguistics evidence are documented in `2026-09-08-provider-research.md`. Product marketing is not proof of retention causality. No streak pressure, reminders, notifications, new avatars or unrelated framework work was added.

## Validation record

### Reproduced before and verified after

| Case | Before | After / evidence type |
|---|---|---|
| Interrupt before queued recorder stop | One unwanted `/api/stt` request | Zero for the interrupted recording; exactly one for the next valid recording. Behavioral regression first failed, then passed. |
| Empty Voice close | One first-practice completion milestone | Zero completion milestones; only server-qualified completion can trigger the Voice milestone. Behavioral analytics tests. |
| Missing score | `null` became a displayed 0% pronunciation score | No score shown; a genuine numeric zero remains valid, with an explicit practice-proxy note. Component tests plus mounted screenshot. |
| Mobile end summary | 72 x 72 portrait container clipped the summary | Full available width (333px in the inspected mobile fixture), content height and all three actions reachable. Real Chrome layout and screenshots. |
| Chat sidebar B with URL still naming A | Mode switch retained stale A | Voice restores B; New Chat removes the old ID and history. Mounted Talk/Chat/Voice with controlled API/auth/audio. |
| Saved native language | Fresh profile could overwrite the saved native language during Connect | Saved German remains German with a Spanish-native profile; entitlement checks still use the fresh profile. Mounted and behavioral tests. |
| Qualified report | D7 only | D1/D7/D30 with explicit maturity, unique users and uncertainty. Local report tests, not deployed metric results. |

### Automated gates

- Full non-browser suite: `npm test -- --maxWorkers=2`, **216 files / 2,394 tests passed**. Log: `output/retention-tests-final.log`.
- Full browser suite: `npm run test:browser -- --maxWorkers=1`, **9 files / 123 passed / 1 skipped**. The skipped acquisition-auth test requires `HABLAYA_AUTH_QA_BASE_URL`; it is not an authenticated-flow success. Log: `output/retention-browser-final.log`.
- Browser coverage includes 16 mounted Voice cases, three saved-conversation Voice/Chat cases, responsive dashboard/Chat/Voice/course/game shells, keyboard and focus, simulated visual-keyboard viewport changes, IME input, 200% text, RTL/CJK, light/dark themes, forced colors, contrast assertions and reduced motion. These are assertion-specific checks, not a blanket accessibility certification.
- `npm run audit:release`: passed toolchain, CSS, strict CSS, i18n, content, access policy and performance audits. All 16 locales pass the visible-key audit. Log: `output/retention-audit-final.log`.
- Focused final recorder ownership and Voice integration verification: **31/31 passed**; included in the full suite above, not additional unique tests.
- The first full-suite attempt had one asset-manifest read failure because this audit ran build and tests concurrently. The completed full rerun above used stable built assets and passed. No application workaround was added for that orchestration error.
- Final post-fix `npm run build`: passed content validation, asset generation and performance budgets, with no missing asset references. Log: `output/retention-build-final.log`.
- Post-build check: generated-asset contracts, recorder ownership and Voice integration, **3 files / 74 tests passed**. These overlap the full suite; they are not extra unique tests. Log: `output/retention-postbuild-final.log`.
- Scoped `git diff --check` passed. Final SHA-256 hashes of the four pre-existing tracked changes match the baseline; no commit, push or deployment was made.

### Artifacts and limits

- Visual evidence: `output/playwright/retention-summary-before.png` and `output/playwright/retention-summary-final.png`. The intermediate `retention-summary-after.png` is before the CSS repair and is not the finished result.
- Local review server: `http://127.0.0.1:3000`. `tests/voice-runtime-fixture.html?lang=es` uses controlled services and is a UI demonstration, not a live tutoring session.
- Browser fixtures exercise actual mounted components, streaming interactions, route transitions, keyboard/focus, visual viewport changes, RTL, text enlargement and reduced motion where asserted. They do not establish real mobile permission prompts, hardware microphones, Bluetooth, Safari/iOS autoplay, regional network behavior or live model response quality.
- Production evidence is limited to the anonymous auth redirect, read-only aggregate report and provider model catalogs. No authenticated learner journey, paid STT/TTS/chat benchmark, invoice reconciliation or post-release retention improvement was proven.
- Preserve existing courses, games, language coverage and account rules. Human course review and deeper pronunciation-label/grade review remain separate release concerns. Do not interpret passing local content checks as human certification.
- Before rollout: complete real-device and teacher-reviewed matched-session checks, then obtain separate production authorization. After rollout: compare fixed mature cohorts and communicative-task/retrieval outcomes; keep low-sample intervals and missing metrics visible. Do not use this local result to claim causal retention gains.
