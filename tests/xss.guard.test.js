// XSS guard — narrow scan that catches the most dangerous regression:
// interpolating a member that typically holds user-supplied or model-supplied
// content into innerHTML without `escapeHtml()`. The full project doesn't
// have ESLint configured, so this vitest-based check is the cheapest way to
// make the guard a CI-enforced gate.
//
// What it flags (all must be true):
//   1. The line contains an `innerHTML = \`...\`` template-literal assignment.
//   2. Inside the literal there is a `${expr}` interpolation.
//   3. `expr` references one of the high-risk content members below.
//   4. `expr` does NOT route through escapeHtml(...) or the i18n t(...) helper.
//
// Numbers, class-name ternaries, internal HTML producers, and i18n calls
// pass through cleanly — they're not the regression vector this guard
// targets. CSP (vercel.json) is the defense-in-depth layer that catches
// anything missed here.
//
// Escape hatch: a `// xss-ok: <reason>` comment on the line directly above
// the violation suppresses it. Future contributors see the rationale in
// the diff.

import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';

const ROOTS = ['app/views', 'app/components'];

// Member-name allowlist that flags an interpolation as untrusted-content
// shaped. Anything matching `.<name>` here MUST be inside an escapeHtml()
// call (or be the second argument to t()) for the line to pass.
const UNSAFE_MEMBER_NAMES = [
  'text', 'content', 'message', 'title', 'body', 'input', 'prompt', 'raw',
  'html', 'description', 'caption', 'summary', 'lemma', 'translation',
  'displayName', 'email', 'feedback', 'note', 'gloss', 'word', 'partOfSpeech',
  'nextAction', 'transcription', 'reply', 'sentence', 'phrase', 'literal',
  'tip', 'example', 'native', 'ipa',
];
const UNSAFE_HINT_RE = new RegExp(`\\.(${UNSAFE_MEMBER_NAMES.join('|')})\\b`);

function walk(dir) {
  const out = [];
  for (const name of readdirSync(dir)) {
    const full = join(dir, name);
    const s = statSync(full);
    if (s.isDirectory()) out.push(...walk(full));
    else if (s.isFile() && name.endsWith('.js')) out.push(full);
  }
  return out;
}

function findUnsafeInnerHtml(source) {
  const issues = [];
  const lines = source.split('\n');
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (!/\binnerHTML\s*=\s*`/.test(line)) continue;
    let block = line;
    let depth = 0;
    for (let c = 0; c < line.length; c++) if (line[c] === '`') depth++;
    let j = i;
    while (depth % 2 === 1 && j < lines.length - 1) {
      j++;
      block += '\n' + lines[j];
      for (let c = 0; c < lines[j].length; c++) if (lines[j][c] === '`') depth++;
    }
    const hasOptOut = i > 0 && /\/\/\s*xss-ok\b/.test(lines[i - 1]);
    if (hasOptOut) continue;
    // Walk every `${...}` interpolation in the block. Match-balanced brace
    // walk so nested template literals don't confuse the scan.
    let cursor = 0;
    while (cursor < block.length) {
      const open = block.indexOf('${', cursor);
      if (open < 0) break;
      let bdepth = 1;
      let k = open + 2;
      while (k < block.length && bdepth > 0) {
        const ch = block[k];
        if (ch === '{') bdepth++;
        else if (ch === '}') bdepth--;
        k++;
      }
      const expr = block.slice(open + 2, k - 1);
      cursor = k;
      // Strip out string literals before scanning for member access — i18n
      // keys like `t('home.tip.dismiss')` look member-shaped to a naive
      // regex but are dev-controlled string content, not `.tip` access on
      // an object.
      const stripped = expr
        .replace(/'(?:[^'\\]|\\.)*'/g, "''")
        .replace(/"(?:[^"\\]|\\.)*"/g, '""')
        .replace(/`(?:[^`\\]|\\.)*`/g, '``');
      if (!UNSAFE_HINT_RE.test(stripped)) continue;
      // The expression touches a known-unsafe member. To pass, the touch
      // must be inside escapeHtml(...) OR in a t(...) i18n call (where the
      // value is dev-controlled).
      const safelyEscaped = /escapeHtml\s*\([^)]*\.(?:text|content|message|title|body|input|prompt|raw|html|description|caption|summary|lemma|translation|displayName|email|feedback|note|gloss|word|partOfSpeech|nextAction|transcription|reply|sentence|phrase|literal|tip|example|native|ipa)\b/.test(expr);
      const insideTCall = /t\s*\(\s*['"][^'"]+['"]\s*,/.test(expr) && !/[^t]\.\w+\b/.test(expr.replace(/t\s*\([^)]*\)/g, ''));
      if (!safelyEscaped && !insideTCall) {
        issues.push({ line: i + 1, expr: expr.replace(/\s+/g, ' ').slice(0, 140) });
      }
    }
  }
  return issues;
}

describe('XSS guard — innerHTML must escape user/model content members', () => {
  const files = ROOTS.flatMap((r) => {
    try { return walk(r); } catch { return []; }
  });

  it('finds at least one view file to scan (sanity)', () => {
    expect(files.length).toBeGreaterThan(0);
  });

  for (const file of files) {
    it(`${file} escapes user/model content in innerHTML`, () => {
      const src = readFileSync(file, 'utf8');
      const issues = findUnsafeInnerHtml(src);
      if (issues.length) {
        const msg = issues.map((x) => `  L${x.line}: \${${x.expr}}`).join('\n');
        throw new Error(`Unescaped user/model content in innerHTML template literals:\n${msg}\n\nWrap dynamic values in escapeHtml(...) or annotate the previous line with \`// xss-ok: <reason>\`.`);
      }
    });
  }
});
