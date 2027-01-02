import { useEffect, useLayoutEffect, useRef } from 'react';
import { useGroupRef, type Layout, type LayoutChangedMeta } from 'react-resizable-panels';
import { fitColumns, type ColumnKey, type ColumnRoom } from '../domain/columns';
import { layoutStorage } from './device-settings';
import { usePanelReset } from './usePanelLayout';

/** A column of the row: its pane, and the room it has in pixels. */
export interface RowColumn {
  key: ColumnKey;
  /** The pane that shows it now. */
  id: string;
  min: number;
  max?: number;
  /** What it takes until the person drags it; `half` shares the room left with it. */
  width: number | 'half';
  /** What the width a person gave it is kept under, where one column has several. */
  as?: string;
}

/** The columns a person folds away without closing them. */
export type FoldedColumn = 'files' | 'page';

const read = (key: string): Record<string, number> => {
  try {
    const kept = JSON.parse(layoutStorage.getItem(key) ?? '{}') as Record<string, unknown>;
    return Object.fromEntries(
      Object.entries(kept).filter((entry): entry is [string, number] => Number.isFinite(entry[1])),
    );
  } catch {
    return {};
  }
};

/**
 * The widths of a vault screen's columns (ADR 102). The pane library moves room between
 * neighbours only, which no longer says what gives way once any column stands anywhere. So
 * the row keeps what the person chose, a width for each column and which are folded, and
 * lays the whole row out from that whenever a column comes, goes, folds or moves: the agents
 * take what is left (ADR 113 decision 9), or without them the page or the web pages. A drag
 * of a handle is the library's own, and is read back as the person's choice.
 *
 * Whether the files are folded is kept apart for a row with its agents and one without them.
 */
