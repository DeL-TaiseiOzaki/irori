import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Compartment, EditorState, type Transaction } from '@codemirror/state';
import { keymap } from '@codemirror/view';
import { HighlightStyle, getIndentUnit, highlightingFor, syntaxTree } from '@codemirror/language';
import { historyField, insertNewlineAndIndent, undoDepth, undo, redo } from '@codemirror/commands';
import { tags } from '@lezer/highlight';
import { gotoLine } from '@codemirror/search';
import {
  assistanceExtensions,
  detectIndentUnit,
  editingCore,
  languageForFilename,
} from '../src/editor/assistance';

test('Assistance reconfiguration preserves text, selections, history, readonly and search', () => {
  const configuration = new Compartment();
  const readonly = new Compartment();
  const highlight = HighlightStyle.define([{ tag: tags.keyword, class: 'fixture-keyword' }]);
  let state = EditorState.create({
    doc: 'const value = 1;\n',
    extensions: [
      editingCore,
      readonly.of(EditorState.readOnly.of(true)),
      configuration.of(assistanceExtensions(true, highlight)),
    ],
  });
  state = state.update({
    changes: { from: 14, to: 15, insert: '2' },
    selection: { anchor: 6, head: 11 },
  }).state;
  const edited = state.doc.toString();
  const history = state.field(historyField);
  const selection = state.selection;
  for (const enabled of [false, true, false]) {
    const transaction = state.update({
      effects: configuration.reconfigure(assistanceExtensions(enabled, highlight)),
    });
    state = transaction.state;
    assert.equal(transaction.docChanged, false);
    assert.equal(transaction.selection, undefined);
    assert.equal(state.doc.toString(), edited);
    assert.ok(state.selection.eq(selection));
    assert.equal(state.field(historyField), history);
    assert.equal(undoDepth(state), 1);
    assert.equal(state.readOnly, true);
    assert.ok(
      state
        .facet(keymap)
        .flat()
        .some((binding) => binding.key === 'Mod-f'),
    );
    assert.equal(highlightingFor(state, [tags.keyword]), enabled ? 'fixture-keyword' : null);
  }
  // Readonly is a separate policy, so test undo after explicitly making this test state editable.
  state = state.update({ effects: readonly.reconfigure(EditorState.readOnly.of(false)) }).state;
  assert.ok(
    undo({
      state,
      dispatch: (transaction) => {
        state = transaction.state;
      },
    }),
  );
  assert.equal(state.doc.toString(), 'const value = 1;\n');
  assert.ok(
    redo({
      state,
      dispatch: (transaction) => {
        state = transaction.state;
      },
    }),
  );
  assert.equal(state.doc.toString(), edited);
});

test('Source filenames select real language parsers and unknown files remain plain text', async () => {
  const cases = [
    ['example.ts', 'const value: number = 1;', 'TypeAnnotation'],
    ['example.json', '{"value": 1}', 'Property'],
    ['note.md', '# Title\n', 'ATXHeading1'],
  ];
  for (const [filename, doc, node] of cases) {
    const state = EditorState.create({ doc, extensions: [await languageForFilename(filename)] });
    assert.ok(syntaxTree(state).toString().includes(node), `${filename} should parse ${node}`);
  }
  assert.deepEqual(await languageForFilename('unknown.irori-unknown'), []);
});

/** The first binding of a key, in precedence order, as the editor would run it. */
function boundTo(state: EditorState, key: string) {
  return state
    .facet(keymap)
    .flat()
    .find((binding) => binding.key === key);
}

test('Tab indents in the source view instead of leaving it, with or without assistance', () => {
  for (const enabled of [false, true]) {
    let state = EditorState.create({
      doc: 'def f():\nx',
      selection: { anchor: 10 },
      extensions: [editingCore, assistanceExtensions(enabled, HighlightStyle.define([]))],
    });
    const tab = boundTo(state, 'Tab');
    assert.ok(tab?.run, 'Tab is bound');
    assert.ok(
      tab.run({
        state,
        dispatch: (transaction: Transaction) => {
          state = transaction.state;
        },
      } as never),
    );
    assert.equal(state.doc.toString(), 'def f():\n  x');
    // Read-only text is not indented, so Tab moves on as it would elsewhere.
    const readOnly = EditorState.create({
      doc: 'x',
      extensions: [editingCore, EditorState.readOnly.of(true)],
    });
    assert.equal(
      boundTo(readOnly, 'Tab')!.run!({ state: readOnly, dispatch: () => {} } as never),
      false,
    );
  }
});

test("Ctrl+Alt+G opens no go-to-line panel: irori's find bar stands in for CodeMirror's panels", () => {
  for (const enabled of [false, true]) {
    const state = EditorState.create({
      doc: 'one\ntwo\n',
      extensions: [editingCore, assistanceExtensions(enabled, HighlightStyle.define([]))],
    });
    const binding = boundTo(state, 'Mod-Alt-g');
    assert.ok(binding?.run);
    assert.notEqual(binding.run, gotoLine);
    assert.equal(binding.run({ state, dispatch: () => {} } as never), true);
  }
});

test('The indent unit is the one the text already uses', () => {
  const lines = (text: string) => text.split('\n');
  assert.equal(detectIndentUnit(lines('def f():\n    if True:\n        return 1\n')), '    ');
  assert.equal(detectIndentUnit(lines('a:\n  b:\n    c: 1\n  d: 2\n')), '  ');
  assert.equal(detectIndentUnit(lines('func f() {\n\tif x {\n\t\treturn\n\t}\n}\n')), '\t');
  // A comment aligned by one space is no step.
  assert.equal(
    detectIndentUnit(lines('/**\n * note\n */\nclass A {\n    m() {\n        x();\n    }\n}\n')),
    '    ',
  );
  assert.equal(detectIndentUnit(lines('one\ntwo\n')), undefined);
});

test('Enter in a file indented by four spaces indents the new line by four more', async () => {
  let state = EditorState.create({
    doc: 'def f():\n    if True:\n        return 1\n',
    selection: { anchor: 'def f():\n    if True:'.length },
    extensions: [editingCore, await languageForFilename('code2.py')],
  });
  assert.equal(getIndentUnit(state), 4);
  insertNewlineAndIndent({
    state,
    dispatch: (transaction) => {
      state = transaction.state;
    },
  });
  assert.equal(state.doc.line(3).text, '        ');
  // Text with no indentation yet keeps CodeMirror's two spaces.
  assert.equal(getIndentUnit(EditorState.create({ doc: 'plain\n', extensions: [editingCore] })), 2);
});
