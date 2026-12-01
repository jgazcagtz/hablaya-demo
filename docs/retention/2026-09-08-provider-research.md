# Provider and learning-product evidence

Research checked: **2026-09-09**. The filename retains the audit start date.

Scope: current repository code, official provider documentation and public metadata, read-only model-list requests with the project's existing production environment, official competitor product/help pages, and primary learning research. No paid inference, speech generation, transcription, raw learner conversations, provider configuration changes, or production deployment was performed for this research. Competitor mobile applications were not exercised; their documented functionality is not independent proof of quality or retention.

## Current provider map

| Surface | Inspected implementation | Configured behavior |
| --- | --- | --- |
| Foreground Chat and Voice | `lib/providers.js`, `api/chat.js` | Cerebras-only `chat_foreground` and `voice`; `gpt-oss-120b`, low reasoning, hidden reasoning for foreground speech/text. Voice completion budget includes reasoning allowance, not just spoken words. |
| Recap and vocabulary enrichment | `lib/summarize.js`, `lib/vocab-extract.js`, `api/chat.js` | `chat_background` uses DeepSeek. Registered background enrichment runs after foreground streaming using `waitUntil`. |
| Captions | `api/translate.js` | Plain-text `chatText`, DeepSeek then Cerebras, 400-token request cap, existing provider deadline and translation cache. No JSON schema. |
| Planning/structured results | `lib/providers.js` | Cerebras with DeepSeek fallback; DeepSeek uses JSON object output and local schema validation; V4 thinking already disabled for structured requests. |
| TTS | `lib/elevenlabs.js`, `api/tts.js` | HTTP streaming MP3 and optional timestamp stream. Auto Flash 2.5 for low-latency/short turns, Turbo 2.5 otherwise. Persona/language voice resolution, speech speed, dictionaries and prior-text continuity exist. |
| STT | `lib/elevenlabs.js`, `api/stt.js`, `api/voice/realtime-token.js` | Batch `scribe_v2`; realtime `scribe_v2_realtime` through server-minted single-use tokens. |
| Optional pilots | `lib/elevenlabs.js`, `.env.example` | TTS WebSocket, agent coach, cloning and media generation have separate feature gates. Presence in code or example env does not prove production activation. |

Server-only environment names include `CEREBRAS_API_KEY`, `CEREBRAS_MODEL`, `DEEPSEEK_API_KEY`, `DEEPSEEK_MODEL`, `ELEVENLABS_API_KEY`, `ELEVENLABS_MODEL`, `ELEVENLABS_STT_MODEL`, language/persona voice keys and feature flags. No secret values are included here.

### Project account metadata

Executed `npx vercel env run -e production -- node docs/retention/check-provider-models.mjs`. The script performs only GET model metadata, prints allowlisted model IDs and HTTP status, and never prints environment values other than approved model names.

| Provider | Result | Interpretation |
| --- | --- | --- |
| Cerebras | HTTP 200; `gpt-oss-120b` listed; configured model `gpt-oss-120b` | Existing account exposes the configured model. No inference quality, credit or load proof. |
| DeepSeek | HTTP 200; `deepseek-v4-flash` and `deepseek-v4-pro` listed; configured model `deepseek-v4-flash` | Pro is available in account metadata, but HablaYa currently uses Flash. No automatic model switch was made. |
| ElevenLabs | HTTP 200; `eleven_flash_v2_5`, `eleven_turbo_v2_5`, `eleven_multilingual_v2` listed; configured model `auto` | TTS models are listed. This catalog did not list Scribe; it does not establish STT entitlement or denial. Voice library access, feature flags, plan rates and real microphone success were not checked by this request. |

## Verified provider contracts