export function useColumnRow({
  storage,
  columns,
  beside,
  compact,
  yielding,
}: {
  /** The device record's key for the row, without its state. */
  storage: string;
  /** The columns on show, folded ones among them, in their order on screen. */
  columns: RowColumn[];
  /** The agents are on show. */
  beside: boolean;
  /** The files are out of the way for a narrow window: the agents take the least they can. */
  compact: boolean;
  /** The page's column is out of the way: the Sandbox alone in it gives way to the files. */
  yielding: boolean;
}) {
  const groupRef = useGroupRef();
  const elementRef = useRef<HTMLDivElement>(null);
  const latest = useRef({ columns, beside, compact, yielding });
  latest.current = { columns, beside, compact, yielding };
  // What the person chose, as shares of the row; a column absent here has its first width.
  const chosen = useRef<Record<ColumnKey, number>>({});
  const filesFolded = useRef<{ alone?: boolean; beside?: boolean }>({});
  const pageFolded = useRef(false);
  // The folds asked for whose frame has not come.
  const asked = useRef<Partial<Record<FoldedColumn, boolean>>>({});
  const loaded = useRef(new Set<string>());
  const state = () => (latest.current.beside ? 'beside' : 'alone');
  const record = () => `${storage}:brain:stage${latest.current.beside ? ':assistant' : ''}`;

  /** Takes over what the device last kept for the row as it is now, once. */
  function load() {
    if (loaded.current.has(state())) return;
    loaded.current.add(state());
    const kept = read(record());
    if (kept.brain === 0) filesFolded.current[state()] ??= true;
    // Before 0.3.95 the record held the page and the agents together, as panes of their own.
    for (const [id, share] of Object.entries(kept))
      if (share > 0 && id !== 'stage' && id !== 'assistant')
        chosen.current[id === 'brain' ? 'files' : id] ??= share;
  }
  function keep() {
    const { files, ...others } = chosen.current;
    const brain = filesFolded.current[state()] ? 0 : files;
    layoutStorage.setItem(record(), JSON.stringify({ ...others, brain }));
  }
  const nameOf = ({ key, as }: RowColumn) => as ?? key;
  /** The columns that take the room the others leave. */
  function takers() {
    const keys = latest.current.columns.map(({ key }) => key);
    const agents = keys.filter((key) => !['files', 'page', 'web'].includes(key));
    return agents.length ? agents : [folded('page') ? 'web' : 'page'];
  }
  const folded = (key: ColumnKey) =>
    key === 'page'
      ? latest.current.yielding || pageFolded.current
      : key === 'files' && (latest.current.compact || !!filesFolded.current[state()]);
  /** The row as it is laid out, which the panes report to the window only later. */
  function laidOut(): Layout {
    try {
      return groupRef.current?.getLayout() ?? {};
    } catch {
      return {}; // The group is on the page but not registered yet.
    }
  }
  /** Whether the columns with any room are those the person did not fold away. */
  function asChosen() {
    const layout = laidOut();
    return latest.current.columns.every(
      ({ key, id }) => layout[id] === undefined || layout[id] < 0.01 === folded(key),
    );
  }
  /**
   * Whether the files or the page are out of the row, for a press that turns this round: as
   * was last asked, before the row or the window has followed. A column that found no room
   * is out of it too, though nobody folded it.
   */
  function away(key: FoldedColumn) {
    const ask = asked.current[key];
    if (ask !== undefined) return ask;
    const column = latest.current.columns.find((item) => item.key === key);
    const share = column && laidOut()[column.id];
    return share === undefined || waiting.current !== undefined ? folded(key) : share < 0.01;
  }
  /** Lays the row out from what was chosen; false while its panes are not in place yet. */
  function settle() {
    const group = groupRef.current;
    const element = elementRef.current;
    const { columns, compact } = latest.current;
    if (!group || !element?.clientWidth) return false;
    if (Object.keys(laidOut()).join() !== columns.map((column) => column.id).join()) return false;
    load();
    // A row never empties: the page comes back when nothing else is left to read.
    if (columns.every(({ key }) => ['files', 'page'].includes(key))) pageFolded.current = false;
    const total = element.clientWidth - (columns.length - 1);
    const wants = (column: RowColumn) => {
      if (compact && column.width !== 'half') return column.min;
      const share = chosen.current[nameOf(column)];
      return share ? (share / 100) * total : column.width === 'half' ? undefined : column.width;
    };
    const rest = takers();
    const given = columns.filter(({ key }) => !rest.includes(key) && !folded(key)).map(wants);
    const left = total - given.reduce<number>((sum, width) => sum + (width ?? 0), 0);
    const half = left / (given.filter((width) => width === undefined).length + 1);
    const rooms = columns.map((column): ColumnRoom => {
      const { key, id, min, max } = column;
      if (folded(key)) return { id, width: 0, min: 0, max: 0 };
      const takes = rest.includes(key);
      // One that takes the rest gives way to the widths the person gave the others.
      const width = takes && rest.length === 1 ? min : (wants(column) ?? half);
      return { id, width, min, max, rest: takes };
    });
    group.setLayout(fitColumns(rooms, total));
    return true;
  }
  // The panes register in a render of their own that follows this commit, before anything
  // is painted. A row that is hidden, or still measuring, is tried again with the frames.
  const waiting = useRef<number>(undefined);
  function settleSoon(tries = 30) {
    if (waiting.current !== undefined) cancelAnimationFrame(waiting.current);
    waiting.current = undefined;
    if (settle() || !tries) return;
    waiting.current = requestAnimationFrame(() => {
      waiting.current = undefined;
      settleSoon(tries - 1);
    });
  }
  const signature = columns.map(({ id, min, as }) => `${id}/${min}/${as ?? ''}`).join();
  useLayoutEffect(() => queueMicrotask(settleSoon), [signature, beside, compact, yielding]);
  // The library squeezes a column that folds out of a row too narrow for it, and leaves it
  // so: with room again it comes back.
  const observed = useRef<{ element: Element; observer: ResizeObserver }>(undefined);
  useEffect(() => {
    const element = elementRef.current;
    if (observed.current?.element === element) return;
    observed.current?.observer.disconnect();
    observed.current = undefined;
    if (!element) return;
    const observer = new ResizeObserver(() => {
      if (asChosen()) return;
      settleSoon();
      // The library may measure the row only after this, and until then hold the columns to
      // the room there was: once it has, they are laid out again.
      if (!asChosen()) requestAnimationFrame(() => asChosen() || settleSoon());
    });
    observer.observe(element);
    observed.current = { element, observer };
    // A row that comes back, as from the home, has the library's widths and not the person's.
    settleSoon();
  });
  useEffect(() => () => observed.current?.observer.disconnect(), []);
  usePanelReset(() => {
    chosen.current = {};
    filesFolded.current = {};
    pageFolded.current = false;
    settleSoon();
  });

  /** Folds the files or the page away, or brings them back, once this render's changes are in. */
  function fold(ask: Partial<Record<FoldedColumn, boolean>>) {
    let changed = ask.page !== undefined && pageFolded.current !== ask.page;
    if (ask.page !== undefined) pageFolded.current = ask.page;
    Object.assign(asked.current, ask);
    requestAnimationFrame(() => {
      const { files, page } = asked.current;
      asked.current = {};
      if (page !== undefined) pageFolded.current = page;
      load();
      if (files !== undefined && !!filesFolded.current[state()] !== files) {
        filesFolded.current[state()] = files;
        changed = true;
        keep();
      }
      if (changed || !asChosen()) settleSoon();
    });
  }
  /** Reads a handle the person dragged as the widths and folds they chose. */
  function onLayoutChanged(layout: Layout, meta: LayoutChangedMeta) {
    if (!meta.isUserInteraction || latest.current.compact) return;
    const { columns } = latest.current;
    const size = (key: ColumnKey) => {
      const column = columns.find((item) => item.key === key);
      return column && layout[column.id];
    };
    if (size('files') !== undefined) filesFolded.current[state()] = size('files')! < 0.01;
    if (!latest.current.yielding)
      pageFolded.current = size('page') !== undefined && size('page')! < 0.01;
    // What takes the rest is wider than it was given: several such columns keep the
    // proportion the person chose, and one alone has no width of its own.
    const rest = takers();
    const wide = columns.filter(({ key }) => rest.includes(key));
    const width = elementRef.current?.clientWidth || Infinity;
    const wanted = (column: RowColumn) =>
      chosen.current[nameOf(column)] ??
      (column.width === 'half' ? (size(column.key) ?? 0) : (column.width / width) * 100);
    const taken = wide.reduce((sum, { key }) => sum + (size(key) ?? 0), 0);
    const given = wide.reduce((sum, column) => sum + wanted(column), 0);
    for (const column of columns) {
      const share = layout[column.id];
      if (!(share > 0.01)) continue;
      if (!wide.includes(column)) chosen.current[nameOf(column)] = share;
      else if (wide.length > 1) chosen.current[nameOf(column)] = (share / taken) * given;
    }
    keep();
  }
  return { fold, away, group: { groupRef, elementRef, onLayoutChanged } };
}
