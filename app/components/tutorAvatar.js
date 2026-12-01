// Tutor Avatar — SVG character with persona theming, blinking eyes, and an
// audio-reactive mouth. Five states drive the look:
//
//   idle       — slow blink, gentle breath
//   listening  — eyes wide, head tilts toward mic, halo pulses
//   thinking   — brows asymmetric, dots above head
//   speaking   — mouth scales with audio amplitude (analyser drives it)
//   celebrating — bounce + sparkle ring
//
// Lip-sync caveat: ElevenLabs / Realtime don't expose phoneme timestamps,
// so we drive a single mouth-open scale from amplitude. Muppet-grade and
// matches Duolingo's owl — perfectly fine and intentionally not over-built.

import { getPersona } from '../lib/personas.js';

// Hair tones — flat blacks (#262626 / #1f1f1f) read as a "black hole" at
// small sizes, so marco/yuki use very dark indigo/charcoal instead. Hair
// gradients (color-mix with white/black) build the lighter and shadowed
// stops from these.
const HAIR_BY_PERSONA = {
  sophia: { color: '#5b3a29', style: 'wave' },   // warm brown wave
  marco:  { color: '#1a1f2e', style: 'short' },  // neat dark indigo
  yuki:   { color: '#161821', style: 'bob' },    // sleek charcoal bob
  lucas:  { color: '#3b1d12', style: 'curly' },  // dark curls
  nina:   { color: '#d63384', style: 'pixie' },  // playful pink pixie
};

// Per-persona skin gradient tweaks so each character has subtly distinct
// presence rather than five identical faces. Stops are blended toward a
// warm or cool base depending on the persona's vibe.
const SKIN_BY_PERSONA = {
  sophia: { hi: '#fdebd0', mid: '#f7d4ad', lo: '#e2ad7c' }, // warm sun
  marco:  { hi: '#f5dbb6', mid: '#e6bf95', lo: '#c89971' }, // mediterranean
  yuki:   { hi: '#fff1de', mid: '#fadcbb', lo: '#e9b988' }, // soft porcelain
  lucas:  { hi: '#f7d3a8', mid: '#e7b585', lo: '#c08a5b' }, // tropical glow
  nina:   { hi: '#fde6cc', mid: '#f5c9a8', lo: '#dca37b' }, // playful peach
};

