// Normalized face anchors per persona — where the mouth and eyes sit on
// each generated portrait. Coordinates are 0..1 (top-left origin) so the
// `<persona-portrait>` overlay scales to any rendered size.
//
// CALIBRATION (automated)
// -----------------------
// The values below were measured 2026-10-18 with the landmark harness in
// scripts/face-calibration/ (68-point face detection, cross-checked at two
// detector scales; agreement within ~1% of frame). Re-run it whenever a
// portrait is regenerated:
//
//   1. Fetch the two model files (one-time, ~550 KB, never committed):
//        mkdir -p output/face-models
//        curl -sL -o output/face-models/tiny_face_detector_model.bin \
//          https://raw.githubusercontent.com/vladmandic/face-api/master/model/tiny_face_detector_model.bin
//        curl -sL -o output/face-models/tiny_face_detector_model-weights_manifest.json \
//          https://raw.githubusercontent.com/vladmandic/face-api/master/model/tiny_face_detector_model-weights_manifest.json
//        curl -sL -o output/face-models/face_landmark_68_model.bin \
//          https://raw.githubusercontent.com/vladmandic/face-api/master/model/face_landmark_68_model.bin
//        curl -sL -o output/face-models/face_landmark_68_model-weights_manifest.json \
//          https://raw.githubusercontent.com/vladmandic/face-api/master/model/face_landmark_68_model-weights_manifest.json
//   2. node scripts/face-calibration/server.mjs 8871
//   3. Open http://127.0.0.1:8871/scripts/face-calibration/harness.html
//      in any desktop browser, wait for DONE, and run in devtools:
//        copy(JSON.stringify(window.__RESULTS, null, 2))
//   4. Round to 4 decimals and paste the floats below.
//
// Manual fallback (image-editor eyedropper) is documented in
// characters/README.md. Geometry sanity is enforced by
// tests/face-anchors.test.js.
//
// These values are ALSO the source for the voice-mode warp meshes
// (characters/anchors/<id>.json, consumed by app/lib/faceWarp.js) —
// regenerate them via scripts/face-calibration/export-warp-mesh.mjs
// whenever anything here changes.
//
// `mouthCx/Cy` is the centroid of all 20 lip landmark points (slightly
// inside the lips — intentional, the overlay mouth reads best there),
// `mouthW` is half the corner-to-corner distance, `eye*Cx/Cy` are the
// eye-opening centroids, and `eyeR` approximates the iris radius
// (0.85 × half the eye-opening height).

export const DEFAULT_FACE = Object.freeze({
  mouthCx:    0.500,
  mouthCy:    0.590,
  mouthW:     0.095,
  leftEyeCx:  0.370,
  leftEyeCy:  0.350,
  rightEyeCx: 0.610,
  rightEyeCy: 0.350,
  eyeR:       0.013,
});

// Measured per persona (see harness header).
export const FACE_BY_PERSONA = Object.freeze({
  sophia: {
    mouthCx: 0.3478, mouthCy: 0.5910, mouthW: 0.0942,
    leftEyeCx: 0.2409, leftEyeCy: 0.3530,
    rightEyeCx: 0.4573, rightEyeCy: 0.3620,
    eyeR: 0.0125,
  },
  marco: {
    mouthCx: 0.3852, mouthCy: 0.5916, mouthW: 0.1090,
    leftEyeCx: 0.2330, leftEyeCy: 0.3063,
    rightEyeCx: 0.4853, rightEyeCy: 0.2881,
    eyeR: 0.0140,
  },
  yuki: {
    mouthCx: 0.5034, mouthCy: 0.5844, mouthW: 0.0958,
    leftEyeCx: 0.3707, leftEyeCy: 0.3331,
    rightEyeCx: 0.6056, rightEyeCy: 0.3209,
    eyeR: 0.0133,
  },
  lucas: {
    mouthCx: 0.3372, mouthCy: 0.5463, mouthW: 0.0750,
    leftEyeCx: 0.2508, leftEyeCy: 0.3586,
    rightEyeCx: 0.4177, rightEyeCy: 0.3603,
    eyeR: 0.0090,
  },
  nina: {
    mouthCx: 0.7171, mouthCy: 0.5883, mouthW: 0.0808,
    leftEyeCx: 0.5977, leftEyeCy: 0.4052,
    rightEyeCx: 0.7800, rightEyeCy: 0.3804,
    eyeR: 0.0113,
  },
});

export function getFaceAnchors(personaId) {
  return FACE_BY_PERSONA[personaId] || DEFAULT_FACE;
}
