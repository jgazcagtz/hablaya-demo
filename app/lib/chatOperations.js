// Named operations have one owner. A response must still own its slot after
// every await before it can affect the current conversation or play audio.
export function createChatOperations() {
  const pending = new Map();
  let epoch = 0;
  return {
    begin(name) {
      pending.get(name)?.abort();
      const controller = new AbortController();
      const startedAt = epoch;
      pending.set(name, controller);
      return { signal: controller.signal, controller,
        current: () => startedAt === epoch && pending.get(name) === controller,
        finish: () => { if (pending.get(name) === controller) pending.delete(name); } };
    },
    cancel(name) { pending.get(name)?.abort(); pending.delete(name); },
    reset() { epoch += 1; for (const controller of pending.values()) controller.abort(); pending.clear(); },
    capture() { const current = epoch; return () => current === epoch; },
  };
}
