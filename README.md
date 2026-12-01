# HablaYa! 2026

> ⚠️ **Public demo copy** of the private/original project (`jgazcagtz/hablayaia`). Credentials are placeholders — configure your own Firebase/Stripe/ElevenLabs keys to run.

HablaYa is a vanilla JavaScript AI language tutor using GLM (voice primary)
and DeepSeek (text + voice fallback), ElevenLabs speech services,
Firebase Auth/Firestore/Storage, Stripe Checkout, and Vercel Functions.

## Access policy

Every product feature is free in one selected target language. A one-time
US$1+ supporter contribution unlocks switching among all 16 target languages.
There are no subscriptions or trials. Existing supporter entitlements and each
learner's `freeTargetLanguage` remain valid.

## Architecture

- `index.html` is the public landing and authentication entry.
- `app.html` is the signed-in SPA with canonical routes `#today`, `#learn`,
  `#lesson`, `#talk`, `#practice`, `#games`, `#vocab`, `#you`, and
  `#onboarding`.
- `app/` contains the router, views, UI components, Firebase Web 12.16.0, and
  lazy bundled confetti/web-vitals integrations.
- `api/` contains Vercel Node/Edge functions. Scored learner activity and XP
  are server-owned; Story, Practice, and Games use expiring attempt documents.
- `lib/` contains shared progress, entitlements, privacy inventory, providers,
  security controls, and Firebase Admin code.
- `i18n/` contains all 16 UI dictionaries.
- `scripts/build.mjs` creates `dist/`, fingerprinted JavaScript, shared CSS,
  lazy route CSS, `asset-manifest.json`, generated SEO pages, and `sw.js`.

The production service worker precaches the shared shell and runtime-caches
fingerprinted route CSS. The router awaits route CSS before mounting a view.

## Local development

```powershell
npm install
npm run dev
```

Production build:

```powershell
npm run build
npm run dev:dist
```

## Verification

```powershell
npm test                 # fast non-browser suite
npm run test:browser     # one responsive browser/server run, 10-minute timeout
npm run audit:release    # toolchain, CSS, i18n, performance audits
npm run test:release     # full release sequence and production build
```

## Structured Course V3

Course V3 has separate internal-review and production release tiers:

- `ai_beta` is restricted to an explicitly enabled non-production review
  environment. It may expose only a selected language/overlay slice whose complete
  learner material, server-only assessments, provenance, vocabulary recycling,
  and transcript alignment pass the strict audit. Production rejects this tier.
- `published` is the default and additionally requires genuine native-linguist
  review, publisher attribution, distinct configured voices, generated audio,
  and human listening approval. Automated checks never manufacture approvals.

The initial internal review slice contains complete A0-C2 paths for English
taught through Spanish and Spanish taught through English. Verify it with:

```powershell
npm run audit:content:internal-review
npm run test:course-v3:internal-review
```

Production activation is fail-closed. A fully published release requires
`HABLAYA_COURSE_RELEASE=1`, `HABLAYA_COURSE_RELEASE_TIER=published`,
`HABLAYA_COURSE_RELEASE_LANGUAGES=en,es`, and
`HABLAYA_COURSE_RELEASE_OVERLAY_PAIRS=en:es,es:en`; the selected content and
audio must pass the strict published audit before assets are emitted.

The owner-authorized free public beta uses the same language and overlay scope
with `HABLAYA_COURSE_RELEASE_TIER=ai_beta` and the additional exact opt-in
`HABLAYA_COURSE_PUBLIC_BETA_RELEASE=1`. It exposes the automated-pass course
bundle with persistent learner-facing beta disclosure. It does not imply that
unreviewed curriculum or audio has received human approval, and it does not
promote beta course pages as published SEO inventory. Other language courses
remain AI-practice destinations until their own material and release gate are
ready.

### Private human-review workbench

Qualified reviewers can complete the hash-bound English and Spanish curriculum
and listening decisions in a localhost-only workbench:

```powershell
npm run review:course-v3 -- --reviewer-id=rvw_publisher_owner_01
```

Then open `http://localhost:4317/` and review each assigned item.

Use the language, level, unit, and status filters to audit the course in small
passes. The progress cards and item list update after every decision, while
Previous/Next and the optional sequential mode let a reviewer resume exactly
where they stopped. All progress remains local and private until it is exported.

The optional, session-only sequential mode reduces clean approvals to one
explicit action per item. For audio, the action stays locked until at least 95%
of the recording has actually played and reached the end. It never sets the
listening evidence itself, overwrites failed checks, clears issues, or approves
more than the visible item. Curriculum scopes still require one explicit
confirmation each after reviewing their complete hash-bound material.

The workbench reads only the gitignored private review packets and generated
media, binds to `127.0.0.1`, autosaves into `.course-review-workbench/`, and
exports unsigned review evidence for the existing operator-side signing and
import commands. It never receives the HMAC signing secret and never prechecks
or bulk-approves a decision. A reviewer who supplies linguist attestations
cannot also issue the independent final publisher attestation.
When the owner ID is the bilingual reviewer, register a different human as the
final publisher under that person's own opaque ID; do not create a second ID
for the same person.

