import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join, dirname } from 'node:path';

import { DEFAULT_FACE, FACE_BY_PERSONA, getFaceAnchors } from '../app/lib/faceAnchors.js';
import { overlayViewBox } from '../app/lib/overlayGeometry.js';
import { PERSONAS } from '../app/lib/personas.js';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');

describe('face anchors', () => {
  it('has measured anchors for every shipped persona', () => {
    for (const persona of PERSONAS) {
      expect(FACE_BY_PERSONA[persona.id], `${persona.id} anchors`).toBeTruthy();
      expect(getFaceAnchors(persona.id)).toBe(FACE_BY_PERSONA[persona.id]);
    }
  });

  it('every anchor set satisfies human-face geometry', () => {
    const all = [...Object.values(FACE_BY_PERSONA), DEFAULT_FACE];
    for (const face of all) {
      const eyesAboveMouth = face.leftEyeCy < face.mouthCy && face.rightEyeCy < face.mouthCy;
      const eyesRoughlyLevel = Math.abs(face.leftEyeCy - face.rightEyeCy) < 0.06;
      const mouthBelowBothEyes = face.mouthCy > Math.max(face.leftEyeCy, face.rightEyeCy);
      const mouthHorizontallyBetweenEyes = face.mouthCx > Math.min(face.leftEyeCx, face.rightEyeCx) - 0.02
        && face.mouthCx < Math.max(face.leftEyeCx, face.rightEyeCx) + 0.02;
      const eyeRPlausible = face.eyeR > 0.004 && face.eyeR < 0.05;
      const mouthWPlausible = face.mouthW > 0.03 && face.mouthW < 0.2;
      const inFrame = [face.mouthCx, face.mouthCy, face.leftEyeCx, face.leftEyeCy, face.rightEyeCx, face.rightEyeCy]
        .every((v) => v > 0 && v < 1);
      expect({ eyesAboveMouth, eyesRoughlyLevel, mouthBelowBothEyes, mouthHorizontallyBetweenEyes, eyeRPlausible, mouthWPlausible, inFrame })
        .toEqual({ eyesAboveMouth: true, eyesRoughlyLevel: true, mouthBelowBothEyes: true, mouthHorizontallyBetweenEyes: true, eyeRPlausible: true, mouthWPlausible: true, inFrame: true });
    }
  });
});

describe('warp meshes vs measured anchors', () => {
  // The warp meshes (characters/anchors/*.json) are synthesized from the
  // measured anchors — the critical features must agree with the values the
  // SVG overlay uses, or the two renderers draw on different faces.
  it('mesh mouth/eye anchors match faceAnchors.js', () => {
    for (const { id: persona } of PERSONAS) {
      const mesh = JSON.parse(readFileSync(join(ROOT, 'characters', 'anchors', `${persona}.json`), 'utf8'));
      const a = FACE_BY_PERSONA[persona];
      expect(Math.abs(mesh.mouth.cx - a.mouthCx), `${persona} mouth cx`).toBeLessThan(0.002);
      expect(Math.abs(mesh.mouth.cy - a.mouthCy), `${persona} mouth cy`).toBeLessThan(0.002);
      expect(Math.abs(mesh.mouth.w - a.mouthW), `${persona} mouth w`).toBeLessThan(0.002);
      expect(Math.abs(mesh.eyes.L.cx - a.leftEyeCx), `${persona} eyeL cx`).toBeLessThan(0.002);
      expect(Math.abs(mesh.eyes.L.cy - a.leftEyeCy), `${persona} eyeL cy`).toBeLessThan(0.002);
      expect(Math.abs(mesh.eyes.R.cx - a.rightEyeCx), `${persona} eyeR cx`).toBeLessThan(0.002);
      expect(Math.abs(mesh.eyes.R.cy - a.rightEyeCy), `${persona} eyeR cy`).toBeLessThan(0.002);
    }
  });

  it('mesh eye anchors sit on the measured eyes with measured iris size', () => {
    for (const { id: persona } of PERSONAS) {
      const mesh = JSON.parse(readFileSync(join(ROOT, 'characters', 'anchors', `${persona}.json`), 'utf8'));
      const a = FACE_BY_PERSONA[persona];
      // eyeR mirrors the measured iris-radius proxy exactly (drives the
      // blink close distance).
      expect(Math.abs(mesh.eyes.L.r - a.eyeR)).toBeLessThan(0.002);
      expect(Math.abs(mesh.eyes.R.r - a.eyeR)).toBeLessThan(0.002);
    }
  });
});

describe('overlayViewBox (object-fit: cover tracking)', () => {
  it('is the full frame on square hosts', () => {
    expect(overlayViewBox(500, 500)).toBe('0 0 100 100');
  });

  it('crops horizontally on tall hosts, centered per object-position 50%', () => {
    // 400x800: visible width = 400/800 = 50% → x offset = (1-0.5)*0.5 = 25.
    expect(overlayViewBox(400, 800)).toBe('25 0 50 100');
  });

  it('crops vertically on wide hosts with the 30% object-position bias', () => {
    // 800x400: visible height = 400/800 = 50% → y offset = (1-0.5)*0.3 = 15.
    expect(overlayViewBox(800, 400)).toBe('0 15 100 50');
  });

  it('stays sane for degenerate inputs', () => {
    expect(overlayViewBox(0, 0)).toBe('0 0 100 100');
    expect(overlayViewBox(-10, 100)).toBe('0 0 100 100');
  });

  it('always returns a positive window for common aspect bands', () => {
    for (const [w, h] of [[390, 844], [768, 1024], [1366, 768], [1440, 900], [1024, 1366]]) {
      const [, , vw, vh] = overlayViewBox(w, h).split(' ').map(Number);
      expect(vw).toBeGreaterThan(0);
      expect(vw).toBeLessThanOrEqual(100);
      expect(vh).toBeGreaterThan(0);
      expect(vh).toBeLessThanOrEqual(100);
    }
  });
});
