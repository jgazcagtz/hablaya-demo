// Build per-persona warp meshes for the voice-mode portrait rig.
//
// Input : app/lib/faceAnchors.js — the measured per-persona anchors (mouth
//         center/width, eye centers, iris radius; calibrated with the
//         landmark harness, see characters/README.md).
// Output: characters/anchors/<persona>.json — landmark mesh (measured
//         features + synthetic falloff rows + frame border), Delaunay
//         triangulation, and PRECOMPUTED per-point deltas for each
//         animation channel (jaw open, mouth wide/round, blink L/R, gaze
//         L/R). The runtime (faceWarp.js) only multiplies param × delta —
//         all face geometry lives here, in build-time tooling.
//
// Usage:  node scripts/face-calibration/export-warp-mesh.mjs
//
// Why synthesized landmarks instead of a raw 68-point detection dump: the
// measured 7 values pin everything that must be pixel-accurate (where the
// lips and eyes are, how wide, how far apart). The remaining points — brow
// rows, gaze rings, jaw falloff, contour — are soft-falloff carriers whose
// exact position is invisible at render size. Deriving them from the
// measured anchors keeps the meshes regenerable in Node, deterministic, and
// always consistent with the values the SVG overlay uses.

import { writeFileSync, mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join, dirname } from 'node:path';
import { pathToFileURL } from 'node:url';
import Delaunator from 'delaunator';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const PERSONAS = ['sophia', 'marco', 'yuki', 'lucas', 'nina'];

const r4 = (v) => Number(v.toFixed(4));
const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);

/**
 * Expand the measured anchor set into a full 68-point landmark layout
 * (dlib ordering — same topology as the calibration harness) using
 * canonical facial proportions between the measured features.
 */
