/* landing-scroll-fx.js — cinematic scroll layer for the HablaYa landing.
 *
 * Loaded lazily from script.js via dynamic import(). esbuild inlines it into
 * the hashed dist bundle; in dev the classic script fetches /landing-scroll-fx.js
 * (same-origin, CSP-safe). Every DOM node it needs is injected here, so a JS
 * failure leaves the editorial page fully visible. prefers-reduced-motion never
 * reaches this module — and a live preference flip to `reduce` unmounts it
 * immediately (restoring the authored DOM), while flipping back remounts.
 *
 * Per-frame work writes transform/opacity only, batched read-then-write, in a
 * single rAF loop that stops as soon as every channel (scroll, pointer ease,
 * magnetic pull) has settled to its target. Idle loops (chip cycling, typing
 * dots, ring ticks) are pure CSS keyframes.
 *
 * Namespace: `fx-` classes pair with the scrollFX section in landing.css.
 * Injected nodes are tracked for teardown(); reparented nodes keep their
 * original parent + neighbor so unmount() restores the pre-FX DOM exactly.
 * Pinned acts measure their own content fit at build and at every refresh —
 * a scene that cannot hold its localized copy falls back to the static grid.
 * Choreographed elements resolve to the identity transform at scroll 0 so the
 * landing's responsive visual contracts (measured at load) stay intact. */

const state = {
    on: false, desktop: true, raf: 0, ticking: false, lastY: -1, vh: 0, docHeight: 0,
    tracks: [], io: null, langObserver: null, copyObserver: null, mqDesktop: null,
    mqFine: null, mqMotion: null, introNode: null,
    injected: [], reparents: [], countups: [], cleanups: [], sections: [],
    localizedActs: [], skippedActs: new Set(),
    kinetic: new Set(),
    companionState: -1, howState: -1, langIndex: -1, meterQuant: -1, spineP: -1,
    pointer: { x: 0, y: 0, tx: 0, ty: 0, live: false },
    magnetics: [], lastFrameY: -1,
    fallbackTimer: 0, resizeTimer: 0, langTimer: 0, lateTimer: 0, remountPending: false,
};

const clamp01 = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);
const lerp = (a, b, t) => a + (b - a) * t;
const easeOut = (t) => 1 - Math.pow(1 - clamp01(t), 3);
/* r1 rounds to 0.1px (translations, degrees); r3 to 0.001 for normalized
   values — scale and opacity steps coarser than that read as popping. */
const r1 = (v) => Math.round(v * 10) / 10;
const r3 = (v) => Math.round(v * 1000) / 1000;

function el(tag, className, html) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (html != null) node.innerHTML = html;
    return node;
}

function trackInjected(node) {
    state.injected.push(node);
    return node;
}

function reparent(node, newParent) {
    const parent = node.parentNode;
    if (!parent) return;
    state.reparents.push({ node, parent, next: node.nextElementSibling });
    newParent.appendChild(node);
}

function setTransform(node, value) {
    if (node.dataset.fxLastT === value) return;
    node.dataset.fxLastT = value;
    node.style.transform = value;
    state.kinetic.add(node);
}

function setOpacity(node, value) {
    const key = String(value);
    if (node.dataset.fxLastO === key) return;
    node.dataset.fxLastO = key;
    node.style.opacity = key;
    state.kinetic.add(node);
}

/* Progress helpers working off cached document offsets; refresh() rebuilds
   them in one read pass so the frame loop never reads layout. */
const rects = new WeakMap();

function docRect(node) {
    const box = node.getBoundingClientRect();
    return { top: box.top + window.scrollY, height: box.height };
}

function progressCentered(node) {
    const r = rects.get(node);
    if (!r) return 0;
    const mid = r.top + r.height / 2;
    return clamp01((state.lastY + state.vh / 2 - mid) / (state.vh / 2 + r.height / 2));
}

function progressPin(node) {
    const r = rects.get(node);
    if (!r) return 0;
    const span = r.height - state.vh;
    if (span <= 1) return clamp01((state.lastY + state.vh - r.top) / (state.vh + r.height));
    return clamp01((state.lastY - r.top) / span);
}

function nearViewport(node, lead = 1.5) {
    const r = rects.get(node);
    return !!r && state.lastY + state.vh * lead > r.top && state.lastY < r.top + r.height + state.vh;
}

/* ---------- act bookkeeping: build, measure, undo ------------------------ */

/* Pinned acts are opt-in per layout: an act that cannot hold its content
   (short viewports, long translations, enlarged text) must leave the static
   grid untouched. Each builder snapshots the ledger, measures after inserting
   its nodes, and undoes itself when the content does not fit — all inside the
   same task, so the user never sees a half-built scene. */
function actMark() {
    return {
        inj: state.injected.length,
        rep: state.reparents.length,
        trk: state.tracks.length,
        loc: state.localizedActs.length,
        clean: state.cleanups.length,
    };
}

function undoAct(mark) {
    for (const record of state.reparents.splice(mark.rep).reverse()) {
        try {
            if (record.next && record.next.parentNode === record.parent) {
                record.parent.insertBefore(record.node, record.next);
            } else {
                record.parent.appendChild(record.node);
            }
        } catch { /* node already detached */ }
    }
    for (const node of state.injected.splice(mark.inj)) node.remove();
    state.tracks.length = mark.trk;
    state.localizedActs.length = mark.loc;
    for (const fn of state.cleanups.splice(mark.clean)) { try { fn(); } catch { /* noop */ } }
}

/* True when a clip/scroll container still fully contains its content. Works
   for overflow:clip stages because scrollHeight reports the overflow bounds. */
const fitsContainer = (box) => box.scrollHeight <= box.clientHeight + 1 && box.scrollWidth <= box.clientWidth + 1;

/* ---------- 1. fixed backdrop: hairline column grid, orbit, word glyphs ---------- */

const GLYPH_WORDS = ['hola', 'hello', 'ciao', 'salut', 'olá', 'namaste', 'cześć', 'привет'];

function buildBackdrop(main) {
    const backdrop = el('div', 'fx-backdrop');
    backdrop.setAttribute('aria-hidden', 'true');
    const grid = el('div', 'fx-bd-grid');
    const orbit = el('div', 'fx-bd-orbit');
    const glyphs = el('div', 'fx-bd-glyphs');
    const glyphEls = [];
    GLYPH_WORDS.forEach((word, i) => {
        const depth = 0.3 + ((i * 5) % 8) / 9;
        const g = el('span', 'fx-bd-glyph', word);
        g.style.left = `${(i * 29) % 88 + 4}%`;
        g.style.top = `${4 + ((i * 41) % 90)}%`;
        glyphs.appendChild(g);
        glyphEls.push({ node: g, depth });
    });
    backdrop.append(grid, orbit, glyphs);
    main.prepend(backdrop);
    trackInjected(backdrop);

    state.tracks.push({
        refresh() { rects.set(backdrop, { top: 0, height: 1 }); },
        update() {
            const y = state.lastY;
            setTransform(grid, `translate3d(${r1(-(y * 0.012) % 160)}px,0,0)`);
            setTransform(orbit, `translate3d(0,${r1(-y * 0.05)}px,0) rotate(${r1(y * 0.01)}deg)`);
            const loop = state.vh + 80;
            for (const glyph of glyphEls) {
                const yy = (((y * glyph.depth * 0.16) % loop) + loop) % loop;
                setTransform(glyph.node, `translate3d(0,${r1(yy - 80)}px,0)`);
            }
        },
    });
}

/* ---------- 2. reading progress hairline under the sticky nav ---------- */

