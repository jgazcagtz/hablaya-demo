// Skeleton placeholder builders. Used while data is loading.
// Returns DOM elements ready to be appended into a slot.

/**
 * Build a skeleton block.
 * @param {{ kind?: 'line'|'circle'|'block'|'card', width?: string, height?: string, count?: number }} opts
 * @returns {HTMLElement}
 */
export function createSkeleton(opts = {}) {
  const { kind = 'line', width, height, count = 1 } = opts;
  const wrap = document.createElement('div');
  wrap.className = 'skel-wrap';
  // Skeleton geometry is decorative. The route/section that owns the fetch
  // provides one loading status and owns aria-busy, avoiding a screen-reader
  // announcement for every placeholder block on the page.
  wrap.setAttribute('aria-hidden', 'true');
  for (let i = 0; i < count; i++) {
    const el = document.createElement('div');
    el.className = `skel skel-${kind}`;
    if (width) el.style.width = width;
    if (height) el.style.height = height;
    wrap.appendChild(el);
  }
  return wrap;
}

export function skeletonHTML(opts = {}) {
  const { kind = 'line', width, height, count = 1 } = opts;
  const widthStyle = width ? `width:${width};` : '';
  const heightStyle = height ? `height:${height};` : '';
  let html = '';
  for (let i = 0; i < count; i++) {
    html += `<div class="skel skel-${kind}" style="${widthStyle}${heightStyle}"></div>`;
  }
  return `<div class="skel-wrap" aria-hidden="true">${html}</div>`;
}
