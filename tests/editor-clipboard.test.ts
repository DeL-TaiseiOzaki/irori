import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Schema, type Node } from '@milkdown/kit/prose/model';
import { copiedSlice } from '../src/editor/clipboard';

/** The shape of the note editor's schema that copying and linking depend on. */
const schema = new Schema({
  nodes: {
    doc: { content: 'block+' },
    paragraph: { group: 'block', content: 'inline*' },
    heading: { group: 'block', content: 'inline*' },
    bullet_list: { group: 'block', content: 'list_item+' },
    list_item: { content: 'paragraph block*' },
    code_block: { group: 'block', content: 'text*', code: true, marks: '' },
    text: { group: 'inline' },
  },
  marks: {
    link: { attrs: { href: {} }, inclusive: true },
    inlineCode: { code: true },
  },
});
const { paragraph, heading, bullet_list, list_item, code_block } = schema.nodes;
const p = (text = '') => paragraph.create(null, text ? schema.text(text) : null);
const doc = (...blocks: Node[]) => schema.nodes.doc.create(null, blocks);
const plain = (node: Node, from: number, to: number) => {
  const slice = copiedSlice(node.slice(from, to));
  return slice.content.textBetween(0, slice.content.size, '\n\n');
};

test('A copy that ends at the start of the next block carries only what is selected', () => {
  const first = 'First paragraph plain text here.';
  const list = doc(p(first), bullet_list.create(null, list_item.create(null, p('item one'))));
  // From the start of the paragraph to the start of the list item's text.
  const listText = first.length + 2 + 3;
  const slice = copiedSlice(list.slice(1, listText));
  assert.equal(slice.content.childCount, 1);
  assert.equal(slice.content.firstChild!.type, paragraph);
  assert.equal(slice.openEnd, 0);
  assert.equal(plain(list, 1, listText), first);
  const headed = doc(p('Second para.'), heading.create(null, schema.text('Next')));
  assert.equal(plain(headed, 1, 'Second para.'.length + 3), 'Second para.');
  // The same at the start: from the end of one block into the next.
  assert.equal(plain(headed, 'Second para.'.length + 1, headed.content.size - 1), 'Next');
  // Text cut on both sides, and blocks selected whole, stay as they are.
  const whole = list.slice(3, 8);
  assert.equal(copiedSlice(whole), whole);
  assert.equal(copiedSlice(list.slice(0, list.content.size)).content.childCount, 2);
  // Nothing but the edge between two blocks is nothing.
  assert.equal(copiedSlice(headed.slice(13, 15)).size, 0);
});
