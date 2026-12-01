// Real-time amplitude waveform reading from a Web Audio AnalyserNode.
// 16 vertical bars driven by RAF.

const BAR_COUNT = 16;

/**
 * Create a waveform display.
 * @returns {{ el: HTMLElement, attach: (analyser: AnalyserNode) => void, detach: () => void }}
 */
export function createWaveform() {
  const el = document.createElement('div');
  el.className = 'waveform';
  el.setAttribute('aria-hidden', 'true');
  for (let i = 0; i < BAR_COUNT; i++) {
    const bar = document.createElement('span');
    bar.className = 'waveform-bar';
    el.appendChild(bar);
  }

  let _analyser = null;
  let _raf = null;
  let _bufLen = 0;
  let _data = null;

  function tick() {
    if (!_analyser) return;
    _analyser.getByteFrequencyData(_data);
    const bars = el.children;
    // Resample 256 freq bins → 16 bars by averaging chunks.
    const step = Math.floor(_data.length / BAR_COUNT) || 1;
    for (let i = 0; i < BAR_COUNT; i++) {
      let sum = 0;
      for (let j = 0; j < step; j++) sum += _data[i * step + j] || 0;
      const avg = sum / step;
      const h = Math.max(4, Math.min(60, (avg / 255) * 60));
      const bar = bars[i];
      if (bar) bar.style.height = `${h}px`;
    }
    _raf = requestAnimationFrame(tick);
  }

  function attach(analyser) {
    if (_raf) cancelAnimationFrame(_raf);
    _analyser = analyser || null;
    if (!_analyser) return;
    _bufLen = _analyser.frequencyBinCount;
    _data = new Uint8Array(_bufLen);
    _raf = requestAnimationFrame(tick);
  }
  function detach() {
    if (_raf) cancelAnimationFrame(_raf);
    _raf = null;
    _analyser = null;
    Array.from(el.children).forEach((b) => { b.style.height = '4px'; });
  }
  return { el, attach, detach };
}
