# Voice and Chat Flagship Audit and Implementation Plan

Date: 2026-07-13
Repository: `C:\Projectsss\hablayaia`
Scope: Talk text chat, Voice 2, captions, TTS/STT, system prompts, personas, CEFR levels, suggested prompts, conversation continuity, learner progress, and curriculum topics.
Baseline audit: 20 independent contract passes over the pre-implementation code.
Implementation status: completed in the working tree on 2026-07-13; final verification evidence is recorded below.

## Executive decision

Chat and Voice 2 have a strong base, but they are not yet at flagship quality. The current implementation has good provider isolation, audio ownership, duplicate-turn protection, language-track storage, canonical curriculum progress, and broad automated coverage. The main weaknesses are contract drift between layers:

- Visible text is normalized several times, but the normalizer cannot safely retract already-streamed symbols and does not decode apostrophe entities such as `&#39;` or `&apos;`.
- Voice starts with the full text-chat prompt, then appends voice rules that contradict parts of it. Chat-only tokens such as `==grammar marks==` and `[Correction]` can therefore reach captions and TTS.
- A selected voice prompt displays rich fields such as `promptText`, `starterTurns`, `completionGoal`, and curriculum metadata, but most of that context is not sent to the tutor model.
- The level shown by Chat/Voice can differ from the server-authoritative track level actually used by `/api/chat` and `/api/prompts`.
- Loading a saved conversation updates the Chat view but not the cross-mode conversation store, so switching to Voice can use a different conversation ID and stale messages.
- Per-turn progress is reasonably idempotent, but Voice session completion has a persistence race, uses the conversation ID as the session identity, starts its timer before connection, and displays estimated rather than confirmed XP.
- Suggested prompts use practice-volume counters as if they were weakness scores, do not use recent correctness or stuck-topic evidence, and place learner-goal prompts after the UI limit.

The implemented solution is a conservative hardening program inside the current vanilla JS, Node/Vercel, Firebase, Cerebras, and ElevenLabs stack. No rewrite was required.

## Implementation completion record

The release-blocking contracts identified in the audit are now implemented:

- One append-only streaming text policy repairs `&#39;`, `&apos;`, and double-encoded apostrophes; holds ambiguous cross-chunk entities/symbol runs; removes Voice control syntax; and prevents visible duplicate snapshots.
- Chat response choices now travel as a structured SSE `suggestions` event. The private model control line is held and stripped server-side, so learners never see `^^^`, hashes, carets, or suggestion metadata.
- Voice now uses a standalone `tutorVoiceSystemPrompt(...)`. It no longer inherits Chat correction labels, grammar markup, or quick-reply rules, and persona style is target-language-neutral.
- Selected prompt cards start a server-owned practice run. Only its opaque ID and canonical prompt ID travel from the client; the private mission, starters, completion rule, skill, and curriculum identity are reconstructed server-side.
- The visible Chat/Voice CEFR selection is the effective practice level. Prompt responses report both effective and track levels, and stale plans are not mixed into a different visible level.
- Prompt ranking no longer treats missing counters as weaknesses, uses correctness, due review, stuck-topic, next-lesson, learner-goal, recent-run, and activity-balance evidence, and returns localized recommendation reasons.
- Saved conversations hydrate the shared cross-mode conversation ID and exact ordered message history; starting a new conversation resets that shared context.
- Every turn carries a stable client turn ID and start time. Firestore message IDs and progress event IDs are deterministic, conversation counters are guarded by a turn transaction, and mid-stream continuation persists the full combined answer.
- Practice-run identity/status is durable and carried into progress evidence; generic prompt source, mode, prompt, Voice mode, session, and practice status are retained in event documents.
- Voice timers begin only after microphone connection. Each connection receives a unique server session identity but no progress award. Qualified completion requires matching per-turn evidence, retries evidence-pending completion, and shows confirmed session XP rather than `turns * 10`.
- Captions advance on first audible audio, while durable spoken history advances only after a chunk completes. Playback receipts preserve the exact confirmed heard content; unconfirmed generated lines are excluded from restored conversations. Multilingual word counting uses `Intl.Segmenter` with a CJK-safe fallback.

The tables and findings below are retained as the 20-pass baseline audit record that motivated these changes.

## Flagship completion implementation

The second implementation pass closes the remaining release-blocking contracts from the follow-up audit:

