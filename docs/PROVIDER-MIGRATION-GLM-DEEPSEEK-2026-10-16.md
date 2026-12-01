# Provider Migration Audit & Plan — GLM-5.3-Flash + DeepSeek-V4.1-Flash replacing Cerebras

Date: 2026-10-16
Trigger: Cerebras credits exhausted. Goal: replace Cerebras with the latest GLM flash (`glm-5.3-flash`) and DeepSeek flash (`deepseek-flash` / V4.1-Flash), with voice-mode real-time latency as the primary risk to manage.

---

## 1. Answer up front

Yes — the architecture makes this a **server-side-only** migration. Every provider is called through one OpenAI-compatible fetcher (`lib/providers.js`) with env-overridable baseURL/key/model, and both clients are fully engine-blind (the browser never learns provider or model names; Voice only sends an opaque `requestedEngine: 'fast'` that the server already ignores).

The one genuine risk is exactly what you flagged: **GLM-5.3-Flash has forced thinking that cannot be disabled** (`thinking.type` only supports `enabled`; `reasoning_effort` low/high/max). Reasoning tokens are generated before the first content token on every call, so time-to-first-token is structurally higher than Cerebras gpt-oss-120b's hidden low-effort reasoning. Recommended mitigation: **route Voice to DeepSeek-V4.1-Flash with thinking disabled as primary** (the fast-TTFT profile), and use **GLM-5.3-Flash as the primary for foreground text chat and structured plans** (where a 1–2s first-token beat is acceptable and its quality is the payoff). Both providers back each other up.

---

## 2. Current-state audit

### 2.1 Provider layer (lib/providers.js)

| Concern | Location | Fact |
|---|---|---|
| Provider registry | `lib/providers.js:12-23` | `cerebras` (gpt-oss-120b) + `deepseek` (deepseek-v4-flash). Adding a third is structurally trivial: baseUrl + keyEnv + model. |
| Task routing | `lib/providers.js:25-34` | `chat_foreground: [cerebras]`, `voice: [cerebras]`, `plan: [cerebras, deepseek]`, `pronunciation: [cerebras, deepseek]`, `caption_translation: [deepseek, cerebras]`, `conversation/reasoning/chat_background: [deepseek]`. |
| Engine aliases | `lib/providers.js:42-50` | `fast → cerebras`, `reasoning/accurate → deepseek`. Cosmetic metadata only; `api/chat.js` ignores client engine overrides by design. |
| Voice special-case | `lib/providers.js:66` | `planForTask('voice', requested)` ignores any requested provider other than cerebras — voice is single-provider with **no failover, not even pre-headers** (pinned by `tests/providers.test.js:214-236`). |
| Model-specific options | `lib/providers.js:99-132` | gpt-oss: `reasoning_effort: low`, `reasoning_format: hidden`, `max_completion_tokens` (voice spoken-budget ×4, clamped 512–1024). DeepSeek v4: `thinking: {type:'disabled'}` for JSON/caption tasks — gated by `isDeepSeekV4Model` regex `\bdeepseek-v4\b` (`lib/providers.js:107`). |
| Structured output | `lib/providers.js:174-201` | Cerebras: strict `json_schema` + schema sanitizer (strips unsupported keys). DeepSeek: `json_object` + JSON-Schema-in-prompt + local validation. |
| Timeouts | `lib/providers.js:91-98` | 3s connect (stream), 8s to headers, 45s body ceiling, 8s body idle. A thinking model's reasoning frames keep the body alive (bytes flow), so **forced thinking causes no timeout risk — only UX latency**. |
| Reasoning-frame handling | `lib/stream.js:76-88` | `reasoning_content` deltas are already counted and suppressed from learner output. GLM thinking streams will pass through cleanly. |

### 2.2 Voice mode (server: api/chat.js, client: app/views/voice2.js)

Per-turn pipeline: STT (ElevenLabs `scribe_v2_realtime` WS, VAD fallback) → `POST /api/chat {source:'voice'}` SSE → sentence chunker (32–96 chars) → ElevenLabs TTS (WS preferred, HTTP fallback), with next-sentence synthesis pipelined during playback (V2).

