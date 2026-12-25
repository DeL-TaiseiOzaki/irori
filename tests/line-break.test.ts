import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Schema, type Node } from '@milkdown/kit/prose/model';
import { EditorState, TextSelection } from '@milkdown/kit/prose/state';
import { breakLine } from '../src/editor/line-break';

const inline = { group: 'inline', inline: true };
const schema = new Schema({
  nodes: {
    doc: { content: 'block+' },
    paragraph: { group: 'block', content: 'inline*' },
    heading: { group: 'block', content: 'inline*' },
    blockquote: { group: 'block', content: 'block+' },
    list_item: { group: 'block', content: 'paragraph block*' },
    table: { group: 'block', content: 'table_row+', tableRole: 'table' },
    table_row: { content: 'table_cell+', tableRole: 'row' },
    table_cell: { content: 'paragraph', tableRole: 'cell', isolating: true },
    text: { group: 'inline' },
    hardbreak: inline,
    irori_inline: { ...inline, attrs: { value: {} } },
  },
  marks: { strong: {} },
});
const { nodes, marks } = schema;
const { paragraph, heading, hardbreak } = nodes;
const link = nodes.irori_inline.create({ value: '[[Page]]' });

/** A line as it reads: `/` a break, `<br />` one in a cell. */
const reads = (line: Node) =>
  line.children
    .map((node) => (node.type === hardbreak ? '/' : (node.text ?? node.attrs.value)))
    .join('');

/** What Shift+Enter makes of the only line with words, at a place in it or over a selection. */
function press(doc: Node, from: number, to = from) {
  let start = 0;
  doc.descendants((node, pos) => {
    if (node.isTextblock) start ||= pos + 1;
  });
  const selection = TextSelection.create(doc, start + from, start + to);
  let state = EditorState.create({ doc, selection });
  if (!breakLine(state, (tr) => (state = state.apply(tr)))) return undefined;
  state.doc.check();
  return { line: reads(state.selection.$from.parent), at: state.selection.$from.parentOffset };
}

test('Shift+Enter breaks a line at the cursor and takes nothing out, wherever the line ends', () => {
  const words = [schema.text('ab'), link, schema.text('cd', [marks.strong.create()])];
  const letters = ['a', 'b', '[[Page]]', 'c', 'd'];
  const kinds: [string, (line: Node[]) => Node][] = [
    ['paragraph', (line) => paragraph.create(null, line)],
    ['heading', (line) => heading.create(null, line)],
    ['quote', (line) => nodes.blockquote.create(null, paragraph.create(null, line))],
    ['item', (line) => nodes.list_item.create(null, paragraph.create(null, line))],
  ];
  for (const [kind, block] of kinds)
    for (const ends of [[], [hardbreak.create()], [hardbreak.create(), hardbreak.create()]]) {
      const doc = nodes.doc.create(null, block([...words, ...ends]));
      const all = [...letters, ...ends.map(() => '/')];
      for (let at = 0; at < all.length; at++)
        assert.deepEqual(
          press(doc, at),
          { line: [...all.slice(0, at), '/', ...all.slice(at)].join(''), at: at + 1 },
          `${kind} with ${ends.length} breaks at its end, at ${at}`,
        );
      // At the very end it is Milkdown's: a break, or a new paragraph in place of one.
      assert.equal(press(doc, all.length), undefined);
      assert.deepEqual(press(doc, 1, 4), { line: `a/d${'/'.repeat(ends.length)}`, at: 2 });
    }
});

test('In a table cell, Shift+Enter writes the break Markdown has there', () => {
  const row = (...cells: Node[][]) =>
    nodes.table_row.create(
      null,
      cells.map((line) => nodes.table_cell.create(null, paragraph.create(null, line))),
    );
  const doc = nodes.doc.create(null, nodes.table.create(null, row([schema.text('ab')], [link])));
  assert.deepEqual(
    [0, 1, 2].map((at) => press(doc, at)),
    [
      { line: '<br />ab', at: 1 },
      { line: 'a<br />b', at: 2 },
      { line: 'ab<br />', at: 3 },
    ],
  );
});
