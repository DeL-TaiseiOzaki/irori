import assert from 'node:assert/strict';
import test from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import type { Layout } from 'react-resizable-panels';
import type { FoldedColumn, RowColumn } from '../src/app/useColumnRow';

// The row of a vault's columns (src/app/useColumnRow.ts) against a stand-in for the pane
// library, with the window's frames run by the test and nothing reported by a screen.
(globalThis as unknown as { window: unknown }).window = {
  irori: { onEvent: () => () => {}, saveDeviceSettings: async (patch: unknown) => patch },
};
let opened = 0;
let frames: (() => void)[] = [];
globalThis.requestAnimationFrame = (run) => frames.push(() => run(0));
globalThis.cancelAnimationFrame = (id) => void (frames[id - 1] = () => {});
const frame = () => {
  for (const run of frames.splice(0)) run();
};
const { useColumnRow } = await import('../src/app/useColumnRow');

const usual: RowColumn[] = [
  { key: 'files', id: 'brain', min: 220, max: 480, width: 280 },
  { key: 'page', id: 'stage', min: 360, width: 360 },
  { key: 'main', id: 'main', min: 300, width: 352 },
];
/** A vault's row with its files, its page and an agent, laid out as a new device has it. */
function open(columns = usual, storage = `row ${++opened}`) {
  // Its name is its own unless one is given: what another row kept is not this one's.
  frames = [];
  let row!: ReturnType<typeof useColumnRow>;
  function Row() {
    row = useColumnRow({ storage, columns, beside: true, compact: false, yielding: false });
    return null;
  }
  renderToStaticMarkup(createElement(Row));
  let layout: Layout = { brain: 25, stage: 45, main: 30 };
  // Undefined while the panes are not in place, as just after one was named anew.
  let placed = true;
  row.group.elementRef.current = { clientWidth: 1200 } as HTMLDivElement;
  row.group.groupRef.current = {
    getLayout: () => (placed ? layout : {}),
    setLayout: (next: Layout) => (layout = next),
  };
  return {
    row,
    /** What a press of the column's key or button asks for. */
    press: (key: FoldedColumn) => row.fold({ [key]: !row.away(key) }),
    place: (now: boolean) => (placed = now),
    /** A handle dragged until the columns stand so. */
    drag(next: Layout) {
      layout = next;
      row.group.onLayoutChanged(next, { isUserInteraction: true });
    },
    squeeze: (next: Layout) => (layout = next),
    layout: () => layout,
    shown: (key: FoldedColumn) => layout[key === 'files' ? 'brain' : 'stage'] > 0,
  };
}

test('a press that folds the files or the page is turned round by the next, however soon it comes', () => {
  for (const key of ['files', 'page'] as const) {
    const within = open();
    within.press(key);
    within.press(key);
    frame();
    assert.equal(within.shown(key), true, `${key}: two presses within a frame`);
    within.press(key);
    within.press(key);
    within.press(key);
    frame();
    assert.equal(within.shown(key), false, `${key}: three presses within a frame`);

    // Laid out without the column, which the window has not been told.
    const between = open();
    between.press(key);
    frame();
    assert.equal(between.shown(key), false, `${key}: one press`);
    between.press(key);
    frame();
    assert.equal(between.shown(key), true, `${key}: a press before the window has followed`);

    // The panes are not in place for some frames: the row is laid out once they are.
    const late = open();
    late.place(false);
    late.press(key);
    frame();
    late.place(true);
    late.press(key);
    frame();
    assert.equal(late.shown(key), true, `${key}: a press before the row has followed`);
  }
});

test('a press brings back the files or the page that a dragged handle or a narrow row put away', () => {
  for (const [key, without] of [
    ['files', { brain: 0, stage: 70, main: 30 }],
    ['page', { brain: 25, stage: 0, main: 75 }],
  ] as const) {
    const dragged = open();
    dragged.drag(without);
    dragged.press(key);
    frame();
    assert.equal(dragged.shown(key), true, `${key}: dragged`);

    const narrow = open();
    narrow.squeeze(without);
    narrow.press(key);
    frame();
    assert.equal(narrow.shown(key), true, `${key}: squeezed out`);
  }
});

test('the agents take what the other columns leave, and a page the width of half of it', () => {
  // A new device's row of 1,202 pixels, its two handles among them.
  const files: RowColumn = { key: 'files', id: 'brain', min: 220, max: 480, width: 280 };
  const main: RowColumn = { key: 'main', id: 'main', min: 300, width: 352 };
  const sandbox: RowColumn = { key: 'page', id: 'stage', min: 220, width: 340, as: 'sandbox' };
  const page: RowColumn = { key: 'page', id: 'stage', min: 360, width: 'half' };
  const settled = (columns: RowColumn[], storage?: string) => {
    const row = open(columns, storage);
    row.squeeze(Object.fromEntries(columns.map(({ id }) => [id, 0])));
    // A row with no room in any column yet is laid out at once, and the press finds its page.
    row.press('page');
    frame();
    return row;
  };
  const widths = (row: ReturnType<typeof open>) =>
    Object.fromEntries(
      Object.entries(row.layout()).map(([id, share]) => [id, Math.round(share * 11.98)]),
    );
  const quiet = settled([files, main, sandbox], 'vault');
  assert.deepEqual(widths(quiet), { brain: 280, main: 578, stage: 340 });
  assert.deepEqual(widths(settled([files, main, page], 'vault')), {
    brain: 280,
    main: 459,
    stage: 459,
  });
  // The Sandbox alone has a width of its own, which a page opened above it does not take.
  quiet.drag({ brain: 25, main: 55, stage: 20 });
  assert.equal(widths(settled([files, main, sandbox], 'vault')).stage, 240);
  const beside = widths(settled([files, main, page], 'vault'));
  assert.equal(beside.stage, beside.main);
});