function synthesizeLandmarks(a) {
  const m = new Array(68);
  const P = (i, x, y) => { m[i] = [x, y]; };
  const openH = (2 * a.eyeR) / 0.85; // eyeR = 0.85 × half eye-opening
  const interocular = Math.hypot(a.rightEyeCx - a.leftEyeCx, a.rightEyeCy - a.leftEyeCy);
  const eyeW = 0.32 * interocular;
  const chinY = a.mouthCy + a.mouthW * 1.20;

  // Eyes (36-41 image-left, 42-47 image-right): corners ±eyeW/2, lids
  // arching openH above/below center.
  const eyeOutline = (cx, cy, base, dir) => {
    const q = (t) => cx - dir * (t - 0.5) * eyeW; // t: 0 inner corner → 1 outer
    P(base + 0, q(1.00), cy + openH * 0.05);
    P(base + 1, q(0.66), cy - openH * 0.42);
    P(base + 2, q(0.33), cy - openH * 0.55);
    P(base + 3, q(0.00), cy + openH * 0.02);
    P(base + 4, q(0.33), cy + openH * 0.55);
    P(base + 5, q(0.66), cy + openH * 0.45);
  };
  eyeOutline(a.leftEyeCx, a.leftEyeCy, 36, -1);
  eyeOutline(a.rightEyeCx, a.rightEyeCy, 42, +1);

  // Brows (17-26): ~2 eye-openings above the lids, gentle arch.
  const brow = (cx, cy, base, dir) => {
    for (let k = 0; k < 5; k++) {
      const t = k / 4;
      P(base + k, cx + dir * (eyeW * (0.62 - t * 1.24)), cy - openH * (2.1 - Math.sin(t * Math.PI) * 0.55));
    }
  };
  brow(a.leftEyeCx, a.leftEyeCy, 17, -1);
  brow(a.rightEyeCx, a.rightEyeCy, 22, +1);

  // Nose (27-35): bridge from between the eyes to the base above the lips.
  const noseBaseY = a.mouthCy - a.mouthW * 1.05;
  const bridgeX = (a.leftEyeCx + a.rightEyeCx) / 2;
  for (let k = 0; k < 4; k++) P(27 + k, bridgeX, a.leftEyeCy + ((noseBaseY - a.leftEyeCy) * (k + 1)) / 5);
  P(31, bridgeX - a.mouthW * 0.55, noseBaseY - a.mouthW * 0.22);
  P(32, bridgeX - a.mouthW * 0.45, noseBaseY - a.mouthW * 0.06);
  P(33, bridgeX, noseBaseY);
  P(34, bridgeX + a.mouthW * 0.45, noseBaseY - a.mouthW * 0.06);
  P(35, bridgeX + a.mouthW * 0.55, noseBaseY - a.mouthW * 0.22);

  // Mouth outer ring (48-59): corners exactly at the measured width.
  const mx = a.mouthCx, mw = a.mouthW;
  const lipTop = a.mouthCy - mw * 0.30;
  const lipBot = a.mouthCy + mw * 0.34;
  P(48, mx - mw, a.mouthCy + mw * 0.02);
  P(49, mx - mw * 0.66, lipTop + (a.mouthCy - lipTop) * 0.55);
  P(50, mx - mw * 0.40, lipTop + (a.mouthCy - lipTop) * 0.20);
  P(51, mx, lipTop);
  P(52, mx + mw * 0.40, lipTop + (a.mouthCy - lipTop) * 0.20);
  P(53, mx + mw * 0.66, lipTop + (a.mouthCy - lipTop) * 0.55);
  P(54, mx + mw, a.mouthCy + mw * 0.02);
  P(55, mx + mw * 0.66, lipBot - (lipBot - a.mouthCy) * 0.50);
  P(56, mx + mw * 0.42, lipBot - (lipBot - a.mouthCy) * 0.15);
  P(57, mx, lipBot);
  P(58, mx - mw * 0.42, lipBot - (lipBot - a.mouthCy) * 0.15);
  P(59, mx - mw * 0.66, lipBot - (lipBot - a.mouthCy) * 0.50);

  // Mouth inner ring (60-67): the lip seam — used for the mouth-cavity
  // shade and the first place the lips part.
  const seam = a.mouthCy + mw * 0.015;
  const iT = a.mouthCy - mw * 0.20, iB = a.mouthCy + mw * 0.22, iW = mw * 0.92;
  P(60, mx - iW, seam);
  P(61, mx - iW * 0.60, seam - (seam - iT) * 0.72);
  P(62, mx, iT);
  P(63, mx + iW * 0.60, seam - (seam - iT) * 0.72);
  P(64, mx + iW, seam);
  P(65, mx + iW * 0.60, seam + (iB - seam) * 0.72);
  P(66, mx, iB);
  P(67, mx - iW * 0.60, seam + (iB - seam) * 0.72);

  // Jaw contour (0-16): lower ellipse arc from right temple around the
  // chin to the left temple. Soft falloff carrier only.
  const eyeCyAvg = (a.leftEyeCy + a.rightEyeCy) / 2;
  const fy = eyeCyAvg + interocular * 0.15;
  const fh = chinY - fy;
  for (let k = 0; k <= 16; k++) {
    const th = (Math.PI * (10 + (160 * k) / 16)) / 180;
    P(k, bridgeX + Math.cos(th) * interocular * 1.02, fy + Math.sin(th) * fh);
  }
  return m;
}

