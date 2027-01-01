import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Schema, type Node } from '@milkdown/kit/prose/model';
import {
  EditorState,
  NodeSelection,
  TextSelection,
  type Transaction,
} from '@milkdown/kit/prose/state';
import type { EditorView } from '@milkdown/kit/prose/view';
import {
  blockPos,
  deleteBlock,
  insertBlock,
  isolateLine,
  moveBlock,
  turnInto,
  writeBelow,
} from '../src/editor/block-commands';

const block = (content: string, more = {}) => ({ group: 'block', content, ...more });
const schema = new Schema({
  nodes: {
    doc: { content: 'block+' },
    paragraph: block('inline*'),
    heading: block('inline*', { attrs: { level: { default: 1 } } }),
    blockquote: block('block+'),
    bullet_list: block('list_item+'),
    ordered_list: block('list_item+', { attrs: { order: { default: 1 } } }),
    list_item: {
      content: 'paragraph block*',
      attrs: {
        checked: { default: null },
        listType: { default: 'bullet' },
        label: { default: '•' },
      },
    },
    toggle: block('toggle_summary block+'),
    toggle_summary: { content: 'text*' },
    code_block: block('text*', { code: true }),
    hr: block(''),
    hardbreak: { inline: true, group: 'inline', attrs: { isInline: { default: false } } },
    irori_inline: { inline: true, group: 'inline', atom: true, attrs: { value: {} } },
    text: { group: 'inline' },
  },
});
const n = (type: string, attrs: object | null, ...content: Array<Node | string>) =>
  schema.node(
    type,
    attrs,
    content.map((child) => (typeof child === 'string' ? schema.text(child) : child)),
  );
const p = (...content: Array<Node | string>) => n('paragraph', null, ...content);
const li = (...content: Node[]) => n('list_item', null, ...content);
const ul = (...items: Node[]) => n('bullet_list', null, ...items);
const soft = () => n('hardbreak', { isInline: true });

/** A state with the cursor at the end of the first text that is `at`. */
function state(at: string, ...blocks: Node[]) {
  const doc = n('doc', null, ...blocks);
  let pos = -1;
  doc.descendants((node, from) => {
    if (pos < 0 && node.text?.includes(at)) pos = from + node.text.indexOf(at) + at.length;
    return pos < 0;
  });
  return EditorState.create({ doc, selection: TextSelection.create(doc, pos) });
}
const shape = (tr: Transaction) => {
  tr.doc.check();
  return tr.doc.toString().slice('doc('.length, -1);
};
const turned = (before: EditorState, kind: Parameters<typeof turnInto>[2], line = true) => {
  const tr = isolateLine(before.tr);
  return turnInto(tr, blockPos(tr.selection.$head, line)!, kind);
};

test('Turn into changes only the line the cursor is on, which stays in its words', () => {
  const callout = n('blockquote', null, p(n('irori_inline', { value: '[!NOTE]' }), soft(), 'body'));
  for (const [name, word, blocks, kind, written, line] of [
    ['a line', 'one', [p('one'), p('two')], 'h2', 'heading("one"), paragraph("two")'],
    [
      'a line of a wrapped paragraph',
      'two',
      [p('one', soft(), 'two', soft(), 'three')],
      'quote',
      'paragraph("one"), blockquote(paragraph("two")), paragraph("three")',
    ],
    [
      'an item, which leaves its list',
      'b',
      [ul(li(p('a')), li(p('b')), li(p('c')))],
      'h1',
      'bullet_list(list_item(paragraph("a"))), heading("b"), bullet_list(list_item(paragraph("c")))',
    ],
    [
      'a line between two lists, which joins them',
      'b',
      [ul(li(p('a'))), p('b'), ul(li(p('c')))],
      'bullet',
      'bullet_list(list_item(paragraph("a")), list_item(paragraph("b")), list_item(paragraph("c")))',
    ],
    [
      'a line in a callout, which stays inside it',
      'body',
      [callout],
      'h3',
      'blockquote(paragraph(irori_inline), heading("body"))',
    ],
    ['the callout by its own menu', 'body', [callout], 'text', 'paragraph("body")', false],
  ] as [string, string, Node[], Parameters<typeof turnInto>[2], string, boolean?][]) {
    const tr = turned(state(word, ...blocks), kind, line);
    assert.equal(shape(tr), written, name);
    const { parent, parentOffset } = tr.selection.$head;
    assert.deepEqual([parent.textContent, parentOffset], [word, word.length], name);
  }
  const task = turned(state('a', ul(li(p('a')))), 'task');
  assert.equal(task.doc.firstChild!.firstChild!.attrs.checked, false);
});

test('A new block takes an empty line’s place, else comes after it', () => {
  const rule = schema.nodes.hr.create();
  const empty = EditorState.create({ doc: n('doc', null, p(), p('after')) });
  assert.equal(shape(insertBlock(empty.tr, rule, false)), 'hr, paragraph("after")');
  assert.equal(
    shape(insertBlock(state('a', p('a')).tr, rule, false)),
    'paragraph("a"), hr, paragraph',
  );
  const item = state('a', ul(li(p('a'))));
  assert.equal(
    shape(insertBlock(item.tr, schema.nodes.code_block.create(), true)),
    'bullet_list(list_item(paragraph("a"), code_block))',
  );
});

test('Words go below a selected block, never in its place', () => {
  const below = (...blocks: Node[]) => {
    const doc = n('doc', null, ...blocks);
    let pos = -1;
    doc.descendants((node, at) => {
      if (node.type.name === 'hr') pos = at;
    });
    const tr = writeBelow(EditorState.create({ doc, selection: NodeSelection.create(doc, pos) }))!;
    return shape(tr.insertText('b'));
  };
  const rule = n('hr', null);
  assert.equal(below(p('a'), rule), 'paragraph("a"), hr, paragraph("b")');
  assert.equal(below(rule, p('a')), 'hr, paragraph("b"), paragraph("a")');
  // An empty line already there is the one.
  assert.equal(below(rule, p(), p('a')), 'hr, paragraph("b"), paragraph("a")');
  assert.equal(writeBelow(state('a', p('a'))), undefined);
});

test('A block moves past its neighbours, and deleting leaves no empty list behind', () => {
  const run = (from: EditorState, change: (view: EditorView) => void) => {
    let tr: Transaction | undefined;
    change({ state: from, dispatch: (next: Transaction) => (tr = next) } as unknown as EditorView);
    return tr && shape(tr);
  };
  const two = state('b', p('a'), p('b'));
  const at = blockPos(two.selection.$head)!;
  assert.equal(
    run(two, (view) => moveBlock(view, at, -1)),
    'paragraph("b"), paragraph("a")',
  );
  assert.equal(
    run(two, (view) => moveBlock(view, at, 1)),
    undefined,
  );
  const list = state('x', ul(li(p('x'))), p('y'));
  assert.equal(
    run(list, (view) => deleteBlock(view, blockPos(list.selection.$head)!)),
    'paragraph("y")',
  );
  const toggle = state('in', n('toggle', null, n('toggle_summary', null, 't'), p('in')));
  assert.equal(
    run(toggle, (view) => deleteBlock(view, blockPos(toggle.selection.$head)!)),
    'toggle(toggle_summary("t"), paragraph)',
  );
});
