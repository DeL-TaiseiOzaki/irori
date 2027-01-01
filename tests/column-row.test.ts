import assert from 'node:assert/strict';
import test from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import type { Layout } from 'react-resizable-panels';
import type { FoldedColumn } from '../src/app/useColumnRow';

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

const columns = [
  { key: 'files', id: 'brain', min: 220, max: 480, width: 280 },
  { key: 'page', id: 'stage', min: 360, width: 360 },
  { key: 'main', id: 'main', min: 300, width: 352 },
];
/** A vault's row with its files, its page and an agent, laid out as a new device has it. */
function open() {
  frames = [];
  // What a row before it kept on the device is not this one's.
  const storage = `row ${++opened}`;
  let row!: ReturnType<typeof useColumnRow>;
  function Row() {
    row = useColumnRow({ storage, columns, beside: true, compact: false });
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