function buildReadline(nav) {
    const line = el('span', 'fx-readline');
    line.setAttribute('aria-hidden', 'true');
    nav.appendChild(line);
    trackInjected(line);
    state.tracks.push({
        refresh() { state.docHeight = document.documentElement.scrollHeight; },
        update() {
            const max = Math.max(1, state.docHeight - state.vh);
            setTransform(line, `scaleX(${r3(clamp01(state.lastY / max))})`);
        },
    });
}

/* ---------- 3. hero: scroll-linked layer parallax + numeric count-ups ---------- */

function registerCountUp(numEl, duration, delay = 0) {
    const finalText = numEl.textContent.trim();
    if (!/^\d+$/.test(finalText)) return;
    const target = parseInt(finalText, 10);
    if (target <= 3) return;
    /* Every scheduled frame, timer and observer is owned by the entry so
       teardown can cancel it — a stale tick must never rewrite a node the
       unmount pass has already restored to its authored text. */
    const entry = { node: numEl, finalText, alive: true, raf: 0, timer: 0 };
    state.countups.push(entry);
    const run = () => {
        if (!entry.alive || !state.on) return;
        const started = performance.now();
        const tick = (now) => {
            if (!entry.alive || !state.on) return;
            const t = clamp01((now - started) / duration);
            numEl.textContent = String(Math.round(easeOut(t) * target));
            if (t < 1) entry.raf = requestAnimationFrame(tick);
            else { numEl.textContent = finalText; entry.raf = 0; }
        };
        entry.raf = requestAnimationFrame(tick);
    };
    if ('IntersectionObserver' in window) {
        const observer = new IntersectionObserver((entries) => {
            if (!entries.some((en) => en.isIntersecting)) return;
            observer.disconnect();
            if (entry.alive) entry.timer = window.setTimeout(run, delay);
        }, { threshold: 0.6 });
        observer.observe(numEl);
        state.cleanups.push(() => observer.disconnect());
    } else {
        entry.timer = window.setTimeout(run, delay);
    }
}

function buildHeroCounts() {
    document.querySelectorAll('.hero-2026 .stat-num').forEach((num) => registerCountUp(num, 1200));
    document.querySelectorAll('.blog-lead-facts dt').forEach((dt) => registerCountUp(dt, 900, 140));
}

function buildHeroKinetic() {
    const hero = document.querySelector('.hero-2026');
    if (!hero) return;
    const text = hero.querySelector('.hero-text');
    const visual = hero.querySelector('.hero-visual');
    const chatCard = hero.querySelector('.hero-chat-card');
    const stats = hero.querySelector('.hero-stats');

    const backplate = el('div', 'fx-hero-backplate',
        '<span class="fx-hero-ring"></span><span class="fx-hero-ring fx-hero-ring-dash"></span>');
    backplate.setAttribute('aria-hidden', 'true');
    if (visual) visual.prepend(backplate);
    trackInjected(backplate);

    /* Desktop and mobile get the same act with different weights: the phone
       keeps a lighter drift (shorter viewports, one-column hero) and its chat
       card has no CSS base offset to preserve. */
    const m = state.desktop
        ? { text: 0.08, visual: 0.05, chat: 0.02, dim: 0.9, stats: 28 }
        : { text: 0.045, visual: 0.032, chat: 0.035, dim: 1.25, stats: 18 };
    const chatBase = state.desktop ? '16px,' : '0px,';

    state.tracks.push({
        anchor: hero,
        refresh() { rects.set(hero, docRect(hero)); },
        update() {
            const y = state.lastY;
            const px = state.pointer.x;
            const py = state.pointer.y;
            if (text) {
                setTransform(text, `translate3d(0,${r1(-y * m.text)}px,0)`);
                setOpacity(text, String(r3(1 - clamp01(y / (state.vh * m.dim)) * 0.45)));
            }
            /* Pointer tilt only arms after a real pointermove, so load-time
               rects (and the rotator collision contracts) see identity. */
            if (visual) {
                setTransform(visual, state.pointer.live
                    ? `perspective(950px) rotateX(${r1(-py * 2.1)}deg) rotateY(${r1(px * 2.6)}deg) translate3d(${r1(px * -8)}px,${r1(y * m.visual)}px,0)`
                    : `translate3d(0,${r1(y * m.visual)}px,0)`);
            }
            if (chatCard) {
                setTransform(chatCard, state.pointer.live
                    ? `translate3d(${r1((state.desktop ? 16 : 0) + px * 6)}px,${r1((state.desktop ? 20 : 0) + y * m.chat + py * 5)}px,0)`
                    : `translate3d(${chatBase}${r1((state.desktop ? 20 : 0) + y * m.chat)}px,0)`);
            }
            if (backplate && state.pointer.live) {
                setTransform(backplate, `translate3d(${r1(px * 14)}px,${r1(py * 10)}px,0)`);
            }
            if (stats) {
                const p = clamp01(y / (state.vh * m.dim));
                setTransform(stats, `translate3d(0,${r1(easeOut(p) * m.stats)}px,0)`);
            }
        },
    });
}

/* ---------- 3b. fine-pointer depth: hero tilt + magnetic CTAs ---------- */

function buildPointerDepth() {
    if (!state.mqFine || !state.mqFine.matches) return;
    const hero = document.querySelector('.hero-2026');

    const onMove = (event) => {
        if (event.pointerType === 'touch') return;
        const p = state.pointer;
        p.tx = clamp01(event.clientX / Math.max(1, window.innerWidth)) * 2 - 1;
        p.ty = clamp01(event.clientY / Math.max(1, window.innerHeight)) * 2 - 1;
        if (!p.live && Math.abs(p.tx) < 0.02 && Math.abs(p.ty) < 0.02) return;
        p.live = true;
        onScroll();
    };
    /* Pointer activity clears when the pointer leaves the document, the
       window blurs or the tab hides — the tilt and magnetic layers then relax
       to rest instead of holding the last position forever. */
    const onRelease = () => {
        const p = state.pointer;
        p.tx = 0;
        p.ty = 0;
        p.live = false;
        onScroll();
    };
    const onVisibility = () => { if (document.hidden) onRelease(); };
    window.addEventListener('pointermove', onMove, { passive: true });
    document.addEventListener('pointerleave', onRelease);
    window.addEventListener('blur', onRelease);
    document.addEventListener('visibilitychange', onVisibility);
    state.cleanups.push(() => {
        window.removeEventListener('pointermove', onMove);
        document.removeEventListener('pointerleave', onRelease);
        window.removeEventListener('blur', onRelease);
        document.removeEventListener('visibilitychange', onVisibility);
    });
    if (!hero) return;

    /* Magnetic pull for the two conversion buttons. Centers are cached in
       document space at refresh; the frame loop converts via scrollY. */
    const magnets = [
        hero.querySelector('.cta-buttons .btn.primary'),
        document.querySelector('.final-cta .cta-buttons .btn.primary'),
    ].filter(Boolean).map((node) => ({ node, cx: 0, cy: 0, dx: 0, dy: 0, tx: 0, ty: 0 }));
    state.magnetics = magnets;
    state.tracks.push({
        refresh() {
            for (const mag of magnets) {
                const box = mag.node.getBoundingClientRect();
                mag.cx = box.left + window.scrollX + box.width / 2;
                mag.cy = box.top + window.scrollY + box.height / 2;
                mag.dx = 0;
                mag.dy = 0;
                mag.tx = 0;
                mag.ty = 0;
            }
        },
        update() {
            const p = state.pointer;
            const mx = (p.x + 1) / 2 * window.innerWidth;
            const my = (p.y + 1) / 2 * window.innerHeight;
            for (const mag of magnets) {
                const vx = mag.cx - window.scrollX;
                const vy = mag.cy - window.scrollY;
                const dist = Math.hypot(mx - vx, my - vy);
                const pull = p.live && dist < 150 ? 1 - dist / 150 : 0;
                mag.tx = (mx - vx) * 0.16 * pull;
                mag.ty = (my - vy) * 0.16 * pull;
                /* Activity is the remaining distance to the target, not the
                   offset from zero — a pointer parked near the button holds a
                   nonzero offset at rest and must not keep the loop alive. */
                if (mag.dx === mag.tx && mag.dy === mag.ty) continue;
                mag.dx = lerp(mag.dx, mag.tx, 0.2);
                mag.dy = lerp(mag.dy, mag.ty, 0.2);
                if (Math.abs(mag.dx - mag.tx) < 0.05) mag.dx = mag.tx;
                if (Math.abs(mag.dy - mag.ty) < 0.05) mag.dy = mag.ty;
                setTransform(mag.node, mag.dx || mag.dy
                    ? `translate3d(${r1(mag.dx)}px,${r1(mag.dy)}px,0)` : '');
            }
        },
    });
}

