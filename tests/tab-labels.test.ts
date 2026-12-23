import { test } from 'node:test';
import assert from 'node:assert/strict';
import { labelText, tabLabels } from '../src/domain/tab-labels';

const shown = (paths: string[]) =>
  [...tabLabels(paths)].map(([path, label]) => [path, label.folder ?? null]);

test('a unique name shows no folder', () => {
  assert.deepEqual(shown(['notes/a.md', 'notes/b.md']), [
    ['notes/a.md', null],
    ['notes/b.md', null],
  ]);
});

test('a repeated name shows the nearest folder that tells it apart', () => {
  assert.deepEqual(shown(['team/index.md', 'notes/index.md', 'notes/b.md']), [
    ['team/index.md', 'team'],
    ['notes/index.md', 'notes'],
    ['notes/b.md', null],
  ]);
});

test('folders with the same last name show one more level', () => {
  assert.deepEqual(shown(['a/x/index.md', 'b/x/index.md']), [
    ['a/x/index.md', 'a/x'],
    ['b/x/index.md', 'b/x'],
  ]);
});

test('a file at the top is marked with a slash beside one in a folder', () => {
  assert.deepEqual(shown(['index.md', 'notes/index.md']), [
    ['index.md', '/'],
    ['notes/index.md', 'notes'],
  ]);
});

test('a path open twice is labelled once, with no folder', () => {
  assert.deepEqual(shown(['notes/a.md', 'notes/a.md']), [['notes/a.md', null]]);
});

test('an empty list has no labels', () => {
  assert.equal(tabLabels([]).size, 0);
});

test('a label on one line puts the folder that tells it apart before the name (#1003)', () => {
  const labels = tabLabels(['projects/a/README.md', 'projects/b/README.md', 'README.md', 'x.md']);
  assert.deepEqual([...labels.values()].map(labelText), [
    'a/README.md',
    'b/README.md',
    '/README.md',
    'x.md',
  ]);
});

test('names that start alike keep their ends when cut, as dated notes do', () => {
  const tails = (paths: string[]) =>
    [...tabLabels(paths)].map(([path, label]) => [path, label.tail ?? false]);
  assert.deepEqual(tails(['journal/2026-12-15.md', 'journal/2026-12-18.md', 'wiki/deep-work.md']), [
    ['journal/2026-12-15.md', true],
    ['journal/2026-12-18.md', true],
    ['wiki/deep-work.md', false],
  ]);
  // Starts that part within three characters still tell the names apart.
  assert.deepEqual(
    tails(['an-elegant-puzzle.md', 'a-philosophy.md', '会議メモ.md', '会議の記録.md']),
    [
      ['an-elegant-puzzle.md', false],
      ['a-philosophy.md', false],
      ['会議メモ.md', false],
      ['会議の記録.md', false],
    ],
  );
  assert.deepEqual(tails(['研究ノート1.md', '研究ノート2.md']), [
    ['研究ノート1.md', true],
    ['研究ノート2.md', true],
  ]);
  // One name open twice is told apart by its folders, not by its end.
  assert.deepEqual(tails(['a/index.md', 'b/index.md']), [
    ['a/index.md', false],
    ['b/index.md', false],
  ]);
});

test('names that part in words give up the words they share, and keep the word that tells them', () => {
  const told = (paths: string[]) =>
    [...tabLabels(paths)].map(([path, label]) => [path, label.lead ?? (label.tail ? '…' : null)]);
  assert.deepEqual(
    told([
      'wiki/the-design-of-everyday-things.md',
      'wiki/the-art-of-doing-science.md',
      'journal/2026-12-15.md',
      'journal/2026-12-18.md',
      '2026年度下期の研究計画.md',
      'deep-work.md',
      'deep_learning.md',
      'plans.md',
      'planning.md',
    ]),
    [
      ['wiki/the-design-of-everyday-things.md', 'the-'],
      ['wiki/the-art-of-doing-science.md', 'the-'],
      ['journal/2026-12-15.md', '…'],
      ['journal/2026-12-18.md', '…'],
      // A word that runs on from the shared start keeps the whole name.
      ['2026年度下期の研究計画.md', null],
      ['deep-work.md', 'deep-'],
      ['deep_learning.md', 'deep_'],
      ['plans.md', null],
      ['planning.md', null],
    ],
  );
  // A number alone after the shared start keeps the end, as a date does.
  assert.deepEqual(told(['2026-12-15.md', '2026年度下期の研究計画.md']), [
    ['2026-12-15.md', '…'],
    ['2026年度下期の研究計画.md', null],
  ]);
});
