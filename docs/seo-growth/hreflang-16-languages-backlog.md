# hreflang 16/16 — why it is an editorial backlog, not a config flip (WS8, 2026-11-16)

Mission ask: "complete the hreflang clusters to the 16 languages in
scripts/generate-seo-content.mjs and regenerate."

## Measured reality (content/blog catalog, 2026-11-16)

| Locale state | Count | Meaning |
|---|---|---|
| published + reviewed | 42 | eligible for hreflang clusters (es 10, en 12, fr 10, ko 10) |
| draft + awaiting-locale-review | 120 | waiting on human editorial review |
| draft + blocked-template | 318 | failed the automated legacy-template quality gate |

Ten published topics carry full hreflang clusters today. Clusters are
emitted per topic from `reviewedPublishedLocales()` — locales must be
`published` AND `qualityStatus: 'reviewed'`.

## Why the repo wins over the mission wording

The 12 missing languages are missing *reviews*, not markup. Flipping
`qualityStatus` on 120 drafts would manufacture editorial approvals — the
exact thing this repo's discipline forbids ("Automated checks never
manufacture approvals", README). hreflang pointing at draft pages that are
not emitted would also be factually wrong for crawlers.

## The unblocking work (owner)

1. Review the 120 `awaiting-locale-review` locale drafts (the es/en/fr/ko
   review path is the template — see docs/seo-growth for the editorial
   method).
2. As each locale reaches published+reviewed, its topic's hreflang cluster,
   sitemap alternates and llms.txt entries regenerate automatically on the
   next `npm run build` — no code change needed.
3. The 318 `blocked-template` drafts additionally need content rewrites
   before review (legacy query-substitution templates).

## Effect measurement

Coverage metric: count of `published + reviewed` locales (42 → 192 target
for 16 languages across the current topic set). Search Console CTR on
non-brand queries (baseline 3.47%, target 12%) is the outcome metric; the
2026-11-16 IndexNow blog submission (13 URLs, HTTP 200, see
output/ws8-indexnow-blog-2026-11-16.json) is the cheap complementary push.
