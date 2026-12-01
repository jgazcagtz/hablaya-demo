# Landing, Dashboard & Voice Realism Polish Plan — 2026-09

Audit date: 2026-09-19. Scope requested: polish the landing page design/UX, the
signed-in customer journey end to end, make voice and chat feel real for
students, and keep growing educational content — without breaking any current
features.

This document records what the audit found, what is frozen (and why), and the
phased plan. Phases 0–2 are safe to ship behind the existing test gates;
Phase 3+ items need a deliberate contract-fixture update and are listed with
their exact unlock steps.

---

## 1. Audit summary

### 1.1 Landing page (`index.html`, `landing.css`, `script.js`)

**What is good:** a coherent editorial skin (`landing.css` "homepage
presentation owner": Bricolage Grotesque, paper/ink/lime palette, arch-top hero
photo, hairline dividers), rigorous a11y (skip link, 44px targets,
focus-visible, reduced-motion, forced-colors), disciplined asset loading
(AVIF/WebP srcset, fetchpriority), and an unusually strong SEO/AEO layer
(per-locale copy parity, generator-owned descriptions, JSON-LD graph).

**What is weak:**

| # | Finding | Where |
|---|---------|-------|
| L1 | Trust strip is a heavy near-black slab (`--lp-ink` bg, 11px caps) directly under the calm hero | landing.css:222 |
| L2 | No hover/transition system on cards (bento, ask-ai, blog, persona, snapshot) — the page feels static on pointer devices | landing.css:266-293 |
| L3 | Nav is opaque; no scroll-aware translucency; breakpoint 1321px serves burgers to wide tablets | landing.css:129-148 |
| L4 | Hero stat #2 is a full sentence inside `.stat-num` ("Intro - CEFR A0 to Advanced - CEFR C2") styled like a big number — reads as a CMS artifact | index.html:724 + landing.css:220 |
| L5 | Primary CTA wording repeats 4 ways for the same destination; no visual differentiation beyond color | index.html:630/903/1333/1471 |
| L6 | 12 of 16 language cards carry a "New" pill — the badge no longer signals anything | index.html:948-1066 |
| L7 | Decorative hero chat card text drops to 9–11px on mobile (localized copy, borderline legible) | landing.css:411-418 |
| L8 | Blog thumbs are 1536px sources rendered ≤420px with no srcset, no hover treatment | index.html:1344-1370 |
| L9 | `og:image` is the 512×512 logo — no designed 1200×630 social card | index.html:52 |
| L10 | Parallel palettes: `--lp-*` literals duplicate `body.app-shell` values; `#254dd8` hardcoded 5×; same hex now lives in 3 files | landing.css vs design-tokens.css:329-380 |
| L11 | Language cards are `tabindex=0` but only activate on click — keyboard users cannot start a language | script.js:2616-2632 |
| L12 | Zombie markup shipped but hidden and test-locked: `#intro-page` splash, `.experience-voice-preview`, `.hero-orb`/floaters, `.landing-explore-control` | index.html:270-400/660, landing.css:152-153 |
| L13 | Mixed-language pre-hydration flash (`lang="es"`, English static fallbacks) | script.js:2571-2574 |

**Frozen by contract (must not change without Phase 3 unlock):** every body
text run, link href/i18n/surface, image src/srcset/alt, all `<meta>`, JSON-LD,
title, and all 348 `data-i18n*` keys of `index.html`
(`tests/fixtures/landing-seo-contract.json`, `landingSeoCopyChecksum` in
`tests/frontend-visual-contracts.test.js`). Also byte-frozen:
`app/head-landing.js`, `robots.txt`, `sitemap.xml`,
`scripts/generate-seo-content.mjs`, `content/seo-growth/release.json`.
Explicitly **exempt** (sanctioned to change): `app.html`, `style.css`,
`i18n/*.json`, `landing.css` (presentation owner), `script.js` (behavior).
Banned sections: pricing, testimonials, metric claims.

### 1.2 Dashboard / customer journey (`app.html`, `app/`)

**What is good:** complete journey sign-up → onboarding (4 steps, resumable,
placement-gated) → Today hub (greeting + next-action + loop) → Learn/Lesson
(course V3) → Talk (voice/text) → Practice/Games → Vocab (SRS) → You
(progress/settings); two-phase loading with skeletons; per-slot error retry;
XP/streak/level celebrations; server-owned next-action policy; 30s snapshot
cache.