/* ---------- 4. living headlines: word-split reveals ---------- */

/* CJK headlines (zh/ja) carry no spaces, so a whitespace split would hand
   them a single token and no reveal at all. Spaceless CJK runs split per
   glyph instead, with CJK punctuation riding on the glyph before it. */
const CJK_CHAR = /[\u3040-\u30ff\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff]/;
const CJK_PUNCT = /[\u3000-\u303f\uff00-\uffef]/;

function splitCjkGlyphs(text) {
    const units = [];
    for (const ch of text) {
        if (units.length && CJK_PUNCT.test(ch)) units[units.length - 1] += ch;
        else units.push(ch);
    }
    return units;
}

/* Wrap word runs in reveal spans while leaving tags untouched, so locale
   strings carrying curated markup (howTitle's <em>) keep their styling.
   Original whitespace is re-emitted verbatim — no synthetic gaps appear
   around inline elements. */
function wrapWordsInHtml(html, cjk) {
    let wi = 0;
    const wrap = (unit) =>
        `<span class="fx-w"><span class="fx-wi" style="--wi:${Math.min(wi++, 16)}">${unit}</span></span>`;
    return html.split(/(<[^>]+>)/g).map((part) => {
        if (!part || part.startsWith('<') || !part.trim()) return part;
        return part.split(/(\s+)/).map((piece) => {
            if (!piece || /^\s+$/.test(piece)) return piece;
            const units = cjk && CJK_CHAR.test(piece) ? splitCjkGlyphs(piece) : [piece];
            return units.map(wrap).join('');
        }).join('');
    }).join('');
}

function splitWords(header) {
    if (header.dataset.fxSplit === 'true') return;
    const flat = header.textContent.replace(/\s+/g, ' ').trim();
    let tokens = flat.split(' ').filter(Boolean);
    let cjk = false;
    if (tokens.length < 2 && CJK_CHAR.test(flat)) {
        tokens = splitCjkGlyphs(flat.replace(/\s+/g, ''));
        cjk = true;
    }
    if (tokens.length < 2) return;
    header.dataset.fxSplit = 'true';
    header.dataset.fxText = flat;
    header.dataset.fxHtml = header.innerHTML;
    header.classList.add('fx-words');
    header.innerHTML = wrapWordsInHtml(header.innerHTML, cjk);
}

function buildWords(main) {
    main.querySelectorAll('.section-header h2, .final-cta h2, #free-banner h2').forEach((header) => {
        if (header.closest('.hero-2026') || header.closest('.seo-pathways')) return;
        splitWords(header);
        (header.closest('.section-header') || header).classList.add('fx-io');
    });
}

/* A locale switch rewrote data-i18n text nodes: re-split against the new
   text. The landing dictionaries apply asynchronously after mount, so both
   the split headers and the cloned scene labels need a refresh pass. */
function refreshLocalizedContent() {
    if (!state.on) return; /* a late timer after teardown must stay inert */
    document.querySelectorAll('.fx-words').forEach((header) => {
        if (header.querySelector('.fx-w')) {
            header.dataset.fxText = header.textContent.replace(/\s+/g, ' ').trim();
            return;
        }
        /* The locale pass rewrote the header (markup included): drop the
           stale restore snapshot and re-split against what's live now. */
        delete header.dataset.fxText;
        delete header.dataset.fxHtml;
        header.dataset.fxSplit = '';
        splitWords(header);
        header.classList.add('is-in');
    });
    for (const refresh of state.localizedActs) {
        try { refresh(); } catch { /* keep the rest of the pass alive */ }
    }
    refreshMeasures();
    onScroll();
}

/* ---------- 5. intersection reveals + stagger ---------- */

function buildReveals(main) {
    ['.bento-grid > .bento-card',
     '.ask-ai-grid > .ask-ai-card',
     '.blog-feature-grid > .blog-feature-card',
     '.faq-grid > .faq-item',
     '.comparison-grid > .comparison-col',
     '#app-snapshots .snapshot-card',
    ].forEach((selector) => {
        main.querySelectorAll(selector).forEach((node, i) => {
            node.classList.add('fx-io');
            node.style.setProperty('--io-i', String(i % 8));
        });
    });
    main.querySelectorAll('.section-header').forEach((node, i) => {
        node.classList.add('fx-io');
        node.style.setProperty('--io-i', String(i % 6));
        /* Editorial seam: an ink hairline that draws across the header's
           existing rule when the section enters, tying entries to one
           rhythm. Purely additive — the base border stays underneath. */
        const seam = el('span', 'fx-seam');
        seam.setAttribute('aria-hidden', 'true');
        node.appendChild(seam);
        trackInjected(seam);
    });
}

/* ---------- 6. people section: ken-burns drift inside the photo frames ---------- */

function buildPeople(main) {
    const section = main.querySelector('#people-practicing');
    if (!section) return;
    const pairs = [];
    section.querySelectorAll('.practice-image-card').forEach((card, i) => {
        const img = card.querySelector('img');
        if (img) pairs.push({ card, img, drift: i % 2 === 0 ? 1 : -1 });
    });
    if (!pairs.length) return;

    state.tracks.push({
        anchor: section,
        /* Per-card rects are cached here — progressCentered() reads only
           this map, so the frame loop stays layout-read free. */
        refresh() {
            rects.set(section, docRect(section));
            for (const pair of pairs) rects.set(pair.card, docRect(pair.card));
        },
        update() {
            for (const pair of pairs) {
                const wave = Math.sin(Math.PI * progressCentered(pair.card));
                setTransform(pair.img,
                    `translate3d(0,${r1(wave * pair.drift * 12)}px,0) scale(${r3(1 + wave * 0.06)})`);
                setTransform(pair.card, `rotate(${r1(wave * pair.drift * 0.35)}deg)`);
            }
        },
    });
}

/* ---------- 7. languages: the sixteen-worlds horizontal filmstrip ---------- */

