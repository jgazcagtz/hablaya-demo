import { readFile } from 'node:fs/promises';
import postcss from 'postcss';

const CSS_FILES = ['style.css', 'experience.css', 'course-v3.css', 'admin.css', 'design-tokens.css', 'tailwind.css'];
const TARGETS = {
  'experience.css': {
    uniqueMediaQueries: 4,
    necessaryImportant: 0,
    hardcodedConsumerColors: 0,
    physicalDirectionalProps: 0,
  },
  'style.css': {
    uniqueMediaQueries: 72,
    necessaryImportant: 61,
    hardcodedConsumerColors: 0,
    physicalDirectionalProps: 10,
  },
  'course-v3.css': {
    uniqueMediaQueries: 10,
    necessaryImportant: 1,
    hardcodedConsumerColors: 0,
    physicalDirectionalProps: 0,
  },
  'admin.css': {
    uniqueMediaQueries: 4,
    necessaryImportant: 2,
    hardcodedConsumerColors: 0,
    physicalDirectionalProps: 2,
  },
  'design-tokens.css': {
    uniqueMediaQueries: 1,
    necessaryImportant: 0,
    hardcodedConsumerColors: 0,
    physicalDirectionalProps: 0,
  },
  'tailwind.css': {
    uniqueMediaQueries: 0,
    necessaryImportant: 0,
    hardcodedConsumerColors: 0,
    physicalDirectionalProps: 0,
  },
};

function markerBalance(text) {
  let active = 'auto';
  let markers = 0;
  for (const match of text.matchAll(/@surface:(shared|public|app|admin|auto)(?::(start|end))?/g)) {
    markers += 1;
    const next = match[1].toLowerCase();
    active = next === 'auto' || match[2] === 'end' ? 'auto' : next;
  }
  return { markers, active, balanced: active === 'auto' };
}

async function auditFile(file) {
  const text = await readFile(file, 'utf8');
  const root = postcss.parse(text, { from: file });
  const media = [];
  const important = [];
  let hardcodedConsumerColors = 0;
  let physicalDirectionalProps = 0;
  const unsafeRouteAncestorHas = [];
  const intermediateProgressConflicts = [];
  root.walkAtRules('media', (rule) => media.push(rule.params.trim()));
  root.walkRules((rule) => {
    const selector = rule.selector || '';
    if (/(?:\bbody(?:\.[\w-]+)*|\.app-main):has\([^)]*\.(?:voice2|chat|games|practice|talk|lesson|vocab|progress|settings)-/i.test(selector)
      && !/:has\([^)]*\.view\[data-view=[^\]]+\]:not\(\[hidden\]\)/i.test(selector)) {
      unsafeRouteAncestorHas.push(selector);
    }
    const mediaRule = rule.parent?.type === 'atrule' && rule.parent.name === 'media' ? rule.parent.params : '';
    if (/\.progress-skill-hero/.test(selector)
      && /max-width\s*:\s*900px/.test(mediaRule)
      && rule.nodes?.some((decl) => decl.type === 'decl'
        && decl.prop === 'grid-template-columns'
        && /repeat\(2|1fr\s+1fr/.test(decl.value))) {
      intermediateProgressConflicts.push(`${mediaRule}: ${selector}`);
    }
  });
  root.walkDecls((decl) => {
    const parent = decl.parent;
    const mediaName = parent?.parent?.type === 'atrule' ? parent.parent.params : '';
    if (decl.important) important.push({ decl, media: mediaName });
    if (!decl.prop.startsWith('--')) {
      hardcodedConsumerColors += (decl.value.match(/#[0-9a-fA-F]{3,8}\b/g) || []).length;
    }
    if (/^(?:margin|padding|border|inset|scroll-(?:margin|padding))-(?:left|right)$/.test(decl.prop)
      || /^(?:left|right)$/.test(decl.prop)
      || ((decl.prop === 'text-align' || decl.prop === 'transform-origin') && /\b(?:left|right)\b/.test(decl.value))) {
      physicalDirectionalProps += 1;
    }
  });
  const necessaryImportant = important.filter(({ decl, media: mediaName }) => {
    const selector = decl.parent?.selector || '';
    return !/prefers-reduced-motion|prefers-contrast|forced-colors/.test(mediaName)
      && !/\[hidden\]|\.visually-hidden|\.sr-only/.test(selector);
  }).length;
  return {
    file,
    mediaQueries: media.length,
    uniqueMediaQueries: new Set(media).size,
    important: important.length,
    necessaryImportant,
    hardcodedConsumerColors,
    physicalDirectionalProps,
    unsafeRouteAncestorHas,
    intermediateProgressConflicts,
  };
}

const files = [];
for (const file of CSS_FILES) files.push(await auditFile(file));
const splitSource = await readFile('scripts/split-css.mjs', 'utf8');
const splitOwnershipPass = !/line\s*>=|forcedPublic|source\s*ranges/i.test(splitSource);
const markers = markerBalance(await readFile('style.css', 'utf8'));
const failures = [];
for (const file of files) {
  const target = TARGETS[file.file];
  for (const metric of ['uniqueMediaQueries', 'necessaryImportant', 'hardcodedConsumerColors', 'physicalDirectionalProps']) {
    if (file[metric] > target[metric]) failures.push(`${file.file} ${metric} ${file[metric]} > ${target[metric]}`);
  }
  if (file.unsafeRouteAncestorHas.length) {
    failures.push(`${file.file} has unsafe route ancestor :has selectors: ${file.unsafeRouteAncestorHas.join(' | ')}`);
  }
  if (file.intermediateProgressConflicts.length) {
    failures.push(`${file.file} restores two-column Progress layout above the 720px container rule: ${file.intermediateProgressConflicts.join(' | ')}`);
  }
}
if (!splitOwnershipPass) failures.push('CSS surface splitter still contains fixed line-range ownership');
if (!markers.balanced) failures.push(`unbalanced CSS surface marker: ${markers.active}`);

const report = { generatedAt: new Date().toISOString(), targets: TARGETS, files, markers, splitOwnershipPass, pass: failures.length === 0, failures };
console.log(JSON.stringify(report, null, 2));
if (failures.length) process.exitCode = 1;
