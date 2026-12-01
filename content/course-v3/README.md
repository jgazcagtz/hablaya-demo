# HablaYa Course V3 content

This directory separates the deterministic course topology from reviewed
learner-facing material.

- `catalog-blueprints.js` owns the stable lesson sequence, level bounds, and
  release counts.
- `catalog-content.js` is the registry for native-language editorial overrides.
  It holds target-language course material separately from target/native
  explanatory overlays.
- Chapter overrides may materialize the learner-visible `title`, `canDo`,
  `grammarFocus`, `vocabDomains`, `pronunciationFocus`, `cultureFocus`,
  `grammarInstruction`, `pronunciationInstruction`, `cultureInstruction`,
  production prompts, lessons, vocabulary, readings, and listenings. Core-pack
  vocabulary `meaning` is a concise target-language definition; native-language
  glosses belong in the target/native overlay.
- Generated packs default to `automated_pass`. That status means the schema and
  count checks passed; it does **not** mean a linguist reviewed or published the
  material.
- The structural audit is suitable for development. The strict release audit
  additionally requires materialized target-language content, native-language
  review attribution, and publication approval.

Assessment answers and rubrics belong in the server-only bundle returned by the
Course V3 split helper. They must never be copied into public build assets.

## AI-assisted authoring

`npm run author:course-v3 -- --language=es --level=A0 --max-chapters=1` is a
read-only dry run. It reports the pending stages and makes no provider calls or
filesystem writes. Paid generation additionally requires `--execute`, a
chapter cap from 1 through 6, and the exact acknowledgement printed by the dry
run. The cap is deliberately one level pack at most.

Execution checkpoints save resumable state beneath `content/course-v3/drafts/`.
That directory is gitignored because its JSON includes private answer keys,
rubrics, model responses, and misconception feedback. Draft JSON is editorial
server-side material and must never be imported by browser code or copied into
public assets. A completed automated draft exposes a build-compatible
`catalogOverride`; use the Course V3 split helper so assessment data remains in
the server-only bundle.

AI generation can reach only `automated_pass`. Native-linguist review and
publisher approval remain separate human actions and are never inferred from a
successful generation run.

## Staged release

Production stays fail-closed. To activate the owner-authorized free public
beta, configure all five variables exactly as shown:

```text
HABLAYA_COURSE_RELEASE=1
HABLAYA_COURSE_RELEASE_TIER=ai_beta
HABLAYA_COURSE_PUBLIC_BETA_RELEASE=1
HABLAYA_COURSE_RELEASE_LANGUAGES=en,es
HABLAYA_COURSE_RELEASE_OVERLAY_PAIRS=en:es,es:en
```

The initial low-cost scope is therefore English taught through Spanish and
Spanish taught through English. The production build and runtime both run the
automated-pass beta audit for that exact slice, and the learner UI identifies
it as beta. This authorization does not create human-review attestations or
claim immutable reviewed audio. For a fully published release, use
`HABLAYA_COURSE_RELEASE_TIER=published`, omit the public-beta opt-in, and satisfy
the stricter curriculum, publisher, voice, audio-generation, and listening
review requirements. AI practice in the other supported languages remains a
separate capability.
