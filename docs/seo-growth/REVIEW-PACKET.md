# Content review packet — pending human review

No reviewer has approved these candidates. An automated test, translated draft or
product-team label does not constitute native human review. Keep current public
versions until the selected candidate passes review and the release window opens.

The review source is `content/seo-growth/candidates.json`. Each entry identifies
one exact URL, its reading locale, practice target through the approved registry,
and only the fields proposed for replacement. Review it alongside the current
page and the generator's shared conversion block; the candidate is a patch,
not an independent complete article. Do not count unchanged baseline fields as
newly reviewed unless the reviewer actually reads them.

| Candidate URL | Reading / practice | Purpose | Required reviewer |
| --- | --- | --- | --- |
| `/blog/en/best-free-ai-language-tutor/` | English / English | Grocery A2 evaluation protocol and blank scorecard; no winner claim | Native English human |
| `/blog/en/ai-speaking-partner/` | English / English | Hotel B1 continuity, correction and retry; illustrative dialogue | Native English human |
| `/blog/en/ai-pronunciation-feedback/` | English / English voice | Repeat a voice phrase; distinguish recognition from acoustic judgment | Native English human |
| `/learn/en/` | English / English | Weekend conversation bridge and two useful guides | Native English human |
| `/learn/fr/` | French / French | Café practice bridge and two useful guides | Native French human |
| `/learn/ko/` | Korean / Korean | Restaurant practice bridge and two useful guides | Native Korean human |

For each selected URL, a human must check these acceptance points:

- Natural language and culturally appropriate examples, including the visible
  CTA, accessible text and both linked guides. FR/KO translation fluency needs a
  native reviewer; an agent must not infer approval from clean syntax.
- Reading locale and target language remain explicit and consistent through
  signup and practice. A suggested A2/B1 scenario never silently overwrites the
  learner's actual account level.
- A concrete task appears early, the reader can retry one correction and
  continue, and the prose does not promise a result that the product cannot show.
- Access is stated truthfully: one selected target language free without a card;
  a one-time contribution of US$1 or more enables switching practice languages.
  Recheck these terms in the current product before approval.
- The two guide links are useful for the actual task. Sources support their
  adjacent claims; product-owned pages are identified as such, and general
  pedagogy sources do not prove HablaYa outcomes or superiority.
- Every invented example is labeled illustrative. Scores, comparisons, measured
  outcomes, reviewer credentials and learner quotations require recorded evidence.
- Voice claims distinguish speech recognition, conversational feedback and
  pronunciation assessment. Typed input provides no acoustic evidence.

Record in `release.json.reviews` only after real review: exact URL, `kind: human`,
real reviewer name, native locale, UTC review timestamp, decision and the hash of
that complete candidate entry. Compute the hash with `growthContentHash(entry)`
from `scripts/lib/seo-growth-release.mjs`; never copy the file's byte hash into
this semantic-hash field. Candidate edits invalidate prior approval.

The release operator separately records production foundation evidence, complete
28-day baseline evidence, selected URLs and actual approval time. Earliest release
requires 36 elapsed days after Day 0 verified deployment, seven complete days of
stabilization and the complete 28-day baseline, leaving a one-day release buffer.
A reviewer can approve English while French and Korean remain
held. No clock, review checkbox or build pass publishes content automatically.

Review outcome template for each URL:

```text
URL: [pending]
Actual reviewer name and native locale: [pending]
Affiliation and scope actually read: [pending]
Review timestamp UTC: [pending]
Candidate semantic SHA-256: [pending]
Language/intent/access/source/example/voice checks: [pending]
Required corrections: [pending]
Decision: pending
```
