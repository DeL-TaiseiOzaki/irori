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

/** What it selects in the source, in the line it stands on. */
function mark(source: string, target: SearchTarget) {
  const found = sourceMatch(source, target);
  if (!found) return null;
  const { from, to } = found;
  const before = source.slice(0, from).split('\n').at(-1);
  return `${before}[${source.slice(from, to)}]${source.slice(to).split('\n')[0]}`;
}

test('A result selects its own words on the page and in the source, or leads to its paragraph where the page does not show them', () => {
  const details =
    '<details>\n<summary>More words</summary>\n\nfirst\n\nhidden words\n\n</details>\n';
  const cases: {
    name: string;
    note: string;
    query: string;
    line?: number;
    column?: number;
    /** The line as it was when the search read it, where the note has changed since. */
    preview?: string;
    source: string | null;
    page: string | null;
  }[] = [
    {
      name: 'through bold text',
      note: 'a **needle**',
      query: 'needle',
      source: 'a **[needle]**',
      page: 'a [needle]',
    },
    {
      name: 'a mark the page does not show',
      note: 'a **needle**',
      query: '**',
      source: 'a [**]needle**',
      page: '|a needle',
    },
    // Another place that holds the word is not the one that was found.
    {
      name: 'a line changed since',
      note: 'needle replaced',
      query: 'needle',
      preview: 'a **needle**',
      source: null,
      page: null,
    },
    {
      name: 'a line no longer there',
      note: 'a **needle**',
      query: 'needle',
      line: 10,
      preview: 'a **needle**',
      source: null,
      page: null,
    },
    {
      name: 'after a letter whose lower case is longer',
      note: 'İ needle',
      query: 'needle',
      source: 'İ [needle]',
      page: 'İ [needle]',
    },
    {
      name: 'only in an address, beside words that read the same',
      note: '**nee**dle [other](needle)',
      query: 'needle',
      source: '**nee**dle [other]([needle])',
      page: '|needle other',
    },
    {
      name: 'after words that read the same only without their marks',
      note: '**nee**dle and needle',
      query: 'needle',
      source: '**nee**dle and [needle]',
      page: '|needle and needle',
    },
    {
      name: 'in a label and its address',
      note: '[needle](needle)',
      query: 'needle',
      source: '[[needle]](needle)',
      page: '[needle]',
    },
    {
      name: 'in an address first, then in the text',
      note: '[other](needle) and needle',
      query: 'needle',
      source: '[other]([needle]) and needle',
      page: 'other and [needle]',
    },
    // A backlink knows the column of its link; one that is gone gives way to the first.
    {
      name: 'a link after the same word',
      note: 'note before [note](note.md)',
      query: 'note',
      column: 13,
      source: 'note before [[note]](note.md)',
      page: 'note before [note]',
    },
    {
      name: 'no column',
      note: 'note before [note](note.md)',
      query: 'note',
      source: '[note] before [note](note.md)',
      page: '[note] before note',
    },
    {
      name: 'a column where the word no longer is',
      note: 'note before [note](note.md)',
      query: 'note',
      column: 5,
      source: '[note] before [note](note.md)',
      page: '[note] before note',
    },
    {
      name: 'inside a toggle',
      note: details,
      query: 'hidden',
      line: 6,
      source: '[hidden] words',
      page: '[hidden] words',
    },
    {
      name: 'in the title of a toggle',
      note: details,
      query: 'More',
      line: 2,
      source: '<summary>[More] words</summary>',
      page: '[More] words',
    },
    {
      name: 'in a formula',
      note: 'before\n\n$$\nx_{ab} + ab\n$$\n',
      query: 'ab',
      line: 4,
      column: 9,
      source: 'x_{ab} + [ab]',
      page: 'x_{ab} + [ab]',
    },
    {
      name: 'in a diagram, after quotes and items that hold the word',
      note: '> The first needle,\n> and a needle.\n\n- An item\n  with a needle.\n\n```mermaid\ngraph TD; A-->needle\n```\n',
      query: 'needle',
      line: 8,
      source: 'graph TD; A-->[needle]',
      page: 'graph TD; A-->[needle]',
    },
  ];
  for (const { name, note, query, line = 1, column, source, page, preview } of cases) {
    const target = { query, line, column, preview: preview ?? note.split('\n')[line - 1] };
    assert.equal(mark(note, target), source, `${name}, in the source`);
    assert.equal(land(note, target), page, `${name}, on the page`);
  }

  // Every place of a word that a note holds throughout.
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
test('A result on a later line is found whatever ends the lines of the file', () => {
  for (const [name, ending] of [
    ['LF', '\n'],
    ['CRLF', '\r\n'],
    ['CR', '\r'],
  ]) {
    const source = ['# Title', '', 'needle first', '', 'needle second', ''].join(ending);
    const target = { query: 'NEEDLE', line: 5, preview: 'needle second' };
    // The source editor counts every line's end as one character, whatever is in the file.
    const { doc } = EditorState.create({
      doc: source,
      extensions: [EditorState.lineSeparator.of(ending)],
    });
    const match = sourceMatch(doc.toString(), target)!;
    assert.equal(doc.sliceString(match.from, match.to), 'needle', name);
    assert.equal(doc.lineAt(match.from).number, 5, name);
    // The page is given the file's text as it is; a file of CR alone is no page of its own.
    if (ending !== '\r') assert.equal(land(source, target), '[needle] second', name);
  }
});

test('A quote that stands in several places is taken nearest to the line it was noted on', () => {
  const source = 'zero\none\none\nthree\nfour\n';
  for (const [name, positions, line, found] of [
    ['nowhere', [], 1, undefined],
    ['one place, however far', [9], 20, 9],
    ['no line: the first given', [19, 0, 13], undefined, 19],
    ['on the line', [19, 0, 13, 5, 9], 3, 9],
    ['two lines as near: the first given', [19, 0, 13, 5], 3, 13],
    ['the same in the other order', [5, 13], 3, 5],
    ['two on the line: the first given', [7, 5, 7], 2, 7],
    // A line's end belongs to it; the next place starts a new one.
    ['the end of a line', [4, 5], 1, 4],
    ['the start of the next', [4, 5], 2, 5],
    ['past the last line', [0, source.length], 6, source.length],
  ] as [string, number[], number | undefined, number | undefined][])
    assert.equal(nearest(source, positions, line), found, name);
});