- Voice session start now records connection evidence only. It initializes a zero-XP session record without awarding XP, touching streaks, or incrementing completed sessions.
- Session completion requires at least one session turn ID and its matching server `voice_turn` evidence. Zero-turn sessions end as `ended_no_activity`; qualified completion alone awards the 20-XP bonus and increments the completed-session counter.
- Voice completion responses and documents now keep stable `startXp`, `turnXp`, `endXp`, `totalXp`, `qualified`, `turnCount`, and `activeMinutes`. Replayed progress events recover `originalXpDelta`, and already-ended sessions return their stored totals.
- Active minutes come from server-observed turn timestamps with bounded thinking gaps, so a long idle microphone connection cannot become study time.
- Durable `practiceRuns` now live under each language track. Their private missions, skills, canonical curriculum IDs, and completion rules are resolved only from the server catalog. Starting a new run supersedes the prior run; explicit dismissal, language changes, and level changes abandon it.
- `/api/chat` accepts `practiceRunId` and ignores legacy client instructional fields. Unknown prompt text remains an ordinary learner message and receives no curriculum identity. Deterministic accepted-turn rules emit one idempotent `practice_completed` event without replacing lesson mastery.
- Prompt recommendations now read stuck curriculum evidence, due vocabulary, the next lesson, learner goals, correctness, recent runs, and skill balance. Ranking is repair, due review, next lesson, goal, skill balance, then fresh generic variety. Localized reason codes explain the choice.
- `GET /api/prompts` exposes learner-safe localization keys, target phrases, reason metadata, canonical identifiers, and completion rules. It no longer exposes private `promptText`, `starterTurns`, or `completionGoal` instructions.
- The core conversation turn is persisted before final SSE completion. Chat and Voice receive a stable `turn_persisted` event, while vocabulary extraction remains asynchronous.
- Voice playback confirmation is a monotonic Firestore receipt upsert. A completed receipt cannot be downgraded by a late interrupted retry; receipt-before-message, message-before-receipt, and dead-letter reconciliation orders all converge on the same saved assistant turn.
- Saved Voice messages separate `generatedContent` from confirmed `heardContent` and store `playbackState`. Captions begin on first audible audio; only completed chunks enter heard history. Invalid heard text is not accepted as tutor-generated history.
- Conversation reloads restore the durable practice run and exact confirmed history, preserving Chat/Voice continuation after reload or a mode switch.
- Hindi, Dutch, Polish, Turkish, Indonesian, and Russian now have explicit Chat greetings and Voice recovery lines. Public prompt bodies use translated keys across all 16 locales, and quick-start user bubbles use localized copy rather than an English instructional sentence.
- One explicit level policy is shared by text and Voice: A0 native-first modeling/repetition/choices; A1 single-clause production; A2 concrete past/future exchanges; B1 sustained explanations/narratives; B2 nuance/conditionals; C1 register shifts/idioms; and C2 abstract, specialized native-register discussion.

## Release-gate status

Code completion is not the same as production release approval. The automated suite, build, i18n, CSS, toolchain, responsive, and clean-diff results are recorded at the end of this document after the final verification run.

The following gates require external services or hardware and must remain pending until they are actually executed:

- 112 live provider text probes across all language-level pairs.
- Real ElevenLabs TTS/STT smoke tests for every supported language with production-equivalent credentials.
- Physical iOS and Android sessions in all 16 languages, including Arabic RTL, CJK captions, interruption, reload, and Chat/Voice switching.
- A staging deployment with production-equivalent Firebase, provider, cron, and playback-reconciliation configuration.
- Direct production release and post-release threshold monitoring. No deployment should occur before the preceding gates pass.

## Audited baseline runtime contracts

### Text chat

1. `app/views/chat.js` normalizes the learner message, writes it to local Chat state and `conversationStore`, then posts the recent history to `/api/chat`.
2. `api/chat.js` resolves the language track, builds `tutorSystemPrompt(...)`, routes normal chat to DeepSeek, and streams SSE deltas.
3. `lib/stream.js` extracts provider deltas and applies `normalizeChatText(...)` to the accumulated provider output.
4. The client normalizes each SSE delta again and `messageBubble.js` renders it through the safe markdown renderer.
5. After the response ends, the server writes the conversation, awards a `chat_turn`, and extracts vocabulary.

### Voice 2

1. `app/views/voice2.js` captures speech through realtime STT or MediaRecorder plus `/api/stt`.
2. It appends the learner text to `conversationStore` and posts recent cross-mode history to `/api/chat` with `source: 'voice'`.
3. `api/chat.js` builds the normal tutor prompt, appends `tutorRealtimePrompt(...)`, routes Voice to Cerebras only, and streams normalized speech deltas.
4. Voice buffers deltas into sentence-sized chunks. Each chunk goes to ElevenLabs WebSocket TTS when enabled, otherwise `/api/tts`.
5. A caption is shown when the audio object is ready. Audio is serialized through one owner, with duplicate and watchdog guards.
6. The server awards a `voice_turn` after generation. The client separately calls `/api/voice/session-complete` when the learner explicitly ends the session.

### Suggested prompts and progress

