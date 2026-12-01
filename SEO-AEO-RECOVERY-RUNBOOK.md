# HablaYa SEO + AEO recovery runbook

Internal operating guide for the August 2026 organic-activation iteration. This file is not copied to
the production site.

## August 15 replacement cohort

The `seo-recovery-2026-08-01-v2` measurement cohort is closed as
`superseded`; its locked holdout, source export, and historical observations
remain unchanged. Do not combine its August results with the replacement
cohort as if they were one clean experiment.

The replacement cohort is `seo-growth-2026-08-15-v1`. Its baseline is not
active until Release B is deployed and the exact Git SHA, Vercel deployment
URL, production alias, UTC deployment time, generated metadata audit, and
Search Console export timestamp are recorded together. Until then its status
is `pending-deployment-baseline`; local output and internal QA are not
production evidence.

Record outcome snapshots at days 7, 14, 28, and 56. Keep a metadata change
when it reaches either 12% CTR or at least 20% relative CTR improvement with
100 or more impressions and no material ranking loss. These are decision
thresholds and objectives, not guaranteed outcomes.

## Locked baseline (finalized through 2026-08-13)

- Comparable 28-day Search Console totals: impressions increased from 2,106 to
  4,552, clicks decreased from 384 to 330, CTR decreased from 18.23% to 7.25%,
  and average position remained approximately flat at 7.05 to 7.14.
- Firebase source window: 2026-07-18 through 2026-08-14. Firebase Auth creation
  time remains registration truth; analytics event counts are not a conversion
  funnel and can include existing users.
- Exact `hablaya` and `habla ya` queries remain the brand guardrail. Query rows
  are privacy-filtered, so visible query totals are not the property total.
- Blog and learn page totals are diagnostic only. A search can expose more than
  one URL, so page-level impressions must not be added into a property total.

Store each fresh export outside the repository. Never commit raw Firebase user
exports, identifiers, full referrers, or arbitrary URL query strings.

## Measured Learn cohort

1. Treatment URLs: `/learn/en/`, `/learn/es/`, `/learn/de/`, and `/learn/ko/`.
2. Control URL: `/learn/fr/`. Its title, direct-answer block, CTAs, and lastmod
   remain unchanged.
3. The treatment contract is `data-seo-cohort="learn-hub-treatment-v1"` and the
   added CTA surface is `learn_hub_mid_answer`.
4. Each treatment keeps exactly two reviewed guide links and links to the
   existing `/product-testing/` method. No new blog slug is part of the cohort.
5. The localized title, direct answer, practice test, limitation, and CTA copy
   are release candidates until a native-language human reviews that locale.
   Leave any unapproved locale unchanged in the release; local generation and
   automated localization checks do not count as native review.
6. Start the 7, 14, 28, and 56-day clock only after the exact release SHA is
   live. Do not change a treatment title during that read.
7. The four August 1 English priority articles remain frozen until the clean
   28-day read around August 31. The August 8 homepage metadata remains frozen
   through September 4, with its clean read expected around September 7.

## Firebase Auth acquisition report

Use the linked Vercel project from PowerShell. The diagnostic shows variable
names and presence only; it never displays values:

```powershell
npm run report:acquisition:production -- --diagnose-config --json
npm run report:acquisition:production -- --days=28 --json
```

On 2026-08-15 the diagnostic found `FIREBASE_ADMIN_PROJECT_ID` and
`FIREBASE_ADMIN_CLIENT_EMAIL`, but `FIREBASE_ADMIN_PRIVATE_KEY` was missing from
the spawned process even though its Vercel name existed. Replace or repair that
production variable from an approved secure source before using the second
command. Never paste the private key into a ticket, chat, log, or repository.

Report schema v2 includes `authRegistrations`, `attributedRegistrations`,
`unattributedRegistrations`, `signupAttributionCoverage`,
`firstPracticeStarted`, `firstPracticeRate`, and privacy-safe segments for
landing path, content type, content locale, source, medium, and device category.
`sign_up` and first-practice milestones are first-write-wins documents; retries
cannot replace the original timestamp or attribution.

## GA4 setup (one-time property configuration)

Register these event-scoped custom dimensions in the GA4 property:
`landing_path`, `content_type`, `content_slug`, `content_locale`,
`target_language`, `entry_source`, `source`, `medium`, `surface`, and
`device_category`. This is an operator step in GA4 and cannot be completed by a
repository build.

