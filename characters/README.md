# Character portraits

Photoreal painterly persona portraits used by both:
- **Voz mode** (`#talk?mode=voice`) — full-bleed cinema stage portrait
- **Escribir mode** (`#talk?mode=text`) — 36 px chip avatar in every chat bubble

This directory stays empty in the repo until artwork is generated. After
running `scripts/generate-portraits.mjs` once, commit the resulting WebP
files (15 total — 5 personas × 3 sizes; the @2x alias re-uses the 2048).

## Size matrix

| File | Size | Used by | Approx. weight |
|---|---|---|---|
| `{id}.webp` | 1024² | `cinemaStage` 1× source, `realtime-token` reference | ~250 KB |
| `{id}@2x.webp` | 2048² | retina alias for `cinemaStage`, legacy srcset 2× | ~700 KB |
| `{id}-2048.webp` | 2048² | hero variant on large screens | ~700 KB |
| `{id}-256.webp` | 256² | `messageBubble` chat-bubble avatar (36 px) | ~30 KB |

## Generating

1. Sign in to https://hablaya.cloud (or `vercel dev`) with a paid-tier or
   active-trial account (the `/api/illustrate` quota is 50/day for paid,
   5/day for free — 5 portraits + a buffer is enough either way).
2. In the browser console, grab a Firebase ID token:
   ```js
   await firebase.auth().currentUser.getIdToken()
   ```
3. Run the generator:
   ```bash
   BASE=https://hablaya.cloud TOKEN=<paste> node scripts/generate-portraits.mjs
   ```
   PNGs land here as `sophia.png`, `marco.png`, etc.
4. Convert to the four WebP variants (the script prints this loop at the end):
   ```bash
   for f in characters/*.png; do
     base="${f%.png}"
     cwebp -q 88 -resize 2048 2048 "$f" -o "${base}-2048.webp"
     cwebp -q 88                  "$f" -o "${base}.webp"
     cp   "${base}-2048.webp"          "${base}@2x.webp"
     cwebp -q 86 -resize 256 256  "$f" -o "${base}-256.webp"
   done
   ```
   `cwebp` ships with libwebp (`brew install webp` on macOS, prebuilt
   binaries from https://developers.google.com/speed/webp/download on
   Windows; or use `npx @squoosh/cli`).
5. Commit `*.webp` for each persona. Delete the intermediate PNGs.

## Face anchors (calibration)

**Automated (preferred)** — `scripts/face-calibration/` runs 68-point face
landmark detection on the portraits and prints ready-to-paste anchors
(this is how the current values in `app/lib/faceAnchors.js` were measured,
2026-10-18):

1. One-time, fetch the two model files (~550 KB, never committed):
   the four `curl` commands are in the header of `app/lib/faceAnchors.js`.
2. `node scripts/face-calibration/server.mjs 8871`
3. Open `http://127.0.0.1:8871/scripts/face-calibration/harness.html`,
   wait for `DONE`, then in devtools:
   `copy(JSON.stringify(window.__RESULTS, null, 2))`
4. Paste into `FACE_BY_PERSONA`. Geometry sanity is enforced by
   `tests/face-anchors.test.js`.

Manual fallback (image-editor eyedropper) if detection ever fails on a new
artwork style:

1. Open `characters/{id}.webp` in any image editor.
2. Eyedropper the lip-center pixel → `(mouthCx, mouthCy)` = `(px / 1024, py / 1024)`.
3. Eyeball mouth half-width (corner-to-corner / 2 / 1024) → `mouthW`.
4. Eyedropper each eye-opening centroid → `(leftEyeCx, leftEyeCy)`,
   `(rightEyeCx, rightEyeCy)`.
5. Iris radius (the dark circle, NOT the white) / 1024 → `eyeR`.
6. Paste the floats into `FACE_BY_PERSONA[<id>]`.

## Warp meshes (voice-mode face animation)

`characters/anchors/<id>.json` powers the photoreal warp layer
(`app/lib/faceWarp.js`): while the tutor speaks, blinks, or glances, the
portrait's own pixels are re-blitted through a landmark mesh instead of
drawing shapes on top. Regenerate after ANY change to
`app/lib/faceAnchors.js` (new persona, re-measured anchors):

```
node scripts/face-calibration/export-warp-mesh.mjs
```

The meshes are synthesized deterministically from the measured anchors —
no browser, no detection run needed. They are static assets (immutable
cache headers in `vercel.json`), fetched lazily by the client, and are
cross-checked against `FACE_BY_PERSONA` by `tests/face-anchors.test.js`
(keep both in sync or that test fails).

## Runtime fallback

If a portrait file 404s (or no artwork has been committed yet) the
`<persona-portrait>` web component swaps to `tutorAvatar.js` — a flat 2D
SVG persona with its own amplitude-driven mouth, blink cadence, and
state-machine. Both Voz and Escribir modes stay fully functional with
zero portraits committed; the photoreal artwork is a polish layer, not a
hard dependency.

## Re-generation

The `/api/illustrate` endpoint caches by prompt hash globally in Firestore,
so re-runs of the unchanged prompt return cached images for free (no
DALL-E spend). Tweaking a prompt produces a new hash and a new generation.