function buildLanguagesAct(main) {
    const section = main.querySelector('#languages');
    const grid = section && section.querySelector('.lang-grid');
    const header = section && section.querySelector('.section-header');
    if (!section || !grid || grid.children.length < 4) return;

    const mark = actMark();
    const wrap = el('div', 'fx-hwrap');
    const stage = el('div', 'fx-hstage');
    const host = el('div', 'fx-hhost');
    const rail = el('div', 'fx-hrail',
        '<span class="fx-hrail-count"><b class="fx-hrail-i">01</b>/<span class="fx-hrail-n">16</span></span>'
        + '<span class="fx-hrail-track"><span class="fx-hrail-thumb"></span></span>');
    rail.setAttribute('aria-hidden', 'true');
    stage.append(host, rail);
    wrap.appendChild(stage);
    section.insertBefore(wrap, grid);
    trackInjected(wrap);
    /* The header travels into the pin: title + counter + rail read as one
       authored scene while the worlds slide past. reparent() records the
       original slot for teardown; the follow-up insert just orders it. */
    if (header) {
        reparent(header, stage);
        stage.insertBefore(header, stage.firstChild);
    }
    reparent(grid, host);

    const cards = Array.from(grid.children);
    const thumb = rail.querySelector('.fx-hrail-thumb');
    const indexEl = rail.querySelector('.fx-hrail-i');
    const totalEl = rail.querySelector('.fx-hrail-n');
    if (totalEl) totalEl.textContent = String(cards.length).padStart(2, '0');

    /* Content-fit gate: the pinned stage must hold the traveling header plus
       every card's localized copy without clipping. Only the vertical axis
       is checked — the track intentionally overflows horizontally, that is
       the filmstrip. Measured the moment the act exists (before the first
       paint of fx-on lands) — when it fails, the static grid stays as the
       reading surface. Re-checked on every refresh so long translations,
       text enlargement or a short resize degrade the same way. */
    const actFits = () => stage.scrollHeight <= stage.clientHeight + 1
        && cards.every((card) => card.scrollHeight <= card.clientHeight + 1);
    if (!actFits()) {
        undoAct(mark);
        state.skippedActs.add('languages');
        return;
    }
    state.skippedActs.delete('languages');

    /* Keyboard readers tab through all sixteen link cards. While the strip is
       pinned, focusing a card re-frames the act so the card is centered —
       focus order itself never depends on the choreography. */
    let travelPx = 0;
    let pinTravel = 0;
    let dirFactor = 1;
    const onFocusIn = (event) => {
        const card = event.target.closest && event.target.closest('.lang-card');
        if (!card || !host.contains(card) || !travelPx || !pinTravel) return;
        const wrapRect = rects.get(wrap);
        if (!wrapRect) return;
        const span = pinTravel;
        if (span <= 1) return;
        const y = window.scrollY;
        if (y + state.vh <= wrapRect.top || y >= wrapRect.top + wrapRect.height) return;
        const cardRect = card.getBoundingClientRect();
        const dx = window.innerWidth / 2 - (cardRect.left + cardRect.width / 2);
        const dy = -dirFactor * dx * span / travelPx;
        const targetY = Math.min(wrapRect.top + span, Math.max(wrapRect.top, y + dy));
        if (Math.abs(targetY - y) >= 1) {
            /* Keyboard focus jumps instantly (platform convention) even while
               the page-level scroll-behavior is smooth for anchors. */
            const root = document.documentElement;
            const prev = root.style.scrollBehavior;
            root.style.scrollBehavior = 'auto';
            window.scrollTo(0, targetY);
            root.style.scrollBehavior = prev;
        }
    };
    stage.addEventListener('focusin', onFocusIn);
    state.cleanups.push(() => stage.removeEventListener('focusin', onFocusIn));

    /* Track geometry is cached at refresh — the pinned frame loop never
       reads scrollWidth/clientWidth (forced layout). dir is re-read there
       too: switching to Arabic flips it without a remount. Pacing decouples
       the two ranges: the strip always traverses its FULL width (so every
       card becomes reachable), while the pin dwell is a fraction of that —
       the journey simply moves faster per scroll pixel instead of padding
       the page. */
    state.tracks.push({
        anchor: wrap,
        checkFit: actFits,
        refresh() {
            dirFactor = document.documentElement.dir === 'rtl' ? -1 : 1;
            travelPx = Math.max(0, grid.scrollWidth - host.clientWidth);
            pinTravel = travelPx * 0.75;
            rects.set(section, docRect(section));
            wrap.style.height = `${Math.round(state.vh + pinTravel)}px`;
            rects.set(wrap, docRect(wrap));
        },
        update() {
            const p = progressPin(wrap);
            setTransform(grid, `translate3d(${r1(dirFactor * -p * travelPx)}px,0,0)`);
            /* Attention sweeps the track in card units; cards near it lift,
               scale and fully light, distant ones settle back and dim. */
            const attn = p * (cards.length - 1);
            cards.forEach((card, i) => {
                const d = Math.abs(attn - (i + 0.5));
                const near = clamp01(1 - d / 2.4);
                const wave = Math.sin(Math.PI * clamp01(1 - d / 1.7));
                setTransform(card,
                    `translate3d(0,${r1(wave * (i % 2 ? 10 : -10))}px,0) rotate(${r1(wave * (i % 2 ? -0.5 : 0.5))}deg) scale(${r3(1 + near * 0.045)})`);
                setOpacity(card, String(r3(0.8 + near * 0.2)));
            });
            /* The thumb parks on the inline-start edge, so in RTL it must
               travel negative to stay inside the track. */
            if (thumb) setTransform(thumb, `translate3d(${r1(dirFactor * p * 134)}px,0,0)`);
            const idx = Math.min(cards.length, Math.floor(p * cards.length) + 1);
            if (idx !== state.langIndex) {
                state.langIndex = idx;
                if (indexEl) indexEl.textContent = String(idx).padStart(2, '0');
            }
        },
    });
}

/* ---------- 8. how-it-works: sticky scene switcher (3 steps, 3 scenes) ---------- */

