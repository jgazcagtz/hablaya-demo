# Signup context availability v1

The availability receipt provides a denominator independent of successful `sign_up` delivery. It is a client report of context availability under the app's existing analytics-permitted policy, not independent proof of legal consent or browser settings.

After a successful **new** email or Google signup, the client snapshots whether a current session landing context exists **before** dispatching `sign_up`. Only `available` or `unavailable` is retained, with the existing hashed account scope and a fixed 30-minute session expiry. The snapshot contains no landing URL, source, prompt, token or raw account identifier. DNT, GPC, inaccessible session storage and absent observation remain unobserved: no receipt field is sent and no denied status is invented.

The underlying landing context keeps its established sliding 30-minute inactivity expiry and original session start. Availability therefore checks the remaining lifetime, not the difference between expiry and the original start. The separate availability snapshot has a fixed 30-minute lifetime that retries never extend.

The existing authenticated `POST /api/post-signin` accepts optional `acquisitionContextAvailabilityV1: {version: 1, availability: 'available' | 'unavailable'}`. It rejects expanded metadata. The owner comes only from the verified token. Firebase Auth creation must be within the preceding 30 minutes, and the immutable receipt is atomically created at:

`users/{uid}/events/acquisition_context_availability_v1`

```json
{
  "type": "acquisition_context_availability_v1",
  "version": 1,
  "availability": "available",
  "ts": "Firestore serverTimestamp"
}
```

The separate `acquisitionContextAvailabilityAcknowledged` response controls removal of the availability marker. A `sign_up` acknowledgment does not remove it. Existing post-signin retries recheck privacy, owner and expiry; app handoff/pageshow/online can retry the pending observation through the same endpoint. Receipt failure never prevents profile creation. No event is forwarded to GA, and ordinary `/api/track` event types or event IDs cannot write the fixed receipt. Existing server-only `events` rules, user-tree deletion and event export inventory cover this receipt.

The report denominator is observed, permitted, **available** context registrations; its numerator is those registrations with acknowledged persisted signup context. Observed unavailable and unobserved registrations remain separate. Report observation coverage alongside persistence, so a high persistence rate over a small observed subset cannot imply complete registration coverage. Use server receipt time at or before `asOf`; do not backfill historical permission or availability. Old clients remain compatible and unobserved.

Local QA uses the demo Firebase proxy with GA collection blocked by response CSP. Existing service-worker documents can require a second reload before the new header is active; verify the actual browser navigation response and blocked-loader console evidence. Pre-isolation QA generated GA resource attempts and is possible historical property noise, not confirmed ingestion.