**Cerebras.** Public model metadata currently lists `gpt-oss-120b` with streaming and structured output, text input, 131,072 context tokens, 40,960 maximum completion tokens, and no parallel tool calling. Public prices are $0.35 per million input tokens and $0.75 per million completion tokens. The existing low/hidden reasoning request options are documented; hiding reasoning does not remove its token cost. These are provider limits and list prices, not HablaYa latency measurements or a project invoice. Sources: [public model metadata](https://api.cerebras.ai/public/v1/models), [reasoning](https://inference-docs.cerebras.ai/capabilities/reasoning).

**Cerebras caching.** GPT-OSS has automatic prefix caching; an optional stable `prompt_cache_key` influences routing. Documentation describes 128-token blocks and possible eviction after five minutes. Cached input is still billed at the standard input rate. Any future key should be opaque, scoped to a user/conversation and prompt version, and contain no personal data. This is a possible latency optimization, not an established cost saving; no key was added. Source: [prompt caching](https://inference-docs.cerebras.ai/capabilities/prompt-caching).

**DeepSeek.** Official model IDs remain `deepseek-v4-flash` and `deepseek-v4-pro`; current versions are Flash-0731 and Pro-0813. Both support streaming, JSON output, 1M context and a documented maximum 384K output. Thinking defaults to enabled/high; the API explicitly supports `thinking: { type: 'disabled' }`. Source: [first API call](https://api-docs.deepseek.com/), [thinking mode](https://api-docs.deepseek.com/guides/thinking_mode/).

Current prices in USD per million tokens, checked on the live trailing-slash pricing page:

| Model | Input cache miss off-peak / peak | Input cache hit off-peak / peak | Output off-peak / peak |
| --- | --- | --- | --- |
| DeepSeek V4 Flash | 0.22 / 0.44 | 0.007 / 0.014 | 0.66 / 1.32 |
| DeepSeek V4 Pro | 0.66 / 1.32 | 0.022 / 0.044 | 1.98 / 3.96 |

Peak hours are Monday-Friday 01:00-04:00 and 06:00-10:00 UTC. Search-index snippets returned older, conflicting prices; the fetched current page takes precedence. Source: [models and pricing](https://api-docs.deepseek.com/quick_start/pricing/).

DeepSeek automatically caches matching prefixes. Cache reuse is not a substitute for minimizing learner data or validating user ownership. Measure reported hit/miss usage before projecting savings. Source: [context caching](https://api-docs.deepseek.com/guides/kv_cache/).

**ElevenLabs.** Flash/Turbo 2.5 support the app's low-latency TTS use; official model documentation lists 32 languages and a 40,000-character input limit for Flash. Scribe v2 and realtime Scribe provide speech recognition and timestamps. These are not phoneme-accuracy or certified pronunciation assessments. Single-use frontend tokens expire after 15 minutes and are consumed when used, so a new socket attempt needs a fresh token. Sources: [models](https://elevenlabs.io/docs/overview/models), [single-use tokens](https://elevenlabs.io/docs/api-reference/tokens/create).

The current public API page quotes Flash/Turbo at $0.05/1,000 characters, batch Scribe at $0.22/hour, realtime Scribe at $0.39/hour, and audio isolation at $0.12/minute. A distinct agent speech engine is priced by session minutes. Subscription entitlements/promotions and actual billable duration may affect project charges. Published 75ms TTS and 150ms STT figures describe provider components, not speech-end-to-first-audio in HablaYa. Source: [API pricing](https://elevenlabs.io/pricing/api).

## Implemented provider change

Problem: caption translation used a plain-text request and therefore inherited DeepSeek V4's default high reasoning under an intentionally short deadline. Reasoning can consume output allowance before translated text appears; its real incidence and latency were not measured.

Change: `lib/providers.js` now explicitly disables V4 thinking for `caption_translation`. JSON requests retain their existing policy. Conversation, pedagogical reasoning, background recap, provider routing, content, and token/deadline limits are unchanged.

Expected benefit: avoid unnecessary reasoning on short captions, reducing possible deadline failures and reasoning-token consumption. No measured latency, billing or retention reduction is claimed.

Acceptance evidence: `npx vitest run tests/providers.test.js` passed **19/19 tests**. Added tests inspect the outbound request, preserve caption fallback to Cerebras without a DeepSeek-only field, and assert unchanged background/conversation/reasoning policies. These tests mock `fetch`; they do not validate provider educational quality. Rollback is reverting this caption condition and its focused tests. No environment or storage migration is required.

## Competitor findings and product fit

| Product and official evidence | Documented functionality | Fit for HablaYa and limitations |
| --- | --- | --- |
| [Speak: Made For You](https://help.speak.com/en/articles/11565779-what-are-made-for-you-custom-lessons) | End-of-lesson takeaways from Free Talk/Roleplay mistakes and practice tied to prior mistakes/interests. | Connect existing summaries and learner state to one reusable next-session task. Do not add an expensive new lesson-generation call after every turn. Functionality is documented; return-rate impact is unproven. |
| [Duolingo: Video Call design](https://blog.duolingo.com/ai-and-video-call/) | Level, conversational purpose and character-specific behavior guide calls; structured evaluation keeps the conversation on track. | Use a clear communicative objective and differentiated teaching approaches in existing tutor prompts. Do not copy its persona, interface or assume intermediate evaluation calls are necessary here. |
| [Praktika: voice and lesson settings](https://intercom.help/praktika-ai/en/articles/12008430-the-tutor-voice-is-robotic-and-unnatural-the-tone-doesn-t-feel-human-or-emotionally-responsive-how-can-i-change-that) | Feedback intensity, speaking speed and response length controls; tutor switching. | Existing `lib/voice-preferences.js` can support learner control without duplicating modes. Tutor differentiation should be teaching style and interaction, not accent stereotypes. |
| [Loora: official product page](https://www.loora.com/) | Describes open conversation, interview/meeting scenarios, feedback and lesson summaries. | Standalone role-play and professional practice are plausible uses of existing practice context. Pronunciation/accent claims are marketing statements; they do not establish that HablaYa's transcription pipeline can make equivalent assessments. |

## Learning evidence and bounded additions

[Ammar and Spada (2006)](https://doi.org/10.1017/S0272263106060268) studied 64 grade-six ESL learners and a specific possessive-determiner target over four weeks. Feedback conditions improved learning; prompts were more effective overall than recasts, with proficiency-related differences. This supports adaptive correction and opportunities for self-repair, not a universal rule to recast beginners or correct every turn. Application to adults, other languages and AI voice sessions requires evaluation.

[Karpicke and Roediger (2008)](https://doi.org/10.1126/science.1152408) tested retrieval of foreign-language vocabulary. Repeated retrieval after initial success improved delayed recall, while further study alone did not. This supports asking learners to use a corrected expression again later, not merely showing a correction card. It establishes memory retention in an experiment, not app D1/D7 retention or conversational transfer.

The strongest next addition is a compact task -> selective feedback -> learner retry -> later reuse loop, using existing practice runs, learner state and summary components. All rows below are recommendations unless implemented separately in the main audit.

| Addition | Learner need and audience | Reuse, effort, API cost | Hypothesis and success measure |
| --- | --- | --- | --- |
| Reuse one recent correction in the next session | Returning learners need evidence that practice addresses their needs; all levels with bounded scaffolding. | Existing `lib/learner-state.js`, `lib/practice-runs.js`, `lib/practice-context.js` and summaries; medium effort. Prefer an existing validated correction, no extra model pass. | Learner sees continuity and practices retrieval. Measure independently successful reuse, task completion, then D7 return against a pre-defined comparison cohort. |
| Standalone short scenario using existing modes | Learners without a course assignment need a relevant, achievable start. | Existing mission/practice catalog and Voice route; low-to-medium effort. Normal turns only. | Reduce decision friction. Measure dashboard-to-successful-start and completed communicative tasks; elapsed minutes alone are insufficient. |
| Feedback intensity surfaced consistently | Flow-focused learners and accuracy-focused learners need different intervention timing. | Existing voice preferences and prompts; low effort where controls already exist. No extra request. | More appropriate feedback may improve completion and willingness to speak. Measure completion, learner speaking share and feedback helpfulness. |
| Additional named tutors | Useful only when a distinct teaching approach or verified voice need is underserved. | Existing personas/voice mapping; medium validation effort; normal speech charges, possible voice entitlement differences. | Defer until current personas are evaluated. Measure approach preference and matched learning benefit, not selection clicks. |

## Cost and measurement gaps

`api/tts.js` counts requested characters against a daily quota; that is not a complete provider invoice. The inspected `lib/stream.js` captures frames/characters and reasoning diagnostics, but does not account for billable token usage, cache-hit tokens or speech charges. Do not equate hidden reasoning or shorter visible answers with low token cost.

For synthetic representative sessions, total cost should include input/cache/output tokens, generated speech characters, batch-transcribed duration, realtime connected/billable duration, any audio isolation, retries, and optional agent-session minutes. Track obsolete speech generated after interruption separately. Reconcile those units to current account rates before giving a dollar-per-session claim.

Baseline matrix to collect before a provider change: A0/A1, B1/B2 and C1/C2; supported target/native language pairs; short and long sessions; code switching; caption translation; correction/retry; silence; poor network; interruption and fallback. Record startup time, speech-end-to-first-audio p50/p95, translation success, duplicate playback, task completion, teacher-reviewed feedback accuracy, and total provider units. Use fictional prompts and opt-in controlled recordings.

The current pronunciation endpoint combines transcript matching and timing. Even a non-null number from that pipeline is a practice proxy, not phonetic accuracy; a missing number must not render as zero. Scribe metadata does not justify pronunciation-specific scoring. No provider switch or additional scoring service is part of this change.

No before/after live latency benchmark, learning-gain experiment, post-release retention cohort or full per-session invoice was collected here. Account model-list success is narrower evidence than real authenticated browser, microphone, regional network, supported-language or billing success.