function svg(persona) {
  const personaId = persona.id;
  const palette = persona.palette || { aura: persona.color, rim: persona.color, ambient: persona.color };
  const hair = HAIR_BY_PERSONA[personaId] || HAIR_BY_PERSONA.sophia;
  const skin = SKIN_BY_PERSONA[personaId] || SKIN_BY_PERSONA.sophia;

  // Pre-build the per-persona ids so SVG refs don't collide across instances.
  const haloId      = `halo-${personaId}`;
  const skinId      = `skin-${personaId}`;
  const hairId      = `hair-${personaId}`;
  const shoulderId  = `shoulder-${personaId}`;
  const cheekId     = `cheek-${personaId}`;
  const mouthId     = `mouth-${personaId}`;
  const lipId       = `lip-${personaId}`;
  const softId      = `soft-${personaId}`;
  const dropId      = `drop-${personaId}`;
  const irisRimId   = `iris-rim-${personaId}`;

  // Hair gradient stops use color-mix so the lighten/darken stays in sync
  // with the source palette without needing a hex helper.
  const hairTop  = `color-mix(in srgb, ${hair.color} 72%, white)`;
  const hairMid  = hair.color;
  const hairBot  = `color-mix(in srgb, ${hair.color} 82%, black)`;

  // Pupil derives from the iris colour so it stays visible against any
  // palette and in any theme. (Was hard-coded #1e293b — it vanished when
  // the iris itself was dark, e.g. marco's #60a5fa pupil-on-pupil.)
  const pupilColor = `color-mix(in srgb, ${palette.aura}, black 78%)`;
  // Iris outer rim — slightly darker than the iris fill, gives depth.
  const irisRimColor = `color-mix(in srgb, ${palette.aura}, black 35%)`;

  return `
    <svg class="tav-svg" viewBox="0 0 220 240" width="100%" height="100%" preserveAspectRatio="xMidYMid meet" aria-hidden="true">
      <defs>
        <radialGradient id="${haloId}" cx="50%" cy="60%" r="60%">
          <stop offset="0%"  stop-color="${palette.aura}" stop-opacity="0.55"/>
          <stop offset="75%" stop-color="${palette.aura}" stop-opacity="0"/>
        </radialGradient>
        <radialGradient id="${skinId}" cx="35%" cy="30%" r="70%">
          <stop offset="0%"   stop-color="${skin.hi}"/>
          <stop offset="55%"  stop-color="${skin.mid}"/>
          <stop offset="100%" stop-color="${skin.lo}"/>
        </radialGradient>
        <linearGradient id="${hairId}" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%"   stop-color="${hairTop}"/>
          <stop offset="55%"  stop-color="${hairMid}"/>
          <stop offset="100%" stop-color="${hairBot}"/>
        </linearGradient>
        <linearGradient id="${shoulderId}" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%"   stop-color="${palette.aura}" stop-opacity="0.92"/>
          <stop offset="100%" stop-color="${palette.ambient}" stop-opacity="0.85"/>
        </linearGradient>
        <radialGradient id="${cheekId}" cx="50%" cy="50%" r="50%">
          <stop offset="0%"   stop-color="#fda4af" stop-opacity="0.7"/>
          <stop offset="100%" stop-color="#fda4af" stop-opacity="0"/>
        </radialGradient>
        <linearGradient id="eyewhite-shared" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%"   stop-color="#ffffff"/>
          <stop offset="100%" stop-color="#e9eef7"/>
        </linearGradient>
        <linearGradient id="${mouthId}" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%"   stop-color="#7a1f3d"/>
          <stop offset="100%" stop-color="#b1395f"/>
        </linearGradient>
        <linearGradient id="${lipId}" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%"   stop-color="${skin.lo}"/>
          <stop offset="100%" stop-color="${skin.mid}"/>
        </linearGradient>
        <radialGradient id="${irisRimId}" cx="50%" cy="50%" r="50%">
          <stop offset="60%"  stop-color="${palette.aura}" stop-opacity="0"/>
          <stop offset="100%" stop-color="${irisRimColor}" stop-opacity="0.8"/>
        </radialGradient>
        <filter id="${softId}" x="-20%" y="-20%" width="140%" height="140%">
          <feGaussianBlur stdDeviation="2.4"/>
        </filter>
        <!-- Soft chin/neck shadow for depth — keeps the head from feeling
             like a flat sticker. Applied to the body group. -->
        <filter id="${dropId}" x="-10%" y="-10%" width="120%" height="120%">
          <feGaussianBlur in="SourceAlpha" stdDeviation="3"/>
          <feOffset dx="0" dy="2" result="offsetblur"/>
          <feComponentTransfer><feFuncA type="linear" slope="0.18"/></feComponentTransfer>
          <feMerge><feMergeNode/><feMergeNode in="SourceGraphic"/></feMerge>
        </filter>
      </defs>

      <!-- glassy halo: outer wash + thin rim -->
      <circle class="tav-halo tav-halo-outer" cx="110" cy="118" r="104" fill="url(#${haloId})" filter="url(#${softId})"/>
      <circle class="tav-halo tav-halo-ring"  cx="110" cy="118" r="98"  fill="none" stroke="${palette.rim}" stroke-width="1.4" stroke-opacity="0.35"/>

      <!-- thinking dots above head -->
      <g class="tav-think" opacity="0">
        <circle cx="78"  cy="22" r="4" fill="${palette.aura}"/>
        <circle cx="100" cy="14" r="5" fill="${palette.aura}"/>
        <circle cx="124" cy="22" r="4" fill="${palette.aura}"/>
      </g>

      <!-- head + neck + shoulders (with chin shadow filter) -->
      <g class="tav-body" filter="url(#${dropId})">
        <ellipse class="tav-shoulder" cx="110" cy="232" rx="74" ry="22" fill="url(#${shoulderId})"/>
        <ellipse class="tav-neck" cx="110" cy="190" rx="22" ry="18" fill="url(#${skinId})" opacity="0.92"/>
        <circle class="tav-head" cx="110" cy="120" r="78" fill="url(#${skinId})"/>
        ${hairPath(hair, personaId, palette)}
        <ellipse cx="32"  cy="125" rx="9" ry="14" fill="url(#${skinId})"/>
        <ellipse cx="188" cy="125" rx="9" ry="14" fill="url(#${skinId})"/>

        <!-- eyebrows -->
        <path class="tav-brow tav-brow-l" d="M 70 92 Q 84 84 96 92" stroke="${hair.color}" stroke-width="4" stroke-linecap="round" fill="none"/>
        <path class="tav-brow tav-brow-r" d="M 124 92 Q 138 84 150 92" stroke="${hair.color}" stroke-width="4" stroke-linecap="round" fill="none"/>

        <!-- eyes: white, iris in persona aura, soft rim ring, smaller pupil
             (37% of iris vs prior 57% — natural rather than startled),
             persona-derived pupil colour for guaranteed contrast in any
             theme, two catchlight sparks. -->
        <g class="tav-eye tav-eye-l">
          <ellipse class="tav-eye-white" cx="86" cy="118" rx="11" ry="13" fill="url(#eyewhite-shared)"/>
          <circle  class="tav-iris"     cx="86" cy="120" r="7"   fill="${palette.aura}" fill-opacity="0.92"/>
          <circle  class="tav-iris-rim" cx="86" cy="120" r="7"   fill="url(#${irisRimId})"/>
          <circle  class="tav-pupil"    cx="86" cy="120" r="2.6" fill="${pupilColor}"/>
          <circle  class="tav-spark"    cx="88" cy="116" r="1.6" fill="#fff"/>
          <circle  class="tav-spark tav-spark-sm" cx="84" cy="122" r="0.8" fill="#fff" opacity="0.7"/>
        </g>
        <g class="tav-eye tav-eye-r">
          <ellipse class="tav-eye-white" cx="134" cy="118" rx="11" ry="13" fill="url(#eyewhite-shared)"/>
          <circle  class="tav-iris"     cx="134" cy="120" r="7"   fill="${palette.aura}" fill-opacity="0.92"/>
          <circle  class="tav-iris-rim" cx="134" cy="120" r="7"   fill="url(#${irisRimId})"/>
          <circle  class="tav-pupil"    cx="134" cy="120" r="2.6" fill="${pupilColor}"/>
          <circle  class="tav-spark"    cx="136" cy="116" r="1.6" fill="#fff"/>
          <circle  class="tav-spark tav-spark-sm" cx="132" cy="122" r="0.8" fill="#fff" opacity="0.7"/>
        </g>

        <!-- nose -->
        <path d="M 110 128 Q 104 144 110 152 Q 116 144 110 128" fill="none" stroke="#e3a571" stroke-width="2" stroke-linecap="round"/>

        <!-- mouth: an actual smile — gentle upper-lip line + curved lower
             lip with a darker mouth interior. The audio-reactive scale-Y
             still drives the .tav-mouth path; .tav-lip-upper and the lip
             shading sit beneath so the mouth opens against them. -->
        <g class="tav-mouth-wrap">
          <!-- subtle upper-lip cupid line -->
          <path class="tav-lip-upper" d="M 96 166 Q 110 162 124 166" stroke="url(#${lipId})" stroke-width="1.6" stroke-linecap="round" fill="none" opacity="0.6"/>
          <!-- mouth interior: smile crescent (curved bottom, gentle top) -->
          <path class="tav-mouth"  d="M 92 168 Q 110 170 128 168 Q 122 180 110 182 Q 98 180 92 168 Z" fill="url(#${mouthId})"/>
          <path class="tav-tongue" d="M 100 174 Q 110 180 120 174 Q 110 178 100 174 Z" fill="#ff6b8e" opacity="0"/>
          <!-- lower lip highlight, persona skin tone -->
          <path class="tav-lip-lower" d="M 94 182 Q 110 188 126 182" stroke="url(#${lipId})" stroke-width="1.4" stroke-linecap="round" fill="none" opacity="0.55"/>
        </g>

        <!-- cheeks (gradient blush) -->
        <circle class="tav-cheek" cx="76"  cy="148" r="11" fill="url(#${cheekId})"/>
        <circle class="tav-cheek" cx="144" cy="148" r="11" fill="url(#${cheekId})"/>
      </g>

      <!-- celebration sparkles, persona-aura colored -->
      <g class="tav-spark-ring" opacity="0">
        ${[0, 60, 120, 180, 240, 300].map((deg, i) => {
          const r = 102;
          const x = 110 + Math.cos(deg * Math.PI / 180) * r;
          const y = 120 + Math.sin(deg * Math.PI / 180) * r;
          return `<circle class="tav-sparkle s${i}" cx="${x}" cy="${y}" r="3" fill="${palette.aura}"/>`;
        }).join('')}
      </g>
    </svg>
  `;
}

