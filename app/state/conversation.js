// Cross-mode conversation store — single shared source of truth for the
// learner's *active* conversation, regardless of which view (chat or
// voice2) the user is currently in. Lets a learner exchange a few text
// turns, switch to voice mode, and have the voice tutor pick up exactly
// where they left off (and vice versa).
//
// Vanilla pub/sub — no framework. Each view subscribes on mount and gets
// the unsubscribe function back; views MUST call it on unmount or the
// listener leaks. The store itself is process-local (in-memory) — server-
// side persistence is via the existing /api/conversations doc; this is
// just the live mirror.
//
// Shape (intentionally narrow — only fields both modes care about):
//   conversationId : string|null   active server doc id (null = unsaved)
//   language       : string|null   target language (e.g. 'es')
//   nativeLanguage : string|null   learner UI language (e.g. 'en')
//   level          : string|null   HablaYa level ('A0'..'C2')
//   persona        : object|null   active tutor persona (PERSONAS entry)
//   mode           : string        'conversation'|'voice'|'roleplay'|...
//   messages       : Array<{ role, content, ts, source: 'chat'|'voice' }>
//
// HISTORY_CAP keeps the in-memory log bounded. Voice tutors that hydrate
// from the store inject only the most-recent slice anyway (Realtime API
// has its own context limits), so older turns being trimmed here is fine
// — the server doc remains the durable record.

const HISTORY_CAP = 200;

const subs = new Set();

// View-scoped subscription registry. The router calls `setViewScope(name)`
// just before mount and `clearViewScope(name)` just after unmount; any
// `subscribe()` made between those calls is auto-untracked when the view
// is torn down. Views can still call the explicit unsubscribe function for
// fine-grained cleanup, but they no longer have to — a forgotten unsub is
// no longer a leak that survives the next route change.
const subsByScope = new Map();
let _currentScope = null;

export function setViewScope(name) {
  _currentScope = name || null;
  if (_currentScope && !subsByScope.has(_currentScope)) {
    subsByScope.set(_currentScope, new Set());
  }
}

export function clearViewScope(name) {
  const set = subsByScope.get(name);
  if (!set) return;
  for (const fn of set) subs.delete(fn);
  set.clear();
  subsByScope.delete(name);
}

let _state = {
  conversationId: null,
  language:       null,
  nativeLanguage: null,
  level:          null,
  persona:        null,
  mode:           'conversation',
  messages:       [],
  pendingVoiceDisplay: null,
};

function notify() {
  for (const fn of subs) {
    try { fn(_state); } catch (e) {
      // Listeners shouldn't throw; if they do, log and keep going so one
      // bad subscriber can't break the rest.
      console.warn('[conversationStore] listener_threw', e?.message || e);
    }
  }
}

export const conversationStore = {
  get: () => _state,

  // Shallow merge. Pass only the fields you want to update; missing fields
  // keep their current values. Listeners fire after the merge.
  set: (patch) => {
    if (!patch || typeof patch !== 'object') return;
    _state = { ..._state, ...patch };
    notify();
  },

  // Append a message and trim to HISTORY_CAP. Returns the new length.
  appendMessage: (m) => {
    if (!m || typeof m !== 'object' || !m.role || typeof m.content !== 'string') return _state.messages.length;
    const next = _state.messages.concat([{ ts: Date.now(), source: 'chat', ...m }]);
    if (next.length > HISTORY_CAP) next.splice(0, next.length - HISTORY_CAP);
    _state = { ..._state, messages: next };
    notify();
    return next.length;
  },

  // Replace the message log wholesale (used when a view loads a saved
  // conversation from /api/conversations and hydrates the store).
  setMessages: (arr) => {
    if (!Array.isArray(arr)) return;
    const next = arr.slice(-HISTORY_CAP);
    _state = { ..._state, messages: next };
    notify();
  },

  // Clear everything except the persona (so a "new conversation" still
  // remembers the tutor selection). Used when starting a fresh session.
  reset: () => {
    _state = {
      ..._state,
      conversationId: null,
      messages:       [],
      pendingVoiceDisplay: null,
      mode:           'conversation',
    };
    notify();
  },

  subscribe: (fn) => {
    if (typeof fn !== 'function') return () => {};
    subs.add(fn);
    const scopeSet = _currentScope ? subsByScope.get(_currentScope) : null;
    if (scopeSet) scopeSet.add(fn);
    return () => {
      subs.delete(fn);
      if (scopeSet) scopeSet.delete(fn);
    };
  },

  // Returns the last `n` turns shaped for a live voice session's
  // conversation.item.create event. Used by voice2.js when hydrating mid-
  // session so the voice tutor knows what was just typed in chat.
  getRecentForRealtimeHydrate: (n = 6) => {
    const slice = _state.messages.slice(-Math.max(1, n));
    return slice.map((m) => ({
      type: 'message',
      role: m.role === 'assistant' ? 'assistant' : 'user',
      content: [{ type: 'input_text', text: String(m.content || '').slice(0, 2000) }],
    }));
  },
};

// Test hooks (used by tests/state.spec.js — leak detection). Not exported
// publicly; reach via the file path directly.
export const __test_subs_size = () => subs.size;