**What is weak:**

| # | Finding | Where |
|---|---------|------|
| D1 | Dead code in word-of-day listen handler (unreachable try-block after `return;`) | app/views/home.js:~668-689 |
| D2 | ~110 lines of dead `renderSkillMastery`/`deriveSkillScores` (radar moved to You > Progress) still maintained + translated | app/views/home.js:731-857 |
| D3 | Conversation-starter reward card is hardcoded English — the only unlocalized learner-facing card on Today | app/views/home.js:1614-1622 |
| D4 | Loop cells show bare `0/50`, `0 due`, `0%` for the first seconds on slow networks (fresh-start explainer arrives only after the same fetch) | app/views/home.js:433-504 |
| D5 | `#games` bookmark silently redirects to `#practice?section=quick-games`; `#lesson` with V3 off bounces to `#today` with no toast | app/router.js:66, 233-237 |
| D6 | Three different tab implementations (you-tabs / learn-v3-tabs / settings section nav) with different keyboard behavior | you.js / learn.js / settings.js |
| D7 | Loading UX differs per view (skeletons vs spinner cards vs route chip) | home.js / you.js / talk.js / router.js |
| D8 | Sign-out/auth-broken redirect loses the deep link; 2.4s auth-broken redirect can lose unsaved lesson drafts | app/boot.js:204-224, 1096-1121 |
| D9 | No way back into onboarding goals after plan generation succeeds (only regenerate via settings) | app/views/onboarding.js:571-586 |
| D10 | Nav hides "Learn" entirely when courseV3 is off; legacy users reach their plan only via the Today course cell | app.html:96, 145-149 |

**Test locks to respect:** slot order `loop-goal → loop-reviews → loop-course`
with no streak/vocab slots (`dashboard-summary.test.js`), onboarding placement
gate + generation-failure restore (`onboarding-contracts.test.js`,
`onboarding-dashboard-lifecycle-correctness.test.js`), unmount contracts
(`view-lifecycle-contracts.test.js`), vocab modes list, talk-mode preference
default voice, XP engine rules, plus the responsive dashboard patterns
(44px targets, RTL, route-CSS scoping).

### 1.3 Voice & chat realism

**What is good (already built):** streaming text with append-only normalizer;
standalone voice prompt with recast-first correction policy and a per-session
recurrence ledger that escalates repeated errors; sentence-pipelined TTS with
synthesize-ahead (V2); ElevenLabs realtime STT with VAD fallback; interaction
policy driven by level + timing evidence; generated-vs-heard playback receipts;
DLQ persistence with reconcile cron; latency telemetry per stage.

**What breaks the illusion (ranked):**

| # | Finding | Where |
|---|---------|------|
| V1 | **Voice identity collapse**: 11 of 16 language env defaults are the same Rachel voice; all per-language persona overrides empty → same "person" across personas/languages | .env.example:49-101 |
| V2 | Canned recovery line: every voice failure plays the identical "I'm here. Let's keep it simple: what did you do today?" | api/chat.js:163-186 |
| V3 | Flagship paths ship dark: lowLatencyV2/bilingualV2 rollout = 0%, TTS WebSocket off by default | lib/voice-rollout.js, .env.example:129,138-139 |
| V4 | No barge-in: mic is torn down while the tutor speaks; interruption is tap-only | app/views/voice2.js:3479-3483 |
| V5 | Persona depth is 2–3 prompt lines; no cross-session learner memory beyond a utilitarian recap | lib/prompts.js:339-345 |
| V6 | Flat prosody: fixed TTS settings (stability .45/style .2), SSML forbidden, no per-mood tuning | lib/elevenlabs.js:939 |
| V7 | Text chat is mute by default — tutor replies have no auto-voice, breaking "same tutor" continuity | app/views/chat.js:2238-2266 |
| V8 | Model self-repetition patched client-side (duplicate suppression heuristics exist because gpt-oss repeats) | app/lib/voiceNaturalness.js |

### 1.4 Educational content