1. `/api/prompts` reads the active language track, progress summary, plan, lesson progress, vocabulary, and learner goals.
2. `buildPromptCards(...)` creates deterministic cards for weak-skill practice, daily conversation, roleplay, pronunciation, grammar, vocabulary, listening, confidence, the next lesson, A0 scaffolds, and goals.
3. Chat displays a prompt strip and sheet; Voice displays one active prompt card.
4. `/api/chat` awards per-turn XP and skill practice. Canonical `topicId` values also update curriculum mission progress.
5. `/api/progress` returns the active language-track summary and canonical curriculum progress.

## 20-pass audit record

These were 20 distinct contract passes over the current implementation, not 20 repetitions of the same grep.

| Pass | Audit lens | Result |
|---:|---|---|
| 1 | Talk route ownership | Good. Text and Voice are cleanly delegated to `chat.js` and `voice2.js`; both converge on `/api/chat`. |
| 2 | Language and level resolution | Blocker. The views can change `state.level`, but `ensureLanguageTrack(...)` prefers an existing track's `cefrLevel`, so the model and prompt API can silently ignore the level shown in the UI. |
| 3 | Learner input and STT cleanup | Partial. Control characters, zero-width characters, and symbol runs are removed, but HTML entities and encoded apostrophes are preserved. |
| 4 | Provider SSE parsing | Partial. Reasoning-only frames are correctly suppressed, but a normalized full string that no longer starts with the already-emitted string is re-emitted as a new delta, duplicating visible text. |
| 5 | Apostrophe/entity rendering | Blocker. `I&#39;m` becomes visible `I&amp;#39;m` in Chat and tokenized `&amp;#39;` pieces in captions instead of an apostrophe. |
| 6 | Markdown and control-token removal | Blocker for Voice. Speech cleanup does not remove `==term==`, `[Correction]`, `[Tip]`, `[STEP n]`, or a quick-reply sentinel. |
| 7 | Caption timing and playback ownership | Good foundation. Captions follow the TTS chunk and audio ownership is serialized. Text cleanliness still depends on the incomplete speech policy. |
| 8 | Generated, captioned, spoken, and stored parity | Needs work. A chunk is added to `spokenAssistantText` before TTS success, so generated text can be persisted as if spoken even when audio never played. |
| 9 | Duplicate, interruption, and retry behavior | Good duplicate guards. Chat retry/regenerate can still leave duplicate local/store messages, and chat mid-stream provider continuation can persist only the continuation rather than the full combined answer. |
| 10 | Text-chat system prompt | Strong general pedagogy. Learner `goalHints` and `dialectChoice` are supported by the prompt function but are not passed by `/api/chat`. |
| 11 | Voice system prompt | Blocker. Voice receives chat correction/markdown/open-question rules and then conflicting voice/A0 rules. The combined A0 Voice prompt contains both “exactly one open-ended” and “do not ask broad open-ended questions.” |
| 12 | Tutor persona behavior | Needs work. Persona fragments contain language- and region-specific reactions regardless of the active target language, so a Spanish persona can contaminate Japanese, Arabic, or another target-language session. |
| 13 | Guided-prompt transport | Blocker. Voice sends the prompt's topic, ID, mode, and partial curriculum only. It does not send the visible `promptText`, `starterTurns`, `completionGoal`, scaffold, or full mission contract to the model. |
| 14 | Suggested-prompt ranking | Needs work. “Weakest skill” is the lowest practice counter, not measured weakness; a cold account defaults to speaking. Recent correctness, repair actions, spacing, and stuck curriculum topics are not read. |
| 15 | Prompt priority and localization | Needs work. Goal prompts are index 9 for A2 and index 13 for A0, while Chat requests only nine cards. Several supported target languages fall back to English prompt text, and raw category/skill identifiers are displayed. |
| 16 | Prompt lifecycle and quick replies | Needs work. An active prompt has no started/completed/abandoned state and can keep steering later turns. The quick-reply component expects `^^^suggestions: ...`, but no current tutor prompt reliably requests that format. |
| 17 | Cross-mode continuity | Blocker. `loadConversation(...)` fills Chat's local state but does not call `conversationStore.setMessages(...)` or update its conversation ID. Starting a new chat also leaves the old cross-mode store intact. |
| 18 | Per-turn progress and idempotency | Mixed. Stable progress event IDs prevent some replayed XP, but conversation writes are not keyed by a client turn ID. The persisted progress-event document also drops generic `promptId`, `voiceMode`, source, and practice context. |
| 19 | Voice-session progress | Blocker. Session completion can race the post-response conversation write, the client does not retry the endpoint's retryable 409, the event ID is tied to a conversation rather than a unique session, and elapsed time begins at view mount. |
| 20 | Topic mastery, observability, and regression coverage | Good canonical-topic foundation, incomplete general practice coverage. Course `topicId` missions are tracked, but generic prompt topics and completion goals are not. Existing green tests do not cover the blockers above. |

## Release-blocking findings

