// Screen-reader announcer.
//
// Modern screen readers (NVDA, JAWS, VoiceOver) read aria-live regions when
// their text content changes. Putting a single shared region in the DOM and
// writing into it imperatively is the cleanest way to surface ad-hoc events
// (heart loss, level up, errors) without having to add aria-live to every
// component independently.
//
// Two priorities, mapped to ARIA's `polite` and `assertive`:
//   announce(msg)             — polite (default). Queued behind the user's
//                                current task. Right for "Tutor finished
//                                speaking", "+5 XP", level changes.
//   announce(msg, 'assertive') — interrupts the user's current task. Use
//                                sparingly: heart loss, errors, paywall.

const REGION_ID = 'sr-announcer';

function ensureRegion() {
  let polite = document.getElementById(REGION_ID + '-polite');
  let assertive = document.getElementById(REGION_ID + '-assertive');
  if (!polite) {
    polite = document.createElement('div');
    polite.id = REGION_ID + '-polite';
    polite.className = 'sr-only';
    polite.setAttribute('role', 'status');
    polite.setAttribute('aria-live', 'polite');
    polite.setAttribute('aria-atomic', 'true');
    document.body.appendChild(polite);
  }
  if (!assertive) {
    assertive = document.createElement('div');
    assertive.id = REGION_ID + '-assertive';
    assertive.className = 'sr-only';
    assertive.setAttribute('role', 'alert');
    assertive.setAttribute('aria-live', 'assertive');
    assertive.setAttribute('aria-atomic', 'true');
    document.body.appendChild(assertive);
  }
  return { polite, assertive };
}

let _last = '';
let _lastAt = 0;
const DEDUP_MS = 800;

export function announce(message, priority = 'polite') {
  if (!message) return;
  const text = String(message).trim();
  if (!text) return;
  // Same message twice within ~1s? Drop the dupe. Some screen readers
  // re-announce on rapid identical updates which is jarring.
  const now = Date.now();
  if (text === _last && now - _lastAt < DEDUP_MS) return;
  _last = text;
  _lastAt = now;

  const { polite, assertive } = ensureRegion();
  const target = priority === 'assertive' ? assertive : polite;
  // ARIA live regions only re-announce when the text actually changes — set
  // empty first to force a delta, then the real message on next tick.
  target.textContent = '';
  setTimeout(() => { target.textContent = text; }, 30);
}

// Tiny helper: announce that a streaming response is complete. Called from
// the chat-bubble streaming finalizer so screen-reader users hear "Tutor
// finished speaking" once at the end of a long tokens-delta turn (otherwise
// every single delta would re-announce, which is unusable).
// `prefix` lets callers pass a localized label; the default keeps the
// module dependency-free (importing i18n here would pull it into every
// consumer graph).
export function announceStreamComplete(text, prefix = 'Tutor finished') {
  // Limit to first sentence so the announcer doesn't read 100 words.
  const head = String(text || '').split(/[.!?]\s/)[0].slice(0, 240);
  const label = String(prefix || 'Tutor finished').trim();
  announce(head ? `${label}. ${head}.` : `${label}.`, 'polite');
}
