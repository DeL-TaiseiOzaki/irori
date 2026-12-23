import assert from 'node:assert/strict';
import test from 'node:test';
import { mathParts, takeMath, withMathSource } from '../src/domain/reply-math';

const found = (text: string, live = false) =>
  takeMath(text, live).math.map(({ tex, display }) => (display ? [tex] : tex));

test('a reply’s formulas are taken in each way an agent writes them', () => {
  assert.deepEqual(found('値は $x_i$ と \\(a*b*c\\) です。'), ['x_i', 'a*b*c']);
  assert.deepEqual(found('値は$x$です'), ['x']);
  assert.deepEqual(found('$$E = mc^2$$'), [['E = mc^2']]);
  assert.deepEqual(found('$$\na\n\n= b\n$$'), [['a\n\n= b']]);
  assert.deepEqual(found('\\[\n\\int_0^1 x\\,dx\n\\]'), [['\\int_0^1 x\\,dx']]);
  assert.deepEqual(found('したがって \\[x = 1\\] となる'), [['x = 1']]);
  assert.deepEqual(found('| $|x|$ | $a \\text{ is \\$5}$ |'), ['|x|', 'a \\text{ is \\$5}']);
  assert.deepEqual(found('- 式\n  $$\n  a_1\n  $$'), [['a_1']]);
  assert.deepEqual(found('> $$\n> a_1\n> + b\n> $$'), [['a_1\n+ b']]);
});

test('prices, shell variables and escaped characters stay words', () => {
  for (const text of [
    'It costs $5 and $10.',
    'US$5 から US$10 へ',
    '$HOME/$USER と $PATH',
    '$20 per month for A$ plans',
    '$5-$10',
    'a \\$x\\$ b',
    '\\[1\\] Smith et al.',
    '\\[link\\]',
    '\\\\(x\\\\)',
    'pid $$ and $$',
    '$ x $',
  ])
    assert.deepEqual(found(text), [], text);
});

test('code is never read as mathematics', () => {
  const text = [
    '`$x$` と ``a ` $y$``',
    '```sh',
    'echo $A$',
    '```',
    '- ~~~',
    '  $$z$$',
    '  ~~~',
    '最後は $k$',
  ].join('\n');
  assert.deepEqual(found(text), ['k']);
  // Code this module does not see as code gets its words back afterwards.
  const taken = takeMath('    echo $a$ $$b$$');
  assert.equal(withMathSource(taken.text, taken.math), '    echo $a$ $$b$$');
  // A block still open while the reply arrives holds everything after it.
  assert.deepEqual(found('```\n$x$'), []);
});

test('a formula set apart is shown while it arrives', () => {
  assert.deepEqual(found('式:\n$$\n\\frac{a}'), []);
  assert.deepEqual(found('式:\n$$\n\\frac{a}', true), [['\\frac{a}']]);
  assert.deepEqual(found('\\[ x', true), [['x']]);
  assert.deepEqual(found('pid $$ is', true), []);
});

test('the words around formulas keep their order', () => {
  const taken = takeMath('A $x$ B $$y$$');
  assert.deepEqual(
    mathParts(taken.text, taken.math).map((part) => (typeof part === 'string' ? part : part.tex)),
    ['A ', 'x', ' B ', 'y'],
  );
  assert.equal(withMathSource(taken.text, taken.math), 'A $x$ B $$y$$');
  assert.deepEqual(takeMath('no formula').math, []);
});
