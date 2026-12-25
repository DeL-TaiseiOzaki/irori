import { useLayoutEffect, useRef } from 'react';

/**
 * Keeps the tab on show in its strip's view: when it or the tabs change (`changes`),
 * however it was opened, and when the strip narrows (a column opening beside it, a
 * smaller window) or the tab grows with its name; a strip the person scrolled stays
 * where it is until then.
 */
export function useTabInView(...changes: unknown[]) {
  const strip = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const list = strip.current;
    const tab = list?.querySelector('[role="tab"][aria-selected="true"]')?.parentElement;
    if (!list || !tab) return;
    const reveal = () => {
      const shown = list.getBoundingClientRect();
      const box = tab.getBoundingClientRect();
      if (box.left < shown.left) list.scrollLeft -= shown.left - box.left;
      else if (box.right > shown.right) list.scrollLeft += box.right - shown.right;
    };
    reveal();
    const resized = new ResizeObserver(reveal);
    resized.observe(list);
    resized.observe(tab);
    return () => resized.disconnect();
  }, changes);
  return strip;
}