Structural catalog: 16 languages × 7 levels = 112 packs / 672 chapters / 4032
lessons — but only **en + es are materialized** (14 packs, 504 lessons, 1,488
vocab items, both overlays); 14 languages are i18n-key stubs. Course audio: 168
assets generated + QA-passed locally, **0 published** (human listening review
pending). Review ledger: 0/184 curriculum scopes, 0/168 audio reviews signed.
Public guided-practice prompts: only 6 (4 en, 1 fr, 1 ko) — es, the featured
language, has none. Blog: 25 topics × 16 locales, frozen catalog.

---

## 2. Implementation plan

### Phase 0 — Safe polish, no contract impact (this week)

**Landing (CSS-only in `landing.css` + additive JS in `script.js`):**
1. Soften the trust strip into a hairline-bordered paper band (keep ≥4.5:1
   label contrast in both themes — responsive test 1594).
2. Unified card hover system: 2px lift + border tint + soft shadow on bento /
   ask-ai / blog / persona / snapshot cards, `(hover:hover)` gated.
3. Primary button hover lift + layered shadow; secondary button border
   emphasis; FAQ summary hover; footer link hover color.
4. Nav translucency + backdrop blur behind `@supports`; keep 1321px breakpoint
   (test-locked behavior at 1280/1440).
5. Hero chat-card: deeper soft shadow, tinted border; mobile bubble text
   11px → 12px floor.
6. Blog thumb hover zoom (matches practice cards); mobile carousel button
   active feedback.
7. Eyebrow consistency: small dot marker on `.section-subtitle` (CSS `::before`
   only — CSS content is outside the text-run contract).
8. `scroll-behavior: smooth` under `prefers-reduced-motion: no-preference`.
9. `script.js`: Enter/Space activation for `.lang-card` (a11y fix, additive).

**Dashboard (`home.js`, `style.css`, additive i18n keys in all 16 locales):**
10. Remove dead word-listen block (D1) and dead `renderSkillMastery` +
    `deriveSkillScores` (D2).
11. Localize the conversation-starter card (D3): new `home.starterReward*`
    keys in all 16 dictionaries (i18n is contract-exempt; parity + placeholder
    rules apply).
12. Pending-state polish for loop cells (D4): `loop-pending` class until first
    progress resolution — same DOM, dimmed/shimmer style. Fixture renders with
    data so responsive tests are unaffected.
13. Route-bounce toast (D5): when `#lesson` is bounced because Course V3 is
    disabled, show one localized toast instead of a silent redirect
    (additive, router guard).

**Voice/chat realism (server + config):**
14. Rotate voice recovery lines (V2): 3 in-language variants per language,
    selected deterministically by turn seed, all preserving the test-locked
    `Estoy aquí.` prefix for es and an "I'm here."-style opener elsewhere.
15. Diversify `.env.example` language voice defaults (V1): distribute the five
    public multilingual voices across the 11 Rachel-duplicates with guidance
    comments (deployment config; zero runtime risk).
16. Document the staged rollout recommendation for V3 flags (V3): 10% → 50% →
    100% via `HABLAYA_VOICE_LOW_LATENCY_V2_ROLLOUT_PERCENT` /
    `HABLAYA_VOICE_BILINGUAL_V2_ROLLOUT_PERCENT` / `ELEVENLABS_TTS_WEBSOCKET_ENABLED`.

**Content:**
17. Add 12 hand-authored public practice prompts to
    `lib/public-practice-registry.js` covering es (the featured language had
    none: taxi, market, voice pronunciation), pt, it, de, ja, zh, ru, fr, and
    two more en levels (A2 doctor, B1 interview). Schema-preserving, additive;
    server validation picks them up automatically via `getPublicPracticeIntent`.
    Note: surfacing them on the generated `/learn` hubs requires a change to
    `learnPracticeId` inside the byte-frozen `scripts/generate-seo-content.mjs`
    (Phase 3 unlock) or adopting them through a reviewed growth-release entry.

**Verification gate for Phase 0:** `npm run audit:i18n`, targeted vitest for
touched areas, `npm test`, `npm run build`, `npm run test:browser`, plus
`npm run audit:release`.

### Phase 1 — Voice realism engineering (next)

1. **Barge-in (V4):** keep the realtime STT socket open during tutor playback
   with echo gating on RMS + transcript-difference; interrupt on confident
   divergent speech. Feature-flagged; tap-to-interrupt remains the fallback.
