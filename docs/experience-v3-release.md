# HABLAYA experience v3

Local implementation of the approved Voice, Chat, performance and coordinated
design plan. Production activation is deliberately **off by default**. Existing
vanilla JavaScript, esbuild, Firebase and Vercel architecture is retained.

## Release ownership

`HABLAYA_EXPERIENCE_V3_ENABLED=true` enables the coordinated release. The optional
`HABLAYA_EXPERIENCE_V3_ROLLOUT_PERCENT` selects a stable UID cohort (0–100); it
defaults to 100 only when the explicit enable flag is set. An invalid percentage
fails closed. Client design assignment and server Voice V2/policy assignment use
the same function in `lib/experience-release.js`. There is no language-specific
rollout: every assigned learner gets the complete supported language set.

Public landing/sign-in styling follows the global enable flag. Authenticated
styling is assigned after auth resolves, so another account does not inherit a
previous account's cohort. The cohort is a presentation/rollout choice, never an
authorization grant. Server entitlements, quotas and language access still apply.
The existing Voice V2 flags remain available for the prior experience and retain
their earlier assignment behavior when this release is off.

The new cohort uses **Flash REST streaming**, including alignment and synthesis
lookahead. Direct ElevenLabs TTS WebSocket tokens cannot enforce HABLAYA's daily
character quota, so the status/token endpoints disable that optional transport
for this release, even when the older separate WebSocket flag is enabled. Do not
enable it for the new cohort until equivalent server-controlled metering exists.

Use these flags only in a local or authorized preview environment during QA.
Production activation remains off. Publishing the code does not authorize
bypassing the device, provider, language-review or staged-activation gates.

## Implementation map

| Owner | Result |
|---|---|
| `lib/interaction-policy.js` | Version 1 defaults for all 16 languages and A0–C2; bounded observed timing signals and explicit assistance actions |
| `lib/voice-preferences.js`, `api/me.js`, `lib/languageTracks.js` | Validated per-track speech speed, thinking time and input mode; comfort saves do not change assessment or mark course plans stale |
| `app/views/voice2.js`, `voiceActivity.js`, `realtimeStt.js` | Session/capture/turn ownership, guarded sustained speech interruption, bounded pre-roll, explicit PTT and tap fallback, comfort controls and recovery |
| `voiceTurnPipeline.js`, `audio.js`, `lib/elevenlabs.js` | Lookahead playback, Flash synthesis and real speed, heard-content accounting, persistence separated from mic rearming |
| `captionStream.js`, `captionTokens.js`, `cinemaStage.js` | Stable token/highlight nodes, bilingual captions and a compact portrait with no cinematic animation loops |
| `chat.js`, `chatOperations.js`, `conversationList.js`, `composer.js` | Superseded request cancellation, scoped response guards, IME-safe input, draft preservation, direct selectors, frame-batched streaming and explicit follow-scroll |
| `api/message-help.js`, `lib/message-help.js`, `messageHelp.js` | Stateless role-appropriate help; action-specific output validation; over-4,000-character input rejection; no conversation or learning-credit writes |
| `router.js`, `talk.js`, `assetManifest.js`, `home.js` | Concurrent route assets, prepared view transitions, immediate shells and independent dashboard hydration |
| `learnerProfileCache.js`, `profilePrefs.js`, `app/api.js` | Shared 30-second in-memory profile snapshot, inflight deduplication and auth/profile/track/placement/entitlement invalidation |
| `nativeOverlay.js`, `uiPrimitives.js`, `boot.js` | Usable native menus/dialogs before optional component enhancement; bounded observer work that excludes live transcript trees |
| `vitals.js`, `lib/analytics-events.js`, `scripts/audit-performance.mjs` | Fractional CLS, explicit metric dimensions, interaction and Voice stage timing, locale fallback and authenticated-route asset budgets |
| `design-tokens.css`, `experience.css`, `index.html` | Shared responsive light/dark design, focused Voice/Chat, learner surfaces and matching landing/sign-in with a localized Voice preview |

Comfort defaults: A0–A1 1,100 ms / 0.85 speed; A2–B1 800 ms / 0.92;
B2–C2 550 ms / 1.0. Explicit speed is bounded to 0.7–1.2; thinking time to
300–3,000 ms. Null restores the level default. These are starting settings and
are independent of assessed CEFR/course progress. Speech recognition is not
pronunciation scoring. Repeated pauses can affect scaffolding only when capture
actually supplies timing evidence.

