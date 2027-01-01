import assert from 'node:assert/strict';
import test from 'node:test';
import { mathParts, takeMath, withMathSource } from '../src/domain/reply-math';

const found = (text: string, live = false) =>
  takeMath(text, live).math.map(({ tex, display }) => (display ? [tex] : tex));

test('a formula is found in each way an agent writes it, and the words around it stay in place', () => {
  const inline = (tex: string) => ({ tex, display: false });
  const apart = (tex: string) => ({ tex, display: true });
  for (const [text, parts] of [
    [
      '値は $x_i$ と \\(a*b*c\\) です。',
      ['値は ', inline('x_i'), ' と ', inline('a*b*c'), ' です。'],
    ],
    ['値は$x$です', ['値は', inline('x'), 'です']],
    ['$$E = mc^2$$', [apart('E = mc^2')]],
    ['$$\na\n\n= b\n$$', [apart('a\n\n= b')]],
    ['\\[\n\\int_0^1 x\\,dx\n\\]', [apart('\\int_0^1 x\\,dx')]],
    ['したがって \\[x = 1\\] となる', ['したがって ', apart('x = 1'), ' となる']],
    [
      '| $|x|$ | $a \\text{ is \\$5}$ |',
      ['| ', inline('|x|'), ' | ', inline('a \\text{ is \\$5}'), ' |'],
    ],
    ['- 式\n  $$\n  a_1\n  $$', ['- 式\n  ', apart('a_1')]],
    ['> $$\n> a_1\n> + b\n> $$', ['> ', apart('a_1\n+ b')]],
    ['A $x$ B $$y$$', ['A ', inline('x'), ' B ', apart('y')]],
  ] as const) {
    const taken = takeMath(text);
    assert.deepEqual(
      mathParts(taken.text, taken.math).map((part) =>
        typeof part === 'string' ? part : { tex: part.tex, display: part.display },
      ),
      parts,
      text,
    );
    assert.equal(withMathSource(taken.text, taken.math), text);
  }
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
    'no formula',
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
