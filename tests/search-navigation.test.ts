import assert from 'node:assert/strict';
import { test } from 'node:test';
import { unified } from 'unified';
import remarkParse from 'remark-parse';
import remarkGfm from 'remark-gfm';
import { Schema, type Node } from '@milkdown/kit/prose/model';
import { EditorState } from '@codemirror/state';
import { readFormulaBlock } from '../src/domain/formula';
import { readAsWritten, type WrittenNode } from '../src/editor/as-written';
import { blankMathBlocks, preserveTree, remarkFrontmatter } from '../src/editor/pieces';
import {
  nearest,
  positionsOf,
  richMatch,
  lineIn,
  sourceMatch,
  type SearchTarget,
  type SourceNode,
} from '../src/editor/search-navigation';

const schema = new Schema({
  nodes: {
    doc: { content: 'block+' },
    paragraph: { group: 'block', content: 'inline*' },
    heading: { group: 'block', content: 'inline*' },
    blockquote: { group: 'block', content: 'block+' },
    toggle: { group: 'block', content: 'toggle_summary block+' },
    toggle_summary: { content: 'text*', marks: '' },
    bullet_list: { group: 'block', content: 'list_item+' },
    list_item: { content: 'paragraph block*' },
    code_block: { group: 'block', content: 'text*', marks: '', code: true },
    math_block: { group: 'block', content: 'text*', marks: '', code: true },
    irori_literal: { group: 'block', content: 'text*', marks: '', code: true },
    table: { group: 'block', content: 'table_row+' },
    table_row: { content: 'table_cell+' },
    table_cell: { content: 'paragraph' },
    'image-block': { group: 'block', atom: true },
    text: { group: 'inline' },
    hardbreak: { group: 'inline', inline: true },
    irori_inline: { group: 'inline', inline: true, atom: true, attrs: { value: {} } },
  },
  marks: { strong: {}, link: {}, inlineCode: {} },
});
const parser = unified()
  .use(remarkParse)
  .use(remarkGfm, { singleTilde: false })
  .use(remarkFrontmatter);
const blocks: Record<string, string> = {
  root: 'doc',
  list: 'bullet_list',
  listItem: 'list_item',
  tableRow: 'table_row',
  code: 'code_block',
  iroriLiteral: 'irori_literal',
  iroriToggle: 'toggle',
  iroriMath: 'math_block',
};
/** A note's trees, and the page the editor shows of it. */
function open(source: string) {
  const parsed = parser.parse(source) as unknown as SourceNode;
  const read = parser.runSync(parser.parse(blankMathBlocks(source))) as unknown as WrittenNode;
  readAsWritten(read, source);
  // As the editor's Markdown plugins give it: HTML blocks in paragraphs of their own.
  read.children = read.children!.map((child) =>
    child.type === 'html'
      ? { type: 'paragraph', children: [child], position: child.position }
      : child,
  );
  preserveTree(read as { children: unknown[] }, source);
  const inline = (nodes: WrittenNode[], marks: string[] = []): Node[] =>
    nodes.flatMap((node) => {
      const text = (value: string) =>
        schema.text(
          value,
          marks.map((mark) => schema.mark(mark)),
        );
      if (node.type === 'iroriInline') return schema.node('irori_inline', { value: node.value });
      if (node.type === 'inlineCode') return text(node.value!);
      if (node.type !== 'text') return inline(node.children ?? [], [...marks, node.type]);
      // A line's end in a paragraph is one of the page's line breaks.
      return node
        .value!.split('\n')
        .flatMap((line, at) => [
          ...(at ? [schema.node('hardbreak')] : []),
          ...(line ? [text(line)] : []),
        ]);
    });
  const block = (node: WrittenNode): Node => {
    if (node.type === 'paragraph' && node.children![0]?.type === 'image')
      return schema.node('image-block');
    if (node.type === 'tableCell')
      return schema.node(
        'table_cell',
        null,
        schema.node('paragraph', null, inline(node.children!)),
      );
    const type = schema.nodes[blocks[node.type] ?? node.type];
    if (node.type === 'iroriToggle') {
      const summary = /<summary>(.*)<\/summary>/.exec(node.value!)![1];
      return type.create(null, [
        schema.nodes.toggle_summary.create(null, schema.text(summary)),
        ...node.children!.map(block),
      ]);
    }
    if (node.type === 'iroriMath')
      return type.create(null, schema.text(readFormulaBlock(node.value!).tex));
    if (node.value !== undefined)
      return type.create(null, node.value ? schema.text(node.value) : []);
    return type.createAndFill(
      null,
      type.isTextblock ? inline(node.children!) : node.children!.map(block),
    )!;
  };
  return { page: block(read), parsed, read: read as SourceNode };
}
/** What a search result selects on the page, or `|` before the text it only reaches. */
function land(source: string, target: SearchTarget) {
  const { page, parsed, read } = open(source);
  const found = richMatch(page, source, target, parsed, read);
  if (!found) return null;
  const { from, to } = found;
  const $from = page.resolve(from);
  const block = $from.parent.isTextblock ? $from.parent : page.nodeAt(from)!;
  const text = (node: Node, from = 0, to = node.content.size) =>
    node.textBetween(from, to, '', (leaf) => leaf.attrs.value ?? '/');
  const at = $from.parentOffset;
  return from === to
    ? `|${text(block) || block.type.name}`
    : `${text(block, 0, at)}[${text(block, at, at + to - from)}]${text(block, at + to - from)}`;
}