### P0-1: The streaming cleanup contract can create the exact strange-symbol symptom

Evidence:

- `lib/text-normalize.js:7` removes only symbol runs that are complete when normalization runs.
- `lib/stream.js:137-140` emits the entire new normalized snapshot if it no longer begins with the text already emitted.
- `app/views/chat.js:952-954` and `app/views/voice2.js:1717-1720` then append those deltas; neither client can retract text already displayed.

Reproduction against the current transform:

```text
provider chunk 1: "Hola #"
provider chunk 2: "$%& mundo"
server SSE delta 1: "Hola #"
server SSE delta 2: "Hola mundo"
possible accumulated UI: "Hola #Hola mundo"
```

This is an architectural streaming issue, not a CSS or caption-only bug.

### P0-2: Apostrophe entities are escaped twice and shown literally

Evidence:

- `normalizeChatText(...)` and `normalizeSpeechText(...)` do not decode safe text entities.
- `app/lib/markdown.js:5-10` correctly escapes ampersands for HTML safety, turning an already-encoded apostrophe into visible entity text.
- `app/lib/wordTokenizer.js:8-13` does the same before caption tokenization.

Current behavior from direct probes:

| Input | Chat HTML result | Voice caption result |
|---|---|---|
| `I&#39;m ready` | `I&amp;#39;m ready` | tokenized `&amp;#39;` pieces |
| `I&apos;m ready` | `I&amp;apos;m ready` | tokenized `&amp;apos;` pieces |
| `It&amp;#39;s fine` | `It&amp;amp;#39;s fine` | double-encoded entity pieces |

This directly explains why an apostrophe can appear as a run involving `&`, `#`, digits, and semicolons.

### P0-3: Voice receives contradictory chat and speech instructions

Evidence:

- `api/chat.js:182-195` builds the normal tutor prompt and then appends the realtime prompt.
- `lib/prompts.js:194-198` requires explicit `[Correction]` lines.
- `lib/prompts.js:232-243` requires chat-mode markers and open-ended questions.
- `lib/prompts.js:253-281` tells Voice not to speak correction labels, markdown, hashes, or stage directions.
- `lib/prompts.js:284-301` contains guided Voice rules that can contradict the base conversation mode.
- `lib/prompts.js:384` always appends the `==double equals==` grammar-markup hint, including Voice.

The current A0 Voice system prompt was verified to contain all of these at once:

- `[Correction]`
- `==double equals==`
- “exactly one open-ended follow-up question”
- “Do not ask broad open-ended questions”
- “Plain text with light markdown”
- “No stage directions”

The speech normalizer preserves `==subjunctive==` and `[Correction]`, so this prompt conflict is learner-visible.

### P0-4: The prompt card and the tutor do not share the same mission

Evidence:

- The prompt catalog provides `promptText`, `starterTurns`, `completionGoal`, `scaffoldLevel`, and curriculum metadata.
- `app/views/voice2.js:1481-1497` sends only topic, prompt ID, voice mode, partial curriculum, topic ID, and persona.
- `api/chat.js:182-195` uses only language, native language, level, mode, topic, and persona to construct the tutor prompt.
- The `curriculum`, `topicId`, `skillTargets`, and `vocabDomains` fields are used for progress writes but not to instruct the tutor.

The learner can therefore see one mission while the model receives only a generic topic label and mode.

### P0-5: UI level and effective tutor level can disagree

Evidence:

- Chat changes local level in `app/views/chat.js:712-718`.
- Voice changes local level in `app/views/voice2.js:2360-2368`.
- Neither path persists a language-track level or explicitly defines the change as session-only difficulty.
- `lib/languageTracks.js:258-268` prefers the existing track level over the incoming level.
- `/api/prompts` is called with `language` and `limit`, not the visible level (`app/views/chat.js:475-482`, `app/views/voice2.js:442-444`).

The result can be a B1 label and B1 analytics around an A2 system prompt and A2 prompt catalog, or the reverse.

### P0-6: Saved Chat to Voice handoff can use stale conversation data

Evidence:

- `app/views/chat.js:1070-1127` loads saved messages into Chat-local state only.
- It does not update `conversationStore` with the loaded conversation ID or message list.
- `app/views/voice2.js:1188-1195` builds model history from `conversationStore`, not Chat-local state.
- `app/views/voice2.js:2674-2678` also adopts the store's conversation ID.

This breaks the flagship promise that switching modes continues the exact same tutoring thread.

### P0-7: Voice session completion is not reliable or truthful enough

Evidence:

- The timer starts at view mount (`app/views/voice2.js:556-565`), before the microphone connects.
- Ending calls `/api/voice/session-complete` once and only logs failures (`app/views/voice2.js:1911-1926`).
- The endpoint intentionally returns retryable `voice_session_evidence_pending` when the asynchronous conversation write has not appeared yet (`api/voice/session-complete.js:35-48`).
- The client has no retry/backoff for that response.
- The progress event ID is `voice-session:${conversationId}` (`api/voice/session-complete.js:54-68`), so multiple voice sessions that continue one conversation collapse into one event.
- `session_ended` awards 20 XP, while the summary UI displays only `turns * 10` (`app/views/voice2.js:1950-1959`).
- The `sessions` summary counter increments only for `session_started`, but Voice never writes that progress event (`lib/progress-events.js:250`).

## Important non-blocking findings

### Prompt recommendations are activity-balanced, not mastery-adaptive

`lib/promptCatalog.js:105-116` finds the lowest value in `summary.skills`. Those values are increment-only practice counters (`lib/progress-events.js:108-117`), capped at 100. They are not correctness, confidence, retention, pronunciation, or mastery estimates. A brand-new account is labeled as weakest in speaking because all values are zero and speaking is first.

`/api/prompts` does not read correctness records or `curriculumProgress`, so it cannot prioritize a stuck topic, failed mastery skill, overdue spaced review, or recent pronunciation weakness.

### Learner-goal prompts are generated but hidden by ordering

Direct catalog probes show:

- A2 with a next lesson and goal: 10 cards; goal card at index 9. Chat asks for nine cards.
- A0 with a next lesson and goal: 14 cards; goal card at index 13. Chat asks for nine cards and Voice hydration caps the API at twelve.

The most personal prompt can therefore be unreachable while generic prompts are always shown.

### Generic prompts are not durable topic progress

Only recognized canonical `topicId` values update `curriculumProgress`. Generic prompt topics such as `daily warm-up`, `cafe roleplay`, and `confidence builder` have no canonical topic ID. Their `promptId` and `voiceMode` are passed into `awardProgressEvent(...)`, but `lib/progress-events.js:319-344` persists only curriculum context and summary fields, not the generic prompt run.

The system cannot currently answer reliably:

- Which prompt missions were started, completed, abandoned, or repeated?
- Which topics were practiced outside the canonical course path?
- Did a prompt meet its `completionGoal`?
- Which suggestions are becoming repetitive?

### Quick replies have no reliable producer contract

`app/components/quickReplies.js` parses a raw `^^^suggestions: a | b | c` trailer. The current tutor system prompt does not instruct Chat to emit that trailer, so the feature depends on model improvisation or legacy behavior. If the same token appears in Voice, speech cleanup preserves it.

### Persona copy is not target-language safe

The persona fragments in `lib/prompts.js:303-323` include Spanish, Italian, Brazilian Portuguese, and French reactions as inherent persona behavior. Persona warmth and teaching style should survive across languages, but fixed-language interjections should be conditional on the active target language.

### Chat retry and provider continuation need stronger turn identity

- `retryFailedMessage(...)` removes one Chat-local user message but not its already-appended `conversationStore` or visible bubble.
- Regeneration resends the last user text as an additional user turn.
- The server's progress event can deduplicate a matching retry, but Firestore conversation messages are added with random document IDs and can duplicate.
- On chat mid-stream provider continuation, a fresh transform can overwrite `assistantText` with only the continuation for persistence even though the client saw the earlier partial text too.

### Voice transcript metrics can diverge from playback and language

- `spokenAssistantText` is updated before TTS has actually produced audible output.
- The summary's learner word count uses whitespace splitting, which materially undercounts Chinese and Japanese speech.
- The summary uses estimated XP instead of the server's progress result.

## What is already strong and should be preserved

- Voice is routed to Cerebras only; it does not retry mid-stream onto a stylistically different model.
- Text Chat and Voice use one authenticated server route, shared conversation persistence, and language-track ownership.
- Realtime STT and MediaRecorder fallback coexist.
- Duplicate final STT suppression, semantic TTS-chunk suppression, active-audio replacement, and audio watchdog cleanup are present.
- Captions are tied to the chunk prepared for playback rather than cumulative SSE text.
- ElevenLabs WebSocket TTS is readiness-gated and falls back to HTTP TTS.
- Provider reasoning-only frames are suppressed before learner output.
- Progress events use Firestore transactions and event IDs for replay protection.
- Canonical curriculum topics require explicit mastery-check evidence before unlock.
- The repo has useful focused test groups and 16-locale audit coverage.

## Implementation plan

### Phase 0: Freeze the contracts with failing regression tests

Goal: reproduce every blocker before behavior changes.

1. Add a table-driven assistant-text corpus covering:
   - `&#39;`, `&#x27;`, `&apos;`, and double-encoded apostrophes;
   - entities split at every SSE boundary;
   - `$%&`, `#$%&`, markdown, `==term==`, `[Correction]`, `[Tip]`, `[STEP 1]`, SSML, URLs, emoji, RTL text, CJK punctuation, currency, and legitimate ampersands;
   - malicious HTML entities, proving decoded text is always escaped before DOM insertion.