Create a user-based Funnel exploration with these steps:

1. `acquisition_entry`
2. `public_cta_click`, `blog_cta_click`, or `learn_hub_cta_click`
3. `signup_start`
4. `sign_up`
5. `first_practice_start`

Compare homepage, Learn, blog, locale, device, and source/medium. Use users, not
event totals, for funnel conversion. Do not add BigQuery in this iteration.

## URL decisions

- Protect and improve a URL when it has a click, at least 20 impressions, or a
  relevant average position of 20 or better in the review window.
- Merge only when two URLs satisfy the same learner intent and the weaker page
  has no distinct examples, audience, or query set. Add a permanent redirect
  and submit both the old and new URL to IndexNow.
- Retire only after two consecutive 28-day windows with zero clicks, fewer than
  ten impressions, and a failed editorial review. Prefer a redirect when a
  relevant replacement exists; otherwise use `noindex,follow` before removal.
- Never prune the branded homepage or app-shell noindex contract from a content
  performance review.

## Weekly measurement

Export Search Console query, page, device, country, search-appearance, and
Generative AI performance reports when the latter is available. In GA4/Firebase
report by landing path, content locale, source/medium, and these events:

1. `acquisition_entry`
2. `blog_cta_click` or `learn_hub_cta_click`
3. `signup_start`
4. `sign_up`
5. `first_practice_start`

Segment ChatGPT with `utm_source=chatgpt.com` and retain known AI referrer hosts
as a separate reporting group. Do not infer an AI referral from a crawler hit.
Use production request logs to monitor verified search/answer crawler 200, 403,
and 429 rates separately from human sessions.

Guardrails:

- Pause snippet/content rollouts when branded homepage clicks or CTR remain more
  than 10% below the preceding 28-day baseline for two consecutive weekly reads.
- Target at least a 20% relative CTR improvement for the priority page cohort by
  day 56, without weakening branded traffic.
- Require a 20% relative landing-to-first-practice improvement only after at
  least 100 eligible registrations exist.
- Firebase Auth's rolling seven-day registration average target remains 10/day.
- Compare landing-to-first-practice conversion only against the post-fix
  attribution baseline and keep incomplete records in the unattributed segment.

## Blog and technical rules

- Do not create new slugs or promote draft translations during this iteration.
- Diagnose `hablaya-is-the-best` with page-filtered query data before changing,
  merging, or retiring it.
- Preserve `hablaya.cloud` canonicals, the generated sitemap, robots rules,
  reviewed-locale alternates, truthful lastmod, and `app.html` as
  `noindex,follow`.
- Keep useful visible FAQs, but do not add FAQ schema or optimize for FAQ rich
  results.
- Use Search Console Core Web Vitals plus the existing `web_vital` event to find
  failing public-route groups. Optimize only failing groups against LCP at or
  below 2.5 seconds, INP below 200 milliseconds, and CLS below 0.1.

## Submission commands

Build and inspect changed URLs before submission:

```powershell
npm run build
npm run submit:indexnow -- --dry-run --since=2026-08-15
```

For a redirect or removed URL, use one or more explicit values:

```powershell
npm run submit:indexnow -- --dry-run --url=https://hablaya.cloud/old-path/
```

Remove `--dry-run` only after the deployment is live and the reviewed URLs return
their intended 200, 301, or removal response. The script intentionally refuses
an unscoped bulk submission.

## Authority work

The Q3 2026 evidence asset is generated on the existing `/product-testing/` URL
and documents the 3-minute correction-and-retry test. For each quarterly asset,
prepare a factual one-page summary, reusable
screenshots, the testing methodology, limitations, source links, and localized
landing URLs. Build a short outreach list of relevant language teachers,
education publications, learner communities, and reputable product directories
for the locale cohort being released.

- Personalize every pitch around the audience's learner problem and the original
  evidence; do not request keyword-rich anchor text.
- Do not buy links, exchange links at scale, create fake reviews, or claim
  credentials HablaYa does not have.
- Record publication URL, referring domain, locale, relationship type, referral
  sessions, onboarding starts, and first practices.
- Anonymous product aggregates may be published only when every reported cohort
  has at least 100 users and cannot expose an individual. Otherwise use a
  reproducible controlled product test.

External outreach requires an approved sender identity and human review before
messages are sent; repository changes alone do not authorize contacting third
parties.
