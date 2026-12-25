import { z } from 'zod';

/**
 * The columns of the window (ADR 102): the vault's files, its page, the web pages, each
 * agent column (`main`, then `2`, `3`…) and the session board. They stand in the order the
 * person gave them, which is the device's: every vault, lane and irori mode follows it.
 */
export type ColumnKey = string;

export const columnKey = z.string().regex(/^(?:files|page|web|main|sessions|[1-9]\d{0,3})$/);
/** More than a window ever shows: a longer record is not one irori wrote. */
export const columnOrderLimit = 104;

/** Puts each of `missing` after the nearest column before it in `sequence` that is in `into`. */
function fillIn(into: ColumnKey[], sequence: ColumnKey[]) {
  const result = [...into];
  sequence.forEach((key, index) => {
    if (result.includes(key)) return;
    const [before] = sequence
      .slice(0, index)
      .filter((other) => result.includes(other))
      .slice(-1);
    result.splice(before === undefined ? 0 : result.indexOf(before) + 1, 0, key);
  });
  return result;
}

/**
 * The columns on show in the person's order. `shown` lists them as they stand by default;
 * one the order does not name yet stands after the column it follows there.
 */
export function orderColumns(shown: ColumnKey[], order: ColumnKey[]): ColumnKey[] {
  return fillIn(
    order.filter((key, index) => shown.includes(key) && order.indexOf(key) === index),
    shown,
  );
}

/**
 * The order once `column` stands after `after`, or first without one. Columns that are not
 * on show keep their place behind the column they followed.
 */
export function placeColumn(
  order: ColumnKey[],
  shown: ColumnKey[],
  column: ColumnKey,
  after?: ColumnKey,
): ColumnKey[] {
  if (!shown.includes(column) || column === after) return order;
  const others = orderColumns(shown, order).filter((key) => key !== column);
  others.splice(after ? others.indexOf(after) + 1 : 0, 0, column);
  return fillIn(others, order);
}

/**
 * The order once a column moves in a row where `apart` stands only at either end, as irori
 * mode's main part does beside the agents. `shown` lists the row as it stands. A column
 * taken across `apart` takes the others along.
 */
export function placeBeside(
  order: ColumnKey[],
  shown: ColumnKey[],
  apart: ColumnKey,
  column: ColumnKey,
  after?: ColumnKey,
): ColumnKey[] {
  if (!shown.includes(apart)) return placeColumn(order, shown, column, after);
  const others = shown.filter((key) => key !== apart);
  const first = shown[0] === apart;
  const crosses = column === apart || after === (first ? undefined : apart);
  let next = order;
  if (column !== apart) {
    const last = others.filter((key) => key !== column).at(-1);
    const beside = after === apart ? undefined : after;
    next = placeColumn(order, others, column, crosses && !first ? last : beside);
  }
  if (!crosses) return next;
  const now = orderColumns(others, next);
  return placeColumn(next, [apart, ...now], apart, first ? now.at(-1) : undefined);
}

/** Whether the columns on show stand as they do by default. */
export const defaultOrder = (shown: ColumnKey[], order: ColumnKey[]) =>
  orderColumns(shown, order).join() === shown.join();

/** The order without a column that closed: opened again, it stands beside what opened it. */
export const forgetColumn = (order: ColumnKey[], column: ColumnKey) =>
  order.filter((key) => key !== column);

/** The order once `from` goes on as `to`, whose own column closed: it stays where it is. */
export const renameColumn = (order: ColumnKey[], from: ColumnKey, to: ColumnKey) =>
  forgetColumn(order, to).map((key) => (key === from ? to : key));

/** A column's room in pixels: what it wants, and between what. */
export interface ColumnRoom {
  id: string;
  width: number;
  min: number;
  max?: number;
  /** Takes the room the others leave, shared in proportion to what each such column wants. */
  rest?: boolean;
}

/**
 * Shares `total` pixels among the columns, as percentages. Each gets what it wants and the
 * `rest` columns what is left; without enough room, each gives up what it has over its
 * minimum in proportion, and under that all shrink alike.
 */
export function fitColumns(columns: ColumnRoom[], total: number): Record<string, number> {
  const sum = (sizes: number[]) => sizes.reduce((all, size) => all + size, 0);
  let sizes = columns.map(({ width, min, max = Infinity }) => Math.max(min, Math.min(max, width)));
  const spare = total - sum(sizes);
  if (spare > 0) {
    const wanted = sum(sizes.filter((_, index) => columns[index].rest));
    const takers = columns.filter((column) => column.rest).length;
    sizes = sizes.map((size, index) =>
      columns[index].rest ? size + spare * (wanted ? size / wanted : 1 / takers) : size,
    );
  } else if (spare < 0) {
    const over = sizes.map((size, index) => size - columns[index].min);
    const given = Math.min(1, -spare / (sum(over) || 1));
    sizes = sizes.map((size, index) => size - over[index] * given);
  }
  const whole = sum(sizes) || 1;
  return Object.fromEntries(columns.map(({ id }, index) => [id, (sizes[index] / whole) * 100]));
}
