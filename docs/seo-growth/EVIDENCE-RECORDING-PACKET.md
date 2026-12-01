# Product evidence packet — no completed sessions yet

The authoritative schedule is `content/seo-growth/evidence-protocol.json`:
12 initial sessions = English/French/Korean × beginner/intermediate × text/voice,
followed by three next-day voice repeats, one per language. Device and browser
are actual recorded context, not extra experimental axes. No session is marked
completed, no participant is named, and no outcome is inferred from source tests.

Use the same consenting adult tester for each language's initial intermediate
voice session and its next-day repeat. Record the actual elapsed time and do not
call an immediate automated retry a next-day visit. Retain failures, interrupted
sessions and missing corrections as failures or limitations. Do not replace an
unfavorable completed run with a more favorable rerun; append any repeat with its
own ID and a reason.

Before a session, record the exact production SHA and deployed route, tester's
real identity/affiliation privately, an agreed publication identity, target
language, actual account level, mode, device, browser, microphone context and UTC
time. A native human must check the language-specific task before it is used to
make a public language-quality claim. Use fictional learner details.

The tasks are a grocery conversation for beginner English, a hotel conversation
for intermediate English, a café conversation for French and a restaurant
conversation for Korean. Ask for level-appropriate turns and one actionable
correction, retry it, then continue the task. These are proposed test tasks, not
measured learning outcomes. A native reviewer adapts the French/Korean wording
and difficulty before execution; preserve that exact reviewed prompt in the run.

For each initial session:

1. Capture the actual access and signup path, including any limit or failure.
2. Deliver the reviewed prompt, save the exact response and let the learner
   produce an imperfect utterance naturally. If no correction is offered,
   record that; do not manufacture a successful response.
3. Record the correction, learner retry and the next continuation turn verbatim.
   In voice mode, retain original consented audio privately where authorized;
   a transcript alone cannot establish pronunciation accuracy.
4. Record observable task completion, control over the interaction and any
   failure. A pass means only this flow completed its correction–retry–continuation
   loop; it does not mean the correction was linguistically valid or the learner
   improved. A native reviewer assesses language quality separately.
5. Make original captures with personal information removed. Do not reuse the
   landing fixture or generate a screenshot that resembles an observed run.

For each next-day voice repeat, reopen the same account after the recorded
interval. Inspect what actually persists, repeat the same task without claiming
memory the app does not show, and record correction, retry, continuation and
limitations. Link to the original run ID. Report gaps rather than fill them.

Keep pending working notes outside the public observed ledger. Add a completed
run to `content/seo-growth/observed-evidence.json` only when it is complete and
approved for publication. The generator validates its capture file and hash,
review hash, timestamps and required fields; it cannot independently verify the
truth of the operator's observation. Internal testing remains labeled internal.

```json
{
  "id": "PENDING-DO-NOT-COPY-INTO-PUBLIC-LEDGER",
  "status": "pending",
  "relationship": null,
  "targetLanguage": null,
  "level": null,
  "mode": null,
  "operator": null,
  "affiliation": null,
  "device": null,
  "browser": null,
  "recordedAtUtc": null,
  "gitSha": null,
  "prompt": null,
  "response": null,
  "correction": null,
  "retry": null,
  "continuation": null,
  "outcome": null,
  "limitations": null,
  "capturePath": null,
  "captureHash": null,
  "publicationConsent": false,
  "review": null
}
```

A publishable review needs a real human name, `kind: human`, a UTC date after the
run, and `contentHash` equal to `growthContentHash(runWithoutReview)`. Label the
relationship `internal` for employees, builders or other affiliated testers;
use `independent` only with a verified independent tester. Store capture images
under `/images/evidence/` with their byte SHA-256. Never expose personal account
data, unconsented voices or claimed credentials in a public artifact.

For each of the three D+1 packets, attach the original run reference, actual
interval, what persisted, exact repeated prompt and output, correction/retry/
continuation, failure notes, original media, consent and human review. All three
packets are pending until those observations exist.