Hands-free interruption fails closed when echo cancellation or output monitoring
is unavailable, and retains the visible tap/PTT alternatives. Acoustic gating is
a conservative heuristic that still requires speaker/headphone/Bluetooth testing.
The conversational prompt requests spoken words for dates, numbers, amounts and
currencies before synthesis, following the low-latency approach in the
[ElevenLabs model guidance](https://elevenlabs.io/docs/overview/models). Prompt
compliance and pronunciation must still be reviewed in all language scenarios.
Generated text and heard text remain distinct, including interrupted responses.
Repeat uses heard content; auxiliary Help does not award a learner practice turn.

## Local verification

Verified locally on 2026-09-07 against uncommitted changes based on
`7617fdac9`. The production build identifier is **`build-f2430112b575`**.
Both built HTML shells retain the release-off default. This build identifier
does not identify a committed or deployed release.

| Check | Observed result |
|---|---|
| `npm run build` | Pass; hashed references and expanded asset budgets pass |
| `npm run audit:release` | All seven audits pass, including 16 locales and 1,312 learner-visible localization keys |
| `npm test` | 2,334 pass; two existing SEO contract failures described below |
| Mounted Chat, Voice and timestamp-alignment Chrome tests | 25/25 pass on the final sources |
| Broader responsive browser coverage | 40 cases pass across the full run and five focused repair retries; one authenticated environment-dependent case skipped |
| Media/Voice group | 290 pass; overlaps the other groups and must not be added to their counts |
| `git diff --check` | Pass with the repository's existing line-ending configuration |

The two initially failing broad-suite expectations conflicted with checked-in HEAD:
`tests/seo-growth-release.test.js:27` expects a null foundation verification
timestamp, while HEAD already records `2026-09-06T01:08:01.089Z`;
`tests/seo-growth-contract.test.js:99` expects the earlier `intent.lang` signup
serialization, while HEAD already preserves the target-only contract. During
authorized release preparation, those two tests were updated to assert the
existing foundation publication gates and locale-aware signup destinations.
Their focused run passes 23/23 tests. SEO data and application behavior were not
changed by this repair. The table above records the initial implementation run;
release-candidate verification supersedes it when recorded separately.

Local logs are in `.cache/experience-build-final.log`,
`.cache/experience-tests-final.log`, `.cache/experience-audit-final.log`,
`.cache/experience-mounted-final.log`, `.cache/experience-browser.log`, and
`.cache/experience-browser-retry.log`. These are local evidence, not field
latency measurements or provider/device/fluent-speaker approval.

Seven inactive `.chat-browser-*` test-profile directories remain untracked:
automatic approval review blocked their cleanup with `blocked by policy`.
They are temporary browser data and must not be included in a source commit.

Run `npm run build`, `npm test`, `npm run test:browser`, and
`npm run audit:release`. The build checks route CSS ownership, hashed assets,
service-worker exclusions, first-party startup requests, all locale fallbacks,
and complete static authenticated Chat/Voice module graphs. Byte budgets do not
prove latency. New mounted browser tests are included in `test:browser`; the
ordinary test group does not pretend browser tests are unit tests.

The source development server exposes isolated fixtures at
`/tests/chat-runtime-fixture.html` and `/tests/voice-runtime-fixture.html`.
Both accept `experience=on|off`, `lang`, and `theme=light|dark`; Voice accepts
`target`. These mount production components with controlled API/audio/auth
dependencies. They prove local DOM/ownership behavior, not authenticated Firebase
integration, speech quality, real microphone behavior, or production latency.

## Required evidence before activation

Record the exact candidate Git SHA, build ID, test output and review artifacts
together. Re-run affected checks after any source change; source fixtures alone
do not close checks against the production build. Required external gates remain
pending until actual results are attached:

- **112 conversation cells:** each of `en es pt fr it de ja zh ko ar hi nl pl tr id ru`
  at A0, A1, A2, B1, B2, C1 and C2. Use multi-turn everyday scenarios and a fluent
  reviewer in every language. Review support-language clarity and new UI copy.
- **Speech:** hesitation, accents, code-switching, overlapping speech, tutor echo,
  silence, background noise, correction suitability and genuine pronunciation
  exercises. Confirm exactly one learner turn and heard-only response history.
- **Devices:** real iOS Safari and installed PWA, Android Chrome and desktop;
  speakers, wired/headphones and Bluetooth; 15-minute sessions and background/resume.
- **Failures:** permissions denied, autoplay blocked, socket reconnect, provider
  failures, delayed/failed persistence, delayed TTS and immediate cancellation.
- **Races:** rapid Chat↔Voice and account/language/conversation changes, out-of-order
  history/search/generation/help/audio, repeated start/stop and CJK composition.
- **Layout/accessibility:** 320 px, common phones, tablet, desktop, short landscape,
  200% text zoom, software keyboard, Arabic RTL, CJK wrapping, both themes, visible
  focus, 44 px controls, contrast and reduced motion.
- **Correctness/security:** no duplicate turns, stale playback, cross-user or
  cross-conversation writes, unearned credit or sustained listener/memory growth;
  exact-build security review and authenticated entitlement/quota checks.

| Metric | Acceptance target |
|---|---:|
| Click feedback | p95 ≤100 ms |
| Menu/dialog first visible paint (including streaming) | p95 ≤200 ms |
| Warm route shell | p95 ≤300 ms |
| Cold route shell, controlled Slow-4G / 4× CPU | ≤1.5 s |
| Committed Voice turn → first audible sound | p50 ≤1.2 s; p95 ≤2.5 s |
| Playback end → mic ready | p95 ≤150 ms |
| Confirmed interruption → audio stopped | p95 ≤200 ms |
| Mobile field vitals | INP p75 ≤200 ms; LCP ≤2.5 s; CLS ≤0.1 |

Do not label these targets as measured results. Report intentional thinking time
separately from processing. Keep transcript/audio content out of routine metrics.
Collect acoustic speech end, transcript commit, server preparation, model first
token, TTS first byte, first audible sound, playback end and mic readiness as
distinct stages. Field vitals need genuine field samples.

## Authorized release procedure

After all 16 languages pass the same gates and deployment is separately authorized,
release the exact candidate and use 5% → 25% → 100%. Each stage needs at least
24 hours **and** 100 completed Voice turns. Advance only while targets hold.
Immediately disable the new release for conversation-state corruption or
unintended audio. Halt expansion for failed-turn rate increasing by more than
one percentage point or latency regressing by more than 20% against the matched
baseline. Preserve prior release artifacts and stop active sessions before a
rollback reload; verify the live alias, asset/build identity and fallback behavior.

The user authorized committing, pushing to main and deploying to the existing
production domains on 2026-09-07. That publication preserves the disabled
experience gate. Curriculum expansion, pricing changes, editorial rewriting and
admin redesign remain outside scope.
