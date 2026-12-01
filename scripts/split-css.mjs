import postcss from 'postcss';
import selectorParser from 'postcss-selector-parser';
import { readFile, readdir } from 'node:fs/promises';
import { join } from 'node:path';

async function collectFiles(root, paths) {
  const output = [];
  async function visit(path) {
    const full = join(root, path);
    const entries = await readdir(full, { withFileTypes: true }).catch(() => null);
    if (!entries) {
      output.push(await readFile(full, 'utf8').catch(() => ''));
      return;
    }
    for (const entry of entries) {
      const child = join(path, entry.name);
      if (entry.isDirectory()) await visit(child);
      else if (/\.(?:html|js|mjs)$/.test(entry.name)) output.push(await readFile(join(root, child), 'utf8'));
    }
  }
  for (const path of paths) await visit(path);
  return output.join('\n');
}

function selectorTokens(selector) {
  const tokens = [];
  try {
    selectorParser((selectors) => {
      selectors.walk((node) => {
        if (node.type === 'class' || node.type === 'id') tokens.push(node.value);
      });
    }).processSync(selector);
  } catch {
    return [];
  }
  return tokens;
}

function corpusTokens(corpus) {
  return new Set(corpus.match(/[A-Za-z_][A-Za-z0-9_-]*/g) || []);
}

const STRUCTURAL_TOKENS = new Set([
  'app-shell', 'active', 'hidden', 'open', 'disabled', 'loading', 'error', 'success',
  'complete', 'completed', 'selected', 'current', 'visible', 'expanded', 'collapsed',
  'dark', 'light', 'glass', 'card', 'btn', 'muted', 'small', 'large', 'sr-only',
]);

// Runtime templates compose these complete class names from variable parts, so
// a static corpus scan cannot discover them. Keep this production-owned list
// narrow; test fixtures must not decide which selectors ship to users.
const DYNAMIC_APP_TOKENS = new Set([
  'heat-1',
  'heat-2',
  'heat-3',
  'heat-4',
  'image-quest-visual-emoji',
  'empty-state-inline',
]);

function selectorReferenced(selector, corpus) {
  const meaningful = selectorTokens(selector).filter((token) => (
    !STRUCTURAL_TOKENS.has(token)
    && !/^(?:is|has|not|no|state|theme|size)-/.test(token)
    && !/^fa(?:s|r|b|l)?$/.test(token)
  ));
  if (!meaningful.length) return true;
  // Every class/id in a selector must be present in the owned surface. A
  // selector such as `.live-card .retired-control` cannot match when only the
  // first token exists, so retaining it adds bytes without preserving UI.
  return meaningful.every((token) => corpus.has(token));
}

function ownership(selector, publicCorpus, appCorpus) {
  // Explicit body scoping is authoritative. Treating the class inside
  // `:not(.app-shell)` as an app token dropped public-only declarations such
  // as the landing hero's height/containment rules from the production split.
  if (/body:not\(\.app-shell\)/.test(selector)) return 'public';
  if (/body\.app-shell/.test(selector)) return 'app';
  const tokens = selectorTokens(selector);
  let publicOnly = 0;
  let appOnly = 0;
  for (const token of tokens) {
    const inPublic = publicCorpus.has(token);
    const inApp = appCorpus.has(token);
    if (inPublic && !inApp) publicOnly += 1;
    if (inApp && !inPublic) appOnly += 1;
  }
  if (publicOnly && !appOnly) return 'public';
  if (appOnly && !publicOnly) return 'app';
  if (publicOnly && appOnly) return 'shared';
  // Prefix heuristics are a fallback for dynamically generated selectors that
  // do not appear verbatim in a corpus. Exact token evidence wins first so a
  // short token cannot claim ownership merely because it is a substring of a
  // longer class on another surface.
  const explicitApp = /\.(?:app-shell|app-|home-|voice2-|chat-|games-|practice-|vocab-|you-|settings-|onboarding-|placement-|cinema-|caption-|composer-|conv-|srs-|skill-|league-|kara-|mirror-|cafe-)/.test(selector);
  const explicitPublic = /\.(?:landing-|hero(?:-|\b)|main-nav|mobile-menu|promo-banner|intro-|trust-|people-|snapshot-|lang-card|personas-section|persona-card|persona-portrait|chat-preview|chat-card(?:-|\b)|practice-image|practice-photo|practice-voice-chip|practice-chat-card|practice-orbital|bento-|comparison-|faq-|final-cta|footer-|blog-|ask-ai|public-)/.test(selector);
  if (explicitApp && !explicitPublic) return 'app';
  if (explicitPublic && !explicitApp) return 'public';
  return 'shared';
}

