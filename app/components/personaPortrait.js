// <persona-portrait> — single source of truth for the persona avatar
// across both Voz mode (cinema centerpiece) and Escribir mode (chat
// bubble chip).
//
// What it composes:
//   - <img>             : the persona's photoreal portrait (1x/2x srcset)
//   - <canvas> warp     : the photo's own pixels re-blitted through a
//                         landmark mesh while speaking/blinking/glancing
//                         (faceWarp.js) — the realism layer, used whenever
//                         the persona's anchor JSON is available
//   - <svg> overlay     : procedural mouth + eyelids, driven by lipsync.js
//                         (fallback renderer while the warp is unavailable)
//   - fallback host     : SVG persona avatar (tutorAvatar.js) when img 404s
//
// Idle micro-motion (always-on, <0.5 ms / frame):
//   - breathing  : subtle 1.5% scale at ~3 s cycle
//   - blinking   : 4–7 s cadence, 120 ms close
//   - head sway  : ±1° while in 'listening' state
//
// Active motion (on `setAnalyser(node)`):
//   - mouth     : 4-shape formant approximation via lipsync engine
//   - chin tug  : tiny vertical mouth-area shift on loud syllables
//
// Variants:
//   - 'full' (default)  : large stage portrait with overlay + breathing
//   - 'chip'            : small message-bubble avatar; static, no overlay
//
// API:
//   const el = document.createElement('persona-portrait');
//   el.setAttribute('persona-id', 'sophia');
//   el.setAttribute('variant', 'full' | 'chip');
//   el.setAttribute('size', '384');         // CSS px; or 'fluid'
//   el.setPersona(personaObject);           // accepts full PERSONAS entry
//   el.setState('idle' | 'listening' | 'thinking' | 'speaking' | 'connecting');
//   el.setAnalyser(audioAnalyserNode);      // bind audio for lip-sync
//   el.setActing({ emotion, gesture });     // LLM delivery cue (see below)
//   el.onTap(callback);                     // tap-to-interrupt (full only)
//
// Acting cues (voice mode): the tutor LLM may append a private `^^^act:`
// control line to spoken replies; the server strips it and emits an SSE
// `acting` event, which the view forwards here. Emotion becomes a held
// head attitude (tilt/shift/tint + eyelid squint); gesture plays a
// one-shot nod/tilt/shake/lean. Zero runtime AI cost beyond the cue tokens.

import { getPersona } from '../lib/personas.js';
import { getFaceAnchors } from '../lib/faceAnchors.js';
import { overlayViewBox } from '../lib/overlayGeometry.js';
import { createLipSyncEngine, shapeGeometry } from '../lib/lipsync.js';
import { createFaceWarp, loadWarpMesh, shapeToParams } from '../lib/faceWarp.js';
import { createTutorAvatar } from './tutorAvatar.js';
import { observeMotionPreference, prefersReducedMotion } from '../lib/motionPreference.js';

// Acting-cue enums. These mirror lib/tutor-output.js (server contract) —
// keep both in sync when the cue vocabulary changes. Exported so views
// driving the rig (voice2) re-use one copy instead of duplicate literals.
export const ACT_EMOTIONS = new Set(['warm', 'excited', 'curious', 'thoughtful', 'encouraging', 'apologetic', 'playful', 'proud']);
export const ACT_GESTURES = new Set(['nod', 'tilt', 'shake', 'lean']);
// Smile-family emotions half-close the eyes (warp channel + SVG squint).
const SQUINT_EMOTIONS = 'warm encouraging playful proud';
// Legacy setEmotion() names → nearest acting emotion.
const LEGACY_EMOTION_MAP = { celebrating: 'proud', encouraging: 'encouraging', puzzled: 'curious' };
const GESTURE_MS = { nod: 700, tilt: 950, shake: 650, lean: 800 };
const GESTURE_CLASSES = ['pp-gesture-nod', 'pp-gesture-tilt', 'pp-gesture-shake', 'pp-gesture-lean'];