test('search navigation identifies repeated later matches without changing source', () => {
  const source = '# Title\r\n\r\nneedle first\r\n\r\nneedle second\r\n';
  const target = { query: 'NEEDLE', line: 5, preview: 'needle second' };
  const match = sourceMatch(source, target)!;
  assert.equal(source.slice(match.from, match.to), 'needle');
  assert.equal(land(source, target), '[needle] second');
});
test('search navigation spans inline formatting, and only a stale match lands nowhere', () => {
  const source = 'a **needle**';
  const target = { query: 'needle', line: 1, preview: source };
  assert.equal(land(source, target), 'a [needle]');
  // What the page does not show takes the person to its paragraph all the same.
  assert.equal(land(source, { query: '**', line: 1, preview: source }), '|a needle');
  assert.equal(sourceMatch('needle replaced', target), null);
  assert.equal(sourceMatch(source, { ...target, line: 10 }), null);
  assert.equal(land('needle replaced', target), null);
});
test('a line of the file is found where the open note has it', () => {
  const file = '# Added\n\nsame\n\nneedle\n\nsame\n';
  const open = 'needle\n\nmine\n\nsame\n\nsame\n';
  assert.equal(lineIn(open, file, 5), 1);
  // Of lines that read the same, the nearest; a line only the file has keeps its number.
  assert.equal(lineIn(open, file, 7), 7);
  assert.equal(lineIn(open, file, 3), 5);
  assert.equal(lineIn(open, file, 1), 1);
  assert.equal(lineIn(open, file, 99), 99);
});
test('Unicode case folding does not shift source or editor offsets', () => {
  const text = 'İ needle';
  const target = { query: 'needle', line: 1, preview: text };
  assert.deepEqual(sourceMatch(text, target), { from: 2, to: 8 });
  assert.equal(land(text, target), 'İ [needle]');
});
test('equal occurrence counts cannot turn a hidden destination match into unrelated displayed text', () => {
  const source = '**nee**dle [other](needle)';
  assert.equal(land(source, { query: 'needle', line: 1, preview: source }), '|needle other');
  const linked = '[needle](needle)';
  assert.equal(land(linked, { query: 'needle', line: 1, preview: linked }), '[needle]');
  // The first on the line that the page shows, when an earlier one is a destination.
  const later = '[other](needle) and needle';
  assert.equal(land(later, { query: 'needle', line: 1, preview: later }), 'other and [needle]');
});
test('a result lands in its paragraph whatever else in the note holds the word', () => {
  const lines = [
    '# 長文脈の評価',
    '',
    '> 目的: 128k トークン以上の文脈で、',
    '> どこに置いたトークンでも使えるか。',
    '',
    '- 評価コストが大きい。平均 90k トークンで、',
    '  トークンの単価が効く。',
    '  1. キャッシュした入力の',
    '     トークンは別に数える。',
    '',
    '費用はトークンの数で',
    '決まる。`トークン` は',
    'トークナイザによる。',
    '',
    '| 軸 | 測り方 |',
    '| --- | --- |',
    '| 費用 | 入力・出力トークン |',
    '',
    '```ts',
    'const トークン = 1;',
    '```',
    '',
    '> ```',
    '> トークン()',
    '> ```',
    '',
    '-',
    '- ',
    '  ```',
    '  トークン(2)',
    '  ```',
    '',
    '![トークンの図](a.png)',
    '',
    '<div>トークン</div>',
    '',
    'snake\\_case のトークン[^トークン]と [[トークン]]。',
    '',
    'トークン &amp; [注](トークン.md)',
  ];
  const source = lines.join('\n');
  const results = lines.flatMap((preview, index) =>
    preview.includes('トークン')
      ? [land(source, { query: 'トークン', line: index + 1, preview })]
      : [],
  );
  assert.deepEqual(results, [
    '目的: 128k [トークン]以上の文脈で、/どこに置いたトークンでも使えるか。',
    '目的: 128k トークン以上の文脈で、/どこに置いた[トークン]でも使えるか。',
    '評価コストが大きい。平均 90k [トークン]で、/トークンの単価が効く。',
    '評価コストが大きい。平均 90k トークンで、/[トークン]の単価が効く。',
    'キャッシュした入力の/[トークン]は別に数える。',
    '費用は[トークン]の数で/決まる。トークン は/トークナイザによる。',
    '費用はトークンの数で/決まる。[トークン] は/トークナイザによる。',
    '入力・出力[トークン]',
    'const [トークン] = 1;',
    '[トークン]()',
    '[トークン](2)',
    '|image-block',
    '<div>[トークン]</div>',
    'snake\\_case の[トークン][^トークン]と [[トークン]]。',
    // A text with a character reference in it does not line up with its source.
    '|トークン & 注',
  ]);
});
test('a column picks the link over earlier same text, and the first stands in when it is gone', () => {
  const source = 'note before [note](note.md)';
  const target = { query: 'note', line: 1, preview: source };
  assert.deepEqual(sourceMatch(source, { ...target, column: 13 }), { from: 13, to: 17 });
  assert.deepEqual(sourceMatch(source, target), { from: 0, to: 4 });
  assert.deepEqual(sourceMatch(source, { ...target, column: 5 }), { from: 0, to: 4 });
  assert.equal(land(source, { ...target, column: 13 }), 'note before [note]');
});
test('CRLF source navigation uses CodeMirror offsets without rewriting file encoding', () => {
  const source = 'first\r\n\r\nneedle\r\n';
  const state = EditorState.create({
    doc: source,
    extensions: [EditorState.lineSeparator.of('\r\n')],
  });
  const match = sourceMatch(state.doc.toString(), { query: 'needle', line: 3, preview: 'needle' })!;
  assert.equal(state.doc.sliceString(match.from, match.to), 'needle');
  assert.equal(state.sliceDoc(), source);
});