2. **Persona voice continuity (V1 deep fix):** curated native voice set per
   persona×language (needs ElevenLabs library selection + budget); add a
   startup validator that fails deploy when >N languages share one voice for
   different personas.
3. **Prosody variance (V6):** per-persona/mood TTS settings matrix (stability/
   style/speed ranges) selected from the turn's interaction policy; A/B behind
   a flag.
4. **Recovery realism (V2 deep):** generate 1 in-language recovery line from
   the conversation recap (DeepSeek background task) instead of the canned
   set; canned set remains the fallback-of-fallback.
5. **Auto-speak in text chat (V7):** opt-in "read replies aloud" pref (default
   off), respecting the existing per-bubble latencyMode/persona voice path.
6. **Persona depth (V5):** expand `PERSONA_VOICE_NEUTRAL_STYLE` with 2-3
   backchannel/filler behaviors per persona + a short cross-session memory
   block injected from the learner profile (name, goals, known interests).

### Phase 2 — Journey completion (next)

1. Unify tab behavior on a shared `wa-tabs` primitive (D6) starting with
   settings section nav → you-tabs semantics.
2. Loading-language unification (D7): route chip everywhere + skeletons inside
   views; document the pattern.
3. Deep-link preservation on sign-out (D8): stash `location.hash` in
   sessionStorage `habla.returnTo` and restore after next sign-in (whitelist
   to app routes); extend the auth-broken redirect delay for unsaved lesson
   drafts with an explicit "Save & leave" affordance.
4. Onboarding "adjust goals" entry point (D9) from Learn empty state + Today.
5. Legacy-plan nav fix (D10): show "Learn" pointing at `#plan` when V3 is off
   instead of hiding it.
6. `#games` canonical identity (D5): either render the games hub at `#games`
   or keep the redirect + toast.

### Phase 3 — Contract-visible upgrades (needs fixture unlock)

Each requires regenerating `tests/fixtures/landing-seo-contract.json` and the
v230 checksum in `tests/frontend-visual-contracts.test.js` in the same commit,
plus `npm run generate:seo` if generator-owned metas are touched:

1. Hero stat #2 redesign (L4): replace the sentence-in-`.stat-num` with a real
   stat ("A0–C2" + label "every level") — copy change.
2. og:image 1200×630 social card (L9) — new asset + meta change.
3. Blog thumb srcset (L8) — image identity change (srcset is hashed).
4. CTA wording differentiation (L5), "New" pill de-inflation (L6) — copy
   changes.
5. Zombie markup removal (L12) — removing nodes changes text runs/hashes;
   coordinate with the locked presence assertions (`experience-voice-preview`,
   `voice2.doneSpeaking`) which would move to fixtures-only.
6. Mixed-language flash fix (L13): make static fallbacks match `lang="es"` per
   key — touches frozen copy runs.

### Phase 4 — Content production track (parallel, ongoing)

1. Complete the human review chain for the existing en/es beta: export review
   packets → linguist review at the localhost workbench → HMAC sign → import →
   `audit:course-v3:reviews` green (184 scopes + 168 audio assets).
2. Publish course audio: stage hosting, listening approval ≥95% played, sign,
   import, promote manifest (168 assets ready locally).
3. Author the next language pair (recommend `es-en`… i.e. Spanish taught
   through English already exists as `es:en`; next highest value: `pt` or
   `fr` via the capped `author:course-v3 --execute` pipeline into ai_beta).
4. Grow public practice prompts per language (this Phase 0 adds 10; target 3
   per language: survival / navigation / social).

---

## 3. Verification protocol (every phase)

1. `npm test` — non-browser suite (fast).
2. Targeted: `npx vitest run tests/public-practice-intent.test.js tests/dashboard-summary.test.js tests/api.chat-voice.test.js tests/elevenlabs.test.js` for touched code.
3. `npm run build` — regenerates `script.min.js`, `style.min.css`, dist; the
   dist contract test runs against the fresh build.
4. `npm run test:browser` — responsive landing + dashboard geometry/contrast
   gates in real Chrome.
5. `npm run audit:release` — toolchain/CSS/i18n/content/access/performance.
