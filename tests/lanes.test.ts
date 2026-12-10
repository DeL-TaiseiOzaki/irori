import { test } from 'node:test';
import assert from 'node:assert/strict';
import { addLane, closeLane, laneLimit, lanesOn, showInLanes } from '../src/domain/lanes';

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
