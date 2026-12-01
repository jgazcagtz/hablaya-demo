import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { describe, expect, it } from 'vitest';

const source = readFileSync('app/components/sessionSummary.js', 'utf8')
  .replace(/^import .*;\r?\n/gm, '')
  .replace('export function createSessionSummary', 'function createSessionSummary');

function render(avgScore) {
  const context = vm.createContext({
    t: () => '',
    document: { createElement: () => ({ setAttribute() {}, addEventListener() {} }) },
  });
  vm.runInContext(source, context);
  return context.createSessionSummary({ turns: 0, words: 0, minutes: 0, avgScore }).innerHTML;
}

describe('session summary pronunciation evidence', () => {
  it.each([null, undefined, '', '0.85', false, NaN, Infinity, -0.1, 1.1])('does not invent a score from %s', value => {
    expect(render(value)).not.toContain('ss-score');
  });

  it.each([[0, 0], [0.85, 85], [1, 100]])('renders a valid measured score of %s', (value, percent) => {
    expect(render(value)).toContain(`<strong>${percent}%</strong>`);
    expect(render(value)).toContain('Speaking practice');
    expect(render(value)).toContain('not a pronunciation assessment');
  });
});