const STYLE = `
  :host {
    display: inline-block;
    position: relative;
    width: 100%;
    height: 100%;
    overflow: hidden;
    border-radius: inherit;
    -webkit-tap-highlight-color: transparent;
  }
  :host([variant="chip"]) {
    border-radius: 50%;
  }
  .pp-stack {
    position: relative;
    width: 100%;
    height: 100%;
    /* Perspective enables the subtle rotate-x in the chest-rise breathing
       keyframe — without it, the rotate-x has no visible effect. */
    perspective: 1200px;
  }
  .pp-img {
    display: block;
    width: 100%;
    height: 100%;
    object-fit: cover;
    object-position: center 30%;
    transform-origin: 50% 65%;
    transition: opacity 220ms ease, filter 320ms ease, rotate 420ms ease, translate 420ms ease;
    will-change: transform;
    /* Acting-cue consumption. rotate/translate are individual properties, so
       they compose with the breathing transform animation instead of
       replacing it. Emotion presets set the vars on :host. */
    rotate: var(--pp-tilt, 0deg);
    translate: 0 var(--pp-shift, 0px);
    filter: saturate(var(--pp-sat, 1)) brightness(var(--pp-bright, 1));
  }
  /* Idle breathing — layered 1.5% scale + 0.6° rotate-x for a chest-rise
     feel rather than a flat zoom-in/out. Disabled at chip size (invisible
     at 36 px and wastes battery). 2026 polish: tutor feels alive.
     The overlay AND the warp canvas MUST mirror every img animation with
     identical timing — they carry the procedural mouth/eyes, so if only
     the photo moves, the features visibly slide off the face. */
  :host([variant="full"]) .pp-img,
  :host([variant="full"]) .pp-overlay,
  :host([variant="full"]) .pp-warp {
    animation: pp-breathe 3400ms ease-in-out infinite;
  }
  @keyframes pp-breathe {
    0%, 100% { transform: scale(1.000) translateY(0px) rotateX(0deg); }
    50%      { transform: scale(1.015) translateY(-1px) rotateX(-0.6deg); }
  }
  /* Listening state adds a tiny ±1° head sway on top of breathing. */
  :host([data-state="listening"][variant="full"]) .pp-img,
  :host([data-state="listening"][variant="full"]) .pp-overlay,
  :host([data-state="listening"][variant="full"]) .pp-warp {
    animation: pp-breathe 3400ms ease-in-out infinite,
               pp-sway    5800ms ease-in-out infinite;
  }
  @keyframes pp-sway {
    0%, 100% { rotate: 0deg; }
    50%      { rotate: 1deg; }
  }
  /* Layered idle drift on the stack — a second, much slower wander so the
     breathing never reads as a looped GIF. Sub-pixel amplitude. */
  :host([variant="full"]) .pp-stack { animation: pp-drift 9500ms ease-in-out infinite; }
  @keyframes pp-drift { 0%, 100% { transform: translate(0, 0) rotate(0deg); } 33% { transform: translate(.6px, -.8px) rotate(.18deg); } 66% { transform: translate(-.5px, .5px) rotate(-.15deg); } }
  /* Celebration — gentle nod + scale on session end / lesson complete. */
  :host([data-state="celebrating"][variant="full"]) .pp-img,
  :host([data-state="celebrating"][variant="full"]) .pp-overlay,
  :host([data-state="celebrating"][variant="full"]) .pp-warp {
    animation: pp-celebrate 1200ms cubic-bezier(0.34, 1.56, 0.64, 1) 1;
  }
  @keyframes pp-celebrate {
    0%   { transform: translateY(0)    rotate(0deg)   scale(1); }
    20%  { transform: translateY(-8px) rotate(-3deg)  scale(1.04); }
    45%  { transform: translateY(2px)  rotate(2deg)   scale(0.99); }
    70%  { transform: translateY(-4px) rotate(-1deg)  scale(1.02); }
    100% { transform: translateY(0)    rotate(0deg)   scale(1); }
  }
  :host([data-state="ended"]) .pp-img {
    filter: grayscale(0.6) brightness(0.7);
  }
  /* —— Acting cues (setActing) ————————————————————————
     Emotion = held head attitude: tilt/shift/tint vars + a partial
     eyelid squint for the smile-family emotions. The squint composes
     with real blinks (.is-blinking wins). */
  :host([data-emotion="warm"])        { --pp-tilt: -1.6deg; --pp-sat: 1.06; }
  :host([data-emotion="excited"])     { --pp-shift: -2px; --pp-sat: 1.12; --pp-bright: 1.04; }
  :host([data-emotion="curious"])     { --pp-tilt: 3deg; --pp-sat: 1.04; }
  :host([data-emotion="thoughtful"])  { --pp-tilt: -2.2deg; --pp-sat: 0.97; }
  :host([data-emotion="encouraging"]) { --pp-tilt: -1.2deg; --pp-sat: 1.05; }
  :host([data-emotion="apologetic"])  { --pp-tilt: 2.2deg; --pp-shift: 1px; --pp-sat: 0.96; --pp-bright: 0.985; }
  :host([data-emotion="playful"])     { --pp-tilt: 2.6deg; --pp-sat: 1.1; }
  :host([data-emotion="proud"])       { --pp-shift: -2px; --pp-sat: 1.06; }
  :host([data-emotion="warm"]) .pp-eyelid,
  :host([data-emotion="encouraging"]) .pp-eyelid,
  :host([data-emotion="playful"]) .pp-eyelid,
  :host([data-emotion="proud"]) .pp-eyelid {
    opacity: 0.3;
    transform: scaleY(0.55);
    transition: opacity 260ms ease, transform 260ms ease;
  }
  /* Gesture = one-shot head motion, run on :host itself so it composes with
     (instead of replacing) the stack's idle drift. Individual translate/
     rotate properties, so the breathing transform is untouched and the
     whole portrait — photo, warp, overlay — travels together. */
  :host(.pp-gesture-nod)   { animation: pp-g-nod 700ms ease-in-out 1; }
  :host(.pp-gesture-tilt)  { animation: pp-g-tilt 950ms ease-in-out 1; }
  :host(.pp-gesture-shake) { animation: pp-g-shake 650ms ease-in-out 1; }
  :host(.pp-gesture-lean)  { animation: pp-g-lean 800ms ease-in-out 1; }
  @keyframes pp-g-nod {
    0%, 100% { translate: 0 0; }
    30%      { translate: 0 5px; }
    55%      { translate: 0 1px; }
    75%      { translate: 0 3px; }
  }
  @keyframes pp-g-tilt {
    0%       { rotate: 0deg; }
    40%, 70% { rotate: 3.5deg; }
    100%     { rotate: 0deg; }
  }
  @keyframes pp-g-shake {
    0%, 100% { rotate: 0deg; }
    25%      { rotate: 1.6deg; }
    50%      { rotate: -1.6deg; }
    75%      { rotate: 1deg; }
  }
  @keyframes pp-g-lean {
    0%, 100% { translate: 0 0; scale: 1; }
    45%      { translate: 0 -2px; scale: 1.03; }
  }
  /* Gaze pupils — render on top of the eyelid layer so blinks still
     occlude them naturally. Filled with a deep iris-derived color so
     they read across light + dark portraits. Hidden at chip size. */
  .pp-pupil {
    fill: var(--pp-pupil, #1a0a14);
    opacity: 0;
    transform-origin: center;
    transform-box: fill-box;
    transition: opacity 240ms ease, cx 120ms ease-out, cy 120ms ease-out;
    pointer-events: none;
  }
  :host([variant="full"]) .pp-pupil { opacity: 0.7; }
  :host(.is-blinking) .pp-pupil { opacity: 0; }
  :host([data-state="ended"]) .pp-pupil { opacity: 0; }
  @media (prefers-reduced-motion: reduce) {
    :host([variant="full"]) .pp-img,
    :host([variant="full"]) .pp-overlay,
    :host([variant="full"]) .pp-warp,
    :host([variant="full"]) .pp-stack,
    :host([data-state="listening"][variant="full"]) .pp-img,
    :host([data-state="listening"][variant="full"]) .pp-overlay,
    :host([data-state="listening"][variant="full"]) .pp-warp,
    :host([data-state="celebrating"][variant="full"]) .pp-img,
    :host([data-state="celebrating"][variant="full"]) .pp-overlay,
    :host([data-state="celebrating"][variant="full"]) .pp-warp {
      animation: none;
    }
    /* Gestures are motion by definition — suppressed entirely. The held
       emotion attitude (static tilt/tint) stays; it does not move. */
    :host(.pp-gesture-nod),
    :host(.pp-gesture-tilt),
    :host(.pp-gesture-shake),
    :host(.pp-gesture-lean) {
      animation: none;
    }
    .pp-img {
      transition: opacity 220ms ease, filter 320ms ease;
    }
  }
  /* Overlay covers the same coordinate box as the image; the viewBox is
     rewritten at runtime to exactly the object-fit: cover visible window
     (see overlayGeometry.js) so anchors stay on the face at any host
     aspect. preserveAspectRatio="none" makes the mapping exact. */
  .pp-overlay {
    position: absolute;
    inset: 0;
    width: 100%;
    height: 100%;
    pointer-events: none;
    transform-origin: 50% 65%;
    /* Follow the held emotion tilt/shift with the photo — the features
       ride on the overlay, so a tilt applied only to the img would leave
       the mouth behind. Filter tints stay img-only. */
    rotate: var(--pp-tilt, 0deg);
    translate: 0 var(--pp-shift, 0px);
    transition: rotate 420ms ease, translate 420ms ease;
    /* Subtle drop shadow so the procedural mouth integrates with the
       photoreal portrait instead of looking pasted on. */
    filter: drop-shadow(0 1px 1px rgba(0,0,0,0.35));
  }
  /* Warp canvas: re-blits the photo's own pixels through the landmark mesh
     (faceWarp.js). At rest it is cleared and the img shows through; while
     active it carries the same attitude vars + tints as the img. */
  .pp-warp { position: absolute; inset: 0; width: 100%; height: 100%; pointer-events: none; transform-origin: 50% 65%; rotate: var(--pp-tilt, 0deg); translate: 0 var(--pp-shift, 0px); filter: saturate(var(--pp-sat, 1)) brightness(var(--pp-bright, 1)); transition: rotate 420ms ease, translate 420ms ease; }
  .pp-mouth {
    fill: #2a0c14;
    transition: rx 80ms linear, ry 80ms linear, opacity 120ms linear;
  }
  .pp-mouth-inner {
    fill: #b1395f;
    opacity: 0.55;
  }
  .pp-eyelid {
    fill: var(--pp-skin, #e2ad7c);
    opacity: 0;
    transform: scaleY(1);
    transform-origin: center;
    transform-box: fill-box;
  }
  :host(.is-blinking) .pp-eyelid {
    opacity: 1;
    transform: scaleY(1);
  }
  .pp-fallback-host {
    position: absolute;
    inset: 0;
    width: 100%;
    height: 100%;
    display: none;
  }
  .pp-fallback-host.is-active {
    display: block;
  }
  .pp-img.is-hidden { opacity: 0; }
`;