function buildHowScenes(main) {
    const section = main.querySelector('#how-it-works');
    const grid = section && section.querySelector('.bento-grid');
    if (!section || !grid) return;
    const stepCards = Array.from(grid.children).slice(0, 3);
    if (stepCards.length < 3) return;
    const mark = actMark();

    /* Localized copy cloned from the living DOM — no new locale strings. */
    const chips = Array.from(grid.querySelectorAll('.bento-mock .chip'))
        .map((chip) => (chip.textContent || '').trim().replace(/</g, '&lt;')).filter(Boolean).slice(0, 4);
    const chatLines = Array.from(document.querySelectorAll('.hero-2026 .chat-bubble p'))
        .map((p) => (p.textContent || '').trim().replace(/</g, '&lt;')).filter((t) => t.length > 2).slice(0, 3);
    const chipHtml = (chips.length ? chips : ['01', '02', '03', '04'])
        .map((label, i) => `<span class="fx-chip" style="--chip-i:${i}"><i class="fx-chip-dot"></i><span class="fx-chip-label">${label}</span></span>`).join('');
    const chatHtml = (chatLines.length ? chatLines : ['…', '…', '…'])
        .map((line, i) => `<div class="fx-cb fx-cb-${i % 2 ? 'r' : 'l'}"><span>${line}</span></div>`).join('');

    const wrap = el('div', 'fx-act-scenes',
        `<div class="fx-scenes-pin">
            <div class="fx-steps"></div>
            <div class="fx-stage" aria-hidden="true">
                <div class="fx-scene fx-scene-goal">
                    <div class="fx-frame-head"><span class="fx-mono">01</span><span class="fx-frame-line"></span></div>
                    <div class="fx-chiprow">${chipHtml}</div>
                    <div class="fx-goal-progress"><i></i><i></i><i></i><i></i></div>
                    <svg viewBox="0 0 24 24" aria-hidden="true"><path class="fx-draw-check" d="M4 14 l5 5 L20 6"/></svg>
                </div>
                <div class="fx-scene fx-scene-chat">
                    <div class="fx-frame-head"><span class="fx-mono">02</span><span class="fx-frame-line"></span></div>
                    ${chatHtml}
                    <div class="fx-wave"><i></i><i></i><i></i><i></i><i></i></div>
                </div>
                <div class="fx-scene fx-scene-ring">
                    <svg viewBox="0 0 120 120" aria-hidden="true">
                        <circle class="fx-ring-bg" cx="60" cy="60" r="50"/>
                        <circle class="fx-ring-fg" cx="60" cy="60" r="50"/>
                        <text class="fx-ring-num" x="60" y="58" text-anchor="middle">0%</text>
                        <text class="fx-ring-cap" x="60" y="74" text-anchor="middle">A0 - C2</text>
                    </svg>
                    <div class="fx-bars"><i></i><i></i><i></i><i></i><i></i></div>
                    <div class="fx-streak"><i></i><i></i><i></i><i></i><i></i><i></i><i></i></div>
                </div>
            </div>
        </div>`);
    section.insertBefore(wrap, grid);
    trackInjected(wrap);
    const steps = wrap.querySelector('.fx-steps');
    const pin = wrap.querySelector('.fx-scenes-pin');
    stepCards.forEach((card) => {
        card.classList.add('fx-step');
        reparent(card, steps);
    });

    /* Content-fit gate, same contract as the filmstrip: the pin must hold the
       three step cards and every scene its localized copy. A short viewport,
       a long translation or enlarged text falls back to the authored bento
       grid instead of clipping or shrinking the copy to fit the animation. */
    const actFits = () => {
        if (!pin || !document.body.contains(wrap)) return false;
        if (Math.max(steps.offsetHeight, wrap.querySelector('.fx-stage').offsetHeight) > pin.clientHeight + 1) return false;
        return wrap.querySelectorAll('.fx-scene').length === 3
            && [...wrap.querySelectorAll('.fx-scene')].every(fitsContainer);
    };
    if (!actFits()) {
        undoAct(mark);
        stepCards.forEach((card) => card.classList.remove('fx-step', 'is-live'));
        state.skippedActs.add('how');
        return;
    }
    state.skippedActs.delete('how');

    /* Async locale dictionaries rewrite the cloned sources after mount. The
       step cards now live inside .fx-steps, so read the live chips there. */
    const chipNodes = Array.from(wrap.querySelectorAll('.fx-chip-label'));
    const lineNodes = Array.from(wrap.querySelectorAll('.fx-cb > span'));
    state.localizedActs.push(() => {
        const freshChips = Array.from(steps.querySelectorAll('.bento-mock .chip'))
            .map((chip) => (chip.textContent || '').trim()).filter(Boolean);
        chipNodes.forEach((node, i) => {
            if (freshChips[i] != null && node.textContent !== freshChips[i]) {
                node.textContent = freshChips[i];
            }
        });
        const freshLines = Array.from(document.querySelectorAll('.hero-2026 .chat-bubble p'))
            .map((p) => (p.textContent || '').trim()).filter((t) => t.length > 2);
        lineNodes.forEach((node, i) => {
            if (freshLines[i] != null && node.textContent !== freshLines[i]) {
                node.textContent = freshLines[i];
            }
        });
    });

    const ringFg = wrap.querySelector('.fx-ring-fg');
    const ringNum = wrap.querySelector('.fx-ring-num');
    const circumference = 2 * Math.PI * 50;
    if (ringFg) ringFg.style.strokeDasharray = String(circumference);
    const scenes = Array.from(wrap.querySelectorAll('.fx-scene'));

    state.tracks.push({
        anchor: wrap,
        checkFit: actFits,
        refresh() {
            rects.set(section, docRect(section));
            rects.set(wrap, docRect(wrap));
        },
        update() {
            const p = progressPin(wrap);
            /* One CSS custom property channels act progress to the spine
               fill (landing.css), instead of per-node style writes. */
            const pMilli = Math.round(p * 1000);
            if (pMilli !== state.spineP) {
                state.spineP = pMilli;
                wrap.style.setProperty('--fx-p', (pMilli / 1000).toFixed(3));
            }
            const idx = Math.min(2, Math.floor(p * 3));
            if (idx !== state.howState) {
                state.howState = idx;
                stepCards.forEach((card, i) => card.classList.toggle('is-live', i === idx));
                scenes.forEach((scene, i) => scene.classList.toggle('is-live', i === idx));
            }
            const local = clamp01(p * 3 - 2);
            if (ringFg) ringFg.style.strokeDashoffset = String(r1(circumference * (1 - local)));
            if (ringNum) {
                const label = `${Math.round(easeOut(local) * 100)}%`;
                if (ringNum.textContent !== label) ringNum.textContent = label;
            }
        },
    });
}

/* ---------- 9. difference: opposing columns + dual battery meter ---------- */

function buildDifference(main) {
    const section = main.querySelector('#difference');
    const grid = section && section.querySelector('.comparison-grid');
    const header = section && section.querySelector('.section-header');
    if (!section || !grid || !header) return;

    const esc = (t) => t.replace(/</g, '&lt;');
    const tagOld = esc((grid.querySelector('.comparison-old .comparison-col-tag') || {}).textContent || '—');
    const tagNew = esc((grid.querySelector('.comparison-new-tag') || {}).textContent || '—');
    const rows = Array.from(grid.querySelectorAll('.comparison-list li'));
    const segs = (n) => '<i class="fx-seg"></i>'.repeat(n);

    const meter = el('div', 'fx-meter', `
        <div class="fx-meter-cell fx-meter-old">
            <span class="fx-meter-label">${tagOld}</span>${segs(8)}<span class="fx-meter-num">100</span>
        </div>
        <div class="fx-meter-cell fx-meter-new">
            <span class="fx-meter-label">${tagNew}</span>${segs(10)}<span class="fx-meter-num">20</span>
        </div>`.replace(/\s+/g, ' '));
    meter.setAttribute('aria-hidden', 'true');
    header.after(meter);
    trackInjected(meter);

    const segsOld = Array.from(meter.querySelectorAll('.fx-meter-old .fx-seg'));
    const segsNew = Array.from(meter.querySelectorAll('.fx-meter-new .fx-seg'));
    const numOld = meter.querySelector('.fx-meter-old .fx-meter-num');
    const numNew = meter.querySelector('.fx-meter-new .fx-meter-num');
    const labelOld = meter.querySelector('.fx-meter-old .fx-meter-label');
    const labelNew = meter.querySelector('.fx-meter-new .fx-meter-label');

    state.localizedActs.push(() => {
        const freshOld = (grid.querySelector('.comparison-old .comparison-col-tag') || {}).textContent;
        const freshNew = (grid.querySelector('.comparison-new-tag') || {}).textContent;
        if (freshOld && labelOld.textContent !== freshOld.trim()) labelOld.textContent = freshOld.trim();
        if (freshNew && labelNew.textContent !== freshNew.trim()) labelNew.textContent = freshNew.trim();
    });

    state.tracks.push({
        anchor: section,
        refresh() { rects.set(section, docRect(section)); },
        update() {
            const p = progressCentered(section);
            rows.forEach((row, i) => {
                row.classList.toggle('fx-lit', p > (i + 0.6) / (rows.length + 1.2));
            });
            const oldCount = Math.max(1, Math.round(8 - clamp01(p * 1.2) * 7));
            const newCount = Math.min(10, Math.round(1 + clamp01(p * 1.2) * 9));
            const quant = oldCount * 100 + newCount;
            if (quant !== state.meterQuant) {
                state.meterQuant = quant;
                segsOld.forEach((seg, i) => seg.classList.toggle('on', i < oldCount));
                segsNew.forEach((seg, i) => seg.classList.toggle('on', i < newCount));
                if (numOld) numOld.textContent = String(Math.round((oldCount / 8) * 100));
                if (numNew) numNew.textContent = String(newCount * 10);
            }
        },
    });
}

