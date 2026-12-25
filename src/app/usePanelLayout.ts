import {
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useRef,
  useState,
  type RefObject,
} from 'react';
import {
  useDefaultLayout,
  useGroupRef,
  type GroupImperativeHandle,
  type Layout,
  type LayoutChangedMeta,
  type PanelImperativeHandle,
} from 'react-resizable-panels';
import { layoutStorage } from './device-settings';
import { hostEvents } from './host-events';

export function usePanelReset(reset: () => void) {
  const onReset = useEffectEvent(reset);
  useEffect(
    () =>
      hostEvents.onEvent((event) => {
        if (event.type === 'deviceSettings' && event.panelsReset) onReset();
      }),
    [],
  );
}

/** The sizes of the panes on show, in the order they stand, once the group is measured. */
const sizesNow = (group: GroupImperativeHandle | null) => {
  try {
    return group?.getLayout() ?? {};
  } catch {
    return {}; // The group is on the page but not registered yet.
  }
};

/**
 * Restore the same sizes as each panel's defaultSize, without remounting a
 * live editor, terminal or conversation. Hidden groups wait for their first
 * measurement. New groups read the already-cleared device storage.
 *
 * `placed` lists the panes as they stand where a person moves them (ADR 102): each keeps its
 * size, under one record whatever their order.
 */
export function usePanelLayout(
  id: string,
  panelIds: string[],
  defaults: Record<string, number | string> = {},
  element?: RefObject<HTMLDivElement | null>,
  placed = panelIds,
) {
  const layout = useDefaultLayout({
    id,
    panelIds,
    onlySaveAfterUserInteractions: true,
    storage: layoutStorage,
  });
  const local = useRef<HTMLDivElement>(null);
  const elementRef = element ?? local;
  const groupRef = useGroupRef();
  const [reset, setReset] = useState(false);
  usePanelReset(() => setReset(true));
  useLayoutEffect(() => {
    if (!reset) return;
    const node = elementRef.current;
    const group = groupRef.current;
    if (!node || !group) {
      setReset(false);
      return;
    }
    const apply = () => {
      if (!node.clientWidth || !node.clientHeight) return false;
      const keys = Object.keys(group.getLayout());
      const next: Layout = {};
      let remaining = 100;
      for (const key of keys) {
        const size = defaults[key];
        if (size === undefined) continue;
        const fraction =
          typeof size === 'number' ? (size / node.clientWidth) * 100 : parseFloat(size);
        next[key] = Math.min(remaining, fraction);
        remaining -= next[key];
      }
      const fill = keys.filter((key) => next[key] === undefined);
      for (const key of fill) next[key] = remaining / fill.length;
      if (keys.length) group.setLayout(next);
      setReset(false);
      return true;
    };
    if (apply()) return;
    const observer = new ResizeObserver(() => {
      if (apply()) observer.disconnect();
    });
    observer.observe(node);
    return () => observer.disconnect();
  });
  // The library lays panes in a new order out afresh, in a render that follows this commit.
  const standing = useRef(placed.join());
  useLayoutEffect(() => {
    if (standing.current === placed.join()) return;
    standing.current = placed.join();
    const sizes = sizesNow(groupRef.current);
    queueMicrotask(() => {
      const keys = Object.keys(sizesNow(groupRef.current));
      if (!keys.length || keys.length !== Object.keys(sizes).length) return;
      if (keys.every((key) => key in sizes))
        groupRef.current?.setLayout(Object.fromEntries(keys.map((key) => [key, sizes[key]])));
    });
  });
  return {
    defaultLayout: layout.defaultLayout,
    onLayoutChanged: (sizes: Layout, meta: LayoutChangedMeta) =>
      layout.onLayoutChanged(
        panelIds.every((key) => key in sizes)
          ? Object.fromEntries(panelIds.map((key) => [key, sizes[key]]))
          : sizes,
        meta,
      ),
    groupRef,
    elementRef,
  };
}

/** A pane's size, or nothing while its group has yet to lay it out. */
function sizeOf(pane: PanelImperativeHandle | null) {
  try {
    return pane?.getSize();
  } catch {
    return undefined;
  }
}

/**
 * Widens a pane by the room the session board takes inside it when the board comes, as far
 * as the pane beside it can give without going under its minimum, and narrows it by that room
 * when the board goes, as far as its own minimum lets it. Either undoes what the other really
 * gave or took, so what stands on both sides keeps its width across a hide and a show. Once
 * the pane's width has changed in between, as by a drag, the board's own room counts again.
 * Narrowing waits a frame, until the group has taken the pane's smaller minimum; before that
 * it would stop at the old one.
 */
export function usePaneRoom(
  pane: RefObject<PanelImperativeHandle | null>,
  room: number,
  beside: RefObject<PanelImperativeHandle | null>,
  besideMinimum: number,
) {
  const before = useRef(room);
  // What the last change gave the pane, or took from it when negative, and the width it left.
  const last = useRef<{ by: number; to: number }>(undefined);
  const narrowing = useRef(false);
  useEffect(() => {
    const change = room - before.current;
    before.current = room;
    // The board came back before its going narrowed the pane, which has kept its width.
    const kept = narrowing.current;
    narrowing.current = false;
    const width = sizeOf(pane.current)?.inPixels;
    if (!change || !width || kept) return;
    const by = last.current && Math.abs(last.current.to - width) < 2 ? -last.current.by : change;
    const resize = (to: number) => {
      const from = sizeOf(pane.current);
      if (!from) return;
      pane.current!.resize(to);
      const left = (pane.current!.getSize().asPercentage / from.asPercentage) * from.inPixels;
      last.current = { by: left - width, to: left };
    };
    if (change > 0) {
      const spare = (sizeOf(beside.current)?.inPixels ?? 0) - besideMinimum;
      return resize(width + Math.max(0, Math.min(by, spare)));
    }
    narrowing.current = true;
    const frame = requestAnimationFrame(() => {
      narrowing.current = false;
      resize(width + by);
    });
    return () => cancelAnimationFrame(frame);
  }, [room]);
}
