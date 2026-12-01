// Direction-aware keyboard helpers shared by tablists, radio groups, and
// horizontal pickers. DOM order stays logical; only physical Left/Right keys
// swap in RTL so the focused item follows the direction visible on screen.

export function isRtl(node = null) {
  if (typeof document === 'undefined') return false;
  const owner = node?.closest?.('[dir]') || document.documentElement;
  const declared = String(owner?.getAttribute?.('dir') || document.documentElement?.dir || '').toLowerCase();
  if (declared) return declared === 'rtl';
  try {
    return getComputedStyle(owner).direction === 'rtl';
  } catch {
    return false;
  }
}

export function rovingIndexForKey({
  key,
  currentIndex = 0,
  itemCount = 0,
  rtl = false,
  vertical = true,
} = {}) {
  const count = Math.max(0, Number(itemCount) || 0);
  if (!count) return null;
  const current = Math.max(0, Math.min(count - 1, Number(currentIndex) || 0));

  if (key === 'Home') return 0;
  if (key === 'End') return count - 1;
  if (key === 'ArrowDown' && vertical) return (current + 1) % count;
  if (key === 'ArrowUp' && vertical) return (current - 1 + count) % count;
  if (key === 'ArrowRight') return (current + (rtl ? -1 : 1) + count) % count;
  if (key === 'ArrowLeft') return (current + (rtl ? 1 : -1) + count) % count;
  return null;
}
