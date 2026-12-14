import {
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useRef,
  useState,
  type RefObject,
} from 'react';
import { useDefaultLayout, useGroupRef, type Layout } from 'react-resizable-panels';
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