const TEMPLATE = `
  <style>${STYLE}</style>
  <div class="pp-stack" part="stack">
    <img class="pp-img" alt="" decoding="async" />
    <canvas class="pp-warp" aria-hidden="true" hidden></canvas>
    <svg class="pp-overlay" part="overlay" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true" hidden>
      <ellipse class="pp-mouth-inner" cx="50" cy="61" rx="6" ry="2" />
      <ellipse class="pp-mouth"        cx="50" cy="61" rx="6" ry="1.2" />
      <circle  class="pp-pupil pp-pupil-l" cx="42" cy="38.5" r="0.9" />
      <circle  class="pp-pupil pp-pupil-r" cx="58" cy="38.5" r="0.9" />
      <ellipse class="pp-eyelid pp-eyelid-l" cx="42" cy="38.5" rx="3.5" ry="1.4" />
      <ellipse class="pp-eyelid pp-eyelid-r" cx="58" cy="38.5" rx="3.5" ry="1.4" />
    </svg>
    <div class="pp-fallback-host" part="fallback"></div>
  </div>
`;

function escapeAttr(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  })[c]);
}

class PersonaPortrait extends HTMLElement {
  static get observedAttributes() {
    return ['persona-id', 'variant', 'size', 'data-state'];
  }

  constructor() {
    super();
    this.attachShadow({ mode: 'open' });
    this.shadowRoot.innerHTML = TEMPLATE;

    this._img = this.shadowRoot.querySelector('.pp-img');
    this._img.width = 384;
    this._img.height = 384;
    this._img.loading = 'eager';
    this._img.fetchPriority = 'high';
    this._overlay = this.shadowRoot.querySelector('.pp-overlay');
    this._warpCanvas = this.shadowRoot.querySelector('.pp-warp');
    this._mouth = this.shadowRoot.querySelector('.pp-mouth');
    this._mouthInner = this.shadowRoot.querySelector('.pp-mouth-inner');
    this._eyelidL = this.shadowRoot.querySelector('.pp-eyelid-l');
    this._eyelidR = this.shadowRoot.querySelector('.pp-eyelid-r');
    this._pupilL = this.shadowRoot.querySelector('.pp-pupil-l');
    this._pupilR = this.shadowRoot.querySelector('.pp-pupil-r');
    this._fallbackHost = this.shadowRoot.querySelector('.pp-fallback-host');
    // Gaze tracking — pupils follow pointer ±2 viewBox units. Throttled
    // to 30 Hz via RAF to keep CPU low. Bound only on variant="full"
    // and only when state is idle/listening (other states the eyes are
    // either occluded by mouth motion or look weird tracking the cursor).
    this._gazeRaf = 0;
    this._gazePending = null;
    this._lastPointerAt = 0;
    this._saccadeTimer = 0;
    this._warp = null;
    this._warpToken = 0;
    this._onPointerMoveGaze = (e) => {
      this._gazePending = e;
      if (this._gazeRaf) return;
      this._gazeRaf = requestAnimationFrame(() => {
        this._gazeRaf = 0;
        const ev = this._gazePending; this._gazePending = null;
        this._renderGaze(ev);
      });
    };

    this._persona = null;
    this._face = getFaceAnchors('sophia');
    this._state = 'idle';
    this._variant = 'full';
    this._engine = null;
    this._raf = 0;
    this._blinkTimer = 0;
    this._tapCb = null;
    this._svgFallback = null;
    this._imgErrored = false;
    // Optional callback returning { text, char, language } for the live
    // caption cursor. When bound, the lip-sync engine prefers tickHybrid
    // — formant analysis blended with grapheme-derived shape at the
    // cursor — for tighter phoneme alignment.
    this._cursorProvider = null;

    this._onImgError = () => this._activateFallback();
    this._img.addEventListener('error', this._onImgError);
    // Natural size becomes known after load — the viewBox crop math needs it.
    this._onImgLoad = () => this._applyOverlayViewBox();
    this._img.addEventListener('load', this._onImgLoad);

    this._onTap = (ev) => {
      if (typeof this._tapCb === 'function') {
        ev.preventDefault();
        this._tapCb(ev);
      }
    };
    this.addEventListener('click', this._onTap);
  }

