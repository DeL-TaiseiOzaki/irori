import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  closeColumn,
  closeTab,
  firstStage,
  focus,
  focused,
  follow,
  keep,
  moved,
  place,
  split,
  stageColumnLimit,
  type StageSet,
} from '../src/domain/stage-columns';

const shape = (set: StageSet) => ({
  focus: set.focus,
  columns: set.columns.map((column) => `${column.id}:${column.tabs.join(',')}@${column.on ?? ''}`),
});

test('A file opens after the tab on show, in the focused column or the one named, which takes the focus', () => {
  let set = place(firstStage, 'a.md');
  set = place(set, 'b.md');
  set = place(place(set, 'a.md'), 'c.md');
  assert.deepEqual(shape(set), { focus: '1', columns: ['1:a.md,c.md,b.md@c.md'] });
  // A file already open is brought on show, not opened twice.
  assert.deepEqual(shape(place(set, 'b.md')).columns, ['1:a.md,c.md,b.md@b.md']);
  set = place(split(place(firstStage, 'a.md')), 'c.md', '1');
  assert.deepEqual(shape(set), { focus: '1', columns: ['1:a.md,c.md@c.md', '2:a.md@a.md'] });
  // An unknown column is the focused one.
  assert.deepEqual(shape(place(firstStage, 'x.md', 'gone')), {
    focus: '1',
    columns: ['1:x.md@x.md'],
  });
});

test('A new column shows the same file and takes the focus, up to the limit', () => {
  let set = split(place(firstStage, 'a.md'));
  assert.deepEqual(shape(set), { focus: '2', columns: ['1:a.md@a.md', '2:a.md@a.md'] });
  set = place(set, 'b.md');
  assert.deepEqual(shape(set).columns, ['1:a.md@a.md', '2:a.md,b.md@b.md']);
  // A column added from the first goes right after it.
  set = split(focus(set, '1'));
  assert.deepEqual(
    set.columns.map((column) => column.id),
    ['1', '3', '2'],
  );
  while (set.columns.length < stageColumnLimit) set = split(set);
  assert.equal(split(set), set);
  // A column added while nothing is on show starts empty.
  assert.deepEqual(shape(split(firstStage)).columns, ['1:@', '2:@']);
});

test('Closing the tab on show shows the next one, or the one before the last', () => {
  const set = ['a.md', 'b.md', 'c.md'].reduce((all, path) => place(all, path), firstStage);
  assert.equal(focused(closeTab(place(set, 'b.md'), '1', 'b.md')).on, 'c.md');
  assert.equal(focused(closeTab(set, '1', 'c.md')).on, 'b.md');
  assert.equal(focused(closeTab(set, '1', 'a.md')).on, 'c.md');
  assert.deepEqual(shape(closeTab(place(firstStage, 'a.md'), '1', 'a.md')).columns, ['1:@']);
  // In a column without the focus, the focus stays where it is.
  assert.deepEqual(shape(closeTab(split(set), '1', 'c.md')), {
    focus: '2',
    columns: ['1:a.md,b.md@b.md', '2:c.md@c.md'],
  });
});

test('Closing a column moves the focus beside it; the last column stays', () => {
  const set = split(split(place(firstStage, 'a.md')));
  assert.deepEqual(
    set.columns.map((column) => column.id),
    ['1', '2', '3'],
  );
  assert.equal(closeColumn(set, '3').focus, '2');
  assert.equal(closeColumn(focus(set, '1'), '1').focus, '2');
  assert.equal(closeColumn(set, '1').focus, '3');
  assert.equal(closeColumn(firstStage, '1'), firstStage);
});

test('Tabs follow a moved folder and leave with a deleted file', () => {
  let set = ['notes/a.md', 'notes/b.md', 'c.md'].reduce(
    (all, path) => place(all, path),
    firstStage,
  );
  set = split(place(set, 'notes/a.md'));
  const renamed = follow(set, moved('notes', 'wiki'));
  assert.deepEqual(shape(renamed).columns, [
    '1:wiki/a.md,wiki/b.md,c.md@wiki/a.md',
    '2:wiki/a.md@wiki/a.md',
  ]);
  // `notes2` is not inside `notes`.
  assert.deepEqual(follow(place(firstStage, 'notes2/x.md'), moved('notes')).columns[0].tabs, [
    'notes2/x.md',
  ]);
  const deleted = follow(set, moved('notes/a.md'));
  assert.deepEqual(shape(deleted).columns, ['1:notes/b.md,c.md@notes/b.md', '2:@']);
  // Two tabs that became one file stay one.
  assert.deepEqual(follow(set, () => 'one.md').columns[0].tabs, ['one.md']);
});

test('A glance takes the preview tab’s place until the file is kept', () => {
  const tabs = (set: StageSet) => [set.columns[0].tabs.join(','), set.columns[0].preview ?? ''];
  let set = place(firstStage, 'a.md');
  set = place(set, 'b.md', undefined, true);
  assert.deepEqual(tabs(set), ['a.md,b.md', 'b.md']);
  // The next glance takes the same place; a kept file is only shown.
  set = place(set, 'c.md', undefined, true);
  assert.deepEqual(tabs(set), ['a.md,c.md', 'c.md']);
  set = place(set, 'a.md', undefined, true);
  assert.deepEqual(tabs(set), ['a.md,c.md', 'c.md']);
  // Another way of opening adds beside it and leaves it as it is.
  set = place(set, 'd.md');
  assert.deepEqual(tabs(set), ['a.md,d.md,c.md', 'c.md']);
  assert.equal(keep(set, 'a.md'), set);
  const kept = keep(set, 'c.md');
  assert.deepEqual(tabs(kept), ['a.md,d.md,c.md', '']);
  assert.deepEqual(tabs(place(kept, 'e.md', undefined, true)), ['a.md,d.md,e.md,c.md', 'e.md']);
  // It goes with its tab, a rename carries it, and merged into a kept file it is kept.
  assert.deepEqual(tabs(closeTab(set, '1', 'c.md')), ['a.md,d.md', '']);
  assert.deepEqual(tabs(follow(set, moved('c.md', 'x.md'))), ['a.md,d.md,x.md', 'x.md']);
  assert.deepEqual(tabs(follow(set, moved('c.md'))), ['a.md,d.md', '']);
  assert.deepEqual(tabs(follow(set, moved('c.md', 'a.md'))), ['a.md,d.md', '']);
});