// Narrow test seam for ownership contracts. This build-time module is not
// shipped to the browser, so exposing the pure classifier does not create an
// application API.
export const __cssOwnershipTest = Object.freeze({ corpusTokens, ownership });

function pruneEmptyContainers(root) {
  let changed = true;
  while (changed) {
    changed = false;
    root.walkAtRules((atRule) => {
      if (atRule.nodes && atRule.nodes.length === 0) {
        atRule.remove();
        changed = true;
      }
    });
  }
}

function markerSurface(comment) {
  const match = comment.text.trim().match(/^@surface:(shared|public|app|admin|auto)(?::(start|end))?$/i);
  if (!match) return null;
  const surface = match[1].toLowerCase();
  const mode = (match[2] || 'start').toLowerCase();
  return mode === 'end' ? 'auto' : surface;
}

function surfaceRoot(sourceRoot, surface, publicCorpus, appCorpus) {
  const root = sourceRoot.clone();
  const markers = [];
  sourceRoot.walkComments((comment) => {
    const marker = markerSurface(comment);
    if (marker) markers.push({ line: comment.source?.start?.line || 0, surface: marker });
  });
  function activeSurface(line) {
    let current = 'auto';
    for (const marker of markers) {
      if (marker.line > line) break;
      current = marker.surface;
    }
    return current;
  }
  root.walkRules((rule) => {
    if (rule.parent?.type === 'atrule' && /keyframes$/i.test(rule.parent.name)) return;
    const marker = activeSurface(rule.source?.start?.line || 0);
    if (marker !== 'auto') {
      if (marker !== surface) rule.remove();
      return;
    }
    // Only explicitly marked, order-safe foundation rules are emitted into
    // the shared asset. Auto-owned shared rules stay in their original public
    // and app bundles so moving a late rule cannot change cascade precedence.
    if (surface === 'shared') {
      rule.remove();
      return;
    }
    let selectors;
    try {
      selectors = selectorParser().astSync(rule.selector).nodes.map((node) => node.toString());
    } catch {
      return;
    }
    const kept = selectors.filter((selector) => {
      const owner = ownership(selector, publicCorpus, appCorpus);
      if (owner !== 'shared' && owner !== surface) return false;
      if (surface === 'app' && !selectorReferenced(selector, appCorpus)) return false;
      return true;
    });
    if (!kept.length) rule.remove();
    else rule.selector = kept.join(',');
  });
  pruneEmptyContainers(root);
  return root.toString();
}

const ROUTE_SELECTOR_PATTERNS = Object.freeze({
  today: /\.(?:today-|home-)/,
  learn: /\.(?:learn-|course-v3-)/,
  lesson: /\.lesson(?:-v3)?-/,
  // The route bundle owns only the mode switcher/shell. Text and Voice have
  // independent mode assets below so neither implementation inflates the
  // initial learner CSS or leaks mode-specific layout into the other mode.
  talk: /\.talk-/,
  // Games now mounts inside the canonical Play route. Keep an empty legacy
  // games bundle in the manifest for old cached shells while shipping both
  // Play and quick-game selectors with the practice route.
  practice: /\.(?:practice-|play-|mission-|story-|cafe-|kara-|mirror-|games-)/,
  games: /a^/,
  vocab: /\.(?:vocab-|srs-)/,
  you: /\.(?:you-|settings-|progress-|league-)/,
  onboarding: /\.(?:onboarding-|placement-)/,
});

const TALK_MODE_SELECTOR_PATTERNS = Object.freeze({
  text: /\.(?:chat-|conv-|composer\b|message-stream|message-skeleton|prompt-sheet)/,
  // `cinema-*` is the foundational Voice 2 stage namespace (backdrop,
  // portrait, aura, waveform, etc.), while `caption-*` and `voice-*` cover
  // supporting controls whose selectors do not always include `voice2-*`.
  voice: /\.(?:voice2-|cinema-|caption-|voice-)/,
});

const ALL_SCOPED_SELECTOR_PATTERNS = Object.freeze([
  ...Object.values(ROUTE_SELECTOR_PATTERNS),
  ...Object.values(TALK_MODE_SELECTOR_PATTERNS),
]);

function selectorMatchesAny(selector, patterns) {
  return patterns.some((pattern) => pattern.test(selector));
}