  connectedCallback() {
    if (!this.hasAttribute('variant')) this.setAttribute('variant', 'full');
    this._variant = this.getAttribute('variant') || 'full';
    this._applySize();
    this._applyFaceGeometry();
    this._applyVariantOverlay();
    this._startBlink();
    this._startGazeTracking();
    this._startSaccades();
    // Track host resizes so the overlay viewBox keeps matching the
    // object-fit: cover crop (no-op on square hosts).
    if (typeof ResizeObserver === 'function' && this._variant !== 'chip') {
      this._resizeObserver = new ResizeObserver(() => this._applyOverlayViewBox());
      this._resizeObserver.observe(this);
    }
    this._stopMotionPreference?.();
    this._stopMotionPreference = this._variant === 'chip' ? null : observeMotionPreference(() => {
      if (this._state === 'idle' || this._state === 'listening') this._startGazeTracking();
      else this._stopGazeTracking(true);
    }, { media: ['(min-width: 768px) and (pointer: fine)'] });
  }

  disconnectedCallback() {
    this._stopMotionPreference?.();
    this._stopMotionPreference = null;
    this._resizeObserver?.disconnect();
    this._resizeObserver = null;
    this._gestureTimer?.();
    this._gestureTimer = null;
    for (const c of GESTURE_CLASSES) this.classList.remove(c);
    cancelAnimationFrame(this._raf);
    this._raf = 0;
    if (this._blinkTimer) { clearTimeout(this._blinkTimer); this._blinkTimer = 0; }
    this._stopGazeTracking();
    this._stopSaccades();
    this._warp?.dispose();
    this._warp = null;
    if (this._svgFallback?.destroy) this._svgFallback.destroy();
    this._svgFallback = null;
  }

  attributeChangedCallback(name, _oldVal, newVal) {
    if (name === 'persona-id' && newVal) {
      const p = getPersona(newVal);
      if (p) this.setPersona(p);
    } else if (name === 'variant') {
      this._variant = newVal || 'full';
      this._applyVariantOverlay();
    } else if (name === 'size') {
      this._applySize();
    } else if (name === 'data-state') {
      this._state = newVal || 'idle';
      this._applyState();
    }
  }

  _applySize() {
    const size = this.getAttribute('size');
    if (!size || size === 'fluid') {
      this.style.removeProperty('width');
      this.style.removeProperty('height');
      return;
    }
    const px = /^[0-9]+$/.test(size) ? `${size}px` : size;
    this.style.width = px;
    this.style.height = px;
  }

