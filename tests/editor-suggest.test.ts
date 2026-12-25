import { test } from 'node:test';
import assert from 'node:assert/strict';
import { history, undo } from '@milkdown/kit/prose/history';
import { Schema } from '@milkdown/kit/prose/model';
import { EditorState, TextSelection, type Transaction } from '@milkdown/kit/prose/state';
import { suggestions } from '../src/editor/suggest';

const schema = new Schema({
  nodes: {
    doc: { content: 'block+' },
    paragraph: { group: 'block', content: 'inline*' },
    code_block: { group: 'block', content: 'text*', code: true },
    text: { group: 'inline' },
    hardbreak: { group: 'inline', inline: true },
  },
  marks: { inlineCode: { code: true } },
});

const emoji = () =>
  suggestions({
    label: 'emoji',
    trigger: /(?<=^|\s):([a-z]{2,})$/,
    items: () => [],
    choose: () => {},
  });

/** The editor's state with the list's plugin, and what typing does to it. */
function editor(text = '') {
  const list = emoji();
  let state = EditorState.create({
    doc: schema.node('doc', null, [
      schema.node('paragraph', null, text ? [schema.text(text)] : []),
    ]),
    plugins: [history(), list.plugin],
  });
  state = state.apply(state.tr.setSelection(TextSelection.atEnd(state.doc)));
  const apply = (tr: Transaction) => (state = state.apply(tr));
  return {
    type: (value: string) => {
      for (const letter of value) apply(state.tr.insertText(letter));
    },
    apply,
    get state() {
      return state;
    },
    open: () => (list.plugin.getState(state) as { open: { from: number } | null }).open,
  };
}

test('A trigger typed at a word’s start opens the list, and leaving it closes it', () => {
  const page = editor('Hello ');
  page.type(':s');
  assert.equal(page.open(), null);
  page.type('mi');
  assert.equal(page.open()?.from, 7);
  // A space ends the query.
  page.type(' ');
  assert.equal(page.open(), null);
  // Not inside a word, a time or an address.
  for (const before of ['10', 'https', 'a']) {
    const other = editor(before);
    other.type(':30');
    other.type(':smile');
    assert.equal(other.open(), null, before);
  }
  // After a line break of the paragraph it is a word's start again.
  const lines = editor('one');
  lines.apply(lines.state.tr.replaceSelectionWith(schema.node('hardbreak')));
  lines.type(':ok');
  assert.ok(lines.open());
});

test('Code never opens it, and neither does what was pasted or undone', () => {
  const code = editor('x ');
  code.apply(code.state.tr.addStoredMark(schema.mark('inlineCode')));
  code.apply(code.state.tr.insertText(':smile').addMark(3, 9, schema.mark('inlineCode')));
  assert.equal(code.open(), null);
  const pasted = editor();
  pasted.apply(pasted.state.tr.insertText(':smile').setMeta('uiEvent', 'paste'));
  assert.equal(pasted.open(), null);
  const undone = editor(':smile');
  undone.apply(undone.state.tr.delete(1, 7));
  assert.equal(undone.open(), null);
  undo(undone.state, (tr) => undone.apply(tr));
  assert.equal(undone.state.doc.textContent, ':smile');
  assert.equal(undone.open(), null);
});

test('A trigger closed with Esc stays closed until it is typed again', () => {
  const page = editor();
  page.type(':sm');
  assert.ok(page.open());
  const key = Object.values(page.state.plugins).at(-1)!.spec.key!;
  page.apply(page.state.tr.setMeta(key, 'dismiss'));
  assert.equal(page.open(), null);
  page.type('ile');
  assert.equal(page.open(), null);
  // Deleted and typed again, it opens.
  page.apply(page.state.tr.delete(1, page.state.selection.head));
  page.type(':ok');
  assert.equal(page.open()?.from, 1);
});
