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

test('Only a $$ block of its own is a formula, with its exact text', () => {
  // Empty lines and Markdown marks are part of it.
  const block = '$$\n\\begin{aligned}\nx_1 &= *a* \\\\\n\n- y\n\\end{aligned}\n$$';
  const source = `before\n\n${block}\n\n$$a = b$$\n`;
  assert.equal(blankMathBlocks(source).length, source.length);
  assert.deepEqual(read(source), [
    ['paragraph', undefined],
    ['iroriMath', block],
    ['iroriMath', '$$a = b$$'],
  ]);
  // In code, a sentence, a list or a quote, or without an end, it is left as it was.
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

test('Inline math follows the rule replies use: prices and shell variables are words', () => {
  const found = (text: string) =>
    [...text.matchAll(new RegExp(inlineMath))]
      .map((match) => formulaOf(match[0]))
      .filter((tex) => tex !== undefined);
  assert.deepEqual(found('so $E = mc^2$ and $a_1$, then'), ['E = mc^2', 'a_1']);
  assert.deepEqual(found('$HOME/$USER, US$5$, $5 and $10'), []);
  assert.deepEqual(found('$20 per month and B$'), []);
});

test('TeX from the box is written so it stays one formula, in the delimiters it had', () => {
  assert.deepEqual(readFormulaBlock('$$\nx\n$$'), { open: '$$\n', tex: 'x', close: '\n$$' });
  assert.deepEqual(readFormulaBlock('$$x$$'), { open: '$$', tex: 'x', close: '$$' });
  assert.deepEqual(readFormulaBlock('$$\n$$'), { open: '$$\n', tex: '', close: '$$' });
  assert.equal(inlineFormula(' a + b \n + c '), '$a + b + c$');
  assert.equal(inlineFormula('\\$5 + $x'), '$\\$5 + \\$x$');
  assert.equal(inlineFormula('|x|', true), '$\\|x\\|$');
  assert.equal(inlineFormula('  '), '');
});
