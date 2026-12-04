import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { positionOffset, ReadingPositions, type ReadingPosition } from '../src/editor/positions';

const at = (anchor: number): ReadingPosition => ({
  anchor,
  head: anchor + 4,
  top: 600,
  left: 12,
  innerTop: 80,
  innerLeft: 2,
});

test('positions distinguish vault identities and rich/source coordinate systems', () => {
  const positions = new ReadingPositions();
  const first = JSON.stringify(['vault-a', 'note.md']);
  const other = JSON.stringify(['vault-b', 'note.md']);
  positions.set(first, 'rich', at(10));
  positions.set(first, 'source', at(20));
  positions.set(other, 'rich', at(30));
  assert.equal(positions.get(first, 'rich')?.anchor, 10);
  assert.equal(positions.get(first, 'source')?.anchor, 20);
  assert.equal(positions.get(other, 'rich')?.anchor, 30);
  assert.equal(positions.get(other, 'source'), undefined);
  positions.set(undefined, 'rich', at(40));
  assert.equal(positions.get(undefined, 'rich'), undefined);
});

test('least recently visited notes are evicted together with both modes', () => {
  const positions = new ReadingPositions(2);
  positions.set('a', 'rich', at(1));
  positions.set('a', 'source', at(2));
  positions.set('b', 'source', at(3));
  positions.get('a', 'rich');
  positions.set('c', 'rich', at(4));
  assert.equal(positions.get('b', 'source'), undefined);
  assert.equal(positions.get('a', 'rich')?.anchor, 1);
  assert.equal(positions.get('a', 'source')?.anchor, 2);
  const saved = positions.get('a', 'rich')!;
  saved.anchor = 900;
  assert.equal(positions.get('a', 'rich')?.anchor, 1);
});

test('coordinates clamp safely after an externally shortened file', () => {
  assert.equal(positionOffset(50, 8), 8);
  assert.equal(positionOffset(-5, 8), 0);
  assert.equal(positionOffset(Infinity, 8), 0);
  assert.equal(positionOffset(4.7, 8), 4);
});
