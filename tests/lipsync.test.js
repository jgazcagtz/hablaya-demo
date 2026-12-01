// Unit tests for app/lib/lipsync.js — the formant-approximation mouth
// shape classifier and the envelope-follower engine.
//
// We don't have a real Web Audio AnalyserNode in Node, so the tests stub
// one with deterministic Uint8Array fillers. The engine only reads via
// `getByteTimeDomainData` (for RMS) and `getByteFrequencyData` (for F1/F2),
// so a minimal mock is enough.

import { describe, it, expect } from 'vitest';
import { createLipSyncEngine, classifyShape, shapeGeometry } from '../app/lib/lipsync.js';

function makeAnalyser({ td = 128, fdFiller = 0, peaks = [] } = {}) {
  const fftSize = 1024;
  const frequencyBinCount = fftSize / 2;
  const tdArr = new Uint8Array(fftSize).fill(td);
  const fdArr = new Uint8Array(frequencyBinCount).fill(fdFiller);
  for (const { idx, val } of peaks) {
    if (idx >= 0 && idx < fdArr.length) fdArr[idx] = val;
  }
  return {
    fftSize,
    frequencyBinCount,
    context: { sampleRate: 24000 },
    getByteTimeDomainData: (out) => out.set(tdArr),
    getByteFrequencyData:  (out) => out.set(fdArr),
  };
}

describe('classifyShape', () => {
  it('returns "closed" below the energy threshold', () => {
    expect(classifyShape(0.0, 0, 0)).toBe('closed');
    expect(classifyShape(0.05, 1000, 1500)).toBe('closed');
  });

  it('returns "wide" for high-F2/low-F1 (ee/iy)', () => {
    expect(classifyShape(0.4, 300, 2200)).toBe('wide');
  });

  it('returns "open" for high-F1/low-F2 (ah)', () => {
    expect(classifyShape(0.4, 700, 1100)).toBe('open');
  });

  it('returns "round" for low-F1/low-F2 (oh / oo)', () => {
    expect(classifyShape(0.4, 400, 1000)).toBe('round');
  });

  it('returns "half" for ambiguous mid-range vowels', () => {
    expect(classifyShape(0.4, 550, 1500)).toBe('half');
  });
});

describe('createLipSyncEngine', () => {
  it('returns shape "closed" for silent input', () => {
    const an = makeAnalyser({ td: 128, fdFiller: 0 });
    const eng = createLipSyncEngine(an);
    const r = eng.tick();
    expect(r.shape).toBe('closed');
    expect(r.energy).toBeCloseTo(0, 1);
  });

  it('returns non-closed shape with energy > threshold', () => {
    // td=200 → (200-128)/128 ≈ 0.56, RMS sqrt(0.56^2 * len/len) = 0.56
    // bounded to 1.0 after the ×4 gain — so envelope rises rapidly above
    // the closed threshold (0.06).
    const an = makeAnalyser({ td: 200, fdFiller: 0 });
    const eng = createLipSyncEngine(an);
    // First tick — envelope follower hasn't fully attacked yet.
    eng.tick();
    eng.tick();
    const r = eng.tick();
    expect(r.shape).not.toBe('closed');
    expect(r.energy).toBeGreaterThan(0.06);
  });

  it('shape responds to formant peaks (high-F2 → wide)', () => {
    // sampleRate 24000, fftSize 1024 → binHz = 23.4
    // F2 ~ 2200 Hz ≈ bin 94. Set a strong peak there + low F1 region.
    const an = makeAnalyser({
      td: 200,
      fdFiller: 5,
      peaks: [{ idx: 94, val: 240 }, { idx: 18, val: 60 }],
    });
    const eng = createLipSyncEngine(an);
    eng.tick(); eng.tick(); eng.tick();
    const r = eng.tick();
    // Should land in the high-F2 / low-F1 quadrant (wide).
    expect(['wide', 'half']).toContain(r.shape);
  });

  it('returns a no-op engine when analyser is missing', () => {
    const eng = createLipSyncEngine(null);
    const r = eng.tick();
    expect(r.shape).toBe('closed');
    expect(r.energy).toBe(0);
  });

  it('respects custom envelope coefficients', () => {
    const an = makeAnalyser({ td: 200 });
    const slow = createLipSyncEngine(an, { attack: 0.1 });
    const fast = createLipSyncEngine(an, { attack: 0.9 });
    const slowR = slow.tick();
    const fastR = fast.tick();
    expect(fastR.energy).toBeGreaterThan(slowR.energy);
  });

  it('tick emits a numeric open channel in 0..1', () => {
    const an = makeAnalyser({ td: 200 });
    const eng = createLipSyncEngine(an);
    eng.tick(); eng.tick();
    const r = eng.tick();
    expect(typeof r.open).toBe('number');
    expect(r.open).toBeGreaterThanOrEqual(0);
    expect(r.open).toBeLessThanOrEqual(1);
  });

  it('tickHybrid interpolates openness across the float cursor', () => {
    const an = makeAnalyser({ td: 200, fdFiller: 5, peaks: [{ idx: 30, val: 240 }] });
    const eng = createLipSyncEngine(an);
    eng.tick(); eng.tick(); // envelope up
    // 'a' (open, 0.9) → 'i' (wide, 0.55): midpoint should sit between.
    const mid = eng.tickHybrid({ text: 'ai', cursorChar: 0.5, language: 'es' });
    const atA = eng.tickHybrid({ text: 'ai', cursorChar: 0, language: 'es' });
    const atI = eng.tickHybrid({ text: 'ai', cursorChar: 1, language: 'es' });
    expect(mid.open).toBeGreaterThan(Math.min(atA.open, atI.open) - 0.01);
    expect(mid.open).toBeLessThan(Math.max(atA.open, atI.open) + 0.01);
  });

  it('tickHybrid returns open 0 at silence regardless of transcript', () => {
    const an = makeAnalyser({ td: 128, fdFiller: 0 });
    const eng = createLipSyncEngine(an);
    eng.tick();
    const r = eng.tickHybrid({ text: 'hola', cursorChar: 1, language: 'es' });
    expect(r.open).toBe(0);
  });

  it('the no-op engine reports open 0', () => {
    const eng = createLipSyncEngine(null);
    expect(eng.tick().open).toBe(0);
  });
});

describe('shapeGeometry', () => {
  it('produces narrower mouth for closed than open', () => {
    const closed = shapeGeometry('closed', 0, 14);
    const open = shapeGeometry('open', 0.5, 14);
    expect(open.ry).toBeGreaterThan(closed.ry);
    expect(open.alpha).toBeGreaterThan(closed.alpha);
  });

  it('width grows with energy in non-closed shapes', () => {
    const quiet = shapeGeometry('open', 0.0, 14);
    const loud  = shapeGeometry('open', 1.0, 14);
    expect(loud.ry).toBeGreaterThan(quiet.ry);
  });

  it('falls back to "half" for unknown shape names', () => {
    const fallback = shapeGeometry('not-a-shape', 0.3, 14);
    const half     = shapeGeometry('half',         0.3, 14);
    expect(fallback).toEqual(half);
  });
});
