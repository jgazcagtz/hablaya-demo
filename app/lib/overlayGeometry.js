// Pure geometry helper for <persona-portrait>: computes the SVG viewBox that
// makes the overlay track exactly what object-fit: cover shows.
//
// Why this exists: the portrait `<img>` uses object-fit: cover with
// object-position 50% 30%, which CROPS the source on non-square containers.
// A static full-frame viewBox (`0 0 100 100` + meet) maps overlay coordinates
// to the whole source frame instead — so on any non-square host the mouth and
// eyes drift off the face. Feeding the overlay the *visible* window as its
// viewBox (with preserveAspectRatio="none") reproduces the cover crop in
// SVG space, keeping anchor fractions aligned at every aspect ratio.
//
// All inputs are unitless; widths/heights share one unit and the returned
// viewBox is in 0–100 frame coordinates (matching the overlay's viewBox).

/**
 * @param {number} width   container width
 * @param {number} height  container height
 * @param {object} [opts]
 * @param {[number, number]} [opts.objectPosition]  object-position as 0..1
 *   fractions (0.5, 0.3 == `50% 30%`), matching the portrait img CSS.
 * @param {number} [opts.imageAspect]  naturalWidth/naturalHeight of the
 *   source image; defaults to 1 (the portraits are square).
 * @returns {string} viewBox attribute value ("x y w h")
 */
export function overlayViewBox(width, height, { objectPosition = [0.5, 0.3], imageAspect = 1 } = {}) {
  const w = Number(width);
  const h = Number(height);
  if (!Number.isFinite(w) || !Number.isFinite(h) || w <= 0 || h <= 0) return '0 0 100 100';
  const aspect = imageAspect > 0 ? imageAspect : 1;
  const containerAspect = w / h;

  if (containerAspect > aspect) {
    // Wide host: cover crops top/bottom (full width stays visible).
    // object-position Y (0 = top of the source) picks how the leftover
    // vertical space is distributed.
    const visibleFraction = aspect / containerAspect; // visible height, frame units
    const [, posY] = objectPosition;
    const yOffset = (1 - visibleFraction) * clamp01(posY);
    return `0 ${round2(yOffset * 100)} 100 ${round2(visibleFraction * 100)}`;
  }
  if (containerAspect < aspect) {
    // Tall host: cover crops left/right. object-position X distributes the
    // leftover horizontal space.
    const visibleFraction = containerAspect / aspect; // visible width, frame units
    const [posX] = objectPosition;
    const xOffset = (1 - visibleFraction) * clamp01(posX);
    return `${round2(xOffset * 100)} 0 ${round2(visibleFraction * 100)} 100`;
  }
  return '0 0 100 100';
}

function clamp01(v) {
  const n = Number(v);
  if (!Number.isFinite(n)) return 0.5;
  return Math.min(1, Math.max(0, n));
}

function round2(v) {
  return Math.round(v * 100) / 100;
}
