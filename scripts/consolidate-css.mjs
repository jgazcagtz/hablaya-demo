import postcss from 'postcss';
import { readFile, writeFile } from 'node:fs/promises';

const file = 'style.css';
const css = await readFile(file, 'utf8');
const root = postcss.parse(css, { from: file });
const colors = new Map();

function colorName(value) {
  const normalized = value.toLowerCase();
  const key = normalized.slice(1).replace(/[^a-z0-9]/g, '');
  return `--legacy-color-${key}`;
}

root.walkDecls((decl) => {
  const matches = decl.value.match(/#[0-9a-fA-F]{3,8}\b/g) || [];
  for (const match of matches) {
    const normalized = match.toLowerCase();
    if (!colors.has(normalized)) colors.set(normalized, colorName(normalized));
  }
});

const logicalProperties = new Map([
  ['margin-left', 'margin-inline-start'],
  ['margin-right', 'margin-inline-end'],
  ['padding-left', 'padding-inline-start'],
  ['padding-right', 'padding-inline-end'],
  ['border-left', 'border-inline-start'],
  ['border-right', 'border-inline-end'],
  ['border-left-color', 'border-inline-start-color'],
  ['border-right-color', 'border-inline-end-color'],
  ['border-left-style', 'border-inline-start-style'],
  ['border-right-style', 'border-inline-end-style'],
  ['border-left-width', 'border-inline-start-width'],
  ['border-right-width', 'border-inline-end-width'],
  ['inset-left', 'inset-inline-start'],
  ['inset-right', 'inset-inline-end'],
  ['left', 'inset-inline-start'],
  ['right', 'inset-inline-end'],
  ['scroll-margin-left', 'scroll-margin-inline-start'],
  ['scroll-margin-right', 'scroll-margin-inline-end'],
  ['scroll-padding-left', 'scroll-padding-inline-start'],
  ['scroll-padding-right', 'scroll-padding-inline-end'],
]);

root.walkDecls((decl) => {
  if (!decl.prop.startsWith('--legacy-color-')) {
    decl.value = decl.value.replace(/#[0-9a-fA-F]{3,8}\b/g, (match) => {
      const alias = colors.get(match.toLowerCase());
      return alias ? `var(${alias})` : match;
    });
  }
  const logical = logicalProperties.get(decl.prop.toLowerCase());
  if (logical) decl.prop = logical;
  if (decl.prop === 'text-align' || decl.prop === 'justify-self' || decl.prop === 'align-self') {
    decl.value = decl.value.replace(/\bleft\b/g, 'start').replace(/\bright\b/g, 'end');
  }
});

const rootRule = root.nodes.find((node) => node.type === 'rule' && node.selector === ':root');
if (!rootRule) throw new Error('root_token_rule_missing');
const aliases = [...colors.entries()].map(([value, prop]) => postcss.decl({ prop, value }));
rootRule.prepend(...aliases);

await writeFile(file, root.toString());
console.log(JSON.stringify({ file, colorAliases: aliases.length, logicalProperties: logicalProperties.size }));
