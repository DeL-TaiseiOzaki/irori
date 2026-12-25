import type { MouseEvent } from 'react';
import type { TabUse } from '../domain/stage-columns';

/**
 * What a press on a file's row asks of its tab (ADR 104): a look, or one that stays
 * when pressed twice or with Ctrl/⌘.
 */
export const tabUse = ({
  detail,
  ctrlKey,
  metaKey,
}: {
  detail: number;
  ctrlKey: boolean;
  metaKey: boolean;
}): TabUse => (detail > 1 || ctrlKey || metaKey ? 'keep' : 'glance');

/** A row's middle button opens: it neither scrolls nor, on Linux, pastes what is selected. */
export function middleButton(open: () => void) {
  const hold = (event: MouseEvent) => {
    if (event.button === 1) event.preventDefault();
  };
  return {
    onMouseDown: hold,
    onMouseUp: hold,
    onAuxClick: (event: MouseEvent) => {
      if (event.button === 1) open();
    },
  };
}
