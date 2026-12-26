import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Schema, type Node } from '@milkdown/kit/prose/model';
import { EditorState, NodeSelection, TextSelection } from '@milkdown/kit/prose/state';
import { blockIn, follow } from '../src/editor/held-range';
import { selectsCell } from '../src/editor/table-press';

const schema = new Schema({
  nodes: {
    doc: { content: 'block+' },
    paragraph: { group: 'block', content: 'text*' },
    table: { group: 'block', content: 'table_row+', tableRole: 'table' },
    table_row: { content: 'table_cell+', tableRole: 'row' },
    table_cell: { content: 'paragraph', tableRole: 'cell' },
    text: {},
  },
});
const p = (text: string) => schema.node('paragraph', null, [schema.text(text)]);
const state = (...blocks: Node[]) => EditorState.create({ doc: schema.node('doc', null, blocks) });

test('The place a box writes to moves with the words it stands at', () => {
  const { tr } = state(p('one two three'));
  const two = { from: 5, to: 8 };
  assert.deepEqual(follow(two, state(p('one two three')).tr.insertText('and ', 1).mapping), {
    from: 9,
    to: 12,
  });
  // Written right beside it is not in it; written inside it is.
  assert.deepEqual(follow(two, state(p('one two three')).tr.insertText('x', 8).mapping), two);
  assert.deepEqual(follow(two, state(p('one two three')).tr.insertText('x', 6).mapping), {
    from: 5,
    to: 9,
  });
  assert.equal(follow(two, tr.delete(4, 9).mapping), undefined, 'its words are gone');
  // A place between letters stays one, and is gone with both its sides.
  const at = { from: 5, to: 5 };
  assert.deepEqual(follow(at, state(p('one two three')).tr.delete(1, 3).mapping), {
    from: 3,
    to: 3,
  });
  assert.equal(follow(at, state(p('one two three')).tr.delete(3, 8).mapping), undefined);
});

test('A menu acts on its own block, wherever that is, or on none', () => {
  // Alpha, Beta, Gamma: Beta fills 7 to 13.
  const before = state(p('Alpha'), p('Beta'), p('Gamma'));
  const beta = { from: 7, to: 13 };
  assert.equal(blockIn(before.doc, beta), 7);
  const after = (tr: typeof before.tr) => blockIn(tr.doc, follow(beta, tr.mapping));
  assert.equal(after(before.tr.insert(0, p('New'))), 12);
  assert.equal(after(before.tr.insertText('ter', 12)), 7, 'written in, it is the same block');
  assert.equal(after(before.tr.delete(7, 13)), undefined, 'gone, its neighbour is not it');
  assert.equal(after(before.tr.delete(5, 9)), undefined, 'one with the block before');
  assert.equal(after(before.tr.split(10)), undefined, 'parted');
});

test('A press in a cell never selects all that the cell holds', () => {
  const cell = (text: string) => schema.node('table_cell', null, [p(text)]);
  const before = state(
    p('Before'),
    schema.node('table', null, [schema.node('table_row', null, [cell('a'), cell('b')])]),
  );
  const places: number[] = [];
  before.doc.descendants((node, pos) => void (node.type.name === 'paragraph' && places.push(pos)));
  const [outside, inside] = places;
  const select = (pos: number) => before.tr.setSelection(NodeSelection.create(before.doc, pos));
  assert.ok(selectsCell(select(inside), before));
  assert.ok(!selectsCell(select(outside), before), 'a block of the note may be selected');
  const caret = before.tr.setSelection(TextSelection.create(before.doc, inside + 1));
  assert.ok(!selectsCell(caret, before));
});
