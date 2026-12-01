// Face warp renderer for <persona-portrait> — photoreal mouth/eye motion by
// deforming the portrait's OWN pixels through a precomputed landmark mesh.
//
// Where the SVG overlay paints shapes on top of the photo (painted pupils
// over real pupils, dark ellipses over real lips — the "sticker" look), the
// warp moves real pixels: the jaw drop pulls the real chin down, blink lids
// are real skin sliding over the real eye, gaze shifts the real eyes. All
// face geometry is baked at build time into characters/anchors/<id>.json
// (scripts/face-calibration/export-warp-mesh.mjs); this module only
// multiplies animation params by those precomputed deltas and blits
// triangles — deliberately tiny, it lives inside the voice-mode JS budget.
//
// Coordinate spaces:
//   mesh points  0..1 fractions of the source image
//   window       the object-fit: cover visible window, in 0..100 frame
//                units — the exact value overlayGeometry.overlayViewBox
//                computes for the SVG overlay, reused so both layers always
//                agree on where the face is.
//
// Per frame: identity base pass (drawImage of the visible window), then only
// the deforming triangles overdrawn (clip + affine transform + drawImage).
// When every param is at rest the canvas is cleared and the RAF loop stops —
// the untouched <img> shows through, so any skipped frame degrades to the
// plain photo, never to a glitch.

// Speech shape + energy → warp params. Kept numerically continuous so the
// renderer can smooth between visemes (the SVG overlay uses discrete tokens;
// the warp benefits from the extra resolution).
export function shapeToParams(shape, energy = 0) {
  const e = Math.min(1, Math.max(0, energy));
  switch (shape) {
    case 'open':  return { open: 0.85 * (0.6 + 0.4 * e), wide: 0.05 };
    case 'round': return { open: 0.70 * (0.6 + 0.4 * e), wide: -0.55 };
    case 'wide':  return { open: 0.45 * (0.5 + 0.5 * e), wide: 0.80 };
    case 'half':  return { open: 0.45 * (0.6 + 0.4 * e), wide: 0.08 };
    case 'closed':
    default:      return { open: 0, wide: 0 };
  }
}

// Solve the affine transform mapping source triangle → destination triangle
// (Cramer's rule on [x y 1] → [u v]). Returns [a, b, c, d, e, f] in canvas
// `transform(a,b,c,d,e,f)` order — x' = a·x + c·y + e, y' = b·x + d·y + f —
// or null for degenerate (zero-area) sources. Exported for round-trip tests.
export function solveAffine(s0, s1, s2, d0, d1, d2) {
  const det = s0[0] * (s1[1] - s2[1]) - s1[0] * (s0[1] - s2[1]) + s2[0] * (s0[1] - s1[1]);
  if (!det) return null;
  // Solve one output column (u or v) of M · (coef) = (u0, u1, u2).
  const col = (u0, u1, u2) => {
    const ca = (u0 * (s1[1] - s2[1]) + u1 * (s2[1] - s0[1]) + u2 * (s0[1] - s1[1])) / det;
    const cc = (s0[0] * (u1 - u2) + s1[0] * (u2 - u0) + s2[0] * (u0 - u1)) / det;
    const ce = (s0[0] * (s1[1] * u2 - s2[1] * u1) - s0[1] * (s1[0] * u2 - s2[0] * u1) + u0 * (s1[0] * s2[1] - s2[0] * s1[1])) / det;
    return [ca, cc, ce];
  };
  const [a, c, e] = col(d0[0], d1[0], d2[0]);
  const [b, d, f] = col(d0[1], d1[1], d2[1]);
  return [a, b, c, d, e, f];
}

// Pure: deformed mesh points for one param set (no DOM). Params:
//   open 0..1  jaw drop          wide -1..1  spread (+) / pucker (−)
//   blinkL/R 0..1  eyelid close  squint 0..1  partial hold (acting emotion)
//   gazeX/Y -1..1  eye shift
export function deformedPoints(mesh, p) {
  const d = mesh.deltas;
  const bl = p.blinkL + p.squint * 0.45;
  const br = p.blinkR + p.squint * 0.45;
  const gx = p.gazeX * 0.006;
  const gy = p.gazeY * 0.005;
  const out = new Array(mesh.points.length);
  for (let i = 0; i < mesh.points.length; i++) {
    const gaze = d.gazeL[i] + d.gazeR[i];
    out[i] = [
      mesh.points[i][0] + d.wide[i * 2] * p.wide + gaze * gx,
      mesh.points[i][1] + d.jaw[i] * p.open + d.wide[i * 2 + 1] * p.wide
        + d.blinkL[i] * bl + d.blinkR[i] * br + gaze * gy,
    ];
  }
  return out;
}