/* ---------- 10. personas drift, free-banner scale, snapshots + blog drift ---------- */

function buildDriftActs(main) {
    const personas = main.querySelector('#personas');
    const personaCards = personas ? Array.from(personas.querySelectorAll('.personas-grid > .persona-card')) : [];
    if (personas && personaCards.length) {
        state.tracks.push({
            anchor: personas,
            refresh() {
                rects.set(personas, docRect(personas));
                for (const card of personaCards) rects.set(card, docRect(card));
            },
            update() {
                personaCards.forEach((card, i) => {
                    const wave = Math.sin(Math.PI * progressCentered(card));
                    /* Horizontal sway only where the grid has side margin to
                       absorb it; phones keep a vertical bob so a full-width
                       card can never nudge the page sideways. */
                    if (state.desktop) {
                        setTransform(card,
                            `translate3d(${r1(wave * (i % 2 ? 16 : -16))}px,0,0) rotate(${r1(wave * (i % 2 ? -0.8 : 0.8))}deg)`);
                    } else {
                        setTransform(card,
                            `translate3d(0,${r1(wave * (i % 2 ? 7 : -7))}px,0) rotate(${r1(wave * (i % 2 ? -0.5 : 0.5))}deg)`);
                    }
                });
            },
        });
    }

    const banner = main.querySelector('#free-banner');
    const bannerTitle = banner && banner.querySelector('h2');
    if (banner && bannerTitle) {
        state.tracks.push({
            anchor: banner,
            refresh() { rects.set(banner, docRect(banner)); },
            update() {
                setTransform(bannerTitle, `scale(${r3(lerp(0.96, 1.03, easeOut(progressCentered(banner))))}`);
            },
        });
    }

    /* Snapshot cards float on a slight vertical wave (no ken-burns inside:
       the screenshots must stay uncropped). */
    const snapshots = main.querySelector('#app-snapshots');
    const snapCards = snapshots ? Array.from(snapshots.querySelectorAll('.snapshot-card')) : [];
    if (snapshots && snapCards.length) {
        state.tracks.push({
            anchor: snapshots,
            refresh() {
                rects.set(snapshots, docRect(snapshots));
                for (const card of snapCards) rects.set(card, docRect(card));
            },
            update() {
                snapCards.forEach((card, i) => {
                    const wave = Math.sin(Math.PI * progressCentered(card));
                    setTransform(card, `translate3d(0,${r1(wave * (i % 2 ? 7 : -7))}px,0)`);
                });
            },
        });
    }

    /* Ken-burns drift inside blog thumbnails only — transforms never change
       layout boxes, so the landingBlogMetric rect contract holds. */
    const blog = main.querySelector('#blog');
    const thumbs = blog ? Array.from(blog.querySelectorAll('.blog-feature-card .blog-feature-thumb')) : [];
    if (blog && thumbs.length) {
        state.tracks.push({
            anchor: blog,
            refresh() {
                rects.set(blog, docRect(blog));
                for (const thumb of thumbs) {
                    const card = thumb.closest('.blog-feature-card');
                    if (card) rects.set(card, docRect(card));
                }
            },
            update() {
                thumbs.forEach((img, i) => {
                    const card = img.closest('.blog-feature-card');
                    const wave = Math.sin(Math.PI * (card ? progressCentered(card) : 0));
                    setTransform(img, `translate3d(0,${r1(wave * (i % 2 ? 9 : -9))}px,0)`);
                });
            },
        });
    }
}

/* ---------- 11. final CTA: nested infinite-zoom tunnel ---------- */

function buildFinalZoom(main) {
    const section = main.querySelector('.final-cta');
    const container = section && section.querySelector('.cta-container');
    if (!section || !container) return;
    const echo = ((section.querySelector('h2') || {}).textContent || 'HablaYa').replace(/\s+/g, ' ').trim();

    const zoom = el('div', 'fx-zoom', `
        <div class="fx-zl"><div class="fx-zl-core fx-zl-mark">
            <svg viewBox="0 0 100 92" aria-hidden="true">
                <path d="M18 10 h64 a10 10 0 0 1 10 10 v34 a10 10 0 0 1 -10 10 H46 l-14 14 V64 H18 a10 10 0 0 1 -10 -10 V20 a10 10 0 0 1 10 -10 Z"/>
                <circle cx="36" cy="32" r="3.6" class="fx-fill"/><circle cx="52" cy="32" r="3.6" class="fx-fill"/><circle cx="68" cy="32" r="3.6" class="fx-fill"/>
                <path d="M30 46 h40"/>
            </svg>
        </div></div>
        <div class="fx-zl"><div class="fx-zl-core fx-zl-echo" style="font-size:clamp(22px,2.6vw,34px)">${echo}</div></div>
        <div class="fx-zl"><div class="fx-zl-core fx-zl-globe">
            <svg viewBox="0 0 100 100" aria-hidden="true">
                <circle cx="50" cy="50" r="44"/><ellipse cx="50" cy="50" rx="20" ry="44"/><ellipse cx="50" cy="50" rx="35" ry="44"/>
                <path d="M6 50 h88 M12 28 h76 M12 72 h76"/>
            </svg>
        </div></div>
        <div class="fx-zl"><div class="fx-zl-core fx-zl-brackets"><i></i><i></i><i></i><i></i></div></div>
        <div class="fx-zl"><div class="fx-zl-core fx-zl-echo" style="font-size:clamp(46px,5.6vw,72px)">${echo}</div></div>`);
    zoom.setAttribute('aria-hidden', 'true');
    section.prepend(zoom);
    trackInjected(zoom);

    /* The destination assembles in stages: eyebrow → support link → copy →
       button → fineprint, mirroring the word reveal above them. */
    const staged = container.querySelectorAll('.final-eyebrow, .final-support-inline, .cta-buttons, .cta-finepoint, :scope > p:not(.cta-finepoint)');
    staged.forEach((node, i) => {
        node.classList.add('fx-io');
        node.style.setProperty('--io-i', String(i + 1));
    });

    const echoNodes = Array.from(zoom.querySelectorAll('.fx-zl-echo'));
    const headline = section.querySelector('h2');
    state.localizedActs.push(() => {
        const fresh = ((headline || {}).textContent || '').replace(/\s+/g, ' ').trim();
        echoNodes.forEach((node) => { if (fresh && node.textContent !== fresh) node.textContent = fresh; });
    });

    const layers = Array.from(zoom.children);
    const COUNT = layers.length;

    state.tracks.push({
        anchor: section,
        refresh() { rects.set(section, docRect(section)); },
        update() {
            const zp = clamp01((progressPin(section) - 0.04) / 0.8);
            layers.forEach((layer, i) => {
                const frac = clamp01(zp * COUNT - i);
                const scale = lerp(0.12, 2.8, easeOut(frac));
                const fade = frac <= 0 || frac >= 1 ? 0 : 1 - Math.abs(frac * 2 - 1) * 0.92;
                setTransform(layer, `translate3d(-50%,-50%,0) scale(${r3(scale)})`);
                setOpacity(layer, String(r3(clamp01(fade))));
            });
            const settle = easeOut(clamp01((zp - 0.52) / 0.48));
            setTransform(container, `scale(${r3(lerp(0.96, 1, settle))})`);
        },
    });
}

