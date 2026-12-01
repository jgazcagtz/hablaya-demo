# Push channel enablement — owner checklist (WS6, 2026-11-16)

The send-side pipeline is fully built and dark: `lib/push-dispatch.js`
(mirrors confirmed retention emails + weekly league digest, stale-token
pruning, batch limits) rides the existing hourly `/api/retention-dispatch`
cron, gated behind `PUSH_DISPATCH_ENABLED`. This document is the owner
decision kit. **Decision taken 2026-11-16: keep the flag OFF** — measured
opt-in is zero.

## Measured reality (2026-11-16, production Firestore via service account)

- Users scanned: 1,869
- Users with at least one registered device: **0**
- Device documents: **0**

The client surface exists (`app/lib/native.js` `registerPush()` via the
Capacitor PushNotifications plugin → `POST /api/push/register`), but it only
runs inside a native app wrapper — no native build is currently distributed,
and the web app has no web-push registration path. The mission threshold
("if opt-in < 20 users, do not enable") is therefore exceeded by a wide
margin: enabling today would send zero notifications while paying the
operational surface.

## What enabling would send (volume model)

- Retention-step pushes mirror only CONFIRMED retention emails (email must
  succeed first, by design) → push volume ≤ retention email volume for
  users with devices.
- League digest: one push per league member per week, capped at 200 per
  hourly pass, idempotent per week via `leagueDigestState/{week}`.
- With 0 registered devices both are exactly 0.

## The metric that unblocks the flag

`COUNT(users/{uid}/devices docs) ≥ 20` measured via a service account
(pattern: `output/ws6-push-optin-count.mjs`, read-only). Reaching it
requires shipping one of:
1. a distributed native wrapper build (registration already wired), or
2. a web-push opt-in surface in the SPA (Notification permission + FCM
   web token + the existing `/api/push/register` POST).

## Owner checklist before setting the flag

1. Firebase Console → Project settings → Cloud Messaging: confirm the
   **Cloud Messaging API (V1)** is enabled for project `hablaya-79760`
   (send-side uses the same Admin credentials as the rest of the backend).
2. Decide the opt-in UX copy and where the prompt appears (Today view is
   the natural surface; respect the existing prompt-cooldown patterns).
3. Ship the registration surface (native build or web push).
4. Re-run the opt-in count; require ≥ 20 devices.
5. Enable (sensitive-type env var — REST only, `vercel env run` cannot
   inject it):
   ```
   # token from `vercel login`; target=production
   curl -X POST "https://api.vercel.com/v9/projects/hablayaia/env" \
     -H "Authorization: Bearer $VERCEL_TOKEN" -H "Content-Type: application/json" \
     -d '{"key":"PUSH_DISPATCH_ENABLED","value":"1","type":"secret","target":["production"]}'
   ```
   then redeploy (env changes apply on the next deployment) and verify the
   hourly `/api/retention-dispatch` logs gain `push` dispatch counts.
6. Off-switch: delete the env var (same REST route, DELETE) or set `0`;
   every dispatch helper is a no-op with the flag off.

## Known gap to close before (or with) the flag

**No user-facing unsubscribe.** `/api/push/register` only upserts devices;
removal happens solely via automatic stale-token pruning when FCM rejects a
token. Before real volume, add a delete-device endpoint (or reuse the
existing retention unsubscribe flow) so a learner can remove devices
themselves — otherwise OS-level notification blocking leaves ghost docs
that keep the fan-out list dishonest.

## Effect measurement once enabled

- Dispatch outcomes are already counted by the retention cron's structured
  logs (`push` scope, `dispatch_failed` on errors).
- Compare D7 return for device-registered users vs matched non-registered
  cohorts at the 28-day checkpoint (retention-ramp-baseline.json owns the
  checkpoint dates).