function buildMesh(a) {
  const m = synthesizeLandmarks(a);
  const pts = m.map((p) => [p[0], p[1]]);
  const mouthC = [a.mouthCx, a.mouthCy];
  const mouthW = a.mouthW;
  const push = (p) => { pts.push([r4(p[0]), r4(p[1])]); return pts.length - 1; };

  // "max" merge — overlapping falloff rings must not compound.
  const ch = { jaw: new Map(), wideX: new Map(), wideY: new Map(), blinkL: new Map(), blinkR: new Map(), gazeL: new Map(), gazeR: new Map() };
  const setMax = (map, i, v) => {
    if (!map.has(i) || Math.abs(v) > Math.abs(map.get(i))) map.set(i, v);
  };

  // —— Mouth: jaw-open channel (param 1 = fully open "ah") ————————
  // Lower lip floor drops ~0.5×mouthW, chin and jawline follow with
  // falloff, upper lip rises slightly.
  for (let i = 55; i <= 59; i++) setMax(ch.jaw, i, mouthW * 0.50);
  for (const i of [65, 66, 67]) setMax(ch.jaw, i, mouthW * 0.46);
  for (const i of [48, 54, 60, 64]) setMax(ch.jaw, i, mouthW * 0.14);
  for (let i = 49; i <= 53; i++) setMax(ch.jaw, i, -mouthW * 0.10);
  for (const i of [61, 62, 63]) setMax(ch.jaw, i, -mouthW * 0.08);
  setMax(ch.jaw, 33, -mouthW * 0.02);
  setMax(ch.jaw, 8, mouthW * 0.34);
  for (let i = 0; i <= 16; i++) {
    if (i === 8) continue;
    const near = (i >= 5 && i <= 7) || (i >= 9 && i <= 11);
    setMax(ch.jaw, i, mouthW * (near ? 0.20 : 0.08));
  }

  // —— Mouth: wide channel (param +1 = spread "ee", −0.6 = pucker "oh") —
  const wideDir = (i) => {
    const dx = m[i][0] - mouthC[0], dy = m[i][1] - mouthC[1];
    const len = Math.hypot(dx, dy) || 1;
    return [dx / len, dy / len];
  };
  for (const i of [48, 54]) {
    const [ux, uy] = wideDir(i);
    setMax(ch.wideX, i, ux * mouthW * 0.30);
    setMax(ch.wideY, i, uy * mouthW * 0.30 * 0.35 - mouthW * 0.04); // smile lifts corners
  }
  for (const i of [60, 64]) {
    const [ux, uy] = wideDir(i);
    setMax(ch.wideX, i, ux * mouthW * 0.26);
    setMax(ch.wideY, i, uy * mouthW * 0.26 * 0.35 - mouthW * 0.03);
  }
  for (const i of [49, 53, 55, 59]) {
    const [ux, uy] = wideDir(i);
    setMax(ch.wideX, i, ux * mouthW * 0.13);
    setMax(ch.wideY, i, uy * mouthW * 0.13 * 0.35);
  }
  for (const i of [50, 51, 52, 56, 57, 58, 61, 62, 63, 65, 66, 67]) {
    setMax(ch.wideX, i, 0); setMax(ch.wideY, i, 0);
  }

  // —— Eyes: blink channels (param 1 = closed) + gaze weights ——————
  const eyes = {};
  for (const side of ['L', 'R']) {
    const base = side === 'L' ? 36 : 42;
    const browBase = side === 'L' ? 17 : 22;
    const blink = side === 'L' ? ch.blinkL : ch.blinkR;
    const gaze = side === 'L' ? ch.gazeL : ch.gazeR;
    const idxs = [base, base + 1, base + 2, base + 3, base + 4, base + 5];
    const eyeCx = (m[base][0] + m[base + 3][0]) / 2;
    const cy = a[side === 'L' ? 'leftEyeCy' : 'rightEyeCy'];
    const eyeW = Math.abs(m[base][0] - m[base + 3][0]);
    eyes[side] = { cx: r4(eyeCx), cy: r4(cy), r: r4(a.eyeR), w: r4(eyeW) };

    for (const i of [base + 1, base + 2]) setMax(blink, i, openHFull(a) * 0.96);
    for (const i of [base, base + 3]) setMax(blink, i, openHFull(a) * 0.30);
    for (const i of [base + 4, base + 5]) setMax(blink, i, -openHFull(a) * 0.12);
    for (const i of idxs) setMax(gaze, i, 1);

    // Synthetic lid-falloff rows between the upper lid and the brow —
    // the skin that slides down when the eye closes.
    for (const ui of [base + 1, base + 2, base + 3]) {
      let best = browBase, bd = Infinity;
      for (let k = 0; k < 5; k++) {
        const d = dist(m[ui], m[browBase + k]);
        if (d < bd) { bd = d; best = browBase + k; }
      }
      for (const [t, w] of [[0.5, 0.45], [0.78, 0.15]]) {
        const idx = push([m[ui][0] + (m[best][0] - m[ui][0]) * t, m[ui][1] + (m[best][1] - m[ui][1]) * t]);
        setMax(blink, idx, openHFull(a) * w);
        setMax(gaze, idx, 0.35);
      }
    }
    // Gaze falloff ring around the eye.
    for (let k = 0; k < 8; k++) {
      const ang = (Math.PI * 2 * k) / 8 + Math.PI / 8;
      const idx = push([
        eyeCx + Math.cos(ang) * eyeW * 1.15,
        cy + Math.sin(ang) * openHFull(a) * 2.4 + openHFull(a) * 0.4,
      ]);
      setMax(gaze, idx, 0.4);
    }
  }

  // —— Synthetic jaw falloff rows above/below the lips ————————————
  for (const ui of [49, 50, 51, 52, 53]) {
    const idx = push([m[ui][0] + (m[33][0] - m[ui][0]) * 0.55, m[ui][1] + (m[33][1] - m[ui][1]) * 0.55]);
    setMax(ch.jaw, idx, -mouthW * 0.05);
    setMax(ch.wideX, idx, 0); setMax(ch.wideY, idx, 0);
  }
  for (const li of [55, 56, 57, 58, 59]) {
    const idx = push([m[li][0] + (m[8][0] - m[li][0]) * 0.55, m[li][1] + (m[8][1] - m[li][1]) * 0.55]);
    setMax(ch.jaw, idx, mouthW * 0.40);
    setMax(ch.wideX, idx, 0); setMax(ch.wideY, idx, 0);
  }
  for (const ci of [48, 54]) {
    const [ux, uy] = wideDir(ci);
    const idx = push([m[ci][0] + ux * mouthW * 0.55, m[ci][1] + uy * mouthW * 0.55]);
    setMax(ch.jaw, idx, mouthW * 0.20);
    setMax(ch.wideX, idx, ux * mouthW * 0.16);
    setMax(ch.wideY, idx, uy * mouthW * 0.16 * 0.35);
  }

  // —— Frame border (zero deltas) so the whole frame triangulates ———
  for (const p of [[0, 0], [0.5, 0], [1, 0], [1, 0.5], [1, 1], [0.5, 1], [0, 1], [0, 0.5]]) push(p);

  // Dedupe near-identical points (rings can collide with features).
  const uniq = [];
  const remap = new Map();
  for (let i = 0; i < pts.length; i++) {
    let found = -1;
    for (let j = 0; j < uniq.length; j++) {
      if (dist(pts[i], pts[uniq[j]]) < 0.004) { found = j; break; }
    }
    remap.set(i, found >= 0 ? found : uniq.push(i) - 1);
  }
  const finalPts = uniq.map((i) => pts[i]);
  const R = (i) => remap.get(i);

  const del = Delaunator.from(finalPts);
  const tris = [];
  for (let t = 0; t < del.triangles.length; t += 3) {
    const [a2, b2, c2] = [del.triangles[t], del.triangles[t + 1], del.triangles[t + 2]];
    const area = Math.abs(
      (finalPts[b2][0] - finalPts[a2][0]) * (finalPts[c2][1] - finalPts[a2][1])
      - (finalPts[c2][0] - finalPts[a2][0]) * (finalPts[b2][1] - finalPts[a2][1]),
    );
    if (area > 1e-6) tris.push([a2, b2, c2]);
  }

  const n = finalPts.length;
  const jaw = new Array(n).fill(0);
  const wide = new Array(n * 2).fill(0);
  const blinkL = new Array(n).fill(0);
  const blinkR = new Array(n).fill(0);
  const gazeL = new Array(n).fill(0);
  const gazeR = new Array(n).fill(0);
  for (const [i, v] of ch.jaw) jaw[R(i)] = r4(v);
  for (const [i, v] of ch.wideX) wide[R(i) * 2] = r4(v);
  for (const [i, v] of ch.wideY) wide[R(i) * 2 + 1] = r4(v);
  for (const [i, v] of ch.blinkL) blinkL[R(i)] = r4(v);
  for (const [i, v] of ch.blinkR) blinkR[R(i)] = r4(v);
  for (const [i, v] of ch.gazeL) gazeL[R(i)] = r4(v);
  for (const [i, v] of ch.gazeR) gazeR[R(i)] = r4(v);

  return {
    v: 1,
    points: finalPts.map((p) => [r4(p[0]), r4(p[1])]),
    tris,
    deltas: { jaw, wide, blinkL, blinkR, gazeL, gazeR },
    mouth: {
      inner: [60, 61, 62, 63, 64, 65, 66, 67].map(R),
      outer: [48, 49, 50, 51, 52, 53, 54, 55, 56, 57, 58, 59].map(R),
      cx: r4(mouthC[0]), cy: r4(mouthC[1]), w: r4(mouthW),
    },
    eyes,
  };
}

