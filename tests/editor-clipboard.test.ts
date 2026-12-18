import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Schema, type Node } from '@milkdown/kit/prose/model';
import { EditorState, TextSelection } from '@milkdown/kit/prose/state';
import { copiedSlice, linkPasted } from '../src/editor/clipboard';
import { linkTyped, typedLink } from '../src/editor/link-typing';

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

test('Pasting an address over selected words links them', () => {
  const link = schema.marks.link;
  const state = (node: Node, from: number, to: number) =>
    EditorState.create({ doc: node, selection: TextSelection.create(node, from, to) });
  const note = doc(p('see END here'));
  const linked = linkPasted(state(note, 5, 8), ' https://example.com/page\n', link)!;
  const words = linked.doc.firstChild!.child(1);
  assert.equal(words.text, 'END');
  assert.equal(words.marks[0].attrs.href, 'https://example.com/page');
  assert.equal(linked.doc.textContent, 'see END here');
  assert.ok(linkPasted(state(note, 5, 8), 'mailto:someone@example.com', link));
  // Anything else pastes as before: no selection, other text, more than one block, or code.
  for (const [node, from, to, text] of [
    [note, 5, 5, 'https://example.com'],
    [note, 5, 8, 'not a link'],
    [note, 5, 8, 'https://example.com two'],
    [doc(p('one'), p('two')), 2, 7, 'https://example.com'],
    [doc(code_block.create(null, schema.text('code'))), 1, 3, 'https://example.com'],
    [
      doc(paragraph.create(null, schema.text('code', [schema.marks.inlineCode.create()]))),
      1,
      3,
      'https://example.com',
    ],
  ] as const)
    assert.equal(linkPasted(state(node, from, to), text, link), null, `${text} ${from}-${to}`);
});

test('Typing the Markdown link syntax makes a link', () => {
  const link = schema.marks.link;
  const typed = (before: string) => typedLink.exec(`${before})`);
  assert.deepEqual(typed('see [the first note](First%20note.md')?.slice(1), [
    'the first note',
    'First%20note.md',
  ]);
  for (const before of [
    '![an image](figure.png',
    '\\[escaped](x.md',
    '[^note](x.md',
    '[a piece \ufffc](x.md',
    '[spaced](a b.md',
    '[](x.md',
  ])
    assert.equal(typed(before), null, before);
  const text = 'see [the first note](First%20note.md';
  const note = doc(p(text));
  const state = EditorState.create({
    doc: note,
    selection: TextSelection.create(note, text.length + 1),
  });
  const match = typed(text)!;
  const start = 1 + match.index!;
  const tr = linkTyped(state, match, start, text.length + 1, link)!;
  const after = tr.doc.firstChild!;
  assert.equal(after.textContent, 'see the first note');
  assert.equal(after.child(1).marks[0].attrs.href, 'First%20note.md');
  // The next letter typed is no longer part of the link.
  assert.deepEqual(tr.storedMarks, []);
});