function hairPath({ color, style }, personaId, palette) {
  const fill = `url(#hair-${personaId})`;
  const shine = palette?.rim || color;
  switch (style) {
    case 'short':
      return `
        <path d="M 38 102 Q 60 36 110 36 Q 160 36 182 102 Q 168 76 110 70 Q 56 76 38 102 Z" fill="${fill}"/>
        <path d="M 60 78 Q 110 60 160 78" stroke="${shine}" stroke-width="2" stroke-opacity="0.35" fill="none" stroke-linecap="round"/>`;
    case 'wave':
      return `
        <path d="M 36 110 Q 50 32 110 30 Q 178 32 184 110 Q 178 80 158 78 Q 168 56 142 50 Q 122 70 100 56 Q 78 70 60 58 Q 52 80 62 92 Q 50 100 36 110 Z" fill="${fill}"/>
        <path d="M 56 70 Q 110 50 164 72" stroke="${shine}" stroke-width="2.5" stroke-opacity="0.4" fill="none" stroke-linecap="round"/>`;
    case 'bob':
      return `
        <path d="M 30 132 Q 30 36 110 28 Q 190 36 190 132 Q 174 110 174 92 Q 144 86 110 84 Q 76 86 46 92 Q 46 110 30 132 Z" fill="${fill}"/>
        <path d="M 50 100 Q 110 86 170 100" stroke="${shine}" stroke-width="2" stroke-opacity="0.3" fill="none" stroke-linecap="round"/>`;
    case 'curly':
      return `
        <g fill="${fill}">
          <circle cx="60" cy="76" r="20"/>
          <circle cx="86" cy="58" r="22"/>
          <circle cx="116" cy="52" r="22"/>
          <circle cx="146" cy="62" r="20"/>
          <circle cx="170" cy="84" r="18"/>
          <path d="M 40 120 Q 52 80 110 78 Q 168 80 180 120 Q 156 96 110 94 Q 64 96 40 120 Z"/>
        </g>
        <circle cx="100" cy="50" r="3" fill="${shine}" opacity="0.5"/>`;
    case 'pixie':
      return `
        <path d="M 40 110 Q 60 38 110 34 Q 160 38 180 110 Q 162 80 138 70 Q 118 86 96 68 Q 80 86 64 78 Q 50 90 40 110 Z" fill="${fill}"/>
        <path d="M 70 70 Q 110 56 150 72" stroke="${shine}" stroke-width="2" stroke-opacity="0.45" fill="none" stroke-linecap="round"/>`;
    default:
      return `<path d="M 40 108 Q 56 38 110 36 Q 164 38 180 108 Q 154 78 110 76 Q 66 78 40 108 Z" fill="${fill}"/>`;
  }
}