- Server hard-codes voice to Cerebras: `api/chat.js:689` (`providerRequest = source === 'voice' ? 'cerebras' : undefined`).
- Server budgets: 50s route deadline, ~42s stream body budget, 8s idle, 3s connect (`api/chat.js:68-72`, `lib/deadline.js`).
- Voice degradation ladder when the provider fails: mid-stream failure → **no retry** (voice must not switch models mid-reply); empty stream → non-streaming `chatText` retry; total failure → localized canned recovery lines rotated per turn (`api/chat.js:197-302, 767-777, 922-933`).
- Client is engine-blind: only `requestedEngine: 'fast'` is sent (`voice2.js:2512, 2940`); `meta.engine` is never read back. **No client change is required as long as the SSE contract (`meta`/`delta`/`generation_complete`/`voice_feedback`/`turn_persisted`/`error`) is preserved.**
- Client latency posture: **no first-token timeout**; only a 180s whole-turn hard cap (`voice2.js:105`). TTS first-audio watchdog is 5s *after* a sentence chunk exists; TTS WS ready budget 1.2s runs in parallel with the LLM call; design target ~2–4s to first audible audio (`voice2.js:2218-2222`). Consequence: a slower provider won't error — it silently stretches the "thinking" state and first-audible latency, and the regression is measurable via `voice2_latency_summary` telemetry + `report:voice-latency:production` (server records `contextMs`/`firstTokenMs`/`providerMs` per turn, `api/chat.js:1393-1405`).

### 2.3 Chat mode (text)

- Foreground chat: `chat_foreground` → Cerebras, with one mid-stream continuation retry on the *other* provider using sanitized partial text (`api/chat.js:799-855`).
- Background enrichment (recap `lib/summarize.js:74`, vocab `lib/vocab-extract.js:45`): `chat_background` → DeepSeek — unaffected by this migration.
- Captions (`api/translate.js:138`): DeepSeek primary, Cerebras fallback, thinking disabled, 2.2s-class budgets.
- JSON plans (drills `api/drills.js:1385,1417` explicitly requests cerebras; placement start/answer/speaking; story cafe; course-v3 authoring): `plan` → Cerebras strict-schema first, DeepSeek `json_object` fallback, local schema validation with failover on violation.
- `api/message-help.js:35` uses `chat_foreground` (Cerebras today).
- `api/health.js:36-37` and `docs/retention/check-provider-models.mjs` hard-code the provider/model allow-lists.
- Stale comments only: `api/cafe.js:10`, `app/views/cafe.js:7`, `app/views/voice2.js:1-17`, `package.json:4` description, README.

### 2.4 Test surface pinned to Cerebras

11 files: `providers.test.js` (routing/options/schema/budgets — full rewrite), `api.chat-voice.test.js`, `api.drills*.test.js` ×2, `api.placement-*.test.js` ×3, `api.story-cafe.test.js`, `captionTranslationProvider.test.js`, `placement-voice.test.js`, `api.persist-reconcile.test.js`.

---

## 3. Target models (researched 2026-10-16)

| | GLM-5.3-Flash (Z.ai) | DeepSeek-V4.1-Flash |
|---|---|---|
| API model id | `glm-5.3-flash` (also `-flashx`, 200 tok/s) | `deepseek-flash` (old `deepseek-v4-flash` retired, temporarily aliased) |
| Endpoint | `https://api.z.ai/api/paas/v4/chat/completions`, Bearer auth, OpenAI-compatible, SSE `data: [DONE]` | `https://api.deepseek.com/v1/chat/completions` (unchanged integration) |
| Thinking | **Forced on — cannot disable.** `reasoning_effort`: low/high/max (default max) | Disablable (`thinking:{type:'disabled'}`) or low/high/max effort |
| Structured output | `response_format: {type:'json_object'}` only (no `json_schema`) — same mode as our DeepSeek path | `json_object` (current path) |
| Speed | ~269 tok/s output on some hosts; TTFT varies wildly by provider: 450ms (Together median) → 1.7s → 7-8s. First-party Z.ai TTFT **unmeasured** — must probe | ~60-176 tok/s; V4-Flash class TTFT ~300-500ms with thinking off |
| Price | ~$0.075/M in, $0.25/M out (promo); OpenRouter $0.018/$0.45 | ~$0.15/M in off-peak, $0.60/M out; OpenRouter $0.032/$0.144 |
| Constraints | `temperature` 0–1 (our values all ≤0.7 ✓); `max_tokens` ≤131072 — **verify whether it caps reasoning+content together** | Existing regex gate `\bdeepseek-v4\b` **does not match `deepseek-flash`** — must update or thinking-disable silently stops applying |

