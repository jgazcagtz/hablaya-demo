// Cinematic stage for the live voice mode (#voice2).
//
// Composes:
//   - <div class="cinema-rim">        edge-glow rim layer (color shifts by state)
//   - <div class="cinema-aura">       audio-reactive halo ring (scales with output amplitude)
//   - <persona-portrait variant="full"> photoreal portrait + procedural mouth/eyes overlay
//   - <div class="cinema-portrait-overlay"> mic-muted icon, thinking dots, etc.
//   - <div class="cinema-waveform">   thin 24-bar baseline
//
// State machine: 'idle' | 'connecting' | 'listening' | 'thinking' | 'speaking' | 'ended'
// All visual changes are driven by data attributes + CSS variables; the
// persona-portrait component owns its own portrait + overlay + fallback chain
// (and its lipsync engine), so cinemaStage only orchestrates the surrounding
// state, the aura/waveform layers, and tap-to-interrupt.

import { applyBackdrop } from '../lib/sceneBackdrops.js';
import './personaPortrait.js'; // registers <persona-portrait>
import { observeMotionPreference } from '../lib/motionPreference.js';

export function createCinemaStage(host, { compact = false } = {}) {
  if (!host) return null;
  if (compact) return createCompactStage(host);

  host.innerHTML = `
    <div class="cinema-rim" aria-hidden="true"></div>
    <div class="cinema-aura" aria-hidden="true"></div>
    <div class="cinema-listening-ring" data-slot="listening-ring" aria-hidden="true"></div>
    <div class="cinema-spotlight" aria-hidden="true"></div>
    <div class="cinema-portrait-wrap">
      <persona-portrait class="cinema-portrait" variant="full" data-slot="portrait" size="fluid"></persona-portrait>
      <div class="cinema-portrait-overlay" data-slot="overlay">
        <div class="cinema-overlay-mic" data-slot="mic-overlay" hidden>
          <i class="fa-solid fa-microphone-slash"></i>
        </div>
        <div class="cinema-overlay-think" data-slot="think-overlay" hidden>
          <span></span><span></span><span></span>
        </div>
      </div>
    </div>
    <div class="cinema-waveform" data-slot="waveform" aria-hidden="true">
      ${Array.from({ length: 24 }).map(() => '<span class="cinema-bar"></span>').join('')}
    </div>
  `;

  const root         = host;
  const portraitEl   = host.querySelector('[data-slot="portrait"]');
  const portraitWrap = host.querySelector('.cinema-portrait-wrap');
  const micOverlay   = host.querySelector('[data-slot="mic-overlay"]');
  const thinkOverlay = host.querySelector('[data-slot="think-overlay"]');
  const waveformEl   = host.querySelector('[data-slot="waveform"]');
  const auraEl       = host.querySelector('.cinema-aura');
  const ringEl       = host.querySelector('[data-slot="listening-ring"]');
  const spotlightEl  = host.querySelector('.cinema-spotlight');
  const bars         = Array.from(waveformEl.querySelectorAll('.cinema-bar'));

  let state          = 'idle';
  let persona        = null;
  let analyser       = null;
  let inputAnalyser  = null;
  let raf            = 0;
  let inputRaf       = 0;
  let muted          = false;
  let interruptCb    = null;
  // Parallax + spotlight pointer tracking. Throttled via RAF to ~30 Hz.
  // Both effects are CSS-driven (CSS variables); JS only writes the
  // numeric values. Gated to pointer-fine + min-width 768 + no
  // reduced-motion so touch and small viewports skip it.
  let pointerRaf     = 0;
  let pendingPointer = null;
  let canParallax = false;

  function clearAura() {
    if (auraEl) auraEl.style.setProperty('--aura-scale', '1');
  }
  function clearBars() {
    for (const b of bars) b.style.setProperty('--bar-h', '4px');
  }

  // The aura/waveform reactive loop runs in cinemaStage (not in the
  // portrait component) because those layers wrap the portrait, not the
  // face — they're stage furniture, not part of the avatar. The portrait
  // owns its own RAF loop for lip-sync.
  function startReactive() {
    cancelAnimationFrame(raf);
    if (!analyser) return;
    const fft = analyser.fftSize || 1024;
    const buf = new Uint8Array(fft);
    const freqBuf = new Uint8Array(analyser.frequencyBinCount || (fft / 2));

    const tick = () => {
      analyser.getByteTimeDomainData(buf);
      let sum = 0;
      for (let i = 0; i < buf.length; i++) {
        const v = (buf[i] - 128) / 128;
        sum += v * v;
      }
      const rms = Math.min(1, Math.sqrt(sum / buf.length) * 4);
      auraEl.style.setProperty('--aura-scale', (1 + rms * 0.18).toFixed(3));
      auraEl.style.setProperty('--aura-alpha', (0.4 + rms * 0.55).toFixed(3));

      analyser.getByteFrequencyData(freqBuf);
      const bin = Math.max(1, Math.floor(freqBuf.length / bars.length));
      for (let i = 0; i < bars.length; i++) {
        let s = 0, n = 0;
        for (let j = 0; j < bin; j++) {
          const idx = i * bin + j;
          if (idx < freqBuf.length) { s += freqBuf[idx]; n++; }
        }
        const norm = n > 0 ? (s / n) / 255 : 0;
        const h = 4 + Math.pow(norm, 0.6) * 36;
        bars[i].style.setProperty('--bar-h', `${h.toFixed(1)}px`);
      }
      raf = requestAnimationFrame(tick);
    };
    tick();
  }

  function stopReactive() {
    cancelAnimationFrame(raf);
    raf = 0;
    clearAura();
    clearBars();
  }

  // Input-mic reactive ring around the portrait. Distinct from the aura
  // (which is driven by the *remote* tutor audio): this ring thickens with
  // the user's mic RMS so the listener feels the AI is really hearing them.
  // Only animates while the AI isn't speaking — would otherwise compete
  // with the speaking aura for attention.
  function startInputReactive() {
    cancelAnimationFrame(inputRaf);
    if (!inputAnalyser || !ringEl) return;
    const fft = inputAnalyser.fftSize || 1024;
    const buf = new Uint8Array(fft);
    let frame = 0;
    const tick = () => {
      // The ring redraws identical CSS ~60x/s while the mic is quiet.
      // Decimate to every 8th frame — visually identical for a slow-breathing
      // ring, and ~87% of the listening-state render work is paused.
      if (frame++ % 8 !== 0) {
        inputRaf = requestAnimationFrame(tick);
        return;
      }
      inputAnalyser.getByteTimeDomainData(buf);
      let sum = 0;
      for (let i = 0; i < buf.length; i++) {
        const v = (buf[i] - 128) / 128;
        sum += v * v;
      }
      const rms = Math.min(1, Math.sqrt(sum / buf.length) * 4);
      // Map RMS to ring opacity (0.15..0.95) and thickness (3..10 px).
      ringEl.style.setProperty('--ring-alpha', (0.15 + rms * 0.8).toFixed(3));
      ringEl.style.setProperty('--ring-thick', `${(3 + rms * 7).toFixed(1)}px`);
      ringEl.style.setProperty('--ring-scale', (1 + rms * 0.04).toFixed(3));
      inputRaf = requestAnimationFrame(tick);
    };
    tick();
  }
  function stopInputReactive() {
    cancelAnimationFrame(inputRaf);
    inputRaf = 0;
    if (ringEl) {
      ringEl.style.setProperty('--ring-alpha', '0');
      ringEl.style.setProperty('--ring-thick', '3px');
      ringEl.style.setProperty('--ring-scale', '1');
    }
  }

  function setState(name) {
    if (!['idle', 'connecting', 'listening', 'thinking', 'speaking', 'ended', 'celebrating'].includes(name)) {
      name = 'idle';
    }
    state = name;
    root.dataset.state = name;

    micOverlay.hidden   = !(muted && (name === 'listening' || name === 'speaking' || name === 'thinking'));
    thinkOverlay.hidden = (name !== 'thinking');

    if (name === 'speaking') startReactive();
    else stopReactive();

    // Input ring is only useful when the AI is *not* the one speaking and
    // we have a connected mic stream. Idle/listening/thinking → on; the
    // speaking state's aura already carries the visual energy.
    if ((name === 'idle' || name === 'listening' || name === 'thinking') && inputAnalyser) {
      startInputReactive();
    } else {
      stopInputReactive();
    }

    portraitEl?.setState?.(name);
  }

  // —— Parallax + spotlight pointer tracking ——
  function onPointerMove(ev) {
    pendingPointer = ev;
    if (pointerRaf) return;
    pointerRaf = requestAnimationFrame(() => {
      pointerRaf = 0;
      const e = pendingPointer; pendingPointer = null;
      const rect = root.getBoundingClientRect();
      if (!rect.width || !rect.height) return;
      const nx = (e.clientX - rect.left) / rect.width;     // 0..1
      const ny = (e.clientY - rect.top)  / rect.height;    // 0..1
      // Spotlight CSS vars — radial gradient follows pointer.
      if (spotlightEl) {
        spotlightEl.style.setProperty('--spot-x', `${(nx * 100).toFixed(1)}%`);
        spotlightEl.style.setProperty('--spot-y', `${(ny * 100).toFixed(1)}%`);
      }
      // Parallax tilt — ±2° on Y, ±1° on X (subtle by design).
      if (portraitWrap) {
        const ry = (nx - 0.5) * 4;   // ±2deg
        const rx = (0.5 - ny) * 2;   // ±1deg
        portraitWrap.style.setProperty('transform',
          `perspective(1200px) rotateY(${ry.toFixed(2)}deg) rotateX(${rx.toFixed(2)}deg)`);
      }
    });
  }
  function onPointerLeave() {
    if (pointerRaf) { cancelAnimationFrame(pointerRaf); pointerRaf = 0; }
    pendingPointer = null;
    if (portraitWrap) portraitWrap.style.removeProperty('transform');
    spotlightEl?.style.removeProperty('--spot-x');
    spotlightEl?.style.removeProperty('--spot-y');
  }
  const stopMotionPreference = observeMotionPreference((reduced) => {
    const enabled = !reduced && !!window.matchMedia?.('(min-width: 768px) and (pointer: fine)').matches;
    if (enabled === canParallax) return;
    canParallax = enabled;
    if (enabled) {
      root.addEventListener('pointermove', onPointerMove, { passive: true });
      root.addEventListener('pointerleave', onPointerLeave, { passive: true });
    } else {
      root.removeEventListener('pointermove', onPointerMove);
      root.removeEventListener('pointerleave', onPointerLeave);
      onPointerLeave();
    }
  }, { media: ['(min-width: 768px) and (pointer: fine)'] });

  function setPersona(p) {
    persona = p;
    if (!p) return;
    applyBackdrop(root.closest('.voice2-shell.cinema') || root, p);
    portraitEl?.setAttribute?.('persona-id', p.id || 'sophia');
    portraitEl?.setPersona?.(p);
  }

  function setAnalyser(a) {
    analyser = a || null;
    portraitEl?.setAnalyser?.(analyser);
    if (state === 'speaking') startReactive();
  }

  // Caller (voice2.js) hands us an analyser node tapped into the user's
  // input mic stream. Decoupled from the remote-audio analyser so we can
  // drive the listening ring independently of the speaking aura.
  function setInputAnalyser(a) {
    inputAnalyser = a || null;
    if (!inputAnalyser) {
      stopInputReactive();
      return;
    }
    if (state === 'idle' || state === 'listening' || state === 'thinking') {
      startInputReactive();
    }
  }

  /**
   * Forward a transcript-cursor provider to the embedded portrait so
   * its lip-sync engine can blend the live caption grapheme with the
   * formant analysis. `fn` returns `{ text, char, language }` or null.
   */
  function setTranscriptCursorProvider(fn) {
    portraitEl?.setTranscriptCursorProvider?.(fn);
  }

  /**
   * Forward an LLM delivery cue (`{ emotion, gesture }`) to the portrait's
   * acting layer. The stage itself stays out of it — emotion/gesture are
   * face behaviors, not stage furniture.
   */
  function setActing(cue) {
    portraitEl?.setActing?.(cue);
  }

  function setMuted(value) {
    muted = !!value;
    micOverlay.hidden = !(muted && (state === 'listening' || state === 'speaking' || state === 'thinking'));
  }

  function onTapInterrupt(fn) {
    interruptCb = typeof fn === 'function' ? fn : null;
    portraitEl?.onTap?.((ev) => {
      if (state !== 'speaking') return;
      if (typeof interruptCb === 'function') interruptCb(ev);
    });
  }

  function destroy() {
    stopMotionPreference();
    onPointerLeave();
    cancelAnimationFrame(raf);
    raf = 0;
    cancelAnimationFrame(inputRaf);
    inputRaf = 0;
    if (pointerRaf) { cancelAnimationFrame(pointerRaf); pointerRaf = 0; }
    interruptCb = null;
    analyser = null;
    inputAnalyser = null;
    portraitEl?.setAnalyser?.(null);
    portraitEl?.onTap?.(null);
    root.removeEventListener('pointermove', onPointerMove);
    root.removeEventListener('pointerleave', onPointerLeave);
  }

  return {
    el: root,
    setState,
    setPersona,
    setAnalyser,
    setInputAnalyser,
    setTranscriptCursorProvider,
    setActing,
    setMuted,
    onTapInterrupt,
    destroy,
  };
}

// The conversation surface does not start cinematic animation owners. The
// compact portrait retains persona identity and keyboard/tap interruption.
function createCompactStage(host) {
  host.innerHTML = '<button type="button" class="voice2-compact-portrait"><persona-portrait variant="chip" size="56" data-slot="portrait"></persona-portrait></button>';
  const button = host.querySelector('button');
  const portrait = host.querySelector('persona-portrait');
  let interrupt = null;
  const click = () => interrupt?.();
  button.addEventListener('click', click);
  return {
    setPersona(persona) { portrait?.setPersona?.(persona); button.setAttribute('aria-label', persona?.name || 'Tutor'); },
    setState(name) { host.dataset.state = name; },
    setMuted(muted) { host.dataset.muted = String(!!muted); },
    setAnalyser() {}, setInputAnalyser() {}, setTranscriptCursorProvider() {}, setActing() {},
    onTapInterrupt(callback) { interrupt = callback; },
    destroy() { button.removeEventListener('click', click); interrupt = null; host.replaceChildren(); },
  };
}