  /**
   * Position the procedural eye furniture from the measured face anchors.
   * The template's hardcoded eye coordinates are only a pre-calibration
   * fallback — with measured anchors the pupils sit ON the irises and the
   * blink eyelids match the real eye-opening size.
   */
  _applyFaceGeometry() {
    if (!this._face) return;
    const eyeL = { cx: this._face.leftEyeCx * 100, cy: this._face.leftEyeCy * 100 };
    const eyeR = { cx: this._face.rightEyeCx * 100, cy: this._face.rightEyeCy * 100 };
    const r = Math.max(0.45, this._face.eyeR * 100 * 0.55);      // gaze dot: inside the iris
    const lidRx = Math.max(1.6, this._face.eyeR * 100 * 2.6);    // covers the eye opening
    const lidRy = Math.max(0.8, this._face.eyeR * 100 * 1.2);
    this._eyeBase = { eyeL, eyeR };
    // Park the mouth at the measured position too — before this, the parked
    // ellipse sat at the template coordinates until the first lip-sync tick,
    // so frame zero of every session had the mouth off the lips.
    if (this._mouth) {
      this._mouth.setAttribute('cx', (this._face.mouthCx * 100).toFixed(2));
      this._mouth.setAttribute('cy', (this._face.mouthCy * 100).toFixed(2));
    }
    if (this._mouthInner) {
      this._mouthInner.setAttribute('cx', (this._face.mouthCx * 100).toFixed(2));
      this._mouthInner.setAttribute('cy', (this._face.mouthCy * 100 + 0.4).toFixed(2));
    }
    if (this._pupilL) {
      this._pupilL.setAttribute('cx', eyeL.cx.toFixed(2));
      this._pupilL.setAttribute('cy', eyeL.cy.toFixed(2));
      this._pupilL.setAttribute('r', r.toFixed(2));
    }
    if (this._pupilR) {
      this._pupilR.setAttribute('cx', eyeR.cx.toFixed(2));
      this._pupilR.setAttribute('cy', eyeR.cy.toFixed(2));
      this._pupilR.setAttribute('r', r.toFixed(2));
    }
    for (const [el, eye] of [[this._eyelidL, eyeL], [this._eyelidR, eyeR]]) {
      if (!el) continue;
      el.setAttribute('cx', eye.cx.toFixed(2));
      el.setAttribute('cy', eye.cy.toFixed(2));
      el.setAttribute('rx', lidRx.toFixed(2));
      el.setAttribute('ry', lidRy.toFixed(2));
    }
    // Gaze offsets were written against the previous base — re-center.
    this._renderGazeCentered();
  }

  /**
   * Rewrite the overlay viewBox so it exactly equals the object-fit: cover
   * visible window of the portrait image. Without this, any non-square host
   * crops the photo but not the overlay, and the mouth/eyes drift off the
   * face. Recomputed on host resize (ResizeObserver) and on image load
   * (natural aspect becomes known).
   */
  _applyOverlayViewBox() {
    if (!this._overlay) return;
    const rect = this.getBoundingClientRect();
    const aspect = (this._img?.naturalWidth && this._img?.naturalHeight)
      ? this._img.naturalWidth / this._img.naturalHeight
      : 1;
    const vb = overlayViewBox(rect.width, rect.height, {
      objectPosition: [0.5, 0.3],
      imageAspect: aspect,
    });
    this._overlay.setAttribute('viewBox', vb);
    // The warp canvas consumes the same cover-crop window so mesh pixels
    // land exactly where the SVG overlay's do.
    this._warp?.setWindow(vb, rect.width, rect.height, Math.min(2, (typeof devicePixelRatio === 'number' && devicePixelRatio) || 1));
  }

  /**
   * Attach the pixel-warp layer for a persona: fetch its landmark mesh
   * (static JSON, cached), build the renderer over the portrait img, and
   * swap feature ownership from the SVG overlay to the canvas. Any failure
   * — fetch, parse, canvas — silently keeps the SVG overlay renderer.
   */
  async _loadWarp(personaId) {
    if (this._variant === 'chip') return;
    const token = ++this._warpToken;
    const mesh = await loadWarpMesh(personaId);
    if (!mesh || token !== this._warpToken || this._imgErrored || this._variant === 'chip') return;
    this._warp?.dispose();
    this._warp = createFaceWarp({ canvas: this._warpCanvas, image: this._img, mesh });
    if (!this._warp) return;
    this._warpCanvas.hidden = false;
    this._applyVariantOverlay();
    this._applyOverlayViewBox();
  }

  _applyVariantOverlay() {
    // Chip never uses the procedural overlay — the portrait is too small
    // for the mouth motion to read, and we save a RAF loop. When the warp
    // canvas owns the features the SVG overlay stays hidden (it would
    // double-draw the mouth/eyes over warped pixels).
    if (this._variant === 'chip' && this._warp) {
      this._warp.dispose();
      this._warp = null;
      this._warpCanvas.hidden = true;
    }
    const overlayHidden = this._variant === 'chip' || this._imgErrored || !this._engine || !!this._warp;
    if (this._overlay) this._overlay.hidden = overlayHidden;
  }

  _applyState() {
    if (this._svgFallback?.setState) {
      const map = { listening: 'listening', thinking: 'thinking', speaking: 'speaking', celebrating: 'celebrating' };
      this._svgFallback.setState(map[this._state] || 'idle');
    }
  }

