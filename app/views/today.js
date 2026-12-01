// Today — daily hub. The 2026 IA collapses the old `home` and `plan` routes
// into one prescriptive surface. Phase 3.3 redesigns the surface itself
// (one big "next action" card, ambient stats, skill tree below the fold);
// for now this view delegates to the existing home renderer so the IA
// shift can ship independently of the visual rebuild.

import * as home from './home.js';
import { mountPublicPracticeHandoff } from '../components/publicPracticeHandoff.js';
let handoffAbort;

export async function mount(root, params = {}) {
  handoffAbort?.abort(); handoffAbort = new AbortController();
  const controller = handoffAbort;
  await home.mount(root, params);
  if (controller.signal.aborted) return;
  await mountPublicPracticeHandoff(root.querySelector('.home-shell') || root, { signal: controller.signal });
}

export function unmount() {
  handoffAbort?.abort();
  if (typeof home.unmount === 'function') return home.unmount();
}
