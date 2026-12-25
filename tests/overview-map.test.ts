import test from 'node:test';
import assert from 'node:assert/strict';
import { board, mapLayout, mapRowSize } from '../src/domain/overview';
import {
  mapLine,
  placeLabels,
  type LabelPlace,
  type MapBox,
  type MapPoint,
} from '../src/domain/overview-map';

const height = 24;
const boxOf = ({ x, y, width }: LabelPlace): MapBox => ({
  left: x - width / 2,
  top: y - height / 2,
  right: x + width / 2,
  bottom: y + height / 2,
});
const overlaps = (a: MapBox, b: MapBox) =>
  a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;

/** A mark's parts on screen, one under the other around its point: a tile and lines of words. */
const mark = ({ x, y }: MapPoint, tile: number, words: number[]): MapBox[] => {
  const top = y - (tile + words.length * 26) / 2;
  const part = (width: number, from: number, to: number) => ({
    left: x - width / 2,
    top: from,
    right: x + width / 2,
    bottom: to,
  });
  return [
    part(tile, top, top + tile),
    ...words.map((width, line) =>
      part(width, top + tile + line * 26 + 6, top + tile + (line + 1) * 26),
    ),
  ];
};

/** The map of `count` vaults on `width` × `height` pixels, each with a hand-off, as it is drawn. */
function handedMap(count: number, width: number, least: number) {
  const vaults = Array.from({ length: count }, (_, index) => `vault-${index}`);
  const rowSize = mapRowSize(width, { hearth: true });
  const layout = mapLayout(
    vaults.map((scopeId) => ({ scopeId })),
    { hearth: true, rowSize },
  );
  // Many rows make the map taller than its place.
  const map = { width, height: Math.max(least, (160 * board.height) / layout.rowStep) };
  const onScreen = (point: MapPoint) => ({
    x: (point.x * map.width) / board.width,
    y: (point.y * map.height) / board.height,
  });
  const taken = [
    ...mark(onScreen(layout.hearth!), 52, [68]),
    // A name of 75 px, and under it a state with a second mark on a line of its own.
    ...layout.nodes.flatMap((node) => mark(onScreen(node), 64, [75, 78, 40])),
  ];
  const lines = layout.nodes.map((node) => ({
    id: node.scopeId,
    line: mapLine(layout.hearth!, node),
  }));
  return { map, taken, lines };
}

test('a label stands on its line where it covers no vault and no other label', () => {
  // The map's place at the default window, at 1200 px and at the narrowest one.
  for (const [width, least] of [
    [720, 800],
    [675, 800],
    [575, 640],
    [355, 520],
  ])
    for (const count of [1, 2, 5]) {
      const { map, taken, lines } = handedMap(count, width, least);
      const places = placeLabels(lines, map, taken);
      const boxes = Object.values(places).map(boxOf);
      const at = `${count} vaults on ${width} px`;
      assert.ok(boxes.length > 0, at);
      for (const [index, box] of boxes.entries()) {
        assert.ok(!taken.some((mark) => overlaps(box, mark)), `${at}: covers a vault`);
        assert.ok(!boxes.some((other, i) => i !== index && overlaps(box, other)), `${at}: labels`);
        assert.ok(box.left >= 0 && box.right <= map.width, `${at}: leaves the map`);
        assert.ok(box.top >= 0 && box.bottom <= map.height, `${at}: leaves the map`);
        assert.ok(box.right - box.left >= 80 && box.right - box.left <= 180, `${at}: width`);
      }
      for (const { id, line } of lines) {
        const place = places[id];
        if (!place) continue;
        // On the line: some point of it, drawn on this map, is where the label's middle is.
        const near = Array.from({ length: 1001 }, (_, index) => index / 1000).some((t) => {
          const on = (axis: 'x' | 'y') =>
            (1 - t) ** 2 * line.from[axis] +
            2 * t * (1 - t) * line.bend[axis] +
            t ** 2 * line.to[axis];
          return (
            Math.abs((on('x') * map.width) / board.width - place.x) <= 1 &&
            Math.abs((on('y') * map.height) / board.height - place.y) <= 1
          );
        });
        assert.ok(near, `${at}: ${id} is off its line`);
      }
    }
});

test('a line’s middle is where its label stands when nothing is there, and gives way when something is', () => {
  const map = { width: board.width, height: board.height };
  const lines = [{ id: 'a', line: mapLine({ x: 100, y: 320 }, { x: 900, y: 320 }) }];
  // The curve's own middle.
  const middle = { x: 500, y: 392 };
  assert.deepEqual(placeLabels(lines, map, []), { a: { ...middle, width: 180 } });
  // A vault that the line runs under takes its middle: the label stands beside it.
  const vault = { left: 440, top: 300, right: 560, bottom: 420 };
  const { a: beside } = placeLabels(lines, map, [vault]);
  assert.equal(beside.width, 180);
  assert.ok(!overlaps(boxOf(beside), vault));
  // The place nearest to the middle, not another one with as much room farther off.
  assert.ok(Math.abs(beside.x - middle.x) < 60 + 90 + 6 + 20, `${beside.x}`);
  // Two of one line do not cover each other either.
  const twice = placeLabels([...lines, { ...lines[0], id: 'b' }], map, [vault]);
  assert.ok(!overlaps(boxOf(twice.a), boxOf(twice.b)));
});

test('a label with no such place is not drawn, and the first line has the first choice', () => {
  const map = { width: 720, height: 800 };
  // Two vaults of a row side by side leave no room for the words between them.
  const [left, right] = [
    { x: 470, y: 320 },
    { x: 630, y: 320 },
  ];
  const onScreen = ({ x, y }: MapPoint) => ({ x: (x * 720) / 1000, y: (y * 800) / 640 });
  const taken = [left, right].flatMap((point) => mark(onScreen(point), 64, [100, 60]));
  assert.deepEqual(placeLabels([{ id: 'read', line: mapLine(left, right) }], map, taken), {});
  // Two lines run close together up to the first vault: its label has the place beside it.
  const hearth = { x: 140, y: 320 };
  const near = { id: 'near', line: mapLine(hearth, left) };
  const far = { id: 'far', line: mapLine(hearth, right) };
  const marks = [...taken, ...mark(onScreen(hearth), 52, [68])];
  assert.deepEqual(Object.keys(placeLabels([near, far], map, marks)), ['near']);
  assert.deepEqual(Object.keys(placeLabels([far, near], map, marks)), ['far']);
});