  setPersona(p) {
    if (!p) return;
    if (this._persona && this._persona.id === p.id) return;
    this._persona = p;
    // A tutor switch must not inherit the previous tutor's mood.
    this.removeAttribute('data-emotion');
    this._warp?.setSquint(0);
    this._face = getFaceAnchors(p.id);
    this._applyFaceGeometry();
    this._loadWarp(p.id).catch(() => {});
    if (p.color) this.style.setProperty('--persona-accent', p.color);
    if (p.palette?.aura) this.style.setProperty('--pp-aura', p.palette.aura);

    // Pick the right size variant for chips vs full. Chips load the 256
    // file (~30 KB) instead of the 1024 (~250 KB) — meaningful at 36 px.
    const isChip = this._variant === 'chip';
    const chipSrc = p.portraitChip || p.portrait;
    const fullSrc = p.portrait;
    const fullSrcSet = p.portrait2x ? `${p.portrait} 1x, ${p.portrait2x} 2x` : '';
    this._img.loading = isChip ? 'lazy' : 'eager';
    this._img.fetchPriority = isChip ? 'auto' : 'high';

    if (this._svgFallback) {
      // Already in fallback — just re-skin the SVG.
      this._svgFallback.setPersona(p);
      this._img.alt = `${p.name || ''} — ${p.scene || ''}`.trim();
      return;
    }

    // Reset error state so a persona swap with valid art recovers from a
    // previous 404. The img.error handler reactivates fallback if needed.
    this._imgErrored = false;
    this._fallbackHost.classList.remove('is-active');
    this._img.classList.remove('is-hidden');

    if (isChip) {
      this._img.removeAttribute('srcset');
      this._img.src = chipSrc || '';
    } else {
      if (fullSrcSet) this._img.srcset = fullSrcSet;
      else this._img.removeAttribute('srcset');
      this._img.src = fullSrc || '';
    }
    this._img.alt = `${p.name || ''} — ${p.scene || ''}`.trim();

    // If src is empty (not configured), go straight to the SVG fallback.
    if (!this._img.getAttribute('src')) this._activateFallback();
  }

  setState(name) {
    const valid = ['idle', 'listening', 'thinking', 'speaking', 'connecting', 'ended', 'celebrating'];
    const next = valid.includes(name) ? name : 'idle';
    this._state = next;
    this.setAttribute('data-state', next);
    // The learner's turn resets the held attitude: an emotion belongs to
    // the reply it was cued with, not the rest of the session.
    if (next === 'listening' && this.hasAttribute('data-emotion')) {
      this.removeAttribute('data-emotion');
      this._warp?.setSquint(0);
    }
    this._applyState();
    // Re-evaluate gaze tracking — only meaningful in idle/listening; in
    // other states the eyes look weird tracking the cursor.
    if (next === 'idle' || next === 'listening') this._startGazeTracking();
    else this._stopGazeTracking(/* keepCenter */ true);
  }

  /**
   * Set an emotion overlay — the held head attitude (tilt/shift/tint and a
   * partial eyelid squint for the smile family). CSS consumes data-emotion.
   * Legacy names map onto the acting vocabulary; pass null/empty to clear.
   */
  setEmotion(kind) {
    const legacy = LEGACY_EMOTION_MAP[kind];
    const emotion = ACT_EMOTIONS.has(kind) ? kind : legacy;
    if (!emotion) {
      this.removeAttribute('data-emotion');
      return;
    }
    this.setAttribute('data-emotion', emotion);
  }

  /**
   * Apply a delivery cue from the tutor LLM: `{ emotion, gesture }`.
   * The emotion becomes the held attitude (data-emotion); the gesture plays
   * a one-shot head motion. Invalid or unknown values are ignored — the
   * server already sanitizes, the client re-validates (never trust the wire).
   * Pass `{ emotion: null }` to return to neutral. No-ops at chip size and
   * under prefers-reduced-motion for the gesture half.
   */
  setActing(cue) {
    if (!cue || typeof cue !== 'object') return;
    const emotion = ACT_EMOTIONS.has(cue.emotion) ? cue.emotion : null;
    if (emotion) this.setAttribute('data-emotion', emotion);
    else if (cue.clearEmotion) this.removeAttribute('data-emotion');
    // Smile-family emotions half-close the eyes in the warp channel too
    // (the SVG squint below only covers the fallback renderer).
    this._warp?.setSquint(emotion && SQUINT_EMOTIONS.includes(emotion) ? 1 : 0);
    const gesture = ACT_GESTURES.has(cue.gesture) ? cue.gesture : null;
    if (!gesture || this._variant === 'chip' || this._state === 'ended') return;
    if (prefersReducedMotion()) return;
    this._playGesture(gesture);
  }

  _playGesture(name) {
    const cls = `pp-gesture-${name}`;
    for (const c of GESTURE_CLASSES) this.classList.remove(c);
    this._gestureTimer?.();
    this._gestureTimer = null;
    if (this._gestureToken) {
      this._gestureToken = 0;
      void this.offsetWidth; // reflow so a repeat cue restarts the animation
    }
    this._gestureToken = 1;
    this.classList.add(cls);
    const token = this._gestureToken;
    const done = () => {
      if (this._gestureToken !== token) return;
      this._gestureToken = 0;
      this.classList.remove(cls);
    };
    const timer = setTimeout(done, GESTURE_MS[name] + 120);
    this._gestureTimer = () => { clearTimeout(timer); done(); };
  }