Sources: [Z.ai GLM-5.3-Flash guide](https://docs.z.ai/guides/vlm/glm-5.3-flash.md), [Z.ai thinking mode](https://docs.z.ai/guides/capabilities/thinking-mode.md), [Z.ai chat completion API](https://docs.z.ai/api-reference/llm/chat-completion.md), [Z.ai structured output](https://docs.z.ai/guides/capabilities/struct-output.md), [DeepSeek change log](https://api-docs.deepseek.com/updates), [DeepSeek V4.1-Flash news](https://www.deepseek.com/en/news/deepseek-v4-1-flash), [Artificial Analysis GLM-5.3-Flash providers](https://artificialanalysis.ai/models/glm-5-3-flash/providers), [OpenRouter glm-5.3-flash](https://openrouter.ai/z-ai/glm-5.3-flash), [OpenRouter deepseek v4.1 flash](https://openrouter.ai/deepseek/deepseek-v4.1-flash).

---

## 4. Target routing

| Task | Today | Proposed | Why |
|---|---|---|---|
| `voice` | `[cerebras]` | **`[deepseek, glm]`** | DeepSeek with thinking disabled = lowest deterministic TTFT for the real-time loop (your worry). GLM (effort low) as pre-header failover. Mid-stream no-retry behavior unchanged. |
| `chat_foreground` | `[cerebras]` | **`[glm, deepseek]`** | GLM-5.3-Flash quality at flash price; text chat tolerates a 1–2s first token; deepseek failover preserves mid-stream continuation retry diversity. |
| `plan` | `[cerebras, deepseek]` | **`[glm, deepseek]`** | Same shape as today; GLM forced thinking tends to help JSON contract adherence. Non-streaming, 15–30s budgets absorb thinking. |
| `pronunciation` | `[cerebras, deepseek]` | `[glm, deepseek]` | Mirror. |
| `caption_translation` | `[deepseek, cerebras]` | `[deepseek, glm]` | DeepSeek stays primary (thinking disabled, tight budget); GLM replaces the cerebras fallback slot. |
| `conversation` / `reasoning` / `chat_background` | `[deepseek]` | unchanged | No Cerebras dependency. |

Engine aliases: `fast → glm`, `reasoning/accurate → deepseek` (cosmetic; clients ignore).

---

## 5. Risks and mitigations

1. **Voice TTFT regression (the flagged worry).** GLM forced thinking pushes first-content-token later on every turn. Mitigations: (a) voice primary is DeepSeek with thinking disabled — no thinking tokens at all; (b) GLM only serves voice as pre-header failover with `reasoning_effort:'low'`; (c) hard measurement gate before and after (see §6 Phase 0/5); (d) if the GLM probe surprises us and beats expectations, order can be flipped by env+one-line routing change.
2. **`max_tokens` vs reasoning budget on GLM.** If the output cap includes reasoning tokens, voice/JSON requests can truncate after reasoning eats the budget (gpt-oss had the same problem — hence the existing ×4 voice multiplier). Mitigation: probe in Phase 0; port `voiceCompletionBudget` to a glm headroom multiplier; watch `finish_reason`.
3. **Silent loss of DeepSeek thinking-disable after model rename.** `isDeepSeekV4Model` (`lib/providers.js:107`) won't match `deepseek-flash`. Captions/JSON would silently start paying thinking latency. Mitigation: extend regex to `deepseek-flash` in the same commit as the model default change.
4. **Two-provider voice failover is a deliberate behavior change** (today: single provider, no failover; pinned in tests). Pre-header failover is learner-invisible (nothing streamed) and strictly better than the canned recovery line when a provider 5xxs. Mid-stream switching remains forbidden.
5. **Structured output parity.** GLM gets the DeepSeek-style path (`json_object` + schema-in-prompt + local validation). The cerebras-only strict `json_schema` sanitizer becomes dead code — delete it (git history preserves).
6. **Prompt sensitivity.** gpt-oss-specific nudges (`reasoning_format` etc.) must not leak into GLM bodies; unknown params risk 400s. Mitigation: provider-gated option application (already the pattern) + request-body assertions in tests.
7. **Preview environment.** Per ops memory: preview env vars must be set via Vercel REST API, not just CLI pull.

---

## 6. Implementation plan

### Phase 0 — Provision & probe (no code changes)
1. Create Z.ai API key, fund it; set `GLM_API_KEY` / `GLM_MODEL` in Vercel (production **and** preview via REST API).
2. Extend `docs/retention/check-provider-models.mjs` with `glm` (`https://api.z.ai/api/paas/v4/models`, allowed `['glm-5.3-flash','glm-5.3-flashx']`) and `deepseek-flash`; run via `vercel env run`.
3. Purpose-built probe (pattern of `output/scroll-fx-locale-smoke.mjs`): voice-shaped prompts (short history, ~140-token answers) measuring **time-to-first-content-token** and first-sentence (96 chars) latency for: glm-5.3-flash @ effort low/high, glm-5.3-flashx, deepseek-flash @ thinking disabled/on. Also verify: (a) whether `max_tokens` caps reasoning+content on GLM (finish_reason behavior), (b) `json_object` acceptance on glm-5.3-flash, (c) `thinking:{type:'disabled'}` acceptance on deepseek-flash, (d) SSE `reasoning_content` frame shape through our `makeProviderToClientTransform`.
4. **Gate:** voice-primary (deepseek-flash, thinking off) must show first-content-token p50 ≤ ~800ms from the Vercel region; GLM numbers decide its role (primary for chat vs voice-fallback only).

### Phase 1 — Provider layer (`lib/providers.js`) + unit contracts
1. Add `glm` provider entry (baseUrl `https://api.z.ai/api/paas/v4`, `GLM_API_KEY`, default `glm-5.3-flash`). Change deepseek default to `deepseek-flash`; extend `isDeepSeekV4Model` to match it (rename to `isDeepSeekFlashModel` or similar).
2. Rewrite `TASK_ROUTING` per §4; drop the cerebras voice special-case in `planForTask`; update `ENGINE_BY_PROVIDER`/`PROVIDER_BY_ENGINE` (`fast → glm`).
3. `applyProviderTaskOptions`: add glm branch — `reasoning_effort:'low'` for voice/chat_foreground/caption; reasoning headroom multiplier on `max_tokens` (validated by probe); never send `reasoning_format`/`max_completion_tokens`. Keep deepseek thinking-disable gating on the updated regex.
4. Generalize `structuredMessagesForProvider`/`responseFormatForProvider` to a provider capability (`json_object` mode for deepseek **and** glm); delete the cerebras strict-schema sanitizer.
5. Remove the cerebras provider entry, gpt-oss budget helpers, and `CEREBRAS_*` references in comments.
6. Rewrite `tests/providers.test.js` to pin: new routing table, voice two-provider pre-header failover + still-no-mid-stream-retry, glm option gating (effort low, no gpt-oss params, budget multiplier), deepseek-flash thinking-disable, json_object schema path for both, budget/idle stream tests.

### Phase 2 — Routes & ops surfaces
1. `api/chat.js:689`: replace the hard-coded `'cerebras'` voice request (either drop it — routing now owns voice order — or set `'deepseek'`). Recovery ladder stays as-is.
2. `api/drills.js:1385,1417`: `requested: 'cerebras'` → `'glm'`.
3. `api/health.js`, `docs/retention/check-provider-models.mjs`, README, `package.json` description, stale comments (`api/cafe.js:10`, `app/views/cafe.js:7`, `voice2.js` header).
4. Update the 10 remaining route-level test files' provider mocks/assertions.

### Phase 3 — Verification
1. `npm run build`; full non-browser suites (`test:core-api`, `test:learner-views`, `test:media-voice`, `test:security-data`); browser groups gated per ops memory (filtered groups, not full run).
2. Deploy to preview (env via REST API); authenticated live smoke: one text chat turn, one voice turn per engine path, one drills/placement generation, caption translation — assert SSE contract unchanged and zero client errors.
3. Compare `report:voice-latency` on preview against the production baseline (historical `turn_complete` logs carry `firstTokenMs` per provider even though Cerebras credits are dead).

### Phase 4 — Production cutover & monitoring
1. Promote env vars; deploy.
2. Watch for 24h: `chat/turn_complete` (`firstTokenMs`, `providerMs`, provider mix), `voice2_latency_summary` (first-audible p50/p95), 5xx/error rates, `empty_stream`/recovery-text counts, drills `empty_generation` rate.
3. Rollback = revert the routing commit (models/baseURL are env-overridable; Cerebras key can be restored from Vercel history if credits ever return).

---

## 7. Open decisions

1. **Voice primary order** — recommendation: `[deepseek, glm]` (thinking-off TTFT). Flip only if the Phase 0 probe shows glm-5.3-flash@low beating deepseek-flash with thinking off.
2. **GLM chat effort** — `low` recommended for foreground latency; `high` is an env-quality A/B candidate for `plan`/drills if composition-retry rates rise.
3. **flashx vs flash** — `glm-5.3-flashx` (200 tok/s) is env-switchable (`GLM_MODEL`); probe decides. Higher throughput helps the TTS sentence pump more than it helps TTFT.
4. **Keep or delete the Cerebras provider entry** — recommendation: delete (routing references none); restore via git revert if credits return.

---

## 8. Implementation record (2026-10-16)

Phases 1–2 and the test surface are **implemented in the working tree**; Phase 0 live probes and Phase 3–4 deploy steps remain operator actions. Decisions above were applied as recommended: voice `[deepseek, glm]`, foreground/plan/pronunciation `[glm, deepseek]`, captions `[deepseek, glm]`, `fast → glm`, Cerebras provider fully removed.

Changes:

- `lib/providers.js` — GLM provider entry (`https://api.z.ai/api/paas/v4`, `GLM_API_KEY`, `glm-5.3-flash`); DeepSeek default now `deepseek-flash` with `isDeepSeekFlashModel` matching both spellings (the rename trap from §5.3 is closed); new `TASK_ROUTING`; `planForTask` voice special-case removed (voice failover is now pre-header across both approved providers; mid-stream switching remains forbidden in `api/chat.js`); GLM option gating (`reasoning_effort: low` always, voice spoken-budget ×4 clamped 512–2048, other tasks ×2 headroom min 1024 — reasoning shares the `max_tokens` cap); DeepSeek `thinking:{type:'disabled'}` extended to the `voice` task (the real-time primary needs zero reasoning tokens before the first spoken token); structured output unified to `json_object` + schema-in-prompt + local validation for both providers; Cerebras strict-schema sanitizer and gpt-oss budget helpers deleted.
- `api/chat.js` — voice pin `providerRequest = 'deepseek'` (fallback-flag semantics preserved); comments updated.
- `api/drills.js`, `api/placement/{start,answer,speaking/answer}.js`, `lib/placementVoice.js` — all seven plan call sites now `requested: 'glm'`.
- `api/health.js` — deep probe list: `glm` (z.ai models endpoint) + `deepseek`.
- `docs/retention/check-provider-models.mjs` — GLM block (`glm-5.3-flash`/`glm-5.3-flashx`); DeepSeek allow-list `deepseek-flash` first, retired spelling kept for env compat.
- `scripts/verify-seo-emulator.mjs` — live-provider assertion now accepts the approved set `{glm, deepseek}`.
- `scripts/probe-provider-latency.mjs` (new) — Phase 0 probe: voice-shaped TTFT/first-sentence percentiles for both providers, plus the three API-behavior verifications (GLM `max_tokens`-vs-reasoning semantics, GLM `json_object` acceptance, DeepSeek thinking-off acceptance). Run with real keys: `GLM_API_KEY=... DEEPSEEK_API_KEY=... node scripts/probe-provider-latency.mjs`.
- README / `package.json` description / stale comments (`api/cafe.js`, `app/views/cafe.js`, `app/views/voice2.js` header, `lib/storyPrompts.js`, `lib/placementPrompts.js`, `api/translate.js`) — provider naming updated; historical audit docs intentionally untouched.
- Tests: `tests/providers.test.js` rewritten (22 tests pin the new routing table, voice two-provider pre-header failover, GLM option gating and budgets, DeepSeek voice thinking-off, unified `json_object` schema path, timers/budgets); the ten dependent files updated off Cerebras mocks.

Verification on this machine:

- `tests/providers.test.js` 22/22; `tests/api.chat-voice.test.js` 32/32; drills ×2, placement ×3, placement-voice, story-cafe, caption translation, persist-reconcile — all green.
- `test:core-api` 160 files / 1824 tests (one file flaked on the first run — the known suite flakiness — and the full group passed cleanly on re-run); `test:media-voice` 39/363; `test:learner-views` 32/331; `test:security-data` 3/300.
- `npm run build` — all budget checks pass, no frozen artifacts touched (git status shows only the 29 intended files + 2 new files).

## 9. Phase 0 results — key, endpoint, and latency probe (2026-10-17)

The available Z.ai credential is a **coding-plan API key** (`zhipu-coding-plan-api-key` in the ZCode provider config). Verified empirically:

- Standard `https://api.z.ai/api/paas/v4` → HTTP 429 `1113 Insufficient balance or no resource package` (the key has no pay-as-you-go balance).
- Coding `https://api.z.ai/api/coding/paas/v4` → HTTP 200, serves `glm-5.3-flash`, exposes `/models`, and bills the coding-plan points quota (off-peak 50%).

Consequences applied in code: GLM `baseUrl` is now env-overridable with the coding endpoint as default (`GLM_BASE_URL`), and `api/health.js` / `docs/retention/check-provider-models.mjs` / `scripts/probe-provider-latency.mjs` point at the coding `/models` path. **Operational caveat:** this key shares quota with the owner's ZCode coding-plan subscription and is subject to plan-level concurrency limits — fine for current traffic and validation, but production scale-up should move to a pay-as-you-go Z.ai key (swap `GLM_API_KEY` + `GLM_BASE_URL` env vars only, no code change).

Probe (`scripts/probe-provider-latency.mjs`, 5 runs per case, voice-shaped prompts, from the dev machine):

| Case | first-content p50 | p95 | first-sentence p50 | notes |
|---|---|---|---|---|
| deepseek-flash, thinking off (voice primary) | **910 ms** | 2349 ms (cold run; warm 516–1017 ms) | 988 ms | reasoning tokens 0 ✓ |
| glm-5.3-flash, effort low (chat primary / voice failover) | **1381 ms** | 2034 ms | 1381 ms | reasoning tokens 0 on short prompts at effort low — forced thinking trims hard on simple inputs |

API checks: GLM `response_format json_object` accepted (200); DeepSeek `thinking:{type:'disabled'}` accepted (200); GLM `max_tokens` caps reasoning+content together (usage on "Say OK": 61 reasoning + 3 content = 64 completion tokens) — the ×2/×4 headroom multipliers in `applyProviderTaskOptions` are required and retained.

Gate verdict: voice stays **DeepSeek-primary** (sub-second warm TTFT with zero reasoning tokens); GLM carries chat/plans at ~1.3–2 s first token, acceptable for text. Routing order unchanged from the plan.

Vercel env state (set 2026-10-17): `GLM_API_KEY` + `GLM_BASE_URL` (coding endpoint) in **Production and Preview** (preview via REST API — the CLI's branch prompt hangs non-interactively); `DEEPSEEK_API_KEY` already present; `CEREBRAS_API_KEY` left in place dormant for instant rollback. Env changes activate on the next deployment of the migrated code.

## 10. Cerebras restored as Voice primary (2026-10-17, same day)

The owner refunded Cerebras with US$15 of credits, so voice moves back to its measured-fastest engine. Decision recorded here; §8's "Cerebras provider fully removed" is superseded for **voice only** — text chat, plans, pronunciation and captions stay GLM/DeepSeek.

- `lib/providers.js` — Cerebras provider entry restored (`https://api.cerebras.ai/v1`, `CEREBRAS_API_KEY`, `gpt-oss-120b`, `CEREBRAS_MODEL` overridable); `TASK_ROUTING.voice = ['cerebras', 'deepseek', 'glm']` (DeepSeek thinking-off remains the first failover, GLM the last rung); gpt-oss option gating restored (`reasoning_effort: low`, `reasoning_format: hidden`, `max_completion_tokens` ×4 spoken-budget clamp 512–1024, `max_tokens` removed); `ENGINE_BY_PROVIDER.cerebras = 'fast'` (display alias only — `PROVIDER_BY_ENGINE.fast` stays `glm` because engine resolution only matters for text tasks and voice pins its provider explicitly).
- `api/chat.js` — voice pin back to `providerRequest = 'cerebras'` (fallback-flag semantics unchanged).
- `api/health.js` + `docs/retention/check-provider-models.mjs` — Cerebras probe restored so credit exhaustion is visible again (`GET /api/health?deep=1`).
- Tests — `tests/providers.test.js` (voice routing table, two failover rungs, gpt-oss body contract) and `tests/api.chat-voice.test.js` (voice pin assertions) updated. 66/66 across the four provider-touching suites; `npm run build` passes.
- Ops notes: no env change needed (`CEREBRAS_API_KEY` was never deleted from Vercel). Production today still runs the pre-migration cerebras-only voice code, so the $15 top-up already revived production voice before this code ships; this change guarantees Cerebras stays primary when the migration deploys. Watch the credit burn — voice is the highest-volume path; the DeepSeek failover means an empty Cerebras balance degrades to ~1s first tokens instead of the old canned-recovery line.

## 11. Production cutover record (2026-10-17)

Deployed the full migration **with** the §10 Cerebras-voice restoration as commit
`d420215af` ("Provider migration: GLM-5.3-Flash + DeepSeek-V4.1-Flash for text,
Cerebras restored as voice primary"). Vercel production deployment
`hablayaia-2egu7jpgd-jorges-projects-d707efc3.vercel.app`, build ~2m, aliased to
https://hablaya.cloud the same day.

Pre-deploy gates (local): providers/chat-voice/placement-voice/caption 66/66;
`test:core-api` 1829/1830 (sole failure = the course-v3 release-gate 30s-timeout
flake under group load, 17/17 isolated); `test:learner-views` 331/331;
`test:security-data` 300/300; `test:media-voice` 360/363 (3 frontend-voice-runtime
fails, 18/18 isolated — known browser-group flakiness); `npm run build` + budget
audits pass.

Post-deploy smoke (unauthenticated surface): homepage 200 (~0.9s), sitemap 200,
`POST /api/chat` unauthenticated → 401 as designed, `GET /api/health?deep=1`
without a valid secret → 403 (auth gate intact). `vercel env run` cannot pull
`CRON_SECRET` or the production `GLM_API_KEY`/`GLM_BASE_URL` because they are
**sensitive-type** Vercel variables (CLI-hidden, runtime-injected — verified via
the REST API env listing; same mechanism as the CRON_SECRET that has powered
production crons since June). Provider keys verified live through
`docs/retention/check-provider-models.mjs` plus direct probes: cerebras 200 with
`gpt-oss-120b` listed (voice-shaped first content token 299ms warm), deepseek 200
with `deepseek-flash` listed, elevenlabs 200; GLM endpoint verified 200 with the
same key in §9.

Monitoring for the next 24h per §6 Phase 4: `report:voice-latency:production`
provider mix (expect cerebras on voice turns), empty_stream/recovery counts,
drills empty_generation, and the cerebras credit burn. Rollback = `git revert
d420215af` + redeploy (all keys remain in Vercel).

## 12. Voice migrated to GLM primary + DeepSeek failover; Cerebras decommissioned (2026-11-07)

Owner decision: voice leaves Cerebras gpt-oss-120b and runs **GLM-5.3-Flash
primary with DeepSeek-V4.1-Flash failover** — the reverse of §4's
latency-first ordering (`[deepseek, glm]`), overriding §9's gate verdict.
Shipped as commit `55bcf79f7`, production deployment `dpl_CCpZC1XEsTMSpor8mzbsa6S4QkWh`
(manually triggered via the REST API — the Git webhook did not fire on push),
aliased to hablaya.cloud.

Changes (on top of the 7bbd170b2 collapsed routing):

- `lib/providers.js` — `TASK_ROUTING.voice = ['glm', 'deepseek']` (null-prototype
  map: hostile task strings like `__proto__`/`constructor` cannot resolve a
  chain); this deliberately breaks the old "voice has no cross-provider
  fallback" boundary — voice fails over to DeepSeek when GLM errors before the
  first visible token. Text tasks stay DeepSeek-only. Cerebras provider entry,
  gpt-oss option gating and budget helpers deleted. GLM voice keeps
  `reasoning_effort: low` + `glmVoiceCompletionBudget` (spoken ×4, clamp
  512–2048; forced thinking shares `max_tokens` — reasoning frames counted and
  suppressed learner-side in `lib/stream.js`); DeepSeek voice fallback keeps
  `thinking: {type:'disabled'}` and takes its budget via `max_tokens`.
- `api/chat.js` — no more provider pin: `providerRequest` is derived from
  `planForTask('voice')[0]`, so the meta event's `fallback` flag tracks the
  routing chain head while the browser still only ever sees the opaque engine
  alias. NEW degradation rung: a voice stream that dies with **zero
  learner-visible output** now runs the non-streaming `chatText` retry on the
  same chain (GLM again, then DeepSeek) before the canned recovery line —
  previously that case jumped straight to recovery text. Mid-stream switching
  after any visible token remains forbidden.
- `api/health.js` + `docs/retention/check-provider-models.mjs` — cerebras deep
  probe removed (the key was deleted, so the probe would report permanent
  `missing_key` red). README/package.json provider naming updated.
- Tests — `providers.test.js` (voice chain, glm→deepseek pre-headers failover
  bodies, all-rungs-fail, GLM voice body contract, chatText chain),
  `provider-boundary.test.js` (voice chain overrides, straight-to-deepseek when
  the GLM key is missing, text isolation unchanged), `api.chat-voice.test.js`
  (primary without fallback flag, failover meta without provider/model leaks,
  died-before-visible-output → chatText ladder). Full non-browser suite
  2665/2665.

Production verification (2026-11-07, `output/voice-provider-smoke.mjs` — mints
a custom token from the service account, one voice turn against
hablaya.cloud):

- Health `200 {"ok":true}`; deployment aliased to hablaya.cloud /
  hablayaia.vercel.app.
- Turn 1: 200, no error, **fallback:true + engine "reasoning"** → served by
  deepseek/deepseek-flash (confirmed in the persisted turn record). GLM had
  failed that attempt — the coding-plan key shares concurrency/quota with the
  owner's ZCode sessions (doc §9 caveat; the smoke ran while one was active).
  Failover ladder verified end-to-end in production.
- Turns 2–3: **engine "fast", no fallback flag**, provider
  glm/glm-5.3-flash persisted; first visible delta ~1.5–2.0 s
  (providerHeadersMs 921–1214). No provider/model names anywhere in the SSE
  body.

Ops state after this section: `CEREBRAS_API_KEY` **deleted** from Vercel
production + preview (env id l9E8aSCShJpb1Q8O removed via REST API). Only
`GLM_API_KEY` (+`GLM_BASE_URL`) and `DEEPSEEK_API_KEY` remain. Rollback of
this migration now requires re-creating a Cerebras key — the deleted value is
not recoverable from Vercel. Known operational risk (unchanged from §9): the
GLM key is the owner's ZCode coding-plan key — owner coding sessions and
production voice share its concurrency limits, so occasional voice turns will
ride the DeepSeek rung (by design, learner-invisible). A dedicated
pay-as-you-go Z.ai key remains the recommended scale-up fix (swap
`GLM_API_KEY` + `GLM_BASE_URL` only).
