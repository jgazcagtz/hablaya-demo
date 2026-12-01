# Hreflang / RSS evaluation + non-Latin display-font strategy — 2026-10-30

Status: **evaluation only — no shipping decision made here.** Each section ends with a
recommended direction and the owner decision it still needs. Nothing in this document
changes build output.

---

## 1. Hreflang evaluation

### Current state (verified 2026-10-30)

- `index.html` ships **no** hreflang link alternates.
- `learn/<lang>/index.html` (16 locale directories) ship **no** hreflang alternates.
- Blog articles (generated) carry per-language clusters where the generator emits them;
  `tests/seo-foundation-verification.test.js` deliberately verifies "actual eligible
  hreflang clusters" instead of requiring a universal 16-alternate set. That selectivity
  is intentional (see `docs/seo-growth/FOUNDATION-VERIFICATION.md`) and must not be
  loosened casually.
- Sitemap: 439 unique owned URLs at the last foundation freeze (blog growth to 30
  articles moves this; the freeze recipe lives in that doc).

### What is proposed (not yet implemented)

Add hreflang `alternate` links to the 16 localized learn hubs (`learn/<lang>/index.html`),
so each hub declares its own 16-language cluster plus `x-default`. These files are
generated output — the change belongs in the SEO generator template, never hand-edited.

Risks to weigh before deciding:

- **Cluster correctness is a contract.** Every page in a cluster must be
  self-canonical and reference all members bidirectionally. A half-shipped cluster is
  worse than none; the foundation-verification test must be extended in the same change.
- **Indexing budget.** 16 alternates on 16 hubs is cheap (256 link tags total), but the
  selective-cluster precedent exists because past clusters pointed at
  not-yet-translated content. Only ship once every hub in the cluster is genuinely
  translated (post-WS3 goal-key work, all 16 locales are).
- **x-default** should point at the English hub and nothing else.

### Recommendation

Ship learn-hub hreflang **after** the i18n parity work lands, in one generator change
plus a matching foundation-verification extension. Do not ship partial clusters.

**Owner decision needed:** approve the cluster scope (learn hubs only vs learn hubs +
blog cross-links) before any generator change.

---

## 2. RSS evaluation

### Current state

- No RSS/Atom feed exists anywhere in the repo (verified: no `rss`, no `feed` route,
  no `application/rss+xml` link tag).
- Distribution currently relies on: sitemap.xml, llms.txt, IndexNow submission
  (`scripts/submit-indexnow.mjs`), and the editorial packets under `docs/seo-growth/`.

### Assessment

- **Value:** an RSS feed of new blog articles gives aggregators and power users a
  push channel the sitemap cannot provide; several language-learning newsletter tools
  ingest RSS directly. Cost is one generated `feed.xml` (templated off the same
  `content/blog/*.json` contracts the articles already use) + one sitemap-adjacent
  link tag.
- **Consistency requirement:** like every generated surface, the feed must come from
  `generate:seo` (fingerprints, freeze rules) — not hand-maintained — and must include
  only published articles in their published locales.
- **Effort:** small (one template + one generator pass + one contract test). The
  natural moment is together with a future blog batch, not alone.

### Recommendation

Yes, add a generated RSS 2.0 feed at `/feed.xml` in the next blog batch cycle.

**Owner decision needed:** confirm feed scope (all 16 locales in one feed vs per-locale
feeds — per-locale is friendlier to subscribers but multiplies discovery surface).

---

## 3. Non-Latin display-font strategy (note — no fonts shipped)

### Current state (verified 2026-10-30)

Self-hosted fonts are Latin-only:

- `fonts/bricolage-grotesque-latin-var.woff2` — the display face; **latin subset only**.
- `fonts/jetbrains-mono-latin.woff2` — mono; **latin only**.
- No Cyrillic, Arabic, Devanagari, or CJK faces are shipped. The 6 non-Latin UI locales
  (ja, zh, ko, ar, hi, ru — plus Cyrillic ru) render in whatever the OS substitutes,
  which breaks display-type hierarchy: headings fall back to system UI faces and lose
  the Bricolage brand voice entirely on those locales.

### Why this is a decision, not a task

- **Weight.** A real CJK display face is 1.5–8 MB per script even subsetted; Arabic and
  Devanagari are 100–400 KB. Shipping six script families naively would blow past the
  service-worker precache budget (750 KiB, enforced by `scripts/audit-performance.mjs`).
- **Licensing.** Bricolage Grotesque (OFL) has upstream Cyrillic/Arabic expansion work
  but **no official CJK release** — a CJK brand face means choosing a different OFL
  family (e.g. Noto-family per script) and accepting a different display voice there.
- **Rendering quality.** System CJK fallbacks are excellent on modern OSes; a bad web
  CJK subset renders worse than the system font. The brand-consistency win is smaller
  on ja/zh/ko than on ar/hi/ru.

### Options (any of these requires an owner sign-off before any font file lands)

1. **Status quo** (recommended short-term): keep system-font fallback for non-Latin;
   accept mixed brand voice. Zero bytes, zero risk.
2. **Accent/Cyrillic-only expansion**: add latin-ext + cyrillic subsets of Bricolage
   (OFL, available upstream) for es/pt/fr/pl/tr/id/ru polish. ~40–80 KiB gzip total.
   Covers 10 of 16 locales' full fidelity; ja/zh/ko/ar/hi keep system fonts.
3. **Per-script companion faces**: ship one OFL display face per missing script
   (Noto Sans Arabic / Devanagari / KR / SC / JP), preloaded only on their locales via
   the language resolver. Largest effort; needs precache-budget work and font-display
   strategy (swap + size-adjust to avoid CLS).

### Recommendation

Option 2 now (cheap, high-coverage), option 3 as a separate evaluated project. Under
no circumstances should font files land without the owner choosing an option — the
precache budget and the brand-audit trail both depend on it.

---

*Prepared as part of the 2026-10-30 five-workstream execution (WS5 docs item).*