  setAnalyser(analyser) {
    if (this._variant === 'chip') return; // No overlay on chips.
    if (!analyser) {
      this._stopReactive();
      return;
    }
    this._engine = createLipSyncEngine(analyser);
    if (this._svgFallback?.setAnalyser) this._svgFallback.setAnalyser(analyser);
    this._applyVariantOverlay();
    this._startReactive();
  }

  /**
   * Bind a callback returning the live caption cursor `{ text, char,
   * language }`. While bound, the lip-sync RAF tick uses tickHybrid so
   * the mouth follows the grapheme being spoken — the formant path
   * still arbitrates silence vs voiced. Pass null to detach.
   */
  setTranscriptCursorProvider(fn) {
    this._cursorProvider = typeof fn === 'function' ? fn : null;
  }

  onTap(cb) {
    this._tapCb = typeof cb === 'function' ? cb : null;
    this.style.cursor = this._tapCb ? 'pointer' : '';
  }

  _startReactive() {
    cancelAnimationFrame(this._raf);
    if (!this._engine) return;
    const tick = () => {
      let out = null;
      // Prefer transcript-cued hybrid when a cursor provider is bound.
      if (this._cursorProvider && typeof this._engine.tickHybrid === 'function') {
        try {
          const cursor = this._cursorProvider() || null;
          if (cursor && typeof cursor.text === 'string' && cursor.text.length) {
            out = this._engine.tickHybrid({
              text: cursor.text,
              cursorChar: cursor.char ?? 0,
              language: cursor.language || 'es',
            });
          }
        } catch {
          // Provider throwing should never break the lip-sync RAF —
          // silently fall back to pure formant on this frame.
        }
      }
      if (!out) out = this._engine.tick();
      // Numeric openness (float-cursor interpolation) feeds the warp
      // channel; the discrete token still drives the SVG fallback.
      this._lastOpenness = typeof out.open === 'number' ? out.open : null;
      this._renderShape(out.shape, out.energy);
      this._raf = requestAnimationFrame(tick);
    };
    tick();
  }

  _stopReactive() {
    cancelAnimationFrame(this._raf);
    this._raf = 0;
    this._engine = null;
    this._lastOpenness = null;
    // Park the mouth at closed, low alpha — looks natural at idle. The
    // warp settles to rest and clears itself; the SVG parks the same way.
    this._renderShape('closed', 0);
    this._applyVariantOverlay();
  }

  _renderShape(shape, energy) {
    // Warp first — it carries the realism when available; the SVG writes
    // below stay for the fallback renderer (hidden while the warp is up).
    if (this._warp) {
      const params = shapeToParams(shape, energy);
      params.open = this._lastOpenness; // undefined → setTargets keeps shapeToParams' value
      this._warp.setTargets(params);
    }
    if (!this._mouth || !this._face) return;
    const cx = this._face.mouthCx * 100;
    const cy = this._face.mouthCy * 100;
    const widthVB = this._face.mouthW * 100;
    const g = shapeGeometry(shape, energy, widthVB);
    this._mouth.setAttribute('cx', cx.toFixed(2));
    this._mouth.setAttribute('cy', cy.toFixed(2));
    this._mouth.setAttribute('rx', g.rx.toFixed(2));
    this._mouth.setAttribute('ry', g.ry.toFixed(2));
    this._mouth.setAttribute('opacity', g.alpha.toFixed(2));
    if (this._mouthInner) {
      this._mouthInner.setAttribute('cx', cx.toFixed(2));
      this._mouthInner.setAttribute('cy', (cy + 0.4).toFixed(2));
      this._mouthInner.setAttribute('rx', (g.rx * 0.85).toFixed(2));
      this._mouthInner.setAttribute('ry', (Math.max(0.6, g.ry * 0.7)).toFixed(2));
      this._mouthInner.setAttribute('opacity', (g.alpha * 0.55).toFixed(2));
    }
  }

  _startBlink() {
    if (this._variant === 'chip') return; // Invisible at 36 px.
    if (this._blinkTimer) clearTimeout(this._blinkTimer);
    const schedule = () => {
      // Adaptive cadence — concentration/focus signals via blink rate.
      // thinking : 2.0 – 4.0 s (tighter, "I'm working on it")
      // speaking : 6.0 – 10.0 s (eyes on output, fewer breaks)
      // listening: 10.0 – 16.0 s (wide-eyed attentiveness, but a long
      //            learner turn still gets an occasional human blink)
      // default  : 4.0 – 7.5 s (relaxed baseline)
      let lo = 4000, hi = 7500;
      if (this._state === 'thinking') { lo = 2000; hi = 4000; }
      else if (this._state === 'speaking') { lo = 6000; hi = 10000; }
      else if (this._state === 'listening') { lo = 10000; hi = 16000; }
      const next = lo + Math.random() * (hi - lo);
      this._blinkTimer = setTimeout(() => {
        const long = Math.random() < 0.1;      // slow drowsy blink
        this._blink(long);
        // ~8% of blinks come as a quick double — a very human tell.
        if (!long && Math.random() < 0.08) {
          setTimeout(() => this._blink(false), 240);
        }
        schedule();
      }, next);
    };
    schedule();
  }

  _blink(long = false) {
    if (!this._eyelidL || !this._eyelidR) return;
    this.classList.add('is-blinking');
    this._warp?.blink();
    setTimeout(() => this.classList.remove('is-blinking'), long ? 200 : 130);
  }