export function createTutorAvatar(opts = {}) {
  const wrap = document.createElement('div');
  wrap.className = 'tav';
  wrap.dataset.state = 'idle';

  let analyser = null;
  let raf = null;
  let blinkTimer = null;
  let _persona = opts.persona || getPersona('sophia');
  wrap.innerHTML = svg(_persona);

  const $ = (s) => wrap.querySelector(s);

  function startBlink() {
    stopBlink();
    const blink = () => {
      // Don't blink while listening — wide eyes blinking through looks twitchy.
      if (wrap.dataset.state === 'listening') return;
      const eyes = wrap.querySelectorAll('.tav-eye-white, .tav-pupil, .tav-iris, .tav-spark');
      eyes.forEach((e) => e.classList.add('blink'));
      setTimeout(() => eyes.forEach((e) => e.classList.remove('blink')), 160);
    };
    const schedule = () => {
      // Calmer cadence — was 2.2-5.4s, now 4.0-7.5s.
      const next = 4000 + Math.random() * 3500;
      blinkTimer = setTimeout(() => { blink(); schedule(); }, next);
    };
    schedule();
  }
  function stopBlink() { if (blinkTimer) { clearTimeout(blinkTimer); blinkTimer = null; } }

  function startReactive() {
    cancelAnimationFrame(raf);
    if (!analyser) return;
    const buf = new Uint8Array(analyser.fftSize);
    const mouth = $('.tav-mouth');
    const tongue = $('.tav-tongue');
    function tick() {
      analyser.getByteTimeDomainData(buf);
      let sum = 0;
      for (let i = 0; i < buf.length; i++) {
        const v = (buf[i] - 128) / 128;
        sum += v * v;
      }
      const rms = Math.min(1, Math.sqrt(sum / buf.length) * 4);
      // Open mouth: scale Y from 1.0 (closed-ish) up to ~2.4 at peak amplitude.
      const sy = 1 + rms * 1.4;
      mouth.setAttribute('transform', `translate(110 172) scale(1 ${sy.toFixed(2)}) translate(-110 -172)`);
      tongue.setAttribute('opacity', String(Math.min(0.8, rms * 1.4)));
      raf = requestAnimationFrame(tick);
    }
    tick();
  }
  function stopReactive() {
    cancelAnimationFrame(raf);
    const mouth = $('.tav-mouth');
    const tongue = $('.tav-tongue');
    mouth?.removeAttribute('transform');
    tongue?.setAttribute('opacity', '0');
  }

  function setState(name) {
    wrap.dataset.state = name;
    const think = $('.tav-think');
    const sparkRing = $('.tav-spark-ring');
    const brows = wrap.querySelectorAll('.tav-brow');

    think?.setAttribute('opacity', name === 'thinking' ? '1' : '0');
    sparkRing?.setAttribute('opacity', name === 'celebrating' ? '1' : '0');

    if (name === 'speaking' && analyser) startReactive();
    else stopReactive();

    // Listening = eyes a bit wider; thinking = brows up.
    brows.forEach((b) => b.classList.toggle('up', name === 'thinking'));
    wrap.querySelectorAll('.tav-eye-white').forEach((e) =>
      e.classList.toggle('wide', name === 'listening'));
  }

  function setPersona(persona) {
    if (!persona || persona.id === _persona.id) return;
    _persona = persona;
    wrap.innerHTML = svg(persona);
    if (analyser) startReactive();
  }

  function setAnalyser(a) {
    analyser = a;
    if (wrap.dataset.state === 'speaking') startReactive();
  }

  function destroy() {
    stopBlink();
    stopReactive();
    try { wrap.remove(); } catch {}
  }

  startBlink();
  return { el: wrap, setState, setPersona, setAnalyser, destroy };
}
