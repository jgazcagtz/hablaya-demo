// Auto-growing textarea + mic + send.
import { speechRecognitionSupported, createRecognizer } from '../lib/speechRecognition.js';
import { showToast } from './toast.js';
import { t } from '/i18n/index.js';
import { observeMotionPreference } from '../lib/motionPreference.js';

// Server caps chat messages at 4000 chars (api/chat.js MAX_MESSAGE_CHARS).
// Client cap at 2000 keeps composer readable and matches the practical limit
// for a single tutor turn — anything longer is best split into multiple turns.
const MAX_INPUT_CHARS = 2000;

function escapeHtml(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  })[c]);
}

function escapeAttr(s) {
  return escapeHtml(s);
}

export function createComposer({ placeholder = 'Type…', onSubmit, onStop, lang = 'en', onMicTranscript } = {}) {
  const el = document.createElement('form');
  el.className = 'composer glass';
  el.noValidate = true;
  el.setAttribute('aria-label', t('chat.composer.label') || 'Compose message');
  el.innerHTML = `
    <div class="quick-actions" role="menu" hidden></div>
    <div class="composer-row">
      <button type="button" class="composer-actions-btn ui-ripple ui-haptic-press ui-magnetic" data-action="actions" aria-haspopup="menu" aria-expanded="false" aria-label="${escapeAttr(t('chat.composer.actions') || 'More actions')}">
        <i class="fa-solid fa-plus" aria-hidden="true"></i>
      </button>
      <button type="button" class="mic-btn ui-ripple ui-haptic-press ui-magnetic" data-action="mic" aria-pressed="false" aria-label="${escapeAttr(t('chat.composer.voiceInput') || 'Voice input')}">
        <span class="mic-icon"><i class="fa-solid fa-microphone"></i></span>
        <span class="mic-waveform" aria-hidden="true" hidden>
          <span></span><span></span><span></span><span></span>
        </span>
      </button>
      <textarea class="composer-input" rows="1" placeholder="${escapeAttr(placeholder)}" enterkeyhint="send"
                autocapitalize="sentences" autocomplete="off"
                maxlength="${MAX_INPUT_CHARS}" required aria-required="true" aria-label="${escapeAttr(t('chat.composer.label') || 'Compose message')}"></textarea>
      <button type="submit" class="send-btn ui-ripple ui-haptic-press ui-magnetic" aria-label="${escapeAttr(t('chat.composer.send') || 'Send')}">
        <i class="fa-solid fa-paper-plane"></i>
      </button>
    </div>
    <span class="composer-charcount" aria-live="polite" hidden></span>`;
  const ta = el.querySelector('.composer-input');
  const mic = el.querySelector('.mic-btn');
  const micIcon = el.querySelector('.mic-icon');
  const micWaveform = el.querySelector('.mic-waveform');
  const micBars = micWaveform ? Array.from(micWaveform.querySelectorAll('span')) : [];
  const submit = el.querySelector('.send-btn');
  const charcount = el.querySelector('.composer-charcount');
  const quickActionsRoot = el.querySelector('.quick-actions');
  const actionsBtn = el.querySelector('.composer-actions-btn');
  const sendIcon = '<i class="fa-solid fa-paper-plane"></i>';
  const stopIcon = '<i class="fa-solid fa-stop"></i>';
  let quickActions = [];

  // ---- Magnetic micro-interaction ----
  // Mic + send buttons translate up to 8 px toward the cursor when within
  // 80 px. Pure CSS-var math; no library. Gated behind pointer-fine + no
  // reduced-motion so touch users and accessibility-sensitive users skip it.
  let canMagnetic = false;
  const magneticTargets = [actionsBtn, mic, submit].filter(Boolean);
  let magneticRaf = 0;
  let pendingMag = null;
  let liftoffTimer = null;
  function clearMagnetic() {
    if (magneticRaf) cancelAnimationFrame(magneticRaf);
    magneticRaf = 0;
    pendingMag = null;
    magneticTargets.forEach((button) => {
      button.style.removeProperty('--mag-x');
      button.style.removeProperty('--mag-y');
    });
    clearTimeout(liftoffTimer);
    liftoffTimer = null;
    delete submit.dataset.liftoff;
  }
  function onMagneticMove(e) {
    pendingMag = e;
    if (magneticRaf) return;
    magneticRaf = requestAnimationFrame(() => {
      magneticRaf = 0;
      const ev = pendingMag; pendingMag = null;
      const radius = 80;
      const maxPull = 8;
      for (const btn of magneticTargets) {
        const r = btn.getBoundingClientRect();
        const cx = r.left + r.width / 2;
        const cy = r.top + r.height / 2;
        const dx = ev.clientX - cx;
        const dy = ev.clientY - cy;
        const d = Math.hypot(dx, dy);
        if (d > radius) {
          btn.style.removeProperty('--mag-x');
          btn.style.removeProperty('--mag-y');
          continue;
        }
        const k = (1 - d / radius) * (maxPull / radius);
        btn.style.setProperty('--mag-x', `${(dx * k).toFixed(2)}px`);
        btn.style.setProperty('--mag-y', `${(dy * k).toFixed(2)}px`);
      }
    });
  }
  const stopMotionPreference = observeMotionPreference((reduced) => {
    const enabled = !reduced && !!window.matchMedia?.('(pointer: fine)').matches;
    if (enabled === canMagnetic) return;
    canMagnetic = enabled;
    if (enabled) document.addEventListener('pointermove', onMagneticMove, { passive: true });
    else {
      document.removeEventListener('pointermove', onMagneticMove);
      clearMagnetic();
    }
  }, { media: ['(pointer: fine)'] });

  function autosize() {
    ta.style.height = 'auto';
    ta.style.height = Math.min(160, ta.scrollHeight) + 'px';
  }
  function updateCharCount() {
    const len = ta.value.length;
    const show = len >= MAX_INPUT_CHARS * 0.8;
    charcount.hidden = !show;
    if (!show) return;
    charcount.textContent = `${len} / ${MAX_INPUT_CHARS}`;
    charcount.classList.toggle('charcount-warn', len >= MAX_INPUT_CHARS * 0.9 && len < MAX_INPUT_CHARS);
    charcount.classList.toggle('charcount-error', len >= MAX_INPUT_CHARS);
  }
  ta.addEventListener('input', () => {
    autosize();
    updateCharCount();
    if (ta.value.trim()) ta.setAttribute('aria-invalid', 'false');
  });
  ta.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.shiftKey && !e.isComposing && e.keyCode !== 229) { e.preventDefault(); el.requestSubmit(); }
  });

  el.addEventListener('submit', (e) => {
    e.preventDefault();
    // Synchronous double-fire guard: a rapid second tap (or Enter repeat)
    // could land before chat.js calls setStatus('sending'). Lock the submit
    // button immediately; setStatus(null) in the chat finally-block re-enables.
    if (submit.disabled) return;
    // While streaming, the button becomes Stop. Enter must leave the next
    // draft intact until the current answer is complete.
    if (el.classList.contains('composer-busy')) return;
    const v = ta.value.trim();
    if (!v) {
      ta.setAttribute('aria-invalid', 'true');
      ta.focus();
      return;
    }
    submit.disabled = true;
    ta.setAttribute('aria-invalid', 'false');
    ta.value = ''; autosize(); charcount.hidden = true;
    // Send-button lift-off micro-animation. Pure CSS keyframe; the data-
    // attribute toggles it. Auto-cleared after the 320 ms keyframe.
    if (canMagnetic) {
      submit.dataset.liftoff = '1';
      liftoffTimer = setTimeout(() => { delete submit.dataset.liftoff; liftoffTimer = null; }, 360);
    }
    onSubmit?.(v);
  });

  // Click handler for the send/stop button. While idle this is a no-op
  // (form submit handles send). While streaming the button shows a stop
  // icon and clicking it asks the chat view to abort the in-flight request.
  submit.addEventListener('click', (e) => {
    if (el.classList.contains('composer-busy')) {
      e.preventDefault();
      e.stopImmediatePropagation();
      onStop?.();
    }
  });

  // Mic — Web Speech API
  let rec = null;
  let listening = false;
  let micUnsupportedNotified = false;
  // Live waveform for the mic morph. Driven by getUserMedia analyser
  // (NOT recognition events — Safari disconnects every ~30 s and recognition
  // events are sparse anyway). Falls back gracefully if mic permission is
  // denied — the icon stays visible without bars.
  let micAnalyserCtx = null;
  let micAnalyserNode = null;
  let micStreamRef = null;
  let micAnalyserRaf = 0;
  let micGeneration = 0;
  async function startMicWaveform() {
    const generation = ++micGeneration;
    if (!micWaveform || !micBars.length) return;
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      if (!listening || generation !== micGeneration) { stream.getTracks().forEach((track) => track.stop()); return; }
      micStreamRef = stream;
      const Ctor = window.AudioContext || window.webkitAudioContext;
      if (!Ctor) { stopMicWaveform(); return; }
      micAnalyserCtx = new Ctor();
      const src = micAnalyserCtx.createMediaStreamSource(stream);
      micAnalyserNode = micAnalyserCtx.createAnalyser();
      micAnalyserNode.fftSize = 64;
      src.connect(micAnalyserNode);
      const buf = new Uint8Array(micAnalyserNode.frequencyBinCount);
      micWaveform.hidden = false;
      if (micIcon) micIcon.hidden = true;
      const tick = () => {
        if (!listening || !micAnalyserNode) return;
        micAnalyserNode.getByteFrequencyData(buf);
        const bin = Math.max(1, Math.floor(buf.length / micBars.length));
        for (let i = 0; i < micBars.length; i++) {
          let s = 0;
          for (let j = 0; j < bin; j++) s += buf[i * bin + j] || 0;
          const norm = (s / (bin * 255));
          micBars[i].style.setProperty('--bar-h', `${Math.round(norm * 100)}%`);
        }
        micAnalyserRaf = requestAnimationFrame(tick);
      };
      tick();
    } catch {
      // Permission denied / unsupported — skip the morph, keep the icon.
    }
  }
  function stopMicWaveform() {
    micGeneration += 1;
    if (micAnalyserRaf) { cancelAnimationFrame(micAnalyserRaf); micAnalyserRaf = 0; }
    if (micWaveform) micWaveform.hidden = true;
    if (micIcon) micIcon.hidden = false;
    try { micAnalyserNode?.disconnect(); } catch {}
    micAnalyserNode = null;
    try { micAnalyserCtx?.close(); } catch {}
    micAnalyserCtx = null;
    if (micStreamRef) {
      micStreamRef.getTracks().forEach((tk) => { try { tk.stop(); } catch {} });
      micStreamRef = null;
    }
  }
  function notifyMicUnsupported() {
    if (micUnsupportedNotified) return;
    micUnsupportedNotified = true;
    const t = window.__habla?.t;
    const msg = (t && t('chat.micUnsupported')) || 'Voice input is not available in this browser. Try Chrome or Safari.';
    showToast(msg, 'warning', { duration: 4500 });
    mic.disabled = true;
    mic.setAttribute('aria-disabled', 'true');
    mic.title = msg;
  }
  function startListening() {
    if (!speechRecognitionSupported()) {
      notifyMicUnsupported();
      return;
    }
    rec = createRecognizer(lang);
    if (!rec) {
      notifyMicUnsupported();
      return;
    }
    let interim = '';
    rec.onresult = (e) => {
      interim = '';
      let final = '';
      for (let i = e.resultIndex; i < e.results.length; i++) {
        const r = e.results[i];
        if (r.isFinal) final += r[0].transcript;
        else interim += r[0].transcript;
      }
      if (final) {
        ta.value = (ta.value + ' ' + final).trim();
        autosize();
      }
      onMicTranscript?.(interim, !!final);
    };
    rec.onerror = () => stopListening();
    rec.onend = () => { if (listening) { try { rec.start(); } catch {} } };
    listening = true;
    mic.setAttribute('aria-pressed', 'true');
    mic.classList.add('mic-active');
    mic.dataset.listening = '1';
    try { rec.start(); } catch {}
    // Kick off the parallel waveform — independent of recognition so it
    // works even when recognition silently disconnects (Safari ~30 s).
    startMicWaveform();
  }
  function stopListening() {
    listening = false;
    mic.setAttribute('aria-pressed', 'false');
    mic.classList.remove('mic-active');
    delete mic.dataset.listening;
    try { rec?.stop(); } catch {}
    rec = null;
    stopMicWaveform();
  }
  mic.addEventListener('click', () => listening ? stopListening() : startListening());

  // Keep the composer in layout while the focused keyboard reduces the visual
  // viewport. Pinch zoom and unfocused viewport changes must not move it.
  const visualViewportRef = window.visualViewport;
  let viewportShell = null;
  let viewportFrame = 0;
  let lastViewportState = '';
  function clearViewportShell() {
    if (!viewportShell) return;
    delete viewportShell.dataset.keyboardOpen;
    viewportShell.style.removeProperty('--chat-visible-height');
    viewportShell.style.removeProperty('--chat-keyboard-inset');
    viewportShell = null;
  }
  function updateVisualViewport() {
    viewportFrame = 0;
    const focused = document.activeElement === ta && !ta.disabled && !ta.readOnly;
    const atNormalScale = Math.abs((visualViewportRef?.scale ?? 1) - 1) < 0.02;
    const bottom = (visualViewportRef?.height ?? window.innerHeight) + (visualViewportRef?.offsetTop || 0);
    const inset = Math.max(0, Math.round(window.innerHeight - bottom));
    const keyboardOpen = !!visualViewportRef && focused && atNormalScale && inset > 80;
    const shell = el.closest('.chat-shell');
    if (!keyboardOpen || shell !== viewportShell) clearViewportShell();
    const visibleHeight = keyboardOpen && shell ? Math.max(0, Math.floor(bottom - shell.getBoundingClientRect().top)) : 0;
    if (keyboardOpen && shell) {
      viewportShell = shell;
      shell.dataset.keyboardOpen = 'true';
      shell.style.setProperty('--chat-visible-height', `${visibleHeight}px`);
      shell.style.setProperty('--chat-keyboard-inset', `${inset}px`);
    }
    const nextState = `${keyboardOpen}:${inset}:${visibleHeight}`;
    if (nextState !== lastViewportState) {
      lastViewportState = nextState;
      document.dispatchEvent(new CustomEvent('hablaya:composer-viewport', {
        detail: { keyboardOpen, inset: keyboardOpen ? inset : 0, visibleHeight },
      }));
    }
  }
  function scheduleVisualViewport() {
    if (!viewportFrame) viewportFrame = requestAnimationFrame(updateVisualViewport);
  }
  visualViewportRef?.addEventListener('resize', scheduleVisualViewport);
  visualViewportRef?.addEventListener('scroll', scheduleVisualViewport);
  window.addEventListener('resize', scheduleVisualViewport);
  window.addEventListener('orientationchange', scheduleVisualViewport);
  el.addEventListener('focusin', scheduleVisualViewport);
  el.addEventListener('focusout', scheduleVisualViewport);

  quickActionsRoot.addEventListener('click', (e) => {
    const t = e.target.closest('[data-i]');
    if (!t) return;
    quickActionsRoot.hidden = true;
    actionsBtn?.setAttribute('aria-expanded', 'false');
    quickActions[+t.dataset.i]?.onClick?.();
  });

  actionsBtn?.addEventListener('click', () => {
    const nextOpen = quickActionsRoot.hidden;
    quickActionsRoot.hidden = !nextOpen;
    actionsBtn.setAttribute('aria-expanded', String(nextOpen));
    if (nextOpen) quickActionsRoot.querySelector('button')?.focus();
  });

  function dismissActions(event) {
    if (quickActionsRoot.hidden) return;
    if (event.type === 'pointerdown' && el.contains(event.target)) return;
    if (event.type === 'keydown' && event.key !== 'Escape') return;
    quickActionsRoot.hidden = true;
    actionsBtn?.setAttribute('aria-expanded', 'false');
    if (event.type === 'keydown') { event.preventDefault(); actionsBtn?.focus(); }
  }
  document.addEventListener('pointerdown', dismissActions);
  el.addEventListener('keydown', dismissActions);
  quickActionsRoot.addEventListener('keydown', (event) => {
    const buttons = [...quickActionsRoot.querySelectorAll('button')];
    const index = buttons.indexOf(document.activeElement);
    const next = event.key === 'ArrowDown' ? (index + 1) % buttons.length : event.key === 'ArrowUp' ? (index - 1 + buttons.length) % buttons.length : event.key === 'Home' ? 0 : event.key === 'End' ? buttons.length - 1 : null;
    if (next !== null && buttons[next]) { event.preventDefault(); buttons[next].focus(); }
  });

  return {
    el,
    setQuickActions(actions = []) {
      quickActions = actions;
      quickActionsRoot.hidden = true;
      actionsBtn?.setAttribute('aria-expanded', 'false');
      quickActionsRoot.innerHTML = actions
        .map((a, i) => `<button type="button" class="qa-chip ui-ripple" data-i="${i}" role="menuitem">
          ${a.iconHtml ? `<span class="qa-chip-icon" aria-hidden="true">${a.iconHtml}</span>` : ''}
          <span>${escapeHtml(a.label)}</span>
        </button>`)
        .join('');
    },
    setLang(l) { lang = l; },
    setPlaceholder(p) { ta.placeholder = p; },
    focus() { ta.focus(); },
    insert(t) { ta.value = (ta.value + t).trim(); autosize(); },
    set(text) { ta.value = String(text || ''); autosize(); ta.focus(); },
    setStatus(kind) {
      // kind: 'sending' | null
      // While sending the send button transforms into a Stop button so the
      // user can abort a long generation while continuing to edit a draft.
      const sending = kind === 'sending';
      el.classList.toggle('composer-busy', sending);
      // Keep draft editing available while the current answer streams.
      ta.disabled = false;
      mic.disabled = sending || micUnsupportedNotified;
      if (sending) stopListening();
      if (sending) {
        submit.innerHTML = stopIcon;
        submit.setAttribute('aria-label', t('chat.composer.stop') || 'Stop generating');
        submit.setAttribute('type', 'button');
        submit.disabled = false;
      } else {
        submit.innerHTML = sendIcon;
        submit.setAttribute('aria-label', t('chat.composer.send') || 'Send');
        submit.setAttribute('type', 'submit');
        submit.disabled = false;
      }
    },
    destroy() {
      stopListening();
      document.removeEventListener('pointerdown', dismissActions);
      stopMotionPreference();
      document.removeEventListener('pointermove', onMagneticMove);
      clearMagnetic();
      visualViewportRef?.removeEventListener('resize', scheduleVisualViewport);
      visualViewportRef?.removeEventListener('scroll', scheduleVisualViewport);
      window.removeEventListener('resize', scheduleVisualViewport);
      window.removeEventListener('orientationchange', scheduleVisualViewport);
      el.removeEventListener('focusin', scheduleVisualViewport);
      el.removeEventListener('focusout', scheduleVisualViewport);
      if (viewportFrame) cancelAnimationFrame(viewportFrame);
      clearViewportShell();
    },
    stopMic: stopListening,
  };
}
