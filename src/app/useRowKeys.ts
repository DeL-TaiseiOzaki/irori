import {
  useLayoutEffect,
  useRef,
  type FocusEvent,
  type KeyboardEvent,
  type RefObject,
} from 'react';

/**
 * One Tab stop for a list of `.tree-row` buttons, nested or flat, and the arrow keys
 * along it. The stop is the row last focused, else the row on show, else the first; a
 * row's own actions are reached by Tab from that row alone.
 *
 * Every level of a tree loads and folds on its own, so the rows on screen are read from
 * the DOM, and the stop is written there: React never sets a row's `tabIndex`, and going
 * along a long tree draws no row again. A nested level passes the outermost one's
 * `settle` as `outer`, and leaves `handlers` to it.
 */
export function useRowKeys(list: RefObject<HTMLElement | null>, outer?: () => void) {
  const last = useRef<HTMLElement>(undefined);
  const rows = () => [...(list.current?.querySelectorAll<HTMLElement>('.tree-row') ?? [])];
  const settle = () => {
    const shown = rows();
    // A row drawn again, as after its name was edited, is known by its path.
    const path = last.current?.dataset.entry;
    const stop =
      shown.find((row) => row === last.current) ??
      shown.find((row) => path !== undefined && row.dataset.entry === path) ??
      shown.find((row) => row.hasAttribute('aria-current')) ??
      shown[0];
    for (const row of shown) {
      const value = row === stop ? '0' : '-1';
      const own = row.parentElement!.querySelectorAll(':scope > .tree-action');
      // A row being renamed is not a button: its field is the stop.
      for (const item of row.matches('button') ? [row, ...own] : own)
        if (item.getAttribute('tabindex') !== value) item.setAttribute('tabindex', value);
    }
  };
  useLayoutEffect(outer ?? settle);

  const onFocus = ({ target }: FocusEvent<HTMLElement>) => {
    const row = target.matches('.tree-action')
      ? target.parentElement!.querySelector<HTMLElement>(':scope > .tree-row')
      : target.closest<HTMLElement>('.tree-row');
    if (!row || row === last.current) return;
    last.current = row;
    settle();
  };
  const onKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    if (event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return;
    // Not from a row's action or its open menu, which have arrow keys of their own.
    const row = event.target as HTMLButtonElement;
    const buttons = rows().filter((item) => item.matches('button'));
    const at = buttons.indexOf(row);
    if (at < 0) return;
    const open = row.getAttribute('aria-expanded');
    const item = row.closest('.tree-item');
    let to: HTMLElement | undefined;
    switch (event.key) {
      case 'ArrowDown':
        to = buttons[at + 1];
        break;
      case 'ArrowUp':
        to = buttons[at - 1];
        break;
      case 'Home':
        to = buttons[0];
        break;
      case 'End':
        to = buttons.at(-1);
        break;
      case 'ArrowRight':
        // A press folds and unfolds a folder; its first child may still be loading.
        if (open === 'false') row.click();
        else if (open && item?.contains(buttons[at + 1] ?? null)) to = buttons[at + 1];
        break;
      case 'ArrowLeft': {
        const folder = item?.parentElement?.closest('.tree-item');
        if (open === 'true') row.click();
        else if (folder) to = buttons.find((button) => button.parentElement === folder);
        break;
      }
      default:
        return;
    }
    event.preventDefault();
    // `focus` alone would bring a row out of sight to the middle.
    to?.focus({ preventScroll: true });
    to?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  };
  return { settle, handlers: { onFocus, onKeyDown } };
}
