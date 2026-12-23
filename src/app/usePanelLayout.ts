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
  type Layout,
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

/**
 * Restore the same sizes as each panel's defaultSize, without remounting a
 * live editor, terminal or conversation. Hidden groups wait for their first
 * measurement. New groups read the already-cleared device storage.
 */
export function usePanelLayout(
  id: string,
  panelIds: string[],
  defaults: Record<string, number | string> = {},
  element?: RefObject<HTMLDivElement | null>,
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
  return {
    defaultLayout: layout.defaultLayout,
    onLayoutChanged: layout.onLayoutChanged,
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
 * Widens a pane by the room the session board takes inside it when the board comes, as
 * far as the pane beside it can give without going under its minimum, and narrows it by
 * what that gave when the board goes: what stands on either side keeps its width across
 * a hide and a show. Once the pane's width has changed in between, as by a drag, the
 * board's own room is taken back. Narrowing waits a frame, until the group has taken the
 * pane's smaller minimum; before that it would stop at the old one.
 */
export function usePaneRoom(
  pane: RefObject<PanelImperativeHandle | null>,
  room: number,
  beside: RefObject<PanelImperativeHandle | null>,
  besideMinimum: number,
) {
  const before = useRef(room);
  const widened = useRef<{ by: number; to: number }>(undefined);
  // The width a narrowing still waiting for its frame is to give the pane.
  const due = useRef<number>(undefined);
  useEffect(() => {
    const change = room - before.current;
    before.current = room;
    const waiting = due.current;
    due.current = undefined;
    const handle = pane.current;
    const size = sizeOf(handle);
    if (!change || !handle || !size?.inPixels) return;
    const width = waiting ?? size.inPixels;
    if (change > 0) {
      const spare = (sizeOf(beside.current)?.inPixels ?? 0) - besideMinimum;
      handle.resize(width + Math.max(0, Math.min(change, spare)));
      const to = (handle.getSize().asPercentage / size.asPercentage) * size.inPixels;
      widened.current = { by: to - width, to };
      return;
    }
    const last = widened.current;
    widened.current = undefined;
    const target = width - (last && Math.abs(last.to - width) < 2 ? last.by : -change);
    due.current = target;
    const frame = requestAnimationFrame(() => {
      due.current = undefined;
      if (sizeOf(pane.current)) pane.current?.resize(target);
    });
    return () => cancelAnimationFrame(frame);
  }, [room]);
}
