// Audio-reactive SVG orb for the voice tutor.
// 3 states: idle (slow breath), listening (cyan ripples reactive to mic),
// speaking (warm shimmer reactive to TTS amplitude).

export function createOrb() {
  const wrap = document.createElement('div');
  wrap.className = 'orb';
  wrap.dataset.state = 'idle';
  wrap.innerHTML = `
    <svg viewBox="0 0 200 200" class="orb-svg" aria-hidden="true">
      <defs>
        <radialGradient id="g-idle" cx="50%" cy="50%" r="60%">
          <stop offset="0%" stop-color="#8aa1ff" stop-opacity="0.95"/>
          <stop offset="60%" stop-color="#667eea" stop-opacity="0.55"/>
          <stop offset="100%" stop-color="#764ba2" stop-opacity="0"/>
        </radialGradient>
        <radialGradient id="g-listen" cx="50%" cy="50%" r="60%">
          <stop offset="0%" stop-color="#7af0ff" stop-opacity="0.95"/>
          <stop offset="60%" stop-color="#4cc9f0" stop-opacity="0.55"/>
          <stop offset="100%" stop-color="#667eea" stop-opacity="0"/>
        </radialGradient>
        <radialGradient id="g-speak" cx="50%" cy="50%" r="60%">
          <stop offset="0%" stop-color="#ffd28a" stop-opacity="0.95"/>
          <stop offset="60%" stop-color="#f59e0b" stop-opacity="0.55"/>
          <stop offset="100%" stop-color="#f43f5e" stop-opacity="0"/>
        </radialGradient>
      </defs>
      <circle class="orb-bg" cx="100" cy="100" r="80" fill="url(#g-idle)"/>
      <circle class="orb-ring orb-ring-1" cx="100" cy="100" r="70" fill="none" stroke="url(#g-idle)" stroke-width="1.5"/>
      <circle class="orb-ring orb-ring-2" cx="100" cy="100" r="55" fill="none" stroke="url(#g-idle)" stroke-width="1.2"/>
      <circle class="orb-core" cx="100" cy="100" r="40" fill="url(#g-idle)"/>
    </svg>
    <span class="orb-status" aria-live="polite"></span>`;

  const status = wrap.querySelector('.orb-status');
  const bg = wrap.querySelector('.orb-bg');
  const core = wrap.querySelector('.orb-core');
  const r1 = wrap.querySelector('.orb-ring-1');
  const r2 = wrap.querySelector('.orb-ring-2');
  let raf;
  let analyser = null;
  let stateGrad = 'g-idle';

  function setGrad(g) {
    stateGrad = g;
    [bg, core].forEach((el) => el.setAttribute('fill', `url(#${g})`));
    [r1, r2].forEach((el) => el.setAttribute('stroke', `url(#${g})`));
  }

  function startReactive() {
    cancelAnimationFrame(raf);
    if (!analyser) return;
    const buf = new Uint8Array(analyser.fftSize);
    function tick() {
      analyser.getByteTimeDomainData(buf);
      let sum = 0;
      for (let i = 0; i < buf.length; i++) {
        const v = (buf[i] - 128) / 128;
        sum += v * v;
      }
      const rms = Math.min(1, Math.sqrt(sum / buf.length) * 4);
      const scale = 1 + rms * 0.18;
      core.setAttribute('r', String(40 * scale));
      r1.setAttribute('r', String(70 + rms * 6));
      r2.setAttribute('r', String(55 + rms * 4));
      raf = requestAnimationFrame(tick);
    }
    tick();
  }

  function stopReactive() {
    cancelAnimationFrame(raf);
    core.setAttribute('r', '40');
    r1.setAttribute('r', '70');
    r2.setAttribute('r', '55');
  }

  return {
    el: wrap,
    setState(s, label = '') {
      wrap.dataset.state = s;
      status.textContent = label;
      if (s === 'idle')      setGrad('g-idle');
      if (s === 'listening') setGrad('g-listen');
      if (s === 'speaking')  setGrad('g-speak');
      if (s === 'thinking')  setGrad('g-idle');
      if ((s === 'listening' || s === 'speaking') && analyser) startReactive();
      else stopReactive();
    },
    setAnalyser(a) { analyser = a; if (wrap.dataset.state !== 'idle') startReactive(); },
    destroy() { stopReactive(); wrap.remove(); },
  };
}