When audited course content changes, create a separate packet set and rebase the
private draft before promoting it. The dry run reports which hash-bound
curriculum decisions can be preserved and which must be reviewed again; audio
decisions remain valid when their audio source hashes are unchanged:

```powershell
npm run export:course-v3:reviews -- --output-dir=.course-v3-review-packets.next
npm run rebase:course-v3:reviews -- --new-packets=.course-v3-review-packets.next
npm run rebase:course-v3:reviews -- --new-packets=.course-v3-review-packets.next --apply --acknowledge=RESET_CHANGED_CURRICULUM_SCOPES
```

The apply command writes a separate rebased draft; it does not replace the
active packets or draft. Inspect the report, back up the active private state,
and only then promote the new packet set and rebased draft.

## Environment variables

Only `PUBLIC_*` values are exposed through `/api/config`. Required production
groups include:

- AI: `GLM_API_KEY` (voice primary), `DEEPSEEK_API_KEY` (text + voice fallback).
- Firebase Admin: `FIREBASE_ADMIN_PROJECT_ID`,
  `FIREBASE_ADMIN_CLIENT_EMAIL`, `FIREBASE_ADMIN_PRIVATE_KEY`.
- Firebase Web: `PUBLIC_FIREBASE_API_KEY`, `PUBLIC_FIREBASE_AUTH_DOMAIN`,
  `PUBLIC_FIREBASE_PROJECT_ID`, `PUBLIC_FIREBASE_STORAGE_BUCKET`,
  `PUBLIC_FIREBASE_MSG_SENDER_ID`, `PUBLIC_FIREBASE_APP_ID`.
- Privacy exports: `FIREBASE_STORAGE_BUCKET` and `CRON_SECRET`.
- Runtime security: `ALLOWED_ORIGINS`, `IP_SALT`.
- Stripe: `STRIPE_SECRET_KEY`, `PUBLIC_STRIPE_PUBLISHABLE_KEY`,
  `STRIPE_WEBHOOK_SECRET`, `PUBLIC_SITE_URL`, `SUPPORT_EMAIL_HASH_SALT`, and
  optional donation min/max/currency variables.
- Voice fallback IDs for all target languages:
  `ELEVENLABS_VOICE_ID_EN`, `ES`, `PT`, `FR`, `IT`, `DE`, `JA`, `ZH`, `KO`,
  `AR`, `HI`, `NL`, `PL`, `TR`, `ID`, and `RU`.
- Persona voices: `ELEVENLABS_VOICE_SOPHIA`, `MARCO`, `YUKI`, `LUCAS`, and
  `NINA`, with optional `_<LANG>` overrides.
- Media flags: `ELEVENLABS_FORCE_ALIGNMENT_ENABLED`,
  `ELEVENLABS_AUDIO_ISOLATION_ENABLED`, `ELEVENLABS_SOUND_EFFECTS_ENABLED`,
  `ELEVENLABS_MUSIC_ENABLED`, `ELEVENLABS_VIDEO_TRANSCRIPTION_ENABLED`,
  `ELEVENLABS_VOICE_CLONE_ENABLED`, and optional ElevenAgents flags.

`CRON_SECRET` authenticates league rollover, persistence reconciliation,
placement cleanup, and the data-export worker.
`ACQUISITION_REPORT_SECRET` grants only protected aggregate acquisition-report
reads. The report wrapper prefers it over the compatible `CRON_SECRET` fallback;
keep it server-only and distinct from other credentials.

## Privacy operations

The shared inventory in `lib/user-data-inventory.js` is consumed by export,
deletion, admin operations, and tests. Data stored outside `users/{uid}` is
tracked in `externalRefs`.

Exports are asynchronous: `POST /api/data-export` creates one daily owned job;
`GET /api/data-export?jobId=...` reports queued/running/ready/failed/expired
state. The cron worker writes paginated gzip JSONL to Firebase Storage and
returns a signed URL that expires after 24 hours.

Deletion is idempotent and ordered: delete any ElevenLabs private clone, clean
ranking/league/persistence/support references, anonymize retained payment facts,
recursively remove the learner tree, then delete Firebase Auth.

Before the first rollout:

```powershell
npm run backfill:external-refs          # dry-run counts
npm run backfill:external-refs:apply    # apply after review
```

## Direct production rollout and rollback

Record the current healthy Vercel deployment ID before deploying. After every
deployment, verify `/api/health`, `/api/config`, production security headers,
`asset-manifest.json`, the matching `sw.js` build ID, fresh-origin cache
replacement, and representative public/signed-in routes. Mount Stripe Checkout
without making a live charge unless explicitly authorized.

If health/auth errors spike, activity attempts fail, privacy jobs cannot finish,
or asset/build IDs disagree, immediately reassign the production alias to the
recorded deployment. Then recheck the health/config endpoints and a clean browser
origin before resuming rollout.

## Admin

Set `HABLAYA_ADMIN_EMAILS` to the authorized Firebase Auth email list. Optional
`HABLAYA_ADMIN_REQUIRE_CLAIM=1` also requires an admin custom claim. The admin
overview exposes aggregate invalid-attempt, privacy-job, Checkout-failure, and
persistence-backlog counts without learner content.
