// Conversation store — listener-leak guard.
//
// The router calls setViewScope(name) before each view mounts and
// clearViewScope(name) when it unmounts. Any subscribe() call between
// those bookends is auto-released by clearViewScope, so a view forgetting
// its explicit unsubscribe no longer leaks across navigations. This test
// pins that contract — without it, a refactor that moves the registry
// could silently regress to the pre-fix behaviour where rapid mode-switches
// accumulated 100+ listeners.

import { describe, it, expect, beforeEach } from 'vitest';
import {
  conversationStore,
  setViewScope,
  clearViewScope,
  __test_subs_size,
} from '../app/state/conversation.js';

beforeEach(() => {
  // Drain any subs accumulated by previous tests.
  setViewScope('reset');
  clearViewScope('reset');
});

describe('conversationStore — view-scoped subscriptions', () => {
  it('keeps unheard display text out of tutor history and clears it on reset', () => {
    conversationStore.reset();
    conversationStore.set({ pendingVoiceDisplay: { conversationId: 'c1', content: 'Hello.', playbackState: 'unheard' } });
    expect(conversationStore.get().messages).toEqual([]);
    expect(conversationStore.getRecentForRealtimeHydrate()).toEqual([]);
    conversationStore.reset();
    expect(conversationStore.get().pendingVoiceDisplay).toBeNull();
  });
  it('clears all subscriptions made under a scope when the scope is cleared', () => {
    setViewScope('chat');
    conversationStore.subscribe(() => {});
    conversationStore.subscribe(() => {});
    expect(__test_subs_size()).toBeGreaterThanOrEqual(2);
    clearViewScope('chat');
    expect(__test_subs_size()).toBe(0);
  });

  it('does not double-free explicit unsubscribes', () => {
    setViewScope('chat');
    const off = conversationStore.subscribe(() => {});
    off();
    expect(__test_subs_size()).toBe(0);
    clearViewScope('chat');
    expect(__test_subs_size()).toBe(0);
  });

  it('100 rapid mount/unmount cycles do not accumulate listeners', () => {
    for (let i = 0; i < 100; i++) {
      setViewScope('chat');
      conversationStore.subscribe(() => {});
      // Simulate a view forgetting its unsub — the router's clearViewScope
      // is what saves us.
      clearViewScope('chat');
    }
    expect(__test_subs_size()).toBe(0);
  });

  it('subscriptions made WITHOUT a scope are still releasable explicitly', () => {
    setViewScope(null);
    const off = conversationStore.subscribe(() => {});
    expect(__test_subs_size()).toBeGreaterThanOrEqual(1);
    off();
    expect(__test_subs_size()).toBe(0);
  });

  it('clearViewScope on an unknown scope is a no-op (idempotent)', () => {
    setViewScope('chat');
    conversationStore.subscribe(() => {});
    clearViewScope('does-not-exist');
    expect(__test_subs_size()).toBeGreaterThanOrEqual(1);
    clearViewScope('chat');
    expect(__test_subs_size()).toBe(0);
  });
});