/* ---------- 12. logo → world companion (wide screens, CSS-gated) ---------- */

const COMPANION_SECTIONS = ['.hero-2026', '#how-it-works', '#languages', '#difference', '#blog', '.final-cta'];
const COMPANION_SHAPES = [
    '<path d="M14 8 h52 a8 8 0 0 1 8 8 v26 a8 8 0 0 1 -8 8 H38 l-12 12 V50 H14 a8 8 0 0 1 -8 -8 V16 a8 8 0 0 1 8 -8 Z"/>',
    '<rect x="6" y="8" width="46" height="30" rx="7"/><rect x="30" y="30" width="46" height="30" rx="7"/>',
    '<circle cx="26" cy="26" r="21"/><ellipse cx="26" cy="26" rx="9" ry="21"/><path d="M5 26 h42 M9 14 h34 M9 38 h34"/>',
    '<path d="M26 4 v44 M4 26 h44 M10 10 l32 32 M42 10 l-32 32"/>',
];

function buildCompanion() {
    const nav = document.querySelector('#app-container .main-nav');
    if (!nav) return;
    const companion = el('div', 'fx-companion',
        COMPANION_SHAPES.map(() => '<span class="fx-cshape"></span>').join(''));
    companion.setAttribute('aria-hidden', 'true');
    Array.from(companion.children).forEach((holder, i) => {
        holder.innerHTML = `<svg viewBox="0 0 ${i === 1 ? '82 70' : '52 52'}" aria-hidden="true">${COMPANION_SHAPES[i]}</svg>`;
    });
    nav.parentNode.insertBefore(companion, nav);
    trackInjected(companion);

    const shapeEls = Array.from(companion.children);
    state.sections = COMPANION_SECTIONS.map((sel) => document.querySelector(sel)).filter(Boolean);

    state.tracks.push({
        refresh() { state.sections.forEach((sec) => rects.set(sec, docRect(sec))); },
        update() {
            const mid = state.lastY + state.vh / 2;
            let active = 0;
            state.sections.forEach((sec, i) => {
                const r = rects.get(sec);
                if (r && mid >= r.top) active = i;
            });
            if (active !== state.companionState) {
                state.companionState = active;
                shapeEls.forEach((shape, i) => shape.classList.toggle('is-live', i === active % shapeEls.length));
            }
        },
    });
}

/* ---------- 13. lifecycle: measure pass, rAF loop, teardown ---------- */

function refreshMeasures() {
    state.vh = window.innerHeight;
    for (const track of state.tracks) track.refresh();
    state.lastY = -1; /* force the next frame to run */
    verifyActFit();
}

/* A pinned act whose content outgrew its stage (locale switch, text
   enlargement, resize) degrades to the static layout via a clean remount:
   the builders re-measure and simply skip whatever no longer fits. */
function verifyActFit() {
    if (state.remountPending) return;
    for (const track of state.tracks) {
        if (!track.checkFit) continue;
        let ok = true;
        try { ok = track.checkFit(); } catch { ok = false; }
        if (!ok) {
            state.remountPending = true;
            window.setTimeout(() => {
                state.remountPending = false;
                unmountLandingScrollFx();
                mountLandingScrollFx();
            }, 0);
            return;
        }
    }
}

function frame() {
    state.ticking = false;
    const intro = state.introNode;
    if (intro && (!intro.hidden || intro.style.display === 'flex')) {
        state.raf = 0;
        return;
    }
    const y = window.scrollY;

    /* Pointer depth eases toward its target and keeps the loop alive only
       while a real distance remains: the ease is quick and snaps under a
       threshold that is invisible in tilt degrees, so a stationary pointer
       means a settled, stopped loop. */
    const p = state.pointer;
    let pointerBusy = false;
    if (p.live || p.x !== 0 || p.y !== 0) {
        p.x = lerp(p.x, p.tx, 0.16);
        p.y = lerp(p.y, p.ty, 0.16);
        if (Math.abs(p.x - p.tx) < 0.01 && Math.abs(p.y - p.ty) < 0.01) {
            p.x = p.tx;
            p.y = p.ty;
        }
        pointerBusy = p.x !== p.tx || p.y !== p.ty;
    }

    const scrolled = y !== state.lastY;
    const magnetBusy = state.magnetics.some((mag) => mag.dx !== mag.tx || mag.dy !== mag.ty);

    state.lastY = y;
    if (!scrolled && !pointerBusy && !magnetBusy) {
        state.raf = 0;
        return;
    }
    for (const track of state.tracks) {
        if (!track.anchor || nearViewport(track.anchor)) {
            try {
                track.update();
            } catch { /* one bad act never stops the rest */ }
        }
    }
    if (pointerBusy || magnetBusy) {
        state.ticking = true;
        state.raf = requestAnimationFrame(frame);
    }
}

function onScroll() {
    if (state.ticking) return;
    state.ticking = true;
    state.raf = requestAnimationFrame(frame);
}

function onResize() {
    window.clearTimeout(state.resizeTimer);
    state.resizeTimer = window.setTimeout(() => {
        const desktop = state.mqDesktop ? state.mqDesktop.matches : true;
        if (desktop !== state.desktop) {
            /* Rebuild for the new form factor — mobile and desktop carry
               their own act sets. Height-only changes flow through
               refreshMeasures → verifyActFit, which remounts when a built
               pinned act stops fitting. */
            unmountLandingScrollFx();
            mountLandingScrollFx();
            return;
        }
        refreshMeasures();
        onScroll();
        /* An act skipped at a smaller size earns its scene back when the
           viewport grows again (devtools closed, rotation). Resize-driven
           only: locale mutations also rewrite the DOM, so regrowing there
           would feed the copy observer and loop. */
        if (state.desktop && state.skippedActs.size && !state.remountPending) {
            state.remountPending = true;
            window.setTimeout(() => {
                state.remountPending = false;
                unmountLandingScrollFx();
                mountLandingScrollFx();
            }, 0);
        }
    }, 220);
}

/* Live preference flips own the module's lifetime: `reduce` tears everything
   down to the authored DOM immediately (the CSS safety nets alone would hide
   the pinned wrappers' reparented content instead of restoring it), and a
   flip back to allowed motion remounts through the same guarded entry. */
function onMotionPreference(change) {
    if (change.matches) unmountLandingScrollFx();
    else mountLandingScrollFx();
}

