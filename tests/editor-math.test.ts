import { test } from 'node:test';
import assert from 'node:assert/strict';
import { unified } from 'unified';
import remarkParse from 'remark-parse';
import remarkGfm from 'remark-gfm';
import { formulaOf, inlineFormula, readFormulaBlock } from '../src/domain/formula';
import { inlineMath } from '../src/editor/as-written';
import { blankMathBlocks, preserveTree, type Mdast } from '../src/editor/pieces';

function read(source: string) {
  const processor = unified().use(remarkParse).use(remarkGfm);
  const tree = processor.runSync(processor.parse(blankMathBlocks(source))) as unknown as {
    children: Mdast[];
  };
  preserveTree(tree, source);
  return tree.children.map((node) => [node.type, node.value]);
}

test('A $$ block is one formula of its own text, empty lines and Markdown marks included', () => {
  const block = '$$\n\\begin{aligned}\nx_1 &= *a* \\\\\n\n- y\n\\end{aligned}\n$$';
  const source = `before\n\n${block}\n\n$$a = b$$\n`;
  assert.equal(blankMathBlocks(source).length, source.length);
  assert.deepEqual(read(source), [
    ['paragraph', undefined],
    ['iroriMath', block],
    ['iroriMath', '$$a = b$$'],
  ]);
});

test('A $$ that is not a block of its own is left as it was', () => {
  for (const source of [
    '```\n$$\nx\n$$\n```\n',
    'sum $$x$$ here\n',
    'text\n$$\nx\n$$\n',
    '$$\nx\n$$\ntext\n',
    '- item\n\n  $$\n  x\n  $$\n',
    '> $$\n> x\n> $$\n',
    '$$\nx\n',
  ])
    assert.equal(blankMathBlocks(source), source, source);
});

test('A formula’s delimiters are kept as written', () => {
  assert.deepEqual(readFormulaBlock('$$\nx\n$$'), { open: '$$\n', tex: 'x', close: '\n$$' });
  assert.deepEqual(readFormulaBlock('$$x$$'), { open: '$$', tex: 'x', close: '$$' });
  assert.deepEqual(readFormulaBlock('$$\n$$'), { open: '$$\n', tex: '', close: '$$' });
});

test('Inline math follows the rule replies use: prices and shell variables are words', () => {
  const found = (text: string) =>
    [...text.matchAll(new RegExp(inlineMath))]
      .map((match) => formulaOf(match[0]))
      .filter((tex) => tex !== undefined);
  assert.deepEqual(found('so $E = mc^2$ and $a_1$, then'), ['E = mc^2', 'a_1']);
  assert.deepEqual(found('$HOME/$USER, US$5$, $5 and $10'), []);
  assert.deepEqual(found('$20 per month and B$'), []);
});

test('TeX from the box is written so it stays one formula', () => {
  assert.equal(inlineFormula(' a + b \n + c '), '$a + b + c$');
  assert.equal(inlineFormula('\\$5 + $x'), '$\\$5 + \\$x$');
  assert.equal(inlineFormula('|x|', true), '$\\|x\\|$');
  assert.equal(inlineFormula('  '), '');
});