// A functional selector such as `:where(input, .composer-input)` is a shared
// foundation rule, not a Talk-only rule. Treat it as scoped only when every
// alternative inside each :is()/:where() list belongs to a scoped surface.
// Without this guard, one route token can move global inputs, glass panels,
// or controls out of app.css and make their styling depend on visit history.
function hasMixedFunctionalScope(selector) {
  let mixed = false;
  try {
    selectorParser((root) => {
      root.walkPseudos((pseudo) => {
        if (mixed || ![':is', ':where'].includes(String(pseudo.value || '').toLowerCase())) return;
        const alternatives = Array.from(pseudo.nodes || []).map((node) => node.toString());
        if (alternatives.length < 2) return;
        const scoped = alternatives.map((alternative) => (
          selectorMatchesAny(alternative, ALL_SCOPED_SELECTOR_PATTERNS)
        ));
        if (scoped.some(Boolean) && scoped.some((value) => !value)) mixed = true;
      });
    }).processSync(selector);
  } catch {
    return false;
  }
  return mixed;
}

function selectorTalkMode(selector) {
  const stateMatch = selector.match(/\[data-talk-mode\s*=\s*["']?(text|voice)["']?\]/i);
  if (stateMatch) return stateMatch[1].toLowerCase();
  if (hasMixedFunctionalScope(selector)) return null;
  const matches = Object.entries(TALK_MODE_SELECTOR_PATTERNS)
    .filter(([, pattern]) => pattern.test(selector))
    .map(([mode]) => mode);
  return matches.length === 1 ? matches[0] : null;
}

function selectorRoute(selector) {
  if (selectorTalkMode(selector) || hasMixedFunctionalScope(selector)) return null;
  // Ambiguous selectors that mention Talk mode classes plus another route
  // remain in the base bundle. They are shared foundations by construction.
  if (selectorMatchesAny(selector, Object.values(TALK_MODE_SELECTOR_PATTERNS))) return null;
  const matches = Object.entries(ROUTE_SELECTOR_PATTERNS)
    .filter(([, pattern]) => pattern.test(selector))
    .map(([route]) => route);
  return matches.length === 1 ? matches[0] : null;
}

function splitAppRoutes(appCss) {
  const parsed = postcss.parse(appCss, { from: 'app.css' });
  function filtered({ targetRoute = null, targetTalkMode = null } = {}) {
    const root = parsed.clone();
    root.walkAtRules((atRule) => {
      if (/keyframes$/i.test(atRule.name) && (targetRoute || targetTalkMode)) atRule.remove();
    });
    root.walkRules((rule) => {
      if (rule.parent?.type === 'atrule' && /keyframes$/i.test(rule.parent.name)) return;
      let selectors;
      try { selectors = selectorParser().astSync(rule.selector).nodes.map((node) => node.toString()); }
      catch { return; }
      const kept = selectors.filter((selector) => {
        const talkMode = selectorTalkMode(selector);
        const route = selectorRoute(selector);
        if (targetTalkMode) return talkMode === targetTalkMode;
        if (targetRoute) return !talkMode && route === targetRoute;
        return !talkMode && !route;
      });
      if (!kept.length) rule.remove();
      else rule.selector = kept.join(',');
    });
    pruneEmptyContainers(root);
    return root.toString();
  }
  return {
    appCss: filtered(),
    routeCss: Object.fromEntries(Object.keys(ROUTE_SELECTOR_PATTERNS)
      .map((route) => [route, filtered({ targetRoute: route })])),
    modeCss: {
      talk: Object.fromEntries(Object.keys(TALK_MODE_SELECTOR_PATTERNS)
        .map((mode) => [mode, filtered({ targetTalkMode: mode })])),
    },
  };
}

export async function splitCss(rootDir, cssText) {
  const [publicSource, appSource] = await Promise.all([
    collectFiles(rootDir, [
      'index.html',
      'privacy.html',
      'terms.html',
      'script.js',
      'scripts/generate-seo-content.mjs',
    ]),
    collectFiles(rootDir, [
      'app.html',
      'app',
    ]),
  ]);
  const publicCorpus = corpusTokens(publicSource);
  const appCorpus = corpusTokens(appSource);
  for (const token of DYNAMIC_APP_TOKENS) appCorpus.add(token);
  const parsed = postcss.parse(cssText, { from: 'style.css' });
  const app = splitAppRoutes(surfaceRoot(parsed, 'app', publicCorpus, appCorpus));
  return {
    sharedCss: surfaceRoot(parsed, 'shared', publicCorpus, appCorpus),
    publicCss: surfaceRoot(parsed, 'public', publicCorpus, appCorpus),
    appCss: app.appCss,
    routeCss: app.routeCss,
    modeCss: app.modeCss,
  };
}