test('CR source navigation preserves line endings and selects the search result', () => {
  const source = 'first\r\rneedle\r';
  const state = EditorState.create({
    doc: source,
    extensions: [EditorState.lineSeparator.of('\r')],
  });
  const match = sourceMatch(state.doc.toString(), { query: 'needle', line: 3, preview: 'needle' })!;
  assert.equal(state.doc.sliceString(match.from, match.to), 'needle');
  assert.equal(state.sliceDoc(), source);
});

test('quote navigation preserves input order for ties, duplicates and same-line matches', () => {
  const source = 'zero\none\none\nthree\nfour\n';
  assert.equal(nearest(source, []), undefined);
  assert.equal(nearest(source, [9], 20), 9);
  assert.equal(nearest(source, [19, 0, 13, 5, 9]), 19);
  assert.equal(nearest(source, [19, 0, 13, 5, 9], 3), 9);
  assert.equal(nearest(source, [19, 0, 13, 5], 3), 13);
  assert.equal(nearest(source, [5, 13], 3), 5);
  assert.equal(nearest(source, [7, 5, 7], 2), 7);
  // The newline itself belongs to its preceding line; the next offset starts a new one.
  assert.equal(nearest(source, [4, 5], 1), 4);
  assert.equal(nearest(source, [4, 5], 2), 5);
  assert.equal(nearest(source, [0, source.length], 6), source.length);
});

test('a repeated quote in a long document resolves to the requested occurrence', () => {
  const source = 'Repeated quote\n'.repeat(8000);
  const positions = positionsOf(source, 'Repeated quote');
  assert.equal(nearest(source, positions, 4000), 3999 * 15);
  // Callers may pass candidates in either order.
  assert.equal(nearest(source, positions.reverse(), 4000), 3999 * 15);
});

test('A result inside a toggle lands on its own block, past the title', () => {
  const source =
    '<details>\n<summary>More words</summary>\n\nfirst\n\nhidden words\n\n</details>\n';
  assert.equal(land(source, { query: 'hidden', line: 6, preview: '' }), '[hidden] words');
  assert.equal(land(source, { query: 'More', line: 2, preview: '' }), '[More] words');
});

test('A result in a formula selects its place in the TeX', () => {
  const source = 'before\n\n$$\nx_{ab} + ab\n$$\n';
  assert.equal(land(source, { query: 'ab', line: 4, preview: '', column: 9 }), 'x_{ab} + [ab]');
});
