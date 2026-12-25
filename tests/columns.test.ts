import test from 'node:test';
import assert from 'node:assert/strict';
import {
  columnKey,
  defaultOrder,
  fitColumns,
  forgetColumn,
  orderColumns,
  placeBeside,
  placeColumn,
  renameColumn,
} from '../src/domain/columns';
import {
  defaultDeviceSettings,
  deviceSettingsPatchSchema,
  deviceSettingsSchema,
} from '../src/domain/settings';

const all = ['files', 'page', 'web', 'main', '2', 'sessions'];

test('columns stand by default as they are listed, and then as the person put them', () => {
  assert.deepEqual(orderColumns(all, []), all);
  assert.equal(defaultOrder(all, []), true);
  const order = ['main', 'page', 'files'];
  assert.deepEqual(orderColumns(['files', 'page', 'main'], order), order);
  assert.equal(defaultOrder(['files', 'page', 'main'], order), false);
  // A repeated or absent name changes nothing.
  assert.deepEqual(orderColumns(['files', 'page'], ['page', 'web', 'page', 'files']), [
    'page',
    'files',
  ]);
});

test('a column the order does not name stands after the one it follows by default', () => {
  // The web pages open beside the page, a second agent beside the first, wherever those are.
  assert.deepEqual(orderColumns(all, ['main', 'page', 'files']), [
    'main',
    '2',
    'sessions',
    'page',
    'web',
    'files',
  ]);
});

test('any column goes anywhere, between two agents too', () => {
  let order: string[] = [];
  order = placeColumn(order, all, 'page', 'main');
  assert.deepEqual(order, ['files', 'web', 'main', 'page', '2', 'sessions']);
  order = placeColumn(order, all, 'files', 'sessions');
  assert.deepEqual(order, ['web', 'main', 'page', '2', 'sessions', 'files']);
  order = placeColumn(order, all, '2');
  assert.deepEqual(order, ['2', 'web', 'main', 'page', 'sessions', 'files']);
  assert.deepEqual(placeColumn(order, all, 'page', 'page'), order);
  assert.deepEqual(placeColumn(order, ['files', 'page'], 'web', 'page'), order);
});

test('a column out of sight keeps its place behind the one it followed', () => {
  const order = ['web', 'files', 'page', 'main', 'sessions'];
  // The agents and the web pages are closed while the files go to the right.
  const next = placeColumn(order, ['files', 'page'], 'files', 'page');
  assert.deepEqual(next, ['web', 'page', 'main', 'sessions', 'files']);
  assert.deepEqual(orderColumns(['files', 'page', 'main'], next), ['page', 'main', 'files']);
});

test('a closed agent column gives up its place, and the first one leaves it to the next', () => {
  const order = ['2', 'page', 'main', 'files'];
  assert.deepEqual(forgetColumn(order, '2'), ['page', 'main', 'files']);
  // `main` closed: what stood at the left goes on as `main`, there.
  assert.deepEqual(renameColumn(order, '2', 'main'), ['main', 'page', 'files']);
  assert.deepEqual(renameColumn([], '2', 'main'), []);
});

const near = (layout: Record<string, number>, total: number, wanted: Record<string, number>) => {
  assert.ok(Math.abs(Object.values(layout).reduce((sum, size) => sum + size, 0) - 100) < 1e-6);
  for (const [id, width] of Object.entries(wanted))
    assert.ok(
      Math.abs((layout[id] / 100) * total - width) < 0.01,
      `${id}: ${(layout[id] / 100) * total}, not ${width}`,
    );
};

test('the page takes the room the others leave', () => {
  const page = { id: 'page', width: 360, min: 360, rest: true };
  const files = { id: 'files', width: 280, min: 220, max: 480 };
  near(fitColumns([files, page], 1400), 1400, { files: 280, page: 1120 });
  near(fitColumns([page, { ...files, width: 900 }], 1400), 1400, { files: 480, page: 920 });
  // Folded, a column takes nothing wherever it stands.
  near(fitColumns([{ id: 'files', width: 0, min: 0, max: 0 }, page], 1000), 1000, { page: 1000 });
});

test('without the page, the web pages and agents share the rest by their widths', () => {
  near(
    fitColumns(
      [
        { id: 'files', width: 200, min: 200 },
        { id: 'web', width: 600, min: 320, rest: true },
        { id: 'main', width: 300, min: 280, rest: true },
      ],
      1400,
    ),
    1400,
    { files: 200, web: 800, main: 400 },
  );
});

test('in a narrow window each gives up what it has over its minimum, then all shrink', () => {
  const columns = [
    { id: 'files', width: 280, min: 220 },
    { id: 'page', width: 360, min: 360, rest: true },
    { id: 'main', width: 400, min: 280 },
  ];
  near(fitColumns(columns, 950), 950, { files: 250, page: 360, main: 340 });
  near(fitColumns(columns, 430), 430, { files: 110, page: 180, main: 140 });
});

test('the device keeps the order, and a damaged one does not cost the other settings', () => {
  assert.deepEqual(defaultDeviceSettings().columnOrder, []);
  const kept = deviceSettingsSchema.parse({ theme: 'dark', columnOrder: ['main', '2', 'files'] });
  assert.deepEqual(kept.columnOrder, ['main', '2', 'files']);
  const damaged = deviceSettingsSchema.parse({ theme: 'dark', columnOrder: ['main', '../x'] });
  assert.equal(damaged.theme, 'dark');
  assert.deepEqual(damaged.columnOrder, []);
  assert.equal(deviceSettingsPatchSchema.safeParse({ columnOrder: ['<b>'] }).success, false);
  assert.equal(columnKey.safeParse('0').success, false);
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
