import assert from 'node:assert/strict';
import { test } from 'node:test';
import { lineDiff, noteChangeHunks } from '../src/domain/line-diff';
import { sourceMatch } from '../src/editor/search-navigation';

test('note review separates distant insertions and deletions in current-file coordinates', () => {
  const original = Array.from({ length: 34 }, (_, i) => `Line ${i + 1}`);
  const changed = original.slice();
  changed.splice(24, 1);
  changed.splice(5, 0, 'New A', 'New B');
  const hunks = noteChangeHunks(original.join('\n'), changed.join('\n'))!;
  assert.deepEqual(
    hunks.map((hunk) => hunk.line),
    [6, 27],
  );
  assert.deepEqual(
    hunks[0].rows.map((row) => row.kind + row.text),
    [' Line 3', ' Line 4', ' Line 5', '+New A', '+New B', ' Line 6', ' Line 7', ' Line 8'],
  );
  assert.deepEqual(
    hunks[1].rows.map((row) => row.kind + row.text),
    [' Line 22', ' Line 23', ' Line 24', '-Line 25', ' Line 26', ' Line 27', ' Line 28'],
  );
  assert.equal(changed[hunks[1].line - 1], 'Line 26');
});

test('two sparse changes in long notes retain independent context', () => {
  for (const original of [
    Array.from({ length: 3000 }, (_, i) => `Paragraph ${i + 1}`),
    Array<string>(3000).fill('Repeated paragraph'),
  ]) {
    const changed = original.slice();
    changed[0] = 'New beginning';
    changed[2999] = 'New ending';
    const hunks = noteChangeHunks(original.join('\n'), changed.join('\n'))!;
    assert.deepEqual(
      hunks.map((hunk) => [hunk.line, hunk.rows.length]),
      [
        [1, 5],
        [3000, 5],
      ],
    );
  }
});

test('a conflict reads each side from the version the edit started from', () => {
  const base = ['# Make Time', '', 'One highlight a day.', '', 'Another paragraph.'].join('\n');
  const disk = base.replace('One highlight a day.', 'One highlight a day. Added outside.');
  const edit = base.replace('Another paragraph.', 'Another paragraph. Written here.');
  const rows = (hunks: ReturnType<typeof noteChangeHunks>) =>
    hunks!.map((hunk) => hunk.rows.map((row) => row.kind + row.text));
  // The sentence written outside is the disk's own addition, never a line the edit removed;
  // without context each side shows only its own lines.
  assert.deepEqual(rows(noteChangeHunks(base, disk, 0)), [
    ['-One highlight a day.', '+One highlight a day. Added outside.'],
  ]);
  assert.deepEqual(rows(noteChangeHunks(base, edit, 0)), [
    ['-Another paragraph.', '+Another paragraph. Written here.'],
  ]);
  // Changes apart stay apart, and changes side by side are one.
  const both = base.replace('# Make Time', '# Make Time!').replace('Another', 'A further');
  assert.deepEqual(rows(noteChangeHunks(base, both, 0)), [
    ['-# Make Time', '+# Make Time!'],
    ['-Another paragraph.', '+A further paragraph.'],
  ]);
  assert.deepEqual(rows(noteChangeHunks('a\nb\nc', 'a\nB\nC', 0)), [['-b', '-c', '+B', '+C']]);
});

test('deleted final lines jump to a surviving line and empty files remain navigable', () => {
  assert.equal(noteChangeHunks('one\ntwo\nthree', 'one\ntwo')![0].line, 2);
  assert.equal(noteChangeHunks('note', '')![0].line, 1);
  assert.deepEqual(noteChangeHunks('one\r\ntwo', 'one\ntwo'), []);
  assert.deepEqual(noteChangeHunks('one', 'one'), []);
});

test('distant insertions around thousands of repeated lines preserve real line numbers', () => {
  const repeated = Array<string>(3000).fill('unchanged');
  const original = ['Old heading', ...repeated, 'Old ending'].join('\n');
  const changed = ['New heading', 'New subtitle', ...repeated, 'New ending'].join('\n');
  const hunks = noteChangeHunks(original, changed)!;
  assert.deepEqual(
    hunks.map((hunk) => hunk.line),
    [1, 3003],
  );
  assert.deepEqual(
    hunks[0].rows.map((row) => row.kind),
    ['-', '+', '+', ' ', ' ', ' '],
  );
  assert.deepEqual(
    hunks[1].rows.map((row) => row.kind),
    [' ', ' ', ' ', '-', '+'],
  );
});

test('line jumps include frontmatter and can focus an empty Markdown line', () => {
  const source = '---\r\ntitle: Note\r\n---\r\n\r\nBody';
  function offset(line: number) {
    return sourceMatch(source, { line, query: '', preview: '', sourceLineOnly: true });
  }
  const body = source.indexOf('Body');
  assert.deepEqual(offset(2), { from: 5, to: 5 });
  assert.deepEqual(offset(4), { from: body - 2, to: body - 2 });
  assert.deepEqual(offset(5), { from: body, to: body });
  assert.equal(offset(6), null);
});

test('large rewrites stay bounded and routine comparisons can handle large unchanged runs', () => {
  assert.equal(noteChangeHunks('a\n'.repeat(500), 'b\n'.repeat(500)), null);
  assert.equal(noteChangeHunks('x'.repeat(1_000_001), 'small'), null);
  assert.deepEqual(lineDiff('a\n'.repeat(150_000), 'a\n'.repeat(150_000)), [
    { kind: '…', text: '' },
  ]);
});