2. Add streaming tests that split every artifact at every character boundary and assert monotonic output with no re-emitted prefix.
3. Add prompt-snapshot tests for every CEFR level and Voice mode. Assert that Voice contains no chat renderer instructions or learner-visible control markers.
4. Add cross-mode tests for new chat, loaded saved chat, deleted/hidden chat, Chat-to-Voice, and Voice-to-Chat.
5. Add Voice session tests for delayed conversation persistence, two sessions on one conversation, retry, route unmount, and duplicate completion calls.
6. Add prompt-ranking tests for cold start, learner goals, a stuck topic, overdue review, pronunciation weakness, and recently used prompts.

Acceptance gate: the new tests fail for the current known reasons and no unrelated baseline test regresses.

### Phase 1: Build one streaming-safe text policy

Goal: no learner ever sees or hears transport, markup, entity, or control-token debris.

1. Replace per-delta cleanup with a stateful `createAssistantTextStreamNormalizer({ surface })` contract.
2. Keep a small unsafe tail buffer for incomplete entities, symbol runs, markdown delimiters, and bracketed control labels. Commit only stable text; flush safely at stream end.
3. Decode an allowlisted set of text entities before rendering, including one bounded recursive pass for double-encoded apostrophes. Never insert decoded text as raw HTML; Chat still goes through `renderMarkdown(...)` and captions through escaped tokenization.
4. Define separate policies:
   - `chat`: preserve allowed light markdown and `==grammar marks==`, remove transport/control debris;
   - `speech`: convert allowed emphasis to plain text and remove grammar wrappers, correction/tip/step labels, stage directions, URLs, SSML, emoji glyph instructions, and suggestion sentinels;
   - `storage`: persist canonical clean text plus optional raw-provider diagnostics only in restricted logs, never learner history.
5. Normalize the accumulated response once. Stop independently normalizing the same delta in the server transform, view, bubble, caption, and TTS route unless a boundary has a distinct safety reason.
6. Add artifact-class telemetry with counts only—never raw learner/tutor content.

Acceptance gate:

- Zero forbidden artifacts in Chat HTML, caption text, TTS input, copied text, saved history, translations, and cross-mode history.
- All entity and symbol split-boundary tests pass.
- Legitimate apostrophes, currency, ampersands, multilingual punctuation, and RTL text are unchanged.

### Phase 2: Separate Chat and Voice prompt contracts

Goal: the model receives one coherent instruction set for the active surface.

1. Split the current builder into a shared pedagogy core plus `buildChatTutorPrompt(...)` and `buildVoiceTutorPrompt(...)`.
2. Do not put chat renderer markup, `[Correction]`, `[Tip]`, `[STEP n]`, markdown instructions, or quick-reply sentinels in Voice.
3. Resolve conflicts explicitly by mode:
   - A0 and guided repeat/listen modes may use choices or repeat-after-me instead of open questions;
   - free talk gets one natural follow-up;
   - explicit corrections in Voice are delivered as natural recasts unless a guided repair mode requires one concise spoken correction;
   - pronunciation mode gets one pronounceable target, not a visual IPA-heavy monologue unless the learner asks for it.
4. Pass the resolved language track's `goalHints` and `dialectChoice` into both prompt builders.
5. Make persona traits language-neutral by default. Add fixed-language reactions only when they match the active target language.
6. Add per-level, testable turn policies: maximum spoken sentences, target-language ratio, scaffold style, vocabulary ceiling, correction density, and question type.

Acceptance gate: one snapshot per 7 CEFR levels x 6 Voice modes x representative personas contains no contradictory rule pairs.

### Phase 3: Make selected prompts a server-resolved practice contract

Goal: the tutor, UI, and progress system agree on the mission.

1. Introduce a compact `practiceContext` with:
   - `promptId`, `version`, `category`, `skill`, and `voiceMode`;
   - canonical `topicId`/`lessonId` when applicable;
   - `promptText`, `starterTurns`, `completionGoal`, and `scaffoldLevel`;
   - `canDo`, `skillTargets`, `vocabDomains`, and grammar focus.
2. Resolve known prompt IDs and canonical topics on the server. Treat client context as a hint, not authoritative curriculum data.
3. Include the resolved practice context in the model prompt and in the persisted turn/event record.
4. Add a prompt-run lifecycle: `started`, `completed`, `abandoned`, `superseded`, with a unique `promptRunId`.
5. Define deterministic completion rules per prompt type. Do not rely only on a model's self-assessment.
6. Clear or transition `activePrompt` when complete, dismissed, superseded, language/level changes, or a saved conversation with different context loads.
7. Replace raw quick-reply sentinels with a structured SSE event such as `{ event: 'suggestions', items: [...] }`, with language, length, and count validation.

