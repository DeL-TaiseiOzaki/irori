import test from 'node:test';
import assert from 'node:assert/strict';
import {
  defaultOrder,
  fitColumns,
  forgetColumn,
  orderColumns,
  placeBeside,
  placeColumn,
  renameColumn,
  type ColumnRoom,
} from '../src/domain/columns';

const all = ['files', 'page', 'web', 'main', '2', 'sessions'];

test('columns stand in the order the person gave, one never placed after the column it follows by default', () => {
  for (const [what, shown, order, stand] of [
    ['no order', all, [], all],
    [
      'a full order',
      ['files', 'page', 'main'],
      ['main', 'page', 'files'],
      ['main', 'page', 'files'],
    ],
    [
      'a repeated or absent name',
      ['files', 'page'],
      ['page', 'web', 'page', 'files'],
      ['page', 'files'],
    ],
    // The web pages open beside the page, a second agent beside the first, wherever those are.
    [
      'columns the order does not name',
      all,
      ['main', 'page', 'files'],
      ['main', '2', 'sessions', 'page', 'web', 'files'],
    ],
  ] as const) {
    assert.deepEqual(orderColumns([...shown], [...order]), stand, what);
    assert.equal(defaultOrder([...shown], [...order]), shown.join() === stand.join(), what);
  }
});

test('a column goes anywhere, and one out of sight keeps its place behind the one it followed', () => {
  let order: string[] = [];
  order = placeColumn(order, all, 'page', 'main');
  assert.deepEqual(order, ['files', 'web', 'main', 'page', '2', 'sessions']);
  order = placeColumn(order, all, 'files', 'sessions');
  assert.deepEqual(order, ['web', 'main', 'page', '2', 'sessions', 'files']);
  order = placeColumn(order, all, '2');
  assert.deepEqual(order, ['2', 'web', 'main', 'page', 'sessions', 'files']);
  // Let go on itself, or not on show, it changes nothing.
  assert.deepEqual(placeColumn(order, all, 'page', 'page'), order);
  assert.deepEqual(placeColumn(order, ['files', 'page'], 'web', 'page'), order);
  // The agents and the web pages are closed while the files go to the right.
  order = placeColumn(
    ['web', 'files', 'page', 'main', 'sessions'],
    ['files', 'page'],
    'files',
    'page',
  );
  assert.deepEqual(order, ['web', 'page', 'main', 'sessions', 'files']);
  assert.deepEqual(orderColumns(['files', 'page', 'main'], order), ['page', 'main', 'files']);
});

test('a closed agent column gives up its place, and the first one leaves it to the next', () => {
  const order = ['2', 'page', 'main', 'files'];
  assert.deepEqual(forgetColumn(order, '2'), ['page', 'main', 'files']);
  // `main` closed: what stood at the left goes on as `main`, there.
  assert.deepEqual(renameColumn(order, '2', 'main'), ['main', 'page', 'files']);
  assert.deepEqual(renameColumn([], '2', 'main'), []);
});

test('columns keep the widths the person gave, the page takes the rest, and a narrow window shrinks them to their least first', () => {
  const page = { id: 'page', width: 360, min: 360, rest: true };
  const files = { id: 'files', width: 280, min: 220, max: 480 };
  const narrow = [
    { id: 'files', width: 280, min: 220 },
    page,
    { id: 'main', width: 400, min: 280 },
  ];
  for (const [what, columns, total, wanted] of [
    ['the page beside the files', [files, page], 1400, { files: 280, page: 1120 }],
    [
      'more than a column may take',
      [page, { ...files, width: 900 }],
      1400,
      { files: 480, page: 920 },
    ],
    // Folded, a column takes nothing wherever it stands.
    [
      'a folded column',
      [{ id: 'files', width: 0, min: 0, max: 0 }, page],
      1000,
      { files: 0, page: 1000 },
    ],
    [
      'without the page, the web pages and agents share the rest by their widths',
      [
        { id: 'files', width: 200, min: 200 },
        { id: 'web', width: 600, min: 320, rest: true },
        { id: 'main', width: 300, min: 280, rest: true },
      ],
      1400,
      { files: 200, web: 800, main: 400 },
    ],
    // Each gives up what it has over its least width; under the sum of those all shrink alike.
    ['a narrow window', narrow, 950, { files: 250, page: 360, main: 340 }],
    ['less than the least widths', narrow, 430, { files: 110, page: 180, main: 140 }],
  ] as [string, ColumnRoom[], number, Record<string, number>][]) {
    const pixels = Object.entries(fitColumns(columns, total)).map(([id, share]) => [
      id,
      Math.round(share * total) / 100,
    ]);
    assert.deepEqual(Object.fromEntries(pixels), wanted, what);
  }
});

test('beside a part that stands at either end, a column across it takes the others along', () => {
  const usual = ['page', 'main', '2', 'sessions'];
  // Among the agents the main part stays where it is.
  const inner = placeBeside([], usual, 'page', '2', 'page');
  assert.deepEqual(orderColumns(usual, inner), ['page', '2', 'main', 'sessions']);
  // An agent taken left of it: all of them stand there, that one first.
  const left = placeBeside([], usual, 'page', 'sessions', undefined);
  assert.deepEqual(orderColumns(usual, left), ['sessions', 'main', '2', 'page']);
  const back = placeBeside(left, ['sessions', 'main', '2', 'page'], 'page', 'main', 'page');
  assert.deepEqual(orderColumns(usual, back), ['page', 'sessions', '2', 'main']);
  // The part itself goes from one end to the other, past all of them.
  const moved = placeBeside([], usual, 'page', 'page', 'main');
  assert.deepEqual(orderColumns(usual, moved), ['main', '2', 'sessions', 'page']);
  assert.deepEqual(
    orderColumns(usual, placeBeside(moved, ['main', '2', 'sessions', 'page'], 'page', 'page')),
    usual,
  );
  // With the part folded away, the columns move among themselves.
  assert.deepEqual(orderColumns(usual, placeBeside([], usual.slice(1), 'page', '2')), [
    'page',
    '2',
    'main',
    'sessions',
  ]);
});
