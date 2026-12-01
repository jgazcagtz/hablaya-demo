# Native wrapper (iOS + Android)

HablaYa! ships as a PWA + a Capacitor 6 native wrapper. The web build is the
source of truth — Capacitor only adds the native shell, splash, status bar,
haptics, and push notifications.

## One-time setup

```bash
npm install --save-dev @capacitor/cli
npm install @capacitor/core @capacitor/ios @capacitor/android \
  @capacitor/haptics @capacitor/status-bar @capacitor/keyboard \
  @capacitor/push-notifications @capacitor/app

npx cap init   # uses capacitor.config.json
npx cap add ios
npx cap add android
```

## Build & open

```bash
# Production build → bundle web assets, sync to native projects.
npx cap sync

# Open in Xcode (iOS) — needs a Mac + Apple Developer account.
npx cap open ios

# Open in Android Studio.
npx cap open android
```

The web app already targets `https://hablaya.cloud` via
`server.url` in `capacitor.config.json`, so first-launch points at production.
For local development, swap to `http://localhost:3000` (and set
`cleartext: true` in `capacitor.config.json` only on dev machines).

## Native plugins wired by the JS shim

`app/lib/native.js` detects the Capacitor environment and routes:

- Haptic feedback on heart loss / lesson complete (`@capacitor/haptics`)
- Status-bar tinting that follows the in-app theme (`@capacitor/status-bar`)
- Keyboard resize handling (`@capacitor/keyboard`)
- Push notification token registration (`@capacitor/push-notifications`)
  — the FCM/APNs token is POSTed to `/api/push/register`.

Web users get no-op stubs.

## Submitting to the stores

App Store: bump build number in Xcode → Archive → Validate → Upload.
Play Store: build a signed AAB in Android Studio → upload via Play Console.

Both stores require icons + screenshots; reuse the assets in `/icons/` for
the launcher and add a richer screenshot set under `/native/store-assets/`
(not committed yet — generate on demand).