Acceptance gate: a selected card's displayed mission, model context, progress event, session summary, and resumed history use the same versioned practice context.

### Phase 4: Fix level ownership and recommendation quality

Goal: the visible level is the effective level, and recommendations reflect learning evidence.

1. Decide and encode one of two honest concepts:
   - persistent CEFR track level, changed through the language-track/profile API; or
   - session-only practice difficulty, visibly labeled as such and stored separately from CEFR mastery.
2. Return `effectiveLevel` in `/api/chat` metadata and `/api/prompts`, then assert it matches the UI before the first model delta.
3. If the level is changed, invalidate and reload prompts with the effective level.
4. Replace `weakSkill(summary)` with an evidence-ranked policy using:
   - recent correctness and pronunciation evidence;
   - curriculum repair/stuck-topic state;
   - overdue spaced review;
   - practice balance;
   - learner goals and dialect;
   - recent-prompt penalties and diversity.
5. Treat cold start as onboarding: next lesson and learner goal first, not “weakest speaking.”
6. Guarantee a learner-goal or next-course prompt in the first three cards when available.
7. Localize prompt text/hints and category/skill labels for all 16 supported locales. Never show identifiers such as `next_lesson` or `a0_survival` raw.

Acceptance gate: recommendation fixtures explain why each top card was selected, and the reason is backed by server data.

### Phase 5: Make conversation and progress writes truly idempotent

Goal: switching, retrying, reconnecting, or ending cannot corrupt context or inflate/lose progress.

1. Add a client-generated `turnId` before the user bubble is appended.
2. Use deterministic Firestore message IDs derived from `turnId` and role, or a turn document containing both messages.
3. Use the same `turnId` for retry and regenerate semantics that are explicitly defined:
   - retry replaces a failed attempt;
   - regenerate creates a new assistant attempt linked to the same user turn without adding another user turn or XP event.
4. Persist the full combined assistant text across a mid-stream provider continuation.
5. Update `conversationStore` whenever Chat loads, clears, deletes, or switches a conversation. Normalize loaded messages before they can enter another mode.
6. Persist prompt run, topic, mode segment, effective level, and persona on the conversation/turn so a reload can resume accurately.
7. Preserve the server as the source of truth for XP/streaks and return the committed `xpDelta` to the UI.

Acceptance gate: retries, double taps, refreshes, and cross-mode switches create one logical user turn, one progress event, and the expected assistant attempts.

### Phase 6: Give Voice sessions a real server identity

Goal: a Voice session is measurable, retryable, and truthful.

1. Create a unique `voiceSessionId` on successful connection, not at view mount.
2. Record server-observed `connectedAt`, first voice turn, last voice turn, and ended state in the active language track.
3. Use `voiceSessionId` for the session-ended event ID so multiple sessions can continue one conversation.
4. Make completion idempotent and retryable. On evidence-pending, retry with bounded backoff. On route unmount/page hide, use a keepalive request and reconcile incomplete sessions server-side.
5. Derive active minutes from server-observed evidence, bounded by turn timestamps, rather than trusting pre-connect client time.
6. Return the committed progress result and render actual XP, badges, minutes, and topic progress in the summary.
7. Count learner words with `Intl.Segmenter` or language-aware grapheme/token logic for CJK and whitespace-delimited languages.
8. Track generated, captioned, first-audible, completed-audio, interrupted, and failed-TTS states separately. Preserve a clean transcript, but do not label unplayed text as spoken.

Acceptance gate: two Voice sessions on one conversation both complete once, and the UI summary exactly matches `/api/progress` afterward.

### Phase 7: Flagship verification and release

1. Run focused unit/contract tests, then `test:core-api`, `test:learner-views`, `test:media-voice`, responsive Chat/Voice shards, i18n audit, build, and release audits.
2. Run authenticated browser sessions for:
   - desktop Chrome and Edge;
   - Android Chrome;
   - iPhone Safari;
   - slow network, TTS WebSocket disabled, HTTP fallback, mic denial, interruption, provider timeout, and reconnect.
3. Exercise all 7 CEFR levels, all 6 guided/free Voice modes, all 16 target languages, RTL captions, and at least two native-language settings.
4. Validate the new text/prompt/session contracts on production-equivalent staging. Compare artifact rate, first-audible latency, turn failure, duplicate suppression, prompt completion, and progress reconciliation.
5. Release directly to production only after staging and the required device/provider matrix pass. Monitor the approved thresholds immediately and roll back if any threshold is breached; do not use a percentage canary.

## Flagship acceptance criteria

### Text and speech correctness

- No `&#39;`, `&apos;`, double-encoded entities, orphan hashes, symbol runs, SSML, markdown wrappers, correction labels, step labels, suggestion sentinels, or stage directions are visible or spoken.
- Chat preserves safe markdown; Voice contains natural plain speech only.
- Captions, TTS input, transcript, copied text, translation input, and saved history agree on the canonical wording.

