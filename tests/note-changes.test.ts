import assert from 'node:assert/strict';
import { test } from 'node:test';
import { lineDiff, noteChangeHunks } from '../src/domain/line-diff';
import { sourceMatch } from '../src/editor/search-navigation';

/** The first changed line of each hunk with the text it has now, and the hunk's rows. */
function shown(before: string[], after: string[]) {
  return noteChangeHunks(before.join('\n'), after.join('\n'))!.map((hunk) => ({
    at: [hunk.line, after[hunk.line - 1]],
    rows: hunk.rows.map((row) => row.kind + row.text),
  }));
}

test('note review shows each change apart, at a line the note has now', () => {
  const original = Array.from({ length: 34 }, (_, i) => `Line ${i + 1}`);
  const changed = original.slice();
  changed.splice(24, 1);
  changed.splice(5, 0, 'New A', 'New B');
  assert.deepEqual(shown(original, changed), [
    {
      at: [6, 'New A'],
      rows: [' Line 3', ' Line 4', ' Line 5', '+New A', '+New B', ' Line 6', ' Line 7', ' Line 8'],
    },
    {
      at: [27, 'Line 26'],
      rows: [' Line 22', ' Line 23', ' Line 24', '-Line 25', ' Line 26', ' Line 27', ' Line 28'],
    },
  ]);
  // A deleted end leads to the last line there is, in an emptied note too.
  assert.equal(noteChangeHunks('one\ntwo\nthree', 'one\ntwo')![0].line, 2);
  assert.equal(noteChangeHunks('note', '')![0].line, 1);
  // Line endings alone are no change.
  assert.deepEqual(noteChangeHunks('one\r\ntwo', 'one\ntwo'), []);
  assert.deepEqual(noteChangeHunks('one', 'one'), []);
});

test('two changes at the ends of a long note stay apart, at their real lines', () => {
  const lines = (length: number, line: (i: number) => string) =>
    Array.from({ length }, (_, i) => line(i));
  const [distinct, repeated] = [
    lines(3000, (i) => `Paragraph ${i + 1}`),
    lines(3000, () => 'Repeated paragraph'),
  ];
  const ends = ['Old beginning', 'Old ending'];
  for (const [name, middle, beginning, [first, last]] of [
    ['distinct lines', distinct, ['New beginning'], ends],
    ['repeated lines', repeated, ['New beginning'], ends],
    ['an insertion before repeated lines', repeated, ['New beginning', 'New subtitle'], ends],
    // Nothing tells the replaced lines from those between them.
    ['ends that were repeated lines too', repeated, ['New beginning'], repeated],
  ] as const)
    assert.deepEqual(
      shown([first, ...middle, last], [...beginning, ...middle, 'New ending']),
      [
        {
          at: [1, 'New beginning'],
          rows: [
            `-${first}`,
            ...beginning.map((line) => `+${line}`),
            ...middle.slice(0, 3).map((line) => ` ${line}`),
          ],
        },
        {
          at: [3001 + beginning.length, 'New ending'],
          rows: [...middle.slice(-3).map((line) => ` ${line}`), `-${last}`, '+New ending'],
        },
      ],
      name,
    );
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

test('a comparison too large to show is refused, and one with long unchanged runs is answered', () => {
  assert.equal(noteChangeHunks('a\n'.repeat(500), 'b\n'.repeat(500)), null);
  assert.equal(noteChangeHunks('x'.repeat(1_000_001), 'small'), null);
  assert.deepEqual(lineDiff('a\n'.repeat(150_000), 'a\n'.repeat(150_000)), [
    { kind: '…', text: '' },
  ]);
});
