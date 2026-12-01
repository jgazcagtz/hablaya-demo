# Qualified practice evidence, version 1

`users/{uid}/qualifiedPractice/{receiptId}` is a server-owned, immutable receipt for one eligible text exchange or qualified nonzero voice session. Its deterministic ID deduplicates retries. It contains evidence references and safe practice metadata, never a transcript.

- `qualifiedAt` is the time qualifying evidence became durable: the later Firestore message creation time for a complete learner/tutor text pair, or the preserved server `endedAt` for an eligible voice session.
- `recordedAt` is the server time the receipt was first written. Replays preserve both clocks and all receipt fields.
- `policyVersion: 1` requires newly eligible server evidence; historical client proxy events do not create receipts. Voice transcript chat writes do not create a second text receipt.

`users/{uid}/events/first_qualified_practice_v1` means **the first qualifying receipt recorded in the ledger**. Its transaction creates the document only when absent. Once it exists, its `receiptId`, `qualifiedAt`, `recordedAt`, mode, target language and evidence references never change. Even malformed existing milestone data is not silently replaced. A missing milestone may be recreated from an existing valid receipt.

An earlier practice exchange can reach the ledger later through reconciliation. Its separate receipt retains the earlier evidence time, while the first-recorded milestone stays unchanged. Acquisition reporting must derive earliest eligible practice from trusted receipts, filtering `recordedAt <= asOf` and applying its evidence-time and release-policy boundaries. It must not treat the first-recorded milestone as a mutable minimum or let later ledger knowledge enter an earlier report.

The pending queue and its privacy ownership reference are committed with the eligible evidence. Ledger processing removes both atomically. Account deletion removes owned pending entries before deleting the user tree; export includes the receipts, milestone and any remaining owned queue records. Browser clients cannot write these ledger, milestone or queue documents, including through the generic analytics endpoint.