const REST = { open: 0, wide: 0, blinkL: 0, blinkR: 0, gazeX: 0, gazeY: 0, squint: 0 };
const BLINK_CLOSE_MS = 65;
const BLINK_TOTAL_MS = 155;

export function createFaceWarp({ canvas, image, mesh }) {
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  // Triangles that can ever deform (≥1 vertex with a nonzero delta) — the
  // rest live in the identity base pass and are never redrawn.
  const d = mesh.deltas;
  const activeVerts = mesh.points.map((_, i) =>
    d.jaw[i] !== 0 || d.wide[i * 2] !== 0 || d.wide[i * 2 + 1] !== 0
    || d.blinkL[i] !== 0 || d.blinkR[i] !== 0 || d.gazeL[i] !== 0 || d.gazeR[i] !== 0);
  const deformTris = mesh.tris.filter((t) => activeVerts[t[0]] || activeVerts[t[1]] || activeVerts[t[2]]);
  const innerPoly = mesh.mouth.inner;

  let cur = { ...REST };
  let tgt = { ...REST };
  let win = { x: 0, y: 0, w: 100, h: 100 }; // visible window, frame units
  let raf = 0;
  let blinkAt = 0;
  let cleared = true;

  function blinkPulse() {
    const t = performance.now() - blinkAt;
    if (t < 0 || t > BLINK_TOTAL_MS) return 0;
    return t < BLINK_CLOSE_MS ? t / BLINK_CLOSE_MS : 1 - (t - BLINK_CLOSE_MS) / (BLINK_TOTAL_MS - BLINK_CLOSE_MS);
  }

  function frame() {
    raf = 0;
    const pulse = blinkPulse();
    // Blink overrides the smoothed channel while a pulse is in flight.
    const target = pulse > 0
      ? { ...tgt, blinkL: pulse, blinkR: pulse }
      : tgt;
    for (const k in cur) {
      const t = target[k] ?? 0;
      // 0.5 reaches 90% of the target in ~3 frames (~50 ms) — tight enough
      // to track the audio envelope; gaze stays softer so saccades glide.
      cur[k] += (t - cur[k]) * (k === 'gazeX' || k === 'gazeY' ? 0.28 : 0.5);
      if (Math.abs(cur[k]) < 0.004) cur[k] = 0;
    }

    let settling = pulse !== 0;
    for (const k in tgt) if (Math.abs(tgt[k] - cur[k]) > 0.004) settling = true;
    if (!settling && cur.open === 0 && cur.wide === 0 && cur.blinkL === 0 && cur.blinkR === 0) {
      if (!cleared) {
        ctx.clearRect(0, 0, canvas.width, canvas.height);
        cleared = true;
      }
      return; // fully at rest — stop ticking, the plain <img> shows through
    }
    render();
    raf = requestAnimationFrame(frame);
  }

  function render() {
    cleared = false;
    const natW = image.naturalWidth || 1024;
    const natH = image.naturalHeight || 1024;
    const sx = (win.x / 100) * natW;
    const sy = (win.y / 100) * natH;
    const sw = (win.w / 100) * natW;
    const sh = (win.h / 100) * natH;
    const cw = canvas.width, chh = canvas.height;
    const toX = (p) => ((p * 100 - win.x) / win.w) * cw;
    const toY = (p) => ((p * 100 - win.y) / win.h) * chh;

    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, cw, chh);
    ctx.drawImage(image, sx, sy, sw, sh, 0, 0, cw, chh);

    const pts = deformedPoints(mesh, cur);
    const src = mesh.points;
    const dst = pts.map((p) => [toX(p[0]), toY(p[1])]);
    const sNat = src.map((p) => [p[0] * natW, p[1] * natH]);

    for (const [i0, i1, i2] of deformTris) {
      const d0 = dst[i0], d1 = dst[i1], d2 = dst[i2];
      // Expand the CLIP polygon ~0.75px out from the centroid to hide
      // hairline seams — but keep the affine on the TRUE corners, so the
      // texel mapping stays exact (expanding the affine would magnify
      // every triangle and smear the whole face).
      const cx = (d0[0] + d1[0] + d2[0]) / 3;
      const cy = (d0[1] + d1[1] + d2[1]) / 3;
      const ex = [[d0[0], d0[1]], [d1[0], d1[1]], [d2[0], d2[1]]].map((p) => {
        const vx = p[0] - cx, vy = p[1] - cy;
        const len = Math.hypot(vx, vy) || 1;
        return [p[0] + (vx / len) * 0.75, p[1] + (vy / len) * 0.75];
      });
      const m = solveAffine(sNat[i0], sNat[i1], sNat[i2], d0, d1, d2);
      if (!m) continue;
      ctx.save();
      ctx.beginPath();
      ctx.moveTo(ex[0][0], ex[0][1]);
      ctx.lineTo(ex[1][0], ex[1][1]);
      ctx.lineTo(ex[2][0], ex[2][1]);
      ctx.closePath();
      ctx.clip();
      ctx.transform(m[0], m[1], m[2], m[3], m[4], m[5]);
      ctx.drawImage(image, 0, 0);
      ctx.restore();
    }

    // Mouth interior — a soft dark fill inside the inner-lip polygon, so a
    // parted lip reads as a mouth cavity instead of stretched skin.
    if (cur.open > 0.1) {
      ctx.save();
      ctx.globalAlpha = Math.min(0.72, cur.open * 0.9);
      ctx.fillStyle = '#200810';
      ctx.beginPath();
      ctx.moveTo(dst[innerPoly[0]][0], dst[innerPoly[0]][1]);
      for (let i = 1; i < innerPoly.length; i++) ctx.lineTo(dst[innerPoly[i]][0], dst[innerPoly[i]][1]);
      ctx.closePath();
      ctx.fill();
      ctx.restore();
    }
  }

  function kick() { if (!raf) raf = requestAnimationFrame(frame); }

  return {
    mesh,
    setWindow(vb, cssW, cssH, dpr = 1) {
      const [x, y, w, h] = String(vb).split(' ').map(Number);
      if (![x, y, w, h].every(Number.isFinite) || w <= 0 || h <= 0) return;
      win = { x, y, w, h };
      const pw = Math.min(Math.round((image.naturalWidth || 1024)), Math.round(cssW * dpr));
      const ph = Math.min(Math.round((image.naturalHeight || 1024)), Math.round(cssH * dpr));
      if (canvas.width !== pw || canvas.height !== ph) {
        canvas.width = pw;
        canvas.height = ph;
        cleared = true;
      }
      kick();
    },
    setTargets(next) {
      for (const k in REST) {
        const v = Number(next?.[k]);
        if (Number.isFinite(v)) tgt[k] = Math.min(1, Math.max(-1, v));
      }
      kick();
    },
    setSquint(v) {
      tgt.squint = Math.min(1, Math.max(0, Number(v) || 0));
      kick();
    },
    blink() {
      blinkAt = performance.now();
      kick();
    },
    dispose() {
      if (raf) cancelAnimationFrame(raf);
      raf = 0;
      cur = { ...REST };
      tgt = { ...REST };
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      cleared = true;
    },
    // Test seam — synchronous one-frame render for deterministic fixture
    // screenshots (rAF is suspended in background tabs). snap=true jumps
    // straight to the target pose instead of the smoothed state.
    renderNow(snap) {
      if (snap) cur = { ...tgt };
      render();
    },
  };
}

// Lazily fetch + cache a persona's warp mesh. Static JSON — not part of the
// JS budget. Returns null on any failure (the SVG overlay remains the
// fallback renderer in that case).
const meshCache = new Map();
export async function loadWarpMesh(personaId) {
  if (meshCache.has(personaId)) return meshCache.get(personaId);
  const promise = (async () => {
    try {
      const res = await fetch(`/characters/anchors/${personaId}.json`, { credentials: 'omit' });
      if (!res.ok) return null;
      const mesh = await res.json();
      // First-party static asset — a light shape check is enough.
      if (!mesh || !mesh.points || !mesh.deltas) return null;
      return mesh;
    } catch {
      return null;
    }
  })();
  meshCache.set(personaId, promise);
  promise.catch(() => {});
  return promise;
}
