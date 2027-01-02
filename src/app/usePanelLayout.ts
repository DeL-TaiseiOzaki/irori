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
  usePanelRef,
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

/**
 * A pane at the side of a row that keeps its width in pixels: while the window changes its
 * own, while the pane is closed, and on the device. The pane beside it takes what is left.
 */
export function useSidePane(name: string, shown: boolean, width: number) {
  const key = `irori-pane:${name}`;
  const panelRef = usePanelRef();
  const chosen = useRef<number>(undefined);
  chosen.current ??= Number(layoutStorage.getItem(key)) || width;
  // The library brings a pane back at the share of the row it last had, whatever the row's
  // width is now. Panes register in a render that follows this commit, before the paint.
  const settle = (tries = 3) => {
    try {
      panelRef.current?.resize(chosen.current!);
    } catch {
      if (tries) requestAnimationFrame(() => settle(tries - 1));
    }
  };
  useLayoutEffect(() => {
    if (shown) queueMicrotask(settle);
  }, [shown]);
  usePanelReset(() => {
    chosen.current = width;
    settle();
  });
  return {
    pane: {
      panelRef,
      defaultSize: chosen.current,
      groupResizeBehavior: 'preserve-pixel-size' as const,
    },
    /** The row's `onLayoutChanged`: a handle the person moved says how wide they want it. */
    onLayoutChanged: (_: Layout, meta: LayoutChangedMeta) => {
      if (!meta.isUserInteraction) return;
      // A handle moved by a key says so before the row has its new widths.
      requestAnimationFrame(() => {
        const size = panelRef.current?.getSize().inPixels;
        if (!size) return;
        chosen.current = Math.round(size);
        layoutStorage.setItem(key, String(chosen.current));
      });
    },
  };
}
