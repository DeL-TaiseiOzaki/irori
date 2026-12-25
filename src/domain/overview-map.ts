import { board } from './overview';

/** A point of the map, in board units or, on screen, in pixels from the map's corner. */
export interface MapPoint {
  x: number;
  y: number;
}
/** A line between two marks of the map, bent to one side: lines to one row part from each other. */
export interface MapLine {
  from: MapPoint;
  bend: MapPoint;
  to: MapPoint;
}

export function mapLine(from: MapPoint, to: MapPoint): MapLine {
  const bend = {
    x: (from.x + to.x) / 2 - (to.y - from.y) * 0.18,
    y: (from.y + to.y) / 2 + (to.x - from.x) * 0.18,
  };
  return { from, bend, to };
}

/** The line as an SVG path. */
export const linePath = ({ from, bend, to }: MapLine) =>
  `M ${from.x} ${from.y} Q ${bend.x} ${bend.y} ${to.x} ${to.y}`;

/** What a mark of the map covers on screen, in pixels from the map's corner. */
export interface MapBox {
  left: number;
  top: number;
  right: number;
  bottom: number;
}
/** Where a line's label stands: its middle, which is on the line, and the most it is wide. */
export interface LabelPlace extends MapPoint {
  width: number;
}

/** A label on screen: its height, the most and the least it is wide, and the room around it. */
const label = { height: 24, most: 180, least: 80, gap: 6 };

/** The places of a line a label is tried at, from its middle to near its ends, the far one first. */
const along = [0, ...Array.from({ length: 20 }, (_, index) => (index + 1) / 50)].flatMap((step) =>
  step ? [0.5 + step, 0.5 - step] : [0.5],
);

/** How wide a label may be around `point` before it covers something or leaves the map. */
function roomAt({ x, y }: MapPoint, map: { width: number; height: number }, taken: MapBox[]) {
  const half = label.height / 2;
  if (y < half || y > map.height - half) return 0;
  let left = 0;
  let right = map.width;
  for (const box of taken) {
    if (box.bottom + label.gap <= y - half || box.top - label.gap >= y + half) continue;
    if (box.right <= x) left = Math.max(left, box.right + label.gap);
    else if (box.left >= x) right = Math.min(right, box.left - label.gap);
    else return 0;
  }
  return Math.min(label.most, 2 * Math.min(x - left, right - x));
}

/**
 * Where the labels of the map's lines stand on a map this large on screen: on their own line,
 * covering no mark (`taken`) and no other label, where they have the most room, and of those
 * places the nearest to the line's middle. The lines are served in the order given; one that
 * has no such place left has none here, and its label is not drawn.
 */
export function placeLabels(
  lines: readonly { id: string; line: MapLine }[],
  map: { width: number; height: number },
  taken: MapBox[],
) {
  const places: Record<string, LabelPlace> = {};
  const covered = [...taken];
  for (const { id, line } of lines) {
    const { from, bend, to } = line;
    let best: LabelPlace | undefined;
    for (const t of along) {
      const on = (axis: 'x' | 'y', size: number, units: number) =>
        (((1 - t) ** 2 * from[axis] + 2 * t * (1 - t) * bend[axis] + t ** 2 * to[axis]) * size) /
        units;
      const point = {
        x: Math.round(on('x', map.width, board.width)),
        y: Math.round(on('y', map.height, board.height)),
      };
      const width = Math.floor(roomAt(point, map, covered));
      if (width >= label.least && width > (best?.width ?? 0)) best = { ...point, width };
    }
    if (!best) continue;
    places[id] = best;
    covered.push({
      left: best.x - best.width / 2,
      top: best.y - label.height / 2,
      right: best.x + best.width / 2,
      bottom: best.y + label.height / 2,
    });
  }
  return places;
}
