import { test } from 'node:test';
import assert from 'node:assert/strict';
import { labelText, tabLabels } from '../src/domain/tab-labels';

test('tabs of files with one name show the nearest folder that tells them apart, and only those', () => {
  // Each open path with the folder its tab shows and, on one line, its label (#1003).
  for (const [what, open, shown] of [
    [
      'names open once',
      ['notes/a.md', 'notes/b.md'],
      [
        ['notes/a.md', undefined, 'a.md'],
        ['notes/b.md', undefined, 'b.md'],
      ],
    ],
    [
      'a name open twice beside one open once',
      ['team/index.md', 'notes/index.md', 'notes/b.md'],
      [
        ['team/index.md', 'team', 'team/index.md'],
        ['notes/index.md', 'notes', 'notes/index.md'],
        ['notes/b.md', undefined, 'b.md'],
      ],
    ],
    [
      'folders with the same last name',
      ['a/x/index.md', 'b/x/index.md'],
      [
        ['a/x/index.md', 'a/x', 'a/x/index.md'],
        ['b/x/index.md', 'b/x', 'b/x/index.md'],
      ],
    ],
    [
      'a file at the top beside deeper ones',
      ['projects/a/README.md', 'projects/b/README.md', 'README.md'],
      [
        ['projects/a/README.md', 'a', 'a/README.md'],
        ['projects/b/README.md', 'b', 'b/README.md'],
        ['README.md', '/', '/README.md'],
      ],
    ],
    [
      'one file open in two columns',
      ['notes/a.md', 'notes/a.md'],
      [['notes/a.md', undefined, 'a.md']],
    ],
  ] as const)
    assert.deepEqual(
      [...tabLabels([...open])].map(([path, label]) => [path, label.folder, labelText(label)]),
      shown,
      what,
    );
});

test('a tab cut short keeps the part of its name that tells it from the other open ones', () => {
  const end = 'its end';
  // What each name gives up first when cut: the words it shares, or all but its end.
  for (const names of [
    // Names that part in words keep the word that tells them, dated notes their ends.
    {
      'wiki/the-design-of-everyday-things.md': 'the-',
      'wiki/the-art-of-doing-science.md': 'the-',
      'journal/2026-12-15.md': end,
      'journal/2026-12-18.md': end,
      // A word that runs on from the shared start keeps the whole name.
      '2026年度下期の研究計画.md': undefined,
      'deep-work.md': 'deep-',
      'deep_learning.md': 'deep_',
      'plans.md': undefined,
      'planning.md': undefined,
    },
    // A number alone after the shared start keeps the end, as a date does.
    { '2026-12-15.md': end, '2026年度下期の研究計画.md': undefined },
    { '研究ノート1.md': end, '研究ノート2.md': end },
    // Starts that part within three characters still tell the names apart.
    {
      'an-elegant-puzzle.md': undefined,
      'a-philosophy.md': undefined,
      '会議メモ.md': undefined,
      '会議の記録.md': undefined,
      'v1-draft.md': undefined,
      'v1-notes.md': undefined,
    },
    // One name open twice is told apart by its folders, not by its end.
    { 'a/index.md': undefined, 'b/index.md': undefined },
  ])
    assert.deepEqual(
      Object.fromEntries(
        [...tabLabels(Object.keys(names))].map(([path, label]) => [
          path,
          label.tail ? end : label.lead,
        ]),
      ),
      names,
    );
});
