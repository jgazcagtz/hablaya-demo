# HablaYa email program

Status: implementation baseline. No real-recipient campaign may be sent until every launch gate in this document is closed.

## Promise to learners

HablaYa uses email for three distinct purposes. Consent for one purpose never grants consent for another.

| Stream | Purpose | Permission | Normal cadence |
| --- | --- | --- | --- |
| Account verification | Prove ownership of the address used by the account | Transactional request initiated by the signed-in learner | On request only |
| 7-day practice challenge | Help a learner resume an explicitly requested challenge | Separate, explicit challenge consent | The bounded challenge schedule only |
| HablaYa Weekly | Deliver a useful language-learning newsletter | Verified account plus double opt-in for the newsletter | At most once per week |

Creating an account, signing in with Google, paying, verifying an address, or joining the 7-day challenge must never subscribe a learner to HablaYa Weekly.

## HablaYa Weekly editorial format

Each issue should be useful in about five minutes and should contain:

1. One practical phrase in the learner's target language.
2. A short explanation and one contrast with a common mistake.
3. A 60-second speaking or writing prompt.
4. One direct link back to the relevant HablaYa practice surface.
5. A short progress-oriented closing, preference link, and unsubscribe link.

The subject line should describe the lesson rather than manufacture urgency. Avoid countdowns, false scarcity, guilt, and activity claims that HablaYa cannot prove.

Recommended first four issues:

| Week | Theme | In-app destination |
| --- | --- | --- |
| 1 | The phrase that starts a real conversation | Guided practice |
| 2 | A frequent pronunciation or word-choice correction | Voice or chat practice |
| 3 | A two-minute real-world role-play | Scenario practice |
| 4 | A recap challenge using the prior three lessons | Progress/practice hub |

The first operational cohort is limited to Spanish and English. Before that cohort can send, choose and verify one of two delivery contracts: a single reviewed bilingual ES/EN issue for the whole dedicated segment, or separate provider segments whose membership is projected from the consent ledger's locale. Never send two language-specific editions to the same undifferentiated segment. Other interface languages remain enrollment-disabled until their editorial and delivery cohort is ready. Do not create daily marketing sequences until weekly engagement and complaint data support a higher cadence.

## Consent and data model

HablaYa is the consent system of record. Resend is a delivery projection, not the authority for enrollment.

The dedicated confirmed-subscriber segment is application-managed. Operators must not import, paste, or manually add contacts to it; the provider census removes any such contact. A census marker is evidence, not send authorization by itself. The operational gate must use the current census `runId`, require `inProgress:false`, `restartRequired:false`, `complete:true`, `zeroFailures:true`, require `lastZeroFailureCensusRunId` to equal that `runId`, require `runMutationEpoch` to equal `eligibilityMutationEpoch`, reject stale completion timestamps, and confirm that the unsubscribe projection queue and active-contact sweep have no unresolved failures. Any opt-out, suppression, deletion, provider activation event, or fail-closed suspension invalidates the prior marker. This repository intentionally exposes no Broadcast send endpoint.

Turning the newsletter flag off deprojects every provider contact and revokes the current delivery permission fail-closed. Re-enabling never restores those contacts automatically: each person must make a new explicit request and complete a new double-opt-in confirmation.

- Only an authenticated, enabled Firebase user with a verified address can request subscription.
- The subscription request records a consent version and creates a single-use, expiring confirmation token.
- A link preview or security scanner may open the confirmation page, but only an explicit POST action can confirm it.
- Only confirmed records may be projected into the dedicated Resend newsletter segment. Broadcasts must target that segment and no Topic; global Resend unsubscribe is the provider-side stop control.
- A newly created provider contact is made atomically inert (`unsubscribed:true`) and attached to the managed segment in that same create request. Its idempotency key belongs to one DOI attempt; a later DOI receives a different key.
- Withdrawal is effective in HablaYa immediately, even if a provider update must retry.
- Bounce, complaint, suppression, and provider-side contact changes must stop or fence future delivery.
- The reconciler must also census every contact in the dedicated Resend segment. Any provider contact without a current confirmed, enabled, verified, same-address HablaYa mapping is globally unsubscribed and removed from the segment.
- The application ledger stores a recipient hash and provider identifiers, not a duplicate plaintext email address.
- Account deletion requests provider cleanup and retains only the minimum delivery/audit record required for safe retries and suppression.

