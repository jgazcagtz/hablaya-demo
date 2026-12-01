// Unit tests for app/lib/faceWarp.js — the pixel-warp renderer's pure
// geometry (affine solve, mesh deformation, shape→params mapping) plus the
// mesh loader's fetch/caching contract. Canvas rendering itself needs a
// browser; the geometry here is what can fail silently, so it's pinned.

import { describe, it, expect, afterEach } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join, dirname } from 'node:path';

import {
  solveAffine,
  deformedPoints,
  shapeToParams,
  loadWarpMesh,
} from '../app/lib/faceWarp.js';

// Inlined affine application (the lib no longer exports this identity).
const applyAffine = (m, x, y) => [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]];
import { PERSONAS } from '../app/lib/personas.js';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');

const tri = [
  [10, 10],
  [50, 12],
  [22, 44],
];

describe('solveAffine', () => {
  it('identity source→source returns the identity transform', () => {
    const m = solveAffine(tri[0], tri[1], tri[2], tri[0], tri[1], tri[2]);
    expect(m[0]).toBeCloseTo(1, 6);
    expect(m[1]).toBeCloseTo(0, 6);
    expect(m[2]).toBeCloseTo(0, 6);
    expect(m[3]).toBeCloseTo(1, 6);
    expect(m[4]).toBeCloseTo(0, 6);
    expect(m[5]).toBeCloseTo(0, 6);
  });

  it('maps all three source vertices onto their destinations', () => {
    const d = [[30, 20], [90, 30], [44, 88]];
    const m = solveAffine(tri[0], tri[1], tri[2], d[0], d[1], d[2]);
    for (let i = 0; i < 3; i++) {
      const got = applyAffine(m, tri[i][0], tri[i][1]);
      expect(got[0]).toBeCloseTo(d[i][0], 6);
      expect(got[1]).toBeCloseTo(d[i][1], 6);
    }
  });

  it('returns null for degenerate (collinear) sources', () => {
    const m = solveAffine([0, 0], [10, 10], [20, 20], [0, 0], [1, 1], [2, 2]);
    expect(m).toBeNull();
  });
});

// Minimal synthetic mesh: 4 points, 1 triangle, one channel each.
function miniMesh() {
  return {
    v: 1,
    points: [[0.4, 0.5], [0.5, 0.5], [0.6, 0.5], [0.5, 0.7]],
    tris: [[0, 1, 3]],
    deltas: {
      jaw: [0, 0, 0, 0.05],
      wide: [0, 0, 0.02, 0, 0, 0, 0, 0],
      blinkL: [0.03, 0, 0, 0],
      blinkR: [0, 0, 0.03, 0],
      gazeL: [1, 0, 0, 0],
      gazeR: [0, 0, 1, 0],
    },
    mouth: { inner: [0, 1, 2], outer: [0, 1, 2], cx: 0.5, cy: 0.5, w: 0.1 },
    eyes: { L: { cx: 0.4, cy: 0.35, r: 0.012, w: 0.06 }, R: { cx: 0.6, cy: 0.35, r: 0.012, w: 0.06 } },
  };
}

describe('deformedPoints', () => {
  const REST = { open: 0, wide: 0, blinkL: 0, blinkR: 0, gazeX: 0, gazeY: 0, squint: 0 };

  it('is the identity at rest', () => {
    const mesh = miniMesh();
    const got = deformedPoints(mesh, REST);
    expect(got).toEqual(mesh.points);
  });

  it('jaw channel drops only jaw-weighted points, vertically', () => {
    const got = deformedPoints(miniMesh(), { ...REST, open: 1 });
    expect(got[3][1]).toBeCloseTo(0.75, 6); // 0.7 + 0.05
    expect(got[3][0]).toBeCloseTo(0.5, 6);
    expect(got[0]).toEqual(mesh0Rest());
  });

  it('wide channel applies interleaved dx/dy deltas', () => {
    const got = deformedPoints(miniMesh(), { ...REST, wide: 1 });
    expect(got[1][0]).toBeCloseTo(0.52, 6); // wideX[1*2] = 0.02
  });

  it('blink closes via its own channel; squint adds a partial hold', () => {
    const blink = deformedPoints(miniMesh(), { ...REST, blinkL: 1 });
    expect(blink[0][1]).toBeCloseTo(0.53, 6); // 0.5 + 0.03
    expect(blink[2][1]).toBeCloseTo(0.5, 6);  // right eye untouched by blinkL
    const squint = deformedPoints(miniMesh(), { ...REST, squint: 1 });
    expect(squint[0][1]).toBeCloseTo(0.5 + 0.03 * 0.45, 6);
  });

  it('gaze shifts weighted points by the fixed 0.006/0.005 scales', () => {
    const got = deformedPoints(miniMesh(), { ...REST, gazeX: 1, gazeY: -1 });
    expect(got[0][0]).toBeCloseTo(0.4 + 0.006, 6);
    expect(got[0][1]).toBeCloseTo(0.5 - 0.005, 6);
    expect(got[3][0]).toBeCloseTo(0.5, 6); // no gaze weight on the jaw point
  });

  function mesh0Rest() {
    return miniMesh().points[0];
  }
});