function openHFull(a) {
  return (2 * a.eyeR) / 0.85;
}

// —— Generate + validate ————————————————————————————————————
const { DEFAULT_FACE, FACE_BY_PERSONA } = await import(
  pathToFileURL(join(ROOT, 'app', 'lib', 'faceAnchors.js')).href
);

mkdirSync(join(ROOT, 'characters', 'anchors'), { recursive: true });
let failed = false;
for (const persona of PERSONAS) {
  const a = FACE_BY_PERSONA[persona];
  if (!a) { console.error(`${persona}: no measured anchors in faceAnchors.js`); failed = true; continue; }
  const mesh = buildMesh(a);

  const maxAbs = (arr) => arr.reduce((mx, v) => Math.max(mx, Math.abs(v)), 0);
  const bounds = { jaw: 0.16, wide: 0.10, blink: 0.08, gaze: 1 };
  const checks = [
    ['jaw', maxAbs(mesh.deltas.jaw), bounds.jaw],
    ['wide', maxAbs(mesh.deltas.wide), bounds.wide],
    ['blinkL', maxAbs(mesh.deltas.blinkL), bounds.blink],
    ['blinkR', maxAbs(mesh.deltas.blinkR), bounds.blink],
    ['gazeL', maxAbs(mesh.deltas.gazeL), bounds.gaze],
    ['gazeR', maxAbs(mesh.deltas.gazeR), bounds.gaze],
  ];
  for (const [k, v, b] of checks) {
    if (v > b) { console.error(`${persona}: ${k} delta ${v.toFixed(4)} > ${b}`); failed = true; }
  }
  if (mesh.points.some(([x, y]) => x < 0 || x > 1 || y < 0 || y > 1)) {
    console.error(`${persona}: point out of frame`); failed = true;
  }
  const nPts = mesh.points.length;
  if (mesh.tris.some((t) => t.some((i) => i < 0 || i >= nPts))) {
    console.error(`${persona}: triangle index out of range`); failed = true;
  }
  if (mesh.mouth.inner.some((i) => i < 0 || i >= nPts) || mesh.mouth.outer.some((i) => i < 0 || i >= nPts)) {
    console.error(`${persona}: mouth polygon index out of range`); failed = true;
  }
  void DEFAULT_FACE;

  if (!failed) {
    writeFileSync(join(ROOT, 'characters', 'anchors', `${persona}.json`), JSON.stringify(mesh));
    const kb = (JSON.stringify(mesh).length / 1024).toFixed(1);
    console.log(`${persona}: ${nPts} pts, ${mesh.tris.length} tris, ${kb} KB → characters/anchors/${persona}.json`);
  }
}
if (failed) process.exit(1);