## Measurement

Use delivery quality and first-party product outcomes as the primary measures:

- confirmation rate from pending to subscribed;
- delivered, delayed, bounced, complained, and suppressed counts;
- newsletter-driven return to an authenticated practice surface;
- practice completed after that return;
- unsubscribe rate per issue;
- seven- and thirty-day active subscriber retention.

Use stable, non-personal issue tags such as `utm_source=hablaya_weekly`, `utm_medium=email`, and `utm_campaign=weekly_01` on the in-app CTA. Never put an email address, uid, provider contact ID, or consent token in analytics parameters.

Open and click tracking remain off at launch. Any future tracking change needs a privacy review, updated disclosure, and a clear product decision; it is not a prerequisite for learning whether subscribers return and practice.

Deliverability starts with the verified `updates.hablaya.cloud` sender family, a very small internal cohort, and both plain-text and HTML bodies. Keep DMARC in monitoring mode while confirming that every legitimate sender aligns with SPF/DKIM; review aggregate results before moving gradually to quarantine or reject. Do not use purchased, scraped, partner, or legacy-account lists, and do not import existing HablaYa accounts automatically.

`support@hablaya.cloud` is the primary contact and Reply-To for every HablaYa email stream and must be visible in both HTML and plain-text footers. It is a support mailbox, not the legally required physical postal/business address for marketing or nurture mail; both must appear in those footers.

Initial health thresholds:

- complaint rate below 0.1%;
- hard-bounce rate below 2%;
- unsubscribe rate below 1% per issue;
- zero sends to pending, withdrawn, suppressed, disabled, deleted, or unverified accounts.

Pause new broadcasts and investigate if any threshold is exceeded.

## Launch sequence

1. Deploy the implementation with all three send flags disabled.
2. Confirm Firestore rules and indexes for the exact release.
3. Confirm the Resend confirmed-subscriber segment and create the signed webhook. The existing Topic remains unused because Resend contact webhooks do not expose topic state; eventual Broadcasts must be segment-scoped without a Topic.
4. Add the required values to the correct Vercel environments: `RESEND_API_KEY`, `RESEND_WEBHOOK_SECRET`, `CRON_SECRET`, the three sender identities, `RESEND_NEWSLETTER_SEGMENT_ID`, `EMAIL_VERIFICATION_TOKEN_SECRET`, `RETENTION_TOKEN_SECRET`, `NEWSLETTER_TOKEN_SECRET`, `PUBLIC_SITE_URL`, and a real `EMAIL_POSTAL_ADDRESS`. Keep every send flag off, then redeploy.
5. Exercise verification, confirmation, unsubscribe, bounce, complaint, and account-deletion paths with provider test addresses only.
6. Enable account verification first and observe it independently.
7. Supply a valid physical postal/business address and place it in every marketing footer.
8. Enable newsletter enrollment for a small internal cohort; send one reviewed issue.
9. Expand only after delivery and consent reconciliation remain clean.

The retention challenge and HablaYa Weekly remain disabled until their separate consent and operational gates are verified. There is no automatic import of existing accounts.

Secret rotation is overlap-based. Keep `RETENTION_TOKEN_SECRET_PREVIOUS` for at least 45 days after the last link issued with it. Keep `NEWSLETTER_TOKEN_SECRET_PREVIOUS` until every 48-hour confirmation token and every outstanding ambiguous-create recovery reservation encrypted with it has expired, settled, or been deleted. Never replace both current and previous values in one rotation.

## Required pre-send review

Every broadcast needs:

- a defined confirmed segment and locale;
- a verified locale contract (one bilingual ES/EN issue, or mutually exclusive locale segments) that cannot send duplicate or wrong-language editions;
- a complete, zero-failure provider-to-HablaYa census performed immediately before send, with no unmapped or stale contact left in the segment;
- an owner and intended send time;
- subject, preview text, plain text, and HTML reviewed together;
- working authenticated destination links;
- a valid physical postal/business address in the footer;
- the visible primary support contact `support@hablaya.cloud` and the same Reply-To;
- preference and one-click unsubscribe behavior;
- test delivery in the major mobile and desktop mail layouts;
- an explicit final send decision. Draft creation is not send authorization.