function teardown() {
    cancelAnimationFrame(state.raf);
    window.clearTimeout(state.fallbackTimer);
    window.clearTimeout(state.resizeTimer);
    window.clearTimeout(state.langTimer);
    window.clearTimeout(state.lateTimer);
    window.removeEventListener('scroll', onScroll);
    window.removeEventListener('resize', onResize);
    if (state.io) state.io.disconnect();
    /* Cancel every deferred callback before restoring the DOM: count-up
       frames, delayed reveals and pending observers must never write into
       content that unmount has already put back. */
    for (const count of state.countups) {
        count.alive = false;
        cancelAnimationFrame(count.raf);
        window.clearTimeout(count.timer);
    }
    state.cleanups.forEach((fn) => { try { fn(); } catch { /* noop */ } });
    if (state.langObserver) state.langObserver.disconnect();
    if (state.copyObserver) state.copyObserver.disconnect();
    if (state.mqDesktop) state.mqDesktop.removeEventListener?.('change', onResize);
    if (state.mqMotion) state.mqMotion.removeEventListener?.('change', onMotionPreference);

    /* Restore reparented nodes first; recorded neighbors preserve order. */
    for (const record of state.reparents.slice().reverse()) {
        try {
            if (record.next && record.next.parentNode === record.parent) {
                record.parent.insertBefore(record.node, record.next);
            } else {
                record.parent.appendChild(record.node);
            }
        } catch { /* node already detached */ }
    }
    for (const node of state.injected) node.remove();
    document.querySelectorAll('.fx-step').forEach((node) => node.classList.remove('fx-step', 'is-live'));
    document.querySelectorAll('.fx-words').forEach((header) => {
        /* fxHtml restores the exact pre-split markup (em/strong included);
           fxText is the legacy fallback for splits made before it existed. */
        if (header.dataset.fxHtml) header.innerHTML = header.dataset.fxHtml;
        else if (header.dataset.fxText) header.textContent = header.dataset.fxText;
        header.classList.remove('fx-words');
        header.dataset.fxSplit = '';
        delete header.dataset.fxHtml;
        delete header.dataset.fxText;
    });
    document.querySelectorAll('.fx-io, .is-in, .fx-lit').forEach((node) => {
        node.classList.remove('fx-io', 'is-in', 'fx-lit');
        node.style.removeProperty('--io-i');
    });
    for (const node of state.kinetic) {
        node.style.transform = '';
        node.style.opacity = '';
        delete node.dataset.fxLastT;
        delete node.dataset.fxLastO;
    }
    for (const count of state.countups) {
        if (count.node.textContent !== count.finalText) count.node.textContent = count.finalText;
    }
    document.body.classList.remove('fx-on');

    state.tracks.length = 0;
    state.injected.length = 0;
    state.reparents.length = 0;
    state.countups.length = 0;
    state.cleanups = [];
    state.sections = [];
    state.localizedActs = [];
    state.skippedActs.clear();
    state.magnetics = [];
    state.copyObserver = null;
    state.kinetic.clear();
    state.on = false;
    state.ticking = false;
    state.howState = -1;
    state.companionState = -1;
    state.langIndex = -1;
    state.meterQuant = -1;
    state.spineP = -1;
    state.lastY = -1;
    state.lastFrameY = -1;
    state.docHeight = 0;
    state.remountPending = false;
    state.pointer.x = 0;
    state.pointer.y = 0;
    state.pointer.tx = 0;
    state.pointer.ty = 0;
    state.pointer.live = false;
    state.introNode = null;
    state.mqFine = null;
    state.io = null;
    state.langObserver = null;
    state.mqMotion = null;
}

/* ---------- boot ---------- */

function boot() {
    const main = document.getElementById('main-content');
    const nav = document.querySelector('#app-container .main-nav');
    if (!main || !nav) return false;

    state.desktop = state.mqDesktop.matches;
    state.introNode = document.getElementById('intro-page');

    buildBackdrop(main);
    buildReadline(nav);
    buildHeroCounts();
    buildWords(main);
    buildReveals(main);
    buildPeople(main);
    buildHeroKinetic();
    /* Arm the master class before the pinned acts build: their content-fit
       gates must measure real (displayed) geometry, and nothing paints until
       this synchronous task finishes. A later throw still rolls everything
       back through teardown(). */
    document.body.classList.add('fx-on');
    if (state.desktop) {
        buildLanguagesAct(main);
        buildHowScenes(main);
        buildDifference(main);
        buildFinalZoom(main);
        buildCompanion();
        buildPointerDepth();
    }
    buildDriftActs(main);

    /* Reveal observer flips .fx-io to .is-in once, near the fold. */
    if ('IntersectionObserver' in window) {
        state.io = new IntersectionObserver((entries) => {
            for (const entry of entries) {
                if (!entry.isIntersecting) continue;
                entry.target.classList.add('is-in');
                state.io.unobserve(entry.target);
            }
        }, { rootMargin: '0px 0px -10% 0px', threshold: 0.12 });
        document.querySelectorAll('.fx-io').forEach((node) => state.io.observe(node));
    } else {
        document.querySelectorAll('.fx-io').forEach((node) => node.classList.add('is-in'));
    }

    refreshMeasures();

    window.addEventListener('scroll', onScroll, { passive: true });
    window.addEventListener('resize', onResize);
    state.mqDesktop.addEventListener?.('change', onResize);
    /* A preference flip while the page is open must never leave the pinned
       wrappers' reparented content stranded behind the reduce CSS nets. */
    state.mqMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
    if (state.mqMotion.addEventListener) state.mqMotion.addEventListener('change', onMotionPreference);
    else if (state.mqMotion.addListener) state.mqMotion.addListener((e) => onMotionPreference(e));
    if (document.fonts && document.fonts.ready) {
        document.fonts.ready.then(() => {
            if (!state.on) return;
            refreshMeasures();
            onScroll();
        }).catch(() => {});
    }
    if (document.readyState !== 'complete') {
        window.addEventListener('load', () => {
            if (!state.on) return;
            refreshMeasures();
            onScroll();
        }, { once: true });
    }

    /* The compact landing dictionaries land asynchronously and rewrite
       data-i18n text nodes after mount (both on load and on locale switch).
       Watch the copy itself, debounce, then re-split words and re-clone the
       scene labels so every FX string stays in the active locale. Rewrites
       the FX layer itself performs — count-up numerals and injected scene
       labels — are filtered out so they cannot retrigger this pass. */
    const FX_OWNED = '.fx-backdrop,.fx-hero-backplate,.fx-hwrap,.fx-act-scenes,.fx-meter,.fx-zoom,.fx-companion';
    const isFxOwnedMutation = (mutation) => {
        const target = mutation.target;
        if (!target || target.nodeType !== 1) return false;
        return !!(target.closest(FX_OWNED) || target.matches('.stat-num,.blog-lead-facts dt'));
    };
    const scheduleLocalizedRefresh = () => {
        window.clearTimeout(state.langTimer);
        state.langTimer = window.setTimeout(refreshLocalizedContent, 220);
    };
    state.langObserver = new MutationObserver(scheduleLocalizedRefresh);
    state.langObserver.observe(document.documentElement, { attributes: true, attributeFilter: ['data-lang'] });
    state.copyObserver = new MutationObserver((mutations) => {
        if (mutations.some((mutation) => !isFxOwnedMutation(mutation))) scheduleLocalizedRefresh();
    });
    state.copyObserver.observe(main, { childList: true, subtree: true, characterData: true });

    /* Safety net for the async dictionary pass and any observer hiccup:
       refresh once late, and never leave content pre-reveal. Both timers are
       cancelled on teardown so they cannot touch restored content. */
    state.lateTimer = window.setTimeout(refreshLocalizedContent, 1600);
    state.fallbackTimer = window.setTimeout(() => {
        if (!state.on) return;
        document.querySelectorAll('.fx-io, .fx-words').forEach((node) => node.classList.add('is-in'));
    }, 5000);

    onScroll();
    return true;
}

export function mountLandingScrollFx() {
    if (state.on) return false;
    if (!document.body || document.body.id !== 'landing-home') return false;
    if (window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches) return false;
    state.mqDesktop = window.matchMedia('(min-width: 900px)');
    state.mqFine = window.matchMedia('(hover: hover) and (pointer: fine)');
    let ok = false;
    try {
        ok = boot();
    } catch (err) {
        ok = false;
        if (typeof console !== 'undefined' && window.__habla_debug) {
            console.warn('scroll-fx aborted', err);
        }
    }
    state.on = !!ok;
    if (!ok) teardown();
    return state.on;
}

export function unmountLandingScrollFx() {
    teardown();
}

if (typeof window !== 'undefined') {
    window.__hablaLandingScrollFx = { mount: mountLandingScrollFx, unmount: unmountLandingScrollFx };
}