### Tutor quality

- One non-contradictory system prompt applies per surface and mode.
- The effective CEFR level and learner goals/dialect are reflected in every turn.
- The selected prompt's mission and completion goal are known to the model.
- Personas provide consistent temperament without contaminating the target language.

### Continuity and progress

- Chat-to-Voice and Voice-to-Chat preserve the exact conversation ID, ordered messages, persona, target/native language, effective level, and active practice context.
- Every logical turn is awarded once; retries and regenerations cannot inflate XP.
- Every Voice session has a unique identity and eventually reaches completed or reconciled status.
- Session summaries match committed server progress.
- Canonical topic mastery advances only from valid canonical evidence; generic practice remains visible as prompt/practice history without pretending to be curriculum mastery.

### Suggested prompts

- The first three recommendations have explainable evidence.
- Learner goals and next-course work are never hidden behind generic-card limits.
- Cold start never claims an evidence-based weakness that does not exist.
- Recently completed prompts rotate out unless spaced repetition calls them back.

### Operational quality targets

- Artifact rate: zero in deterministic tests and below 0.1% of sampled production assistant turns by artifact-class telemetry.
- Duplicate audible tutor chunks: zero in deterministic tests.
- Progress reconciliation: 100% of accepted logical turns and ended Voice sessions are either committed or visibly pending retry.
- First audible Voice response: measured by device/network class, with regressions blocked against the current verified baseline rather than one global synthetic number.

## Verification completed after implementation

- New focused regression coverage includes zero-turn completion, qualified completion, duplicate completion, committed-but-lost responses, pending/mismatched evidence, receipt-before-message, monotonic receipt retries, practice start/complete/abandon/supersede, Voice-only thresholds, unknown prompt injection, reload restoration, localized prompt projection, and recommendation priority.
- Deterministic Voice policy matrix: all 16 languages × 7 levels × 6 Voice modes passed, for 672 cases.
- Deterministic text policy matrix: all 16 languages × 7 levels passed, for 112 cases.
- Suggested-prompt localization matrix: all 16 languages × 7 levels passed, for 112 pairs; every public title, display body, and recommendation reason resolved to non-empty localized copy, with private mission fields absent.
- Complete non-browser suite: 82 files and 826 tests passed on the final built tree.
- `test:core-api`: 42 files and 492 tests passed.
- `test:learner-views`: 23 files and 155 tests passed.
- `test:media-voice`: 12 files and 112 tests passed.
- `test:security-data`: 3 files and 233 tests passed.
- Responsive browser matrix passed as four isolated shards: Landing 10, Dashboard 4, Practice 5, and Chat/Voice 7, for all 26 cases in the shared browser file. The aggregate command timed out under one six-minute process, so the same supported groups were rerun sequentially to obtain definitive results.
- Production build passed, including CSS/JS bundling, generated static output, service-worker references, and all performance budgets. Build ID: `build-9b7ae626d7e7`.
- `audit:i18n`: 16 locales and 915 learner-visible keys passed, including starter packs, Karaoke, and generated SEO.
- `audit:toolchain` passed for pinned Tailwind, Lightning CSS, and PostCSS dependencies.
- `audit:css:strict` passed with balanced markers, split ownership, and no hardcoded consumer-color failures.
- The complete `audit:release` chain passed: toolchain, CSS, strict CSS, i18n, access policy, and performance.
- `git diff --check` passed; line-ending notices are Windows checkout warnings, not content errors.
- UTF-8 byte/codepoint probes confirmed the apparent mojibake in PowerShell output is terminal display decoding, not corrupted source text.

## Release validation still required

- Run 112 authenticated live provider text probes across all language-level pairs.
- Run real TTS/STT smoke tests for all 16 supported languages with production-equivalent Cerebras and ElevenLabs credentials, deliberately covering apostrophes, contractions, interruption, TTS failure, session end, reload, and Chat handoff.
- Inspect the resulting Firebase conversation, practice-run, playback-receipt, Voice-session, progress-event, and progress-summary documents to confirm production indexes and reconciliation behavior.
- Run the full 16-language matrix on physical iOS and Android sessions, including Arabic RTL, CJK captions, and Devanagari/Cyrillic scripts.
- Deploy to production-equivalent staging and pass the preceding provider/device checks.
- Release directly to production only then. Monitor unmatched receipts, XP reconciliation, artifacts, 5xx rates, and first-audible p95; roll back if unmatched receipts persist beyond five minutes, XP reconciliation is below 100%, Voice 5xx exceeds 1%, or first-audible p95 regresses more than 20%.

No production deployment, provider credential change, Firebase rule/index change, or feature-flag mutation was performed by this implementation pass.
