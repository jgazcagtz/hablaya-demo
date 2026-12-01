# Course V3 Foundation Upgrade (A0–A2, EN) — Owner Runbook

Status after this change set: all quality gates pass locally (`node scripts/audit-content.mjs`,
`node scripts/audit-course-audio.mjs`, `npm test`, `npm run test:core-api`,
`npm run test:learner-views`). Production remains fail-closed: the release flags below are
**not** set anywhere by default, and no ElevenLabs spend was incurred.

## What changed

- **Content depth (A0–A2, EN + ES mirror):** 28 vocabulary items per chapter (was 16) with
  `exampleAudioText` on every item; 4 readings + 4 listenings per chapter (was 2), spread across
  the full CEFR word/duration bounds; 9–12 exercises per lesson (was 3–6) across ≥5 interaction
  kinds, including new `multi_choice`, `word_bank`, `sorting`, `listen_then_choose`,
  `listen_then_tap`, and `shadow` renderers in the lesson player.
- **Quality bugs fixed:** duplicate prompts inside a lesson (A0 copy-the-model now varies the
  instruction and the distractor per exercise, and the audit fails `quality_no_padding` on any
  identical (type, prompt, options) tuple); answer leakage above A0 (prompts give a frame, hints
  give strategy + partial cue; the full model only appears in post-submission feedback;
  production answers accept 3+ formulations); recycled vocabulary must now show a real corpus
  bridge to the new chapter (audit `recycling_without_corpus_bridge`); listen/dictation
  exercises reference resolvable audio assets, and `lessonWithPrivateAudio()` only attaches a
  pre-generated file when the asset's text matches the exercise stimulus, so a reviewed URL can
  never be mapped onto the wrong exercise.
- **Runtime:** lesson exercise cap raised 8 → 12; tap-to-pair and tap-to-order boards replace
  the `<select>` UIs (same serialized answer contracts, keyboard/aria support); after-lesson
  practice rail links `dictation-dash`, `cloze-rush`, `echo-rush`, and `roleplay-replies`,
  which now award durable XP (removed from `BETA_GAME_MODES`; their challenge content comes
  from course chapters).
- **Audio contract:** every speakable string carries `audioText` (vocab surfaces +
  `exampleAudioText`, every listening/dictation/shadow stimulus, translate cues, match terms,
  reading listen-alongs). Chapter-level `stimulusAudio` assets give each unique stimulus a
  deterministic id; TTS-clean rules (no speaker labels, no stage directions, ≤1200 chars) hold.

## Audio generation (owner-run; costs money)

Dry-run (free, no provider calls, no files written):

```bash
node scripts/generate-course-audio.mjs
```

Paid run (whole catalog, dialogue strategy; requires `ELEVENLABS_API_KEY`):

```bash
node scripts/generate-course-audio.mjs --execute \
  --strategy=dialogue_v3 \
  --ack=<print the ack value from the dry-run's executeGuard> \
  --languages=en,es \
  --concurrency=2
```

Scope the spend with `--levels=A0,A1,A2` and/or `--max-assets=N`. The plan now covers chapter
listening dialogues **and** every exercise stimulus asset: the full dry-run reports
**1236 assets / 1251 chunks / ~271k budget characters / ~271k credits / ≈ $26.89 estimated**
(model `eleven_v3`). A foundation-only run is roughly a third of that. No provider calls are
made without `--execute`.

After generation: run listening review, then import the signed human-review packet:

```bash
node scripts/import-course-audio-reviews.mjs \
  --packet=<packet.json> --reviews=<reviews.json> \
  --ledger-output=<ledger.json> --manifest-output=<manifest.json> \
  --public-output=<public-manifest.json> \
  --apply-source-manifest
```

This requires `HABLAYA_AUDIO_REVIEW_KEY_ID` and `HABLAYA_AUDIO_REVIEW_HMAC_KEY` (owner secrets)
and real human review verdicts; it spends nothing on the ElevenLabs API. The 168 legacy draft
MP3s from the previous 2-per-chapter inventory are superseded by this run for foundation
chapters (the chapter listening ids for ordinals 03–04 and all stimulus ids are new), so they
stay as drafts unless the reviewer maps them through the same import flow.

## Going live with the ai_beta tier (config only; owner sets on Vercel via REST API)

The CLI cannot apply preview/prod env vars; set these on the Production (and any preview)
project via the Vercel REST API:

```
HABLAYA_COURSE_RELEASE=1
HABLAYA_COURSE_RELEASE_TIER=ai_beta
HABLAYA_COURSE_PUBLIC_BETA_RELEASE=1
HABLAYA_COURSE_RELEASE_LANGUAGES=en,es
HABLAYA_COURSE_RELEASE_OVERLAY_PAIRS=en:es,es:en
```

Until then the code default keeps the release closed. Verify a rollout candidate locally with
the strict audit before flipping the flags:

```bash
HABLAYA_COURSE_RELEASE=1 HABLAYA_COURSE_RELEASE_TIER=ai_beta \
HABLAYA_COURSE_RELEASE_LANGUAGES=en,es \
HABLAYA_COURSE_RELEASE_OVERLAY_PAIRS=en:es,es:en \
node scripts/audit-content.mjs --strict
```

## Notes

- `index.html`, the landing identity/CSS contracts, and the voice-chat flagship surfaces were
  not touched.
- Learner-facing new UI strings use the existing `tr(key, fallback)` convention; add the new
  `lesson.*` keys to `scripts/add-course-v3-i18n.mjs` and run it to fill all locale catalogs.