describe('shapeToParams', () => {
  it('closed is the zero pose', () => {
    expect(shapeToParams('closed', 0.9)).toEqual({ open: 0, wide: 0 });
  });

  it('scales openness with energy', () => {
    expect(shapeToParams('open', 1).open).toBeGreaterThan(shapeToParams('open', 0.2).open);
    expect(shapeToParams('half', 1).open).toBeGreaterThan(0);
  });

  it('round puckers (negative wide), wide spreads (positive wide)', () => {
    expect(shapeToParams('round', 0.5).wide).toBeLessThan(0);
    expect(shapeToParams('wide', 0.5).wide).toBeGreaterThan(0.5);
  });

  it('unknown shapes fall back to the closed pose', () => {
    expect(shapeToParams('nonsense', 0.5)).toEqual({ open: 0, wide: 0 });
  });
});

describe('loadWarpMesh (shipped persona meshes)', () => {
  afterEach(() => {
    globalThis.fetch = globalThis.__origFetch;
  });

  it('ships a warp mesh for every persona, structurally valid', () => {
    for (const { id: persona } of PERSONAS) {
      const raw = readFileSync(join(ROOT, 'characters', 'anchors', `${persona}.json`), 'utf8');
      const mesh = JSON.parse(raw);
      const n = mesh.points.length;
      expect(mesh.v).toBe(1);
      expect(n).toBeGreaterThan(68);
      expect(mesh.points.every(([x, y]) => x >= 0 && x <= 1 && y >= 0 && y <= 1)).toBe(true);
      expect(mesh.tris.length).toBeGreaterThan(50);
      for (const t of mesh.tris) expect(t.every((i) => Number.isInteger(i) && i >= 0 && i < n)).toBe(true);
      expect(mesh.deltas.jaw.length).toBe(n);
      expect(mesh.deltas.wide.length).toBe(n * 2);
      expect(mesh.deltas.blinkL.length).toBe(n);
      expect(mesh.deltas.blinkR.length).toBe(n);
      expect(mesh.deltas.gazeL.length).toBe(n);
      expect(mesh.deltas.gazeR.length).toBe(n);
      expect(mesh.mouth.inner.length).toBe(8);
      expect(mesh.eyes.L.cx).toBeGreaterThan(0);
      expect(mesh.eyes.R.cx).toBeGreaterThan(mesh.eyes.L.cx);
    }
  });

  it('real mesh deforms within frame bounds under extreme params', () => {
    const mesh = JSON.parse(readFileSync(join(ROOT, 'characters', 'anchors', 'sophia.json'), 'utf8'));
    for (const params of [
      { open: 1, wide: 1, blinkL: 1, blinkR: 1, gazeX: 1, gazeY: 1, squint: 1 },
      { open: 1, wide: -1, blinkL: 1, blinkR: 1, gazeX: -1, gazeY: -1, squint: 1 },
    ]) {
      const got = deformedPoints(mesh, params);
      for (const [x, y] of got) {
        expect(x).toBeGreaterThan(-0.05);
        expect(x).toBeLessThan(1.05);
        expect(y).toBeGreaterThan(-0.05);
        expect(y).toBeLessThan(1.05);
      }
    }
  });

  it('caches the mesh promise per persona and survives fetch failure', async () => {
    const realFetch = globalThis.fetch;
    globalThis.__origFetch = realFetch;
    let calls = 0;
    globalThis.fetch = async () => {
      calls++;
      return { ok: true, json: async () => miniMesh() };
    };
    const p1 = loadWarpMesh('__test_persona__');
    const p2 = loadWarpMesh('__test_persona__');
    expect(await p2).toEqual(await p1); // cached — one fetch for two callers
    expect(calls).toBe(1);

    globalThis.fetch = async () => ({ ok: false });
    expect(await loadWarpMesh('__test_missing__')).toBeNull();
    globalThis.fetch = async () => { throw new Error('offline'); };
    expect(await loadWarpMesh('__test_offline__')).toBeNull();
  });
});
