import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Fragment, Schema, type Node } from '@milkdown/kit/prose/model';
import { history, undo } from '@milkdown/kit/prose/history';
import { EditorState, TextSelection, type Transaction } from '@milkdown/kit/prose/state';
import {
  brokenLines,
  cellLines,
  copiedSlice,
  isTable,
  linkPasted,
  textLines,
} from '../src/editor/clipboard';
import { linkEdges, linkTyped, typedLink } from '../src/editor/link-typing';

/** The shape of the note editor's schema that copying and linking depend on. */
const schema = new Schema({
  nodes: {
    doc: { content: 'block+' },
    paragraph: { group: 'block', content: 'inline*' },
    heading: { group: 'block', content: 'inline*' },
    bullet_list: { group: 'block', content: 'list_item+' },
    list_item: { content: 'paragraph block*' },
    code_block: { group: 'block', content: 'text*', code: true, marks: '' },
    hr: { group: 'block' },
    irori_literal: { group: 'block', attrs: { value: {} } },
    'image-block': { group: 'block', attrs: { src: {}, alt: {}, caption: {} } },
    text: { group: 'inline' },
    hardbreak: { group: 'inline', inline: true },
    image: { group: 'inline', inline: true, attrs: { src: {}, alt: {}, title: {} } },
    irori_inline: { group: 'inline', inline: true, attrs: { value: {} } },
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

test('Lines pasted into a table cell stay in it, parted by breaks; a copied table is a table', () => {
  const { hardbreak, hr, irori_literal } = schema.nodes;
  const said = (lines: Fragment[]) =>
    lines.map((line) => line.textBetween(0, line.size, null, (node) => `[${node.attrs.src}]`));
  const picture = schema.nodes['image-block'].create({ src: 'a.png', alt: '', caption: 'A' });
  const pasted = doc(
    p('first'),
    p(),
    bullet_list.create(null, [
      list_item.create(null, p('second')),
      list_item.create(null, [p('third'), p('fourth')]),
    ]),
    hr.create(),
    paragraph.create(null, [schema.text('fifth'), hardbreak.create(), schema.text('sixth')]),
    picture,
    code_block.create(null, schema.text('a = 1\n\n  b = 2')),
    irori_literal.create({ value: '<div>\n</div>' }),
  ).content;
  assert.deepEqual(said(cellLines(pasted)), [
    ...['first', 'second', 'third', 'fourth', 'fifth', 'sixth', '[a.png]'],
    ...['a = 1', '  b = 2', '<div>', '</div>'],
  ]);
  assert.deepEqual(said(cellLines(p('one word').content)), ['one word']);

  // Plain text is Markdown a line at a time; a line that would be more than words stays as typed.
  const link = schema.marks.link.create({ href: 'b' });
  const parse = (text: string) => {
    if (text === '![](a.png)') return doc(picture);
    if (text === '- item') return doc(bullet_list.create(null, list_item.create(null, p('item'))));
    if (text === '[a](b)') return doc(paragraph.create(null, schema.text('a', [link])));
    return doc(p(text));
  };
  const lines = textLines('one\r\n\r\n- item\n[a](b)\n![](a.png)\n', parse);
  assert.deepEqual(said(lines), ['one', '- item', 'a', '[a.png]']);
  assert.deepEqual(lines[2].firstChild!.marks, [link]);

  const cell = paragraph.create(null, brokenLines(lines.slice(0, 3)));
  cell.check();
  assert.deepEqual(
    cell.children.map((node) => node.text ?? node.attrs.value),
    ['one', '<br />', '- item', '<br />', 'a'],
  );

  // A copied table is not text of several lines.
  const cells = '<table><tr><td>a</td><td>b</td></tr></table>';
  assert.ok(isTable(cells));
  assert.ok(
    isTable(`<html><head><style>td {}</style></head><!--StartFragment-->${cells}&nbsp;\n</html>`),
  );
  assert.ok(!isTable(`<p>before</p>${cells}`));
  assert.ok(!isTable('<p>one</p><p>two</p>'));
  assert.ok(!isTable(''));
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

test('What is written at a link’s end is not its name, but an edit of the name goes on', () => {
  const link = schema.marks.link.create({ href: 'a.md' });
  const note = doc(paragraph.create(null, [schema.text('see '), schema.text('note', [link])]));
  const [start, end] = [5, 9];
  const opened = EditorState.create({ doc: note, plugins: [linkEdges(link.type)] });
  const select = (state: EditorState, from: number, to = from) =>
    state.apply(state.tr.setSelection(TextSelection.create(state.doc, from, to)));
  const type = (state: EditorState, text: string) =>
    [...text].reduce((typed, letter) => typed.apply(typed.tr.insertText(letter)), state);
  const says = (state: EditorState) =>
    state.doc.firstChild!.children.map(({ text, marks }) => (marks.length ? `[${text}]` : text));
  const atEnd = select(opened, end);
  assert.deepEqual(says(type(atEnd, ' it')), ['see ', '[note]', ' it']);
  assert.deepEqual(says(type(select(opened, end - 1), 'x')), ['see ', '[notxe]']);
  // An arrow key brings the link along from inside; a further one steps into it.
  const from = select(opened, end - 1);
  const arrow = from.tr.setSelection(TextSelection.create(note, end)).setStoredMarks([link]);
  assert.deepEqual(says(type(from.apply(arrow), 's')), ['see ', '[note]', 's']);
  const into = atEnd.apply(atEnd.tr.setStoredMarks([link]));
  assert.deepEqual(says(type(into, 's')), ['see ', '[notes]']);
  // Correcting its last letter, or writing over all of it, is still the name.
  const cut = atEnd.apply(atEnd.tr.delete(end - 1, end));
  assert.deepEqual(says(type(cut, 'es')), ['see ', '[notes]']);
  assert.deepEqual(says(type(select(opened, start, end), 'page')), ['see ', '[page]']);
  // What stood after it is not: a letter written there after a deletion is plain.
  const after = type(atEnd, ' it');
  const back = select(after, end, end + 3);
  assert.deepEqual(says(type(back.apply(back.tr.deleteSelection()), 's')), ['see ', '[note]', 's']);
});

test('An address that links to itself opens what it says once it is corrected', () => {
  const type = schema.marks.link;
  const edit = (
    href: string,
    text: string,
    change: (state: EditorState, at: number) => Transaction,
  ) => {
    const linked = schema.text(text, [type.create({ href })]);
    const note = doc(paragraph.create(null, [schema.text('see '), linked, schema.text(' now')]));
    const at = 5 + text.length;
    const state = EditorState.create({
      doc: note,
      selection: TextSelection.create(note, at),
      plugins: [linkEdges(type), history()],
    });
    return state.apply(change(state, at));
  };
  const links = (state: EditorState) =>
    state.doc.children.flatMap(({ children }) =>
      children.flatMap(({ text, marks }) => (marks.length ? [text, marks[0].attrs.href] : [])),
    );
  const [wrong, right] = ['https://example.invalid/reprot', 'https://example.invalid/report'];
  const typed = (state: EditorState, text: string) =>
    [...text].reduce((now, letter) => now.apply(now.tr.insertText(letter)), state);
  // Its last letters, one by one, and undone again.
  let state = edit(wrong, wrong, (it, at) => it.tr.delete(at - 3, at));
  state = typed(state, 'ort');
  assert.deepEqual(links(state), [right, right]);
  while (undo(state, (tr) => (state = state.apply(tr))));
  assert.deepEqual(links(state), [wrong, wrong]);
  // As Markdown links an address written without its scheme.
  const cut = (it: EditorState, at: number) => it.tr.delete(at - 1, at);
  assert.deepEqual(links(edit('http://www.example.invalid', 'www.example.invalid', cut)), [
    'www.example.invali',
    'http://www.example.invali',
  ]);
  // A name of its own, one that is no address any more, and a version from outside.
  assert.deepEqual(links(edit(wrong, 'Report', cut)), ['Repor', wrong]);
  const named = (it: EditorState, at: number) => it.tr.insertText('it', 5, at);
  assert.deepEqual(links(edit(wrong, wrong, named)), ['it', wrong]);
  const outside = (it: EditorState, at: number) => cut(it, at).setMeta('addToHistory', false);
  assert.deepEqual(links(edit(wrong, wrong, outside)), [wrong.slice(0, -1), wrong]);
  // A line broken in it, and joined again.
  const broken = edit(wrong, wrong, (it, at) => it.tr.split(at - 3));
  assert.deepEqual(links(broken.apply(broken.tr.join(2 + 4 + wrong.length - 3))), [wrong, wrong]);
});
