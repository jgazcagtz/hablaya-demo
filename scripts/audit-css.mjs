import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import postcss from 'postcss';

const ROOT = process.cwd();
const CSS_FILES = ['style.css', 'experience.css', 'course-v3.css', 'admin.css', 'design-tokens.css', 'tailwind.css'];
const CORPUS_ROOTS = [
  'index.html',
  'app.html',
  'admin.html',
  'script.js',
  'admin-dashboard.js',
  'style.css',
  'experience.css',
  'course-v3.css',
  'admin.css',
  'design-tokens.css',
  'tailwind.css',
  'app',
  'tests',
];
const SKIP_DIRS = new Set(['.git', '.vercel', 'node_modules', 'blog', 'learn', 'dist', 'build', '.cache']);
const SOURCE_EXTENSIONS = new Set(['.css', '.html', '.js', '.mjs']);

function count(text, pattern) {
  return (text.match(pattern) || []).length;
}

function extensionOf(file) {
  const dot = file.lastIndexOf('.');
  return dot >= 0 ? file.slice(dot) : '';
}

function walk(entry, out = []) {
  if (!existsSync(entry)) return out;
  const stat = statSync(entry);
  if (stat.isDirectory()) {
    const name = entry.split(/[\\/]/).pop();
    if (SKIP_DIRS.has(name)) return out;
    for (const child of readdirSync(entry)) walk(join(entry, child), out);
    return out;
  }
  if (SOURCE_EXTENSIONS.has(extensionOf(entry))) out.push(entry);
  return out;
}

function sourceCorpus() {
  const files = [];
  for (const entry of CORPUS_ROOTS) walk(join(ROOT, entry), files);
  return files.map((file) => ({
    file: relative(ROOT, file).replaceAll('\\', '/'),
    text: readFileSync(file, 'utf8'),
  }));
}

function escapedRegExp(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function keyframeHealth(cssFile, css, corpus) {
  const names = [...css.matchAll(/@keyframes\s+([\w-]+)/g)].map((match) => match[1]);
  const unused = [];
  for (const name of names) {
    const usage = new RegExp(`(?<!@keyframes\\s+)\\b${escapedRegExp(name)}\\b`, 'g');
    let refs = 0;
    for (const item of corpus) refs += [...item.text.matchAll(usage)].length;
    if (refs === 0) unused.push(name);
  }
  return { total: names.length, unused };
}

function auditCssFile(file, corpus) {
  const text = readFileSync(join(ROOT, file), 'utf8');
  const lines = text.split(/\r?\n/);
  const keyframes = keyframeHealth(file, text, corpus);
  const root = postcss.parse(text, { from: file });
  const mediaParams = [];
  const importantNodes = [];
  let consumerHex = 0;
  let physicalDirectional = 0;
  root.walkAtRules('media', (rule) => mediaParams.push(rule.params.trim()));
  root.walkDecls((decl) => {
    if (decl.important) importantNodes.push({ decl, media: decl.parent?.parent?.type === 'atrule' ? decl.parent.parent.params : '' });
    if (!decl.prop.startsWith('--')) {
      consumerHex += (decl.value.match(/#[0-9a-fA-F]{3,8}\b/g) || []).length;
    }
    if (/^(?:margin|padding|border|inset|scroll-(?:margin|padding))-(?:left|right)$/.test(decl.prop)
      || /^(?:left|right)$/.test(decl.prop)
      || ((decl.prop === 'text-align' || decl.prop === 'transform-origin') && /\b(?:left|right)\b/.test(decl.value))) {
      physicalDirectional += 1;
    }
  });
  const necessaryImportant = importantNodes.filter(({ decl, media }) => {
    const selector = decl.parent?.selector || '';
    return !/prefers-reduced-motion|prefers-contrast|forced-colors/.test(media)
      && !/\[hidden\]|\.visually-hidden|\.sr-only/.test(selector);
  }).length;
  return {
    file,
    bytes: Buffer.byteLength(text),
    kib: Number((Buffer.byteLength(text) / 1024).toFixed(1)),
    lines: lines.length,
    mediaQueries: mediaParams.length,
    uniqueMediaQueries: new Set(mediaParams).size,
    containerQueries: count(text, /@container\b/g),
    containerTypes: count(text, /container-type\s*:/g),
    keyframes: keyframes.total,
    unusedKeyframes: keyframes.unused,
    transitionAll: count(text, /transition\s*:[^;]*\ball\b/g),
    important: importantNodes.length,
    necessaryImportant,
    hardcodedHex: consumerHex,
    physicalDirectionalProps: physicalDirectional,
    viewportWidthUnits: count(text, /\b100vw\b/g),
    fixedPosition: count(text, /position\s*:\s*fixed/g),
    overflowXClamps: count(text, /overflow-x\s*:\s*(?:hidden|clip)/g),
  };
}

const corpus = sourceCorpus();
const report = {
  generatedAt: new Date().toISOString(),
  corpusFiles: corpus.length,
  css: CSS_FILES.map((file) => auditCssFile(file, corpus)),
};

console.log(JSON.stringify(report, null, 2));
