import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EditorState } from '@codemirror/state';
import { keepLineEndings, mixedLineEndings } from '../src/domain/line-diff';
import { documentEncoding } from '../src/editor/preservation';

const mixed = 'mixed crlf\r\nsecond lf line\nthird\r\n\r\nEND\n';

test('A file that mixes CRLF and LF keeps each untouched line ending after an edit', () => {
  assert.equal(mixedLineEndings(mixed), true);
  assert.equal(mixedLineEndings('a\r\nb\r\n'), false);
  assert.equal(mixedLineEndings('a\nb\n'), false);
  const lines = mixed.replace(/\r\n/g, '\n');
  assert.equal(keepLineEndings(mixed, lines), mixed);
  // One character typed into the first line: that line keeps CRLF, the LF lines stay LF.
  assert.equal(
    keepLineEndings(mixed, lines.replace('third', 'thirdX')),
    'mixed crlf\r\nsecond lf line\nthirdX\r\n\r\nEND\n',
  );
  assert.equal(
    keepLineEndings(mixed, lines.replace('second lf line', 'second lf lineX')),
    'mixed crlf\r\nsecond lf lineX\nthird\r\n\r\nEND\n',
  );
  // A new line takes the ending most lines use; a removed line takes its own with it.
  assert.equal(
    keepLineEndings(mixed, lines.replace('third\n', 'third\nnew\n')),
    'mixed crlf\r\nsecond lf line\nthird\r\nnew\r\n\r\nEND\n',
  );
  assert.equal(
    keepLineEndings(mixed, lines.replace('second lf line\n', '')),
    'mixed crlf\r\nthird\r\n\r\nEND\n',
  );
  // A line added after the last one, which had no ending, gets one.
  assert.equal(keepLineEndings('a\r\nb\nc', 'a\nb\nc\nd'), 'a\r\nb\nc\nd');
});

test('The rich view writes a mixed file back with its own line endings', () => {
  const encoding = documentEncoding(`\uFEFF${mixed}`);
  assert.equal(encoding.body, mixed.replace(/\r\n/g, '\n'));
  assert.equal(encoding.restore(encoding.body), `\uFEFF${mixed}`);
  assert.equal(
    encoding.restore(encoding.body.replace('END', 'END!')),
    `\uFEFFmixed crlf\r\nsecond lf line\nthird\r\n\r\nEND!\n`,
  );
  // A file with one kind of ending is written with that ending throughout, as before.
  assert.equal(documentEncoding('a\r\nb\r\n').restore('a\nb\nc\n'), 'a\r\nb\r\nc\r\n');
  assert.equal(documentEncoding('a\nb\n').restore('a\nb\nc\n'), 'a\nb\nc\n');
});

test('The source view shows every line break of a mixed file as one, and writes it back unchanged', () => {
  const text = 'line one crlf\r\nline two lf\nline three crlf\r\nlast\r\n';
  const state = EditorState.create({ doc: text });
  assert.equal(state.doc.lines, 5);
  assert.equal(state.doc.line(3).text, 'line three crlf');
  assert.equal(keepLineEndings(text, state.sliceDoc()), text);
  const edited = state.update({ changes: { from: state.doc.line(2).to, insert: '!' } }).state;
  assert.equal(
    keepLineEndings(text, edited.sliceDoc()),
    'line one crlf\r\nline two lf!\nline three crlf\r\nlast\r\n',
  );
});