  _startGazeTracking() {
    this._stopGazeTracking(true);
    // Gate: only on the full-stage portrait, only on pointer-fine wide
    // viewports, and only when the user hasn't requested reduced motion.
    if (this._variant !== 'chip' &&
        typeof window !== 'undefined' &&
        window.matchMedia &&
        window.matchMedia('(min-width: 768px) and (pointer: fine)').matches &&
        !prefersReducedMotion()) {
      // Re-bind safely (idempotent).
      window.removeEventListener('pointermove', this._onPointerMoveGaze);
      window.addEventListener('pointermove', this._onPointerMoveGaze, { passive: true });
    }
  }

  _stopGazeTracking(keepCenter = false) {
    window.removeEventListener('pointermove', this._onPointerMoveGaze);
    if (this._gazeRaf) { cancelAnimationFrame(this._gazeRaf); this._gazeRaf = 0; }
    this._gazePending = null;
    if (keepCenter) this._renderGazeCentered();
  }

  _renderGazeCentered() {
    this._applyGaze(0, 0);
  }

  _renderGaze(ev) {
    if (!this._eyeBase || !ev) return;
    const rect = this.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    // Pointer → -1..+1 normalized vector relative to the portrait center.
    const cx = rect.left + rect.width / 2;
    const cy = rect.top + rect.height / 2;
    const nx = Math.max(-1, Math.min(1, (ev.clientX - cx) / (rect.width / 2)));
    const ny = Math.max(-1, Math.min(1, (ev.clientY - cy) / (rect.height / 2)));
    this._lastPointerAt = performance.now();
    this._applyGaze(nx, ny);
  }

  // Single gaze writer for pointer-follow AND the saccade scheduler: the
  // pupils take the viewBox offset (their 120 ms CSS transition tweens it —
  // which is exactly what a saccade should look like), the warp canvas
  // takes the normalized vector for real-pixel eye movement.
  _applyGaze(nx, ny) {
    if (!this._eyeBase) return;
    const dx = nx * 1.8;
    const dy = ny * 1.4;
    const { eyeL, eyeR } = this._eyeBase;
    this._pupilL.setAttribute('cx', (eyeL.cx + dx).toFixed(2));
    this._pupilL.setAttribute('cy', (eyeL.cy + dy).toFixed(2));
    this._pupilR.setAttribute('cx', (eyeR.cx + dx).toFixed(2));
    this._pupilR.setAttribute('cy', (eyeR.cy + dy).toFixed(2));
    this._warp?.setTargets({ gazeX: nx, gazeY: ny });
  }

  // Micro-saccades: real eyes never hold still between fixations. Every
  // 1.6–4 s the tutor glances somewhere new; a recent pointer wins.
  // Thinking looks away + up (the classic "searching" tell), speaking
  // stays near camera, idle wanders gently. Skipped under reduced motion.
  _startSaccades() {
    this._stopSaccades();
    if (this._variant === 'chip') return;
    const clamp = (v) => Math.max(-1, Math.min(1, v));
    const tick = () => {
      if (performance.now() - this._lastPointerAt > 2500 && !prefersReducedMotion()) {
        let gx, gy;
        if (this._state === 'thinking') {
          gx = (Math.random() < 0.5 ? -1 : 1) * (0.35 + Math.random() * 0.3);
          gy = -(0.25 + Math.random() * 0.35);
        } else if (this._state === 'speaking') {
          gx = (Math.random() - 0.5) * 0.3;
          gy = (Math.random() - 0.5) * 0.2;
        } else {
          gx = (Math.random() - 0.5) * 0.55;
          gy = (Math.random() - 0.35) * 0.45;
        }
        this._applyGaze(Math.max(-1, Math.min(1, gx)), Math.max(-1, Math.min(1, gy)));
      }
      this._saccadeTimer = setTimeout(tick, 1600 + Math.random() * 2400);
    };
    this._saccadeTimer = setTimeout(tick, 1200 + Math.random() * 1500);
  }

  _stopSaccades() {
    if (this._saccadeTimer) { clearTimeout(this._saccadeTimer); this._saccadeTimer = 0; }
  }

  _activateFallback() {
    if (this._svgFallback || !this._persona) return;
    this._imgErrored = true;
    // No photo → nothing to warp.
    this._warp?.dispose();
    this._warp = null;
    this._warpCanvas.hidden = true;
    this._applyVariantOverlay();
    this._img.classList.add('is-hidden');
    this._fallbackHost.classList.add('is-active');
    this._fallbackHost.innerHTML = '';
    this._svgFallback = createTutorAvatar({ persona: this._persona });
    this._fallbackHost.appendChild(this._svgFallback.el);
    this._applyVariantOverlay();
    this._applyState();
    if (this._engine && this._svgFallback.setAnalyser) {
      // Fallback owns its own RMS loop; no need to also tick the overlay.
      this._stopReactive();
    }
  }
}

if (typeof customElements !== 'undefined' && !customElements.get('persona-portrait')) {
  customElements.define('persona-portrait', PersonaPortrait);
}

export { PersonaPortrait };

/**
 * Small helper to create + mount a portrait imperatively. Avoids callers
 * having to import the class — they just import this and a persona object.
 */
export function createPersonaPortrait({ persona, variant = 'full', size = 'fluid' } = {}) {
  const el = document.createElement('persona-portrait');
  el.setAttribute('variant', variant);
  if (size != null) el.setAttribute('size', String(size));
  if (persona?.id) el.setAttribute('persona-id', persona.id);
  if (persona) el.setPersona(persona);
  return el;
}
