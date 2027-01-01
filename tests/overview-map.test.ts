import test from 'node:test';
import assert from 'node:assert/strict';
import { board, mapLayout, mapRowSize } from '../src/domain/overview';
import {
  mapLine,
  placeLabels,
  type LabelPlace,
  type MapBox,
  type MapLine,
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

test('a label stands on its line where it covers no vault and no other label, or is not drawn', () => {
  const wide = { width: board.width, height: board.height };
  const across = mapLine({ x: 100, y: 320 }, { x: 900, y: 320 });
  // The narrowest map with five vaults, one to a row, each with a hand-off from the irori agent.
  const hearth = true;
  const narrow = 355;
  const layout = mapLayout(
    Array.from({ length: 5 }, (_, index) => ({ scopeId: `vault-${index}` })),
    { hearth, rowSize: mapRowSize(narrow, { hearth }) },
  );
  // Many rows make the map taller than its place.
  const crowded = {
    width: narrow,
    height: Math.max(520, (160 * board.height) / layout.rowStep),
  };
  // Two vaults side by side on the map of the default window.
  const usual = { width: 720, height: 800 };
  const [left, right] = [
    { x: 470, y: 320 },
    { x: 630, y: 320 },
  ];
  const on = (map: typeof wide, { x, y }: MapPoint) => ({
    x: (x * map.width) / board.width,
    y: (y * map.height) / board.height,
  });
  for (const { name, map, lines, taken, drawn } of [
    { name: 'nothing there', map: wide, lines: { across }, taken: [], drawn: ['across'] },
    {
      name: 'a vault over the middle, and two labels of one line',
      map: wide,
      lines: { across, again: across },
      taken: [{ left: 440, top: 300, right: 560, bottom: 420 }],
      drawn: ['across', 'again'],
    },
    {
      name: 'no room between two vaults',
      map: usual,
      lines: { between: mapLine(left, right) },
      taken: [left, right].flatMap((point) => mark(on(usual, point), 64, [100, 60])),
      drawn: [],
    },
    {
      name: 'a crowded map',
      map: crowded,
      lines: Object.fromEntries(
        layout.nodes.map((node) => [node.scopeId, mapLine(layout.hearth!, node)]),
      ),
      taken: [
        ...mark(on(crowded, layout.hearth!), 52, [68]),
        // A name of 75 px, and under it a state with a second mark on a line of its own.
        ...layout.nodes.flatMap((node) => mark(on(crowded, node), 64, [75, 78, 40])),
      ],
    },
  ] as {
    name: string;
    map: typeof wide;
    lines: Record<string, MapLine>;
    taken: MapBox[];
    drawn?: string[];
  }[]) {
    const places = placeLabels(
      Object.entries(lines).map(([id, line]) => ({ id, line })),
      map,
      taken,
    );
    if (drawn) assert.deepEqual(Object.keys(places), drawn, name);
    else assert.ok(Object.keys(places).length > 0, name);
    const boxes = Object.values(places).map(boxOf);
    for (const [index, box] of boxes.entries()) {
      assert.ok(!taken.some((part) => overlaps(box, part)), `${name}: covers a vault`);
      assert.ok(
        !boxes.some((other, at) => at !== index && overlaps(box, other)),
        `${name}: labels`,
      );
      assert.ok(box.left >= 0 && box.right <= map.width, `${name}: leaves the map`);
      assert.ok(box.top >= 0 && box.bottom <= map.height, `${name}: leaves the map`);
      assert.ok(box.right - box.left >= 80 && box.right - box.left <= 180, `${name}: width`);
    }
    for (const [id, place] of Object.entries(places)) {
      // On the line: some point of it, drawn on this map, is where the label's middle is.
      const { from, bend, to } = lines[id];
      const near = Array.from({ length: 1001 }, (_, index) => index / 1000).some((t) => {
        const along = (axis: 'x' | 'y') =>
          (1 - t) ** 2 * from[axis] + 2 * t * (1 - t) * bend[axis] + t ** 2 * to[axis];
        const point = on(map, { x: along('x'), y: along('y') });
        return Math.abs(point.x - place.x) <= 1 && Math.abs(point.y - place.y) <= 1;
      });
      assert.ok(near, `${name}: ${id} is off its line`);
    }
  }
  // With nothing in the way it is the line's own middle, as wide as a label gets.
  assert.deepEqual(placeLabels([{ id: 'across', line: across }], wide, []), {
    across: { x: 500, y: 392, width: 180 },
  });
});
