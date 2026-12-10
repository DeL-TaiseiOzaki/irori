import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  addLane,
  closeLane,
  keptLanes,
  laneLimit,
  lanesOn,
  lanesToOpen,
  showInLanes,
} from '../src/domain/lanes';
import {
  deviceSettingsSchema,
  mergeDeviceSettings,
  defaultDeviceSettings,
} from '../src/domain/settings';

test('the lanes on show hold the vault on show, or it stands alone', () => {
  assert.deepEqual(lanesOn(undefined, 'a'), ['a']);
  assert.deepEqual(lanesOn(['a', 'b'], 'b'), ['a', 'b']);
  // A list without the vault on show, or with one lane, is the vault on show alone.
  assert.deepEqual(lanesOn(['a', 'b'], 'c'), ['c']);
  assert.deepEqual(lanesOn(['a'], 'a'), ['a']);
  assert.deepEqual(lanesOn(['a', 'b'], undefined), []);
  // Vaults that left the workspace, and repeats, drop out; at most three remain.
  assert.deepEqual(lanesOn(['a', 'gone', 'b'], 'a', ['a', 'b']), ['a', 'b']);
  assert.deepEqual(lanesOn(['a', 'gone'], 'a', ['a', 'b']), ['a']);
  assert.deepEqual(lanesOn(['a', 'a', 'b'], 'a'), ['a', 'b']);
  assert.equal(lanesOn(['a', 'b', 'c', 'd'], 'a').length, laneLimit);
});

test('a vault dropped beside a lane joins on that side, up to three lanes', () => {
  assert.deepEqual(addLane(['a'], 'b', 'a', 'right'), ['a', 'b']);
  assert.deepEqual(addLane(['a'], 'b', 'a', 'left'), ['b', 'a']);
  assert.deepEqual(addLane(['a', 'c'], 'b', 'c', 'left'), ['a', 'b', 'c']);
  assert.deepEqual(addLane(['a', 'b'], 'b', 'a', 'left'), ['a', 'b']);
  assert.deepEqual(addLane(['a', 'b', 'c'], 'd', 'a', 'right'), ['a', 'b', 'c']);
});

test('closing the focused lane gives the focus to its neighbour', () => {
  assert.deepEqual(closeLane(['a', 'b', 'c'], 'b', 'b'), { lanes: ['a', 'c'], focus: 'a' });
  assert.deepEqual(closeLane(['a', 'b', 'c'], 'a', 'a'), { lanes: ['b', 'c'], focus: 'b' });
  assert.deepEqual(closeLane(['a', 'b'], 'b', 'a'), { lanes: ['a'], focus: 'a' });
});

test("a vault shown without a lane takes the focused lane's place", () => {
  assert.deepEqual(showInLanes(['a', 'b'], 'b', 'c'), ['a', 'c']);
  assert.deepEqual(showInLanes(['a', 'b'], 'a', 'b'), ['a', 'b']);
  assert.deepEqual(showInLanes(['a', 'b'], undefined, 'c'), ['c']);
});

test('a workspace opens with the lanes it was left with, among the vaults it still has', () => {
  const tree = { files: false, page: true, agents: true };
  const kept = keptLanes(['a', 'b', 'c'], 'b', { a: tree, b: tree, x: tree });
  // The focused lane shows the window's own folds; only the others' parts are kept.
  assert.deepEqual(kept, { lanes: ['a', 'b', 'c'], focus: 'b', parts: { a: tree } });
  assert.deepEqual(keptLanes(['a'], 'a', {}), { lanes: ['a'], focus: 'a' });
  assert.deepEqual(lanesToOpen(kept, ['a', 'b', 'c']), {
    lanes: ['a', 'b', 'c'],
    focus: 'b',
    parts: { a: tree },
  });
  // A vault that left the workspace leaves its lane; the focused one leaving ends them.
  assert.deepEqual(lanesToOpen(kept, ['b', 'c']), { lanes: ['b', 'c'], focus: 'b', parts: {} });
  assert.deepEqual(lanesToOpen(kept, ['a', 'c']), {
    lanes: undefined,
    focus: undefined,
    parts: {},
  });
  assert.deepEqual(lanesToOpen(kept, ['b']), { lanes: undefined, focus: 'b', parts: {} });
  assert.equal(lanesToOpen(undefined, ['a']), undefined);
});

test('the device record keeps the lanes of each workspace by its ID', () => {
  const first = mergeDeviceSettings(defaultDeviceSettings(), {
    lanes: { w1: { lanes: ['a', 'b'], focus: 'a' } },
  });
  const both = mergeDeviceSettings(first, { lanes: { w2: { lanes: ['c'], focus: 'c' } } });
  assert.deepEqual(Object.keys(both.lanes), ['w1', 'w2']);
  assert.equal(deviceSettingsSchema.safeParse(both).success, true);
  // More lanes than three, or an unknown field, are refused.
  const tooMany = { lanes: { w1: { lanes: ['a', 'b', 'c', 'd'], focus: 'a' } } };
  assert.equal(deviceSettingsSchema.safeParse(tooMany).success, false);
  const extra = { lanes: { w1: { lanes: ['a'], focus: 'a', side: 'b' } } };
  assert.equal(deviceSettingsSchema.safeParse(extra).success, false);
  assert.deepEqual(defaultDeviceSettings().lanes, {});
});
